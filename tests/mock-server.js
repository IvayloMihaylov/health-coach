/* A stand-in for Garmin, Open-Meteo, Gemini and OpenAI, so the app can be exercised without real keys.
   usage: node tests/mock-server.js <port> <scenario> <today YYYY-MM-DD> */
'use strict';
const http = require('http');
const fx = require('./fixtures.js');
const port = Number(process.argv[2] || 8787), scenario = process.argv[3] || 'cold', today = process.argv[4] || new Date().toISOString().slice(0, 10);

const dry = { temp: [6, 11], code: 1, wind: 10 }, wet = { temp: [5, 8], rain: { all: 0.6 } }, cold = { temp: [-1, 3], code: 3, wind: 14 };
const SC = {
  cold: { g: {}, days: [cold, wet, dry, cold, wet, dry, dry], past: [dry, cold] },
  ride: { g: { sleepScore: 88, hrv: 62, battery: 92 }, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry], split: true },
  noblend: { g: {}, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry], noBlend: true },
  wet: { g: {}, days: [wet, wet, dry, dry, cold, dry, dry], past: [dry, wet] },
  tired: { g: { sleepScore: 44, sleepHours: 5.1, hrv: 39, hrvStatus: 'LOW', battery: 38, rhr: 54, sleepStress: 34 }, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry] },
  done: { g: { activities: [[0, '10:30', 'road_biking', 150, { activityTrainingLoad: 180 }], [1, '08:05', 'walking', 95], [2, '11:00', 'indoor_rowing', 40], [4, '10:40', 'strength_training', 45], [6, '11:00', 'treadmill_running', 45]] }, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry] },
  lifted: { g: { activities: [[0, '09:10', 'walking', 93, { activityTrainingLoad: 8, averageHR: 86, maxHR: 124, distance: 5200, differenceBodyBattery: -9, calories: 439 }],
    [0, '11:27', 'strength_training', 33, { activityName: 'Maximize Your Upper Body', activityTrainingLoad: 3.2, averageHR: 87, maxHR: 138, calories: 120, aerobicTrainingEffect: 0.2, anaerobicTrainingEffect: 0, differenceBodyBattery: -3, activeSets: 24, totalReps: 268,
      summarizedExerciseSets: [{ category: 'DEADLIFT', subCategory: 'BARBELL_STRAIGHT_LEG_DEADLIFT', reps: 61, sets: 4 }, { category: 'ROW', subCategory: 'RENEGADE_ROW', reps: 30, sets: 3 }, { category: 'PULL_UP', subCategory: 'LAT_PULLDOWN', reps: 30, sets: 3 }, { category: 'CURL', subCategory: 'ALTERNATING_INCLINE_DUMBBELL_BICEPS_CURL', reps: 37, sets: 4 }, { category: 'CRUNCH', subCategory: 'REVERSE_CRUNCH', reps: 20, sets: 2 }, { category: 'TRICEPS_EXTENSION', subCategory: 'EZ_BAR_OVERHEAD_TRICEPS_EXTENSION', reps: 30, sets: 3 }, { category: 'CORE', subCategory: 'RUSSIAN_TWIST', reps: 40, sets: 3 }, { category: 'CRUNCH', subCategory: 'CABLE_CRUNCH', reps: 20, sets: 2 }] }],
    [1, '09:07', 'road_biking', 126, { activityTrainingLoad: 48 }], [2, '10:23', 'walking', 56], [3, '08:52', 'yoga', 21], [4, '12:19', 'road_biking', 78, { activityTrainingLoad: 39 }]] }, days: [{ temp: [2, 7], code: 2, wind: 14, rain: { 15: 0.4, 16: 1.1, 17: 0.3 }, prob: 20 }, cold, wet, dry, cold, dry, dry], past: [dry, dry] },
  walked: { g: { activities: [[0, '08:40', 'walking', 80, { activityTrainingLoad: 7, averageHR: 84, distance: 4800, differenceBodyBattery: -7 }], [1, '10:30', 'indoor_rowing', 40], [3, '10:40', 'strength_training', 45]] }, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry] },
  pushfail: { g: {}, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry], pushFail: true },
  nosleep: { g: { noSleep: true }, days: [dry, wet, dry, dry, cold, dry, dry], past: [dry, dry] },
  limited: { g: {}, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry], limit: true },
  broken: { g: {}, days: [dry, dry, wet, dry, cold, dry, dry], past: [dry, dry], broken: true }
};
const sc = SC[scenario] || SC.cold;
const G = fx.garmin(today, sc.g);
if (process.env.MOCK_CACHE) { // replay Garmin replies saved by the real app (its cache.json), to check real data on screen
  const c = JSON.parse(require('fs').readFileSync(process.env.MOCK_CACHE, 'utf8')).garmin || {};
  Object.keys(c).forEach(k => { if (c[k] && c[k].json != null) G[k] = c[k].json; });
}
const jwt = () => 'e30.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url') + '.sig';
const note = {
  headline: 'Solid recovery: a good day to train with purpose',
  review: ['Sleep score 82 with 7 h 24 is above your fortnight average.', 'HRV 58 ms sits in the middle of your usual 50\u201366 ms range.', 'Load is 12% down on last week, so there is room for a proper session.', 'Legs have had two easy days since the row.'],
  watch: 'Resting heart rate is level; if it climbs 4 bpm tomorrow, swap to yoga.',
  picks: { ride: { intervals_description: '- Easy spin 15m 55-65% intensity=warmup\n- Steady 90m Z2 HR intensity=active\n- Spin home 15m Z1 HR intensity=cooldown', tip: 'Keep the first 30 minutes below 125 bpm.', wear: 'Lined gloves for the first hour.', fuel: 'Add a pinch of salt to the first bottle.' }, weights: { tip: 'Slow the lowering phase to three seconds.', wear: '', fuel: 'Have the yoghurt 30 minutes before.' }, run: { intervals_description: '- Easy jog 10m Z1-Z2 HR intensity=warmup\n- Steady 14m Z2 HR intensity=active\n3x\n- Cadence lift 3m Z3 HR intensity=interval\n- Easy jog 2m Z2 HR intensity=recovery\n\n- Walk 6m Z1 HR intensity=cooldown', tip: 'Hold cadence near 172.', wear: '', fuel: '' }, row: { tip: 'Keep stroke rate under 22.', wear: '', fuel: '' }, yoga: { tip: 'Spend extra time on hips.', wear: '', fuel: '' }, rest: { tip: 'Ten minutes of mobility after the walk.', wear: '', fuel: '' } },
  tomorrow: 'Rain tomorrow, so plan the rower or weights.'
};
const log = [], events = [];

/* ---- Ask for a workout: what the AI stand-in writes back ---- */
const asks = { n: 0 };
function customReply(body) {
  const text = (body.match(/His request: \\"([^\\]*)\\"/) || [])[1] || '', again = /previous answer could not be used/.test(body);
  asks.n++;
  const good = { sport: 'run', title: 'Tempo treadmill run', day: /tomorrow/.test(text) ? 'tomorrow' : 'today', minutes: 40, effort: 'steady', summary: 'A 40 minute treadmill run with three short tempo blocks in the middle.', why: 'Sleep 82 and HRV in range, and your legs have had two easy days.', caution: '',
    intervals_description: '- Easy jog 10m Z1-Z2 HR intensity=warmup\n3x\n- 5k effort 5m Z3 HR intensity=interval\n- Easy jog 3m Z2 HR intensity=recovery\n- Walk 6m Z1 HR intensity=cooldown' };
  const weights = { sport: 'weights', title: 'Shoulders and chest', day: 'today', minutes: 40, effort: 'steady', summary: 'Five dumbbell exercises for shoulders and chest, then a short core finisher.', why: 'Shoulders and chest have had a week off; legs stay out of it.', caution: 'Your glutes are still recovering, so stay seated for the presses.',
    intervals_description: 'Dumbbell bench press: 3 sets of 10\nSeated shoulder press: 3 sets of 8\nIncline press: 3 sets of 10\nLateral raises: 3 sets of 12\nPush-ups on the bench: 2 sets of 12\n\n- Warm-up 5m intensity=warmup\n- Dumbbell bench press 7m press lap intensity=active\n- Seated shoulder press 7m press lap intensity=active\n- Incline press 7m press lap intensity=active\n- Lateral raises 5m press lap intensity=active\n- Push-ups on the bench 4m press lap intensity=active\n- Stretch 5m intensity=cooldown' };
  const bad = Object.assign({}, good, { intervals_description: '- Easy jog 10m Z1-Z2 HR intensity=warmup\n- Tempo 20m 85% intensity=interval\n- Walk 10m Z1 HR intensity=cooldown' });
  if (/nonetest/.test(text)) return { sport: 'none', title: '', day: 'today', minutes: 0, effort: 'easy', summary: '', why: '', caution: 'A swim needs a pool, which is not in your kit list.', intervals_description: '' };
  if (/badtest/.test(text)) return bad;
  if (/retrytest/.test(text)) return again ? good : bad;
  if (/garbletest/.test(text)) return 'Sorry, I cannot do that.';
  return /dumbbell|weights|shoulder/.test(text) ? weights : good;
}

/* ---- Rain radar stand-in: a tiny PNG writer, so the radar card and the "rain near you" reading can be exercised ---- */
const zlib = require('zlib');
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function png(pixel) {           // pixel(i, j) -> [r, g, b, a]
  const N = 256, raw = Buffer.alloc(N * (N * 4 + 1));
  for (let j = 0; j < N; j++) { raw[j * (N * 4 + 1)] = 0; for (let i = 0; i < N; i++) { const p = pixel(i, j), o = j * (N * 4 + 1) + 1 + i * 4; raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2]; raw[o + 3] = p[3]; } }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(N, 0); head.writeUInt32BE(N, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const HOME = { lat: 51.4779, lon: 0.0015 };
const radarKind = sc.radar || (scenario === 'wet' ? 'here' : (scenario === 'ride' || scenario === 'tired' ? 'clear' : 'near'));
const stamp = Math.floor(Date.now() / 600000) * 600;
const radarFrames = [0, 1, 2, 3, 4, 5].map(k => ({ time: stamp - (5 - k) * 600, path: '/v2/radar/frame' + k }));
function radarTile(k, z, x, y) {
  const n = 2 ** z, rad = HOME.lat * Math.PI / 180, gx = (HOME.lon + 180) / 360 * n * 256, gy = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n * 256;
  const blobs = [[gx - 150 - (5 - k) * 9, gy - 40, 46], [gx + 90 - (5 - k) * 6, gy + 80, 22]];     // rain bands drifting east
  if (radarKind === 'here') blobs.push([gx - (5 - k) * 3, gy, 12]);
  if (radarKind === 'near') blobs.push([gx - 14 - (5 - k) * 8, gy + 1, 6]);                        // about 21 km to the west in the newest picture
  if (radarKind === 'clear') blobs.length = 0;
  return png((i, j) => {
    const X = x * 256 + i, Y = y * 256 + j;
    for (const b of blobs) { const d = Math.hypot(X - b[0], Y - b[1]); if (d <= b[2]) return d < b[2] * 0.45 ? [0, 105, 205, 255] : [120, 190, 235, 210]; }
    return [0, 0, 0, 0];
  });
}
const mapTile = (labels, x, y) => png((i, j) => labels ? ((i % 128 === 40 && j % 128 > 60 && j % 128 < 66) ? [70, 70, 70, 255] : [0, 0, 0, 0]) : (((i + x * 256) * 0.6 + (j + y * 256)) % 190 < 3 ? [198, 202, 204, 255] : (((x + y) % 2) ? [229, 231, 232, 255] : [221, 224, 226, 255])));

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname, auth = req.headers.authorization || '';
  log.push(req.method + ' ' + p);
  const send = (code, body, headers) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, headers || {})); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    if (p === '/__log') return send(200, log);
    if (p === '/public/weather-maps.json') return radarKind === 'down' ? send(503, {}) : send(200, { version: '2.0', generated: stamp, host: 'https://tilecache.rainviewer.com', radar: { past: radarFrames, nowcast: [] } });
    const rt = p.match(/^\/v2\/radar\/frame(\d)\/256\/(\d+)\/(\d+)\/(\d+)\/2\/1_1\.png$/);
    if (rt) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(radarTile(+rt[1], +rt[2], +rt[3], +rt[4])); }
    const mt = p.match(/World_Light_Gray_(Base|Reference)\/MapServer\/tile\/(\d+)\/(\d+)\/(\d+)$/);
    if (mt) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(mapTile(mt[1] === 'Reference', +mt[4], +mt[3])); }
    if (p.endsWith('/personal-api-key/token')) return auth === 'ApiKey good-garmin-key-1234567890' ? send(200, jwt(), { 'Content-Type': 'text/plain' }) : send(401, { message: 'invalid' });
    if (p === '/v1/forecast') {
      const base = fx.forecast(today, sc.days.concat([sc.days[sc.days.length - 1]]), sc.past), models = (u.searchParams.get('models') || '').split(',').filter(Boolean);
      if (!models.length || sc.noBlend) return sc.noBlend && models.length ? send(400, { error: true, reason: 'Cannot initialize model' }) : send(200, base);
      const H = base.hourly, multi = { hourly: { time: H.time }, daily: { time: base.daily.time }, current: base.current, timezone: base.timezone };
      models.forEach((m, k) => {
        const dt = [0, 0.8, -0.6, 1.4, -0.3][k % 5];
        Object.keys(H).forEach(v => { if (v !== 'time') multi.hourly[v + '_' + m] = H[v].map((x, i) => (v === 'temperature_2m' || v === 'apparent_temperature') ? Math.round((x + dt) * 10) / 10 : (v === 'precipitation' && k === 3 && sc.split && Math.floor(i / 24) === 5 ? 0.4 : x)); });
        if (k === 4) Object.keys(H).forEach(v => { if (v !== 'time') multi.hourly[v + '_' + m] = multi.hourly[v + '_' + m].map((x, i) => i > 150 ? null : x); });
        multi.daily['sunrise_' + m] = base.daily.sunrise; multi.daily['sunset_' + m] = base.daily.sunset;
      });
      return send(200, multi);
    }
    if (p === '/v1beta/models' && req.method === 'GET') return req.headers['x-goog-api-key'] === 'good-gemini-key-1234567890' ? send(200, { models: [{ name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3-pro', supportedGenerationMethods: ['generateContent'] }] }) : send(403, { error: { message: 'API key not valid.' } });
    if (p.startsWith('/v1beta/models/') && req.method === 'POST') {
      if (req.headers['x-goog-api-key'] !== 'good-gemini-key-1234567890') return send(403, { error: { message: 'API key not valid.' } });
      const out = /His request:/.test(body) ? customReply(body) : note;
      return send(200, { candidates: [{ content: { parts: [{ text: typeof out === 'string' ? out : '```json\n' + JSON.stringify(out) + '\n```' }] } }] });
    }
    if (p === '/v1/models') return auth === 'Bearer good-openai-key-1234567890' ? send(200, { data: [{ id: 'gpt-5.5' }, { id: 'gpt-5.5-mini' }] }) : send(401, { error: { message: 'Incorrect API key provided.' } });
    if (p === '/v1/responses') return auth === 'Bearer good-openai-key-1234567890' ? send(200, { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(note) }] }] }) : send(401, { error: { message: 'Incorrect API key provided.' } });
    if (p.startsWith('/api/v1/athlete/0')) { // Intervals.icu stand-in: Basic auth, user name API_KEY
      const good = 'Basic ' + Buffer.from('API_KEY:good-intervals-key-1234567890').toString('base64');
      if (auth !== good) return send(401, { status: 401, error: 'Unauthorized', message: 'Invalid API key' });
      if (p === '/api/v1/athlete/0' && req.method === 'GET') return send(200, { id: 'i12345', name: 'Test Athlete', icu_garmin_upload_workouts: sc.noUpload ? false : true, icu_garmin_training: true });
      if (p === '/api/v1/athlete/0/events' && req.method === 'GET') return send(200, events.filter(e => e.start_date_local.slice(0, 10) >= u.searchParams.get('oldest') && e.start_date_local.slice(0, 10) <= u.searchParams.get('newest')));
      if (p === '/api/v1/athlete/0/events' && req.method === 'POST') {
        if (sc.pushFail) return send(422, { status: 422, error: 'Unprocessable Entity', message: 'Workout text could not be parsed' });
        const e = Object.assign(JSON.parse(body), { id: 9000 + events.length + 1, uid: 'uid-' + events.length, calendar_id: 1, push_errors: [] });
        events.push(e); return send(200, e);
      }
      const m = p.match(/^\/api\/v1\/athlete\/0\/events\/(\d+)$/);
      if (m) {
        const i = events.findIndex(e => e.id === Number(m[1]));
        if (i < 0) return send(404, { status: 404, error: 'Not Found' });
        if (req.method === 'PUT') { events[i] = Object.assign(events[i], JSON.parse(body), { updatedCount: (events[i].updatedCount || 0) + 1 }); return send(200, events[i]); }
        if (req.method === 'DELETE') { events.splice(i, 1); return send(200, {}); }
      }
      return send(404, {});
    }
    if (p === '/__events') return send(200, events);
    if (!auth.startsWith('Bearer e30.')) return send(401, {});
    if (sc.limit) return send(429, {}, { 'Retry-After': '600' });
    if (sc.broken && /sleep|hrv/.test(p)) return send(500, {});
    if (p.endsWith('/userprofile/settings')) return send(200, { id: 1 });
    if (p.includes('/activities/search/')) return send(200, G.activities);
    if (p.endsWith('/usersummary/daily')) return send(200, G.today);
    if (p.endsWith('/dailySleep')) return send(200, G.sleep);
    if (p.endsWith('/dailySleepSummariesByDate')) return send(200, G.sleepRange);
    if (p.includes('/hrv/daily/')) return send(200, G.hrv);
    if (p.includes('/bodyBattery/')) return send(200, G.battery);
    if (p.includes('/food/logs/')) return send(200, G.nutrition);
    if (p.endsWith('/v2/dailysummaries')) return send(200, G.summaries);
    if (p.includes('/maxmet/')) return send(200, G.vo2);
    if (p.includes('/heartRateZones')) return send(200, G.zones);
    if (p.includes('/weight/range/')) return send(404, {});
    send(404, {});
  });
}).listen(port, '127.0.0.1', () => console.log('mock on ' + port + ' scenario ' + scenario));
