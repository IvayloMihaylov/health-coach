/* Health Coach - weather. Open-Meteo (free, no key). Turns the reply into one tidy object per day. */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
IC.forecast = (function () {
  'use strict';
  var U = IC.util;
  var VARS = ['temperature_2m', 'apparent_temperature', 'precipitation', 'precipitation_probability', 'weather_code', 'wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m', 'relative_humidity_2m', 'snowfall'];
  var HOURLY = VARS.join(',');
  var DAILY = 'sunrise,sunset';
  var CURRENT = 'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day';
  var PAST_DAYS = 2, FORECAST_DAYS = 8;
  /* Independent forecast models that all cover the UK and Europe. Their hourly values are blended into one forecast. */
  var MODELS = [
    ['ukmo_seamless', 'UK Met Office', 'UKMO'], ['ecmwf_ifs025', 'ECMWF', 'ECMWF'], ['icon_seamless', 'DWD ICON', 'ICON'], ['gfs_seamless', 'NOAA GFS', 'GFS'], ['meteofrance_seamless', 'M\u00e9t\u00e9o-France', 'M\u00e9t\u00e9o-France']
  ];
  /* The order of the side-by-side table (the same as in Weather Coach). */
  var CMP_ORDER = ['ecmwf_ifs025', 'ukmo_seamless', 'icon_seamless', 'meteofrance_seamless', 'gfs_seamless'];
  var WET_MM = 0.5;   /* a model counts as "wet" for a day from this much rain */
  function shortName(id) { for (var i = 0; i < MODELS.length; i++) if (MODELS[i][0] === id) return MODELS[i][2]; return id === 'best_match' ? 'Best match' : id.replace(/_/g, ' '); }
  function modelName(id) { for (var i = 0; i < MODELS.length; i++) if (MODELS[i][0] === id) return MODELS[i][1]; return id === 'best_match' ? 'Best match' : id.replace(/_/g, ' '); }

  /* single = true asks for the service's own "best match" forecast only (the fallback if a model name is ever retired). */
  function url(lat, lon, single) {
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + Number(lat).toFixed(4) + '&longitude=' + Number(lon).toFixed(4) +
      '&current=' + CURRENT + '&hourly=' + HOURLY + '&daily=' + DAILY +
      '&timezone=auto&forecast_days=' + FORECAST_DAYS + '&past_days=' + PAST_DAYS + '&wind_speed_unit=kmh&temperature_unit=celsius&precipitation_unit=mm' +
      (single ? '' : '&models=' + MODELS.map(function (m) { return m[0]; }).join(','));
  }
  function geocodeUrl(q) {
    return 'https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name=' + encodeURIComponent(q);
  }
  function postcodeUrl(q) {
    return 'https://api.postcodes.io/postcodes/' + encodeURIComponent(q.replace(/\s+/g, ''));
  }
  function looksLikePostcode(q) { return /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2}$/.test(String(q).trim()); }
  function minutesOf(iso) { return parseInt(iso.substr(11, 2), 10) * 60 + parseInt(iso.substr(14, 2), 10); }

  var isWetCode = function (c) { return (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95; };
  var isSnowCode = function (c) { return (c >= 71 && c <= 77) || c === 85 || c === 86; };

  /* Wind chill (the standard North American / UK formula). Only defined at 10 degrees or below with some wind. */
  function windChill(tempC, windKmh) {
    if (!U.isNum(tempC) || !U.isNum(windKmh) || tempC > 10 || windKmh < 4.8) return null;
    var v = Math.pow(windKmh, 0.16);
    return Math.min(tempC, 13.12 + 0.6215 * tempC - 11.37 * v + 0.3965 * tempC * v);
  }

  /* Which models are in the reply: [''] for a single forecast, otherwise the name suffixes. */
  function suffixes(H) {
    if (Array.isArray(H.temperature_2m)) return [''];
    var out = [];
    Object.keys(H).forEach(function (k) { if (k.indexOf('temperature_2m_') === 0 && Array.isArray(H[k])) out.push(k.slice('temperature_2m_'.length)); });
    return out;
  }

  /* ---------- The models side by side ---------- */
  function rangeText(a, b, dp) {
    var x = dp ? a.toFixed(dp) : String(U.r0(a)), y = dp ? b.toFixed(dp) : String(U.r0(b));
    return x === y ? x : x + '\u2013' + y;
  }
  /* How well the models agree about one day. rows = [{ok, tmax, rain, gust}].
     Agree: highs within 2 degrees, the same answer on rain, gusts within 15 km/h.
     Disagree: highs more than 4 degrees apart, a real split on rain, or gusts more than 30 km/h apart. */
  function agreement(rows) {
    var ok = rows.filter(function (r) { return r.ok; }), n = ok.length;
    if (n < 2) return { level: '', n: n, wetN: 0, label: n ? 'Only one model reaches this far' : 'No model data for this day', chip: '', sentence: '' };
    var hiMax = -99, hiMin = 99, rMax = 0, rMin = 1e9, gMax = 0, gMin = 1e9, wetN = 0;
    ok.forEach(function (r) {
      hiMax = Math.max(hiMax, r.tmax); hiMin = Math.min(hiMin, r.tmax);
      rMax = Math.max(rMax, r.rain); rMin = Math.min(rMin, r.rain);
      if (r.gust != null) { gMax = Math.max(gMax, r.gust); gMin = Math.min(gMin, r.gust); }
      if (r.rain >= WET_MM) wetN++;
    });
    if (gMin > gMax) gMin = gMax;
    var spread = hiMax - hiMin, gSpread = gMax - gMin, split = wetN > 0 && wetN < n;
    var level = 'medium';
    if (spread > 4 || (split && Math.min(wetN, n - wetN) >= 2 && rMax >= 2) || (rMax >= 8 && rMin < 1) || gSpread > 30) level = 'low';
    else if (spread <= 2 && !split && rMax - rMin <= Math.max(2, 0.6 * rMax) && gSpread <= 15) level = 'high';
    var rainWords = wetN === 0 ? 'all dry' : (wetN === n ? 'all wet, ' + rangeText(rMin, rMax, 1) + ' mm' : wetN + ' of ' + n + ' wet');
    var tempWords = spread < 0.75 ? 'highs agree' : 'highs within ' + Math.max(1, U.r0(spread)) + '\u00b0';
    var sentence;
    if (wetN === 0) sentence = (n === 2 ? 'Both' : 'All ' + n) + ' models keep it dry';
    else if (wetN === n) sentence = (n === 2 ? 'Both' : 'All ' + n) + ' models bring rain (' + rangeText(rMin, rMax, 1) + ' mm)';
    else sentence = wetN + ' of ' + n + ' models bring rain (up to ' + rMax.toFixed(1) + ' mm), the rest stay dry';
    if (spread >= 3) sentence += ', and highs differ by ' + U.r0(spread) + '\u00b0';
    return {
      level: level, n: n, wetN: wetN, spread: U.r1(spread), rainMin: U.r1(rMin), rainMax: U.r1(rMax), gustMin: U.r0(gMin), gustMax: U.r0(gMax), hiMin: U.r1(hiMin), hiMax: U.r1(hiMax),
      label: (level === 'high' ? 'Models agree' : (level === 'low' ? 'Models disagree' : 'Models mostly agree')) + ': ' + tempWords + ', ' + rainWords,
      chip: wetN === 0 ? 'All dry' : (wetN === n ? 'All wet' : wetN + '/' + n + ' wet'),
      sentence: sentence + '.'
    };
  }
  /* One day from every model: a row each (high, low, rain, gusts), the hour-by-hour range between them, and how well they agree.
     Models stop at different distances ahead, so a model only counts for a day it covers. M = the per-model columns, base = index of 00:00. */
  function compare(M, base, N) {
    var rows = [], lo = [], hi = [], rLo = [], rHi = [], h, k;
    for (h = 0; h <= 24; h++) { lo.push(null); hi.push(null); }
    for (h = 0; h < 24; h++) { rLo.push(null); rHi.push(null); }
    var sorted = M.slice().sort(function (a, b) {
      var x = CMP_ORDER.indexOf(a.id), y = CMP_ORDER.indexOf(b.id);
      return (x < 0 ? 99 : x) - (y < 0 ? 99 : y);
    });
    sorted.forEach(function (m) {
      var row = { id: m.id, name: shortName(m.id), ok: false, tmax: null, tmin: null, rain: null, gust: null, wind: null }, temp = [], rainH = [];
      var tn = 0, pn = 0, tmax = -99, tmin = 99, rain = 0, gust = null, wind = null, v;
      for (h = 0; h <= 24; h++) {
        v = base + h < N ? m.temperature_2m[base + h] : null;
        temp.push(U.isNum(v) ? v : null);
        if (U.isNum(v) && h < 24) { tn++; tmax = Math.max(tmax, v); tmin = Math.min(tmin, v); }      // the same 24 hours as the blend's high and low
        v = m.wind_gusts_10m[base + h]; if (U.isNum(v)) gust = gust == null ? v : Math.max(gust, v);
        v = m.wind_speed_10m[base + h]; if (U.isNum(v)) wind = wind == null ? v : Math.max(wind, v);
      }
      for (h = 0; h < 24; h++) {            /* precipitation at index i is the total for the hour ending at i */
        v = m.precipitation[base + h + 1];
        rainH.push(U.isNum(v) ? v : null);
        if (U.isNum(v)) { pn++; rain += v; }
      }
      if (tn >= 22 && pn >= 22) {
        row.ok = true; row.tmax = U.r1(tmax); row.tmin = U.r1(tmin); row.rain = U.r1(rain); row.gust = gust == null ? null : U.r0(gust); row.wind = wind == null ? null : U.r0(wind);
        for (k = 0; k <= 24; k++) if (temp[k] != null) { lo[k] = lo[k] == null ? temp[k] : Math.min(lo[k], temp[k]); hi[k] = hi[k] == null ? temp[k] : Math.max(hi[k], temp[k]); }
        for (k = 0; k < 24; k++) if (rainH[k] != null) { rLo[k] = rLo[k] == null ? rainH[k] : Math.min(rLo[k], rainH[k]); rHi[k] = rHi[k] == null ? rainH[k] : Math.max(rHi[k], rainH[k]); }
      }
      rows.push(row);
    });
    return { rows: rows, tLo: lo, tHi: hi, rLo: rLo, rHi: rHi, agree: agreement(rows) };
  }

  /* Returns { days: [...], current: {...}, models: [...] } or throws if the reply is not usable.
     With several models, each hour is blended:
       temperature, feels-like, wind, gusts, humidity -> the middle value (median), so one odd model cannot drag it
       rain and snow amounts -> the average
       chance of rain -> the higher of the published chance and the share of models that show rain
       sky -> the condition at least half the models are at or above */
  function normalise(j) {
    if (!j || !j.hourly || !j.daily || !Array.isArray(j.hourly.time) || !Array.isArray(j.daily.time)) throw new Error('forecast reply not understood');
    var H = j.hourly, D = j.daily, sfx = suffixes(H), N = H.time.length;
    if (!sfx.length) throw new Error('forecast reply has no temperatures');
    function col(name, s) { var c = H[s ? name + '_' + s : name]; return Array.isArray(c) ? c : []; }
    var M = sfx.map(function (s) {
      var m = { id: s || 'best_match', hours: 0 };
      VARS.forEach(function (v) { m[v] = col(v, s); });
      for (var i = 0; i < N; i++) if (U.isNum(m.temperature_2m[i])) m.hours++;
      return m;
    }).filter(function (m) { return m.hours > 0; });
    if (!M.length) throw new Error('forecast reply has no temperatures');

    function vals(name, i) { var a = []; for (var k = 0; k < M.length; k++) { var v = M[k][name][i]; if (U.isNum(v)) a.push(v); } return a; }
    var T = [], A = [], P = [], PP = [], C = [], W = [], G = [], WD = [], RH = [], SN = [], NM = [], NW = [];
    for (var i = 0; i < N; i++) {
      var t = vals('temperature_2m', i);
      NM.push(t.length);
      if (!t.length) { T.push(null); A.push(null); P.push(null); PP.push(null); C.push(null); W.push(null); G.push(null); WD.push(null); RH.push(null); SN.push(null); NW.push(0); continue; }
      T.push(U.median(t)); A.push(U.median(vals('apparent_temperature', i)));
      W.push(U.median(vals('wind_speed_10m', i))); G.push(U.median(vals('wind_gusts_10m', i))); RH.push(U.median(vals('relative_humidity_2m', i)));
      var dirs = vals('wind_direction_10m', i), x = 0, y = 0;
      dirs.forEach(function (d) { x += Math.sin(d * Math.PI / 180); y += Math.cos(d * Math.PI / 180); });
      WD.push(dirs.length ? (Math.atan2(x, y) * 180 / Math.PI + 360) % 360 : null);
      var rains = vals('precipitation', i), wet = rains.filter(function (r) { return r >= 0.1; }).length;
      var rain = rains.length ? U.mean(rains) : null;
      P.push(rain); NW.push(wet); SN.push(U.mean(vals('snowfall', i)));
      var probs = vals('precipitation_probability', i), prob = probs.length ? U.median(probs) : null;
      if (rains.length >= 2) prob = Math.max(prob == null ? 0 : prob, Math.round(100 * wet / rains.length));
      PP.push(prob);
      var codes = vals('weather_code', i).sort(function (p, q) { return p - q; }), code = codes.length ? codes[Math.floor(codes.length / 2)] : null;
      if (code != null && rain != null && rain >= 0.1 && !isWetCode(code) && !isSnowCode(code)) {
        var wetCodes = codes.filter(function (c) { return isWetCode(c) || isSnowCode(c); });
        code = wetCodes.length ? wetCodes[0] : 61;
      }
      C.push(code);
    }
    /* a gap in the middle (rare) takes the nearest earlier hour, so the engine never sees a hole */
    var lastGood = -1;
    for (var q = 0; q < N; q++) if (T[q] != null) lastGood = q;
    if (lastGood < 0) throw new Error('forecast reply has no temperatures');
    function at(arr, i2, d) { if (i2 > lastGood) i2 = lastGood; while (i2 > 0 && arr[i2] == null) i2--; return U.num(arr[i2], d); }
    function hourAt(i3) {
      var tt = at(T, i3, 10), w = at(W, i3, 0);
      return { temp: U.r1(tt), feels: U.r1(at(A, i3, tt)), wind: U.r1(w), gust: U.r1(at(G, i3, w)), dir: Math.round(at(WD, i3, 0)), code: at(C, i3, 0), hum: Math.round(at(RH, i3, 70)) };
    }
    function pick(name) { // sunrise and sunset are the same in every model
      if (Array.isArray(D[name])) return D[name];
      for (var k in D) if (k.indexOf(name + '_') === 0 && Array.isArray(D[k]) && D[k].some(function (v) { return !!v; })) return D[k];
      return [];
    }
    var SR = pick('sunrise'), SS = pick('sunset'), days = [];
    for (var d = 0; d < D.time.length; d++) {
      var base = d * 24;
      if (base + 12 > lastGood) break;                      // beyond the last hour any model covers
      var hours = [], rainH = [], probH = [], snowH = [], agree = [];
      for (var h = 0; h <= 24; h++) hours.push(hourAt(base + h));
      /* precipitation at index i is the total for the hour ending at i */
      for (var k2 = 0; k2 < 24; k2++) {
        var idx = Math.min(base + k2 + 1, lastGood);
        rainH.push(Math.round(at(P, idx, 0) * 100) / 100);
        var pr = at(PP, idx, null);
        probH.push(pr == null ? null : Math.round(pr));
        snowH.push(Math.round(at(SN, idx, 0) * 100) / 100);
        agree.push(NM[idx] >= 2 ? NW[idx] : null);
      }
      var temps = hours.slice(0, 24).map(function (x2) { return x2.temp; });
      var rainSum = rainH.reduce(function (s2, v2) { return s2 + v2; }, 0);
      var dayCodes = hours.slice(7, 20).map(function (x3) { return x3.code; }), counts = {}, best = 0, common = 0, wetCount = 0, snowCount = 0, wetMode = {}, wetBest = 61, wetBestN = 0;
      dayCodes.forEach(function (c) {
        counts[c] = (counts[c] || 0) + 1;
        if (counts[c] > best || (counts[c] === best && c > common)) { best = counts[c]; common = c; }
        if (isSnowCode(c)) snowCount++;
        if (isWetCode(c)) { wetCount++; wetMode[c] = (wetMode[c] || 0) + 1; if (wetMode[c] > wetBestN) { wetBestN = wetMode[c]; wetBest = c; } }
      });
      var code2 = snowCount >= 2 ? 73 : ((wetCount >= 3 || rainSum >= 1) ? (wetCount ? wetBest : 61) : (wetCount >= 1 ? 80 : common));
      var per = M.map(function (m) { // each model's own view of the day, for the "do the models agree" note
        var lo = null, hi = null, r = 0, n = 0;
        for (var hh = 0; hh < 24; hh++) {
          var tv = m.temperature_2m[base + hh], rv = m.precipitation[Math.min(base + hh + 1, N - 1)];
          if (U.isNum(tv)) { n++; lo = lo == null ? tv : Math.min(lo, tv); hi = hi == null ? tv : Math.max(hi, tv); }
          if (U.isNum(rv)) r += rv;
        }
        return n >= 20 ? { id: m.id, name: modelName(m.id), tmin: U.r1(lo), tmax: U.r1(hi), rain: U.r1(r) } : null;
      }).filter(Boolean);
      days.push({
        date: D.time[d], hours: hours, rain: rainH, prob: probH, snow: snowH, agree: agree,
        sunrise: SR[d] ? minutesOf(SR[d]) : 420, sunset: SS[d] ? minutesOf(SS[d]) : 1080,
        code: code2, tmax: U.r1(Math.max.apply(null, temps)), tmin: U.r1(Math.min.apply(null, temps)),
        rainSum: U.r1(rainSum), probMax: Math.max.apply(null, probH.map(function (v3) { return v3 == null ? 0 : v3; })),
        windMax: Math.max.apply(null, hours.slice(0, 24).map(function (x4) { return x4.wind; })), gustMax: Math.max.apply(null, hours.slice(0, 24).map(function (x5) { return x5.gust; })),
        models: per, wetModels: per.filter(function (m2) { return m2.rain >= 1; }).length,
        cmp: compare(M, base, N)
      });
    }
    if (!days.length) throw new Error('forecast reply has no complete days');
    var c = j.current || {};
    return {
      days: days,
      tz: j.timezone || '',
      fetchedAt: Date.now(),
      models: M.map(function (m) { return { id: m.id, name: modelName(m.id), hours: m.hours }; }),
      blended: M.length > 1,
      current: {
        time: c.time || '', temp: U.num(c.temperature_2m, null), feels: U.num(c.apparent_temperature, null),
        rain: U.num(c.precipitation, 0), code: U.num(c.weather_code, 0), wind: U.num(c.wind_speed_10m, 0),
        dir: U.num(c.wind_direction_10m, 0), gust: U.num(c.wind_gusts_10m, 0), isDay: c.is_day !== 0
      }
    };
  }

  /* The blended conditions right now: the two surrounding hours, weighted by the minute. */
  function nowFrom(weather, date, min) {
    var day = null;
    (weather.days || []).forEach(function (d) { if (d.date === date) day = d; });
    if (!day) return null;
    var h = Math.min(23, Math.floor(min / 60)), f = (min - h * 60) / 60, a = day.hours[h], b = day.hours[h + 1] || a;
    var temp = U.lerp(a.temp, b.temp, f), wind = U.lerp(a.wind, b.wind, f), rain = day.rain[h] || 0;
    var code = f < 0.5 ? a.code : b.code;
    if (rain < 0.1 && isWetCode(code) && !isWetCode(a.code)) code = a.code;
    return {
      temp: U.r1(temp), feels: U.r1(U.lerp(a.feels, b.feels, f)), wind: Math.round(wind), gust: Math.round(U.lerp(a.gust, b.gust, f)),
      dir: f < 0.5 ? a.dir : b.dir, code: code, rain: rain, hum: Math.round(U.lerp(a.hum, b.hum, f)),
      chill: windChill(temp, wind) == null ? null : U.r1(windChill(temp, wind)),
      isDay: min >= day.sunrise && min <= day.sunset
    };
  }

  /* ---------- Rain widget: is it raining, and when does it start or stop ----------
     Built from the hourly forecast (for the UK the source has no finer steps), so times are to the hour.
     obs is what the radar shows right now, when the app could read it: { here, nearKm, dir }. It can turn
     "dry" into "raining now", and it is quoted beside the forecast; it never changes the forecast times. */
  function isWetHour(mm, p) { return mm >= 0.2 && (p == null || p >= 30 || mm >= 0.5); }
  function rainNow(weather, date, nowMin, obs) {
    var days = weather.days || [], ti = -1, k, i;
    for (i = 0; i < days.length; i++) if (days[i].date === date) ti = i;
    if (ti < 0) return null;
    var cur = weather.current || {}, h0 = Math.min(23, Math.floor(nowMin / 60)), f = (nowMin - h0 * 60) / 60, H = [];
    for (k = 0; k < 49; k++) {
      var di = ti + Math.floor((h0 + k) / 24), h = (h0 + k) % 24, d = days[di];
      if (!d) break;
      var mm = d.rain[h] || 0, p = d.prob[h];
      H.push({ h: h, date: d.date, mm: mm, prob: p == null ? null : p, wet: isWetHour(mm, p), snow: isSnowCode((d.hours[h + 1] || d.hours[h]).code) });
    }
    if (!H.length) return null;
    /* mm between two moments, in hours from now; hour slot j runs from j - f to j + 1 - f */
    function sum(from, to) {
      var t = 0;
      for (var j = 0; j < H.length; j++) { var a = Math.max(from, j - f), b = Math.min(to, j + 1 - f); if (b > a) t += H[j].mm * (b - a); }
      return t;
    }
    var here = !!(obs && obs.here), near = !!obs && !here && obs.nearKm != null;
    var fcWet = H[0].wet || cur.rain >= 0.1, probMax = null;
    for (i = 0; i < 12 && i < H.length; i++) if (H[i].prob != null) probMax = probMax == null ? H[i].prob : Math.max(probMax, H[i].prob);
    var res = {
      bars: H.slice(0, 12), hours: H.slice(0, 24), state: 'dry', head: '', sub: '',
      stats: { next1: sum(0, 1), next3: sum(0, 3), next12: sum(0, 12), today: sum(0, 24 - h0 - f), tomorrow: days[ti + 1] ? days[ti + 1].rainSum : null, probMax: probMax },
      radar: !obs ? '' : (here ? 'Rain over you now' : (near ? 'Dry here. Nearest rain ' + obs.nearKm + ' km to the ' + obs.dir : 'Clear within 30 km'))
    };
    if (fcWet) {
      for (i = 1; i < H.length && H[i].wet; i++) { /* find the first dry hour */ }
      var kind = H[0].snow || (H[1] && H[1].wet && H[1].snow) ? 'Snow' : 'Rain';
      res.state = 'wet';
      res.head = i > 12 || i >= H.length ? kind + ' next 12 hours' : kind + ' until ' + U.pad2(H[i].h) + ':00';
      res.sub = obs && !here ? 'Radar: dry here right now' : sum(0, Math.min(i, 12) - f).toFixed(1) + ' mm still to come';
      return res;
    }
    var start = -1;
    for (i = 1; i < H.length; i++) if (H[i].wet) { start = i; break; }
    if (start > 0 && start <= 12) {
      var n = 0, tot = 0;
      for (i = start; i < H.length && H[i].wet; i++) { n++; tot += H[i].mm; }
      res.head = 'Dry until ' + U.pad2(H[start].h) + ':00';
      res.sub = 'then ' + (H[start].snow ? 'snow, ' : '') + tot.toFixed(1) + ' mm in ' + n + ' h';
      if (start <= 3) res.state = 'soon';
    } else {
      var bits = res.stats.next12 >= 0.3;          /* light or unlikely rain that no single hour counts as wet */
      res.head = H.length > 12 ? (bits ? 'Mostly dry next 12 h' : 'Dry next 12 hours') : 'Dry';
      res.sub = bits ? 'Up to ' + res.stats.next12.toFixed(1) + ' mm' + (probMax == null ? '' : ', ' + U.r0(probMax) + '% chance')
        : (start > 0 ? 'Next rain ' + U.dayShort(H[start].date) + ' ' + U.pad2(H[start].h) + ':00' : (H.length > 47 ? 'None for 2 days' : 'No rain in the forecast'));
    }
    if (here) { res.state = 'wet'; res.head = 'Raining now'; res.sub = 'On radar; forecast says dry'; }
    else if (near && obs.nearKm <= 15) res.state = 'soon';      // the distance itself is on the card's radar line
    return res;
  }

  /* ---------- The day in a few words: plain rules, no AI ---------- */
  var isThunder = function (c) { return c >= 95; }, isFog = function (c) { return c === 45 || c === 48; }, isShower = function (c) { return c >= 80 && c <= 82; };
  function skyWords(code) {
    if (code <= 1) return 'Clear and dry';
    if (code === 2) return 'Dry with sunny spells';
    if (code === 3) return 'Cloudy but dry';
    if (isFog(code)) return 'Foggy, otherwise dry';
    return 'Mostly dry';
  }
  function wetSpells(day, fromH) {
    var runs = [], cur = null;
    for (var h = fromH; h < 24; h++) {
      if (isWetHour(day.rain[h] || 0, day.prob[h])) {
        if (cur && h - cur.end <= 1) { cur.end = h + 1; cur.mm += day.rain[h]; }
        else { cur = { start: h, end: h + 1, mm: day.rain[h] }; runs.push(cur); }
      }
    }
    return runs;
  }
  function clockWord(h) { return h >= 24 ? 'midnight' : U.pad2(h) + ':00'; }
  /* opt = { isToday, nowMin }. Returns { headline, summary, watch, confidence }. */
  function brief(day, opt) {
    opt = opt || {};
    var isToday = !!opt.isToday, nowH = isToday ? Math.min(23, Math.floor((opt.nowMin || 0) / 60)) : 0;
    var ag = day.cmp ? day.cmp.agree : null;
    var i, h, maxI = nowH, minI = nowH, gustI = nowH, peakI = -1, thunder = false, snow = false, fog = false, shower = false, feelsMin = 99;
    for (i = nowH; i <= 24; i++) {
      h = day.hours[i];
      if (h.temp > day.hours[maxI].temp) maxI = i;
      if (h.temp < day.hours[minI].temp) minI = i;
      if (h.gust > day.hours[gustI].gust) gustI = i;
      feelsMin = Math.min(feelsMin, h.feels);
      if (isThunder(h.code)) thunder = true;
      if (isSnowCode(h.code)) snow = true;
      if (isFog(h.code)) fog = true;
      if (isShower(h.code)) shower = true;
    }
    var runs = wetSpells(day, nowH), mm = 0, wetH = 0, big = null;
    runs.forEach(function (r) { mm += r.mm; wetH += r.end - r.start; if (!big || r.mm > big.mm) big = r; });
    for (i = nowH; i < 24; i++) if (day.rain[i] >= 0.2 && (peakI < 0 || day.rain[i] > day.rain[peakI])) peakI = i;
    var kind = snow ? 'Snow' : (shower ? 'Showers' : 'Rain'), stray = -mm;
    for (i = nowH; i < 24; i++) stray += day.rain[i] || 0;           /* rain that falls outside the spells named in the headline */
    var gustMax = day.hours[gustI].gust, tHi = day.hours[maxI].temp, tLo = day.hours[minI].temp;
    var rest = isToday && nowH >= 6;

    var head;
    if (!runs.length) head = skyWords(day.code);
    else if (wetH >= Math.max(6, (24 - nowH) * 0.6)) head = snow ? 'Snow for most of the day' : (rest ? 'Wet for the rest of the day' : 'Wet for most of the day');
    else if (runs.length === 1 && isToday && big.start <= nowH) head = kind + ' until ' + U.pad2(big.end % 24) + ':00, then dry';
    else if (runs.length === 1 && big.end >= 24) head = 'Dry until ' + kind.toLowerCase() + ' from ' + U.pad2(big.start) + ':00';
    else if (runs.length === 1) head = kind + ' ' + U.pad2(big.start) + ':00\u2013' + U.pad2(big.end % 24) + ':00' + (stray < 0.3 ? ', dry either side' : '');
    else head = kind + ' at times, heaviest about ' + U.pad2(peakI) + ':00';
    if (gustMax >= 55) head += ', very windy';
    else if (gustMax >= 40) head += ', breezy';
    else if (tHi <= 3) head += ', cold';

    var s = [], feelsBit = tLo - feelsMin >= 2.5 ? ' (feels ' + U.r0(feelsMin) + '\u00b0)' : '';
    if (tHi - tLo < 1.5) s.push('Staying near ' + U.r0(tHi) + '\u00b0' + (rest ? ' into the night' : ' all day') + feelsBit + '.');
    else if (isToday && nowH >= maxI) s.push('Temperatures fall to ' + U.r0(tLo) + '\u00b0 by ' + clockWord(minI) + feelsBit + '.');
    else if (maxI <= 2) s.push('Mildest just after midnight at ' + U.r0(tHi) + '\u00b0, then falling to ' + U.r0(tLo) + '\u00b0' + feelsBit + '.');
    else if (rest) s.push('High of ' + U.r0(tHi) + '\u00b0 about ' + clockWord(maxI) + ', ' + U.r0(day.hours[24].temp) + '\u00b0 by midnight.');
    else s.push('High of ' + U.r0(tHi) + '\u00b0 about ' + clockWord(maxI) + ', low of ' + U.r0(tLo) + '\u00b0' + feelsBit + '.');
    if (!runs.length) s.push(day.probMax >= 40 && !rest ? 'No rain in the forecast, though there is a ' + U.r0(day.probMax) + '% chance of a shower.' : 'No rain expected' + (rest ? ' for the rest of the day.' : '.'));
    else s.push(mm.toFixed(1) + ' mm of ' + (snow ? 'snow (as water)' : 'rain') + (rest ? ' still to come' : '') + ', ' + (runs.length === 1 ? 'between ' + U.pad2(big.start) + ':00 and ' + U.pad2(big.end % 24) + ':00' : 'heaviest about ' + U.pad2(peakI) + ':00') + '.');
    if (gustMax < 25) s.push('Light winds.');
    else s.push(U.compass(day.hours[gustI].dir) + ' wind, gusts to ' + U.r0(gustMax) + ' km/h about ' + clockWord(gustI) + '.');
    if (ag && ag.sentence) s.push(ag.sentence);

    var watch = '';
    if (thunder) watch = 'Thunderstorms possible.';
    else if (gustMax >= 60) watch = 'Gusts near ' + U.r0(gustMax) + ' km/h about ' + clockWord(gustI) + '.';
    else if (peakI >= 0 && day.rain[peakI] >= 4) watch = 'Heavy rain about ' + U.pad2(peakI) + ':00, ' + day.rain[peakI].toFixed(1) + ' mm in the hour.';
    else if (tLo <= 0.5) watch = 'Frost or ice: ' + U.r0(tLo) + '\u00b0 about ' + clockWord(minI) + '.';
    else if (fog) watch = 'Fog patches, poor visibility at times.';
    else if (ag && ag.level === 'low') watch = 'The models disagree, so expect the forecast to change.';
    return { headline: head, summary: s.join(' '), watch: watch, confidence: ag ? ag.level : '' };
  }

  var CODES = {
    0: ['Clear', 'sun'], 1: ['Mostly clear', 'sun'], 2: ['Partly cloudy', 'cloud-sun'], 3: ['Overcast', 'cloud'],
    45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'],
    51: ['Light drizzle', 'drizzle'], 53: ['Drizzle', 'drizzle'], 55: ['Heavy drizzle', 'drizzle'],
    56: ['Freezing drizzle', 'drizzle'], 57: ['Freezing drizzle', 'drizzle'],
    61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
    71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
    80: ['Light showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy showers', 'rain'],
    85: ['Snow showers', 'snow'], 86: ['Heavy snow showers', 'snow'],
    95: ['Thunderstorm', 'storm'], 96: ['Thunder and hail', 'storm'], 99: ['Thunder and hail', 'storm']
  };
  function describe(code) { var c = CODES[code] || ['Cloudy', 'cloud']; return { label: c[0], icon: c[1] }; }

  return { agreement: agreement, compare: compare, rangeText: rangeText, rainNow: rainNow, brief: brief, WET_MM: WET_MM, CACHE_V: 3, url: url, geocodeUrl: geocodeUrl, postcodeUrl: postcodeUrl, looksLikePostcode: looksLikePostcode, normalise: normalise, describe: describe, nowFrom: nowFrom, windChill: windChill, modelName: modelName, MODELS: MODELS, PAST_DAYS: PAST_DAYS, FORECAST_DAYS: FORECAST_DAYS };
})();
if (typeof module !== 'undefined') module.exports = IC;
