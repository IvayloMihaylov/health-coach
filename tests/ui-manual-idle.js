// Manual mode (the default): opening the app must fetch nothing. Run with MANUAL=1.
await window.Coach._ready;
const wait = ms => new Promise(r => setTimeout(r, ms));
await wait(3500);
window.Coach.tick('test'); await wait(500);
const s = window.Coach._state;
return JSON.stringify({ manual: s.manual, plan: !!s.plan, stale: s.stale, card: !!document.querySelector('[data-testid=card-need-update]'), updated: document.getElementById('updated').textContent, button: document.getElementById('btn-refresh').innerText.trim() });
