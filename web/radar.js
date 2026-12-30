/* Health Coach - the rain radar picture. One small map centred on the chosen place, with the last hour of radar
   playing over it. The pictures are fetched by the Mac app and handed over as text, so the window itself still
   loads nothing from the internet. The newest picture is also read pixel by pixel for the rain card
   ("rain over you", "nearest rain 17 km W", "clear within 30 km").
   The card's element is built once and moved back into the page after every redraw, so the loop keeps playing. */
var IC = (typeof IC !== 'undefined') ? IC : {};
IC.radar = (function () {
  'use strict';
  var M = IC.radarMath, U = IC.util, icon = IC.icons.svg;
  var EVERY = 10 * 60 * 1000;         // a new radar picture appears about every 10 minutes
  var el = null, deps = null, timer = null, tiles = {}, wanted = '';
  var R = { lat: null, lon: null, grid: null, host: '', frames: [], idx: 0, playing: true, at: 0, busy: false, msg: '', obs: null, mapFor: '' };

  function q(sel) { return el ? el.querySelector(sel) : null; }
  function build() {
    el = document.createElement('div');
    el.className = 'radar';
    el.innerHTML = '<div class="radar-view" data-testid="img-radar" role="img" aria-label="Rain radar map">' +
      '<div class="rl rl-base"></div><div class="rl rl-rain"></div><div class="rl rl-labels"></div><i class="radar-pin"></i>' +
      '<p class="radar-msg" hidden></p></div>' +
      '<div class="radar-bar"><span class="radar-time" data-testid="text-radar-time">Loading the radar\u2026</span>' +
      '<button type="button" class="btn small" data-act="radar-play" data-testid="button-radar-play"></button></div>' +
      '<p class="tl-key">Colour = rain or snow falling at that time; the dot is ' + '<span class="radar-place"></span>' + '. Map: Esri, HERE, Garmin, \u00a9 OpenStreetMap. Radar: RainViewer.</p>';
    button();
  }
  function button() {
    var b = q('[data-act="radar-play"]'); if (!b) return;
    b.innerHTML = icon(R.playing ? 'pause' : 'play', 14) + '<span>' + (R.playing ? 'Pause' : 'Play') + '</span>';
    b.setAttribute('aria-label', R.playing ? 'Pause the radar loop' : 'Play the radar loop');
  }
  function say(text) { R.msg = text || ''; var m = q('.radar-msg'); if (m) { m.textContent = R.msg; m.hidden = !R.msg; } }

  /* One picture from the Mac app, kept for as long as the window lives. */
  async function picture(url) {
    if (tiles[url]) return tiles[url];
    var r = null;
    try { r = await deps.image(url); } catch (e) { r = null; }
    if (!r || !r.ok || !r.data) return null;
    tiles[url] = 'data:' + r.type + ';base64,' + r.data;
    return tiles[url];
  }
  function place(layer, t, src) {
    var img = document.createElement('img');
    img.alt = ''; img.draggable = false; img.width = M.TILE; img.height = M.TILE;
    img.style.left = 'calc(50% + ' + t.left + 'px)'; img.style.top = 'calc(50% + ' + t.top + 'px)';
    img.src = src;
    layer.appendChild(img);
    return img;
  }
  /* The plain map and its place names: fetched once per place. */
  async function loadMap() {
    var key = R.lat + ',' + R.lon;
    if (R.mapFor === key) return;
    var base = q('.rl-base'), labels = q('.rl-labels'), g = R.grid;
    base.innerHTML = ''; labels.innerHTML = '';
    var got = 0;
    await Promise.all(g.tiles.map(async function (t) {
      var a = await picture(M.mapUrl('base', g.z, t.x, t.y));
      if (key !== wanted) return;
      if (a) { place(base, t, a); got++; }
      var b = await picture(M.mapUrl('labels', g.z, t.x, t.y));
      if (b && key === wanted) place(labels, t, b);
    }));
    if (got === g.tiles.length) R.mapFor = key;     // otherwise it is tried again at the next refresh
  }
  /* All the tiles of one radar picture -> a layer ready to show. Null if any tile is missing. */
  async function loadFrame(f) {
    if (f.layer) return f.layer;
    var g = R.grid, key = wanted, srcs = await Promise.all(g.tiles.map(function (t) { return picture(M.radarUrl(R.host, f.path, g.z, t.x, t.y)); }));
    if (key !== wanted || srcs.some(function (s) { return !s; })) return null;
    var layer = document.createElement('div');
    layer.className = 'rf';
    f.imgs = g.tiles.map(function (t, i) { return place(layer, t, srcs[i]); });
    q('.rl-rain').appendChild(layer);
    f.layer = layer;
    return layer;
  }
  function loaded() { return R.frames.filter(function (f) { return !!f.layer; }); }
  function show() {
    var list = loaded(); if (!list.length) return;
    if (R.idx >= list.length) R.idx = list.length - 1;
    var cur = list[R.idx], newest = R.frames[R.frames.length - 1];
    list.forEach(function (f) { f.layer.classList.toggle('on', f === cur); });
    var d = new Date(cur.time * 1000);
    q('.radar-time').textContent = U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()) + (cur === newest ? ' \u00b7 latest' : '');
  }
  function schedule() {
    clearTimeout(timer); timer = null;
    var list = loaded();
    if (!R.playing || list.length < 2 || document.hidden || !el || !el.isConnected) return;
    timer = setTimeout(function () { R.idx = (R.idx + 1) % loaded().length; show(); schedule(); }, R.idx >= list.length - 1 ? 2800 : 650);
  }

  /* What the newest picture shows over the place. If it cannot be read, the rain card simply goes without. */
  async function sample(f) {
    var g = R.grid, key = wanted;
    try {
      await Promise.all(f.imgs.map(function (img) { return img.complete && img.naturalWidth ? null : new Promise(function (ok) { img.onload = ok; img.onerror = ok; }); }));
      if (key !== wanted) return;
      var c = document.createElement('canvas'); c.width = g.cols * M.TILE; c.height = g.rows * M.TILE;
      var ctx = c.getContext('2d');
      g.tiles.forEach(function (t, i) { ctx.drawImage(f.imgs[i], t.col * M.TILE, t.row * M.TILE); });
      var d = ctx.getImageData(0, 0, c.width, c.height).data, W = c.width, H = c.height;
      var o = M.scan(function (x, y) { return x >= 0 && y >= 0 && x < W && y < H ? d[(y * W + x) * 4 + 3] : 0; }, g.px, g.py, g.kmPx);
      o.key = key; o.time = f.time;
      R.obs = o;
    } catch (e) { R.obs = null; if (deps.note) deps.note('radar could not be read: ' + e.message); }
    if (deps.onObs) deps.onObs(R.obs);
  }

  async function refresh(force) {
    if (!deps || !el || R.lat == null || R.busy) return;
    if (!force && deps.manual && deps.manual()) return;          // the NAS copy: only the Update everything button fetches
    if (!force && R.at && Date.now() - R.at < EVERY) return;
    if (!force && document.hidden) return;
    R.busy = true;
    var key = wanted;
    try {
      loadMap();                                                  // not awaited: the radar does not wait for the map
      var j = null;
      try { j = await deps.json(M.LIST_URL); } catch (e) { j = null; }
      var list = M.frames(j);
      if (key !== wanted) return;
      if (!list) { if (!loaded().length) say('Radar is not answering right now. It will try again in a few minutes.'); return; }
      if (!list.frames.length) { say('No radar pictures are available right now.'); return; }
      R.host = list.host;
      var keep = {};
      list.frames.forEach(function (f) { keep[f.path] = 1; });
      R.frames.forEach(function (f) { if (!keep[f.path] && f.layer) { f.layer.remove(); } });
      Object.keys(tiles).forEach(function (u) { if (u.indexOf('/v2/radar/') > 0 && !list.frames.some(function (f) { return u.indexOf(f.path + '/') > 0; })) delete tiles[u]; });
      var old = {};
      R.frames.forEach(function (f) { old[f.path] = f; });
      R.frames = list.frames.map(function (f) { return old[f.path] || f; });
      /* newest first: it is the one the rain card needs; then the rest, oldest to newest, a picture at a time */
      var newest = R.frames[R.frames.length - 1];
      if (await loadFrame(newest)) { say(''); R.idx = loaded().length - 1; show(); sample(newest); }
      else if (!loaded().length) { say('The radar picture did not load. It will try again in a few minutes.'); return; }
      for (var i = 0; i < R.frames.length - 1 && key === wanted; i++) await loadFrame(R.frames[i]);
      if (key !== wanted) return;
      R.at = Date.now();
      R.idx = loaded().length - 1; show(); schedule();
    } finally { R.busy = false; }
  }

  function setPlace(lat, lon, name) {
    if (!el) build();
    var key = lat + ',' + lon;
    q('.radar-place').textContent = name || 'your place';
    if (key === wanted) return;
    wanted = key; R.lat = lat; R.lon = lon; R.at = 0; R.obs = null; R.frames = []; R.idx = 0; R.mapFor = '';
    R.grid = M.grid(lat, lon, M.Z, M.VIEW_W, M.VIEW_H);
    q('.rl-rain').innerHTML = ''; q('.rl-base').innerHTML = ''; q('.rl-labels').innerHTML = '';
    q('.radar-time').textContent = deps && deps.manual && deps.manual() ? 'Press Update everything to load the radar' : 'Loading the radar\u2026';
  }
  /* Called after every redraw: put the card's element back into the page. */
  function mount(host) {
    if (!host) return;
    if (!el) build();
    if (el.parentNode !== host) host.appendChild(el);
    if (!timer) schedule();
  }
  function toggle() {
    R.playing = !R.playing;
    if (!R.playing) { R.idx = Math.max(0, loaded().length - 1); show(); }
    button(); schedule();
  }
  /* The newest reading, if it is for this place and recent enough to say anything about now. */
  function obs(nowMs) {
    var o = R.obs;
    return o && o.key === wanted && (nowMs || Date.now()) / 1000 - o.time < 25 * 60 ? o : null;
  }
  function init(d) {
    deps = d;
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { schedule(); refresh(false); } });
  }

  return { init: init, setPlace: setPlace, mount: mount, refresh: refresh, toggle: toggle, obs: obs, _state: R };
})();
