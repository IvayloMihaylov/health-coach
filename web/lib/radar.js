/* Health Coach - rain radar sums. Plain functions, no DOM: which map tiles cover the place, and what the newest
   radar picture shows over it (rain here, the nearest rain within 30 km, or clear).
   Radar pictures: RainViewer (free, no key). Background map: Esri light grey canvas. */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
IC.radarMath = (function () {
  'use strict';
  var U = IC.util;
  var TILE = 256, Z = 6, VIEW_W = 512, VIEW_H = 240, REACH_KM = 30, MAX_FRAMES = 6;
  var LIST_URL = 'https://api.rainviewer.com/public/weather-maps.json';
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_';

  /* Where a place sits on the world map at zoom z, in pixels, and how many km one pixel covers there. */
  function project(lat, lon, z) {
    var n = Math.pow(2, z), rad = lat * Math.PI / 180;
    return {
      n: n,
      x: (lon + 180) / 360 * n * TILE,
      y: (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n * TILE,
      kmPx: 156543.03 * Math.cos(rad) / n / 1000
    };
  }

  /* The tiles that cover a w x h window centred on the place. Each tile carries its offset from the place in pixels,
     and its column and row in the small mosaic the tiles make together. px, py = the place inside that mosaic. */
  function grid(lat, lon, z, w, h) {
    var p = project(lat, lon, z);
    var tx0 = Math.floor((p.x - w / 2) / TILE), tx1 = Math.floor((p.x + w / 2 - 0.01) / TILE);
    var ty0 = Math.max(0, Math.floor((p.y - h / 2) / TILE)), ty1 = Math.min(p.n - 1, Math.floor((p.y + h / 2 - 0.01) / TILE));
    var tiles = [];
    for (var ty = ty0; ty <= ty1; ty++) for (var tx = tx0; tx <= tx1; tx++) {
      tiles.push({ x: ((tx % p.n) + p.n) % p.n, y: ty, col: tx - tx0, row: ty - ty0, left: Math.round(tx * TILE - p.x), top: Math.round(ty * TILE - p.y) });
    }
    return { z: z, kmPx: p.kmPx, tiles: tiles, cols: tx1 - tx0 + 1, rows: ty1 - ty0 + 1, px: Math.floor(p.x - tx0 * TILE), py: Math.floor(p.y - ty0 * TILE) };
  }

  /* Reads the radar picture around the place. alpha(x, y) = how solid the picture is at that pixel (0-255; 0 outside it).
     Single speckles are ignored. Returns { here, nearKm, dir }: rain over the place, or the nearest rain within reach. */
  function scan(alpha, px, py, kmPx, reachKm) {
    var reach = Math.round((reachKm || REACH_KM) / kmPx), best = null;
    function on(x, y) { return alpha(x, y) >= 80; }
    function solid(x, y) { var t = 0; for (var a = -1; a <= 1; a++) for (var b = -1; b <= 1; b++) if (on(x + a, y + b)) t++; return t >= 4; }
    for (var dy = -reach; dy <= reach; dy++) for (var dx = -reach; dx <= reach; dx++) {
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > reach || (best && dist >= best.dist) || !solid(px + dx, py + dy)) continue;
      best = { dist: dist, dx: dx, dy: dy };
    }
    var o = { here: !!best && best.dist <= 1.5, nearKm: null, dir: '' };
    if (best && !o.here) { o.nearKm = Math.max(1, Math.round(best.dist * kmPx)); o.dir = U.compass(Math.atan2(best.dx, -best.dy) * 180 / Math.PI); }
    return o;
  }

  /* The list RainViewer publishes -> the newest few past pictures, oldest first. Null if it is not in the expected form. */
  function frames(j, max) {
    if (!j || typeof j.host !== 'string' || !/^https:\/\/[a-z0-9.-]+\.rainviewer\.com$/i.test(j.host)) return null;
    var past = (j.radar && Array.isArray(j.radar.past)) ? j.radar.past : [];
    var list = past.filter(function (f) { return f && U.isNum(f.time) && typeof f.path === 'string' && /^\/[A-Za-z0-9_\/.-]+$/.test(f.path); })
      .sort(function (a, b) { return a.time - b.time; }).slice(-(max || MAX_FRAMES));
    return { host: j.host, frames: list.map(function (f) { return { time: f.time, path: f.path }; }) };
  }
  function radarUrl(host, path, z, x, y) { return host + path + '/' + TILE + '/' + z + '/' + x + '/' + y + '/2/1_1.png'; }
  function mapUrl(kind, z, x, y) { return ESRI + (kind === 'labels' ? 'Reference' : 'Base') + '/MapServer/tile/' + z + '/' + y + '/' + x; }

  return { TILE: TILE, Z: Z, VIEW_W: VIEW_W, VIEW_H: VIEW_H, REACH_KM: REACH_KM, MAX_FRAMES: MAX_FRAMES, LIST_URL: LIST_URL, project: project, grid: grid, scan: scan, frames: frames, radarUrl: radarUrl, mapUrl: mapUrl };
})();
if (typeof module !== 'undefined') module.exports = IC;
