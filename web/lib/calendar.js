/* Health Coach - calendar. Works out which events should exist (planned sessions for the next seven days, and
   workouts already recorded by Garmin), and what to add, change or remove so the calendar matches.
   Every event the app creates ends with a tag line; the app only ever touches events carrying that tag. */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
if (typeof require !== 'undefined' && !IC.engine) require('./engine.js');
IC.calendar = (function () {
  'use strict';
  var U = IC.util;
  var TAG = /\[Health Coach \| ([a-z]+:[A-Za-z0-9_.:-]+)(?: \| ([a-z0-9]+))?\]/;
  var PAST_DAYS = 30;

  function hash(str) { var h = 5381; for (var i = 0; i < str.length; i++) h = (((h << 5) + h) + str.charCodeAt(i)) >>> 0; return h.toString(36); }
  function stamp(date, min) { // local wall-clock time 'YYYY-MM-DDTHH:MM'; rolls over midnight
    min = Math.round(min);
    while (min >= 1440) { min -= 1440; date = U.dateAdd(date, 1); }
    return date + 'T' + U.hhmm(min);
  }
  function finish(key, title, start, end, body) {
    var h = hash([title, start, end, body].join('|'));
    return { key: key, title: title, start: start, end: end, hash: h, notes: body + '\n\n[Health Coach | ' + key + ' | ' + h + ']' };
  }
  function readTag(notes) { var m = TAG.exec(String(notes || '')); return m ? { key: m[1], hash: m[2] || '' } : null; }

  function planEvent(entry, p) {
    var o = entry.pick;
    if (!o || o.id === 'rest' || !o.window) return null;
    var s = o.session || { title: '', steps: [], target: '', effort: '' };
    var title = o.label + (o.id === 'weights' && s.title ? ': ' + s.title.replace(/^Upper body: /, '').toLowerCase() : '') + ' (planned)';
    var L = [];
    L.push([s.title, s.effort, U.durText(o.durationMin)].filter(Boolean).join(' \u00b7 '));
    if (o.cond) L.push(o.cond);
    if (s.steps.length) { L.push('', 'Session'); if (s.target) L.push('Target: ' + s.target); s.steps.forEach(function (x, i) { L.push((i + 1) + '. ' + x); }); }
    if (o.why && o.why.length) { L.push('', 'Why'); o.why.slice(0, 3).forEach(function (x) { L.push('- ' + x); }); }
    if (entry.first && o.wear && o.wear.items && o.wear.items.length) L.push('', 'Wear' + (o.wear.head ? ' (' + o.wear.head + ')' : ''), o.wear.items.join('; '));
    if (entry.first && o.eat) {
      L.push('', 'Food');
      o.eat.before.forEach(function (x) { L.push('Before: ' + x); });
      o.eat.during.slice(0, 2).forEach(function (x) { L.push('During: ' + x); });
      o.eat.after.slice(0, 2).forEach(function (x) { L.push('After: ' + x); });
    }
    L.push('', entry.first ? 'Planned by Health Coach.' : 'Planned by Health Coach. Provisional: it is re-planned as the forecast and your recovery change. Clothing and food appear in the app on the day.');
    void p;
    return finish('plan:' + entry.date, title, stamp(entry.date, o.window.start), stamp(entry.date, o.window.end), L.join('\n'));
  }

  function actEvent(a) {
    var S = IC.engine.SPORTS, label = S[a.sport] ? S[a.sport].label : (a.sport === 'walk' ? 'Walk' : (a.name || 'Activity'));
    var title = label + ' \u00b7 ' + U.durText(a.durationMin) + (U.isNum(a.distanceKm) && a.distanceKm >= 0.5 ? ' \u00b7 ' + a.distanceKm + ' km' : '');
    var bits = [];
    if (U.isNum(a.avgHR)) bits.push('average heart rate ' + a.avgHR + ' bpm');
    if (U.isNum(a.maxHR)) bits.push('max ' + a.maxHR + ' bpm');
    if (U.isNum(a.load) && a.load > 0) bits.push('training load ' + a.load);
    if (U.isNum(a.aerobicTE) && a.aerobicTE > 0) bits.push('aerobic effect ' + a.aerobicTE);
    if (U.isNum(a.calories)) bits.push(a.calories + ' kcal');
    var L = [(a.name ? a.name + '. ' : '') + 'Recorded by Garmin.'];
    if (bits.length) L.push(bits.join(' \u00b7 '));
    L.push('', 'Added by Health Coach.');
    return finish('act:' + a.id, title, stamp(a.date, a.startMin), stamp(a.date, a.startMin + Math.max(5, a.durationMin)), L.join('\n'));
  }

  /* Everything that should be in the calendar right now. cal = settings.calendar */
  function desired(p, cal) {
    var out = [], g = p.garmin;
    if (cal.past !== false && g) {
      (g.activities || []).forEach(function (a) {
        var ago = U.dayDiff(a.date, p.today);
        if (ago < 0 || ago > PAST_DAYS || /^plan-|^log-/.test(String(a.id))) return;
        var train = IC.engine.TRAIN.indexOf(a.sport) > -1 || a.sport === 'other';
        if ((train && a.durationMin >= 15) || (a.sport === 'walk' && cal.walks && a.durationMin >= 20)) out.push(actEvent(a));
      });
    }
    if (cal.plan !== false) (p.week7 || []).forEach(function (e) { var ev = planEvent(e, p); if (ev) out.push(ev); });
    return out;
  }
  function signature(list) { return hash(list.map(function (e) { return e.key + e.hash; }).sort().join(',')); }

  /* existing: the app's own events already in the calendar [{id, notes}]. Returns what to do. */
  function diff(existing, want) {
    var have = {}, ops = { create: [], update: [], remove: [] };
    (existing || []).forEach(function (e) {
      var t = readTag(e.notes);
      if (!t) return;
      if (have[t.key]) ops.remove.push(e.id); else have[t.key] = { id: e.id, hash: t.hash };
    });
    want.forEach(function (d) {
      var x = have[d.key];
      if (!x) ops.create.push({ title: d.title, start: d.start, end: d.end, notes: d.notes });
      else if (x.hash !== d.hash) ops.update.push({ id: x.id, title: d.title, start: d.start, end: d.end, notes: d.notes });
      delete have[d.key];
    });
    Object.keys(have).forEach(function (k) { if (k.indexOf('plan:') === 0) ops.remove.push(have[k].id); });   // recorded workouts are never removed
    return ops;
  }

  /* ---- A calendar file (.ics) for importing by hand ---- */
  function icsText(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function fold(line) { var out = []; while (line.length > 60) { out.push(line.slice(0, 60)); line = ' ' + line.slice(60); } out.push(line); return out.join('\r\n'); }
  function utc(local) {
    var d = new Date(Number(local.slice(0, 4)), Number(local.slice(5, 7)) - 1, Number(local.slice(8, 10)), Number(local.slice(11, 13)), Number(local.slice(14, 16)));
    return d.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  }
  function ics(list, nowIso) {
    var L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Health Coach//Workouts//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Health Coach workouts'];
    var stampNow = String(nowIso || new Date().toISOString()).replace(/[-:]/g, '').slice(0, 15) + 'Z';
    list.forEach(function (e) {
      L.push('BEGIN:VEVENT', 'UID:' + e.key.replace(/[^A-Za-z0-9]/g, '-') + '@health-coach', 'DTSTAMP:' + stampNow, 'DTSTART:' + utc(e.start), 'DTEND:' + utc(e.end),
        fold('SUMMARY:' + icsText(e.title)), fold('DESCRIPTION:' + icsText(e.notes)), 'END:VEVENT');
    });
    L.push('END:VCALENDAR');
    return L.join('\r\n') + '\r\n';
  }

  return { desired: desired, diff: diff, signature: signature, ics: ics, readTag: readTag, planEvent: planEvent, actEvent: actEvent, stamp: stamp, PAST_DAYS: PAST_DAYS };
})();
if (typeof module !== 'undefined') module.exports = IC;
