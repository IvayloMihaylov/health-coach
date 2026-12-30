/* Health Coach - the coach's decision logic. Pure functions: forecast + Garmin numbers + settings in, a plan out.
   The hard rules (dog walk, daylight, dry roads, 5 degrees, twice a week, never two days running) are enforced
   here, so they hold whether or not an AI key is present. */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
IC.engine = (function () {
  'use strict';
  var U = IC.util;

  var SPORTS = {
    ride: { label: 'Outdoor ride', short: 'Ride', icon: 'bike' },
    run: { label: 'Treadmill run', short: 'Run', icon: 'run' },
    row: { label: 'Indoor row', short: 'Row', icon: 'row' },
    weights: { label: 'Weights', short: 'Weights', icon: 'weights' },
    yoga: { label: 'Yoga', short: 'Yoga', icon: 'yoga' },
    rest: { label: 'Recovery day', short: 'Rest', icon: 'rest' }
  };
  var TRAIN = ['ride', 'run', 'row', 'weights', 'yoga'];

  var DEFAULTS = {
    place: { name: 'Greenwich', lat: 51.4779, lon: 0.0015 },
    walk: { start: '08:00', end: '10:00' },
    dayStart: '06:30',
    lastFinish: '16:00',
    buffer: 30,
    ride: { minTemp: 5, minHours: 2, maxHours: 3, duskBuffer: 30 },
    minutes: { run: 45, row: 40, weights: 45, yoga: 40 },
    maxPerWeek: 2,
    noBackToBack: true,
    autoUpdate: false,          // false = only the Update everything button fetches anything or uses the AI
    weightKg: 75,
    protein: { low: 120, high: 135 },
    diet: 'No special diet. Protein with every meal, and more carbohydrate around long sessions.',
    ai: { provider: 'auto', geminiModel: 'auto', openaiModel: 'auto', notes: '' },
    feel: { date: null, value: null },
    calendar: { enabled: false, id: '', name: '', plan: true, past: true, walks: false, avoid: [] }
  };

  function merge(base, extra) {
    var out = Array.isArray(base) ? base.slice() : {};
    var k;
    for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) ? merge(base[k], {}) : base[k];
    for (k in (extra || {})) {
      if (!Object.prototype.hasOwnProperty.call(extra, k) || extra[k] === undefined) continue;
      if (extra[k] && typeof extra[k] === 'object' && !Array.isArray(extra[k]) && out[k] && typeof out[k] === 'object') out[k] = merge(out[k], extra[k]);
      else out[k] = extra[k];
    }
    return out;
  }
  function settings(saved) {
    var s = merge(DEFAULTS, saved || {});
    s.ride.minHours = U.clamp(U.num(Number(s.ride.minHours), 2), 1, 6);
    s.ride.maxHours = U.clamp(U.num(Number(s.ride.maxHours), 3), s.ride.minHours, 8);
    s.ride.minTemp = U.num(Number(s.ride.minTemp), 5);
    s.autoUpdate = s.autoUpdate === true;
    s.maxPerWeek = U.clamp(Math.round(U.num(Number(s.maxPerWeek), 2)), 1, 7);
    s.weightKg = U.clamp(U.num(Number(s.weightKg), 75), 35, 200);
    ['run', 'row', 'weights', 'yoga'].forEach(function (k) { s.minutes[k] = U.clamp(Math.round(U.num(Number(s.minutes[k]), DEFAULTS.minutes[k]) / 5) * 5, 15, 120); });
    return s;
  }
  function times(cfg) {
    return {
      walkStart: U.parseHHMM(cfg.walk.start, 480), walkEnd: U.parseHHMM(cfg.walk.end, 600),
      dayStart: U.parseHHMM(cfg.dayStart, 390), lastFinish: U.parseHHMM(cfg.lastFinish, 960), buffer: U.num(Number(cfg.buffer), 30)
    };
  }

  var isThunder = function (c) { return c >= 95; };
  var isSnow = function (c) { return (c >= 71 && c <= 77) || c === 85 || c === 86; };
  var isFreezing = function (c) { return c === 56 || c === 57 || c === 66 || c === 67 || c === 48; };
  var isFog = function (c) { return c === 45 || c === 48; };

  /* ---- Half-hour slots for one day ---- */
  function slots(day) {
    var out = [];
    for (var i = 0; i < 48; i++) {
      var t = i * 30, h = Math.floor(t / 60), f = ((t + 15) % 60) / 60;
      var a = day.hours[h], b = day.hours[h + 1] || a;
      out.push({
        t: t, temp: U.lerp(a.temp, b.temp, f), feels: U.lerp(a.feels, b.feels, f), wind: U.lerp(a.wind, b.wind, f),
        gust: U.lerp(a.gust, b.gust, f), dir: f < 0.5 ? a.dir : b.dir, code: Math.max(a.code, b.code),
        rain: day.rain[h] || 0, snow: (day.snow && day.snow[h]) || 0,
        prob: day.prob[h] == null ? (day.rain[h] > 0 ? 100 : 0) : day.prob[h]
      });
    }
    return out;
  }
  function stats(sl, start, end) {
    var o = { n: 0, rain: 0, rainPeak: 0, prob: 0, feels: 0, temp: 0, tempMin: 99, tempMax: -99, feelsMin: 99, wind: 0, gust: 0, dirX: 0, dirY: 0, thunder: false, snow: false, fog: false, freezing: false, code: 0 };
    for (var i = 0; i < sl.length; i++) {
      var s = sl[i];
      if (s.t < start || s.t >= end) continue;
      o.n++; o.rain += s.rain / 2; o.rainPeak = Math.max(o.rainPeak, s.rain); o.prob = Math.max(o.prob, s.prob);
      o.feels += s.feels; o.temp += s.temp; o.tempMin = Math.min(o.tempMin, s.temp); o.tempMax = Math.max(o.tempMax, s.temp);
      o.feelsMin = Math.min(o.feelsMin, s.feels); o.wind = Math.max(o.wind, s.wind); o.gust = Math.max(o.gust, s.gust);
      o.dirX += Math.sin(s.dir * Math.PI / 180); o.dirY += Math.cos(s.dir * Math.PI / 180);
      o.code = Math.max(o.code, s.code);
      if (isThunder(s.code)) o.thunder = true;
      if (isSnow(s.code) || s.snow > 0) o.snow = true;
      if (isFog(s.code)) o.fog = true;
      if (isFreezing(s.code)) o.freezing = true;
    }
    if (o.n) { o.feels /= o.n; o.temp /= o.n; o.dir = (Math.atan2(o.dirX, o.dirY) * 180 / Math.PI + 360) % 360; }
    return o;
  }
  function overlaps(a0, a1, b0, b1) { return a0 < b1 && b0 < a1; }

  /* ---- Looking back across midnight: rain that has fallen, how cold the night was ---- */
  function hourBack(days, di, h) { // h may be negative: counts back into earlier days
    while (h < 0 && di > 0) { di--; h += 24; }
    if (h < 0 || !days[di]) return null;
    return { rain: days[di].rain[h] || 0, snow: (days[di].snow && days[di].snow[h]) || 0, temp: days[di].hours[h].temp };
  }
  function rainBefore(days, di, startMin, hours) {
    var sum = 0, h0 = Math.floor(startMin / 60);
    for (var k = 1; k <= hours; k++) { var x = hourBack(days, di, h0 - k); if (x) sum += x.rain; }
    return sum;
  }
  function snowBefore(days, di, startMin, hours) {
    var sum = 0, h0 = Math.floor(startMin / 60);
    for (var k = 1; k <= hours; k++) { var x = hourBack(days, di, h0 - k); if (x) sum += x.snow; }
    return sum;
  }
  function nightMin(days, di, startMin) { // coldest air temperature from 18:00 the evening before up to the start
    var lo = 99, h0 = Math.floor(startMin / 60);
    for (var h = h0; h >= -6; h--) { var x = hourBack(days, di, h); if (x) lo = Math.min(lo, x.temp); }
    return lo;
  }

  /* =====================================================================================
     READINESS: one 0-100 number from sleep, HRV, Body Battery, resting heart rate and load
     ===================================================================================== */
  var HARD_LOAD = 150;
  var LOAD_FACTOR = { ride: 1.0, run: 1.3, row: 1.2, weights: 0.8, yoga: 0.3, walk: 0.25, other: 0.8 };
  function loadOf(a) { return U.isNum(a.load) && a.load > 0 ? a.load : Math.round(a.durationMin * (LOAD_FACTOR[a.sport] || 0.8)); }
  function isHard(a) {
    return loadOf(a) >= HARD_LOAD || (U.isNum(a.aerobicTE) && a.aerobicTE >= 3.8) || (U.isNum(a.anaerobicTE) && a.anaerobicTE >= 2.5) ||
      (a.sport === 'ride' && a.durationMin >= 150) || (a.sport === 'run' && a.durationMin >= 75);
  }
  function loadBetween(acts, from, to) { // inclusive dates
    return acts.reduce(function (s, a) { return (a.date >= from && a.date <= to) ? s + loadOf(a) : s; }, 0);
  }

  function readiness(m, date, feel) {
    var parts = [], flags = [];
    function add(key, label, value, score, weight, note) { parts.push({ key: key, label: label, value: value, score: score == null ? null : Math.round(U.clamp(score, 0, 100)), weight: weight, note: note || '' }); }
    var cap = 100;
    if (m) {
      var s = m.sleep;
      if (s) {
        var sc = s.score;
        if (sc == null && s.seconds) sc = U.clamp(s.seconds / ((s.needMin || 480) * 60), 0, 1.05) * 82;
        var hrs = s.seconds ? Math.floor(s.seconds / 3600) + ' h ' + U.pad2(Math.round((s.seconds % 3600) / 60)) : '';
        add('sleep', 'Sleep', s.score != null ? String(s.score) : hrs, sc, 0.30, s.score != null && hrs ? hrs + ' asleep' : '');
        if (sc != null && sc < 50) { cap = Math.min(cap, 55); flags.push('Poor sleep last night'); }
        if (s.seconds && s.seconds < 5.5 * 3600) flags.push('Short night: under 5 h 30');
      } else add('sleep', 'Sleep', null, null, 0.30, 'No sleep recorded yet');

      var h = m.hrv, hb = m.hrvBase;
      if (h && (h.status || U.isNum(h.lastNight))) {
        var base = { BALANCED: 86, UNBALANCED: 56, LOW: 36, POOR: 16 }[h.status];
        var hs = base == null ? null : base;
        if (U.isNum(h.lastNight) && hb) {
          if (h.lastNight < hb.low) { var drop = (hb.low - h.lastNight) / hb.low; var v = U.clamp(60 - drop * 220, 12, 60); hs = hs == null ? v : Math.min(hs, v + 10); }
          else if (hs == null) hs = 84;
        }
        var note = hb && U.isNum(h.lastNight) ? 'usual ' + hb.low + '\u2013' + hb.high + ' ms' : (U.isNum(h.weeklyAvg) ? '7-day avg ' + h.weeklyAvg + ' ms' : '');
        add('hrv', 'HRV', U.isNum(h.lastNight) ? h.lastNight + ' ms' : (h.status || ''), hs, 0.28, (h.status ? h.status.charAt(0) + h.status.slice(1).toLowerCase() : '') + (note ? (h.status ? ' \u00b7 ' : '') + note : ''));
        if (h.status === 'POOR') { cap = Math.min(cap, 52); flags.push('HRV is poor'); }
        else if (h.status === 'LOW') { cap = Math.min(cap, 62); flags.push('HRV is low'); }
        else if (h.status === 'UNBALANCED') flags.push('HRV is unbalanced');
      } else add('hrv', 'HRV', null, null, 0.28, 'No overnight HRV yet');

      var b = m.battery || {};
      var bv = U.isNum(b.wake) ? b.wake : (U.isNum(b.peak) ? b.peak : null);
      if (bv != null) {
        add('battery', 'Body Battery', (U.isNum(b.now) ? b.now : bv) + '', U.curve([[20, 10], [40, 35], [60, 62], [75, 82], [90, 96], [100, 100]], bv), 0.20,
          (U.isNum(b.wake) ? 'woke at ' + b.wake : 'peak ' + bv) + (U.isNum(b.now) ? ' \u00b7 now ' + b.now : ''));
        if (bv < 30) { cap = Math.min(cap, 50); flags.push('Body Battery barely recharged'); }
      } else add('battery', 'Body Battery', null, null, 0.20, 'No reading yet');

      var r = m.rhr || {};
      if (U.isNum(r.today) && U.isNum(r.base)) {
        var d = r.today - r.base;
        add('rhr', 'Resting HR', r.today + ' bpm', U.curve([[-3, 92], [0, 82], [2, 68], [4, 48], [6, 30], [9, 10]], d), 0.10,
          (d === 0 ? 'same as' : (Math.abs(d) + (d > 0 ? ' above' : ' below'))) + ' your 7-day ' + r.base);
        if (d >= 5) flags.push('Resting heart rate is ' + d + ' bpm above normal');
      } else if (U.isNum(r.today)) add('rhr', 'Resting HR', r.today + ' bpm', null, 0.10, '');

      var acts = m.activities || [];
      var acute = loadBetween(acts, U.dateAdd(date, -3), U.dateAdd(date, -1)) / 3;
      var chronic = loadBetween(acts, U.dateAdd(date, -13), U.dateAdd(date, -1)) / 13;
      var week = loadBetween(acts, U.dateAdd(date, -7), U.dateAdd(date, -1));
      if (chronic >= 8) {
        var ratio = acute / chronic;
        add('load', 'Training load', Math.round(week) + '', U.curve([[0.4, 92], [1.0, 80], [1.4, 60], [1.8, 40], [2.5, 20]], ratio), 0.08,
          'last 7 days' + (ratio >= 1.5 ? ' \u00b7 last 3 days well above usual' : (ratio <= 0.6 ? ' \u00b7 light few days' : '')));
        if (ratio >= 1.7) flags.push('Last three days were much harder than your usual');
      } else if (m.has && m.has.activities) add('load', 'Training load', Math.round(week) + '', 88, 0.05, 'last 7 days \u00b7 light fortnight');

      if (m.stress && U.isNum(m.stress.sleep)) add('stress', 'Sleep stress', Math.round(m.stress.sleep) + '', U.curve([[10, 95], [20, 80], [30, 55], [45, 25]], m.stress.sleep), 0.04, 'average overnight');
    }
    var wsum = 0, total = 0, core = 0;
    parts.forEach(function (p) { if (p.score != null) { wsum += p.weight; total += p.score * p.weight; if (p.key === 'sleep' || p.key === 'hrv' || p.key === 'battery') core++; } });
    if (core === 1) cap = Math.min(cap, 76);   // one reading alone (e.g. before the watch has synced sleep) is not enough to call the day "fresh"
    var score = (core > 0 && wsum > 0) ? Math.round(Math.min(cap, total / wsum)) : null;
    var level = score == null ? 'normal' : (score >= 78 ? 'fresh' : (score >= 58 ? 'normal' : (score >= 40 ? 'tired' : 'drained')));
    var source = score == null ? 'none' : 'garmin';
    if (feel && feel.date === date && feel.value && feel.value !== 'auto') { level = feel.value; source = 'you'; }
    var TEXT = {
      fresh: ['Fresh', 'Well recovered. A good day for a harder or longer session.'],
      normal: ['Normal', 'Recovered enough to train as planned.'],
      tired: ['Tired', 'Recovery is behind. Keep today easy.'],
      drained: ['Run down', 'Your body is asking for rest. Recovery comes first today.']
    };
    return {
      score: score, level: level, source: source, label: TEXT[level][0],
      headline: score == null && source === 'none' ? 'No Garmin recovery data yet, so the plan assumes a normal day.' : TEXT[level][1] + (core === 1 && source === 'garmin' ? ' Sleep or HRV has not arrived from your watch yet, so this is a rough reading.' : ''),
      parts: parts, flags: flags
    };
  }

  /* =====================================================================================
     HISTORY: what was done, per sport, in the days before `date`
     ===================================================================================== */
  var COUNTS_FROM_MIN = 15;
  function historyFor(acts, date) {
    var h = {};
    TRAIN.forEach(function (s) { h[s] = { days: [], last: null, yesterday: false, today: false }; });
    var seen = {};
    acts.forEach(function (a) {
      if (!h[a.sport] || a.durationMin < COUNTS_FROM_MIN) return;
      var diff = U.dayDiff(a.date, date); // days before `date`
      if (diff < 0) return;
      var rec = h[a.sport];
      if (diff === 0) { rec.today = true; return; }
      if (!rec.last || a.date > rec.last) rec.last = a.date;
      if (diff === 1) rec.yesterday = true;
      if (diff >= 1 && diff <= 6 && !seen[a.sport + a.date]) { seen[a.sport + a.date] = 1; rec.days.push(a.date); }
    });
    TRAIN.forEach(function (s) { h[s].days.sort(); h[s].since = h[s].last ? U.dayDiff(h[s].last, date) : null; });
    return h;
  }
  function trainedOn(acts, date) {
    return acts.filter(function (a) { return a.date === date && TRAIN.indexOf(a.sport) > -1 && a.durationMin >= COUNTS_FROM_MIN; });
  }
  function streakBefore(acts, date) {
    var n = 0;
    for (var i = 1; i <= 13; i++) { if (trainedOn(acts, U.dateAdd(date, -i)).length) n++; else break; }
    return n;
  }

  /* ---- Muscle areas: how recently and how hard each was worked ---- */
  var AREAS = { legs: 'Legs & glutes', pull: 'Back & biceps', push: 'Chest, shoulders & triceps', core: 'Core', mobility: 'Mobility' };
  var AREA_SHARE = {
    ride: { legs: 1.0, core: 0.1 }, run: { legs: 1.15, core: 0.2 }, row: { legs: 0.6, pull: 0.6, core: 0.3 },
    yoga: { mobility: 1.0, core: 0.3 }, walk: { legs: 0.15 }, other: { legs: 0.3, core: 0.1 }
  };
  function areaShare(a, log) {
    if (a.sport !== 'weights') return AREA_SHARE[a.sport] || {};
    var keys = Object.keys(a.areas || {});
    if (keys.length) {
      var tot = keys.reduce(function (s, k) { return s + a.areas[k]; }, 0), out = {};
      keys.forEach(function (k) { out[k] = 1.3 * a.areas[k] / tot; });
      return out;
    }
    var f = log && log[a.date] && log[a.date].focus;
    if (f === 'push') return { push: 1.0, core: 0.3 };
    if (f === 'pull') return { pull: 1.0, core: 0.3 };
    if (f === 'legs') return { legs: 1.0, core: 0.3 };
    return { push: 0.4, pull: 0.4, legs: 0.4, core: 0.3 };
  }
  /* One strength set adds this much fatigue to the muscle that does the work (so about 5 sets = "recovering", 11 = "overworked"). */
  var SET_FATIGUE = 0.11, SET_AREA = 0.09;
  /* What one activity adds to each area before it fades: { area: { f: fatigue, main: counts as "worked", strength: counts as strength work } } */
  function areaLoad(a, log) {
    var out = {}, keys = a.sport === 'weights' ? Object.keys(a.areas || {}) : [];
    if (keys.length) { // Garmin recorded the exercises: count the sets
      keys.forEach(function (k) { out[k] = { f: a.areas[k] * SET_AREA, main: a.areas[k] >= 2, strength: a.areas[k] >= 4 }; });
      return out;
    }
    var share = areaShare(a, log), amount = (a.durationMin / 60) * (isHard(a) ? 1.25 : 1);
    Object.keys(share).forEach(function (k) { out[k] = { f: share[k] * amount, main: share[k] >= 0.3, strength: a.sport === 'weights' && share[k] >= 0.4 }; });
    return out;
  }
  function muscleState(acts, date, log) {
    var st = {};
    Object.keys(AREAS).forEach(function (k) { st[k] = { key: k, label: AREAS[k], fatigue: 0, last: null, lastWhat: '', strengthLast: null }; });
    acts.forEach(function (a) {
      var ago = U.dayDiff(a.date, date);
      if (ago < 0 || ago > 13) return;
      var load = areaLoad(a, log), decay = Math.pow(0.5, ago);
      Object.keys(load).forEach(function (k) {
        if (!st[k]) return;
        st[k].fatigue += load[k].f * decay;
        if (load[k].main && (!st[k].last || a.date >= st[k].last)) { st[k].last = a.date; st[k].lastWhat = (SPORTS[a.sport] ? SPORTS[a.sport].short : (a.name || 'Activity')); }
        if (load[k].strength && (!st[k].strengthLast || a.date > st[k].strengthLast)) st[k].strengthLast = a.date;
      });
    });
    Object.keys(st).forEach(function (k) {
      var s = st[k];
      s.fatigue = U.r1(s.fatigue);
      s.since = s.last ? U.dayDiff(s.last, date) : null;
      s.strengthSince = s.strengthLast ? U.dayDiff(s.strengthLast, date) : null;
      s.state = s.fatigue >= 1.2 ? 'loaded' : (s.fatigue >= 0.5 ? 'recovering' : 'fresh');
      var when = s.since == null ? 'not worked in the last 2 weeks' : 'last worked ' + (s.since === 0 ? 'today' : (s.since === 1 ? 'yesterday' : s.since + ' days ago')) + (s.lastWhat ? ' (' + s.lastWhat.toLowerCase() + ')' : '');
      var due = (k === 'mobility' && (s.since == null || s.since >= 5)) || ((k === 'push' || k === 'pull') && (s.since == null || s.since >= 6));
      s.badge = s.state === 'loaded' ? 'Worked hard' : (s.state === 'recovering' ? 'Recovering' : (due ? 'Due' : 'Fresh'));
      s.text = s.badge + ' \u00b7 ' + when;
    });
    return st;
  }

  /* ---- Body map: the same idea in finer detail, for the picture of the body ---- */
  var BODY = { shoulders: 'Shoulders', chest: 'Chest', biceps: 'Biceps', triceps: 'Triceps', core: 'Core', back: 'Upper back and lats', lowerBack: 'Lower back', glutes: 'Glutes', quads: 'Quads', hamstrings: 'Hamstrings', calves: 'Calves' };
  var BODY_SHARE = {
    ride: { quads: 1.0, glutes: 0.8, hamstrings: 0.5, calves: 0.5, lowerBack: 0.2, core: 0.15 },
    run: { calves: 1.0, hamstrings: 0.9, quads: 0.9, glutes: 0.8, core: 0.2 },
    row: { quads: 0.6, glutes: 0.6, hamstrings: 0.4, back: 0.7, lowerBack: 0.45, biceps: 0.4, shoulders: 0.2, core: 0.3 },
    yoga: { core: 0.25, shoulders: 0.1, hamstrings: 0.1, glutes: 0.1, lowerBack: 0.1 },
    walk: { calves: 0.1, quads: 0.06, glutes: 0.06, hamstrings: 0.06 },   // the daily dog walk is routine, so it counts for little
    other: { quads: 0.3, glutes: 0.2, calves: 0.2, core: 0.1 }
  };
  var BODY_OF_AREA = {
    push: { chest: 1.0, shoulders: 0.8, triceps: 0.8 }, pull: { back: 1.0, biceps: 0.8, shoulders: 0.3, lowerBack: 0.2 },
    legs: { quads: 1.0, glutes: 1.0, hamstrings: 0.8, calves: 0.5, lowerBack: 0.3 }, core: { core: 1.0, lowerBack: 0.3 }
  };
  function bodyShare(a, log) {
    if (a.sport !== 'weights') return BODY_SHARE[a.sport] || {};
    var area = areaShare(a, log), out = {};
    Object.keys(area).forEach(function (k) {
      var m = BODY_OF_AREA[k] || {};
      Object.keys(m).forEach(function (b) { out[b] = (out[b] || 0) + area[k] * m[b]; });
    });
    return out;
  }
  function bodyLoad(a, log) {
    var out = {}, keys = a.sport === 'weights' ? Object.keys(a.muscles || {}) : [];
    if (keys.length) { // exercise by exercise, straight from the sets Garmin recorded
      keys.forEach(function (k) { out[k] = { f: a.muscles[k] * SET_FATIGUE, main: a.muscles[k] >= 1.5 }; });
      return out;
    }
    var share = bodyShare(a, log), amount = (a.durationMin / 60) * (isHard(a) ? 1.25 : 1);
    Object.keys(share).forEach(function (k) { out[k] = { f: share[k] * amount, main: share[k] >= 0.3 }; });
    return out;
  }
  /* fatigue: 0 = fully fresh; 0.5 = recovering; 1.2 and above = overworked, give it a rest. Halves each day. */
  function bodyMap(acts, date, log) {
    var st = {};
    Object.keys(BODY).forEach(function (k) { st[k] = { key: k, label: BODY[k], fatigue: 0, last: null, lastWhat: '' }; });
    var any = false;
    acts.forEach(function (a) {
      var ago = U.dayDiff(a.date, date);
      if (ago < 0 || ago > 13) return;
      any = true;
      var load = bodyLoad(a, log), decay = Math.pow(0.5, ago);
      Object.keys(load).forEach(function (k) {
        if (!st[k]) return;
        st[k].fatigue += load[k].f * decay;
        if (load[k].main && (!st[k].last || a.date >= st[k].last)) { st[k].last = a.date; st[k].lastWhat = SPORTS[a.sport] ? SPORTS[a.sport].short.toLowerCase() : 'activity'; }
      });
    });
    Object.keys(st).forEach(function (k) {
      var s = st[k];
      s.fatigue = Math.round(s.fatigue * 100) / 100;
      s.since = s.last ? U.dayDiff(s.last, date) : null;
      s.state = s.fatigue >= 1.2 ? 'overworked' : (s.fatigue >= 0.5 ? 'recovering' : 'fresh');
      s.word = s.state === 'overworked' ? 'Overworked' : (s.state === 'recovering' ? 'Recovering' : 'Fresh');
      s.when = s.since == null ? 'not worked in the last 2 weeks' : 'last worked ' + (s.since === 0 ? 'today' : (s.since === 1 ? 'yesterday' : s.since + ' days ago')) + (s.lastWhat ? ' (' + s.lastWhat + ')' : '');
      /* days until it drops back under the "fresh" line, at half per day */
      s.freshIn = s.fatigue >= 0.5 ? Math.ceil(Math.log(s.fatigue / 0.5) / Math.log(2) + 0.001) : 0;
    });
    return { parts: st, known: any };
  }

  /* ---- Which muscles need attention: fresh, and longest without strength work ---- */
  var GROUPS = { push: ['chest', 'shoulders', 'triceps'], pull: ['back', 'biceps'], legs: ['quads', 'glutes', 'hamstrings'], core: ['core', 'lowerBack'] };
  var GROUP_WORDS = { push: 'Chest, shoulders and triceps', pull: 'Back and biceps', legs: 'Legs and glutes', core: 'Core' };
  /* the muscles each kind of session leans on most */
  var SPORT_PARTS = { ride: ['quads', 'glutes'], run: ['calves', 'hamstrings', 'glutes', 'quads'], row: ['quads', 'glutes', 'back'], yoga: [] };
  function attention(acts, date, log) {
    var bm = bodyMap(acts, date, log), parts = {}, since = {};
    acts.forEach(function (a) {
      if (a.sport !== 'weights') return;
      var ago = U.dayDiff(a.date, date);
      if (ago < 0 || ago > 13) return;
      var load = bodyLoad(a, log);
      Object.keys(load).forEach(function (k) { if (load[k].main && (since[k] == null || ago < since[k])) since[k] = ago; });
    });
    Object.keys(BODY).forEach(function (k) {
      var b = bm.parts[k], gap = since[k] == null ? 14 : since[k];
      /* need: 0 = leave it alone, 1 = fresh and two weeks without strength work */
      var need = Math.min(gap, 14) / 14 * (b.state === 'fresh' ? 1 : (b.state === 'recovering' ? 0.35 : 0));
      parts[k] = { key: k, label: BODY[k], need: Math.round(need * 100) / 100, since: since[k] == null ? null : since[k], state: b.state, fatigue: b.fatigue, freshIn: b.freshIn };
    });
    var groups = {};
    Object.keys(GROUPS).forEach(function (g) {
      var ks = GROUPS[g];
      groups[g] = { key: g, label: GROUP_WORDS[g], need: Math.round(ks.reduce(function (t, k) { return t + parts[k].need; }, 0) / ks.length * 100) / 100,
        /* the longest gap in the group; null = nothing in the last two weeks */
        since: ks.some(function (k) { return parts[k].since == null; }) ? null : Math.max.apply(null, ks.map(function (k) { return parts[k].since; })),
        over: ks.filter(function (k) { return parts[k].state === 'overworked'; }), busy: ks.filter(function (k) { return parts[k].state !== 'fresh'; }) };
    });
    var all = Object.keys(parts).map(function (k) { return parts[k]; });
    return {
      known: bm.known, parts: parts, groups: groups,
      work: all.filter(function (x) { return x.need >= 0.4; }).sort(function (x, y) { return y.need - x.need; }),
      rest: all.filter(function (x) { return x.state === 'overworked'; }).sort(function (x, y) { return y.fatigue - x.fatigue; }),
      order: ['push', 'pull', 'legs', 'core'].map(function (g) { return groups[g]; }).sort(function (x, y) { return y.need - x.need; })
    };
  }
  function gapWords(since) { return since == null ? 'no strength work in the last two weeks' : (since === 0 ? 'trained today' : (since === 1 ? 'last trained yesterday' : 'no strength work for ' + since + ' days')); }

  /* Which body area a weights session should train: the group that needs it most. */
  function weightsFocus(ms, hist, ctx) {
    var att = ctx.attention, G = att.groups;
    var none = hist.weights.since == null || hist.weights.since > 10;
    var legsBusy = ms.legs.fatigue >= 0.8 || ctx.legCardioYesterday || ctx.rideLikelyTomorrow || G.legs.over.length > 0;
    var cand = [
      { id: 'push', score: G.push.need + 0.02 },
      { id: 'pull', score: G.pull.need },
      { id: 'legs', score: legsBusy ? -99 : G.legs.need - 0.05 }
    ].sort(function (a, b) { return b.score - a.score; });
    var id = cand[0].id, why, g = G[id];
    if (none && ctx.level !== 'tired' && ctx.level !== 'drained' && !legsBusy) { id = 'full'; why = 'No strength work in the last ' + (hist.weights.since == null ? 'fortnight' : hist.weights.since + ' days') + ', so start with the whole body.'; }
    else {
      /* name the muscles in the group that need it most */
      var ps = GROUPS[id].map(function (k) { return att.parts[k]; }).sort(function (x, y) { return y.need - x.need; });
      var lead = ps.filter(function (x) { return x.need >= 0.4; });
      if (!lead.length) lead = [ps[0]];
      var gap = lead[0].since, sameGap = lead.every(function (x) { return x.since === gap; }), allFresh = lead.every(function (x) { return x.state === 'fresh'; });
      var names = lead.length === GROUPS[id].length ? GROUP_WORDS[id] : U.listNames(lead.map(function (x) { return x.label; })).replace(/^(.)/, function (c) { return c.toUpperCase(); }).replace(/, ([A-Z])/g, function (m0, c) { return ', ' + c.toLowerCase(); }).replace(/ and ([A-Z])/g, function (m1, c) { return ' and ' + c.toLowerCase(); });
      why = names + (lead.length > 1 || /s$/.test(names) || / and /.test(names) ? ' need' : ' needs') + ' work most: ' + (allFresh ? 'fresh, ' : '') + (sameGap ? gapWords(gap) : 'longest without strength work') +
        (id !== 'legs' && legsBusy ? (ctx.rideLikelyTomorrow && !G.legs.over.length ? '. Legs are kept fresh for tomorrow\u2019s ride.' : '. Your legs are still recovering, so they are left alone.') : '.');
    }
    var targets = (id === 'full' ? ['quads', 'chest', 'back', 'hamstrings', 'shoulders'] : GROUPS[id]).map(function (k) { return att.parts[k]; });
    return { id: id, why: why, need: id === 'full' ? Math.max(G.push.need, G.pull.need) : g.need, targets: targets };
  }

  /* =====================================================================================
     WINDOWS: when each session fits in the day
     ===================================================================================== */
  function rideDurations(cfg, level) {
    var maxH = level === 'fresh' ? cfg.ride.maxHours : (level === 'normal' ? Math.min(cfg.ride.maxHours, Math.max(cfg.ride.minHours, 2.5)) : cfg.ride.minHours);
    var out = [];
    for (var d = Math.round(maxH * 60 / 30) * 30; d >= Math.round(cfg.ride.minHours * 60); d -= 30) out.push(d);
    return out.length ? out : [Math.round(cfg.ride.minHours * 60)];
  }

  /* Checks one possible ride window against the hard rules. Returns { ok, fails:[{k,text}], score, st } */
  function rideWindow(days, di, sl, start, end, cfg) {
    var day = days[di], st = stats(sl, start, end), fails = [];
    var minT = cfg.ride.minTemp;
    if (st.thunder) fails.push({ k: 'storm', text: 'thunderstorms' });
    if (st.snow) fails.push({ k: 'snow', text: 'snow' });
    if (st.freezing) fails.push({ k: 'ice', text: 'freezing rain or fog' });
    if (st.tempMin < minT) {
      var coldAt = null;
      for (var i = 0; i < sl.length; i++) if (sl[i].t >= start && sl[i].t < end && sl[i].temp < minT && coldAt == null) coldAt = sl[i].t;
      fails.push({ k: 'cold', text: 'below ' + U.r0(minT) + '\u00b0 (' + U.r0(st.tempMin) + '\u00b0 at ' + U.hhmm(coldAt) + ')' });
    }
    var wetAt = null, wetProb = null;
    for (var j = 0; j < sl.length; j++) {
      var s = sl[j];
      if (s.t < start || s.t >= end) continue;
      if (s.rain >= 0.1 && wetAt == null) wetAt = s.t;
      if (s.prob >= 60 && wetProb == null) wetProb = s;
    }
    if (wetAt != null) fails.push({ k: 'rain', text: 'rain from ' + U.hhmm(wetAt) });
    else if (st.rain >= 0.3) fails.push({ k: 'rain', text: 'light rain likely during the ride (' + st.rain.toFixed(1) + ' mm)' });
    else if (wetProb) fails.push({ k: 'rain', text: U.r0(wetProb.prob) + '% chance of rain around ' + U.hhmm(wetProb.t) });
    else {
      /* Roads dry slowly in cool weather: recent rain counts even when the sky is now dry. */
      var r3 = rainBefore(days, di, start, 3), r5 = rainBefore(days, di, start, 5), r8 = rainBefore(days, di, start, 8), r14 = rainBefore(days, di, start, 14);
      var cool = st.temp < 12;
      if (r3 >= 0.3) fails.push({ k: 'wet', text: 'roads still wet (' + r3.toFixed(1) + ' mm in the 3 h before)' });
      else if (cool && (r8 >= 1.5 || r14 >= 5)) fails.push({ k: 'wet', text: 'roads still wet (' + (r8 >= 1.5 ? r8.toFixed(1) + ' mm in the 8 h before' : r14.toFixed(1) + ' mm overnight') + ', slow to dry when it is cool)' });
      else if (!cool && r5 >= 2) fails.push({ k: 'wet', text: 'roads still wet (' + r5.toFixed(1) + ' mm in the 5 h before)' });
    }
    if (!st.snow && snowBefore(days, di, start, 24) > 0) fails.push({ k: 'ice', text: 'snow on the ground' });
    else {
      var night = nightMin(days, di, start), startTemp = sl[Math.floor(start / 30)].temp;
      if (night <= 1 && startTemp < (night <= -1 ? 8 : 6)) fails.push({ k: 'ice', text: 'frost overnight (' + U.r0(night) + '\u00b0), icy patches likely' });
    }
    var eff = Math.max(st.wind, st.gust * 0.6);
    if (st.gust >= 60 || eff >= 42) fails.push({ k: 'wind', text: 'gusts ' + U.r0(st.gust) + ' km/h' });
    var windF = U.curve([[12, 100], [20, 88], [28, 66], [36, 40], [42, 20]], eff);
    var tempF = U.curve([[0, 35], [3, 55], [6, 72], [10, 90], [14, 100], [22, 100], [28, 75], [34, 35]], st.feels);
    var probF = st.prob < 30 ? 100 : U.curve([[30, 90], [60, 70]], st.prob);
    var score = 100 * Math.pow(windF / 100, 0.8) * Math.pow(tempF / 100, 0.6) * (probF / 100) * (st.fog ? 0.75 : 1);
    void day;
    return { ok: fails.length === 0, fails: fails, score: score, st: st };
  }

  function clash(busy, a, b) { // does [a, b) overlap a calendar event?
    for (var i = 0; i < (busy ? busy.length : 0); i++) if (a < busy[i].end && busy[i].start < b) return true;
    return false;
  }
  function findRide(days, di, sl, nowMin, cfg, level, busy) {
    var T = times(cfg), day = days[di], busyHit = false;
    var earliest = Math.max(T.dayStart, Math.ceil(day.sunrise / 30) * 30, nowMin < 0 ? 0 : Math.ceil((nowMin + 10) / 30) * 30);
    var latest = Math.min(T.lastFinish, day.sunset - cfg.ride.duskBuffer);
    var durs = rideDurations(cfg, level), best = {}, anyWindow = false, least = null;
    var walkBlocks = nowMin < T.walkEnd;
    durs.forEach(function (dur) {
      for (var start = earliest; start + dur <= latest; start += 30) {
        if (walkBlocks && overlaps(start, start + dur, T.walkStart - T.buffer, T.walkEnd + T.buffer)) continue;
        if (clash(busy, start, start + dur)) { busyHit = true; continue; }
        anyWindow = true;
        var w = rideWindow(days, di, sl, start, start + dur, cfg);
        if (w.ok) { if (!best[dur] || w.score > best[dur].score + 0.5) best[dur] = { start: start, end: start + dur, score: w.score, st: w.st }; }
        else if (!least || w.fails.length < least.fails.length || (w.fails.length === least.fails.length && dur < least.dur)) least = { fails: w.fails, dur: dur, start: start };
      }
    });
    var top = 0, pick = null;
    durs.forEach(function (d) { if (best[d]) top = Math.max(top, best[d].score); });
    for (var i = 0; i < durs.length && !pick; i++) if (best[durs[i]] && best[durs[i]].score >= top - 6) pick = best[durs[i]];
    if (pick) return { ok: true, window: { start: pick.start, end: pick.end }, suit: pick.score, st: pick.st };
    var minDur = durs[durs.length - 1];
    if (!anyWindow) {
      var why = nowMin >= 0 && earliest + minDur > latest && Math.max(T.dayStart, Math.ceil(day.sunrise / 30) * 30) + minDur <= latest
        ? 'not enough daylight left for ' + U.durText(minDur)
        : 'no ' + U.durText(minDur) + ' gap in daylight around the dog walk' + (busyHit ? ', your calendar' : '') + ' and your ' + U.hhmm(T.lastFinish) + ' finish';
      return { ok: false, kind: 'time', reason: why };
    }
    return { ok: false, kind: 'weather', reason: least.fails.slice(0, 2).map(function (f) { return f.text; }).join(', '), fails: least.fails };
  }

  function runScore(s) {
    if (isThunder(s.code)) return 0;
    var tf = U.curve([[-6, 30], [0, 65], [5, 92], [7, 100], [16, 100], [22, 75], [28, 40], [32, 25]], s.feels);
    var wf = U.curve([[35, 100], [55, 60], [75, 20]], s.gust);
    var v = 100 * Math.pow(tf / 100, 0.8) * Math.pow(wf / 100, 0.6);
    if (s.rain >= 2 && s.wind >= 25) v *= 0.85; // rain blowing in under the shelter
    return v;
  }
  /* A session that is not tied to the weather goes straight after the dog walk; the treadmill takes the kindest slot. */
  function findSlot(sl, nowMin, cfg, dur, scoreFn, busy) {
    var T = times(cfg);
    var earliest = Math.max(T.dayStart, nowMin < 0 ? 0 : Math.ceil((nowMin + 10) / 30) * 30);
    var walkBlocks = nowMin < T.walkEnd, best = null;
    for (var start = earliest; start + dur <= T.lastFinish; start += 30) {
      if (walkBlocks && overlaps(start, start + dur, T.walkStart - T.buffer, T.walkEnd + T.buffer)) continue;
      if (clash(busy, start, start + dur)) continue;
      var afterWalk = !walkBlocks || start >= T.walkEnd;
      var score = 100;
      if (scoreFn) { var sum = 0, n = 0, lo = 100; for (var i = 0; i < sl.length; i++) if (sl[i].t >= start && sl[i].t < start + dur) { var v = scoreFn(sl[i]); sum += v; n++; lo = Math.min(lo, v); } score = n ? 0.65 * sum / n + 0.35 * lo : 0; }
      var key = (afterWalk ? 1000 : 0) + (scoreFn ? score : 0) - start / 1440; // after the walk first, then best conditions, then earliest
      if (!best || key > best.key + (scoreFn ? 3 : 0)) best = { start: start, end: start + dur, key: key, score: score };
    }
    return best;
  }

  /* =====================================================================================
     ONE DAY: all options, ranked
     ===================================================================================== */
  var BASE = { ride: 100, run: 70, weights: 66, row: 62, yoga: 45, rest: 18 };
  var LEVEL_MUL = {
    fresh: { ride: 1.08, run: 1.05, weights: 1.0, row: 1.0, yoga: 0.85, rest: 0.5 },
    normal: { ride: 1.0, run: 1.0, weights: 1.0, row: 1.0, yoga: 1.0, rest: 0.8 },
    tired: { ride: 0.6, run: 0.6, weights: 0.7, row: 0.85, yoga: 1.8, rest: 2.3 },
    drained: { ride: 0, run: 0.3, weights: 0.4, row: 0.6, yoga: 2.2, rest: 6 }
  };

  function condLine(st) {
    var parts = [];
    parts.push(st.rainPeak < 0.1 ? (st.prob >= 20 ? 'Dry, ' + U.r0(st.prob) + '% shower risk' : 'Dry') : st.rain.toFixed(1) + ' mm rain');
    parts.push(U.r0(st.tempMin) === U.r0(st.tempMax) ? U.r0(st.temp) + '\u00b0' : U.r0(st.tempMin) + '\u2013' + U.r0(st.tempMax) + '\u00b0');
    parts.push('feels ' + U.r0(st.feels) + '\u00b0');
    parts.push(U.compass(st.dir) + ' wind ' + U.r0(st.wind) + ' km/h, gusts ' + U.r0(st.gust));
    return parts.join(' \u00b7 ');
  }

  /* ctx: { days, di, nowMin (or -1 for a future day), acts, cfg, level, log, rideLikelyTomorrow } */
  function planDay(ctx) {
    var cfg = ctx.cfg, day = ctx.days[ctx.di], date = day.date, sl = slots(day), T = times(cfg);
    var hist = historyFor(ctx.acts, date), ms = muscleState(ctx.acts, date, ctx.log), level = ctx.level;
    var yAct = ctx.acts.filter(function (a) { return a.date === U.dateAdd(date, -1); });
    var hardYesterday = yAct.some(isHard);
    var legCardioYesterday = yAct.some(function (a) { return (a.sport === 'ride' && a.durationMin >= 90) || (a.sport === 'run' && a.durationMin >= 40) || (a.sport === 'row' && a.durationMin >= 40 && isHard(a)); });
    var recentQuality = ctx.acts.some(function (a) { var ago = U.dayDiff(a.date, date); return ago >= 1 && ago <= 2 && isHard(a); });
    var streak = streakBefore(ctx.acts, date);
    var att = attention(ctx.acts, date, ctx.log);
    var options = [];
    var busy = (ctx.busy && ctx.busy[date]) || [];
    var noTime = busy.length ? 'No free gap before ' + U.hhmm(T.lastFinish) + ' around your calendar' : 'No time left before ' + U.hhmm(T.lastFinish);

    function ruleBlock(id) {
      var h = hist[id];
      if (cfg.noBackToBack && h.yesterday) return 'You did this yesterday; never two days running';
      if (h.days.length >= cfg.maxPerWeek) return 'Already ' + (h.days.length === 2 ? 'twice' : h.days.length + ' times') + ' in the last 7 days (' + U.listNames(h.days.map(U.dayShort)) + ')';
      return null;
    }
    function intensityFor() {
      if (level === 'drained' || level === 'tired') return 'easy';
      if (hardYesterday) return 'easy';
      if (level === 'fresh' && !recentQuality) return 'quality';
      return 'steady';
    }

    TRAIN.forEach(function (id) {
      var o = { id: id, label: SPORTS[id].label, short: SPORTS[id].short, icon: SPORTS[id].icon, eligible: false, blocked: null, reason: '', window: null, suit: null, rank: -1, why: [] };
      var rule = ruleBlock(id);
      if (rule) { o.blocked = 'rule'; o.reason = rule; options.push(o); return; }
      if (id === 'ride') {
        if (level === 'drained') { o.blocked = 'recovery'; o.reason = 'Recovery is too low for a long ride today'; options.push(o); return; }
        var r = findRide(ctx.days, ctx.di, sl, ctx.nowMin, cfg, level, busy);
        if (!r.ok) { o.blocked = r.kind; o.reason = r.reason.charAt(0).toUpperCase() + r.reason.slice(1); options.push(o); return; }
        o.window = r.window; o.suit = Math.round(r.suit); o.st = r.st; o.cond = condLine(r.st);
      } else if (id === 'run') {
        var dur = level === 'fresh' ? Math.min(cfg.minutes.run + 5, 60) : (level === 'normal' ? cfg.minutes.run : Math.min(cfg.minutes.run, 30));
        dur = Math.round(dur / 30) * 30 || 30;
        var w = findSlot(sl, ctx.nowMin, cfg, dur, runScore, busy);
        if (!w) { o.blocked = 'time'; o.reason = noTime; options.push(o); return; }
        var rs = stats(sl, w.start, w.end);
        if (rs.thunder || rs.gust >= 75 || w.score < 25) { o.blocked = 'weather'; o.reason = rs.thunder ? 'Thunderstorms' : 'Too rough in the garden (gusts ' + U.r0(rs.gust) + ' km/h)'; options.push(o); return; }
        o.window = { start: w.start, end: w.start + (level === 'fresh' ? Math.min(cfg.minutes.run + 5, 60) : (level === 'normal' ? cfg.minutes.run : Math.min(cfg.minutes.run, 30))) };
        o.suit = Math.round(w.score); o.st = rs;
        o.cond = 'Under cover \u00b7 ' + U.r0(rs.temp) + '\u00b0, feels ' + U.r0(rs.feels) + '\u00b0' + (rs.rain >= 0.1 ? ' \u00b7 raining, you stay dry' : '') + (rs.gust >= 40 ? ' \u00b7 gusts ' + U.r0(rs.gust) + ' km/h' : '');
      } else {
        var mins = cfg.minutes[id];
        if (level === 'tired' || level === 'drained') mins = Math.min(mins, id === 'yoga' ? 40 : 30);
        var slotLen = Math.ceil(mins / 30) * 30;
        var iw = findSlot(sl, ctx.nowMin, cfg, slotLen, null, busy);
        if (!iw) { o.blocked = 'time'; o.reason = noTime; options.push(o); return; }
        o.window = { start: iw.start, end: iw.start + mins }; o.suit = 100; o.st = stats(sl, iw.start, iw.end);
        o.cond = 'Indoors \u00b7 any weather';
      }
      o.eligible = true;
      o.durationMin = o.window.end - o.window.start;
      o.intensity = id === 'yoga' ? (level === 'tired' || level === 'drained' ? 'recovery' : 'flow') : intensityFor();

      /* rank = how much this is worth doing today */
      var h = hist[id], since = h.since == null ? 14 : h.since;
      var rank = BASE[id] * LEVEL_MUL[level][id];
      rank *= id === 'ride' ? (0.5 + 0.5 * o.suit / 100) : (id === 'run' ? (0.7 + 0.3 * o.suit / 100) : 1);
      rank *= 0.9 + Math.min(since, 10) * 0.02;
      if (h.days.length === 1) rank *= 0.95;
      if (id === 'weights') rank *= since >= 7 ? 1.3 : (since >= 4 ? 1.15 : 1);
      if (legCardioYesterday && id === 'run') rank *= 0.8;
      if (legCardioYesterday && id === 'row') rank *= 0.92;
      if (hardYesterday && id === 'yoga') rank *= 1.25;
      if (ctx.rideLikelyTomorrow && id === 'run' && level !== 'fresh') rank *= 0.92;
      /* muscles: lean towards what needs work, away from what is overworked */
      var fit = { targets: [], over: [], recovering: [] };
      if (id === 'weights') {
        o.focus = weightsFocus(ms, hist, { level: level, legCardioYesterday: legCardioYesterday, rideLikelyTomorrow: ctx.rideLikelyTomorrow, attention: att });
        fit.targets = o.focus.targets.filter(function (x) { return x.need >= 0.4; });
        rank *= 1 + 0.25 * Math.min(1, o.focus.need);
      } else {
        (SPORT_PARTS[id] || []).forEach(function (k) { var x = att.parts[k]; if (x.state === 'overworked') fit.over.push(x); else if (x.state === 'recovering') fit.recovering.push(x); });
        if (id === 'yoga') { fit.helps = att.rest.slice(0, 4); if (att.rest.length >= 2) rank *= 1.12; }
        else if (fit.over.length) {
          rank *= fit.over.length >= 2 ? 0.82 : 0.9;
          if (o.intensity === 'quality') o.intensity = 'steady';
        }
      }
      if (id === 'weights') fit.note = fit.targets.length ? 'Targets muscles that need work: ' + U.listNames(fit.targets.map(function (x) { return x.label.toLowerCase(); })) + '.' : '';
      else if (id !== 'yoga') {
        var slow = fit.over.concat(fit.recovering);
        fit.note = fit.over.length ? 'Muscle check: ' + U.listNames(fit.over.map(function (x) { return x.label.toLowerCase(); })) + ' still in the red. Keep this easy or pick another option.'
          : (slow.length ? 'Muscle check: ' + U.listNames(slow.map(function (x) { return x.label.toLowerCase(); })) + ' still recovering, fine for steady work.' : 'Muscle check: everything this uses is fresh.');
      } else fit.note = fit.helps && fit.helps.length ? 'Good for loosening ' + U.listNames(fit.helps.map(function (x) { return x.label.toLowerCase(); })) + '.' : '';
      o.fit = fit;
      o.rank = rank;
      options.push(o);
    });

    /* A recovery day is always possible */
    var rest = { id: 'rest', label: SPORTS.rest.label, short: 'Rest', icon: 'rest', eligible: true, blocked: null, reason: '', window: null, suit: null, intensity: 'recovery', durationMin: 0, why: [] };
    rest.rank = BASE.rest * LEVEL_MUL[level].rest * (streak >= 6 ? 5 : (streak >= 5 ? 2.2 : 1));
    rest.cond = 'No training \u00b7 the dog walk is your movement';
    options.push(rest);

    var eligible = options.filter(function (o) { return o.eligible; }).sort(function (a, b) { return b.rank - a.rank; });
    var top = eligible.slice(0, 3);

    /* Plain-language reasons */
    var ride = options[0];
    options.forEach(function (o) {
      if (!o.eligible) return;
      var h = hist[o.id];
      if (o.id === 'ride') o.why.push(o.cond + ' \u2014 it passes all your riding rules.');
      else if (o.id === 'run') o.why.push(o.cond + '.');
      else if (o.id === 'rest') {
        o.why.push(streak >= 5 ? 'You have trained ' + streak + ' days in a row.' : (level === 'drained' || level === 'tired' ? 'Your recovery numbers are low today.' : 'A day off is always allowed.'));
      } else if (!ride.eligible && ride.blocked !== 'rule') o.why.push('Riding is out: ' + ride.reason.charAt(0).toLowerCase() + ride.reason.slice(1) + '.');
      if (o.id === 'weights' && o.focus) o.why.push(o.focus.why);
      if (o.fit && o.fit.over && o.fit.over.length) o.why.push(U.listNames(o.fit.over.map(function (x) { return x.label; })) + (o.fit.over.length > 1 ? ' are' : ' is') + ' still in the red, so this ranks lower and stays below hard effort.');
      if (o.id === 'yoga' && o.fit && o.fit.helps && o.fit.helps.length) o.why.push('Helps ' + U.listNames(o.fit.helps.map(function (x) { return x.label.toLowerCase(); })) + ' recover.');
      if (h) {
        if (h.since == null) o.why.push('You have not done this in the last two weeks.');
        else if (h.days.length === 0) o.why.push('Last done ' + h.since + ' days ago, so none yet in the past week.');
        else o.why.push('Done once in the past week (' + U.dayShort(h.days[0]) + '), so this would be the second.');
      }
      if (o.id !== 'rest') {
        if (o.intensity === 'quality') o.why.push('Recovery is strong, so today can carry some harder efforts.');
        else if (o.intensity === 'easy' && hardYesterday && level !== 'tired' && level !== 'drained') o.why.push('Yesterday was a hard day, so keep this one easy.');
        else if (o.intensity === 'easy' || o.intensity === 'recovery') o.why.push('Recovery is behind, so keep the effort low.');
      }
    });

    return {
      date: date, level: level, options: options, top: top, history: hist, muscles: ms, attention: att, slots: sl, day: day, busy: busy,
      hardYesterday: hardYesterday, legCardioYesterday: legCardioYesterday, streak: streak,
      walk: walkInfo(sl, cfg, ctx.nowMin)
    };
  }

  function walkInfo(sl, cfg, nowMin) {
    var T = times(cfg), st = stats(sl, T.walkStart, T.walkEnd), note;
    if (st.thunder) note = 'Thunderstorms about: keep it short and stay clear of open ground';
    else if (st.rain < 0.1 && st.prob < 30) note = 'Dry';
    else if (st.rain < 0.1) note = 'Mostly dry, ' + U.r0(st.prob) + '% chance of a shower';
    else if (st.rain < 1) note = 'Light rain, ' + st.rain.toFixed(1) + ' mm';
    else note = 'Wet, ' + st.rain.toFixed(1) + ' mm of rain';
    note += ' \u00b7 ' + U.r0(st.temp) + '\u00b0, feels ' + U.r0(st.feels) + '\u00b0';
    if (st.gust >= 45) note += ' \u00b7 gusts ' + U.r0(st.gust) + ' km/h';
    return { start: T.walkStart, end: T.walkEnd, st: st, note: note, done: nowMin >= T.walkEnd, icy: st.tempMin <= 1 };
  }

  /* =====================================================================================
     THE WHOLE PLAN
     input: { now: {date, min}, weather: {days}, garmin: normalised or null, settings, log }
     ===================================================================================== */
  function plan(input) {
    var cfg = settings(input.settings), days = input.weather.days, today = input.now.date, nowMin = input.now.min;
    var log = input.log || {}, busy = input.busy || {};
    var ti = -1;
    for (var i = 0; i < days.length; i++) if (days[i].date === today) ti = i;
    if (ti < 0) throw new Error('The forecast does not cover today');
    var m = input.garmin || null;
    var acts = m ? m.activities.slice() : logAsActivities(log, today);
    var ready = readiness(m, today, cfg.feel);
    var T = times(cfg);

    function rideOkOn(di, assumedActs) {
      if (di >= days.length) return false;
      var h = historyFor(assumedActs, days[di].date).ride;
      if ((cfg.noBackToBack && h.yesterday) || h.days.length >= cfg.maxPerWeek) return false;
      return findRide(days, di, slots(days[di]), -1, cfg, 'normal', busy[days[di].date]).ok;
    }

    var doneToday = trainedOn(acts, today);
    var todayPlan = null, target, reason = '';
    if (!doneToday.length) {
      todayPlan = planDay({ days: days, di: ti, nowMin: nowMin, acts: acts, cfg: cfg, level: ready.level, log: log, busy: busy, rideLikelyTomorrow: rideOkOn(ti + 1, acts) });
      var real = todayPlan.top.filter(function (o) { return o.id !== 'rest'; });
      if (!real.length && ti + 1 < days.length && nowMin > T.walkEnd) { reason = 'late'; }
    } else reason = 'done';

    var plans = [], outlook = [];
    var assumed = acts.slice();
    if (!reason) { target = todayPlan; }
    else {
      var tIdx = ti + 1;
      if (tIdx >= days.length) { target = todayPlan || planDay({ days: days, di: ti, nowMin: nowMin, acts: acts, cfg: cfg, level: ready.level, log: log, busy: busy, rideLikelyTomorrow: false }); reason = ''; }
      else {
        var nextLevel = ready.level === 'drained' ? 'tired' : (ready.level === 'tired' && reason === 'done' ? 'tired' : (ready.level === 'fresh' ? 'normal' : ready.level));
        target = planDay({ days: days, di: tIdx, nowMin: -1, acts: acts, cfg: cfg, level: nextLevel, log: log, busy: busy, rideLikelyTomorrow: rideOkOn(tIdx + 1, acts) });
      }
    }
    var targetIdx = days.map(function (d) { return d.date; }).indexOf(target.date);

    /* Coming days: plan each one assuming the day before went to plan */
    function assume(p) {
      var pick = p.top[0];
      if (pick && pick.id !== 'rest') assumed.push({ id: 'plan-' + p.date, sport: pick.id, date: p.date, startMin: pick.window.start, durationMin: pick.durationMin, load: null, areas: pick.focus && pick.focus.id !== 'full' ? oneArea(pick.focus.id) : {}, name: 'Planned', zones: [] });
    }
    assume(target);
    var week7 = [{ date: target.date, pick: target.top[0] || null, day: target.day, first: true }];
    for (var d = targetIdx + 1; d < days.length && week7.length < 7; d++) {
      /* the days ahead assume normal recovery, except the day straight after a run-down one */
      var lvl = (d === targetIdx + 1 && target.level === 'drained') ? 'tired' : 'normal';
      var p = planDay({ days: days, di: d, nowMin: -1, acts: assumed, cfg: cfg, level: lvl, log: log, busy: busy, rideLikelyTomorrow: rideOkOn(d + 1, assumed) });
      var rideO = p.options[0];
      outlook.push({ date: p.date, pick: p.top[0] ? { id: p.top[0].id, short: p.top[0].short, window: p.top[0].window } : null,
        rideOk: rideO.eligible, rideNote: rideO.eligible ? rideO.cond : rideO.reason, tmin: days[d].tmin, tmax: days[d].tmax, rain: days[d].rainSum, code: days[d].code, gust: days[d].gustMax });
      week7.push({ date: p.date, pick: p.top[0] || null, day: days[d], rideOk: rideO.eligible, rideNote: rideO.eligible ? '' : rideO.reason, rideRule: rideO.blocked === 'rule' });
      assume(p);
    }
    void plans;

    var out = {
      now: input.now, today: today, cfg: cfg,
      target: { date: target.date, isToday: target.date === today, reason: reason },
      doneToday: doneToday,
      readiness: ready,
      day: target,
      todayWalk: (todayPlan || planDay({ days: days, di: ti, nowMin: nowMin, acts: acts, cfg: cfg, level: ready.level, log: log, busy: busy, rideLikelyTomorrow: false })).walk,
      top: target.top,
      notToday: target.options.filter(function (o) { return !o.eligible; }),
      history: target.history, muscles: target.muscles,
      week: weekSummary(acts, today, cfg),
      body: bodyMap(acts, today, log),
      attention: attention(acts, today, log), attentionNext: target.attention,
      /* the same picture without today's activities, so the screen can show what today changed */
      bodyBefore: bodyMap(acts.filter(function (a) { return a.date !== today; }), today, log),
      actsToday: m ? acts.filter(function (a) { return a.date === today; }) : [],
      plannedToday: (log[today] && log[today].pick && SPORTS[log[today].pick]) ? log[today] : null,
      todayDay: days[ti],
      outlook: outlook, week7: week7, busy: busy,
      garmin: m, connected: !!m
    };
    return out;
  }
  function oneArea(id) { var o = {}; o[id] = 3; return o; }

  /* Without Garmin, the app's own past picks stand in for what was done. */
  function logAsActivities(log, today) {
    var out = [];
    Object.keys(log || {}).forEach(function (date) {
      var e = log[date];
      if (!e || !e.pick || date >= today || !SPORTS[e.pick] || e.pick === 'rest') return;
      out.push({ id: 'log-' + date, sport: e.pick, date: date, startMin: 600, durationMin: e.minutes || 45, load: null, areas: e.focus && e.focus !== 'full' ? oneArea(e.focus) : {}, name: 'Suggested', zones: [], fromLog: true });
    });
    return out;
  }

  function weekSummary(acts, today, cfg) {
    var daysOut = [];
    for (var i = 6; i >= 0; i--) {
      var date = U.dateAdd(today, -i);
      daysOut.push({ date: date, label: i === 0 ? 'Today' : U.dayShort(date), acts: acts.filter(function (a) { return a.date === date; }) });
    }
    var counts = {};
    TRAIN.forEach(function (s) {
      var set = {};
      acts.forEach(function (a) { var ago = U.dayDiff(a.date, today); if (a.sport === s && a.durationMin >= COUNTS_FROM_MIN && ago >= 0 && ago <= 6) set[a.date] = 1; });
      counts[s] = Object.keys(set).length;
    });
    var from = U.dateAdd(today, -6), prevFrom = U.dateAdd(today, -13), prevTo = U.dateAdd(today, -7);
    var mins = acts.reduce(function (s, a) { return (a.date >= from && a.date <= today && a.sport !== 'walk') ? s + a.durationMin : s; }, 0);
    return { days: daysOut, counts: counts, max: cfg.maxPerWeek, load: Math.round(loadBetween(acts, from, today)), prevLoad: Math.round(loadBetween(acts, prevFrom, prevTo)), minutes: mins };
  }

  return {
    plan: plan, planDay: planDay, readiness: readiness, settings: settings, DEFAULTS: DEFAULTS, SPORTS: SPORTS, TRAIN: TRAIN, AREAS: AREAS,
    slots: slots, stats: stats, times: times, historyFor: historyFor, muscleState: muscleState, bodyMap: bodyMap, attention: attention, GROUPS: GROUPS, BODY: BODY, COUNTS_FROM_MIN: COUNTS_FROM_MIN, loadOf: loadOf, isHard: isHard, findRide: findRide
  };
})();
if (typeof module !== 'undefined') module.exports = IC;
