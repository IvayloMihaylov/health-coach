await window.Coach._ready;
for (let i = 0; i < 60; i++) { const s = window.Coach._state; if (s.plan && !s.busy && !s.aiBusy) break; await new Promise(r => setTimeout(r, 250)); }
window.Coach._settingsTab(window.__tab || 'keys');
await new Promise(r => setTimeout(r, 1200));
return document.querySelector('#settings-body').innerText.length;
