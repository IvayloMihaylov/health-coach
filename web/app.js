/* Health Coach - the conductor: loads settings, fetches weather and Garmin (through the Mac app or the NAS, which holds the keys),
   asks the engine for a plan, draws it, and repeats every hour (Mac app) or only when asked (the NAS copy). */
(function () {
  'use strict';
  var U = IC.util, V = IC.view, P = IC.panels;
  var HOUR = 3600 * 1000, MIN = 60 * 1000;
  var REFRESH_EVERY = 60 * MIN;

  var S = {
    info: { version: '' }, keys: {}, settings: {}, log: {}, plan: null,
    cache: { weather: null, garmin: {} },
    ai: { status: 'nokey', note: null },
    aiStore: {},
    garminState: { status: 'no_key' }, weatherStale: 0,
    cal: { status: 'notDetermined', calendars: [], sync: {}, syncing: false }, busyMap: {}, busyAt: 0, busyKey: '',
    sent: {}, send: {},
    ask: { text: '', status: 'idle', result: null, asked: '', error: '', auto: true, recent: [] },
    open: {}, busy: false, queued: false, lastRefresh: 0, lastPlan: 0, lastDate: '', nextTry: 0, failed: false,
    nas: false, revs: {}        // in a browser, served by the NAS: what each saved file looked like when this page last read or wrote it
  };
  var X = { tab: 'keys', draft: null, msg: {}, models: {}, placeHtml: '', loginMsg: '', backupMsg: '', pendingPlace: null, calMsg: '', calMsgKind: '', calConfirm: false };

  /* ---------- Talking to the helper: the Mac app, or api.php on the NAS when this runs in a browser ---------- */
  function native(op, args) {
    var h = window.CoachBridge || (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native);
    if (!h) return Promise.reject(new Error('This screen only works inside the Health Coach app.'));
    var m = { op: op };
    for (var k in (args || {})) m[k] = args[k];
    return h.postMessage(m);
  }
  function note(text) { try { native('log', { text: String(text) }).catch(function () {}); } catch (e) { /* ignore */ } }
  async function loadStore(name, fallback) {
    try { var r = await native('store.get', { name: name }); if (r && r.rev !== undefined) S.revs[name] = r.rev; if (r && typeof r.value === 'string') { var j = JSON.parse(r.value); if (j && typeof j === 'object') return j; } } catch (e) { note('could not read ' + name + ': ' + e.message); }
    return fallback;
  }
  function saveStore(name, obj) {
    return native('store.set', { name: name, value: JSON.stringify(obj) }).then(function (r) { if (r && r.rev !== undefined) S.revs[name] = r.rev; return r; }).catch(function (e) { note('could not save ' + name + ': ' + e.message); });
  }

  /* ---------- Several devices, one set of files (NAS only) ----------
     Settings, readings and history live on the NAS. Before each check this page asks whether another device has
     saved anything since it last looked, and takes over whatever changed, so every screen shows the same thing. */
  function fitCalendar(st) {      // calendar choices made on the Mac mean nothing on the NAS: keep the wish, point it at the feed
    var c = st && st.calendar;
    if (!S.nas || !c) return st;
    if (c.id && c.id !== 'nas-feed') { c.id = 'nas-feed'; c.name = 'Health Coach feed'; }
    c.avoid = (c.avoid || []).filter(function (id) { return /^ics-/.test(id); });
    return st;
  }
  function rawFromCache(today) {  // the saved Garmin answers, as far as they are still about today
    var raw = {}, any = false;
    IC.garmin.requests(today).forEach(function (r) { var c = S.cache.garmin[r.id]; var ok = c && (c.day === today || HISTORY_IDS[r.id]); raw[r.id] = ok ? c.json : null; if (ok && c.json != null) any = true; });
    return any ? raw : null;
  }
  function takeAsk(ak) {
    ak = ak || {};
    if (ak.result && ak.result.ok && typeof ak.result.text === 'string' && IC.custom.LABEL[ak.result.sport]) { S.ask.result = ak.result; S.ask.asked = String(ak.asked || ''); S.ask.status = 'done'; }
    else if (S.ask.status === 'done') { S.ask.result = null; S.ask.asked = ''; S.ask.status = 'idle'; }
    S.ask.auto = ak.auto !== false;
    S.ask.recent = Array.isArray(ak.recent) ? ak.recent.filter(function (x) { return typeof x === 'string'; }).slice(0, 4) : [];
  }
  async function syncShared() {
    if (!S.nas || S.sharing) return false;
    S.sharing = true;
    var changed = false;
    try {
      var revs = await native('store.revs'), name;
      var differs = function (n) { return revs && revs[n] !== undefined && revs[n] !== S.revs[n]; };
      if (differs('keys')) { S.keys = await native('keys.status'); S.revs.keys = revs.keys; X.models = {}; changed = true; }
      if (differs('settings')) { S.settings = fitCalendar(IC.engine.settings(await loadStore('settings', {}))); if ($('settings').hidden) X.draft = null; applyMode(); changed = true; }
      if (differs('log')) { S.log = await loadStore('log', {}); changed = true; }
      if (differs('ai')) { S.aiStore = await loadStore('ai', {}); changed = true; }
      if (differs('sent')) { var st = await loadStore('sent', {}); S.sent = (st && typeof st === 'object') ? st : {}; S.send = {}; changed = true; }
      if (differs('ask') && S.ask.status !== 'working') { takeAsk(await loadStore('ask', {})); changed = true; }
      if (differs('cache') && !S.busy) {
        var c = await loadStore('cache', {}), mine = S.cache.weather ? S.cache.weather.at : 0, theirs = c.weather ? c.weather.at : 0;
        var newer = theirs > mine || (c.updatedAt || 0) > (S.cache.updatedAt || 0) || Object.keys(c.garmin || {}).some(function (k) { var a = (S.cache.garmin || {})[k]; return !a || (c.garmin[k].at || 0) > (a.at || 0); });
        if (newer) {
          S.cache = { weather: c.weather || S.cache.weather, garmin: (c.garmin && typeof c.garmin === 'object') ? c.garmin : S.cache.garmin, calSync: c.calSync || S.cache.calSync || {},
            updatedAt: Math.max(c.updatedAt || 0, S.cache.updatedAt || 0), busy: c.busy || S.cache.busy || null };
          S.cal.sync = S.cache.calSync;
          if (S.keys.garmin && S.keys.garmin.set) { var raw = rawFromCache(nowParts().date); if (raw) { S.raw = raw; if (S.garminState.status !== 'ok') S.garminState = { status: 'ok' }; } }
          changed = true;
        }
      }
      void name;
    } catch (e) { /* the NAS did not answer: carry on with what this page has */ }
    S.sharing = false;
    return changed;
  }

  function clock() {
    if (S.info && S.info.now) { var d = new Date(S.info.now); if (!isNaN(d.getTime())) return d; }
    return new Date();
  }
  function nowParts() { var d = clock(); return { date: U.isoOf(d), min: d.getHours() * 60 + d.getMinutes() }; }
  function cfg() { return IC.engine.settings(S.settings); }
  function $(id) { return document.getElementById(id); }

  /* ---------- Weather ---------- */
  async function getWeather(force) {
    var pl = cfg().place, c = S.cache.weather, today = nowParts().date;
    var same = !!(c && c.v === IC.forecast.CACHE_V && c.lat === pl.lat && c.lon === pl.lon && c.data && Array.isArray(c.data.days));
    var covers = same && c.data.days.some(function (d) { return d.date === today; });
    var age = c ? Date.now() - c.at : Infinity;
    if (covers && age >= 0 && age < (force ? 4 * MIN : 50 * MIN)) return { data: c.data, stale: 0 };
    /* first the blend of several models; if that request is ever refused (say a model is withdrawn), the plain forecast */
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var r = await native('net.get', { url: IC.forecast.url(pl.lat, pl.lon, attempt === 1) });
        if (r && r.ok) {
          var data = IC.forecast.normalise(JSON.parse(r.body));
          if (data.days.some(function (d) { return d.date === today; })) {
            S.cache.weather = { v: IC.forecast.CACHE_V, at: Date.now(), lat: pl.lat, lon: pl.lon, data: data };
            return { data: data, stale: 0 };
          }
        } else if (r && r.status === 0) break;   // offline: a second request will not help
        note('forecast ' + (attempt ? 'single' : 'blend') + ' not usable' + (r && r.status ? ' (status ' + r.status + ')' : ''));
      } catch (e) { note('forecast: ' + e.message); }
    }
    return covers ? { data: c.data, stale: c.at } : { data: null, stale: 0 };
  }

  /* ---------- Calendar ---------- */
  var CAL_ERRORS = { no_access: 'Calendar access is not allowed.', calendar_missing: 'The chosen calendar is no longer there. Pick another in Settings, Calendar.', bad_dates: 'The calendar request was not understood.' };
  async function calStatus() {
    try { var r = await native('cal.status'); S.cal.status = r.status; S.cal.calendars = r.calendars || []; S.cal.dashboard = !!r.dashboard; } catch (e) { /* older app shell: no calendar */ }
  }
  /* Appointments in the calendars ticked under "plan around": { 'YYYY-MM-DD': [{start, end, title}] } in minutes of the day */
  async function getBusy(force) {
    var c = cfg().calendar, today = nowParts().date, key = (c.avoid || []).join(',') + '|' + today;
    if (S.cal.status !== 'granted' || !(c.avoid || []).length) { S.busyMap = {}; S.busyKey = key; S.cache.busy = { key: key, map: {} }; return; }
    if (!force && key === S.busyKey && Date.now() - S.busyAt < 15 * MIN) return;
    try {
      var r = await native('cal.busy', { ids: c.avoid, from: today + 'T00:00', to: U.dateAdd(today, 9) + 'T00:00' });
      if (!r || !r.ok) return;
      S.cal.problems = r.problems || [];
      var map = {};
      (r.events || []).forEach(function (e) {
        var sd = String(e.start).slice(0, 10), ed = String(e.end).slice(0, 10);
        var sm = U.parseHHMM(String(e.start).slice(11, 16), 0), em = U.parseHHMM(String(e.end).slice(11, 16), 0);
        for (var d = sd, n = 0; d <= ed && n < 10; d = U.dateAdd(d, 1), n++) {
          var a = d === sd ? sm : 0, b = d === ed ? em : 1440;
          if (b > a) (map[d] = map[d] || []).push({ start: a, end: b, title: String(e.title || '').slice(0, 80) });
        }
      });
      S.busyMap = map; S.busyAt = Date.now(); S.busyKey = key;
      S.cache.busy = { key: key, map: map };
    } catch (e2) { note('calendar read: ' + e2.message); }
  }
  /* Make the calendar match the plan: add what is missing, move what changed, remove planned sessions that no longer stand. */
  async function syncCalendar(force) {
    var c = cfg().calendar, p = S.plan;
    if (!p || !c.enabled || !c.id || S.cal.status !== 'granted' || S.cal.syncing) return null;
    var want = IC.calendar.desired(p, c), sig = c.id + ':' + IC.calendar.signature(want), last = S.cache.calSync || {};
    var plans = want.filter(function (e) { return e.key.indexOf('plan:') === 0; }).length;
    if (!force && last.sig === sig && !last.error && Date.now() - (last.at || 0) < 6 * HOUR) { S.cal.sync = last; return last; }
    if (!force && !last.error && last.at && Date.now() - last.at < 20 * MIN) return last;   // small shifts during the day: do not rewrite the calendar every few minutes
    S.cal.syncing = true;
    var out = { sig: sig, at: Date.now(), count: want.length, plans: plans, acts: want.length - plans, created: 0, updated: 0, removed: 0 };
    try {
      var today = nowParts().date;
      var have = await native('cal.events', { id: c.id, from: U.dateAdd(today, -(IC.calendar.PAST_DAYS + 10)) + 'T00:00', to: U.dateAdd(today, 12) + 'T00:00' });
      if (!have || !have.ok) throw new Error(CAL_ERRORS[have && have.error] || (have && have.error) || 'The calendar could not be read.');
      var ops = IC.calendar.diff(have.events || [], want);
      if (ops.create.length || ops.update.length || ops.remove.length) {
        var res = await native('cal.apply', { id: c.id, create: ops.create, update: ops.update, remove: ops.remove });
        if (!res || !res.ok) throw new Error(CAL_ERRORS[res && res.error] || (res && res.error) || 'The calendar could not be changed.');
        out.created = res.created || 0; out.updated = res.updated || 0; out.removed = res.removed || 0;
        if (res.failed) { out.sig = ''; note('calendar: ' + res.failed + ' change(s) failed'); }
        note('calendar: +' + out.created + ' ~' + out.updated + ' -' + out.removed);
      }
    } catch (e) { out.error = String(e.message || e); out.sig = ''; note('calendar sync: ' + out.error); }
    S.cal.syncing = false; S.cal.sync = out; S.cache.calSync = out;
    saveStore('cache', S.cache);
    draw();
    return out;
  }
  async function clearCalendar() {
    var c = cfg().calendar, today = nowParts().date;
    var have = await native('cal.events', { id: c.id, from: U.dateAdd(today, -400) + 'T00:00', to: U.dateAdd(today, 40) + 'T00:00' });
    if (!have || !have.ok) throw new Error(CAL_ERRORS[have && have.error] || 'The calendar could not be read.');
    var ids = (have.events || []).map(function (e) { return e.id; });
    if (ids.length) { var res = await native('cal.apply', { id: c.id, create: [], update: [], remove: ids }); if (!res || !res.ok) throw new Error((res && res.error) || 'The events could not be removed.'); }
    return ids.length;
  }

  /* ---------- Garmin: ask only for what has gone stale, keep the last good answer for everything ---------- */
  var HISTORY_IDS = { activities: 1, summaries: 1, sleepRange: 1, hrv: 1, battery: 1, vo2: 1, zones: 1, weight: 1 };
  var NAMES = { activities: 'activities', today: 'today\u2019s summary', sleep: 'sleep', sleepRange: 'sleep history', hrv: 'HRV', battery: 'Body Battery', summaries: 'daily summaries', nutrition: 'food log', vo2: 'VO2 max', zones: 'heart-rate zones', weight: 'weight' };

  async function getGarmin(force) {
    var today = nowParts().date, G = S.cache.garmin || (S.cache.garmin = {});
    var reqs = IC.garmin.requests(today), state = { status: 'ok', failed: [], haveOld: false, oldAt: 0 };
    function keyOf(r) { return r.path + '?' + JSON.stringify(r.query || {}); }
    function usable(r) { // a saved answer that may stand in when a fetch fails
      var c = G[r.id];
      if (!c || c.json === undefined) return null;
      if (c.key === keyOf(r)) return c;
      return (HISTORY_IDS[r.id] && c.day && Math.abs(U.dayDiff(c.day, today)) <= 2) ? c : null;
    }
    if (!(S.keys.garmin && S.keys.garmin.set)) { return { raw: null, state: { status: 'no_key' } }; }

    var stop = null, todo = [];
    reqs.forEach(function (r) {
      var c = G[r.id], ttl = (c && c.settled && r.settledTtl ? r.settledTtl : r.ttl) * 1000;
      if (force) ttl = Math.min(ttl, 3 * MIN);
      var age = c ? Date.now() - c.at : Infinity;
      var fresh = c && c.key === keyOf(r) && age >= 0 && age < ttl;
      if (c && c.key === keyOf(r) && c.missing && age < 6 * HOUR && !force) fresh = true; // this account has no such data: do not keep asking
      if (!fresh) todo.push(r);
    });
    if (S.nextTry && Date.now() < S.nextTry && !force) { todo = []; stop = { error: 'rate_limited', retryAfter: Math.round((S.nextTry - Date.now()) / 1000) }; }

    async function one(r) {
      if (stop) return;
      var res;
      try { res = await native('garmin.get', { path: r.path, query: r.query || {} }); } catch (e) { res = { ok: false, error: 'network' }; }
      if (res && res.ok) {
        var json = null;
        try { json = JSON.parse(res.json); } catch (e2) { json = null; }
        G[r.id] = { at: Date.now(), key: keyOf(r), day: today, json: json, settled: IC.garmin.settled(r.id, json, today) };
        return;
      }
      var err = (res && res.error) || 'network';
      if (err === 'no_key' || err === 'rejected' || err === 'rate_limited' || err === 'network') { stop = { error: err, retryAfter: res && res.retryAfter }; return; }
      if (err === 'http_404' || err === 'http_400' || err === 'http_403' || err === 'http_204') {
        if (r.optional) { G[r.id] = { at: Date.now(), key: keyOf(r), day: today, json: null, missing: true }; return; }
      }
      if (!r.optional) state.failed.push(NAMES[r.id] || r.id);
      state.detail = err.replace('http_', 'code ');
      note('garmin ' + r.id + ': ' + err);
    }
    if (todo.length) {
      await one(todo[0]);                       // first one alone: it also signs in
      for (var i = 1; i < todo.length && !stop; i += 3) await Promise.all(todo.slice(i, i + 3).map(one));
    }

    var raw = {}, any = false, oldest = Infinity;
    reqs.forEach(function (r) {
      var c = usable(r);
      raw[r.id] = c ? c.json : null;
      if (c && c.json != null) { any = true; oldest = Math.min(oldest, c.at); }
    });
    if (stop) {
      state.status = stop.error === 'network' ? 'offline' : stop.error;
      state.haveOld = any; state.oldAt = any ? oldest : 0;
      if (stop.error === 'rate_limited') { S.nextTry = Date.now() + Math.max(120, Math.min(Number(stop.retryAfter) || 900, 6 * 3600)) * 1000; state.retryAt = S.nextTry; }
      if (stop.error === 'no_key') return { raw: null, state: { status: 'no_key' } };
    } else {
      S.nextTry = 0;
      if (state.failed.length) { state.status = (raw.activities == null && raw.today == null && raw.sleep == null) ? 'error' : 'partial'; state.haveOld = any; }
    }
    return { raw: any ? raw : null, state: state };
  }

  /* ---------- Plan and draw ---------- */
  function setRain(p, w, now) { // the rain card: the hourly forecast, plus what the radar shows over the place right now
    var o = IC.radar.obs();
    p.rainNow = IC.forecast.rainNow(w, now.date, now.min, o);
    p.rainObsAt = o ? o.time : 0;
  }
  function extras(p, w, now) { // weather details the screen and the AI brief use
    p.nowWx = IC.forecast.nowFrom(w, now.date, now.min);
    setRain(p, w, now);
    p.wxDays = w.days; p.wxModels = w.models || [];
    p.weatherModels = p.wxModels.length > 1 ? 'blend of ' + p.wxModels.length + ' models (' + p.wxModels.map(function (m) { return m.name; }).join(', ') + ')' : 'single forecast';
  }
  function makePlan() {
    var w = S.cache.weather && S.cache.weather.data;
    if (!w) return false;
    var now = nowParts(), garmin = null;
    try { if (S.raw) garmin = IC.garmin.normalise(S.raw, now.date); } catch (e) { note('garmin data not understood: ' + e.message); garmin = null; }
    try {
      var p = IC.engine.plan({ now: now, weather: w, garmin: garmin, settings: S.settings, log: S.log, busy: S.busyMap });
      extras(p, w, now);
      S.plan = IC.advice.decorate(p);
    } catch (e2) {
      note('plan failed: ' + (e2 && e2.stack || e2));
      if (garmin) { // never let odd Garmin data take the whole screen down
        try { var p0 = IC.engine.plan({ now: now, weather: w, garmin: null, settings: S.settings, log: S.log, busy: S.busyMap }); extras(p0, w, now); S.plan = IC.advice.decorate(p0); S.garminState = { status: 'error', detail: 'data not understood' }; } catch (e3) { S.plan = null; S.fatal = String(e3.message || e3); return false; }
      } else { S.plan = null; S.fatal = String(e2.message || e2); return false; }
    }
    S.lastPlan = Date.now(); S.lastDate = now.date;
    var top = S.plan.top[0];
    if (top && S.plan.target.date >= now.date) {
      var entry = { pick: top.id, focus: top.focus ? top.focus.id : null, minutes: top.durationMin || 0, at: Date.now() };
      var old = S.log[S.plan.target.date];
      if (!old || old.pick !== entry.pick || old.focus !== entry.focus) {
        S.log[S.plan.target.date] = entry;
        Object.keys(S.log).forEach(function (d) { if (U.dayDiff(d, now.date) > 60) delete S.log[d]; });
        saveStore('log', S.log);
      }
    }
    return true;
  }

  function aiStatus() {
    var c = cfg().ai, k = S.keys || {};
    if (c.provider === 'off') return 'off';
    var has = (c.provider === 'gemini') ? (k.gemini && k.gemini.set) : (c.provider === 'openai' ? (k.openai && k.openai.set) : ((k.gemini && k.gemini.set) || (k.openai && k.openai.set)));
    return has ? 'ready' : 'nokey';
  }

  /* "Updated 07:30 · 2 h 5 min ago". On the NAS nothing updates by itself, so the age is always shown. */
  function whenText(ms) {
    var today = nowParts().date, day = U.isoOf(new Date(ms)), gap = Math.abs(U.dayDiff(day, today));
    return (gap === 0 ? '' : gap === 1 ? 'yesterday ' : U.prettyDate(day) + ' ') + V.clockOf(ms);
  }
  function updatedLine() {
    if (S.busy) return 'Updating\u2026';
    if (!S.manual) return S.lastRefresh ? 'Updated ' + V.clockOf(S.lastRefresh) + ' \u00b7 checks every hour' : '';
    if (!S.lastRefresh) return 'Not updated yet';
    var mins = Math.floor((clock().getTime() - S.lastRefresh) / MIN), ago = '';
    if (U.isoOf(new Date(S.lastRefresh)) === nowParts().date) ago = mins < 1 ? ' \u00b7 just now' : mins < 60 ? ' \u00b7 ' + mins + ' min ago' : ' \u00b7 ' + Math.floor(mins / 60) + ' h ' + (mins % 60 ? (mins % 60) + ' min ' : '') + 'ago';
    return 'Updated ' + whenText(S.lastRefresh) + ago;
  }

  function drawHeader() {
    var now = nowParts(), w = S.cache.weather && S.cache.weather.data;
    $('date').textContent = U.prettyDate(now.date);
    var line = cfg().place.name;
    var n = w ? IC.forecast.nowFrom(w, now.date, now.min) : null;
    if (n) line += ' \u00b7 ' + U.r0(n.temp) + '\u00b0, feels ' + U.r0(n.feels) + '\u00b0 \u00b7 ' + IC.forecast.describe(n.code).label + ' \u00b7 wind ' + n.wind + ' km/h';
    $('nowline').textContent = line;
    $('updated').textContent = updatedLine();
    $('btn-refresh').disabled = S.busy;
    $('btn-refresh').classList.toggle('spin', S.busy);
  }

  function draw() {
    drawHeader();
    var app = $('app'), y = window.scrollY;
    if (!S.plan) {
      if (S.busy) app.innerHTML = V.waiting('Updating\u2026', 'Reading Garmin, the forecast and the radar, then writing the coach\u2019s review. This takes a few seconds.');
      else if (S.manual && S.stale && !S.failed) app.innerHTML = V.needUpdate(S.lastRefresh ? 'Not updated yet today' : 'Nothing loaded yet',
        (S.lastRefresh ? 'The last update was ' + whenText(S.lastRefresh) + '. ' : '') + 'Press the button to read Garmin and the forecast and to write today\u2019s plan and coach\u2019s review. Nothing is fetched, and no AI is used, until you do.');
      else if (S.failed) app.innerHTML = V.fatal(S.fatal ? 'Something went wrong' : 'Could not get the forecast', S.fatal || 'Check the internet connection. The coach needs the forecast to plan your day; ' + (S.manual ? 'press Update everything to try again.' : 'it will try again by itself.'));
      $('banners').innerHTML = S.failed ? V.banners(S) : '';
      return;
    }
    var a = aiStatus();
    if (a === 'off' || a === 'nokey') S.ai = { status: a, note: null };
    $('banners').innerHTML = V.banners(S);
    if (S.ask.result && S.ask.result.date < nowParts().date) { S.ask.result = null; S.ask.asked = ''; saveAsk(); }   // yesterday's request has had its day
    /* whatever is being typed in "Ask for a workout" survives the redraw, cursor and all */
    var box = document.activeElement && document.activeElement.id === 'ask-text' ? document.activeElement : null, caret = null;
    if (box) { S.ask.text = box.value; caret = [box.selectionStart, box.selectionEnd]; }
    app.innerHTML = V.render(S);
    IC.radar.mount($('radar-host'));
    window.scrollTo(0, y);
    if (caret) { var again = $('ask-text'); if (again && !again.disabled) { again.focus({ preventScroll: true }); try { again.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not fatal */ } } }
  }

  /* ---------- The AI review ---------- */
  async function askAI(force) {
    var p = S.plan, st = aiStatus();
    if (!p || st !== 'ready') return;
    var fp = IC.ai.fingerprint(p), saved = S.aiStore || {};
    if (saved.fp === fp && saved.note && !force) {
      S.ai = { status: 'ok', note: saved.note, provider: saved.provider, model: saved.model, at: saved.at };
      return draw();
    }
    if (S.aiBusy) return;
    if (!force && saved.triedFp === fp && saved.triedAt && Date.now() - saved.triedAt < 30 * MIN) { // failed for this exact plan a moment ago
      S.ai = { status: saved.note ? 'ok' : 'error', note: saved.note || null, error: saved.error, provider: saved.provider, model: saved.model, at: saved.at };
      return draw();
    }
    if (!force && saved.at && Date.now() - saved.at < 10 * MIN && saved.note && saved.day === p.target.date) { // small changes: do not re-ask every few minutes
      S.ai = { status: 'ok', note: saved.note, provider: saved.provider, model: saved.model, at: saved.at };
      return draw();
    }
    S.aiBusy = true;
    var keep = (saved.note && saved.day === p.target.date) ? saved.note : null;
    S.ai = { status: 'loading', note: keep, provider: saved.provider, model: saved.model, at: saved.at };
    draw();
    var c = cfg().ai, pr = IC.ai.prompt(p), res;
    try { res = await native('ai.ask', { provider: c.provider, geminiModel: c.geminiModel === 'auto' ? '' : c.geminiModel, openaiModel: c.openaiModel === 'auto' ? '' : c.openaiModel, system: pr.system, user: pr.user }); }
    catch (e) { res = { ok: false, error: 'The AI could not be reached.' }; }
    S.aiBusy = false;
    var parsed = res && res.ok ? IC.ai.parse(res.text, p.top.map(function (o) { return o.id; })) : null;
    if (parsed) {
      S.aiStore = { fp: fp, note: parsed, provider: res.provider, model: res.model, at: Date.now(), day: p.target.date };
      S.ai = { status: 'ok', note: parsed, provider: res.provider, model: res.model, at: S.aiStore.at };
    } else {
      var why = res && res.ok ? 'The AI answered, but not in a form the app could read. It will try again at the next refresh.' : ((res && res.error) || 'The AI review could not be written.');
      if (why === 'no_key') why = 'No AI key is saved for the AI you selected in Settings.';
      S.aiStore = { fp: keep ? saved.fp : null, note: keep, provider: saved.provider, model: saved.model, at: saved.at, day: saved.day, triedFp: fp, triedAt: Date.now(), error: why };
      S.ai = { status: 'error', note: keep, error: why, provider: saved.provider, model: saved.model, at: saved.at };
      note('ai: ' + why);
    }
    saveStore('ai', S.aiStore);
    if (IC.ai.fingerprint(S.plan) !== fp && parsed) { /* the plan moved on while waiting; the next refresh will catch up */ }
    draw();
  }

  /* Settings, App, "Update by itself every hour". Off (the default) is manual mode: nothing is fetched and no AI is used
     until Update everything is pressed. Returns true when the mode has just changed. */
  function applyMode() {
    var was = S.manual;
    S.manual = !cfg().autoUpdate;
    document.documentElement.classList.toggle('manual', S.manual);
    return was !== undefined && was !== S.manual;
  }

  /* Manual mode: show the review that is already saved, and never ask the AI for a new one. */
  function showSavedAI() {
    var p = S.plan, saved = S.aiStore || {};
    if (!p || aiStatus() !== 'ready' || S.aiBusy) return;
    var mine = saved.note && (saved.day === p.target.date || (saved.at && U.isoOf(new Date(saved.at)) === nowParts().date));
    S.ai = mine ? { status: 'ok', note: saved.note, provider: saved.provider, model: saved.model, at: saved.at } : { status: 'idle', note: null };
  }
  function aiAuto(force) { if (S.manual) { showSavedAI(); draw(); } else askAI(force); }

  /* Manual mode: put the last saved update on the screen. Asks Garmin, the forecast and the AI for nothing. */
  function openSaved() {
    var today = nowParts().date, w = S.cache.weather, pl = cfg().place, at = S.cache.updatedAt || 0, ok = false;
    S.lastRefresh = at; S.failed = false; S.fatal = '';
    try {
      ok = !!(at && U.isoOf(new Date(at)) === today && w && w.v === IC.forecast.CACHE_V && w.data && Array.isArray(w.data.days) &&
        w.data.days.some(function (d) { return d.date === today; }) && w.lat === pl.lat && w.lon === pl.lon);
      if (ok) {
        IC.radar.setPlace(pl.lat, pl.lon, pl.name);
        var has = !!(S.keys.garmin && S.keys.garmin.set);
        S.raw = has ? rawFromCache(today) : null;
        if (!has) S.garminState = { status: 'no_key' }; else if (S.garminState.status === 'no_key') S.garminState = { status: 'ok' };
        var c = cfg().calendar, key = (c.avoid || []).join(',') + '|' + today, b = S.cache.busy;
        if (b && b.key === key && b.map) { S.busyMap = b.map; S.busyKey = key; } else if (S.busyKey !== key) { S.busyMap = {}; }
        ok = makePlan();
      }
    } catch (e) { note('saved update not shown: ' + e.message); ok = false; }
    if (ok) { S.stale = false; showSavedAI(); } else { S.plan = null; S.stale = true; }
    draw();
  }

  /* ---------- Refresh ---------- */
  async function refresh(force, byHand) {
    if (S.busy) { S.queued = S.queued || !!force; S.queuedHand = S.queuedHand || !!byHand; return; }
    S.busy = true; if (!S.plan) draw(); else drawHeader();
    try {
      try { S.keys = await native('keys.status'); } catch (e) { /* keep the last known */ }
      await calStatus();
      var pl = cfg().place;
      IC.radar.setPlace(pl.lat, pl.lon, pl.name);
      IC.radar.refresh(!!force || !!S.info.test || !S.lastRefresh || S.manual);     // runs alongside; the rain card updates when it lands
      var both = await Promise.all([getWeather(force), getGarmin(force), getBusy(force)]);
      var w = both[0], g = both[1];
      S.weatherStale = w.stale || 0;
      S.raw = g.raw; S.garminState = g.state;
      S.failed = !w.data;
      S.fatal = '';
      if (w.data) { if (!makePlan()) S.failed = true; } else S.plan = null;
      S.lastRefresh = Date.now();
      if (w.data && !w.stale) S.cache.updatedAt = S.lastRefresh;
      else if (S.manual) S.lastRefresh = S.cache.updatedAt || 0;      // the forecast did not arrive: the old time stands
      S.stale = false;
      saveStore('cache', S.cache);
    } catch (e2) {
      note('refresh failed: ' + (e2 && e2.stack || e2));
      S.failed = !S.plan; S.fatal = S.plan ? '' : String(e2.message || e2);
    }
    S.busy = false;
    draw();
    if (S.plan) { if (!S.manual || byHand) askAI(false); else { showSavedAI(); draw(); } syncCalendar(false); }
    if (S.queued) { var hand = !!S.queuedHand; S.queued = false; S.queuedHand = false; setTimeout(function () { refresh(true, hand); }, 50); }
  }
  function replan(forceCal) {
    if (!makePlan()) return draw();
    if (S.manual) { showSavedAI(); draw(); } else { draw(); askAI(false); }
    syncCalendar(!!forceCal);
  }

  /* Manual mode (the NAS copy): the tick only keeps the screen honest. It picks up what another device saved, moves the
     clock and the "now" markers on, and when the day changes it asks for an update instead of making one. */
  function tickQuiet(changed) {
    var today = nowParts().date;
    if (changed || (S.plan && today !== S.lastDate) || (!S.plan && !S.failed && !S.stale)) return openSaved();
    if (S.plan && Date.now() - S.lastPlan >= 10 * MIN) return replan();
    drawHeader();
  }
  function tick(why) {
    if (S.busy) return;
    if (!S.nas) return S.manual ? tickQuiet(false) : tickNow(why, false);
    return syncShared().then(function (changed) { if (S.busy) return; if (S.manual) tickQuiet(changed); else tickNow(why, changed); });
  }
  function tickNow(why, changed) {
    var now = nowParts();
    var due = !S.lastRefresh || Date.now() - S.lastRefresh >= REFRESH_EVERY || now.date !== S.lastDate;
    if (S.failed && Date.now() - S.lastRefresh >= 5 * MIN) due = true;
    if (due) return refresh(false);
    IC.radar.refresh(false);                    // a new radar picture about every 10 minutes, while the window is showing
    if (changed || Date.now() - S.lastPlan >= 10 * MIN) replan(); else drawHeader();
    void why;
  }

  /* ---------- Send to Garmin (through Intervals.icu) ---------- */
  function workoutFor(o) {
    var picks = S.ai && S.ai.note && S.ai.note.picks;
    return IC.intervals.choose(o, picks && picks[o.id] ? picks[o.id].intervals : null);
  }
  function hasIntervalsKey() { return !!(S.keys && S.keys.intervals && S.keys.intervals.set); }
  function needKey() {                  // no key yet: take the user straight to the box
    openSettings('keys');
    keyMsg('intervals', 'warn', 'Add your Intervals.icu API key here, then press \u201cSend to Garmin\u201d again.');
    var box = $('key-intervals');
    if (box) { box.scrollIntoView({ block: 'center' }); box.focus(); }
  }
  /* Puts one workout on the Intervals.icu calendar (or updates the copy this app put there before). */
  async function pushEvent(key, payload, extra) {
    if (S.send[key] && S.send[key].status === 'sending') return false;
    S.send[key] = { status: 'sending' }; draw();
    var ok = false;
    try {
      var r = await native('intervals.push', { payload: JSON.stringify(payload), knownId: S.sent[key] ? S.sent[key].id : null });
      if (r && r.ok) {
        S.sent[key] = { id: r.id == null ? null : r.id, at: Date.now(), updated: !!r.updated, name: payload.name, pushErrors: r.pushErrors || null };
        for (var k in (extra || {})) S.sent[key][k] = extra[k];
        delete S.send[key];
        Object.keys(S.sent).forEach(function (k2) { if (U.dayDiff(k2.slice(0, 10), nowParts().date) > 14) delete S.sent[k2]; });
        saveStore('sent', S.sent);
        note('intervals: ' + (r.updated ? 'updated ' : 'sent ') + key);
        ok = true;
      } else {
        S.send[key] = { status: 'error', error: (r && r.error === 'no_key') ? 'No Intervals.icu API key is saved. Add it in Settings.' : ((r && r.error) || 'Intervals.icu gave no answer.') };
        note('intervals: failed ' + key + ': ' + S.send[key].error);
      }
    } catch (e) { S.send[key] = { status: 'error', error: 'The workout could not be sent: ' + e.message }; }
    draw();
    return ok;
  }
  async function sendWorkout(id) {
    var p = S.plan, o = p && p.top.filter(function (x) { return x.id === id; })[0];
    if (!o || !IC.intervals.TYPE[id]) return;
    if (!hasIntervalsKey()) return needKey();
    var w = workoutFor(o);
    if (!w) return;
    return pushEvent(p.target.date + '-' + id, IC.intervals.payload(o, p.target.date, w.text), { source: w.source });
  }

  /* ---------- Ask for a workout ---------- */
  function saveAsk() { var A = S.ask; return saveStore('ask', { result: A.result, asked: A.asked, auto: A.auto !== false, recent: A.recent || [] }); }
  async function sendCustom(quiet) {
    var r = S.ask.result;
    if (!r || !r.ok) return;
    if (!hasIntervalsKey()) { if (!quiet) needKey(); return; }
    return pushEvent(IC.custom.key(r), IC.custom.payload(r), { source: r.source, rid: r.id });
  }
  async function askWorkout() {
    var A = S.ask, p = S.plan, C = IC.custom, box = $('ask-text');
    if (box) A.text = box.value;
    var text = (A.text || '').replace(/\s+/g, ' ').trim();
    if (!p || A.status === 'working') return;
    if (text.length < 3) { A.status = 'error'; A.error = 'Type what you would like first, for example \u201c30 minute easy row\u201d.'; draw(); var b0 = $('ask-text'); if (b0) b0.focus(); return; }
    A.status = 'working'; A.error = ''; draw();
    var now = nowParts(), c = cfg().ai, res = null, spec = null, why = '', model = '', usedAI = aiStatus() === 'ready';
    async function ai(feedback) {
      var pr = C.prompt(p, text, now, feedback), r;
      try { r = await native('ai.ask', { provider: c.provider, geminiModel: c.geminiModel === 'auto' ? '' : c.geminiModel, openaiModel: c.openaiModel === 'auto' ? '' : c.openaiModel, system: pr.system, user: pr.user }); }
      catch (e) { r = { ok: false, error: 'The AI could not be reached.' }; }
      if (!r || !r.ok) { why = (r && r.error) || 'The AI gave no answer.'; return null; }
      model = (r.provider === 'openai' ? 'OpenAI' : 'Gemini') + (r.model ? ', ' + r.model : '');
      var sp = C.parse(r.text);
      if (!sp) why = 'it answered in a form the app could not read';
      return sp;
    }
    try {
      if (usedAI) {
        spec = await ai(null);
        if (spec && spec.sport === 'none') {
          A.status = 'error'; A.error = (spec.caution || 'That is not something the coach can put on the watch.') + ' It can write rides, treadmill runs, rows, weights and yoga.';
          return draw();
        }
        if (spec) {
          res = C.fromAI(spec, now);
          if (!res.ok) {       // one more go, telling the AI what was wrong
            note('ask: first answer failed the checks: ' + res.errors.join('; '));
            var spec2 = await ai({ errors: res.errors, text: res.text || spec.intervals });
            if (spec2 && spec2.sport !== 'none') { var res2 = C.fromAI(spec2, now); if (res2.ok) { res = res2; spec = spec2; } else note('ask: second answer failed the checks: ' + res2.errors.join('; ')); }
          }
        }
      }
      var g = C.guess(text, p, spec && spec.sport !== 'none' ? spec.sport : '');
      if (!res || !res.ok) {       // the app's own session for that sport, length and effort
        var fb;
        if (!spec && g.other) {
          A.status = 'error'; A.error = 'That reads as \u201c' + g.other + '\u201d, which is not in your kit list. The coach can write rides, treadmill runs, rows, weights and yoga.';
          return draw();
        }
        if (spec) { if (!g.saidMinutes) g.minutes = spec.minutes || g.minutes; if (!g.saidEffort) g.effort = spec.effort || g.effort; if (!g.saidDay) g.day = spec.day || g.day; fb = 'Built-in steps: the AI coach\u2019s version did not pass the Garmin checks, so the app\u2019s own session is used.'; }
        else if (usedAI) fb = 'Built-in steps: the AI coach could not write this one (' + why.replace(/\.$/, '') + '), so the app read your request itself.';
        else fb = 'Built-in steps: no AI is switched on, so the app read your request itself' + (g.named ? '.' : ' and, as no sport was named, went with the coach\u2019s top pick.');
        if (usedAI && !spec && !g.named) fb += ' No sport was named, so it went with the coach\u2019s top pick.';
        res = C.builtin(g, now, { fallback: fb });
        if (spec) { res.title = spec.title || res.title; res.summary = spec.summary || res.summary; res.why = spec.why; res.caution = spec.caution; }
        if (!res.ok) { A.status = 'error'; A.error = 'That workout could not be built. Try saying the sport and the length, for example \u201c30 minute easy row\u201d.'; return draw(); }
      }
      res.notes = C.notes(p, res, now, res.sport === 'weights' ? g.focus : '');
      res.model = res.source === 'ai' ? model.trim() : '';
      res.id = Date.now();
      A.result = res; A.asked = text; A.status = 'done'; A.text = '';
      A.recent = [text].concat((A.recent || []).filter(function (x) { return x !== text; })).slice(0, 4);
      saveAsk();
      note('ask: ' + res.source + ' ' + res.sport + ' ' + res.minutes + ' min for ' + res.date);
      draw();
      if (A.auto !== false) sendCustom(true);
    } catch (e2) {
      A.status = 'error'; A.error = 'Something went wrong while writing the workout: ' + (e2.message || e2);
      note('ask failed: ' + (e2 && e2.stack || e2));
      draw();
    }
  }
  function focusAsk() {
    closeSettings(); closeHelp();
    var b = $('ask-text');
    if (b) { b.scrollIntoView({ block: 'center' }); b.focus(); }
  }
  async function unsendWorkout(key) {
    var was = S.sent[key];
    if (!was) return;
    if (was.id == null) { delete S.sent[key]; saveStore('sent', S.sent); return draw(); }
    S.send[key] = { status: 'sending', removing: true }; draw();
    try {
      var r = await native('intervals.remove', { id: was.id });
      if (r && r.ok) { delete S.sent[key]; delete S.send[key]; saveStore('sent', S.sent); }
      else S.send[key] = { status: 'error', error: (r && r.error) || 'Intervals.icu gave no answer.' };
    } catch (e) { S.send[key] = { status: 'error', error: 'The workout could not be removed: ' + e.message }; }
    draw();
  }

  /* ---------- Settings panel ---------- */
  function setPath(obj, path, value) {
    var parts = path.split('.'), o = obj;
    for (var i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
    o[parts[parts.length - 1]] = value;
  }
  function feedUrl() { try { return new URL(S.info.feed || 'calendar.php', window.location.href).href; } catch (e) { return ''; } }
  function panelData() { return { nas: S.nas, feedUrl: S.nas ? feedUrl() : '', home: S.nas ? window.location.href.replace(/[?#].*$/, '') : '', cal: S.cal, calMsg: X.calMsg, calMsgKind: X.calMsgKind, calConfirm: X.calConfirm, keys: S.keys, msg: X.msg, models: X.models, placeHtml: X.placeHtml, login: S.info.login, loginMsg: X.loginMsg, backupMsg: X.backupMsg, version: S.info.version }; }
  function drawSettings() {
    var tabs = document.querySelectorAll('#settings-tabs .tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].setAttribute('aria-selected', String(tabs[i].getAttribute('data-tab') === X.tab));
    $('settings-body').innerHTML = P.settings(X.tab, X.draft, panelData());
  }
  function openSettings(tab) {
    X.draft = JSON.parse(JSON.stringify(cfg()));
    X.tab = tab || X.tab || 'keys'; X.msg = {}; X.placeHtml = ''; X.loginMsg = ''; X.backupMsg = ''; X.calMsg = ''; X.calMsgKind = ''; X.calConfirm = false;
    calStatus().then(function () { if (!$('settings').hidden && X.tab === 'cal') drawSettings(); });
    $('settings-msg').textContent = '';
    $('help').hidden = true;
    $('settings').hidden = false;
    document.body.classList.add('modal');
    drawSettings();
    loadModels();
    var first = $('settings').querySelector('.sheet-body input, .sheet-body select');
    if (first && !S.info.test) first.focus();
  }
  function closeSettings() { $('settings').hidden = true; document.body.classList.remove('modal'); }
  function openHelp() { $('help-body').innerHTML = P.help(S.nas, S.manual); $('settings').hidden = true; $('help').hidden = false; document.body.classList.add('modal'); }
  function closeHelp() { $('help').hidden = true; document.body.classList.remove('modal'); }

  async function loadModels() {
    var changed = false;
    for (var n of ['gemini', 'openai']) {
      if (S.keys[n] && S.keys[n].set && !X.models[n]) {
        try { var r = await native('ai.models', { provider: n }); if (r && r.ok && Array.isArray(r.models)) { X.models[n] = r.models.slice(0, 40); changed = true; } } catch (e) { /* the list is optional */ }
      }
    }
    if (changed) fillModels();
  }
  function fillModels() { // refill the two model lists without disturbing anything being typed
    if ($('settings').hidden || X.tab !== 'keys') return;
    ['gemini', 'openai'].forEach(function (n) {
      var sel = $('f-ai-' + n + 'Model'); if (!sel || !X.models[n]) return;
      var cur = X.draft.ai[n + 'Model'];
      var opts = [['auto', 'Automatic (recommended)']].concat(X.models[n].map(function (m) { return [m, m]; }));
      if (cur !== 'auto' && X.models[n].indexOf(cur) < 0) opts.push([cur, cur]);
      sel.innerHTML = opts.map(function (o) { return '<option value="' + U.esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + U.esc(o[1]) + '</option>'; }).join('');
    });
  }

  function saveSettings() {
    var d = X.draft;
    if (U.parseHHMM(d.walk.end, 0) <= U.parseHHMM(d.walk.start, 0)) { $('settings-msg').textContent = 'The dog walk must end after it starts.'; X.tab = 'rules'; return drawSettings(); }
    if (Number(d.protein.high) < Number(d.protein.low)) d.protein.high = d.protein.low;
    var placeChanged = d.place.lat !== cfg().place.lat || d.place.lon !== cfg().place.lon;
    var before = cfg().calendar, cl = d.calendar || (d.calendar = {});
    var chosen = (S.cal.calendars || []).filter(function (x) { return x.id === cl.id; })[0];
    if (chosen) cl.name = chosen.title;
    cl.enabled = !!cl.id && S.cal.status === 'granted';
    cl.avoid = (cl.avoid || []).filter(function (id) { return (S.cal.calendars || []).some(function (x) { return x.id === id; }); });
    var calChanged = JSON.stringify(before) !== JSON.stringify(cl);
    d.feel = S.settings.feel || d.feel;
    S.settings = IC.engine.settings(d);
    var modeChanged = applyMode();
    X.draft = JSON.parse(JSON.stringify(S.settings));
    saveStore('settings', S.settings);
    $('settings-msg').textContent = 'Saved.';
    setTimeout(function () { if ($('settings-msg').textContent === 'Saved.') $('settings-msg').textContent = ''; }, 2500);
    if (X.tab === 'cal') drawSettings();
    if (placeChanged) refresh(true);
    else if (calChanged) getBusy(true).then(function () { saveStore('cache', S.cache); if (makePlan()) { draw(); aiAuto(false); } return syncCalendar(true); }).then(function (r) {
      if (!r) return;
      setCalMsg(r.error ? 'bad' : 'good', r.error || ('Calendar updated: ' + r.plans + ' planned and ' + r.acts + ' completed workouts in \u201c' + (cfg().calendar.name || 'your calendar') + '\u201d.'));
    });
    else replan();
    if (modeChanged && !S.manual && !placeChanged) setTimeout(function () { tick('mode'); }, 300);   // switched on: catch up now if an update is due
  }
  function setCalMsg(kind, text) { X.calMsg = text; X.calMsgKind = kind; var el = $('cal-msg'); if (el) { el.className = 'keymsg ' + kind; el.textContent = text; } }

  var GARMIN_ERRORS = {
    rejected: 'Garmin did not accept this key. Check it was copied in full, or create a new one: keys expire.',
    network: 'Could not reach Garmin. Check the internet connection and try again.',
    rate_limited: 'Garmin asked the app to slow down. The key may well be fine; try again in a few minutes.',
    no_key: 'No Garmin key is saved yet.'
  };
  function keyMsg(name, kind, text) { X.msg[name] = { kind: kind, text: text }; var el = $('keymsg-' + name); if (el) { el.className = 'keymsg ' + kind; el.textContent = text; } }

  async function testKey(name) {
    keyMsg(name, '', 'Testing\u2026');
    try {
      if (name === 'garmin') {
        var r = await native('garmin.test');
        if (r && r.ok) keyMsg(name, 'good', 'Connected. Garmin accepted the key.');
        else keyMsg(name, 'bad', GARMIN_ERRORS[r && r.error] || 'Garmin answered with an error (' + String((r && r.error) || 'unknown').replace('http_', 'code ') + '). Try again later.');
        return !!(r && r.ok);
      }
      if (name === 'intervals') {
        var iv = await native('intervals.test');
        if (iv && iv.ok) {
          var who = iv.name ? ' as ' + iv.name : '';
          if (iv.garminUpload === false) keyMsg(name, 'warn', 'Connected to Intervals.icu' + who + ', but it is not set to pass workouts on to Garmin yet. In Intervals.icu Settings, under Garmin, tick \u201cUpload planned workouts\u201d.');
          else if (iv.garminUpload === true) keyMsg(name, 'good', 'Connected to Intervals.icu' + who + '. Planned workouts are passed on to Garmin.');
          else keyMsg(name, 'good', 'Connected to Intervals.icu' + who + '. Check that Garmin is connected there with \u201cUpload planned workouts\u201d ticked.');
          return true;
        }
        keyMsg(name, 'bad', (iv && iv.error === 'no_key') ? 'No key is saved yet.' : ((iv && iv.error) || 'The connection could not be tested.'));
        return false;
      }
      var m = await native('ai.models', { provider: name });
      if (m && m.ok) { X.models[name] = (m.models || []).slice(0, 40); keyMsg(name, 'good', 'Works. ' + (m.models || []).length + ' models available to this key.'); fillModels(); return true; }
      keyMsg(name, 'bad', (m && m.error === 'no_key') ? 'No key is saved yet.' : ((m && m.error) || 'The key could not be checked.'));
    } catch (e) { keyMsg(name, 'bad', 'The test could not run: ' + e.message); }
    return false;
  }

  async function saveKey(name) {
    var input = $('key-' + name), value = (input.value || '').trim();
    if (!value) return keyMsg(name, 'bad', 'Paste the key into the box first.');
    if (name === 'garmin') {
      var clean = IC.garmin.cleanKey(value);
      if (!clean) return keyMsg(name, 'bad', 'That does not look like a Garmin key. Copy the whole key from Garmin Connect, with nothing else.');
      value = clean;
    } else {
      value = value.replace(/^bearer\s+/i, '').replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');
      if (value.length < 16) return keyMsg(name, 'bad', 'That looks too short to be an API key.');
    }
    keyMsg(name, '', 'Saving\u2026');
    try {
      var st = await native('keys.set', { name: name, value: value });
      S.keys = st || S.keys;
      if (!st || !st.ok) { X.msg[name] = { kind: 'bad', text: (st && st.error) || 'The key could not be saved.' }; return drawSettings(); }
      delete X.models[name];
      X.msg[name] = { kind: '', text: 'Saved. Testing\u2026' };
      drawSettings();
      var ok = await testKey(name);
      if (name === 'garmin') { S.cache.garmin = {}; S.nextTry = 0; if (ok) refresh(true); else refresh(false); }
      else if (name === 'intervals') { S.send = {}; draw(); }
      else { draw(); if (ok) aiAuto(true); }
    } catch (e) { keyMsg(name, 'bad', 'The key could not be saved: ' + e.message); }
  }
  async function removeKey(name) {
    try {
      S.keys = await native('keys.set', { name: name, value: '' });
      delete X.models[name];
      X.msg[name] = { kind: '', text: S.nas ? 'Removed from the NAS.' : 'Removed from this Mac.' };
      drawSettings();
      if (name === 'garmin') { S.cache.garmin = {}; S.raw = null; S.garminState = { status: 'no_key' }; saveStore('cache', S.cache); replan(); }
      else if (name === 'intervals') { S.send = {}; draw(); }
      else { draw(); aiAuto(false); }
    } catch (e) { keyMsg(name, 'bad', 'Could not remove the key: ' + e.message); }
  }

  /* ---------- Calendars to plan around, by their private address (NAS only) ---------- */
  function keepAvoid(list) {      // saved at once, so a ticked calendar counts without another press of Save
    S.settings.calendar = S.settings.calendar || {};
    S.settings.calendar.avoid = list;
    if (X.draft) X.draft.calendar.avoid = list.slice();
    saveStore('settings', S.settings);
  }
  async function addCalendarAddress(fromDashboard) {
    var url = fromDashboard ? '' : (($('src-url') || {}).value || '').trim(), label = fromDashboard ? '' : (($('src-label') || {}).value || '').trim();
    if (!fromDashboard && url.length < 12) return setCalMsg('bad', 'Paste the calendar\u2019s secret address first.');
    setCalMsg('', 'Checking the calendar\u2026');
    try {
      var r = await native(fromDashboard ? 'cal.source.dashboard' : 'cal.source.add', { url: url, label: label });
      if (!r || !r.ok) return setCalMsg('bad', (r && r.error) || 'The calendar could not be added.');
      S.cal.calendars = r.calendars || S.cal.calendars; S.cal.dashboard = !!r.dashboard;
      keepAvoid((cfg().calendar.avoid || []).filter(function (id) { return id !== r.id; }).concat([r.id]));
      X.calMsg = 'Added \u201c' + r.label + '\u201d. The coach now plans around it.'; X.calMsgKind = 'good';
      drawSettings();
      await getBusy(true);
      replan(true);
    } catch (e) { setCalMsg('bad', 'The calendar could not be added: ' + e.message); }
  }
  async function removeCalendarAddress(id) {
    try {
      var r = await native('cal.source.remove', { id: id });
      S.cal.calendars = (r && r.calendars) || S.cal.calendars; S.cal.dashboard = !!(r && r.dashboard);
      keepAvoid((cfg().calendar.avoid || []).filter(function (x) { return x !== id; }));
      X.calMsg = 'Removed. Its address has been deleted from the NAS.'; X.calMsgKind = '';
      drawSettings();
      await getBusy(true);
      replan(true);
    } catch (e) { setCalMsg('bad', 'The calendar could not be removed: ' + e.message); }
  }

  async function findPlace() {
    var q = ($('place-q').value || '').trim(), box = $('place-results');
    if (q.length < 2) { box.textContent = 'Type a postcode or town first.'; return; }
    box.textContent = 'Searching\u2026';
    var found = [];
    try {
      if (IC.forecast.looksLikePostcode(q)) {
        var r = await native('net.get', { url: IC.forecast.postcodeUrl(q) });
        if (r && r.ok) { var j = JSON.parse(r.body).result; if (j && U.isNum(j.latitude)) found.push({ name: j.admin_ward || j.admin_district || j.postcode, sub: [j.postcode, j.admin_district].filter(Boolean).join(', '), lat: j.latitude, lon: j.longitude }); }
      }
      if (!found.length) {
        var g = await native('net.get', { url: IC.forecast.geocodeUrl(q) });
        if (g && g.ok) (JSON.parse(g.body).results || []).forEach(function (x) { if (U.isNum(x.latitude)) found.push({ name: x.name, sub: [x.admin1, x.country].filter(Boolean).join(', '), lat: x.latitude, lon: x.longitude }); });
      }
    } catch (e) { box.textContent = 'The search could not run. Check the internet connection.'; return; }
    if (!found.length) { X.placeHtml = ''; box.textContent = 'Nothing found. Try a full postcode or a nearby town.'; return; }
    X.places = found;
    X.placeHtml = found.map(function (f, i) { return '<button type="button" class="place" data-act="place-pick" data-i="' + i + '"><b>' + U.esc(f.name) + '</b> <span class="muted">' + U.esc(f.sub) + '</span></button>'; }).join('');
    box.innerHTML = X.placeHtml;
  }

  async function exportBackup() {
    var content = JSON.stringify({ app: 'health-coach', version: S.info.version, exported: new Date().toISOString(), settings: S.settings, log: S.log }, null, 2);
    try {
      var r = await native('export', { content: content });
      X.backupMsg = r && r.saved ? 'Saved as ' + r.name + '.' : ((r && r.error) || '');
    } catch (e) { X.backupMsg = 'The backup could not be saved.'; }
    if ($('backup-msg')) $('backup-msg').textContent = X.backupMsg;
    return X.backupMsg;
  }
  async function importBackup() {
    try {
      var r = await native('import');
      if (!r || typeof r.content !== 'string') { X.backupMsg = (r && r.error) || ''; }
      else {
        var j = JSON.parse(r.content);
        if (!j || j.app !== 'health-coach' || !j.settings || typeof j.settings !== 'object') throw new Error('not a backup');
        S.settings = fitCalendar(IC.engine.settings(j.settings));
        applyMode();
        if (j.log && typeof j.log === 'object') S.log = j.log;
        await saveStore('settings', S.settings); await saveStore('log', S.log);
        X.draft = JSON.parse(JSON.stringify(S.settings));
        X.backupMsg = 'Backup restored.';
        refresh(true);
      }
    } catch (e) { X.backupMsg = 'That file is not an Health Coach backup.'; }
    if ($('backup-msg')) $('backup-msg').textContent = X.backupMsg;
  }

  /* ---------- Clicks and typing ---------- */
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-act], .tab') : null;
    if (!t) { if (ev.target.classList && ev.target.classList.contains('overlay')) { closeSettings(); closeHelp(); } return; }
    if (t.classList.contains('tab')) { X.tab = t.getAttribute('data-tab'); return drawSettings(); }
    var act = t.getAttribute('data-act'), name = t.getAttribute('data-name');
    if (act === 'refresh') refresh(true, true);
    else if (act === 'settings') openSettings('keys');
    else if (act === 'settings-cal') openSettings('cal');
    else if (act === 'pane') native('pane', { which: t.getAttribute('data-which') }).catch(function () {});
    else if (act === 'cal-connect') {
      setCalMsg('', 'Waiting for macOS\u2026');
      native('cal.request').then(function (r) {
        S.cal.status = r.status; S.cal.calendars = r.calendars || [];
        if (X.draft && !X.draft.calendar.id) { // a calendar that is clearly meant for this gets pre-selected
          var guess = S.cal.calendars.filter(function (x) { return x.writable && /workout|training|fitness|exercise|sport/i.test(x.title); })[0];
          if (guess) X.draft.calendar.id = guess.id;
        }
        X.calMsg = r.status === 'granted' ? 'Connected. Pick a calendar, then press Save changes.' : ''; X.calMsgKind = r.status === 'granted' ? 'good' : '';
        drawSettings(); draw();
      }).catch(function (e) { setCalMsg('bad', 'Could not ask for calendar access: ' + e.message); });
    }
    else if (act === 'cal-sync') {
      if (!cfg().calendar.enabled) return setCalMsg('bad', 'Pick a calendar and press Save changes first.');
      setCalMsg('', 'Updating your calendar\u2026');
      syncCalendar(true).then(function (r) { if (r) setCalMsg(r.error ? 'bad' : 'good', r.error || ('Done: ' + r.created + ' added, ' + r.updated + ' changed, ' + r.removed + ' removed.')); });
    }
    else if (act === 'cal-clear') {
      if (!X.calConfirm) { X.calConfirm = true; X.calMsg = S.nas ? 'This empties the calendar feed and switches it off, so the workouts disappear from every device that subscribes to it. Press again to confirm.' : 'This removes every event Health Coach added to \u201c' + (cfg().calendar.name || 'the calendar') + '\u201d and stops adding more. Your own events are not touched. Press again to confirm.'; X.calMsgKind = ''; return drawSettings(); }
      X.calConfirm = false;
      clearCalendar().then(function (n) {
        S.settings.calendar.enabled = false; S.settings.calendar.id = ''; S.settings.calendar.name = '';
        X.draft.calendar = JSON.parse(JSON.stringify(S.settings.calendar)); S.cache.calSync = {}; S.cal.sync = {};
        saveStore('settings', S.settings); saveStore('cache', S.cache);
        X.calMsg = n + (n === 1 ? ' event' : ' events') + ' removed. Calendar sync is now off.'; X.calMsgKind = 'good';
        drawSettings(); draw();
      }).catch(function (e) { X.calMsg = String(e.message || e); X.calMsgKind = 'bad'; drawSettings(); });
    }
    else if (act === 'cal-ics') {
      if (!S.plan) return;
      var list = IC.calendar.desired(S.plan, { plan: true, past: true, walks: !!(X.draft && X.draft.calendar && X.draft.calendar.walks) });
      native('export', { content: IC.calendar.ics(list), kind: 'ics' }).then(function (r) { setCalMsg(r && r.saved ? 'good' : '', r && r.saved ? 'Saved as ' + r.name + ' with ' + list.length + ' events.' : ((r && r.error) || '')); }).catch(function () { setCalMsg('bad', 'The file could not be saved.'); });
    }
    else if (act === 'cal-src-add' || act === 'cal-src-dash') addCalendarAddress(act === 'cal-src-dash');
    else if (act === 'cal-src-remove') removeCalendarAddress(t.getAttribute('data-id'));
    else if (act === 'cal-copy') {
      var fu = $('feed-url'), copied = false;
      if (fu) { fu.focus(); fu.select(); try { fu.setSelectionRange(0, fu.value.length); } catch (e0) { /* fine */ } try { copied = document.execCommand('copy'); } catch (e1) { copied = false; } }
      setCalMsg(copied ? 'good' : '', copied ? 'Address copied.' : 'The address is selected: copy it with Cmd C, or press and hold on a phone.');
    }
    else if (act === 'settings-close') closeSettings();
    else if (act === 'settings-save') saveSettings();
    else if (act === 'help') openHelp();
    else if (act === 'help-close') closeHelp();
    else if (act === 'open') native('open', { url: t.getAttribute('data-url') }).catch(function () {});
    else if (act === 'send-garmin') sendWorkout(t.getAttribute('data-id'));
    else if (act === 'ask-go') askWorkout();
    else if (act === 'ask-send') sendCustom(false);
    else if (act === 'ask-idea') { S.ask.text = t.getAttribute('data-text') || ''; S.ask.status = S.ask.status === 'error' ? 'idle' : S.ask.status; draw(); var ab = $('ask-text'); if (ab) { ab.focus(); ab.setSelectionRange(ab.value.length, ab.value.length); } }
    else if (act === 'ask-clear') { S.ask.result = null; S.ask.asked = ''; S.ask.status = 'idle'; saveAsk(); draw(); }
    else if (act === 'radar-play') IC.radar.toggle();
    else if (act === 'wx-date') { S.wxDay = t.getAttribute('data-value') || 'today'; draw(); }
    else if (act === 'unsend-garmin') unsendWorkout(t.getAttribute('data-key'));
    else if (act === 'wx-day') { S.wxDay = t.getAttribute('data-value') === 'next' ? 'next' : 'today'; draw(); }
    else if (act === 'feel') {
      var v = t.getAttribute('data-value');
      S.settings.feel = { date: nowParts().date, value: v === 'auto' ? null : v };
      saveStore('settings', S.settings); replan(true);
    }
    else if (act === 'ai-again') askAI(true);
    else if (act === 'key-save') saveKey(name);
    else if (act === 'key-test') testKey(name);
    else if (act === 'key-remove') removeKey(name);
    else if (act === 'place-find') findPlace();
    else if (act === 'place-pick') {
      var f = (X.places || [])[Number(t.getAttribute('data-i'))];
      if (f) { X.draft.place = { name: f.name, lat: Math.round(f.lat * 10000) / 10000, lon: Math.round(f.lon * 10000) / 10000 }; X.placeHtml = '<p class="hint">Selected. Press \u201cSave changes\u201d to use it.</p>'; drawSettings(); }
    }
    else if (act === 'export') exportBackup();
    else if (act === 'import') importBackup();
    else if (act === 'folder') native('dataFolder').catch(function () {});
    else if (act === 'reset-rules') {
      var keep = { place: X.draft.place, ai: X.draft.ai, diet: X.draft.diet, weightKg: X.draft.weightKg, protein: X.draft.protein, calendar: X.draft.calendar, autoUpdate: X.draft.autoUpdate };
      X.draft = JSON.parse(JSON.stringify(IC.engine.settings(keep)));
      $('settings-msg').textContent = 'Rules reset. Press \u201cSave changes\u201d to keep them.';
    }
    else if (act === 'clear-cache') { S.cache.garmin = {}; S.nextTry = 0; saveStore('cache', S.cache); $('settings-msg').textContent = 'Cleared. Fetching again\u2026'; refresh(true); }
  });

  function onField(ev) {
    var t = ev.target;
    if (t.id === 'ask-text') { S.ask.text = t.value; return; }
    if (t.getAttribute && t.getAttribute('data-act-change') === 'ask-auto') { S.ask.auto = !!t.checked; saveAsk(); return; }
    if (t.getAttribute && t.getAttribute('data-act-change') === 'login') {
      native('login.set', { enabled: t.checked }).then(function (r) {
        S.info.login = { supported: r.supported !== false, enabled: !!r.enabled };
        t.checked = !!r.enabled;
        X.loginMsg = r.ok ? (r.enabled ? 'Health Coach will open when you log in.' : 'Switched off.') : ('macOS did not allow that' + (r.error ? ': ' + r.error : '') + '. You can add it in System Settings, General, Login Items.');
        if ($('login-msg')) $('login-msg').textContent = X.loginMsg;
      }).catch(function () {});
      return;
    }
    if (t.getAttribute && t.getAttribute('data-act-change') === 'feed' && X.draft) { X.draft.calendar.id = t.checked ? 'nas-feed' : ''; return; }
    if (t.getAttribute && t.getAttribute('data-act-change') === 'avoid' && X.draft) {
      var list = (X.draft.calendar.avoid || []).filter(function (id) { return id !== t.getAttribute('data-id'); });
      if (t.checked) list.push(t.getAttribute('data-id'));
      X.draft.calendar.avoid = list;
      return;
    }
    var path = t.getAttribute && t.getAttribute('data-path');
    if (!path || !X.draft) return;
    var type = t.getAttribute('data-type'), v;
    if (type === 'bool') v = t.checked;
    else if (type === 'number') { v = parseFloat(t.value); if (!isFinite(v)) return; }
    else v = t.value;
    setPath(X.draft, path, v);
  }
  document.addEventListener('input', onField);
  document.addEventListener('change', onField);
  document.addEventListener('toggle', function (ev) {
    var t = ev.target;
    if (t.tagName === 'DETAILS' && t.getAttribute('data-key')) S.open[t.getAttribute('data-key')] = t.open;
  }, true);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') { if (!$('settings').hidden) closeSettings(); else if (!$('help').hidden) closeHelp(); }
    if (ev.key === 'Enter' && ev.target && ev.target.id === 'place-q') { ev.preventDefault(); findPlace(); }
    if (ev.key === 'Enter' && ev.target && /^key-/.test(ev.target.id || '')) { ev.preventDefault(); saveKey(ev.target.id.slice(4)); }
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.target && ev.target.id === 'ask-text') { ev.preventDefault(); askWorkout(); }
  });
  window.addEventListener('error', function (e) { note('error: ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  window.addEventListener('unhandledrejection', function (e) { note('rejection: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)); });

  /* ---------- Start ---------- */
  async function start() {
    var icons = document.querySelectorAll('[data-icon]');
    for (var i = 0; i < icons.length; i++) icons[i].innerHTML = IC.icons.svg(icons[i].getAttribute('data-icon'), 16);
    try {
      S.info = await native('info');
      S.keys = S.info.keys || {};
      S.nas = S.info.platform === 'nas';
      if (S.info.revs) S.revs.keys = S.info.revs.keys;
      document.documentElement.classList.toggle('nas', S.nas);
    } catch (e) {
      if (window.CoachBridge) $('app').innerHTML = V.fatal('The NAS did not answer', String(e.message || e) + ' Check that this device is on the home network, then reload the page.');
      else $('app').innerHTML = V.fatal('This screen needs the Health Coach app', 'Open Health Coach from the Applications folder.');
      return;
    }
    var loaded = await Promise.all([loadStore('settings', {}), loadStore('cache', {}), loadStore('log', {}), loadStore('ai', {}), loadStore('sent', {}), loadStore('ask', {})]);
    S.sent = (loaded[4] && typeof loaded[4] === 'object') ? loaded[4] : {};
    takeAsk(loaded[5]);
    IC.radar.init({
      image: function (url) { return native('net.image', { url: url }); },
      json: async function (url) { var r = await native('net.get', { url: url }); return r && r.ok ? JSON.parse(r.body) : null; },
      onObs: function () { var w = S.cache.weather && S.cache.weather.data; if (S.plan && w) { setRain(S.plan, w, nowParts()); draw(); } },
      note: note, manual: function () { return !!S.manual; }
    });
    S.settings = fitCalendar(IC.engine.settings(loaded[0]));
    applyMode();
    S.cache = { weather: loaded[1].weather || null, garmin: (loaded[1].garmin && typeof loaded[1].garmin === 'object') ? loaded[1].garmin : {} };
    S.log = loaded[2]; S.aiStore = loaded[3];
    S.cache.calSync = loaded[1].calSync || {}; S.cal.sync = S.cache.calSync;
    S.cache.updatedAt = loaded[1].updatedAt || (S.cache.weather && S.cache.weather.at) || 0;
    S.cache.busy = loaded[1].busy || null;
    await calStatus();

    if (S.manual) openSaved();  // manual: show the last update and wait for the button
    else {
    /* Show the last saved picture straight away, then refresh. */
    try {
      var today = nowParts().date, w = S.cache.weather;
      if (w && w.v === IC.forecast.CACHE_V && w.data && Array.isArray(w.data.days) && w.data.days.some(function (d) { return d.date === today; }) && w.lat === cfg().place.lat) {
        if (S.keys.garmin && S.keys.garmin.set) { S.raw = rawFromCache(today); S.garminState = { status: 'ok' }; }
        if (makePlan()) { S.busy = true; draw(); S.busy = false; }
      }
    } catch (e2) { note('saved picture not shown: ' + e2.message); }
    await refresh(false);
    }
    setInterval(function () { tick('minute'); }, MIN);
    if (S.nas) {                // a browser tab that comes back to the front catches up at once
      document.addEventListener('visibilitychange', function () { if (!document.hidden) tick('active'); });
      window.addEventListener('pageshow', function (ev) { if (ev.persisted) tick('active'); });
    }
  }

  window.Coach = {
    tick: tick, refresh: function (force) { return refresh(force !== false, true); }, openSettings: function () { openSettings('keys'); }, syncCalendar: function () { if (!cfg().calendar.enabled) return openSettings('cal'); return syncCalendar(true); }, sendWorkout: sendWorkout, askWorkout: askWorkout, focusAsk: focusAsk, openHelp: openHelp, exportBackup: function () { openSettings('app'); return exportBackup(); },
    /* for the developer's screen tests */
    _state: S, _ready: null, _settingsTab: function (t) { openSettings(t); }, _closeSettings: closeSettings
  };
  window.Coach._ready = start();
})();
