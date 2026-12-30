await window.Coach._ready;
const wait = ms => new Promise(r => setTimeout(r, ms));
const q = s => document.querySelector(s), tid = id => q('[data-testid="' + id + '"]');
for (let i = 0; i < 80; i++) { const s = window.Coach._state; if (s.plan && !s.busy && !s.aiBusy && s.ai.status !== 'loading' && !s.cal.syncing) break; await wait(250); }
await wait(400);
const S = window.Coach._state, p = S.plan, out = { top: p.top.map(o => o.id), hasKey: !!(S.keys.intervals && S.keys.intervals.set) };
const first = p.top.find(o => o.id !== 'rest');
out.first = first.id;
out.stepsShown = tid('steps-' + first.id) ? tid('steps-' + first.id).querySelectorAll('.ws').length : 0;
out.source = tid('send-' + first.id).querySelector('.note').textContent.slice(0, 60);
tid('button-send-' + first.id).click();
await wait(150);
out.afterClick = { settingsOpen: !q('#settings').hidden, keyMsg: q('#keymsg-intervals') ? q('#keymsg-intervals').textContent : null, sending: !!(S.send[p.target.date + '-' + first.id]) };
if (out.hasKey) {
  for (let i = 0; i < 40; i++) { const st = S.send[p.target.date + '-' + first.id]; if (!st || st.status !== 'sending') break; await wait(150); }
  out.status1 = tid('status-send-' + first.id) ? tid('status-send-' + first.id).textContent : null;
  out.sent1 = S.sent[p.target.date + '-' + first.id] || null;
  // press again: must update, not add a second copy
  tid('button-send-' + first.id).click();
  for (let i = 0; i < 40; i++) { await wait(150); const st = S.send[p.target.date + '-' + first.id]; if (!st) break; }
  out.sent2 = S.sent[p.target.date + '-' + first.id] || null;
  // an alternative: open it and send
  const alt = p.top.slice(1).find(o => o.id !== 'rest');
  if (alt) {
    const card = tid('send-' + alt.id).closest('details'); card.open = true; await wait(100);
    tid('button-send-' + alt.id).click();
    for (let i = 0; i < 40; i++) { await wait(150); const st = S.send[p.target.date + '-' + alt.id]; if (!st || st.status !== 'sending') break; }
    out.alt = { id: alt.id, status: tid('status-send-' + alt.id) ? tid('status-send-' + alt.id).textContent.slice(0, 90) : null, err: (S.send[p.target.date + '-' + alt.id] || {}).error || null };
  }
  tid('send-' + first.id).scrollIntoView();
} else {
  // add the key in Settings, test it, close, send
  q('#key-intervals').value = 'good-intervals-key-1234567890';
  tid('button-key-save-intervals').click();
  for (let i = 0; i < 40; i++) { await wait(150); if (/Connected|answered|not/.test(q('#keymsg-intervals').textContent)) break; }
  out.keyMsgAfterSave = q('#keymsg-intervals').textContent;
  out.testLabel = tid('button-key-test-intervals').textContent;
}
return JSON.stringify(out);
