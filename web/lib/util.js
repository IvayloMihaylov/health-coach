/* Health Coach - small shared helpers. Plain functions, no DOM, so the same file runs in the app and in tests. */
var IC = (typeof IC !== 'undefined') ? IC : {};
IC.util = (function () {
  'use strict';

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  /* piecewise-linear lookup: pts = [[x,y],...] sorted by x */
  function curve(pts, x) {
    if (x <= pts[0][0]) return pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      if (x <= pts[i][0]) {
        var t = (x - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]);
        return lerp(pts[i - 1][1], pts[i][1], t);
      }
    }
    return pts[pts.length - 1][1];
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(min) {
    var m = Math.round(min);
    while (m < 0) m += 1440;
    m = m % 1440;
    return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
  }
  function parseHHMM(s, fallback) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) return fallback;
    var v = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    return v >= 0 && v <= 1440 ? v : fallback;
  }
  function r0(v) { var n = Math.round(v); return n === 0 ? 0 : n; }
  function r1(v) { return Math.round(v * 10) / 10; }
  function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  /* ---- Calendar dates as 'YYYY-MM-DD' strings (local calendar, no time zones involved) ---- */
  function isoOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function dateAdd(iso, n) {
    var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dayDiff(a, b) { // b - a in days
    return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
  }
  var DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function dow(iso) { return new Date(iso + 'T12:00:00Z').getUTCDay(); }
  function dayShort(iso) { return DAY_SHORT[dow(iso)]; }
  function dayLong(iso) { return DAY_LONG[dow(iso)]; }
  function prettyDate(iso) {
    var d = new Date(iso + 'T12:00:00Z');
    return DAY_LONG[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()];
  }
  function listNames(names) {
    if (!names.length) return '';
    return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
  }
  function durText(min) {
    min = Math.round(min);
    if (min < 60) return min + ' min';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? h + ' h ' + pad2(m) : h + ' h';
  }
  function compass(deg) {
    var names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return names[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  }
  function median(arr) {
    var a = arr.filter(isNum).slice().sort(function (x, y) { return x - y; });
    if (!a.length) return null;
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function mean(arr) {
    var a = arr.filter(isNum);
    if (!a.length) return null;
    return a.reduce(function (s, v) { return s + v; }, 0) / a.length;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* First non-null value stored under `name` anywhere in a nested structure (tolerates Garmin moving fields about). */
  function findKey(obj, name, depth) {
    depth = depth || 0;
    if (depth > 6 || obj == null || typeof obj !== 'object') return null;
    if (Array.isArray(obj)) {
      for (var i = 0; i < Math.min(obj.length, 60); i++) {
        var hit = findKey(obj[i], name, depth + 1);
        if (hit != null) return hit;
      }
      return null;
    }
    if (Object.prototype.hasOwnProperty.call(obj, name) && obj[name] != null) return obj[name];
    for (var k in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
      var h2 = findKey(obj[k], name, depth + 1);
      if (h2 != null) return h2;
    }
    return null;
  }

  return {
    clamp: clamp, lerp: lerp, curve: curve, pad2: pad2, hhmm: hhmm, parseHHMM: parseHHMM, r0: r0, r1: r1, num: num, isNum: isNum,
    isoOf: isoOf, dateAdd: dateAdd, dayDiff: dayDiff, dow: dow, dayShort: dayShort, dayLong: dayLong, prettyDate: prettyDate,
    listNames: listNames, durText: durText, compass: compass, median: median, mean: mean, esc: esc, findKey: findKey
  };
})();
if (typeof module !== 'undefined') module.exports = IC;
