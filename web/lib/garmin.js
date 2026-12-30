/* Health Coach - Garmin Connect Personal API: which pages to ask for, and how to read the replies.
   Paths and field names follow Garmin's published Personal API reference. Every reader is tolerant:
   a missing or renamed field leaves that one number blank instead of breaking the app. */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
IC.garmin = (function () {
  'use strict';
  var U = IC.util;
  var HOUR = 3600;

  /* What to fetch for `today`. ttl = seconds a reply stays fresh; `until` lets a reply be kept longer once it holds today's value. */
  function requests(today) {
    var d14 = U.dateAdd(today, -13), d6 = U.dateAdd(today, -6), d30 = U.dateAdd(today, -30), d60 = U.dateAdd(today, -60);
    return [
      /* 30 days of activities: 14 for the training picture, the rest so past workouts can go in the calendar */
      { id: 'activities', path: '/activitylist-service/activities/search/activities', query: { startDate: d30, endDate: today, start: '0', limit: '200' }, ttl: 0.9 * HOUR },
      { id: 'today', path: '/usersummary-service/usersummary/daily', query: { calendarDate: today }, ttl: 0.9 * HOUR },
      { id: 'sleep', path: '/sleep-service/sleep/dailySleep', query: { date: today }, ttl: 0.9 * HOUR, settledTtl: 6 * HOUR },
      { id: 'sleepRange', path: '/sleep-service/sleep/dailySleepSummariesByDate', query: { startDate: d14, endDate: today }, ttl: 0.9 * HOUR, settledTtl: 6 * HOUR },
      { id: 'hrv', path: '/hrv-service/hrv/daily/' + d14 + '/' + today, query: null, ttl: 0.9 * HOUR, settledTtl: 6 * HOUR },
      { id: 'battery', path: '/wellness-service/wellness/bodyBattery/reports/daily', query: { startDate: d6, endDate: today }, ttl: 0.9 * HOUR },
      { id: 'nutrition', path: '/nutrition-service/food/logs/' + today, query: { includeGoals: 'true', includeNutrition: 'true' }, ttl: 0.9 * HOUR, optional: true },
      { id: 'summaries', path: '/usersummary-service/v2/dailysummaries', query: { startDate: d14, endDate: today }, ttl: 6 * HOUR },
      { id: 'vo2', path: '/metrics-service/metrics/maxmet/daily/' + d30 + '/' + today, query: null, ttl: 24 * HOUR, optional: true },
      { id: 'zones', path: '/biometric-service/heartRateZones/v2', query: null, ttl: 24 * HOUR, optional: true },
      { id: 'weight', path: '/weight-service/weight/range/' + d60 + '/' + today, query: { includeAll: 'true' }, ttl: 24 * HOUR, optional: true }
    ];
  }

  /* ---- Which of the five sports an activity counts as ---- */
  function sportOf(typeKey, name) {
    var k = String(typeKey || '').toLowerCase(), n = String(name || '').toLowerCase();
    if (/row|erg/.test(k)) return 'row';
    if (/yoga|pilates|stretch|mobility|breathwork|meditation/.test(k)) return 'yoga';
    if (/strength|weight/.test(k)) return 'weights';
    if (/cycl|bik|ride|spin/.test(k)) return 'ride';
    if (/run|treadmill|jog/.test(k)) return 'run';
    if (/walk|hik/.test(k)) return 'walk';
    if (k === 'other' || k === 'fitness_equipment' || k === 'indoor_cardio' || k === 'cardio' || k === '') {
      if (/\brow/.test(n)) return 'row';
      if (/yoga|pilates|stretch/.test(n)) return 'yoga';
      if (/strength|weights|dumbbell/.test(n)) return 'weights';
    }
    return 'other';
  }
  function isOutdoorRide(typeKey) { return !/indoor|virtual|spin|trainer/.test(String(typeKey || '').toLowerCase()); }

  /* Strength exercise category -> muscle area */
  function areaOfExercise(cat) {
    var c = String(cat || '').toUpperCase();
    if (/BENCH|CHEST|FLYE|FLY$|PUSH_UP|PUSHUP|SHOULDER_PRESS|OVERHEAD|LATERAL_RAISE|FRONT_RAISE|TRICEP|DIP/.test(c)) return 'push';
    if (/ROW|PULL|CURL|SHRUG|LAT_|PULLOVER|REVERSE_FLY|FACE_PULL|CHIN/.test(c) && !/LEG_CURL|HAMSTRING/.test(c)) return 'pull';
    if (/SQUAT|LUNGE|DEADLIFT|HIP_RAISE|HIP_THRUST|CALF|LEG_|STEP_UP|GLUTE|HAMSTRING/.test(c)) return 'legs';
    if (/CORE|CRUNCH|PLANK|SIT_UP|SITUP|HIP_STABILITY|LEG_RAISE|RUSSIAN|ABS|OBLIQUE|HYPEREXTENSION/.test(c)) return 'core';
    return null;
  }

  /* Strength exercise -> the muscles it works, as a share of one set (1 = main mover). Finer than the areas above;
     this is what colours the body picture. `cat` is Garmin's exercise category, `sub` the exact exercise. */
  function musclesOfExercise(cat, sub) {
    var c = String(cat || '').toUpperCase(), n = String(sub || '').toUpperCase(), both = c + ' ' + n;
    function has(re) { return re.test(both); }
    if (has(/WARM_UP|CARDIO|UNKNOWN|^\s*$/) && !has(/ROW|PRESS|CURL|SQUAT/)) return null;
    if (has(/DEADLIFT|GOOD_MORNING/)) {
      if (has(/STRAIGHT_LEG|STIFF_LEG|ROMANIAN|GOOD_MORNING|SINGLE_LEG/)) return { hamstrings: 1, glutes: 0.7, lowerBack: 0.6 };
      return { hamstrings: 0.8, glutes: 0.9, lowerBack: 0.8, quads: 0.4, back: 0.3 };
    }
    if (has(/LEG_CURL|HAMSTRING/)) return { hamstrings: 1 };
    if (has(/LEG_EXTENSION/)) return { quads: 1 };
    if (has(/CALF/)) return { calves: 1 };
    if (has(/SQUAT|LEG_PRESS/)) return { quads: 1, glutes: 0.8, hamstrings: 0.3, lowerBack: 0.2 };
    if (has(/LUNGE|STEP_UP/)) return { quads: 0.9, glutes: 0.9, hamstrings: 0.4 };
    if (has(/HIP_RAISE|HIP_THRUST|GLUTE|BRIDGE|HIP_SWING|KETTLEBELL_SWING/)) return { glutes: 1, hamstrings: 0.5, lowerBack: 0.2 };
    if (has(/HYPEREXTENSION|BACK_EXTENSION/)) return { lowerBack: 1, glutes: 0.4, hamstrings: 0.3 };
    if (has(/TRICEP/)) return { triceps: 1 };
    if (has(/\bDIP|_DIP/)) return { triceps: 1, chest: 0.5, shoulders: 0.3 };
    if (has(/FLYE|\bFLY\b|_FLY\b/) && !has(/REVERSE|REAR/)) return { chest: 1, shoulders: 0.3 };
    if (has(/BENCH_PRESS|CHEST|PUSH_UP|PUSHUP/)) return { chest: 1, triceps: 0.5, shoulders: 0.5 };
    if (has(/SHOULDER_PRESS|OVERHEAD_PRESS|MILITARY|ARNOLD/)) return { shoulders: 1, triceps: 0.5 };
    if (has(/LATERAL_RAISE|FRONT_RAISE|SHOULDER_STABILITY/)) return { shoulders: 1 };
    if (has(/REVERSE_FLY|REAR_DELT|FACE_PULL/)) return { shoulders: 0.7, back: 0.6 };
    if (has(/PULLOVER/)) return { back: 0.7, chest: 0.4 };
    if (has(/PULL_UP|PULLUP|CHIN|PULLDOWN|LAT_/)) return { back: 1, biceps: 0.5 };
    if (has(/(^|[\s_])ROW/)) return has(/RENEGADE|PLANK/) ? { back: 1, biceps: 0.5, core: 0.5 } : { back: 1, biceps: 0.5, lowerBack: 0.2 };
    if (has(/SHRUG/)) return { back: 0.7, shoulders: 0.3 };
    if (has(/CURL/)) return { biceps: 1 };
    if (has(/CORE|CRUNCH|PLANK|SIT_UP|SITUP|HIP_STABILITY|LEG_RAISE|RUSSIAN|ABS|OBLIQUE|CHOP|TWIST/)) return { core: 1 };
    if (has(/OLYMPIC|CLEAN|SNATCH|THRUSTER|TOTAL_BODY|BURPEE|CARRY/)) return { quads: 0.5, glutes: 0.5, back: 0.5, shoulders: 0.5, core: 0.4, hamstrings: 0.3 };
    return null;
  }
  function exerciseName(cat, sub) {
    var t = String(sub || cat || '').replace(/_/g, ' ').toLowerCase().trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
  }
  var TE_WORDS = ['no real benefit', 'minor benefit', 'maintaining fitness', 'improving fitness', 'highly improving', 'overreaching'];
  function teWord(v) { return U.isNum(v) ? TE_WORDS[Math.max(0, Math.min(5, Math.floor(v)))] : null; }

  function list(x) { return Array.isArray(x) ? x : []; }

  function readActivities(j) {
    var arr = Array.isArray(j) ? j : list(U.findKey(j, 'activities') || U.findKey(j, 'activityList'));
    var out = [];
    arr.forEach(function (a) {
      if (!a || typeof a !== 'object') return;
      var start = String(a.startTimeLocal || '');
      if (!/^\d{4}-\d{2}-\d{2}/.test(start)) return;
      var typeKey = a.activityType && a.activityType.typeKey ? a.activityType.typeKey : (typeof a.activityType === 'string' ? a.activityType : '');
      var dur = U.num(a.duration, U.num(a.movingDuration, U.num(a.elapsedDuration, 0)));
      var zones = [];
      for (var z = 1; z <= 5; z++) zones.push(U.num(a['hrTimeInZone_' + z], 0));
      var areas = {}, muscles = {}, exercises = [];
      list(a.summarizedExerciseSets).forEach(function (s) {
        if (!s) return;
        var nSets = Math.max(1, U.num(s.sets, 1));
        var area = areaOfExercise(s.category);
        if (area) areas[area] = (areas[area] || 0) + nSets;
        var mm = musclesOfExercise(s.category, s.subCategory);
        if (mm) Object.keys(mm).forEach(function (k) { muscles[k] = Math.round(((muscles[k] || 0) + mm[k] * nSets) * 10) / 10; });
        var nm = exerciseName(s.category, s.subCategory);
        if (nm) exercises.push({ name: nm, sets: nSets, reps: U.isNum(s.reps) ? s.reps : null });
      });
      var startMin = parseInt(start.substr(11, 2) || '0', 10) * 60 + parseInt(start.substr(14, 2) || '0', 10);
      var span = U.num(a.elapsedDuration, dur);
      out.push({
        id: a.activityId != null ? String(a.activityId) : start,
        name: a.activityName || '',
        typeKey: typeKey,
        sport: sportOf(typeKey, a.activityName),
        outdoor: isOutdoorRide(typeKey),
        date: start.slice(0, 10),
        startMin: startMin,
        endMin: startMin + Math.max(1, Math.round(Math.max(span, dur) / 60)),
        durationMin: Math.round(dur / 60),
        movingMin: U.isNum(a.movingDuration) && a.movingDuration > 0 ? Math.round(a.movingDuration / 60) : null,
        distanceKm: U.isNum(a.distance) ? Math.round(a.distance / 100) / 10 : null,
        avgHR: U.isNum(a.averageHR) ? Math.round(a.averageHR) : null,
        maxHR: U.isNum(a.maxHR) ? Math.round(a.maxHR) : null,
        load: U.isNum(a.activityTrainingLoad) ? Math.round(a.activityTrainingLoad) : null,
        aerobicTE: U.isNum(a.aerobicTrainingEffect) ? U.r1(a.aerobicTrainingEffect) : null,
        anaerobicTE: U.isNum(a.anaerobicTrainingEffect) ? U.r1(a.anaerobicTrainingEffect) : null,
        calories: U.isNum(a.calories) ? Math.round(a.calories) : null,
        zones: zones,
        areas: areas, muscles: muscles, exercises: exercises,
        sets: U.isNum(a.activeSets) ? a.activeSets : (U.isNum(a.totalSets) ? a.totalSets : null), reps: U.isNum(a.totalReps) ? a.totalReps : null,
        aerobicWord: teWord(a.aerobicTrainingEffect), anaerobicWord: teWord(a.anaerobicTrainingEffect),
        steps: U.isNum(a.steps) ? a.steps : null, climbM: U.isNum(a.elevationGain) ? Math.round(a.elevationGain) : null,
        avgSpeedKmh: U.isNum(a.averageSpeed) && a.averageSpeed > 0 ? Math.round(a.averageSpeed * 36) / 10 : null,
        bbDelta: U.isNum(a.differenceBodyBattery) ? a.differenceBodyBattery : null
      });
    });
    out.sort(function (x, y) { return x.date === y.date ? x.startMin - y.startMin : (x.date < y.date ? -1 : 1); });
    return out;
  }

  function readSleepDay(j) {
    if (!j || typeof j !== 'object') return null;
    var dto = (j.dailySleepDTO && typeof j.dailySleepDTO === 'object') ? j.dailySleepDTO : j;
    var secs = U.num(dto.sleepTimeSeconds, null);
    var score = null, scores = dto.sleepScores;
    if (scores && scores.overall && U.isNum(scores.overall.value)) score = scores.overall.value;
    if (score == null) { var s2 = U.findKey(dto, 'overallScore'); if (U.isNum(s2)) score = s2; }
    if (score == null) { var s3 = U.findKey(dto, 'sleepScore'); if (U.isNum(s3)) score = s3; }
    if (!(secs > 0) && score == null) return null;
    var need = dto.sleepNeed && U.isNum(dto.sleepNeed.actual) ? dto.sleepNeed.actual : null;
    return {
      date: dto.calendarDate || null,
      seconds: secs > 0 ? secs : null,
      score: (score != null && score > 0 && score <= 100) ? Math.round(score) : null,
      deep: U.num(dto.deepSleepSeconds, null), rem: U.num(dto.remSleepSeconds, null), light: U.num(dto.lightSleepSeconds, null),
      awake: U.num(dto.awakeSleepSeconds, null), awakeCount: U.num(dto.awakeCount, null),
      stress: U.num(dto.avgSleepStress, null), needMin: need,
      end: dto.sleepEndTimestampLocal || null,
      restingHr: U.num(U.findKey(j, 'restingHeartRate'), null)
    };
  }

  function readHrv(j) {
    var arr = list(j && j.hrvSummaries);
    if (!arr.length && j && j.hrvSummary) arr = [j.hrvSummary];
    if (!arr.length && Array.isArray(j)) arr = j;
    return arr.filter(function (h) { return h && h.calendarDate; }).map(function (h) {
      var b = h.baseline || {};
      return {
        date: h.calendarDate, lastNight: U.num(h.lastNightAvg, null), weeklyAvg: U.num(h.weeklyAvg, null),
        status: typeof h.status === 'string' ? h.status.toUpperCase() : null,
        low: U.num(b.balancedLow, null), high: U.num(b.balancedUpper, null), lowUpper: U.num(b.lowUpper, null)
      };
    }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }

  function readBattery(j) {
    var days = Array.isArray(j) ? j : list(U.findKey(j, 'bodyBatteryStatList'));
    return days.filter(function (d) { return d && (d.date || d.calendarDate); }).map(function (d) {
      var idx = null;
      list(d.bodyBatteryValueDescriptorDTOList).forEach(function (desc) {
        if (desc && desc.bodyBatteryValueDescriptorKey === 'bodyBatteryLevel') idx = desc.bodyBatteryValueDescriptorIndex;
      });
      var levels = [];
      list(d.bodyBatteryValuesArray).forEach(function (row) {
        if (!Array.isArray(row) || row.length < 2) return;
        var v = (U.isNum(idx) && idx >= 0 && idx < row.length) ? row[idx] : ((row.length > 2 && U.isNum(row[2])) ? row[2] : row[1]);
        if (U.isNum(v) && v >= 0 && v <= 100) levels.push(Math.round(v));
      });
      return {
        date: d.date || d.calendarDate, charged: U.num(d.charged, null), drained: U.num(d.drained, null),
        peak: levels.length ? Math.max.apply(null, levels) : null, low: levels.length ? Math.min.apply(null, levels) : null,
        now: levels.length ? levels[levels.length - 1] : null
      };
    }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }

  function readSummaries(j) {
    var arr = list(j && j.data);
    if (!arr.length && Array.isArray(j)) arr = j;
    return arr.filter(function (d) { return d && d.calendarDate; }).map(function (d) {
      var hr = d.heartRate || {}, st = d.stress || {}, bb = d.bodyBattery || {}, mv = d.movement || {}, im = d.intensityMinutes || {}, cal = d.calories || {};
      return {
        date: d.calendarDate, rhr: U.num(hr.restingValue, null), stress: U.num(st.avgLevel, null),
        bbMax: U.num(bb.maxValue, null), bbMin: U.num(bb.minValue, null), bbNow: U.num(bb.latestValue, null),
        steps: mv.steps ? U.num(mv.steps.value, null) : null,
        intensity: U.num(im.moderate, 0) + 2 * U.num(im.vigorous, 0),
        activeKcal: U.num(cal.burnedActive, null), totalKcal: U.num(cal.burnedTotal, null)
      };
    }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }

  function readToday(j) {
    if (!j || typeof j !== 'object') return null;
    function pos(v) { return U.isNum(v) && v > 0 ? v : null; }
    return {
      rhr: pos(j.restingHeartRate), rhr7: pos(j.lastSevenDaysAvgRestingHeartRate),
      stress: pos(j.averageStressLevel), stressLabel: typeof j.stressQualifier === 'string' ? j.stressQualifier : null,
      bbNow: U.num(j.bodyBatteryMostRecentValue, null), bbMax: U.num(j.bodyBatteryHighestValue, null), bbMin: U.num(j.bodyBatteryLowestValue, null),
      bbWake: U.num(j.bodyBatteryAtWakeTime, null), bbSleep: U.num(j.bodyBatteryDuringSleep, null),
      steps: U.num(j.totalSteps, null), stepGoal: U.num(j.dailyStepGoal, null),
      activeKcal: U.num(j.activeKilocalories, null), totalKcal: U.num(j.totalKilocalories, null),
      intensity: U.num(j.moderateIntensityMinutes, 0) + 2 * U.num(j.vigorousIntensityMinutes, 0),
      lastSync: j.lastSyncTimestampGMT || null
    };
  }

  function readVo2(j) {
    var arr = Array.isArray(j) ? j : [];
    var out = { generic: null, cycling: null };
    arr.forEach(function (m) {
      if (!m) return;
      ['generic', 'cycling'].forEach(function (k) {
        var v = m[k];
        if (v && (U.isNum(v.vo2MaxPreciseValue) || U.isNum(v.vo2MaxValue))) {
          if (!out[k] || String(v.calendarDate || '') >= String(out[k].date || '')) out[k] = { date: v.calendarDate || null, value: U.r1(U.num(v.vo2MaxPreciseValue, v.vo2MaxValue)) };
        }
      });
    });
    return out;
  }

  function readZones(j) {
    var arr = Array.isArray(j) ? j : [];
    var out = {};
    arr.forEach(function (z) {
      if (!z || !U.isNum(z.zone1Floor) || !U.isNum(z.zone5Floor)) return;
      out[String(z.sport || 'DEFAULT').toUpperCase()] = {
        floors: [z.zone1Floor, z.zone2Floor, z.zone3Floor, z.zone4Floor, z.zone5Floor], max: U.num(z.maxHeartRateUsed, null)
      };
    });
    return out;
  }

  function readNutrition(j) {
    if (!j || typeof j !== 'object') return null;
    var c = j.dailyNutritionContent || {}, g = j.dailyNutritionGoals || {};
    if (!U.isNum(c.calories) && !U.isNum(c.protein)) return null;
    return {
      kcal: U.num(c.calories, null), protein: U.num(c.protein, null), carbs: U.num(c.carbs, null), fat: U.num(c.fat, null),
      goalKcal: U.num(g.adjustedCalories, U.num(g.calories, null)), goalProtein: U.num(g.adjustedProtein, U.num(g.protein, null)),
      goalCarbs: U.num(g.adjustedCarbs, U.num(g.carbs, null)), goalFat: U.num(g.adjustedFat, U.num(g.fat, null)),
      meals: list(j.mealDetails).length
    };
  }

  function readWeight(j) {
    var best = null;
    list(j && j.dailyWeightSummaries).forEach(function (d) {
      var w = d && d.latestWeight && d.latestWeight.weight;
      if (U.isNum(w) && w > 0 && (!best || String(d.summaryDate) >= best.date)) best = { date: String(d.summaryDate || ''), kg: w };
    });
    if (!best && j && j.totalAverage && U.isNum(j.totalAverage.weight)) best = { date: '', kg: j.totalAverage.weight };
    if (!best) return null;
    if (best.kg > 400) best.kg = best.kg / 1000;       // some Garmin services report grams
    return (best.kg >= 30 && best.kg <= 250) ? { date: best.date, kg: U.r1(best.kg) } : null;
  }

  /* raw: { id: reply JSON or null }. Returns everything the coach uses, with nulls where Garmin gave nothing. */
  function normalise(raw, today) {
    raw = raw || {};
    var acts = readActivities(raw.activities);
    var sleepToday = readSleepDay(raw.sleep);
    var sleepHist = list(raw.sleepRange).map(readSleepDay).filter(function (s) { return s && s.date; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (sleepToday && !sleepToday.date) sleepToday.date = today;
    if (!sleepToday || sleepToday.date !== today) {
      var fromRange = sleepHist.filter(function (s) { return s.date === today; })[0];
      if (fromRange) sleepToday = fromRange; else if (sleepToday && sleepToday.date !== today) sleepToday = null;
    }
    var hrvHist = readHrv(raw.hrv);
    var hrvToday = hrvHist.filter(function (h) { return h.date === today; })[0] || null;
    var bbHist = readBattery(raw.battery);
    var bbToday = bbHist.filter(function (b) { return b.date === today; })[0] || null;
    var sums = readSummaries(raw.summaries);
    var sumToday = sums.filter(function (s) { return s.date === today; })[0] || null;
    var t = readToday(raw.today) || {};

    var rhrHist = sums.filter(function (s) { return s.date < today && U.isNum(s.rhr) && s.rhr > 20; }).map(function (s) { return s.rhr; });
    var rhrToday = t.rhr || (sumToday && sumToday.rhr) || (sleepToday && sleepToday.restingHr) || null;
    var rhrBase = t.rhr7 || U.median(rhrHist.slice(-7)) || null;

    var hrvBase = null;
    if (hrvToday && U.isNum(hrvToday.low) && U.isNum(hrvToday.high)) hrvBase = { low: hrvToday.low, high: hrvToday.high };
    else {
      var prev = hrvHist.filter(function (h) { return h.date < today && U.isNum(h.lastNight); }).map(function (h) { return h.lastNight; });
      if (prev.length >= 4) { var md = U.median(prev); hrvBase = { low: Math.round(md * 0.88), high: Math.round(md * 1.15) }; }
    }

    var zones = readZones(raw.zones);
    return {
      today: today,
      activities: acts,
      sleep: sleepToday,
      sleepHistory: sleepHist,
      hrv: hrvToday, hrvHistory: hrvHist, hrvBase: hrvBase,
      battery: {
        now: U.isNum(t.bbNow) ? t.bbNow : (bbToday ? bbToday.now : (sumToday ? sumToday.bbNow : null)),
        peak: U.isNum(t.bbMax) ? t.bbMax : (bbToday ? bbToday.peak : (sumToday ? sumToday.bbMax : null)),
        wake: U.isNum(t.bbWake) ? t.bbWake : null,
        charged: bbToday ? bbToday.charged : null
      },
      batteryHistory: bbHist,
      rhr: { today: rhrToday, base: rhrBase ? Math.round(rhrBase) : null },
      stress: { today: t.stress || (sumToday && sumToday.stress) || null, sleep: sleepToday ? sleepToday.stress : null },
      steps: U.isNum(t.steps) ? t.steps : (sumToday ? sumToday.steps : null),
      day: { stepGoal: U.num(t.stepGoal, null), activeKcal: U.num(t.activeKcal, sumToday ? sumToday.activeKcal : null), totalKcal: U.num(t.totalKcal, sumToday ? sumToday.totalKcal : null), intensity: U.num(t.intensity, null) },
      summaries: sums,
      vo2: readVo2(raw.vo2),
      zones: zones,
      nutrition: readNutrition(raw.nutrition),
      weight: readWeight(raw.weight),
      has: {
        activities: Array.isArray(raw.activities) || acts.length > 0,
        sleep: !!sleepToday, hrv: !!hrvToday, battery: U.isNum(t.bbNow) || !!bbToday, rhr: !!rhrToday
      }
    };
  }

  /* True once a reply already holds today's value, so it can be kept for longer. */
  function settled(id, json, today) {
    if (id === 'sleep') { var s = readSleepDay(json); return !!(s && (s.score != null || s.seconds)); }
    if (id === 'sleepRange') return list(json).map(readSleepDay).some(function (s) { return s && s.date === today; });
    if (id === 'hrv') return readHrv(json).some(function (h) { return h.date === today && h.lastNight != null; });
    return false;
  }

  function cleanKey(raw) {
    if (typeof raw !== 'string') return null;
    var k = raw.trim().replace(/^authorization\s*:\s*/i, '').replace(/^apikey\b[\s:]*/i, '').trim();
    k = k.replace(/^["'`\[<]+|["'`\]>]+$/g, '').replace(/\s+/g, '');
    return (k.length >= 16 && k.length <= 512 && /^[\x21-\x7e]+$/.test(k)) ? k : null;
  }

  return { requests: requests, normalise: normalise, settled: settled, sportOf: sportOf, areaOfExercise: areaOfExercise, musclesOfExercise: musclesOfExercise, cleanKey: cleanKey, readActivities: readActivities };
})();
if (typeof module !== 'undefined') module.exports = IC;
