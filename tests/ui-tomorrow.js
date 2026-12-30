await window.Coach._ready;
const wait = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 80; i++) { const s = window.Coach._state; if (s.plan && !s.busy && !s.aiBusy && s.ai.status !== 'loading' && !s.cal.syncing) break; await wait(250); }
await wait(400);
document.querySelector('[data-testid=button-graph-tomorrow]').click(); await wait(300);
document.querySelector('[data-testid=card-day]').scrollIntoView();
const s = window.Coach._state, p = s.plan;
return JSON.stringify({ target: p && p.target, top: p && p.top.map(o => o.id + (o.window ? '@' + IC.util.hhmm(o.window.start) : '')), week7: p && p.week7.map(e => e.pick ? e.pick.id + (e.pick.window ? '@' + IC.util.hhmm(e.pick.window.start) : '') : '-').join(' '), ready: p && [p.readiness.score, p.readiness.level], garmin: s.garminState.status, ai: s.ai.status, aiErr: s.ai.error, out: p && p.notToday.map(o => o.id + ':' + o.reason), models: p && p.wxModels.length, now: p && p.nowWx, cal: s.cal.status, sync: s.cal.sync, busy: s.busyMap, h: document.documentElement.scrollHeight });
