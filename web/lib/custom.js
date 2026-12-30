/* Health Coach - "Ask for a workout". The user types what he wants ("30 minute easy row", "dumbbells for shoulders,
   legs are tired"); the AI coach writes that workout in Intervals.icu's workout text so it can go to the watch.
   Everything the AI writes is checked against the same Garmin rules as the daily picks (intervals.js). If the AI is
   switched off, cannot be reached, or twice fails the checks, the app reads the request itself and uses its own
   built-in session for that sport, length and effort. */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
if (typeof require !== 'undefined' && !IC.intervals) require('./intervals.js');
IC.custom = (function () {
  'use strict';
  var U = IC.util, IV = IC.intervals;

  var SPORTS = ['ride', 'run', 'row', 'weights', 'yoga'];
  var LABEL = { ride: 'Outdoor ride', run: 'Treadmill run', row: 'Indoor row', weights: 'Weights', yoga: 'Yoga' };
  var ICON = { ride: 'bike', run: 'run', row: 'row', weights: 'weights', yoga: 'yoga' };
  var DEFAULT_MIN = { ride: 120, run: 40, row: 30, weights: 45, yoga: 25 };
  var RANGE = { ride: [30, 300], run: [10, 150], row: [10, 120], weights: [10, 120], yoga: [10, 120] };
  var EFFORT_WORD = { easy: 'Easy', steady: 'Steady', hard: 'Hard' };

  var SYSTEM = [
    'You are a personal training coach for one person. He has typed a request for one workout. Write that workout so it can be sent to his Garmin watch.',
    'His equipment: a road bike (outdoor rides only), a curved treadmill in the garden under a rain cover, a WaterRower indoor rower, a yoga mat, dumbbells and an adjustable bench. No barbell, cables, machines or pull-up bar.',
    'Choose exactly one sport id from: ride, run, row, weights, yoga. "run" always means the treadmill. If he asks for something that is none of these, choose the closest and say so in "caution"; if nothing fits at all, set "sport" to "none" and explain in "caution".',
    'Do what he asks: the sport, the length, the effort, the body area. Where he leaves something open, decide it from the data: his recovery, what he has done today and this week, which muscles need work and which need rest, and the weather.',
    'If the request clashes with his recovery, with overworked muscles or with his own rules (listed in the data), still write the workout he asked for, and say so plainly in "caution" in one sentence. Never refuse and never swap the sport he named.',
    'Length: use the minutes he gives. Otherwise: ride 120 to 180, run 30 to 50, row 20 to 45, weights 30 to 50, yoga 15 to 40. "day" is "today" unless he says tomorrow.',
    'Write "intervals_description" in Intervals.icu native workout builder syntax. Rules, all strict:',
    '- Each step is one line starting with "- ", then a short cue in plain words without digits, then the duration (30s, 8m, 1h10m), then the target, then an intensity tag: for example "- Easy spin 15m Z1-Z2 HR intensity=warmup".',
    '- Use intensity= tags from this list only: warmup, active, interval, recovery, rest, cooldown. Start with a warmup step and end with a cooldown step.',
    '- For repeats put a standalone line such as "3x" with ONE empty line before the line and ONE empty line after the last step of the block. Never nest repeats. No ramps. At most 40 step lines.',
    '- Use ONLY ONE target type in the whole workout. Ride, treadmill run and rowing: heart-rate zones on every step ("Z2 HR", "Z3-Z4 HR"), nothing else. Weights and yoga: no targets at all, only timed steps.',
    '- Weights: first plain lines (not starting with "-") that list each exercise with sets and reps, for example "Goblet squat: 3 sets of 10". Then one step per exercise, 4 to 8 minutes each, with "press lap" before the intensity tag, for example "- Dumbbell bench press 6m press lap intensity=active". Dumbbell and bench exercises only.',
    '- The step durations, with repeats counted, must add up to "minutes".',
    '- Separate lines with \\n inside the JSON string.',
    'Use metric units and British English. No medical diagnosis.',
    'Reply with one JSON object only, no markdown, in exactly this shape:',
    '{"sport": "ride|run|row|weights|yoga|none", "title": "a name for the session, at most 6 words", "day": "today|tomorrow", "minutes": 40, "effort": "easy|steady|hard", "summary": "one sentence, at most 28 words: what the session is", "why": "one sentence, at most 28 words: why it suits him right now, using his numbers", "caution": "one sentence, or an empty string", "intervals_description": "the structured workout text"}'
  ].join('\n');

  function clip(s, n) { s = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''; return s.length > n ? s.slice(0, n - 1).trim() + '\u2026' : s; }
  function findDay(p, date) { var d = null; (p.wxDays || []).forEach(function (x) { if (x.date === date) d = x; }); return d; }

  /* ---------- What the AI is told ---------- */
  function context(p, now) {
    var b = IC.ai.brief(p), today = findDay(p, now.date), tomorrow = findDay(p, U.dateAdd(now.date, 1));
    function dayWx(d, fromH) {
      if (!d) return null;
      var hours = [];
      for (var h = Math.max(6, fromH); h <= 20; h += 2) hours.push(U.pad2(h) + ':00 ' + U.r0(d.hours[h].temp) + 'C feels ' + U.r0(d.hours[h].feels) + 'C, rain ' + U.r1(d.rain[h] || 0) + ' mm, wind ' + U.r0(d.hours[h].wind) + ' km/h');
      return { minC: U.r0(d.tmin), maxC: U.r0(d.tmax), rainMm: U.r1(d.rainSum), maxGustKmh: U.r0(d.gustMax), sunrise: U.hhmm(d.sunrise), sunset: U.hhmm(d.sunset), byHour: hours };
    }
    return {
      today: U.prettyDate(now.date), timeNow: U.hhmm(now.min),
      rules: { dogWalk: b.rules.dogWalk, usuallyFinishedBy: b.rules.finishBy, ridesOnlyInDaylightDryAndAboveC: b.rules.rideMinTempC, sameWorkoutAtMostPer7Days: b.rules.maxSameWorkoutPer7Days, sameWorkoutNeverTwoDaysRunning: true },
      readiness: b.readiness, lastNight: b.lastNight, hrvLast7: b.hrvLast7, restingHR: b.restingHR, bodyBattery: b.bodyBattery,
      doneToday: b.doneToday, activitiesLast7Days: b.activitiesLast7Days, weekLoad: b.weekLoad,
      musclesNeedingWork: b.musclesNeedingWork, musclesNeedingRest: b.musclesNeedingRest, muscles: b.muscles,
      weatherNow: p.nowWx ? { tempC: U.r0(p.nowWx.temp), feelsC: U.r0(p.nowWx.feels), windKmh: p.nowWx.wind, sky: IC.forecast.describe(p.nowWx.code).label } : null,
      weatherToday: dayWx(today, Math.floor(now.min / 60)), weatherTomorrow: dayWx(tomorrow, 6),
      appSuggests: b.sessions.map(function (s) { return s.name + (s.time ? ', ' + s.time : ''); }), appSuggestionsAreFor: b.planFor,
      aboutHim: b.aboutHim
    };
  }
  /* feedback = { errors: [...], text } when the first answer failed the checks */
  function prompt(p, text, now, feedback) {
    var user = 'His request: "' + clip(text, 400).replace(/"/g, '\'') + '"\nThe data as JSON:\n' + JSON.stringify(context(p, now));
    if (feedback) user += '\n\nYour previous answer could not be used. Problems found in its intervals_description: ' + feedback.errors.slice(0, 6).join('; ') + '.\nThe text was:\n' + feedback.text + '\nWrite the whole answer again with these fixed.';
    return { system: SYSTEM, user: user };
  }

  /* ---------- Reading the AI's reply ---------- */
  function parse(text) {
    if (typeof text !== 'string') return null;
    var t = text.replace(/```(?:json)?/gi, '').trim(), a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    var j;
    try { j = JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
    if (!j || typeof j !== 'object') return null;
    var sport = String(j.sport || '').toLowerCase().trim();
    if (sport !== 'none' && SPORTS.indexOf(sport) < 0) return null;
    var minutes = Number(j.minutes), effort = String(j.effort || '').toLowerCase().trim();
    return {
      sport: sport, title: clip(j.title, 60), day: String(j.day || '').toLowerCase().trim() === 'tomorrow' ? 'tomorrow' : 'today',
      minutes: isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 0, effort: EFFORT_WORD[effort] ? effort : 'steady',
      summary: clip(j.summary, 260), why: clip(j.why, 260), caution: clip(j.caution, 260),
      intervals: typeof j.intervals_description === 'string' && j.intervals_description.length <= 6000 ? j.intervals_description : ''
    };
  }

  /* Writes the text again in one tidy form: cues without digits (a number in a cue can be read as a time or a
     distance), one empty line round each repeat block. Lines that are not steps stay as they are. */
  /* "3 min hard" -> "hard", "Bench press 3 sets of 10" -> "Bench press": numbers go, together with the unit that hangs on them */
  function plain(cue) {
    return String(cue || '')
      .replace(/\b\d+(?:\.\d+)?\s*(?:x|\u00d7)\s*\d+(?:\.\d+)?\b/gi, ' ')
      .replace(/\b\d[\d.,:]*\s*(?:minutes?|mins?|seconds?|secs?|hours?|hrs?|km|miles?|metres?|meters?|reps?|sets?(?:\s+of)?|rpm|spm|bpm|watts?|kg|w|m|s|h|k|x)?(?![A-Za-z])/gi, ' ')
      .split(/\s+/).filter(function (w) { return w && !/\d/.test(w); }).join(' ')
      .replace(/^(?:of|at|x|for|@)\s+/i, '').replace(/\s+(?:of|at|x|for|@)$/i, '');
  }
  function tidy(text) {
    var out = [];
    function line(s) {
      if (!s.hasDur) return s.raw;
      var c = IV.cue(plain(s.cue)) || { warmup: 'Warm-up', cooldown: 'Cool-down', recovery: 'Recover', rest: 'Rest', interval: 'Effort' }[s.kind] || 'Steady';
      c = c.charAt(0).toUpperCase() + c.slice(1);
      return '- ' + c + ' ' + (s.dist || IV.dur(s.sec / 60)) + (s.target ? ' ' + s.target : '') + (s.lap ? ' press lap' : '') + (s.kind ? ' intensity=' + s.kind : '');
    }
    var last = '';
    IV.parse(text).items.forEach(function (it) {
      if (last === 'note' && it.type !== 'note') out.push('');        // an empty line between the notes and the steps
      last = it.type;
      if (it.type === 'note') out.push(it.text);
      else if (it.type === 'step') out.push(line(it));
      else {
        /* a warm-up or cool-down caught inside a repeat block (a missing empty line) belongs outside it */
        var steps = it.steps.slice(), pre = [], post = [];
        while (steps.length > 1 && steps[0].kind === 'warmup') pre.push(steps.shift());
        while (steps.length > 1 && steps[steps.length - 1].kind === 'cooldown') post.unshift(steps.pop());
        pre.forEach(function (s) { out.push(line(s)); });
        out.push('', it.n + 'x'); steps.forEach(function (s) { out.push(line(s)); }); out.push('');
        post.forEach(function (s) { out.push(line(s)); });
      }
    });
    return IV.normalise(out.join('\n'));
  }

  function clampMin(sport, m) { var r = RANGE[sport] || [10, 180]; return Math.round(U.clamp(m, r[0], r[1])); }
  function dateOf(day, now) { return day === 'tomorrow' ? U.dateAdd(now.date, 1) : now.date; }

  /* The AI's answer -> a workout ready to show and send, or { ok: false, errors } if its steps fail the checks. */
  function fromAI(spec, now) {
    if (!spec || SPORTS.indexOf(spec.sport) < 0) return { ok: false, errors: ['No sport chosen'] };
    var text = tidy(spec.intervals), first = IV.lint(text, spec.sport, 0);
    var minutes = spec.minutes ? clampMin(spec.sport, spec.minutes) : first.totalMin;
    var l = IV.lint(text, spec.sport, minutes);
    if (!l.ok) return { ok: false, errors: l.errors, text: text };
    if (l.totalMin < 5) return { ok: false, errors: ['The steps add up to less than 5 minutes'], text: text };
    return {
      ok: true, source: 'ai', sport: spec.sport, title: spec.title || (EFFORT_WORD[spec.effort] + ' ' + LABEL[spec.sport].toLowerCase()), day: spec.day, date: dateOf(spec.day, now),
      minutes: l.totalMin, effort: spec.effort, summary: spec.summary, why: spec.why, caution: spec.caution, text: text
    };
  }

  /* ---------- Reading the request without the AI ---------- */
  var WORDS = [
    ['yoga', /\b(yoga|stretch\w*|mobility|flexib\w*)\b/],
    ['row', /\b(row|rowing|rower|erg|waterrower)\b/],
    ['run', /\b(run|running|jog\w*|treadmill)\b/],
    ['ride', /\b(ride|riding|cycl\w*|bike|biking)\b/],
    ['weights', /\b(weights?|dumbbells?|strength|lift\w*|bench|upper|lower|push|pull|legs?|chest|back|arms?|shoulders?|biceps|triceps|glutes|quads|core|abs)\b/]
  ];
  /* Things he might ask for that are not in his kit list; only matters when no known sport is named. */
  var OTHER = /\b(swim\w*|pool|ski\w*|snowboard\w*|climb\w*|boulder\w*|tennis|padel|squash|badminton|football|golf|hik\w*|walk\w*|box\w*|kayak\w*|paddl\w*|skat\w*|danc\w*|elliptical|stairs?)\b/;
  function minutesIn(t) {
    var m = t.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)(?![a-z])\s*(?:and\s*)?(\d{1,2})?/), n;
    if (m) return Math.round(parseFloat(m[1]) * 60 + (m[2] ? parseInt(m[2], 10) : 0));
    n = t.match(/(\d{1,3})\s*-?\s*(?:m|min|mins|minutes?)\b/);
    if (n) return parseInt(n[1], 10);
    if (/\bhalf an hour\b/.test(t)) return 30;
    if (/\b(an|one) hour\b/.test(t)) return 60;
    n = t.match(/\b(\d{2,3})\b/);                 // a bare number such as "row 30"
    return n && +n[1] >= 10 && +n[1] <= 240 ? +n[1] : 0;
  }
  /* -> { sport, minutes, effort, focus, day, named } ; named = false when no sport word was found */
  function guess(text, p, forced) {
    var t = String(text || '').toLowerCase(), sport = LABEL[forced] ? forced : '';
    WORDS.forEach(function (w) { if (!sport && w[1].test(t)) sport = w[0]; });
    var named = !!sport, other = named ? null : t.match(OTHER);
    if (!sport && p) (p.top || []).forEach(function (o) { if (!sport && LABEL[o.id]) sport = o.id; });
    if (!sport) sport = 'yoga';
    var effort = /\b(easy|gentle|light|recovery|relax\w*|tired)\b/.test(t) ? 'easy' : (/\b(hard|intervals?|tempo|threshold|sprints?|hiit|intense|tough|fast)\b/.test(t) ? 'hard' : 'steady');
    var focus = '';
    if (sport === 'weights') {
      if (/\b(legs?|glutes|quads|hamstrings|lower body|lower)\b/.test(t)) focus = 'legs';
      else if (/\b(chest|shoulders?|triceps|push)\b/.test(t)) focus = 'push';
      else if (/\b(back|lats?|biceps|pull)\b/.test(t)) focus = 'pull';
      else if (/\b(full|whole|total|all over)\b/.test(t)) focus = 'full';
      else {
        var g = p && p.attention && p.attention.known ? p.attention.groups : null, upper = /\b(upper|arms?)\b/.test(t);
        if (g) focus = upper ? (g.pull.need > g.push.need ? 'pull' : 'push') : (p.attention.order.filter(function (x) { return x.key !== 'core'; })[0] || { key: 'full' }).key;
        else focus = upper ? 'push' : 'full';
      }
    }
    var m = minutesIn(t), saidEffort = effort !== 'steady' || /\b(steady|moderate|medium|normal)\b/.test(t);
    return { sport: sport, minutes: clampMin(sport, m || DEFAULT_MIN[sport]), effort: effort, focus: focus, day: /\btomorrow\b/.test(t) ? 'tomorrow' : 'today', named: named, saidMinutes: m > 0, saidEffort: saidEffort, saidDay: /\b(today|tomorrow|tonight|this (morning|afternoon))\b/.test(t), other: other ? other[1] : '' };
  }

  var TITLES = {
    ride: { easy: 'Easy endurance ride', steady: 'Endurance ride with tempo blocks', hard: 'Endurance ride with hill efforts' },
    run: { easy: 'Easy treadmill run', steady: 'Steady run with a tempo finish', hard: 'Treadmill intervals' },
    row: { easy: 'Easy steady row', steady: 'Steady-state row', hard: 'Rowing intervals' },
    yoga: { easy: 'Gentle recovery stretch', steady: 'Mobility and core flow', hard: 'Mobility and core flow' }
  };
  /* The app's own session for a sport, length and effort. g = { sport, minutes, effort, focus, day }. */
  function builtin(g, now, extra) {
    var I = { easy: g.sport === 'yoga' ? 'recovery' : 'easy', steady: g.sport === 'yoga' ? 'flow' : 'steady', hard: g.sport === 'yoga' ? 'flow' : 'quality' }[g.effort] || 'steady';
    var focus = g.sport === 'weights' ? (IC.advice.WEIGHTS[g.focus] ? g.focus : 'full') : '';
    var text = IV.build({ id: g.sport, durationMin: g.minutes, intensity: I, focus: focus ? { id: focus } : null }), l = IV.lint(text, g.sport, 0);
    var title = g.sport === 'weights' ? IC.advice.WEIGHTS[focus].title : TITLES[g.sport][g.effort];
    var r = {
      ok: l.ok, errors: l.errors, source: 'builtin', sport: g.sport, title: title, day: g.day, date: dateOf(g.day, now), minutes: l.totalMin || g.minutes, effort: g.effort,
      summary: U.durText(l.totalMin || g.minutes) + ' of ' + LABEL[g.sport].toLowerCase() + ', ' + EFFORT_WORD[g.effort].toLowerCase() + ' effort.', why: '', caution: '', text: text
    };
    for (var k in (extra || {})) r[k] = extra[k];
    return r;
  }

  /* ---------- Heads-up: where the request cuts across his own rules. Never blocks, only says so. ---------- */
  var LEGS = ['glutes', 'quads', 'hamstrings', 'calves'];
  var USES = { ride: LEGS, run: LEGS, row: LEGS.concat(['upper back and lats', 'lower back']), yoga: [] };
  var FOCUS_USES = { push: ['chest', 'shoulders', 'triceps'], pull: ['upper back and lats', 'biceps'], legs: LEGS, full: [] };
  function notes(p, r, now, focus) {
    var out = [], cfg = p.cfg, T = IC.engine.times(cfg), isToday = r.date === now.date, day = findDay(p, r.date);
    var start = isToday ? now.min : T.walkEnd + T.buffer, end = start + r.minutes;
    if (isToday && end > T.lastFinish) out.push('Started now, this would end about ' + U.hhmm(end) + ', after your usual ' + U.hhmm(T.lastFinish) + ' finish.');
    if (r.sport === 'ride' && day) {
      if (isToday && end > day.sunset - cfg.ride.duskBuffer) out.push('Not enough daylight left for this ride today: sunset is ' + U.hhmm(day.sunset) + '.');
      else {
        var h0 = Math.floor(start / 60), h1 = Math.min(23, Math.ceil(Math.min(end, day.sunset) / 60)), tmin = 99, rain = 0, before = 0, h;
        for (h = h0; h <= h1; h++) { tmin = Math.min(tmin, day.hours[h].temp); if (h < h1) rain += day.rain[h] || 0; }
        for (h = Math.max(0, h0 - 3); h < h0; h++) before += day.rain[h] || 0;
        if (rain >= 0.2) out.push('Rain is forecast during the ride (' + rain.toFixed(1) + ' mm).');
        else if (before >= 0.5) out.push('The roads may still be wet from earlier rain.');
        if (tmin < cfg.ride.minTemp) out.push('It will be ' + U.r0(tmin) + '\u00b0 at the coldest point of the ride, below your ' + cfg.ride.minTemp + '\u00b0 limit' + (tmin <= 1 ? ', and it may be icy' : '') + '.');
      }
    }
    var acts = (p.garmin && p.garmin.activities) || [], days7 = {}, yesterday = false;
    acts.forEach(function (a) {
      if (a.sport !== r.sport) return;
      var gap = U.dayDiff(a.date, r.date);
      if (gap >= 0 && gap <= 6) days7[a.date] = 1;
      if (gap === 1) yesterday = true;
    });
    var n = Object.keys(days7).filter(function (d) { return d !== r.date; }).length;
    if (cfg.noBackToBack !== false && yesterday) out.push('You did ' + LABEL[r.sport].toLowerCase() + ' the day before; your rule is never two days running.');
    if (n >= cfg.maxPerWeek) out.push('This would be number ' + (n + 1) + ' in 7 days; your rule is at most ' + cfg.maxPerWeek + '.');
    if (p.attention && p.attention.known && r.effort !== 'easy') {
      var uses = r.sport === 'weights' ? (FOCUS_USES[focus] || []) : (USES[r.sport] || []);
      var over = p.attention.rest.filter(function (x) { return uses.indexOf(x.label.toLowerCase()) >= 0; }).map(function (x) { return x.label.toLowerCase(); });
      if (over.length) out.push(U.listNames(over).replace(/^./, function (c) { return c.toUpperCase(); }) + (over.length > 1 ? ' are' : ' is') + ' overworked right now, so keep the effort down or pick another area.');
    }
    return out;
  }

  /* ---------- What is sent ---------- */
  function key(r) { return r.date + '-custom-' + r.sport; }
  function payload(r) {
    return { category: 'WORKOUT', start_date_local: r.date + 'T00:00:00', type: IV.TYPE[r.sport], name: r.title, description: r.text, external_id: 'health-coach-' + key(r) };
  }
  /* Three ready-made requests, the first built from the muscles that most need work. */
  function ideas(p) {
    var out = [], w = p && p.attention && p.attention.known ? p.attention.work.slice(0, 2).map(function (x) { return x.label.toLowerCase(); }) : [];
    if (w.length) out.push('40 min dumbbells for ' + U.listNames(w));
    out.push('30 min easy row', '20 min yoga for tight hips', '45 min treadmill intervals');
    return out.slice(0, 4);
  }

  return { SPORTS: SPORTS, LABEL: LABEL, ICON: ICON, SYSTEM: SYSTEM, context: context, prompt: prompt, parse: parse, tidy: tidy, plain: plain, fromAI: fromAI, guess: guess, builtin: builtin, notes: notes, key: key, payload: payload, ideas: ideas, minutesIn: minutesIn };
})();
if (typeof module !== 'undefined') module.exports = IC;
