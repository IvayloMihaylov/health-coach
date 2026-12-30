/* Sample data shaped like Garmin's Personal API replies and Open-Meteo's forecast, for tests and the mock server. */
'use strict';
const IC = require('../web/lib/util.js');
const U = IC.util;

function act(date, time, typeKey, minutes, extra) {
  return Object.assign({
    activityId: Number(date.replace(/-/g, '').slice(2) + time.replace(':', '')), activityName: typeKey.replace(/_/g, ' '),
    startTimeLocal: date + ' ' + time + ':00', startTimeGMT: date + ' ' + time + ':00',
    activityType: { typeId: 1, typeKey: typeKey, parentTypeId: 17 },
    duration: minutes * 60, movingDuration: minutes * 60, distance: typeKey.indexOf('cycl') > -1 || typeKey.indexOf('bik') > -1 ? minutes * 420 : (typeKey.indexOf('run') > -1 ? minutes * 165 : 0),
    averageHR: 128, maxHR: 156, calories: minutes * 9, activityTrainingLoad: typeKey === 'walking' ? minutes * 0.3 : minutes * 1.1, aerobicTrainingEffect: 2.9, anaerobicTrainingEffect: 0.3,
    hrTimeInZone_1: 300, hrTimeInZone_2: minutes * 40, hrTimeInZone_3: minutes * 12, hrTimeInZone_4: 60, hrTimeInZone_5: 0,
    differenceBodyBattery: -Math.round(minutes / 6)
  }, extra || {});
}

/* opts: { activities: [[daysAgo, 'HH:MM', typeKey, minutes, extra]], sleepScore, sleepHours, hrv, hrvStatus, battery, rhr, rhrBase, nutrition } */
function garmin(today, opts) {
  opts = opts || {};
  const acts = (opts.activities || [
    [1, '08:05', 'walking', 95], [2, '08:02', 'walking', 100], [2, '11:00', 'indoor_rowing', 40], [3, '08:00', 'walking', 90],
    [4, '10:40', 'strength_training', 45, { summarizedExerciseSets: [{ category: 'BENCH_PRESS', sets: 3, reps: 30 }, { category: 'SHOULDER_PRESS', sets: 3, reps: 30 }, { category: 'TRICEPS_EXTENSION', sets: 3, reps: 36 }] }],
    [5, '10:45', 'road_biking', 150, { activityTrainingLoad: 190, aerobicTrainingEffect: 3.6 }], [6, '11:00', 'treadmill_running', 45]
  ]).map(a => act(U.dateAdd(today, -a[0]), a[1], a[2], a[3], a[4]));
  acts.sort((a, b) => (a.startTimeLocal < b.startTimeLocal ? 1 : -1)); // newest first, as Garmin returns them
  const score = opts.sleepScore == null ? 82 : opts.sleepScore, hours = opts.sleepHours == null ? 7.4 : opts.sleepHours;
  const sleepDay = (date, sc, hrs) => ({
    id: 1, calendarDate: date, sleepTimeSeconds: Math.round(hrs * 3600), deepSleepSeconds: 4800, lightSleepSeconds: Math.round(hrs * 3600) - 4800 - 5400 , remSleepSeconds: 5400,
    awakeSleepSeconds: 1500, awakeCount: 2, avgSleepStress: opts.sleepStress == null ? 17 : opts.sleepStress, avgHeartRate: 49,
    sleepStartTimestampLocal: date + 'T23:05:00.0', sleepEndTimestampLocal: date + 'T06:50:00.0',
    sleepScores: { overall: { value: sc, qualifierKey: sc >= 80 ? 'GOOD' : 'FAIR' }, totalDuration: { qualifierKey: 'GOOD' } },
    sleepNeed: { baseline: 480, actual: 470, feedback: 'NO_CHANGE' }
  });
  const hrvLast = opts.hrv == null ? 58 : opts.hrv, hrvStatus = opts.hrvStatus || 'BALANCED';
  const hrvDay = (date, v, st) => ({ calendarDate: date, weeklyAvg: 56, lastNightAvg: v, lastNight5MinHigh: v + 22, baseline: { lowUpper: 44, balancedLow: 50, balancedUpper: 66, markerValue: 0.5 }, status: st, feedbackPhrase: 'NONE' });
  const bb = opts.battery == null ? 84 : opts.battery;
  const rhr = opts.rhr == null ? 47 : opts.rhr, rhrBase = opts.rhrBase == null ? 47 : opts.rhrBase;
  const range = n => Array.from({ length: n }, (_, i) => U.dateAdd(today, -(n - 1 - i)));
  const out = {
    activities: acts,
    today: {
      calendarDate: today, totalSteps: 3120, dailyStepGoal: 9000, restingHeartRate: rhr, lastSevenDaysAvgRestingHeartRate: rhrBase, averageStressLevel: 24, stressQualifier: 'BALANCED',
      bodyBatteryMostRecentValue: Math.max(5, bb - 12), bodyBatteryHighestValue: bb, bodyBatteryLowestValue: 22, bodyBatteryAtWakeTime: bb, bodyBatteryDuringSleep: 55,
      activeKilocalories: 210, totalKilocalories: 1180, moderateIntensityMinutes: 12, vigorousIntensityMinutes: 0, lastSyncTimestampGMT: today + 'T08:55:00.0'
    },
    sleep: opts.noSleep ? {} : Object.assign({ dailySleepDTO: sleepDay(today, score, hours) }, { restingHeartRate: rhr, avgOvernightHrv: hrvLast, hrvStatus: hrvStatus }),
    sleepRange: range(14).map((d, i) => sleepDay(d, i === 13 ? score : 74 + (i * 7) % 15, i === 13 ? hours : 6.8 + (i % 4) * 0.3)).filter(s => !(opts.noSleep && s.calendarDate === today)),
    hrv: { userProfilePk: 1, hrvSummaries: range(14).map((d, i) => hrvDay(d, i === 13 ? hrvLast : 54 + (i * 5) % 9, i === 13 ? hrvStatus : 'BALANCED')).filter(h => !(opts.noSleep && h.calendarDate === today)) },
    battery: range(7).map((d, i) => ({
      date: d, charged: 60, drained: 55,
      bodyBatteryValueDescriptorDTOList: [{ bodyBatteryValueDescriptorIndex: 0, bodyBatteryValueDescriptorKey: 'timestamp' }, { bodyBatteryValueDescriptorIndex: 1, bodyBatteryValueDescriptorKey: 'bodyBatteryLevel' }],
      bodyBatteryValuesArray: [[1, 30], [2, i === 6 ? bb : 80], [3, i === 6 ? Math.max(5, bb - 12) : 40]]
    })),
    nutrition: opts.nutrition === null ? {} : {
      mealDate: today, dailyNutritionContent: { calories: 640, carbs: 82, protein: 31, fat: 19 },
      dailyNutritionGoals: { calories: 2900, carbs: 360, protein: 176, fat: 97, adjustedCalories: 3100 }, mealDetails: [{}]
    },
    summaries: { data: range(14).map((d, i) => ({ calendarDate: d, heartRate: { restingValue: i === 13 ? rhr : rhrBase + (i % 3) - 1, minValue: 44, maxValue: 150 }, stress: { avgLevel: 24 + (i % 5) }, bodyBattery: { minValue: 20, maxValue: i === 13 ? bb : 82, latestValue: 50 }, movement: { steps: { value: 9000 + i * 100, goal: 9000 } }, intensityMinutes: { moderate: 30, vigorous: 10, goal: 150 }, calories: { burnedActive: 600, burnedTotal: 2700 } })) },
    vo2: [{ generic: { calendarDate: U.dateAdd(today, -6), vo2MaxPreciseValue: 51.3, vo2MaxValue: 51 }, cycling: { calendarDate: U.dateAdd(today, -5), vo2MaxPreciseValue: 53.8, vo2MaxValue: 54 } }],
    zones: [{ sport: 'DEFAULT', trainingMethod: 'HR_MAX', zone1Floor: 92, zone2Floor: 110, zone3Floor: 129, zone4Floor: 147, zone5Floor: 166, maxHeartRateUsed: 184 },
      { sport: 'CYCLING', trainingMethod: 'LACTATE_THRESHOLD', zone1Floor: 88, zone2Floor: 106, zone3Floor: 124, zone4Floor: 142, zone5Floor: 160, maxHeartRateUsed: 180 }],
    weight: { dailyWeightSummaries: [{ summaryDate: U.dateAdd(today, -3), latestWeight: { weight: 76400, calendarDate: U.dateAdd(today, -3) } }] }
  };
  return out;
}

/* Open-Meteo style forecast. spec per day: { temp:[min,max], rain: {hour: mm}, prob, wind, gust, code, sunrise:'HH:MM', sunset:'HH:MM', nightMin } */
function forecast(today, daySpecs, pastSpecs) {
  const past = pastSpecs || [{}, {}];
  const all = past.concat(daySpecs);
  const hourly = { time: [], temperature_2m: [], apparent_temperature: [], precipitation: [], precipitation_probability: [], weather_code: [], wind_speed_10m: [], wind_gusts_10m: [], wind_direction_10m: [], relative_humidity_2m: [], snowfall: [] };
  const daily = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_sum: [], precipitation_probability_max: [], wind_speed_10m_max: [], wind_gusts_10m_max: [], sunrise: [], sunset: [] };
  all.forEach((s, i) => {
    const date = U.dateAdd(today, i - past.length);
    const t = s.temp || [6, 10], rain = s.rain || {}, wind = s.wind == null ? 12 : s.wind, gust = s.gust == null ? wind * 1.8 : s.gust, code = s.code == null ? 2 : s.code;
    let sum = 0;
    for (let h = 0; h < 24; h++) {
      // coldest at 06:00, warmest at 14:00
      const phase = Math.cos((h - 14) / 24 * 2 * Math.PI);
      const temp = t[0] + (t[1] - t[0]) * (phase + 1) / 2;
      const mm = rain[h] || (rain.all || 0);
      sum += mm;
      hourly.time.push(date + 'T' + U.pad2(h) + ':00');
      hourly.temperature_2m.push(Math.round(temp * 10) / 10);
      hourly.apparent_temperature.push(Math.round((temp - wind / 8) * 10) / 10);
      hourly.precipitation.push(mm);
      hourly.precipitation_probability.push(mm > 0 ? 90 : (s.prob == null ? 5 : s.prob));
      hourly.weather_code.push(mm > 0 ? 61 : code);
      hourly.wind_speed_10m.push(wind); hourly.wind_gusts_10m.push(gust); hourly.wind_direction_10m.push(240);
      hourly.relative_humidity_2m.push(80); hourly.snowfall.push(s.snow || 0);
    }
    daily.time.push(date); daily.weather_code.push(sum > 0 ? 61 : code); daily.temperature_2m_max.push(t[1]); daily.temperature_2m_min.push(t[0]);
    daily.precipitation_sum.push(Math.round(sum * 10) / 10); daily.precipitation_probability_max.push(sum > 0 ? 90 : (s.prob || 5));
    daily.wind_speed_10m_max.push(wind); daily.wind_gusts_10m_max.push(gust);
    daily.sunrise.push(date + 'T' + (s.sunrise || '08:06')); daily.sunset.push(date + 'T' + (s.sunset || '15:58'));
  });
  return { latitude: 51.48, longitude: 0.0, timezone: 'Europe/London', utc_offset_seconds: 0, hourly, daily,
    current: { time: today + 'T09:00', temperature_2m: 7, apparent_temperature: 5, precipitation: 0, weather_code: 2, wind_speed_10m: 12, wind_direction_10m: 240, wind_gusts_10m: 22, is_day: 1 } };
}

module.exports = { garmin, forecast, act };
