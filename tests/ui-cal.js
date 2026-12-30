const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, n = 80) => { for (let i = 0; i < n; i++) { if (fn()) return true; await wait(150); } return false; };
const C = window.Coach, S = C._state, q = s => document.querySelector(s), out = {}, N = m => window.webkit.messageHandlers.native.postMessage(m);
await C._ready; await until(() => S.plan && !S.busy);
out.start = S.cal.status + '/' + q('[data-testid=status-calendar]').innerText.replace(/\s+/g, ' ').slice(0, 60);
q('[data-testid=button-add-calendar]').click(); await wait(200);
out.tab = q('.tab[aria-selected=true]').textContent + ' | ' + !!q('[data-testid=button-cal-connect]');
q('[data-testid=button-cal-connect]').click();
await until(() => q('[data-testid=select-calendar]'));
out.options = [...q('[data-testid=select-calendar]').options].map(o => o.textContent).join(' | ');
const sel = q('[data-testid=select-calendar]'); sel.value = 'g-work'; sel.dispatchEvent(new Event('change', { bubbles: true }));
const av = q('input[data-id="x-main"]'); av.checked = true; av.dispatchEvent(new Event('change', { bubbles: true }));
await N({ op: 'cal.apply', id: 'x-main', create: [], update: [], remove: [] });
q('[data-testid=button-save-settings]').click();
await until(() => /Calendar updated|could not/i.test((q('#cal-msg') || {}).textContent || ''));
out.saved = q('#cal-msg').textContent;
out.sync1 = JSON.stringify([S.cal.sync.created, S.cal.sync.updated, S.cal.sync.removed, S.cal.sync.plans, S.cal.sync.acts]);
// a second sync changes nothing
q('[data-testid=button-cal-sync-settings]').click(); await until(() => /Done:/.test(q('#cal-msg').textContent));
out.sync2 = q('#cal-msg').textContent;
// the plan changes (feel tired) -> events are updated or removed, not duplicated
C._closeSettings(); q('[data-testid=button-feel-tired]').click(); await wait(300); await until(() => !S.cal.syncing); await wait(300);
out.afterTired = S.plan.week7.map(e => e.pick ? e.pick.id : '-').join(',') + ' ' + JSON.stringify([S.cal.sync.created, S.cal.sync.updated, S.cal.sync.removed]);
const ev = await N({ op: 'cal.events', id: 'g-work', from: '2026-01-01T00:00', to: '2027-12-31T00:00' });
out.inCalendar = ev.events.length + ' events, keys unique: ' + (new Set(ev.events.map(e => IC.calendar.readTag(e.notes).key)).size === ev.events.length);
out.screen = q('[data-testid=status-calendar]').innerText.replace(/\s+/g, ' ');
// calendar file
C._settingsTab('cal'); await wait(300);
q('[data-testid=button-cal-ics]').click(); await until(() => /Saved as/.test(q('#cal-msg').textContent));
out.ics = q('#cal-msg').textContent;
if (window.__keep) { window.scrollTo(0, 0); return JSON.stringify(out, null, 1); }
q('[data-testid=button-cal-clear]').click(); await wait(200); out.confirm = q('[data-testid=button-cal-clear]').textContent;
q('[data-testid=button-cal-clear]').click(); await until(() => /removed/.test(q('#cal-msg').textContent));
out.cleared = q('#cal-msg').textContent;
const ev2 = await N({ op: 'cal.events', id: 'g-work', from: '2026-01-01T00:00', to: '2027-12-31T00:00' });
out.left = ev2.events.length + ' / enabled ' + S.settings.calendar.enabled;
return JSON.stringify(out, null, 1);
