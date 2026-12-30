await window.Coach._ready;
const wait = ms => new Promise(r => setTimeout(r, ms));
const q = s => document.querySelector(s), tid = id => q('[data-testid="' + id + '"]'), txt = id => tid(id) ? tid(id).textContent : null;
for (let i = 0; i < 80; i++) { const s = window.Coach._state; if (s.plan && !s.busy && !s.aiBusy && s.ai.status !== 'loading' && !s.cal.syncing) break; await wait(250); }
for (let i = 0; i < 60; i++) { const r = IC.radar._state; if (!r.busy && (r.at || r.msg)) break; await wait(250); }
await wait(500);
const S = window.Coach._state, p = S.plan, R = IC.radar._state, out = {};
out.rain = [txt('text-rain'), txt('text-rain-sub'), txt('text-rain-radar')];
out.brief = [txt('text-headline'), txt('text-summary'), txt('text-watch')];
out.agree = txt('text-agreement');
out.models = tid('table-models') ? [...tid('table-models').querySelectorAll('tbody tr')].map(r => r.textContent) : null;
out.chips = [txt('chip-now-temp'), txt('chip-now-feels'), txt('chip-now-wind')];
out.strip = [...document.querySelectorAll('.wx7-d')].map(b => b.querySelector('.wx7-n').textContent + ':' + b.querySelector('.wx7-m').textContent);
out.radar = { frames: R.frames.length, loaded: R.frames.filter(f => f.layer).length, time: txt('text-radar-time'), msg: R.msg, obs: R.obs, base: q('.rl-base').children.length, labels: q('.rl-labels').children.length, mounted: !!q('#radar-host .radar') };
// pick another day in the strip
const third = document.querySelectorAll('.wx7-d')[3]; third.click(); await wait(150);
out.dayPicked = [txt('text-graph-day'), txt('text-agreement'), !!q('.g-band'), !!tid('chip-now-temp')];
out.radarStillMounted = !!q('#radar-host .radar');
tid('button-graph-today').click(); await wait(100);
tid('rain-more').open = true; await wait(100);
out.rainRows = [...document.querySelectorAll('[data-testid="list-rain"] .kv')].map(r => r.textContent);
tid('card-weather').scrollIntoView();
return JSON.stringify(out);
