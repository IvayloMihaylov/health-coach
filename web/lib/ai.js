/* Health Coach - the AI coach's note. Builds one compact brief for Gemini or OpenAI and reads the reply.
   The AI reviews and personalises; it cannot change which sessions are allowed (the rules live in engine.js). */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
IC.ai = (function () {
  'use strict';
  var U = IC.util;

  var SYSTEM = [
    'You are a personal health and training coach for one person. You are reviewing his Garmin data, the weather and the three sessions his planning app has already selected for the day. The app favours sessions for the muscles that most need work and steers away from muscles that are overworked; say so where it matters.',
    'His fixed rules, which the app has already applied and you must not contradict: a dog walk every day in the stated window; outdoor rides last 2-3 hours, in daylight only, never in the wet, never below his minimum temperature, never when roads may be slippery; the same workout at most twice in any 7 days and never two days running. His equipment: road bike, a treadmill in the garden under a rain cover, an indoor rower, a yoga mat, dumbbells and a bench.',
    'The weather is a blend of several forecast models. Do not change the order of the sessions or suggest a session that is not in the list. Add what a good coach would add: what the recovery numbers and the last 7 days mean, what to watch, and specific tweaks to the session, clothing and food.',
    'If doneToday is not empty he has already trained today: make the first review point about that session (how hard it really was, and what it means for recovery and the coming days), using todayImpact. Strength sessions should be judged by sets and exercises, not by Garmin load.',
    'Food advice must follow the diet notes given. Use metric units and British English. Be specific and brief. No medical diagnosis; if something looks worrying, say it is worth checking with a GP.',
    'For every session also write "intervals_description": the same session as a structured workout in Intervals.icu native workout builder syntax, so it can be sent to his Garmin watch. Start from the session\'s "defaultIntervals" text and keep its total length equal to "minutes"; improve cues or the interval pattern only if your tip calls for it. Rules, all strict:',
    '- Each step is one line starting with "- ", then a short cue in plain words without digits, then the duration (30s, 8m, 1h10m), then the target, then an intensity tag: for example "- Easy spin 15m Z1-Z2 HR intensity=warmup".',
    '- Use intensity= tags from this list only: warmup, active, interval, recovery, rest, cooldown.',
    '- For repeats put a standalone line such as "3x" with ONE empty line before the line and ONE empty line after the last step of the block. Never nest repeats. No ramps.',
    '- Use ONLY ONE target type in the whole workout. Ride: heart-rate zones such as "Z2 HR" on every step (or % of FTP such as "65-75%" on every step, never both). Treadmill run and rowing: heart-rate zones on every step ("Z2 HR", "Z3-Z4 HR"). Weights and yoga: no targets at all, only timed steps, with "press lap" before the intensity tag where he should end the step himself, for example "- Dumbbell bench press 6m press lap intensity=active"; sets and reps may go in plain lines above the steps.',
    '- Separate lines with \\n inside the JSON string.',
    'Reply with one JSON object only, no markdown, in exactly this shape:',
    '{"headline": "at most 12 words on how today looks", "review": ["3 to 5 short points, each at most 24 words, on recovery, sleep, HRV, load and the week so far"], "watch": "one thing to keep an eye on, or an empty string", "picks": {"<session id>": {"tip": "one session tweak, at most 30 words", "wear": "one clothing tip beyond the list given, or empty", "fuel": "one food or drink tip beyond the list given, or empty", "intervals_description": "the structured workout text"}}, "tomorrow": "one sentence looking ahead"}'
  ].join('\n');

  function round(v) { return U.isNum(v) ? Math.round(v) : null; }

  /* The facts sent to the AI: small, and nothing that identifies the user. */
  function brief(p) {
    var g = p.garmin || {}, r = p.readiness;
    var acts = (g.activities || []).filter(function (a) { return U.dayDiff(a.date, p.today) <= 7 && U.dayDiff(a.date, p.today) >= 0; }).map(function (a) {
      return { day: U.dayShort(a.date) + ' ' + a.date.slice(5), type: a.typeKey || a.sport, minutes: a.durationMin, km: a.distanceKm, avgHR: a.avgHR, load: a.load, aerobicTE: a.aerobicTE };
    });
    var day = p.day.day, nights = (g.sleepHistory || []).slice(-7).map(function (s) { return { date: s.date.slice(5), score: s.score, hours: s.seconds ? U.r1(s.seconds / 3600) : null }; });
    var hrv = (g.hrvHistory || []).slice(-7).map(function (h) { return { date: h.date.slice(5), ms: h.lastNight, status: h.status }; });
    var out = {
      planFor: p.target.isToday ? 'today, ' + U.prettyDate(p.target.date) : 'tomorrow, ' + U.prettyDate(p.target.date) + (p.target.reason === 'done' ? ' (today\u2019s training is already done)' : ' (too late to train today)'),
      timeNow: U.hhmm(p.now.min),
      rules: { dogWalk: p.cfg.walk.start + '-' + p.cfg.walk.end, finishBy: p.cfg.lastFinish, rideMinTempC: p.cfg.ride.minTemp, maxSameWorkoutPer7Days: p.cfg.maxPerWeek },
      readiness: { score: r.score, level: r.label, basedOn: r.source === 'you' ? 'his own rating today' : (r.source === 'garmin' ? 'Garmin data' : 'no data'), flags: r.flags,
        parts: r.parts.filter(function (x) { return x.value != null; }).map(function (x) { return { name: x.label, value: x.value, note: x.note }; }) },
      lastNight: g.sleep ? { score: g.sleep.score, hours: g.sleep.seconds ? U.r1(g.sleep.seconds / 3600) : null, deepMin: round(g.sleep.deep / 60), remMin: round(g.sleep.rem / 60), awakeMin: round(g.sleep.awake / 60), sleepStress: round(g.sleep.stress) } : null,
      sleepLast7: nights, hrvLast7: hrv,
      hrvUsualRange: g.hrvBase || null,
      restingHR: g.rhr || null, stressToday: g.stress ? g.stress.today : null, bodyBattery: g.battery || null,
      vo2max: g.vo2 ? { running: g.vo2.generic && g.vo2.generic.value, cycling: g.vo2.cycling && g.vo2.cycling.value } : null,
      weightKg: (g.weight && g.weight.kg) || p.cfg.weightKg,
      foodLoggedToday: g.nutrition ? { kcal: round(g.nutrition.kcal), proteinG: round(g.nutrition.protein), carbsG: round(g.nutrition.carbs), fatG: round(g.nutrition.fat) } : null,
      activitiesLast7Days: acts,
      doneToday: (p.todayReport ? p.todayReport.sessions : []).map(function (s) {
        var a = s.raw;
        return { what: s.label, name: s.name, time: U.hhmm(s.start) + '-' + U.hhmm(s.end), minutes: a.durationMin, km: a.distanceKm, avgHR: a.avgHR, maxHR: a.maxHR, load: a.load, kcal: a.calories,
          aerobicTE: a.aerobicTE, bodyBatteryChange: a.bbDelta, sets: a.sets, reps: a.reps, exercises: s.exercises.map(function (x) { return x.name + ' ' + x.sets + 'x' + (x.reps || '?'); }) };
      }),
      todayImpact: (p.todayReport ? p.todayReport.rows : []).filter(function (r) { return r.key !== 'next' && r.key !== 'refuel'; }).map(function (r) { return r.title + ': ' + r.text; }),
      plannedForToday: p.plannedToday ? p.plannedToday.pick + (p.plannedToday.focus ? ' (' + p.plannedToday.focus + ')' : '') : null,
      weekLoad: { last7: p.week.load, previous7: p.week.prevLoad },
      musclesNeedingWork: p.attention && p.attention.known ? p.attention.work.map(function (x) { return x.label + ' (' + (x.since == null ? 'no strength work in 2 weeks' : x.since + ' days since strength work') + ')'; }) : [],
      musclesNeedingRest: p.attention && p.attention.known ? p.attention.rest.map(function (x) { return x.label; }) : [],
      muscles: p.body && p.body.known ? Object.keys(p.body.parts).map(function (k) { var b = p.body.parts[k]; return b.label + ': ' + b.word.toLowerCase() + ', ' + b.when; }) : Object.keys(p.muscles).map(function (k) { return p.muscles[k].label + ': ' + p.muscles[k].text; }),
      weather: { source: p.weatherModels || 'single forecast', place: p.cfg.place.name, min: U.r0(day.tmin), max: U.r0(day.tmax), rainMm: U.r1(day.rainSum), maxGustKmh: U.r0(day.gustMax), sunrise: U.hhmm(day.sunrise), sunset: U.hhmm(day.sunset), dogWalk: p.day.walk.note },
      sessions: p.top.map(function (o, i) {
        return { id: o.id, rank: i + 1, name: o.label + (o.session ? ': ' + o.session.title : ''), time: o.window ? U.hhmm(o.window.start) + '-' + U.hhmm(o.window.end) : null,
          minutes: o.durationMin || null, effort: o.session ? o.session.effort : null, conditions: o.cond, why: o.why,
          muscleCheck: o.fit ? o.fit.note : '', defaultIntervals: (IC.intervals && o.id !== 'rest') ? IC.intervals.build(o) : '',
          plan: o.session ? o.session.steps : [], muscles: o.muscles ? o.muscles.primary : [], wear: o.wear ? o.wear.items : [],
          food: o.eat ? { before: o.eat.before, during: o.eat.during, after: o.eat.after } : null };
      }),
      ruledOut: p.notToday.map(function (o) { return o.label + ': ' + o.reason; }),
      comingDays: (p.week7 || []).slice(1).map(function (e) {
        var d = e.day, o = e.pick;
        return U.dayShort(e.date) + ': ' + U.r0(d.tmin) + '-' + U.r0(d.tmax) + ' C, ' + U.r1(d.rainSum) + ' mm, provisional plan ' + (o ? o.short + (o.window ? ' ' + U.hhmm(o.window.start) : '') : 'none') +
          ', ride ' + (e.rideOk ? 'possible' : 'out (' + e.rideNote + ')');
      }),
      dietNotes: p.cfg.diet, aboutHim: p.cfg.ai.notes || ''
    };
    return out;
  }

  function prompt(p) {
    return { system: SYSTEM, user: 'Here is the data as JSON. Write the coaching note.\n' + JSON.stringify(brief(p)) };
  }

  /* A short signature of what the note was written about; a new note is only requested when this changes. */
  function fingerprint(p) {
    var g = p.garmin || {}, r = p.readiness;
    return [
      'r4', p.target.date, p.target.reason, (p.actsToday || []).map(function (a) { return a.id; }).join('+'), r.level, r.score == null ? 'x' : Math.round(r.score / 4),
      p.top.map(function (o) { return o.id + (o.window ? Math.round(o.window.start / 60) : '') + (o.intensity || '') + (o.focus ? o.focus.id : ''); }).join(','),
      (g.activities || []).length, g.sleep ? g.sleep.score : 'n', g.hrv ? g.hrv.lastNight : 'n',
      p.notToday.map(function (o) { return o.id + o.blocked; }).join(',')
    ].join('|');
  }

  function clip(s, n) { s = typeof s === 'string' ? s.trim() : ''; return s.length > n ? s.slice(0, n - 1).trim() + '\u2026' : s; }

  /* Finds the JSON object in whatever the model returned and keeps only the fields the app shows. */
  function parse(text, ids) {
    if (typeof text !== 'string') return null;
    var t = text.replace(/```(?:json)?/gi, '').trim();
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    var j;
    try { j = JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
    if (!j || typeof j !== 'object') return null;
    var review = (Array.isArray(j.review) ? j.review : (typeof j.review === 'string' ? [j.review] : [])).map(function (x) { return clip(x, 240); }).filter(Boolean).slice(0, 5);
    var out = { headline: clip(j.headline, 120), review: review, watch: clip(j.watch, 240), tomorrow: clip(j.tomorrow, 240), picks: {} };
    var picks = j.picks && typeof j.picks === 'object' ? j.picks : {};
    (ids || []).forEach(function (id) {
      var x = picks[id];
      if (x && typeof x === 'object') {
        out.picks[id] = { tip: clip(x.tip, 260), wear: clip(x.wear, 220), fuel: clip(x.fuel, 260) };
        var iv = x.intervals_description;
        if (typeof iv === 'string' && iv.trim() && iv.length <= 4000) out.picks[id].intervals = iv.trim();
      }
    });
    if (!out.headline && !out.review.length) return null;
    return out;
  }

  return { prompt: prompt, brief: brief, parse: parse, fingerprint: fingerprint, SYSTEM: SYSTEM };
})();
if (typeof module !== 'undefined') module.exports = IC;
