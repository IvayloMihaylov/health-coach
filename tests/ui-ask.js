await window.Coach._ready;
const wait = ms => new Promise(r => setTimeout(r, ms));
const q = s => document.querySelector(s), tid = id => q('[data-testid="' + id + '"]'), txt = id => tid(id) ? tid(id).textContent : null;
for (let i = 0; i < 80; i++) { const s = window.Coach._state; if (s.plan && !s.busy && !s.aiBusy && s.ai.status !== 'loading' && !s.cal.syncing) break; await wait(250); }
await wait(400);
const S = window.Coach._state, out = { ai: S.ai.status, ivKey: !!(S.keys.intervals && S.keys.intervals.set), ideas: [...document.querySelectorAll('.idea')].map(b => b.textContent) };
async function ask(text, viaEnter) {
  const box = tid('input-ask'); box.focus(); box.value = text; box.dispatchEvent(new Event('input', { bubbles: true }));
  if (viaEnter) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); else tid('button-ask').click();
  await wait(60);
  const during = { status: S.ask.status, wait: txt('status-ask') };
  for (let i = 0; i < 100; i++) { if (S.ask.status !== 'working') break; await wait(150); }
  const r = S.ask.result, key = r && r.ok ? IC.custom.key(r) : null;
  for (let i = 0; i < 40 && key; i++) { const st = S.send[key]; if (!st || st.status !== 'sending') break; await wait(150); }
  await wait(100);
  return { during, status: S.ask.status, error: S.ask.error || undefined, title: txt('text-ask-title'), source: r && r.source, sport: r && r.sport, minutes: r && r.minutes, date: r && r.date, fallback: r && r.fallback, notes: txt('list-ask-notes'),
    steps: tid('steps-custom') ? tid('steps-custom').querySelectorAll('.ws').length : 0, sendStatus: txt('status-send-custom'), sendBtn: tid('button-send-custom') ? tid('button-send-custom').textContent : null, boxAfter: tid('input-ask').value, text: r && r.text };
}
out.a1 = await ask('40 min treadmill run with some tempo', true);
// typing survives a redraw
const box = tid('input-ask'); box.focus(); box.value = 'half typed'; box.dispatchEvent(new Event('input', { bubbles: true })); box.setSelectionRange(4, 4);
window.Coach.tick('test'); tid('button-graph-tomorrow').click(); await wait(150);
out.typing = { value: tid('input-ask').value, focused: document.activeElement === tid('input-ask'), caret: tid('input-ask').selectionStart };
out.a2 = await ask('retrytest 40 min run');
out.a3 = await ask('badtest hard run 30 minutes');
out.a4 = await ask('nonetest 1 km swim');
out.a5 = await ask('40 min dumbbells for shoulders and chest');
out.a6 = await ask('garbletest easy row 25 min tomorrow');
if (!out.ivKey) { tid('button-send-custom').click(); await wait(200); out.noKey = { settingsOpen: !q('#settings').hidden, msg: q('#keymsg-intervals') ? q('#keymsg-intervals').textContent : null }; window.Coach._closeSettings(); }
out.sentKeys = Object.keys(S.sent); out.recent = S.ask.recent;
out.a7 = await ask('x');
out.a5b = await ask('40 min dumbbells for shoulders and chest');
tid('card-ask').scrollIntoView();
return JSON.stringify(out);
