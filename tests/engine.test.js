/* Checks the coach's rules against made-up days. Run: node tests/engine.test.js */
'use strict';
const IC = require('../web/lib/util.js');
require('../web/lib/forecast.js'); require('../web/lib/garmin.js'); require('../web/lib/engine.js'); require('../web/lib/advice.js'); require('../web/lib/intervals.js'); require('../web/lib/ai.js'); require('../web/lib/calendar.js'); require('../web/lib/custom.js'); require('../web/lib/radar.js');
const F = require('./fixtures.js');
const U = IC.util;
const TODAY = '2026-12-29';
let failed = 0, passed = 0;
function ok(cond, name, extra) { if (cond) { passed++; } else { failed++; console.log('FAIL: ' + name + (extra ? ' -> ' + extra : '')); } }

function run(opts) {
  const pl = run0(opts);
  pl.wxDays = IC.forecast.normalise(F.forecast((opts && opts.today) || TODAY, (opts && opts.days) || Array(7).fill({ temp: [7, 11] }), opts && opts.past)).days;   // the app hangs the forecast days on the plan
  return pl;
}
function run0(opts) {
  opts = opts || {};
  const today = opts.today || TODAY;
  const wx = IC.forecast.normalise(F.forecast(today, opts.days || Array(7).fill({ temp: [7, 11] }), opts.past));
  const g = opts.noGarmin ? null : IC.garmin.normalise(F.garmin(today, opts.garmin), today);
  const p = IC.engine.plan({ now: { date: today, min: opts.now == null ? 9 * 60 : opts.now }, weather: wx, garmin: g, settings: opts.settings, log: opts.log || {}, busy: opts.busy });
  IC.advice.decorate(p);
  return p;
}
const ids = p => p.top.map(o => o.id);
const opt = (p, id) => p.day.options.find(o => o.id === id);
const mild = { temp: [7, 11], wind: 10, sunrise: '08:06', sunset: '15:58' };

// 1. Mild, dry winter day, well recovered: the ride leads, in daylight, after the dog walk, done by 16:00
let p = run({ days: Array(7).fill(mild) });
ok(ids(p)[0] === 'ride', 'mild dry day -> ride first', ids(p).join());
let w = p.top[0].window;
ok(w.start >= 10 * 60 + 30, 'ride starts after dog walk + 30 min', U.hhmm(w.start));
ok(w.end <= 15 * 60 + 28, 'ride back 30 min before sunset', U.hhmm(w.end));
ok(w.end - w.start >= 120 && w.end - w.start <= 180, 'ride is 2-3 h', String(w.end - w.start));
ok(p.top.length === 3, 'three options shown');
ok(p.top[0].wear.items.length > 3 && p.top[0].eat.during.length > 1 && p.top[0].session.steps.length > 2, 'ride has kit, food and a plan');
ok(p.readiness.level === 'fresh' || p.readiness.level === 'normal', 'readiness computed', JSON.stringify(p.readiness.score));

// 2. Below 5 degrees all day -> no ride
p = run({ days: Array(7).fill({ temp: [0, 4] }) });
ok(!opt(p, 'ride').eligible && /below 5/i.test(opt(p, 'ride').reason), 'cold day blocks the ride', opt(p, 'ride').reason);
ok(ids(p).indexOf('ride') < 0, 'ride not offered when cold');

// 3. Rain during the day -> no ride; treadmill still fine
p = run({ days: Array(7).fill({ temp: [8, 11], rain: { 11: 0.6, 12: 1.2, 13: 0.4, 14: 0.8 } }) });
ok(!opt(p, 'ride').eligible && /rain/i.test(opt(p, 'ride').reason), 'rain blocks the ride', opt(p, 'ride').reason);
ok(opt(p, 'run').eligible, 'treadmill allowed in rain');

// 4. Dry now but heavy rain overnight -> wet roads
p = run({ days: Array(7).fill({ temp: [8, 11], rain: { 5: 2, 6: 2.5, 7: 1.5 } }) });
ok(!opt(p, 'ride').eligible && /wet/i.test(opt(p, 'ride').reason), 'wet roads block the ride', opt(p, 'ride').reason);

// 5. Frost overnight, 5-6 degrees by late morning -> slippery
p = run({ days: Array(7).fill({ temp: [-1, 6.5] }), past: [{ temp: [-1, 6] }, { temp: [-1, 6] }] });
ok(!opt(p, 'ride').eligible, 'frosty morning blocks the ride', opt(p, 'ride').reason);

// 6. Ran yesterday -> run blocked (never two days running)
p = run({ days: Array(7).fill({ temp: [0, 4] }), garmin: { activities: [[1, '10:45', 'treadmill_running', 45], [3, '11:00', 'indoor_rowing', 40]] } });
ok(opt(p, 'run').blocked === 'rule' && /yesterday/.test(opt(p, 'run').reason), 'ran yesterday -> blocked', opt(p, 'run').reason);

// 7. Rowed twice in the last 6 days -> row blocked; once -> allowed
p = run({ days: Array(7).fill({ temp: [0, 4] }), garmin: { activities: [[2, '11:00', 'indoor_rowing', 40], [5, '11:00', 'indoor_rowing', 40]] } });
ok(opt(p, 'row').blocked === 'rule' && /twice/.test(opt(p, 'row').reason), 'rowed twice this week -> blocked', opt(p, 'row').reason);
p = run({ days: Array(7).fill({ temp: [0, 4] }), garmin: { activities: [[2, '11:00', 'indoor_rowing', 40], [7, '11:00', 'indoor_rowing', 40]] } });
ok(opt(p, 'row').eligible, 'row 2 and 7 days ago -> allowed');

// 8. Two rides in the past 6 days block even a perfect riding day
p = run({ days: Array(7).fill(mild), garmin: { activities: [[2, '10:45', 'road_biking', 150], [4, '10:45', 'gravel_cycling', 130]] } });
ok(opt(p, 'ride').blocked === 'rule', 'two rides this week -> blocked');

// 9. Poor recovery -> yoga or rest leads, ride demoted
p = run({ days: Array(7).fill(mild), garmin: { sleepScore: 41, sleepHours: 4.9, hrv: 38, hrvStatus: 'LOW', battery: 34, rhr: 54, rhrBase: 47 } });
ok(p.readiness.level === 'tired' || p.readiness.level === 'drained', 'poor numbers -> tired', p.readiness.level + ' ' + p.readiness.score);
ok(ids(p)[0] === 'yoga' || ids(p)[0] === 'rest', 'tired -> yoga or rest first', ids(p).join());
ok(p.top[0].intensity === 'recovery', 'tired -> gentle effort');

// 10. Already trained today -> plan is for tomorrow, and today's sport is blocked there (back to back)
p = run({ now: 13 * 60, days: Array(7).fill({ temp: [0, 4] }), garmin: { activities: [[0, '10:40', 'treadmill_running', 45], [3, '11:00', 'indoor_rowing', 40]] } });
ok(!p.target.isToday && p.target.reason === 'done', 'done today -> tomorrow');
ok(opt(p, 'run').blocked === 'rule', 'tomorrow: no run after today\u2019s run');
ok(p.target.date === U.dateAdd(TODAY, 1), 'target is tomorrow');

// 11. Late in the day with nothing done -> tomorrow
p = run({ now: 15 * 60 + 45, days: Array(7).fill(mild) });
ok(!p.target.isToday && p.target.reason === 'late', 'after the last start time -> tomorrow', p.target.reason);

// 12. No Garmin: still a plan; readiness says so
p = run({ noGarmin: true, days: Array(7).fill({ temp: [0, 4] }) });
ok(p.top.length === 3 && p.readiness.source === 'none', 'works without Garmin');
p = run({ noGarmin: true, days: Array(7).fill({ temp: [0, 4] }), log: { [U.dateAdd(TODAY, -1)]: { pick: 'run', minutes: 45 } } });
ok(opt(p, 'run').blocked === 'rule', 'no Garmin: yesterday\u2019s pick counts');

// 13. Nothing overlaps the dog walk or runs past 16:00
['ride', 'run', 'row', 'weights', 'yoga'].forEach(id => {
  p = run({ now: 7 * 60, days: Array(7).fill(mild) });
  const o = opt(p, id);
  if (o.eligible) ok(!(o.window.start < 10 * 60 + 30 && o.window.end > 7 * 60 + 30) && o.window.end <= 16 * 60, id + ' avoids the dog walk and ends by 16:00', U.hhmm(o.window.start) + '-' + U.hhmm(o.window.end));
});

// 14. Weights focus avoids the area just trained (push 4 days ago) and avoids legs before a ride day
p = run({ days: [{ temp: [0, 4] }].concat(Array(6).fill(mild)) });
let wo = opt(p, 'weights');
ok(wo.eligible && wo.focus && wo.focus.id === 'pull', 'weights focus -> pull (push done 4 days ago, ride likely tomorrow)', wo.focus && wo.focus.id + ': ' + wo.focus.why);

// 15. Manual feel overrides Garmin
p = run({ days: Array(7).fill(mild), settings: { feel: { date: TODAY, value: 'tired' } } });
ok(p.readiness.level === 'tired' && p.readiness.source === 'you', 'your own rating wins');

// 16. Summer: ride window respects sunrise and daylight, hot-day kit
p = run({ today: '2027-06-21', days: Array(7).fill({ temp: [14, 24], sunrise: '04:43', sunset: '21:21' }), garmin: {} });
ok(ids(p)[0] === 'ride' && p.top[0].window.end <= 16 * 60, 'summer ride ends by 16:00', U.hhmm(p.top[0].window.start));

// 17. Garmin reader tolerates junk
const g0 = IC.garmin.normalise({ activities: { error: 'x' }, sleep: null, hrv: 'nope', battery: {}, summaries: [], today: [], vo2: {}, zones: null, weight: 5, nutrition: [] }, TODAY);
ok(g0.activities.length === 0 && g0.sleep === null && g0.hrv === null, 'bad Garmin replies do not crash');
const g1 = IC.garmin.normalise(F.garmin(TODAY), TODAY);
ok(g1.sleep.score === 82 && g1.hrv.lastNight === 58 && g1.battery.wake === 84 && g1.rhr.today === 47 && g1.weight.kg === 76.4 && g1.vo2.cycling.value === 53.8, 'Garmin numbers read correctly', JSON.stringify([g1.sleep.score, g1.hrv.lastNight, g1.battery, g1.rhr, g1.weight, g1.vo2]));
ok(g1.activities.filter(a => a.sport === 'weights')[0].areas.push === 9, 'strength sets mapped to muscle areas');
ok(IC.garmin.cleanKey('  ApiKey: "GCDC_abcdefghijklmnop" ') === 'GCDC_abcdefghijklmnop' && IC.garmin.cleanKey('[GCDC_abcdefghijklmnop]') === 'GCDC_abcdefghijklmnop' && IC.garmin.cleanKey('short') === null, 'key clean-up');

// 18. AI brief and reply parsing
p = run({ days: Array(7).fill(mild) });
const pr = IC.ai.prompt(p);
ok(pr.user.length > 500 && pr.user.length < 16000 && pr.user.indexOf('GCDC') < 0, 'AI brief is compact', String(pr.user.length));
const parsed = IC.ai.parse('```json\n{"headline":"Good to go","review":["Sleep 82","HRV balanced"],"watch":"","picks":{"ride":{"tip":"Hold Z2","wear":"","fuel":"Banana"},"zzz":{"tip":"x"}},"tomorrow":"Row"}\n```', ids(p));
ok(parsed && parsed.review.length === 2 && parsed.picks.ride.fuel === 'Banana' && !parsed.picks.zzz, 'AI reply parsed and filtered');
ok(IC.ai.parse('sorry, no', ids(p)) === null, 'AI nonsense rejected');
ok(IC.ai.fingerprint(p) === IC.ai.fingerprint(run({ days: Array(7).fill(mild) })), 'fingerprint is stable');

// 19. Outlook covers the coming days and keeps to the rules
p = run({ days: Array(7).fill(mild) });
ok(p.outlook.length === 6 && p.week7.length === 7, 'seven-day plan', p.outlook.length + '/' + p.week7.length);
const seq = [p.top[0].id].concat(p.outlook.map(d => d.pick && d.pick.id));
let backToBack = false; for (let i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1] && seq[i] !== 'rest') backToBack = true;
ok(!backToBack, 'outlook never repeats a workout two days running', seq.join());
const count = {}; seq.forEach(s => { count[s] = (count[s] || 0) + 1; });
ok(Object.keys(count).every(k => k === 'rest' || count[k] <= 2), 'outlook keeps to twice a week', JSON.stringify(count));

// 20. Seven-day plan: every pick has a session outline; a rest day appears at most after six days in a row
ok(p.week7.every(e => !e.pick || e.pick.session), 'every planned day has a session outline');
ok(p.week7[0].date === TODAY && p.week7[6].date === U.dateAdd(TODAY, 6), 'plan runs today to today+6', p.week7.map(e => e.date).join());

// 21. Calendar events blocked out: nothing is planned on top of them
p = run({ days: Array(7).fill(mild), busy: { [TODAY]: [{ start: 10 * 60, end: 15 * 60, title: 'Workshop' }] } });
ok(p.top.every(o => !o.window || o.window.end <= 10 * 60 || o.window.start >= 15 * 60), 'sessions avoid a calendar event', p.top.map(o => o.id + (o.window ? U.hhmm(o.window.start) : '')).join());
ok(!opt(p, 'ride').eligible && /calendar/.test(opt(p, 'ride').reason), 'ride ruled out by the calendar, and says so', opt(p, 'ride').reason);
p = run({ days: Array(7).fill(mild), busy: { [U.dateAdd(TODAY, 1)]: [{ start: 9 * 60, end: 16 * 60 }] } });
ok(p.week7[1].pick && (p.week7[1].pick.id === 'rest' || p.week7[1].pick.window.end <= 9 * 60), 'a fully booked tomorrow is planned around', JSON.stringify(p.week7[1].pick && [p.week7[1].pick.id, p.week7[1].pick.window]));

// 22. Body map: a long ride yesterday leaves the quads overworked and the chest fresh; it fades with time
p = run({ garmin: { activities: [[1, '10:30', 'road_biking', 170, { activityTrainingLoad: 210 }]] } });
ok(p.body.known && p.body.parts.quads.state === 'overworked' && p.body.parts.chest.state === 'fresh', 'body map after a long ride', JSON.stringify([p.body.parts.quads.fatigue, p.body.parts.chest.fatigue]));
ok(p.body.parts.quads.freshIn >= 1 && p.body.parts.quads.freshIn <= 3, 'days until fresh is sensible', String(p.body.parts.quads.freshIn));
let p4 = run({ garmin: { activities: [[4, '10:30', 'road_biking', 170, { activityTrainingLoad: 210 }]] } });
ok(p4.body.parts.quads.state === 'fresh', 'quads fresh again four days later', String(p4.body.parts.quads.fatigue));
p = run({ garmin: { activities: [[1, '10:40', 'strength_training', 45, { summarizedExerciseSets: [{ category: 'BENCH_PRESS', sets: 4 }, { category: 'SHOULDER_PRESS', sets: 3 }] }]] } });
ok(p.body.parts.chest.fatigue > p.body.parts.back.fatigue && p.body.parts.quads.fatigue === 0, 'push weights load chest, not legs', JSON.stringify([p.body.parts.chest.fatigue, p.body.parts.back.fatigue]));
ok(!run({ noGarmin: true }).body.known, 'body map says when it has no data');

// 23. Calendar: planned sessions and recorded workouts become events; changes are matched by tag
p = run({ days: Array(7).fill(mild) });
const C = IC.calendar, calOn = { plan: true, past: true, walks: false };
let want = C.desired(p, calOn);
const plans = want.filter(e => e.key.indexOf('plan:') === 0), acts = want.filter(e => e.key.indexOf('act:') === 0);
ok(plans.length === p.week7.filter(e => e.pick && e.pick.id !== 'rest').length && plans.length >= 5, 'one planned event per training day', String(plans.length));
ok(acts.length === 4 && !acts.some(e => /Walk/.test(e.title)), 'recorded workouts without walks', acts.map(e => e.title).join(' | '));
ok(C.desired(p, { plan: true, past: true, walks: true }).filter(e => /^Walk/.test(e.title)).length === 3, 'walks only when asked for');
ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(plans[0].start) && plans[0].end > plans[0].start && /\(planned\)$/.test(plans[0].title), 'event times and title', plans[0].title + ' ' + plans[0].start);
ok(/Food\nBefore:/.test(plans[0].notes) && !/Food\nBefore:/.test(plans[1].notes) && C.readTag(plans[0].notes).key === 'plan:' + TODAY, 'first day carries food and the tag');
let ops = C.diff([], want);
ok(ops.create.length === want.length && !ops.update.length && !ops.remove.length, 'empty calendar -> create all');
const inCal = want.map((e, i) => ({ id: 'ev' + i, title: e.title, start: e.start, end: e.end, notes: e.notes }));
ops = C.diff(inCal, want);
ok(!ops.create.length && !ops.update.length && !ops.remove.length, 'nothing to do when it matches', JSON.stringify(ops));
ok(C.signature(want) === C.signature(C.desired(run({ days: Array(7).fill(mild) }), calOn)), 'signature is stable');
const tomorrowWet = Array(7).fill(mild).map((d, i) => i === 1 ? { temp: [5, 8], rain: { all: 0.6 } } : d);
const p2 = run({ days: tomorrowWet, garmin: { activities: [[0, '10:30', 'road_biking', 150]] } }), want2 = C.desired(p2, calOn);
ops = C.diff(inCal.concat([{ id: 'mine', title: 'Dentist', start: TODAY + 'T12:00', end: TODAY + 'T13:00', notes: 'my own event' }, { id: 'dup', title: 'x', start: 'x', end: 'x', notes: inCal[0].notes }]), want2);
ok(ops.remove.indexOf('mine') < 0 && ops.remove.indexOf('dup') > -1, 'own events untouched, duplicates removed', JSON.stringify(ops.remove));
ok(ops.remove.some(id => /plan:/.test(inCal[Number(id.slice(2))] ? inCal[Number(id.slice(2))].notes : '')) && ops.create.some(e => /act:/.test(e.notes)), 'done today: today\'s plan goes, the recorded ride arrives', JSON.stringify([ops.create.length, ops.update.length, ops.remove.length]));
ok(!ops.remove.some(id => id !== 'dup' && /act:/.test(inCal[Number(id.slice(2))].notes)), 'recorded workouts are never removed');
const icsText = C.ics(want, '2026-12-29T09:00:00Z');
ok(/^BEGIN:VCALENDAR\r\n/.test(icsText) && (icsText.match(/BEGIN:VEVENT/g) || []).length === want.length && /DTSTART:\d{8}T\d{6}Z/.test(icsText) && !/\n[^ \r\n]{76,}/.test(icsText), 'calendar file is well formed');

// 24. Several forecast models blended into one
{
  const base = F.forecast(TODAY, Array(7).fill(mild)), H = base.hourly, multi = { hourly: { time: H.time }, daily: { time: base.daily.time, sunrise_a: base.daily.sunrise, sunset_a: base.daily.sunset }, current: base.current };
  const shift = { a: 0, b: 2, c: -1, d: 9 };
  Object.keys(shift).forEach(m => {
    multi.hourly['temperature_2m_' + m] = H.temperature_2m.map(v => v + shift[m]);
    multi.hourly['apparent_temperature_' + m] = H.apparent_temperature.map(v => v + shift[m]);
    multi.hourly['precipitation_' + m] = H.precipitation.map((v, i) => (m === 'd' && i % 24 === 13 + 1) ? 2 : ((m === 'a' || m === 'b' || m === 'c') && i % 24 === 16 + 1 ? 0.3 : 0));
    multi.hourly['weather_code_' + m] = H.weather_code.map((v, i) => (m === 'd' && i % 24 === 13) ? 63 : 2);
    multi.hourly['wind_speed_10m_' + m] = H.wind_speed_10m; multi.hourly['wind_gusts_10m_' + m] = H.wind_gusts_10m; multi.hourly['wind_direction_10m_' + m] = H.wind_direction_10m;
    multi.hourly['relative_humidity_2m_' + m] = H.relative_humidity_2m; multi.hourly['snowfall_' + m] = H.snowfall;
    if (m !== 'c') multi.hourly['precipitation_probability_' + m] = H.precipitation_probability;
  });
  multi.hourly.temperature_2m_c = multi.hourly.temperature_2m_c.map((v, i) => i > 150 ? null : v);   // one model stops early
  const single = IC.forecast.normalise(base), wx = IC.forecast.normalise(multi), d = wx.days[2], s = single.days[2];
  ok(wx.blended && wx.models.length === 4 && wx.days.length === single.days.length, 'four models read', wx.models.length + ' ' + wx.days.length);
  ok(Math.abs(d.hours[12].temp - (s.hours[12].temp + 1)) < 0.11, 'temperature is the middle value, not dragged by the outlier', d.hours[12].temp + ' vs ' + s.hours[12].temp);
  ok(d.rain[13] === 0.5 && d.prob[13] === 25 && d.agree[13] === 1, 'one model alone: averaged rain, low agreement', JSON.stringify([d.rain[13], d.prob[13], d.agree[13]]));
  ok(d.prob[16] === 75 && d.agree[16] === 3, 'three of four models: high chance of rain', JSON.stringify([d.rain[16], d.prob[16]]));
  ok(d.sunrise === s.sunrise && d.models.length === 4 && d.tmax > d.tmin, 'daily summary rebuilt from the blend');
  const n = IC.forecast.nowFrom(wx, TODAY, 6 * 60 + 30);
  ok(n && n.chill != null && n.chill < n.temp && IC.forecast.windChill(12, 20) === null, 'wind chill below 10 degrees only', JSON.stringify(n));
  ok(/models=ukmo_seamless,/.test(IC.forecast.url(51.5, 0.1)) && !/models=/.test(IC.forecast.url(51.5, 0.1, true)), 'blend request and single fallback');
}

// Today: a strength session recorded exercise by exercise shows up in the body map and in the "Today" report
{
  const sets = [{ category: 'DEADLIFT', subCategory: 'BARBELL_STRAIGHT_LEG_DEADLIFT', reps: 61, sets: 4 }, { category: 'ROW', subCategory: 'RENEGADE_ROW', reps: 30, sets: 3 }, { category: 'PULL_UP', subCategory: 'LAT_PULLDOWN', reps: 30, sets: 3 },
    { category: 'CURL', subCategory: 'ALTERNATING_INCLINE_DUMBBELL_BICEPS_CURL', reps: 37, sets: 4 }, { category: 'CRUNCH', subCategory: 'REVERSE_CRUNCH', reps: 20, sets: 2 }, { category: 'TRICEPS_EXTENSION', subCategory: 'EZ_BAR_OVERHEAD_TRICEPS_EXTENSION', reps: 30, sets: 3 },
    { category: 'CORE', subCategory: 'RUSSIAN_TWIST', reps: 40, sets: 3 }, { category: 'CRUNCH', subCategory: 'CABLE_CRUNCH', reps: 20, sets: 2 }];
  const M = IC.garmin.musclesOfExercise;
  ok(M('PULL_UP', 'LAT_PULLDOWN').back === 1 && M('CURL', 'X').biceps === 1 && M('TRICEPS_EXTENSION', 'EZ_BAR_OVERHEAD_TRICEPS_EXTENSION').triceps === 1 && !M('TRICEPS_EXTENSION', 'EZ_BAR_OVERHEAD_TRICEPS_EXTENSION').shoulders, 'exercise -> muscle table');
  ok(M('DEADLIFT', 'BARBELL_STRAIGHT_LEG_DEADLIFT').hamstrings === 1 && M('CRUNCH', 'CABLE_CRUNCH').core === 1 && M('LEG_CURL', 'X').hamstrings === 1 && !M('LEG_CURL', 'X').biceps && M('CARDIO', 'X') === null, 'deadlift, crunch, leg curl and cardio mapped correctly');
  const acts = [[0, '09:10', 'walking', 93, { activityTrainingLoad: 8, differenceBodyBattery: -9 }],
    [0, '11:27', 'strength_training', 33, { activityName: 'Maximize Your Upper Body', activityTrainingLoad: 3.2, averageHR: 87, maxHR: 138, aerobicTrainingEffect: 0.2, differenceBodyBattery: -3, activeSets: 24, totalReps: 268, summarizedExerciseSets: sets }],
    [1, '09:07', 'road_biking', 126, { activityTrainingLoad: 48 }], [3, '08:52', 'yoga', 21]];
  let q = run({ garmin: { activities: acts }, now: 14 * 60, log: { [TODAY]: { pick: 'weights', focus: 'push', minutes: 45 } } });
  const B = q.body.parts, B0 = q.bodyBefore.parts;
  ok(q.target.reason === 'done' && !q.target.isToday, 'training done -> plan moves to tomorrow');
  ok(B0.biceps.state === 'fresh' && B.biceps.state === 'recovering' && B.back.state === 'recovering' && B.core.state === 'recovering', 'today\'s sets move biceps, back and core out of fresh', JSON.stringify([B.biceps.fatigue, B.back.fatigue, B.core.fatigue]));
  ok(B.chest.state === 'fresh' && B.chest.fatigue === B0.chest.fatigue && B.triceps.fatigue > B0.triceps.fatigue, 'chest untouched, triceps lightly worked');
  ok(B.biceps.when.indexOf('today') > -1, 'body map says biceps were worked today', B.biceps.when);
  const r = q.todayReport;
  ok(r && r.trained && r.main.label === 'Weights' && r.sessions.length === 2 && r.others[0].label === 'Dog walk', 'today report lists the session and the dog walk', r && r.sessions.map(s => s.label).join());
  ok(r.main.exercises.length === 8 && r.main.exercises[2].name === 'Lat pulldown' && r.main.exercises[2].reps === 10, 'exercises listed with sets and reps');
  ok(r.totals.load === 11 && r.totals.bb === -12 && r.totals.trainMin === 33 && r.totals.walkMin === 93, 'today totals', JSON.stringify(r.totals));
  const rows = {}; r.rows.forEach(x => rows[x.key] = x.text);
  ok(/24 sets and 268 reps/.test(rows.effort) && /under-rates strength/.test(rows.effort), 'effort line judges strength by sets', rows.effort);
  ok(/Worked most: core, biceps and upper back/.test(rows.muscles), 'muscles line', rows.muscles);
  ok(/Weights 1 of 2 this week/.test(rows.week) && /No weights tomorrow/.test(rows.week), 'week and rule line', rows.week);
  ok(/plan was weights for chest, shoulders and triceps/.test(rows.plan) && /mostly back and biceps/.test(rows.plan), 'compares with what was planned', rows.plan);
  ok(/If you have not eaten/.test(rows.refuel) && /^Tomorrow: /.test(rows.next), 'refuel and next lines', rows.refuel);
  ok(!q.top.some(o => o.id === 'weights'), 'weights not offered tomorrow');
  ok(q.muscles.pull.strengthSince === 1 && q.muscles.push.strengthSince !== 1, 'pull counted as strength work, three triceps sets do not count as a push day', JSON.stringify([q.muscles.pull.strengthSince, q.muscles.push.strengthSince]));
  const b = IC.ai.brief(q);
  ok(b.doneToday.length === 2 && b.doneToday[1].exercises.length === 8 && b.todayImpact.length >= 3 && b.plannedForToday === 'weights (push)', 'AI brief carries today\'s session and impact');
  // only the dog walk so far: a short "today so far", still planning today
  q = run({ garmin: { activities: [[0, '08:40', 'walking', 80], [2, '11:00', 'indoor_rowing', 40]] }, now: 10 * 60 + 50 });
  ok(q.target.isToday && q.todayReport && !q.todayReport.trained && q.todayReport.rows.every(x => x.key !== 'muscles' && x.key !== 'refuel'), 'walk only -> today so far, plan stays on today');
  // nothing recorded today -> no card; no Garmin -> no card
  ok(run({}).todayReport === null && run({ noGarmin: true }).todayReport === null, 'no activity today -> no today card');
  // a ride done today: judged by load and zones
  q = run({ garmin: { activities: [[0, '10:30', 'road_biking', 150, { activityTrainingLoad: 180 }], [2, '11:00', 'indoor_rowing', 40]] }, now: 14 * 60 });
  const rr = {}; q.todayReport.rows.forEach(x => rr[x.key] = x.text);
  ok(/Load 180, a hard session/.test(rr.effort) && /zone 2/.test(rr.effort) && /carbohydrate/.test(rr.refuel) && q.body.parts.quads.state !== 'fresh', 'ride done -> load, zones, carbohydrate refuel, quads loaded', rr.effort);
}

// Muscles that need attention drive the weights session and the ranking
{
  const X = IC.intervals;
  // push was trained 4 days ago (fixture), nothing for pull: back and biceps need it most
  let q = run({ days: Array(7).fill({ temp: [2, 4], rain: { all: 0.5 } }) });
  const at = q.attention;
  ok(at.known && at.work.length > 0 && at.work[0].need >= at.work[at.work.length - 1].need && at.groups.pull.need > at.groups.push.need, 'attention ranks untrained fresh muscles first', JSON.stringify(at.order.map(g => g.key + g.need)));
  const wq = opt(q, 'weights');
  ok(wq.eligible && wq.focus.id === 'pull' && /Back and biceps need work most/.test(wq.focus.why), 'weights trains the group that needs it most', wq.focus && wq.focus.why);
  ok(wq.fit.targets.some(x => x.key === 'back') && /Targets muscles that need work/.test(wq.fit.note), 'weights option lists its target muscles');
  // a hard ride yesterday on top of a run: legs in the red -> run loses its hard efforts and is flagged
  q = run({ garmin: { activities: [[1, '10:30', 'road_biking', 170, { activityTrainingLoad: 210 }], [2, '11:00', 'treadmill_running', 60], [5, '10:40', 'strength_training', 45]] }, days: Array(7).fill({ temp: [2, 4], rain: { all: 0.5 } }) });
  const rq = opt(q, 'run');
  ok(q.attention.rest.length > 0 && q.attention.rest.every(x => x.need === 0), 'overworked muscles need rest, not work', JSON.stringify(q.attention.rest.map(x => x.key)));
  ok(rq.eligible && rq.fit.over.length > 0 && rq.intensity !== 'quality' && rq.why.some(w => /in the red/.test(w)), 'run on overworked legs is flagged and kept below hard effort', JSON.stringify([rq.intensity, rq.fit.note]));
  const yq = opt(q, 'yoga');
  ok(yq.fit.helps.length > 0 && yq.why.some(w => /recover/.test(w)), 'yoga offered as help for the overworked muscles');
  const wl = opt(q, 'weights');
  ok(wl.eligible && wl.focus.id !== 'legs', 'no leg weights while legs are overworked', wl.focus && wl.focus.id);

  // Intervals.icu workout text
  const all = [['ride', 'easy', 120], ['ride', 'steady', 120], ['ride', 'steady', 180], ['ride', 'quality', 150], ['run', 'easy', 30], ['run', 'steady', 45], ['run', 'quality', 50], ['row', 'easy', 40], ['row', 'steady', 40], ['row', 'quality', 40],
    ['weights', 'steady', 45, 'push'], ['weights', 'easy', 30, 'legs'], ['weights', 'quality', 45, 'full'], ['yoga', 'flow', 40], ['yoga', 'recovery', 40]];
  const bad = all.filter(c => { const l = X.lint(X.build({ id: c[0], intensity: c[1], durationMin: c[2], focus: c[3] ? { id: c[3] } : null }), c[0], c[2]); return !l.ok || l.totalMin !== c[2]; });
  ok(bad.length === 0, 'every built-in workout passes the Garmin checks and adds up to its planned length', JSON.stringify(bad));
  const ride = X.build({ id: 'ride', intensity: 'steady', durationMin: 150 });
  ok(/^- Easy spin 15m Z1-Z2 HR intensity=warmup$/m.test(ride) && /\n\n3x\n- Tempo 10m Z3 HR intensity=interval\n- Easy 5m Z2 HR intensity=recovery\n\n- /.test(ride), 'ride text: step format and a repeat with one empty line each side', ride);
  ok(!/%|Pace|\dw\b/.test(ride) && X.lint(ride, 'ride').target === 'hr', 'ride uses heart-rate zones only');
  const wt = X.build({ id: 'weights', intensity: 'steady', durationMin: 45, focus: { id: 'push' } });
  ok(/^- Dumbbell bench press 6m press lap intensity=active$/m.test(wt) && !/ HR|%/.test(wt) && /Dumbbell bench press: 3 sets of 8 to 12/.test(wt), 'weights text: press-lap checklist, no targets, sets and reps as notes', wt);
  ok(wt.split('\n').filter(l => /^- /.test(l)).every(l => !/\d/.test(l.replace(/ \d+m( press lap)? intensity=\w+$/, ''))), 'no digits in the step cues');
  // the checks catch what Garmin cannot take
  const L = (t, sp, m) => X.lint(t, sp, m);
  ok(!L('- Warm 10m 55-65% intensity=warmup\n- Main 30m Z2 HR intensity=active', 'ride').ok, 'mixed power and heart rate rejected');
  ok(!L('- Jog 10m Z2 Pace intensity=warmup\n- Run 30m Z2 Pace intensity=active', 'run').ok, 'pace targets rejected for the treadmill');
  ok(!L('- Jog 10m Z1 HR intensity=warmup\n- Run 30m intensity=active', 'run').ok, 'a step without a target rejected when others have one');
  ok(!L('- Bench press 6m Z2 HR press lap intensity=active', 'weights').ok, 'targets rejected for weights');
  ok(!L('- Jog 10m ramp Z1-Z3 HR intensity=warmup\n- Run 30m Z2 HR', 'run').ok, 'ramps rejected');
  ok(!L('- Jog 10m Z1 HR intensity=warmup\nMain set 3x\n- Hard 3m Z4 HR\n- Easy 2m Z1 HR\n\n- Walk 5m Z1 HR', 'run').ok, 'a repeat that is not on its own line rejected');
  ok(!L('- Jog 10m Z1 HR intensity=warmup\n\n3x\n- Hard 3m Z4 HR\n2x\n- Easy 2m Z1 HR\n\n- Walk 5m Z1 HR', 'run').ok, 'nested repeats rejected');
  ok(!L('- Jog 10m Z1 HR intensity=easy\n- Run 30m Z2 HR', 'run').ok && !L('- Jog Z1 HR\n- Run 30m Z2 HR', 'run').ok, 'unknown step type and missing duration rejected');
  ok(!L('- Jog 10m Z1 HR\n- Run 30m Z2 HR\n- Walk 5m Z1 HR', 'run', 90).ok && L('- Jog 10m Z1 HR\n- Run 30m Z2 HR\n- Walk 5m Z1 HR', 'run', 45).ok, 'length must match the planned session');
  const fixed = X.normalise('- Jog 10m Z1 HR intensity=warmup\r\n3x\n- Hard 3m Z4 HR\n- Easy 2m Z1 HR\n\n\n\n- Walk 5m Z1 HR\n');
  ok(fixed === '- Jog 10m Z1 HR intensity=warmup\n\n3x\n- Hard 3m Z4 HR\n- Easy 2m Z1 HR\n\n- Walk 5m Z1 HR' && L(fixed, 'run', 30).totalMin === 30, 'spacing around repeats is tidied', JSON.stringify(fixed));
  // what is sent
  const o = { id: 'run', label: 'Treadmill run', intensity: 'steady', durationMin: 45, session: { title: 'Steady run with a strong finish' } };
  const pay = X.payload(o, '2026-12-30', X.build(o));
  ok(pay.category === 'WORKOUT' && pay.start_date_local === '2026-12-30T00:00:00' && pay.type === 'Run' && pay.external_id === 'health-coach-2026-12-30-run' && pay.name === 'Treadmill run: Steady run with a strong finish' && Object.keys(pay).length === 6, 'event payload', JSON.stringify(pay));
  ok(X.TYPE.ride === 'Ride' && X.TYPE.row === 'Rowing' && X.TYPE.weights === 'WeightTraining' && X.TYPE.yoga === 'Yoga' && !X.TYPE.rest, 'sport types');
  // AI text is used only when it passes
  const good = '- Easy jog 10m Z1-Z2 HR intensity=warmup\n- Steady 14m Z2 HR intensity=active\n\n3x\n- Cadence lift 3m Z3 HR intensity=interval\n- Easy jog 2m Z2 HR intensity=recovery\n\n- Walk 6m Z1 HR intensity=cooldown';
  ok(X.choose(o, good).source === 'ai' && X.choose(o, good).totalMin === 45, 'valid AI steps are used');
  const c2 = X.choose(o, good.replace('Z3 HR', '105%'));
  ok(c2.source === 'builtin' && c2.rejected && c2.rejected.length > 0 && c2.text === X.build(o), 'invalid AI steps fall back to the built-in workout', JSON.stringify(c2.rejected));
  ok(X.choose({ id: 'rest' }, null) === null, 'nothing to send on a rest day');
  const parsed = IC.ai.parse(JSON.stringify({ headline: 'h', review: ['r'], picks: { run: { tip: 't', intervals_description: good } } }), ['run']);
  ok(parsed.picks.run.intervals === good && /intervals_description/.test(IC.ai.SYSTEM) && /ONLY ONE target type/.test(IC.ai.SYSTEM), 'AI reply carries intervals_description and the prompt asks for it');
  q = run({ days: Array(7).fill(mild) });
  const br = IC.ai.brief(q);
  ok(br.sessions.every(s => s.defaultIntervals && s.minutes > 0) && Array.isArray(br.musclesNeedingWork), 'AI brief includes the default steps, minutes and muscles needing work');
}

// ---------- v1.4: the models side by side, the rain card, the day in brief ----------
{
  const W = IC.forecast;
  const row = (tmax, rain, gust) => ({ ok: true, tmax, tmin: tmax - 5, rain, gust });
  let a = W.agreement([row(10, 0, 20), row(10.5, 0, 24), row(11, 0.1, 22), row(10.2, 0, 21), row(9.8, 0, 25)]);
  ok(a.level === 'high' && a.n === 5 && a.wetN === 0 && a.chip === 'All dry' && /^Models agree/.test(a.label) && /All 5 models keep it dry/.test(a.sentence), 'five models in step read as agreeing', JSON.stringify(a));
  a = W.agreement([row(10, 6, 20), row(10, 0, 20), row(10, 5, 20), row(10, 0, 20), row(10, 0.1, 20)]);
  ok(a.level === 'low' && a.wetN === 2 && a.chip === '2/5 wet' && /2 of 5 models bring rain/.test(a.sentence), 'a real split on rain reads as disagreeing', JSON.stringify(a));
  a = W.agreement([row(4, 0, 20), row(9, 0, 20)]);
  ok(a.level === 'low' && /^Both models keep it dry, and highs differ by 5/.test(a.sentence), 'highs five degrees apart read as disagreeing', a.sentence);
  a = W.agreement([row(10, 3, 20), row(11, 2, 28), row(12.5, 4, 30)]);
  ok(a.level === 'medium' && a.chip === 'All wet' && /all wet, 2\.0.3\.0|all wet, 2\.0.4\.0/.test(a.label), 'small differences read as mostly agreeing', JSON.stringify(a));
  a = W.agreement([row(10, 0, 20), { ok: false }]);
  ok(a.level === '' && a.n === 1 && a.chip === '' && /Only one model/.test(a.label), 'one model alone gives no agreement verdict');
  ok(W.rangeText(3, 3) === '3' && W.rangeText(2.04, 6.5, 1) === '2.0\u20136.5', 'ranges are written once when both ends match');

  // compare: each model's own high, low and rain over the day; a model that stops short does not count
  const N = 30, col = (t, mm, n) => ({ temperature_2m: Array.from({ length: N }, (_, i) => i < (n || N) ? t + (i === 14 ? 4 : 0) : null), precipitation: Array.from({ length: N }, (_, i) => i < (n || N) ? mm : null), wind_gusts_10m: Array(N).fill(30), wind_speed_10m: Array(N).fill(15) });
  const M = [Object.assign({ id: 'gfs_seamless' }, col(5, 0)), Object.assign({ id: 'ukmo_seamless' }, col(7, 0.25)), Object.assign({ id: 'meteofrance_seamless' }, col(6, 0, 10))];
  const c = W.compare(M, 0, N);
  const byId = id => c.rows.find(r => r.id === id);
  ok(c.rows.length === 3 && c.rows[0].id === 'ukmo_seamless' && byId('ukmo_seamless').tmax === 11 && byId('ukmo_seamless').tmin === 7 && byId('ukmo_seamless').rain === 6 && byId('gfs_seamless').rain === 0, 'each model gets its own high, low and rain, UK Met Office first', JSON.stringify(c.rows));
  ok(byId('meteofrance_seamless').ok === false && c.agree.n === 2 && c.tLo[14] === 9 && c.tHi[14] === 11 && c.tLo[3] === 5 && c.rHi[0] === 0.25 && c.rLo[0] === 0, 'a model that stops short is left out of the range and the verdict', JSON.stringify(c.agree));

  // rain card
  const wx = (spec, next) => W.normalise(F.forecast(TODAY, [spec, next || { temp: [7, 11] }, {}, {}, {}, {}, {}]));
  let r = W.rainNow(wx({ temp: [7, 11] }), TODAY, 9 * 60 + 30, null);
  ok(r.state === 'dry' && /^Dry next 12 hours$/.test(r.head) && r.bars.length === 12 && r.hours.length === 24 && r.radar === '' && r.stats.next12 === 0, 'dry day: dry next 12 hours', JSON.stringify([r.head, r.sub]));
  r = W.rainNow(wx({ temp: [7, 11], rain: { 12: 1.2, 13: 0.8 } }), TODAY, 9 * 60 + 30, { here: false, nearKm: 22, dir: 'W' });
  ok(r.state === 'soon' && r.head === 'Dry until 11:00' && r.sub === 'then 2.0 mm in 2 h' && r.radar === 'Dry here. Nearest rain 22 km to the W' && Math.abs(r.stats.next3 - 1.6) < 0.01, 'rain within three hours reads as soon, with the radar line beside it', JSON.stringify([r.state, r.head, r.sub, r.radar, r.stats.next3]));
  r = W.rainNow(wx({ temp: [7, 11], rain: { 10: 1, 11: 1, 12: 1 } }), TODAY, 9 * 60 + 30, null);
  ok(r.state === 'wet' && r.head === 'Rain until 12:00' && r.sub === '2.5 mm still to come', 'raining now: until when and how much is left', JSON.stringify([r.head, r.sub]));
  r = W.rainNow(wx({ temp: [7, 11] }), TODAY, 9 * 60 + 30, { here: true, nearKm: null, dir: '' });
  ok(r.state === 'wet' && r.head === 'Raining now' && r.radar === 'Rain over you now', 'radar rain overhead beats a dry forecast');
  r = W.rainNow(wx({ temp: [7, 11] }), TODAY, 9 * 60 + 30, { here: false, nearKm: null, dir: '' });
  ok(r.state === 'dry' && r.radar === 'Clear within 30 km', 'clear radar is reported as clear');
  r = W.rainNow(wx({ temp: [7, 11] }, { temp: [7, 11], rain: { 4: 2 } }), TODAY, 20 * 60, null);
  ok(r.state === 'dry' && r.head === 'Dry until 03:00' && r.bars[7].wet && r.bars[7].date === U.dateAdd(TODAY, 1), 'the card looks past midnight into tomorrow', JSON.stringify([r.head, r.sub]));
  ok(W.rainNow(wx({}), '2020-01-01', 600, null) === null, 'no card for a day outside the forecast');

  // the day in a few words
  const day = (spec) => wx(spec).days.find(d => d.date === TODAY);
  let b = W.brief(day({ temp: [7, 11], wind: 8 }), { isToday: false });
  ok(/dry/i.test(b.headline) && /High of 11\u00b0 about 14:00, low of 7\u00b0/.test(b.summary) && /No rain expected\./.test(b.summary) && /Light winds\./.test(b.summary) && b.watch === '', 'calm dry day in brief', JSON.stringify(b));
  b = W.brief(day({ temp: [7, 11], rain: { 15: 1, 16: 1.5, 17: 0.5 } }), { isToday: true, nowMin: 9 * 60 });
  ok(b.headline === 'Rain 14:00\u201317:00, dry either side' && /3\.0 mm of rain still to come, between 14:00 and 17:00/.test(b.summary), 'one wet spell is named with its hours', JSON.stringify(b));
  b = W.brief(day({ temp: [7, 11], rain: { all: 1 } }), { isToday: false });
  ok(b.headline === 'Wet for most of the day' && /2[34]\.0 mm/.test(b.summary), 'a washout is called a washout', b.headline);
  b = W.brief(wx({ temp: [-3, 2], wind: 8 }, { temp: [-3, 2], wind: 8 }).days.find(d => d.date === TODAY), { isToday: false });
  ok(/, cold$/.test(b.headline) && /^Frost or ice: -3\u00b0 about 02:00\.$/.test(b.watch), 'frost is the thing to watch on a freezing day', JSON.stringify(b));
  b = W.brief(day({ temp: [7, 11], wind: 40, gust: 70 }), { isToday: false });
  ok(/very windy$/.test(b.headline) && /^Gusts near 70 km\/h/.test(b.watch), 'gales are the thing to watch on a stormy day', JSON.stringify(b));
  b = W.brief(day({ temp: [7, 11], rain: { 9: 2 } }), { isToday: true, nowMin: 12 * 60 });
  ok(!/Rain/.test(b.headline) && /No rain expected for the rest of the day\./.test(b.summary), 'rain that has already passed is not mentioned', JSON.stringify(b));
}

// ---------- v1.4: rain radar arithmetic ----------
{
  const R = IC.radarMath;
  const pr = R.project(51.4779, 0.0015, 6);
  ok(pr.n === 64 && Math.floor(pr.x / 256) === 32 && Math.floor(pr.y / 256) === 21 && pr.kmPx > 1.4 && pr.kmPx < 1.6, 'Greenwich sits on tile 32/21 at zoom 6, about 1.5 km a pixel', JSON.stringify(pr));
  const g = R.grid(51.4779, 0.0015, 6, 512, 240);
  const here = g.tiles.find(t => t.x === 32 && t.y === 21);
  ok(here && g.tiles.length === g.cols * g.rows && g.tiles.every(t => t.x >= 0 && t.x < 64 && t.y >= 0 && t.y < 64) && here.left <= 0 && here.left > -256 && here.top <= 0 && here.top > -256, 'the tile under the place is in the grid, with the place inside it', JSON.stringify(g));
  ok(g.px === here.col * 256 - here.left && g.py === here.row * 256 - here.top, 'the place in the mosaic matches the tile offsets', JSON.stringify([g.px, g.py, here]));
  const edge = R.grid(51.5, -179.9, 6, 512, 240);
  ok(edge.tiles.some(t => t.x === 63) && edge.tiles.some(t => t.x === 0), 'the grid wraps round the date line');
  const blob = (cx, cy, rad) => (x, y) => (Math.abs(x - cx) <= rad && Math.abs(y - cy) <= rad) ? 200 : 0;
  let o = R.scan(blob(300, 300, 3), 300, 300, 1.5);
  ok(o.here === true && o.nearKm === null, 'rain over the place');
  o = R.scan(blob(290, 300, 2), 300, 300, 1.5);
  ok(o.here === false && o.nearKm >= 10 && o.nearKm <= 13 && o.dir === 'W', 'rain to the west, with its distance', JSON.stringify(o));
  o = R.scan(blob(300, 285, 2), 300, 300, 1.5);
  ok(!o.here && o.dir === 'N' && o.nearKm >= 17 && o.nearKm <= 21, 'rain to the north', JSON.stringify(o));
  o = R.scan(blob(340, 300, 2), 300, 300, 1.5);
  ok(!o.here && o.nearKm === null, 'rain beyond 30 km is not reported', JSON.stringify(o));
  o = R.scan((x, y) => (x === 305 && y === 300) ? 255 : 0, 300, 300, 1.5);
  ok(!o.here && o.nearKm === null, 'a single speckle is ignored');
  o = R.scan((x, y) => (Math.abs(x - 300) <= 3 && Math.abs(y - 300) <= 3) ? 40 : 0, 300, 300, 1.5);
  ok(!o.here && o.nearKm === null, 'a faint haze is ignored');
  const list = { host: 'https://tilecache.rainviewer.com', radar: { past: [3, 1, 2, 5, 4, 7, 6, 8].map(n => ({ time: n * 600, path: '/v2/radar/' + n })).concat([{ time: 'x', path: '/v2/radar/bad' }, { time: 9000, path: 'http://evil.example/x' }]) } };
  const fr = R.frames(list);
  ok(fr && fr.frames.length === 6 && fr.frames[0].time === 1800 && fr.frames[5].time === 4800 && fr.frames.every(f => /^\/v2\/radar\/\d$/.test(f.path)), 'the newest six radar pictures, oldest first, odd entries dropped', JSON.stringify(fr));
  ok(R.frames({ host: 'https://evil.example', radar: { past: [] } }) === null && R.frames({ host: 'http://tilecache.rainviewer.com', radar: { past: [] } }) === null && R.frames({ host: 'https://rainviewer.com.evil.example', radar: { past: [] } }) === null && R.frames(null) === null, 'radar pictures are only taken from rainviewer.com over https');
  ok(R.radarUrl('https://tilecache.rainviewer.com', '/v2/radar/abc', 6, 32, 21) === 'https://tilecache.rainviewer.com/v2/radar/abc/256/6/32/21/2/1_1.png' && R.mapUrl('base', 6, 32, 21) === 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/6/21/32' && /World_Light_Gray_Reference\/MapServer\/tile\/6\/21\/32$/.test(R.mapUrl('labels', 6, 32, 21)), 'picture addresses');
}

// ---------- v1.4: ask for a workout ----------
{
  const C = IC.custom, X = IC.intervals;
  const now = { date: TODAY, min: 9 * 60 + 30 };
  const P = run({ days: Array(7).fill(mild) });
  // reading the request without the AI
  let g = C.guess('40 minute easy row', P);
  ok(g.sport === 'row' && g.minutes === 40 && g.effort === 'easy' && g.day === 'today' && g.named && g.saidMinutes && g.saidEffort && !g.other, 'plain request read: sport, length, effort', JSON.stringify(g));
  g = C.guess('hard treadmill intervals tomorrow for an hour', P);
  ok(g.sport === 'run' && g.minutes === 60 && g.effort === 'hard' && g.day === 'tomorrow' && g.saidDay, 'tomorrow, an hour, hard', JSON.stringify(g));
  g = C.guess('dumbbells for shoulders and chest', P);
  ok(g.sport === 'weights' && g.focus === 'push' && g.minutes === 45 && !g.saidMinutes && !g.saidEffort, 'weights with a push focus and the usual length', JSON.stringify(g));
  ok(C.guess('leg day 30 min', P).focus === 'legs' && C.guess('back and biceps', P).focus === 'pull' && C.guess('full body weights', P).focus === 'full', 'weights focus from the muscles named');
  g = C.guess('something short', P);
  ok(!g.named && g.sport === P.top.filter(o => C.LABEL[o.id])[0].id, 'no sport named: the coach\u2019s top pick', JSON.stringify(g));
  g = C.guess('1 km swim', P);
  ok(!g.named && g.other === 'swim' && C.guess('swim then a 20 min row', P).other === '' && C.guess('swim then a 20 min row', P).sport === 'row', 'a sport outside the kit list is flagged unless a known one is named too', JSON.stringify(g));
  ok(C.guess('yoga', P, 'ride').sport === 'ride' && C.guess('2h ride', P).minutes === 120 && C.guess('5 hour ride', P).minutes === 300 && C.guess('9 hour ride', P).minutes === 300 && C.guess('2 min yoga', P).minutes >= 10, 'the AI\u2019s sport wins and lengths are kept within sensible limits');
  ok(C.minutesIn('1h30 ride') === 90 && C.minutesIn('1.5 hours') === 90 && C.minutesIn('row 30') === 30 && C.minutesIn('half an hour') === 30 && C.minutesIn('45mins') === 45 && C.minutesIn('easy row') === 0, 'lengths read from the usual ways of writing them');
  // the app's own session
  ['ride', 'run', 'row', 'weights', 'yoga'].forEach(sp => ['easy', 'steady', 'hard'].forEach(ef => {
    const gg = C.guess((sp === 'ride' ? '120' : '30') + ' min ' + sp, P); gg.effort = ef;
    const r = C.builtin(gg, now);
    ok(r.ok && r.source === 'builtin' && r.sport === sp && r.minutes === gg.minutes && r.title && r.date === TODAY && X.lint(r.text, sp, r.minutes).ok, 'built-in ' + ef + ' ' + sp + ' passes the Garmin checks and adds up', JSON.stringify([r.minutes, r.errors]));
  }));
  [20, 25, 35, 50].forEach(m => { const r = C.builtin(C.guess(m + ' min yoga', P), now); ok(r.ok && r.minutes === m, 'built-in yoga of ' + m + ' min adds up', String(r.minutes)); });
  const tm = C.builtin(Object.assign(C.guess('25 min row tomorrow', P)), now, { fallback: 'x' });
  ok(tm.date === U.dateAdd(TODAY, 1) && tm.fallback === 'x', 'tomorrow lands on tomorrow\u2019s date');
  // the AI's answer
  const steps = '- easy jog 10m Z1-Z2 HR intensity=warmup\n3x\n- 3 min hard 3m Z4 HR intensity=interval\n- easy 2m Z1 HR intensity=recovery\n- walk 5m Z1 HR intensity=cooldown';
  const reply = '```json\n' + JSON.stringify({ sport: 'Run', title: 'Short hills', day: 'Tomorrow', minutes: 30, effort: 'hard', summary: 's', why: 'w', caution: '', intervals_description: steps }) + '\n```';
  const sp = C.parse(reply);
  ok(sp && sp.sport === 'run' && sp.day === 'tomorrow' && sp.minutes === 30 && sp.effort === 'hard' && sp.intervals === steps, 'AI reply read, code fence and capitals and all', JSON.stringify(sp));
  ok(C.parse('no json here') === null && C.parse('{"sport":"swim"}') === null && C.parse('{"sport":"none","caution":"c"}').sport === 'none' && C.parse(null) === null, 'unreadable replies and unknown sports are refused');
  const tidy = C.tidy(steps);
  ok(tidy === '- Easy jog 10m Z1-Z2 HR intensity=warmup\n\n3x\n- Hard 3m Z4 HR intensity=interval\n- Easy 2m Z1 HR intensity=recovery\n\n- Walk 5m Z1 HR intensity=cooldown', 'steps tidied: capitals, no digits in cues, cool-down lifted out of the repeat, one empty line round it', JSON.stringify(tidy));
  let a = C.fromAI(sp, now);
  ok(a.ok && a.source === 'ai' && a.minutes === 30 && a.date === U.dateAdd(TODAY, 1) && a.title === 'Short hills' && a.text === tidy, 'a sound AI workout is accepted', JSON.stringify(a.errors));
  a = C.fromAI(Object.assign({}, sp, { intervals: steps.replace('Z4 HR', '105%') }), now);
  ok(!a.ok && a.errors.length > 0, 'mixed targets are refused', JSON.stringify(a.errors));
  a = C.fromAI(Object.assign({}, sp, { minutes: 60 }), now);
  ok(!a.ok, 'steps that do not add up to the stated length are refused');
  ok(!C.fromAI(Object.assign({}, sp, { sport: 'none' }), now).ok && !C.fromAI(Object.assign({}, sp, { intervals: '' }), now).ok && !C.fromAI(null, now).ok, 'no sport or no steps is refused');
  // what is sent
  const res = C.fromAI(sp, now), pay = C.payload(res);
  ok(C.key(res) === U.dateAdd(TODAY, 1) + '-custom-run' && pay.external_id === 'health-coach-' + U.dateAdd(TODAY, 1) + '-custom-run' && pay.category === 'WORKOUT' && pay.type === 'Run' && pay.name === 'Short hills' && pay.description === tidy && pay.start_date_local === U.dateAdd(TODAY, 1) + 'T00:00:00' && Object.keys(pay).length === 6, 'on-demand payload, kept apart from the daily pick', JSON.stringify(pay));
  ok(pay.external_id !== X.payload({ id: 'run', label: 'Treadmill run', session: { title: 't' } }, U.dateAdd(TODAY, 1), tidy).external_id, 'an on-demand run does not overwrite the planned run');
  // heads-up
  const late = { date: TODAY, min: 15 * 60 + 40 };
  let n = C.notes(P, C.builtin(C.guess('40 min row', P), late), late, '');
  ok(n.some(x => /after your usual 16:00 finish/.test(x)), 'a session that would run past 16:00 says so', JSON.stringify(n));
  n = C.notes(P, C.builtin(C.guess('2h ride', P), late), late, '');
  ok(n.some(x => /Not enough daylight/.test(x)), 'a late ride says there is not enough daylight', JSON.stringify(n));
  const wetP = run({ days: [{ temp: [7, 11], rain: { 12: 1, 13: 1 }, sunrise: '08:06', sunset: '15:58' }].concat(Array(6).fill(mild)) });
  n = C.notes(wetP, C.builtin(C.guess('2h ride', wetP), now), now, '');
  ok(n.some(x => /Rain is forecast during the ride/.test(x)), 'a ride into rain says so', JSON.stringify(n));
  const coldP = run({ days: [{ temp: [1, 4], sunrise: '08:06', sunset: '15:58' }].concat(Array(6).fill(mild)) });
  n = C.notes(coldP, C.builtin(C.guess('2h ride', coldP), now), now, '');
  ok(n.some(x => /below your 5\u00b0 limit/.test(x)), 'a ride below five degrees says so', JSON.stringify(n));
  n = C.notes(P, C.builtin(C.guess('20 min easy yoga', P), now), now, '');
  ok(Array.isArray(n) && !n.some(x => /daylight|Rain|limit|16:00/.test(x)), 'a short morning yoga session raises nothing about weather or time', JSON.stringify(n));
  // prompt and ideas
  const pr = C.prompt(P, 'say "hi" 30 min row', now, null), pr2 = C.prompt(P, 'x', now, { errors: ['e1'], text: 'T' });
  ok(pr.system === C.SYSTEM && /ONLY ONE target type/.test(C.SYSTEM) && /intervals_description/.test(C.SYSTEM) && /His request: "say 'hi' 30 min row"/.test(pr.user) && /could not be used/.test(pr2.user) && /e1/.test(pr2.user), 'the prompt carries the request, the Garmin rule and, on a retry, what was wrong');
  ok(C.plain('3 min hard') === 'hard' && C.plain('Bench press 3 sets of 10') === 'Bench press' && C.plain('Row 500m at 24 spm') === 'Row' && C.plain('4x4 efforts Z4') === 'efforts' && C.plain('Easy spin') === 'Easy spin' && C.plain('Push-ups 2 x 12') === 'Push-ups', 'numbers and their units are taken out of step names', JSON.stringify(['3 min hard', 'Bench press 3 sets of 10', 'Row 500m at 24 spm', '4x4 efforts Z4', 'Push-ups 2 x 12'].map(C.plain)));
  const id = C.ideas(P);
  ok(id.length >= 3 && id.length <= 4 && id.every(t => { const q = C.guess(t, P); return q.named && C.builtin(q, now).ok; }), 'every ready-made idea can be built', JSON.stringify(id));
}

console.log(passed + ' passed, ' + failed + ' failed');
if (process.argv.indexOf('--show') > -1) {
  p = run({ days: Array(7).fill(mild) });
  console.log(JSON.stringify({ readiness: p.readiness, top: p.top.map(o => ({ id: o.id, window: o.window && U.hhmm(o.window.start) + '-' + U.hhmm(o.window.end), rank: Math.round(o.rank), intensity: o.intensity, why: o.why, session: o.session, wear: o.wear, eat: o.eat, muscles: o.muscles })), notToday: p.notToday.map(o => o.id + ': ' + o.reason), outlook: p.outlook, walk: p.todayWalk.note + ' | ' + p.todayWalk.wear, muscles: Object.values(p.muscles).map(m => m.label + ' - ' + m.text) }, null, 1));
}
process.exit(failed ? 1 : 0);
