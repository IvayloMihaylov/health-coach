/* Health Coach - the Settings and Help panels (HTML only; app.js handles the clicks). */
var IC = (typeof IC !== 'undefined') ? IC : {};
IC.panels = (function () {
  'use strict';
  var U = IC.util, esc = U.esc;

  var LINKS = {
    garmin: 'https://connect.garmin.com/app/settings/personalApiToken',
    gemini: 'https://aistudio.google.com/apikey',
    openai: 'https://platform.openai.com/api-keys',
    intervals: 'https://intervals.icu/settings'
  };

  function field(label, path, value, o) {
    o = o || {};
    var id = 'f-' + path.replace(/\./g, '-');
    var input = '<input id="' + id + '" data-path="' + path + '" data-type="' + (o.type || 'text') + '" type="' + (o.type === 'number' ? 'number' : (o.type === 'time' ? 'time' : 'text')) + '"' +
      (o.min != null ? ' min="' + o.min + '"' : '') + (o.max != null ? ' max="' + o.max + '"' : '') + (o.step != null ? ' step="' + o.step + '"' : '') +
      ' value="' + esc(value == null ? '' : value) + '" data-testid="input-' + id.slice(2) + '">';
    return '<div class="field' + (o.wide ? ' wide' : '') + '"><label for="' + id + '">' + esc(label) + '</label><div class="field-in">' + input + (o.unit ? '<span class="unit">' + esc(o.unit) + '</span>' : '') + '</div>' +
      (o.hint ? '<p class="hint">' + esc(o.hint) + '</p>' : '') + '</div>';
  }
  function area(label, path, value, hint, rows) {
    var id = 'f-' + path.replace(/\./g, '-');
    return '<div class="field wide"><label for="' + id + '">' + esc(label) + '</label><textarea id="' + id + '" data-path="' + path + '" data-type="text" rows="' + (rows || 4) + '" data-testid="input-' + id.slice(2) + '">' + esc(value || '') + '</textarea>' +
      (hint ? '<p class="hint">' + esc(hint) + '</p>' : '') + '</div>';
  }
  function select(label, path, value, options, hint) {
    var id = 'f-' + path.replace(/\./g, '-');
    return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><select id="' + id + '" data-path="' + path + '" data-type="text" data-testid="select-' + id.slice(2) + '">' +
      options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>' +
      (hint ? '<p class="hint">' + esc(hint) + '</p>' : '') + '</div>';
  }
  function check(label, path, value, hint) {
    var id = 'f-' + path.replace(/\./g, '-');
    return '<div class="field wide check"><label for="' + id + '"><input id="' + id + '" type="checkbox" data-path="' + path + '" data-type="bool"' + (value ? ' checked' : '') + '> ' + esc(label) + '</label>' + (hint ? '<p class="hint">' + esc(hint) + '</p>' : '') + '</div>';
  }

  function keyRow(name, title, what, st, msg, testLabel) {
    st = st || {};
    var status = st.set ? '<span class="badge good">Saved' + (st.hint ? ' \u00b7 ends \u2026' + esc(st.hint) : '') + '</span>' : '<span class="badge">Not set</span>';
    return '<div class="keyrow" data-key="' + name + '"><div class="keyrow-head"><h4>' + esc(title) + '</h4>' + status + '</div>' +
      '<p class="hint">' + what + ' <button type="button" class="link" data-act="open" data-url="' + LINKS[name] + '">Where do I get this?</button></p>' +
      '<div class="keyrow-in"><input type="password" autocomplete="off" spellcheck="false" id="key-' + name + '" placeholder="' + (st.set ? 'Paste a new key to replace the saved one' : 'Paste the key here') + '" aria-label="' + esc(title) + '" data-testid="input-key-' + name + '">' +
      '<button type="button" class="btn" data-act="key-save" data-name="' + name + '" data-testid="button-key-save-' + name + '">Save key</button>' +
      '<button type="button" class="btn" data-act="key-test" data-name="' + name + '"' + (st.set ? '' : ' disabled') + ' data-testid="button-key-test-' + name + '">' + esc(testLabel || 'Test') + '</button>' +
      '<button type="button" class="btn ghost" data-act="key-remove" data-name="' + name + '"' + (st.set ? '' : ' disabled') + '>Remove</button></div>' +
      '<p class="keymsg ' + (msg ? msg.kind : '') + '" id="keymsg-' + name + '" role="status">' + (msg ? esc(msg.text) : '') + '</p></div>';
  }

  function modelOptions(list, current) {
    var opts = [['auto', 'Automatic (recommended)']];
    (list || []).forEach(function (m) { opts.push([m, m]); });
    if (current && current !== 'auto' && (list || []).indexOf(current) < 0) opts.push([current, current]);
    return opts;
  }

  function tabKeys(d, X) {
    var k = X.keys || {};
    var h = X.nas
      ? '<p class="lead">Paste each key once. Keys are kept on the NAS, in a folder the web server refuses to show, and are used by every device that opens this page. No page is ever given a key back, and keys are never in the backup file.</p>'
      : '<p class="lead">Paste each key once. Keys are kept in this Mac\u2019s Keychain' + (k.storage === 'file' ? ' (test mode: a local file)' : '') + ', never in the backup file.</p>';
    h += keyRow('garmin', 'Garmin Personal API key', 'Needed for your sleep, HRV, Body Battery and activities. In Garmin Connect: Settings, then Personal API. Garmin keys expire after the period you pick, up to 1 year.', k.garmin, X.msg.garmin);
    h += keyRow('gemini', 'Google Gemini API key', 'Optional. Lets the coach write a review of your numbers.', k.gemini, X.msg.gemini);
    h += keyRow('openai', 'OpenAI API key', 'Optional. Used instead of Gemini, or as a backup if Gemini fails.', k.openai, X.msg.openai);
    h += '<h4 class="group">Send workouts to your Garmin watch</h4>';
    h += keyRow('intervals', 'Intervals.icu API key', 'Optional. Garmin\u2019s own key can only read, so the \u201cSend to Garmin\u201d button goes through Intervals.icu, which passes planned workouts on to Garmin Connect. ' +
      'In Intervals.icu: Settings, then Developer Settings, then API key. On the same page, connect Garmin and tick \u201cUpload planned workouts\u201d. Nothing is sent until you press the button.', k.intervals, X.msg.intervals, 'Test Intervals.icu Connection');
    h += '<h4 class="group">AI coach</h4><div class="grid">';
    h += select('Which AI writes the review', 'ai.provider', d.ai.provider, [['auto', 'Automatic: Gemini first, then OpenAI'], ['gemini', 'Gemini only'], ['openai', 'OpenAI only'], ['off', 'Off: no AI']]);
    h += '<div class="field"></div>';
    h += select('Gemini model', 'ai.geminiModel', d.ai.geminiModel, modelOptions(X.models.gemini, d.ai.geminiModel), 'Automatic follows Google\u2019s current Flash model, so it keeps working when models are retired.');
    h += select('OpenAI model', 'ai.openaiModel', d.ai.openaiModel, modelOptions(X.models.openai, d.ai.openaiModel), 'Automatic picks a current model from your account.');
    h += '</div><p class="privacy">Privacy: with an AI key saved, a summary of your day (recovery numbers, last 7 days of activities, weather, the three sessions, your notes) is sent to Google or OpenAI to write the review. No name, email or location coordinates are sent. With no AI key, nothing leaves ' + (X.nas ? 'your home network' : 'this Mac') + ' except the weather and Garmin requests.</p>';
    return h;
  }

  function tabCal(d, X) {
    var c = X.cal || {}, cal = d.calendar || {}, lists = c.calendars || [], h = '';
    h += '<p class="lead">Put your planned workouts for the next 7 days, and the workouts Garmin has recorded, into your calendar. Calendars from the Google, iCloud and work accounts set up on this Mac all appear here, so the events show up on your phone too.</p>';
    if (c.status !== 'granted') {
      if (c.status === 'denied' || c.status === 'restricted' || c.status === 'writeOnly') {
        h += '<div class="keyrow"><div class="keyrow-head"><h4>Calendar access is switched off</h4><span class="badge low">Not allowed</span></div>' +
          '<p class="hint">In System Settings, open Privacy &amp; Security, then Calendars, and set Health Coach to Full Access. Then come back and press Check again.</p>' +
          '<div class="keyrow-in"><button type="button" class="btn" data-act="pane" data-which="calendarPrivacy">Open Calendar privacy settings</button><button type="button" class="btn" data-act="cal-connect">Check again</button></div></div>';
      } else {
        h += '<div class="keyrow"><div class="keyrow-head"><h4>Connect your calendar</h4><span class="badge">Not connected</span></div>' +
          '<ol class="steps-plain"><li>Press the button below.</li><li>macOS asks once whether Health Coach may use your calendars. Choose <b>Allow Full Access</b>.</li><li>Pick the calendar to use, then press Save changes.</li></ol>' +
          '<div class="keyrow-in"><button type="button" class="btn primary" data-act="cal-connect" data-testid="button-cal-connect">Connect my calendar</button></div>' +
          '<p class="hint">Nothing is added until you pick a calendar and save. The app only ever changes events it created itself.</p></div>';
      }
      h += '<p class="keymsg" id="cal-msg" role="status">' + esc(X.calMsg || '') + '</p>';
      h += '<h4 class="group">Prefer a file?</h4><p class="hint block">Save the plan and past workouts as a calendar file (.ics), then import it in Google Calendar under Settings, Import &amp; export. A file is a one-off copy: it does not update itself.</p>' +
        '<div class="btn-row"><button type="button" class="btn" data-act="cal-ics" data-testid="button-cal-ics">Save as calendar file\u2026</button></div>';
      return h;
    }
    var writable = lists.filter(function (x) { return x.writable; });
    var opts = [['', 'Choose a calendar\u2026']].concat(writable.map(function (x) { return [x.id, (x.account ? x.account + ' \u2013 ' : '') + x.title]; }));
    if (cal.id && !writable.some(function (x) { return x.id === cal.id; })) opts.push([cal.id, (cal.name || 'Saved calendar') + ' (not found on this Mac)']);
    h += '<h4 class="group first">Where workouts go</h4><div class="grid">';
    h += '<div class="field wide"><label for="f-calendar-id">Add workouts to this calendar</label><select id="f-calendar-id" data-path="calendar.id" data-type="text" data-testid="select-calendar">' +
      opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === (cal.id || '') ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>' +
      '<p class="hint">Tip: make a calendar called \u201cWorkouts\u201d in Google Calendar first, so sessions sit apart from your appointments. It shows up here a minute or two later. <button type="button" class="link" data-act="open" data-url="https://calendar.google.com/calendar/u/0/r/settings/createcalendar">Create one in Google Calendar</button></p></div>';
    h += check('Planned workouts for the next 7 days', 'calendar.plan', cal.plan !== false, 'They move or change by themselves when the forecast or your recovery changes.');
    h += check('Workouts I have done (from Garmin)', 'calendar.past', cal.past !== false, 'The last 30 days to begin with, then every new workout as it syncs. These are never removed.');
    h += check('Include recorded walks', 'calendar.walks', !!cal.walks);
    h += '</div>';
    h += '<h4 class="group">Plan around my appointments</h4><p class="hint block">Tick the calendars the coach should keep clear of. No session is planned on top of an event in them. All-day events and events marked \u201cfree\u201d are ignored, and nothing in these calendars is changed.</p><div class="cal-list">' +
      lists.map(function (x) {
        return '<label><input type="checkbox" data-act-change="avoid" data-id="' + esc(x.id) + '"' + ((cal.avoid || []).indexOf(x.id) > -1 ? ' checked' : '') + '> ' + esc(x.title) + ' <span class="muted">' + esc(x.account || '') + '</span></label>';
      }).join('') + '</div>';
    h += '<p class="hint">A calendar is missing? <button type="button" class="link" data-act="pane" data-which="accounts">Add the account in System Settings, Internet Accounts</button>, with Calendars ticked.</p>';
    h += '<h4 class="group">Now</h4><div class="btn-row"><button type="button" class="btn" data-act="cal-sync" data-testid="button-cal-sync-settings"' + (cal.enabled && cal.id ? '' : ' disabled') + '>Sync now</button>' +
      '<button type="button" class="btn" data-act="cal-ics" data-testid="button-cal-ics">Save as calendar file\u2026</button>' +
      '<button type="button" class="btn ghost" data-act="cal-clear" data-testid="button-cal-clear"' + (cal.id ? '' : ' disabled') + '>' + (X.calConfirm ? 'Yes, remove them all' : 'Remove Health Coach\u2019s events') + '</button></div>';
    h += '<p class="keymsg ' + (X.calMsgKind || '') + '" id="cal-msg" role="status">' + esc(X.calMsg || '') + '</p>';
    return h;
  }

  /* The same tab when the app is served by the NAS: workouts go out as a calendar feed, appointments come in by address. */
  function tabCalNas(d, X) {
    var c = X.cal || {}, cal = d.calendar || {}, lists = (c.calendars || []).filter(function (x) { return x.kind === 'address'; }), h = '';
    var on = cal.id === 'nas-feed', web = String(X.feedUrl || '').replace(/^https?:/i, 'webcal:');
    h += '<p class="lead">The NAS publishes your planned workouts for the next 7 days, and the workouts Garmin has recorded, as a calendar feed. Subscribe once on each phone, tablet or computer and they appear in its calendar.</p>';
    h += '<h4 class="group first">Your workouts as a calendar</h4><div class="grid">';
    h += '<div class="field wide check"><label for="feed-toggle"><input id="feed-toggle" type="checkbox" data-act-change="feed"' + (on ? ' checked' : '') + ' data-testid="toggle-feed"> Publish my workouts as a calendar feed</label></div>';
    h += '<div class="field wide"><label for="feed-url">Feed address</label><div class="keyrow-in"><input type="text" id="feed-url" readonly value="' + esc(X.feedUrl || '') + '" data-testid="input-feed-url">' +
      '<button type="button" class="btn" data-act="cal-copy" data-testid="button-feed-copy">Copy</button>' +
      '<button type="button" class="btn" data-act="open" data-url="' + esc(web) + '" data-testid="button-feed-subscribe">Subscribe on this device</button></div>' +
      '<p class="hint"><b>iPhone or iPad:</b> press Subscribe on that device, or Settings, Apps, Calendar, Calendar Accounts, Add Account, Other, Add Subscribed Calendar. <b>Mac:</b> Calendar, File, New Calendar Subscription. ' +
      'A device collects updates while it is on your home network; what it already has stays visible when you are out. Google Calendar on the web cannot reach an address inside your home, so subscribe in the calendar app on the device.</p></div>';
    h += check('Planned workouts for the next 7 days', 'calendar.plan', cal.plan !== false, 'They move or change by themselves when the forecast or your recovery changes.');
    h += check('Workouts I have done (from Garmin)', 'calendar.past', cal.past !== false, 'The last 30 days to begin with, then every new workout as it syncs. These are never removed.');
    h += check('Include recorded walks', 'calendar.walks', !!cal.walks);
    h += '</div><p class="hint block">The feed is brought up to date each time the app updates: when you press Update everything on any device, or every hour if \u201cUpdate by itself\u201d is on in the App tab.</p>';
    h += '<h4 class="group">Plan around my appointments</h4><p class="hint block">Add the calendars the coach should keep clear of. No session is planned on top of an event in a ticked calendar. All-day events and events marked \u201cfree\u201d are ignored, and nothing in these calendars is changed.</p>';
    if (lists.length) {
      h += '<div class="cal-list">' + lists.map(function (x) {
        return '<label><input type="checkbox" data-act-change="avoid" data-id="' + esc(x.id) + '"' + ((cal.avoid || []).indexOf(x.id) > -1 ? ' checked' : '') + '> ' + esc(x.title) + ' <span class="muted">' + esc(x.account || '') + '</span>' +
          (x.error ? ' <span class="badge low">not reachable</span>' : '') +
          ' <button type="button" class="link" data-act="cal-src-remove" data-id="' + esc(x.id) + '">Remove</button></label>';
      }).join('') + '</div>';
      if (lists.some(function (x) { return x.error; })) h += '<p class="hint">' + esc(lists.filter(function (x) { return x.error; }).map(function (x) { return x.title + ': ' + x.error; }).join(' ')) + '</p>';
    } else h += '<p class="hint block"><b>No calendars added yet</b>, so sessions are planned without looking at your appointments.</p>';
    h += '<div class="src-add"><input type="text" id="src-label" placeholder="Name, e.g. Work" aria-label="Name for this calendar" maxlength="60" data-testid="input-src-label">' +
      '<input type="password" autocomplete="off" spellcheck="false" id="src-url" placeholder="Paste the calendar\u2019s secret address (https://\u2026 .ics)" aria-label="Secret calendar address" data-testid="input-src-url">' +
      '<button type="button" class="btn" data-act="cal-src-add" data-testid="button-src-add">Add calendar</button></div>';
    h += '<p class="hint">Google Calendar: Settings, click the calendar, Integrate calendar, then copy \u201cSecret address in iCal format\u201d. iCloud: share the calendar as a Public Calendar and copy its link. ' +
      'The address is kept on the NAS and is never shown again. <button type="button" class="link" data-act="open" data-url="https://calendar.google.com/calendar/u/0/r/settings">Open Google Calendar settings</button></p>';
    if (c.dashboard) h += '<div class="btn-row"><button type="button" class="btn" data-act="cal-src-dash" data-testid="button-src-dash">Use the calendar from my Kindle dashboard</button></div>';
    h += '<h4 class="group">Now</h4><div class="btn-row"><button type="button" class="btn" data-act="cal-sync" data-testid="button-cal-sync-settings"' + (cal.enabled && cal.id ? '' : ' disabled') + '>Update the feed now</button>' +
      '<button type="button" class="btn" data-act="cal-ics" data-testid="button-cal-ics">Save as calendar file\u2026</button>' +
      '<button type="button" class="btn ghost" data-act="cal-clear" data-testid="button-cal-clear"' + (cal.id ? '' : ' disabled') + '>' + (X.calConfirm ? 'Yes, empty the feed' : 'Empty the feed and switch it off') + '</button></div>';
    h += '<p class="keymsg ' + (X.calMsgKind || '') + '" id="cal-msg" role="status">' + esc(X.calMsg || '') + '</p>';
    return h;
  }

  function tabRules(d, X) {
    var h = '<h4 class="group first">Every day</h4><div class="grid">';
    h += field('Dog walk starts', 'walk.start', d.walk.start, { type: 'time' });
    h += field('Dog walk ends', 'walk.end', d.walk.end, { type: 'time' });
    h += field('Earliest start', 'dayStart', d.dayStart, { type: 'time', hint: 'No session is planned before this.' });
    h += field('Finish every workout by', 'lastFinish', d.lastFinish, { type: 'time', hint: 'Nothing is suggested after this time.' });
    h += field('Gap around the dog walk', 'buffer', d.buffer, { type: 'number', min: 0, max: 120, step: 5, unit: 'min' });
    h += '</div><h4 class="group">Cycling</h4><div class="grid">';
    h += field('Coldest you will ride in', 'ride.minTemp', d.ride.minTemp, { type: 'number', min: -5, max: 20, step: 1, unit: '\u00b0C', hint: 'Uses the coldest point of the ride.' });
    h += field('Back before sunset by', 'ride.duskBuffer', d.ride.duskBuffer, { type: 'number', min: 0, max: 120, step: 5, unit: 'min' });
    h += field('Shortest ride', 'ride.minHours', d.ride.minHours, { type: 'number', min: 1, max: 6, step: 0.5, unit: 'hours' });
    h += field('Longest ride', 'ride.maxHours', d.ride.maxHours, { type: 'number', min: 1, max: 8, step: 0.5, unit: 'hours' });
    h += '</div><p class="hint block">Rides are always daylight only, and never in rain, on wet roads, or when frost or snow could make it slippery.</p>';
    h += '<h4 class="group">Other sessions</h4><div class="grid">';
    h += field('Treadmill run', 'minutes.run', d.minutes.run, { type: 'number', min: 15, max: 120, step: 5, unit: 'min' });
    h += field('Rowing', 'minutes.row', d.minutes.row, { type: 'number', min: 15, max: 120, step: 5, unit: 'min' });
    h += field('Weights', 'minutes.weights', d.minutes.weights, { type: 'number', min: 15, max: 120, step: 5, unit: 'min' });
    h += field('Yoga', 'minutes.yoga', d.minutes.yoga, { type: 'number', min: 15, max: 120, step: 5, unit: 'min' });
    h += '</div><h4 class="group">Variety</h4><div class="grid">';
    h += field('Same workout at most', 'maxPerWeek', d.maxPerWeek, { type: 'number', min: 1, max: 7, step: 1, unit: 'times in 7 days' });
    h += check('Never the same workout two days running', 'noBackToBack', d.noBackToBack);
    h += '</div>';
    void X;
    return h;
  }

  function tabYou(d, X) {
    var h = '<h4 class="group first">Where you train</h4>';
    h += '<p class="place-now">Forecast for <b id="place-name">' + esc(d.place.name) + '</b> <span class="muted">(' + Number(d.place.lat).toFixed(3) + ', ' + Number(d.place.lon).toFixed(3) + ')</span></p>';
    h += '<div class="keyrow-in"><input type="text" id="place-q" placeholder="Postcode or town, e.g. SE10 8XJ or Greenwich" aria-label="Postcode or town" data-testid="input-place"><button type="button" class="btn" data-act="place-find" data-testid="button-place-find">Find</button></div>';
    h += '<div id="place-results" class="place-results">' + (X.placeHtml || '') + '</div>';
    h += '<h4 class="group">Body and food</h4><div class="grid">';
    h += field('Body weight', 'weightKg', d.weightKg, { type: 'number', min: 35, max: 200, step: 0.5, unit: 'kg', hint: 'Used for carbohydrate amounts. A weight from Garmin, if there is one, takes priority.' });
    h += '<div class="field"></div>';
    h += field('Daily protein, from', 'protein.low', d.protein.low, { type: 'number', min: 40, max: 300, step: 5, unit: 'g' });
    h += field('to', 'protein.high', d.protein.high, { type: 'number', min: 40, max: 300, step: 5, unit: 'g' });
    h += area('How you eat', 'diet', d.diet, 'The AI coach follows this when it suggests food.', 5);
    h += area('Anything else the coach should know', 'ai.notes', d.ai.notes, 'Optional. For example goals, injuries, or an event you are training for. Sent to the AI with each review.', 4);
    h += '</div>';
    return h;
  }

  function tabAppNas(d, X) {
    var h = '<h4 class="group first">Where it runs</h4>';
    h += '<p class="hint block">Health Coach lives on your NAS, not on this device. Open <b>' + esc(X.home || '') + '</b> on any phone, tablet or computer on your home network. Settings, keys, readings and history are kept on the NAS, so every device shows the same thing and nothing needs setting up twice.</p>';
    h += '<h4 class="group">Updating</h4>' + check('Update by itself every hour', 'autoUpdate', d.autoUpdate, 'Off: opening the page shows the last update, and Garmin, the forecast, the radar and the AI coach are only used when you press Update everything, so no AI tokens are spent unless you ask. On: it updates when a page is opened and every hour while one stays open, and each update that changes the plan uses the AI once. \u201cCreate workout\u201d and \u201cAsk again\u201d use the AI once each time you press them, either way.');
    h += '<p class="hint block"><b>To open it like an app:</b> on iPhone or iPad, Share, then Add to Home Screen. In Safari on a Mac, File, then Add to Dock. In Chrome or Edge, the menu, then Cast, save and share, Install page as app.</p>';
    h += '<h4 class="group">Backup</h4><p class="hint block">The backup holds your settings and the log of past suggestions, and is saved to the device you are using. It does not contain your API keys.</p>';
    h += '<div class="btn-row"><button type="button" class="btn" data-act="export" data-testid="button-export">Export backup\u2026</button><button type="button" class="btn" data-act="import" data-testid="button-import">Import backup\u2026</button></div>' +
      '<p class="keymsg" id="backup-msg" role="status">' + esc(X.backupMsg || '') + '</p>';
    h += '<h4 class="group">Start again</h4><div class="btn-row"><button type="button" class="btn ghost" data-act="reset-rules">Reset rules to the defaults</button><button type="button" class="btn ghost" data-act="clear-cache">Clear saved Garmin readings</button></div>';
    h += '<p class="hint block">Version ' + esc(X.version || '') + ', on the NAS. Everything it keeps is in the \u201cdata\u201d folder inside the \u201ccoach\u201d folder of the NAS\u2019s Web share. To move it to another server, copy the whole \u201ccoach\u201d folder.</p>';
    void d;
    return h;
  }

  function tabApp(d, X) {
    var L = X.login || {};
    var h = '<h4 class="group first">Running in the background</h4>';
    h += '<p class="hint block">Closing the window keeps Health Coach running; use Quit to stop it.</p>';
    h += L.supported
      ? '<div class="field wide check"><label for="login-toggle"><input id="login-toggle" type="checkbox" data-act-change="login"' + (L.enabled ? ' checked' : '') + ' data-testid="toggle-login"> Open Health Coach when I log in to this Mac</label><p class="hint" id="login-msg">' + esc(X.loginMsg || '') + '</p></div>'
      : '<p class="hint block">To open it at login on this version of macOS: System Settings, General, Login Items, then add Health Coach.</p>';
    h += '<h4 class="group">Updating</h4>' + check('Update by itself every hour', 'autoUpdate', d.autoUpdate, 'Off: opening the app shows the last update, and Garmin, the forecast, the radar and the AI coach are only used when you press Update everything (or Cmd R), so no AI tokens are spent unless you ask. On: it updates when it opens and every hour while it is running, and each update that changes the plan uses the AI once. \u201cCreate workout\u201d and \u201cAsk again\u201d use the AI once each time you press them, either way.');
    h += '<h4 class="group">Backup</h4><p class="hint block">The backup holds your settings and the log of past suggestions. It does not contain your API keys.</p>';
    h += '<div class="btn-row"><button type="button" class="btn" data-act="export" data-testid="button-export">Export backup\u2026</button><button type="button" class="btn" data-act="import" data-testid="button-import">Import backup\u2026</button>' +
      '<button type="button" class="btn" data-act="folder">Show data folder</button></div><p class="keymsg" id="backup-msg" role="status">' + esc(X.backupMsg || '') + '</p>';
    h += '<h4 class="group">Start again</h4><div class="btn-row"><button type="button" class="btn ghost" data-act="reset-rules">Reset rules to the defaults</button><button type="button" class="btn ghost" data-act="clear-cache">Clear saved Garmin readings</button></div>';
    h += '<p class="hint block">Version ' + esc(X.version || '') + '. Data folder: ~/Library/Application Support/Health Coach</p>';
    void d;
    return h;
  }

  function settings(tab, draft, X) {
    return ({ keys: tabKeys, cal: X.nas ? tabCalNas : tabCal, rules: tabRules, you: tabYou, app: X.nas ? tabAppNas : tabApp }[tab] || tabKeys)(draft, X);
  }

  function help(nas, manual) {
    return [
      '<h4>' + (manual ? 'What it does when you press Update everything' : 'What it does every hour') + '</h4>',
      '<ol><li>Reads your Garmin data: last night\u2019s sleep, HRV, Body Battery, resting heart rate, stress, and every activity from the last 14 days.</li>',
      '<li>Reads the hour-by-hour forecast for your area from five independent weather models and blends them, plus the rain that has already fallen.</li>',
      '<li>Works out which sessions are allowed today, ranks them, and shows the best one with the next two.</li></ol>',
      manual ? '<p><b>Nothing updates by itself.</b> Opening the app, leaving it open, or coming back to it only shows the last update, with its time and age at the top. Press Update everything once in the morning and again after training. The AI is used only then, and when you press \u201cCreate workout\u201d or \u201cAsk again\u201d.' + (nas ? ' An update made on one device shows on the others within a minute.' : '') + ' To have it update every hour again, tick \u201cUpdate by itself every hour\u201d in Settings, App.</p>' : '<p>It also updates when it is opened. To stop that, and update only when you press Update everything, untick \u201cUpdate by itself every hour\u201d in Settings, App.</p>',
      '<h4>Rules that are never broken</h4>',
      '<ul><li><b>Dog walk first.</b> Nothing is planned during the walk, or within the gap you set either side of it.</li>',
      '<li><b>Cycling</b> needs a 2 to 3 hour gap in daylight, finishing before sunset. No rain during the ride, no wet roads from earlier rain, not below your minimum temperature at any point, no frost, ice or snow risk, no gales.</li>',
      '<li><b>Variety.</b> The same workout at most twice in any 7 days, and never two days running.</li>',
      '<li><b>Finish time.</b> Nothing is suggested that ends after your latest finish.</li></ul>',
      '<h4>How recovery changes the plan</h4>',
      '<p>The recovery score blends sleep (30%), HRV against your own baseline (28%), Body Battery on waking (20%), resting heart rate against your 7-day normal (10%), recent training load (8%) and overnight stress (4%).</p>',
      '<ul><li><b>Fresh (78+):</b> longer rides and harder efforts are allowed.</li><li><b>Normal (58\u201377):</b> train as planned, steady effort.</li>',
      '<li><b>Tired (40\u201357):</b> everything is shortened and kept easy; yoga and rest move up the list.</li><li><b>Run down (under 40):</b> no long ride; rest or gentle yoga comes first.</li></ul>',
      '<p>A poor night, low HRV or a barely recharged Body Battery caps the score even if the other numbers look fine. If the numbers do not match how you feel, use the buttons under the score to overrule them for the day.</p>',
      '<h4>Muscle groups</h4>',
      '<p>Each activity loads certain areas: cycling and running load the legs, rowing loads legs and back, weights load whatever was trained. The load fades by half each day. A weights session targets the area that has waited longest and is not still recovering, and legs are skipped when a ride is likely tomorrow.</p>',
      '<h4>Muscles that need attention</h4>',
      '<p>Each muscle gets a \u201cneeds work\u201d score: highest when it is fresh and has gone longest without strength work, zero when it is in the red. A weights session trains the group with the highest score, sessions that lean on overworked muscles drop down the list and lose their hard efforts, and yoga moves up when two or more muscles need rest. The Muscle freshness card lists what to train next and what to rest.</p>',
      '<h4>Send to Garmin</h4>',
      '<p>Garmin\u2019s Personal API can only read your data. To put a workout on the watch the app sends it to your Intervals.icu calendar, and Intervals.icu uploads it to Garmin Connect (it does this for workouts in the next 7 days, when \u201cUpload planned workouts\u201d is ticked in its Garmin settings). Sync the Garmin Connect app and the workout appears on the watch.</p>',
      '<p>Every workout is written with one kind of target only, because Garmin cannot mix them: heart-rate zones for rides, runs and rows; weights and yoga are a checklist of timed steps. The zones are the ones set in Intervals.icu, so keep them the same as on your watch. If the AI coach writes the steps, they are checked against these rules first; if they fail, the built-in steps are sent instead. Sending the same workout twice updates it rather than adding a copy.</p>',
      '<h4>Ask for a workout</h4>',
      '<p>Type what you want in the box at the top, in your own words: \u201c40 minute easy row\u201d, \u201cdumbbells for shoulders, my legs are tired\u201d, \u201chard treadmill intervals tomorrow\u201d. Press Return or \u201cCreate workout\u201d' + (nas ? '' : ' (File menu, Ask for a Workout, or Cmd N, jumps to the box)') + '. The AI coach writes the session using your recovery, muscle freshness, the last 7 days and the weather, and the app checks the steps against Garmin\u2019s rules. If they fail, the AI gets one chance to correct them; after that the app\u2019s own session for that sport, length and effort is used. With no AI key the app reads the request itself.</p>',
      '<p>With \u201cSend it to Garmin as soon as it is written\u201d ticked and an Intervals.icu key saved, the workout goes straight to your watch; untick it to read the steps first. A requested workout is filed separately from the daily pick, so it never overwrites it. Asking again for the same sport on the same day replaces the earlier request, and \u201cRemove from Intervals.icu\u201d takes it off again. Your own rules do not block a request: where it cuts across them (past your finish time, a ride in the wet or the dark, the same workout two days running, overworked muscles) the card says so.</p>',
      '<h4>The weather cards</h4>',
      '<p><b>In brief</b> is a plain-rules summary of the day: the main story, the high and low, rain, wind, how well the models agree and one thing to watch. <b>Next 7 days</b>: click a day to see its graph and model table; the chip under each day says how many models expect rain. <b>Rain</b> says when rain starts or stops, to the hour, with the next 12 hours as bars. <b>The graph</b> shades the spread between the models behind the temperature line, and shows the temperature, feels-like and wind beside the line that marks now. <b>The models side by side</b> lists each model\u2019s high, low, rain and gusts for the chosen day next to the blend the coach uses.</p>',
      '<p><b>Rain radar</b> shows the last hour of real radar pictures over your area (RainViewer, ' + (manual ? 'loaded at each update' : 'refreshed every 10 minutes') + ') on a plain map. The app reads the newest picture to say whether rain is over you or how far away the nearest rain is, up to 30 km. The radar never changes the forecast or the plan; it is there so you can check with your own eyes before a ride.</p>',
      '<h4>The blended forecast</h4>',
      '<p>Five models are read ' + (manual ? 'at each update' : 'each hour') + ': UK Met Office, ECMWF, DWD ICON, NOAA GFS and M\u00e9t\u00e9o-France. Temperature, feels-like and wind use the middle value, so one odd model cannot drag the result. Rain uses the average amount, and the chance of rain is at least the share of models that show rain. Two models showing proper rain, or most models showing any, is enough to rule out a ride. If a model is ever withdrawn, the app carries on with the rest.</p>',
      '<p><b>Wind chill</b> is how cold the air feels on bare skin from wind alone. It only applies at 10\u00b0 or below. <b>Feels like</b> also allows for humidity and sun.</p>',
      '<h4>Muscle freshness</h4>',
      '<p>Green is fresh, orange is recovering, red is overworked and best rested. Each activity adds load to the muscles it uses, more for long or hard sessions, and the load halves every day.</p>',
      '<h4>The 7-day plan and your calendar</h4>',
      '<p>Today is planned from your real recovery numbers. The following six days assume normal recovery and that each day goes to plan, so they are provisional and are re-planned ' + (manual ? 'each time you update' : 'every hour') + '. ' + (nas ? 'With the calendar feed switched on (Settings, Calendar), planned sessions appear in every calendar that subscribes to it and move as the plan changes, and workouts recorded by Garmin are added as they sync.' : 'With a calendar connected, planned sessions are added and moved as the plan changes, and workouts recorded by Garmin are added as they sync. The app only changes events it created.') + '</p>',
      '<h4>What the AI adds</h4>',
      '<p>The AI does not choose the workout. It reads the same numbers and writes the review, plus one tweak each for the session, clothing and food. If no AI key is saved, or the AI is unreachable, everything else still works.</p>',
      '<h4>Good to know</h4>',
      '<ul><li>Garmin sleep and HRV appear after your watch syncs in the morning. Before that, the plan assumes a normal day.</li>',
      '<li>Once Garmin shows a workout for today, the screen switches to tomorrow\u2019s plan.</li>',
      '<li>This is general training guidance, not medical advice.</li></ul>'
    ].join('');
  }

  return { settings: settings, help: help, LINKS: LINKS };
})();
