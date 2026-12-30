/* Health Coach - turns the plan into the screen. Only builds HTML text; app.js decides when to draw. */
var IC = (typeof IC !== 'undefined') ? IC : {};
IC.view = (function () {
  'use strict';
  var U = IC.util, esc = U.esc, icon = IC.icons.svg, F = IC.forecast;
  var DASH = '\u2013', DOT = ' \u00b7 ';

  function win(w) { return U.hhmm(w.start) + DASH + U.hhmm(w.end); }
  function chip(text, cls, ic) { return '<span class="chip ' + (cls || '') + '">' + (ic ? icon(ic, 14) : '') + esc(text) + '</span>'; }
  function ul(items, cls) { return items && items.length ? '<ul class="' + (cls || 'bullets') + '">' + items.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul>' : ''; }
  function clockOf(ms) { var d = new Date(ms); return U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()); }
  function dayWord(p) { return p.target.isToday ? 'today' : 'tomorrow'; }
  function aiTip(text, label) { return text ? '<p class="ai-tip">' + icon('spark', 14) + '<span><b>' + esc(label) + '</b> ' + esc(text) + '</span></p>' : ''; }
  function effortClass(o) { return { quality: 'hard', steady: 'mid', flow: 'mid', easy: 'easy', recovery: 'easy' }[o.intensity] || ''; }

  /* ---------- The full details of one session ---------- */
  /* ---------- Send to Garmin: the steps that will be sent, and the button ---------- */
  function stepRow(st) {
    var d = IC.intervals.describeStep(st);
    return '<li class="ws k-' + d.kindId + '"><span class="ws-kind">' + esc(d.kind) + '</span><span class="ws-cue">' + esc(d.cue || d.kind) + '</span>' +
      '<span class="ws-time">' + esc(d.time) + (d.lap ? '<em> or press lap</em>' : '') + '</span><span class="ws-target">' + esc(d.target) + '</span></li>';
  }
  /* The button and what happened: used by the day's picks and by "Ask for a workout". */
  function sendRow(S, key, act, id, rid) {
    var st = (S.send && S.send[key]) || {}, sent = S.sent && S.sent[key];
    if (sent && rid && sent.rid !== rid) sent = null;          // an earlier request went out under this name, not this one
    var hasKey = !!(S.keys && S.keys.intervals && S.keys.intervals.set), busy = st.status === 'sending';
    var h = '<div class="send-row">';
    h += '<button type="button" class="btn primary' + (busy ? ' busy' : '') + '" data-act="' + act + '" data-id="' + id + '"' + (busy ? ' disabled' : '') + ' data-testid="button-send-' + id + '">' +
      (busy ? '<span class="spinner tiny" aria-hidden="true"></span>' + (st.removing ? 'Removing\u2026' : 'Sending\u2026') : icon('send', 15) + (sent ? 'Send again' : (st.status === 'error' ? 'Try again' : 'Send to Garmin'))) + '</button>';
    var msg = '';
    if (st.status === 'error') msg = '<p class="send-msg bad" role="alert" data-testid="status-send-' + id + '">' + icon('alert', 15) + '<span>' + esc(st.error) + '</span></p>';
    else if (sent && !busy) {
      msg = '<p class="send-msg good" role="status" data-testid="status-send-' + id + '">' + icon('check', 15) + '<span>Sent to Intervals.icu \u2014 sync your Garmin Connect app to see it on your watch' +
        '<span class="send-when">' + (sent.updated ? 'Updated ' : 'Sent ') + clockOf(sent.at) + DOT + '<button type="button" class="link" data-act="unsend-garmin" data-key="' + esc(key) + '">Remove from Intervals.icu</button></span></span></p>';
      if (sent.pushErrors && sent.pushErrors.length) msg += '<p class="send-msg bad" role="alert">' + icon('alert', 15) + '<span>Intervals.icu reported a problem passing it on to Garmin: ' + esc(sent.pushErrors.join('; ')) + '</span></p>';
    } else if (!hasKey && !busy) msg = '<p class="send-msg" data-testid="status-send-' + id + '"><span>Needs your Intervals.icu API key. Pressing the button takes you to Settings to add it.</span></p>';
    return h + '<div class="send-status">' + msg + '</div></div>';
  }
  function stepList(items, id) {
    var rows = '';
    items.forEach(function (it) {
      if (it.type === 'step') rows += stepRow(it);
      else if (it.type === 'repeat') rows += '<li class="ws-rep"><p class="ws-x">Repeat ' + it.n + ' times</p><ol>' + it.steps.map(stepRow).join('') + '</ol></li>';
    });
    return '<ol class="wsteps" data-testid="steps-' + id + '">' + rows + '</ol>';
  }

  /* ---------- Ask for a workout: type a request, get a session written for the watch ---------- */
  function askCard(S) {
    var p = S.plan, A = S.ask || {}, C = IC.custom, r = A.result, busy = A.status === 'working';
    var aiOn = S.ai && S.ai.status !== 'off' && S.ai.status !== 'nokey', hasKey = !!(S.keys && S.keys.intervals && S.keys.intervals.set);
    var h = '<section class="card ask" data-testid="card-ask"><h3 class="card-title">' + icon('ask', 16) + 'Ask for a workout<span class="title-note">' + (aiOn ? 'written by your AI coach' : 'built-in sessions') + DOT + 'sent to your watch</span></h3>';
    h += '<div class="ask-row"><textarea id="ask-text" rows="2" maxlength="400" spellcheck="true" aria-label="Describe the workout you want" placeholder="Say what you want, for example: 40 minute easy row. Or: dumbbells for shoulders, my legs are tired." data-testid="input-ask"' + (busy ? ' disabled' : '') + '>' + esc(A.text || '') + '</textarea>' +
      '<button type="button" class="btn primary' + (busy ? ' busy' : '') + '" data-act="ask-go" data-testid="button-ask"' + (busy ? ' disabled' : '') + '>' + (busy ? '<span class="spinner tiny" aria-hidden="true"></span>Writing\u2026' : icon('spark', 15) + 'Create workout') + '</button></div>';
    if (!busy) {
      var ideas = C.ideas(p), recent = (A.recent || []).filter(function (x) { return ideas.indexOf(x) < 0; }).slice(0, 2);
      h += '<div class="ask-ideas"><span class="muted">Try:</span>' + recent.concat(ideas).slice(0, 5).map(function (t) { return '<button type="button" class="idea" data-act="ask-idea" data-text="' + esc(t) + '">' + esc(t) + '</button>'; }).join('') + '</div>';
    }
    h += '<label class="ask-auto"><input type="checkbox" data-act-change="ask-auto"' + (A.auto !== false ? ' checked' : '') + '><span>Send it to Garmin as soon as it is written' + (hasKey ? '' : ' <span class="muted">(needs your Intervals.icu key in Settings)</span>') + '</span></label>';
    if (A.status === 'error' && A.error) h += '<p class="send-msg bad" role="alert" data-testid="status-ask">' + icon('alert', 15) + '<span>' + esc(A.error) + '</span></p>';
    if (busy) h += '<p class="ask-wait" role="status" data-testid="status-ask">' + (aiOn ? 'Your AI coach is writing the session and checking it against Garmin\u2019s rules. This usually takes 5 to 20 seconds.' : 'Building the session\u2026') + '</p>';
    if (r && r.ok && !busy) {
      var l = IC.intervals.lint(r.text, r.sport, 0), key = C.key(r), when = r.date === p.today ? 'Today' : (r.date === U.dateAdd(p.today, 1) ? 'Tomorrow' : U.prettyDate(r.date));
      var kinds = { ride: 'heart-rate zones', run: 'heart-rate zones', row: 'heart-rate zones', weights: 'a timed checklist, no targets', yoga: 'timed steps, no targets' };
      var notes = l.items.filter(function (it) { return it.type === 'note'; });
      h += '<div class="ask-result" data-testid="ask-result"><div class="alt-head"><div class="sport-icon small">' + icon(C.ICON[r.sport], 22) + '</div><div><h3 data-testid="text-ask-title">' + esc(r.title) + '</h3>' +
        '<p class="sub">' + esc(C.LABEL[r.sport]) + (A.asked ? DOT + 'you asked: \u201c' + esc(A.asked) + '\u201d' : '') + '</p></div></div>';
      h += '<div class="chips">' + chip(when, 'time') + chip(U.durText(l.totalMin)) + chip({ easy: 'Easy', steady: 'Steady', hard: 'Harder efforts' }[r.effort] || 'Steady', 'effort ' + ({ easy: 'easy', steady: 'mid', hard: 'hard' }[r.effort] || 'mid')) + '</div>';
      if (r.summary) h += '<p class="ask-sum">' + esc(r.summary) + '</p>';
      if (r.why) h += '<p class="ai-tip">' + icon('spark', 14) + '<span><b>Why it fits:</b> ' + esc(r.why) + '</span></p>';
      var heads = (r.caution ? [r.caution] : []).concat(r.notes || []);
      if (heads.length) h += '<ul class="flags ask-flags" data-testid="list-ask-notes">' + heads.map(function (f) { return '<li>' + icon('alert', 14) + '<span>' + esc(f) + '</span></li>'; }).join('') + '</ul>';
      h += '<section class="detail wide send" data-testid="send-custom"><h4>' + icon('watch', 16) + 'Send to Garmin</h4>';
      h += '<p class="target">Workout steps' + DOT + esc(U.durText(l.totalMin)) + DOT + esc(kinds[r.sport]) + '</p>';
      if (notes.length) h += '<ul class="ask-notes">' + notes.map(function (n) { return '<li>' + esc(n.text) + '</li>'; }).join('') + '</ul>';
      h += stepList(l.items, 'custom');
      h += '<p class="note">' + (r.source === 'ai' ? 'Steps written by the AI coach' + (r.model ? ' (' + esc(r.model) + ')' : '') + ' and checked against Garmin\u2019s rules.' : esc(r.fallback || 'Built-in steps.')) + (notes.length ? ' The lines above the steps travel with it as notes.' : '') + '</p>';
      h += sendRow(S, key, 'ask-send', 'custom', r.id);
      h += '<p class="note">Goes on your Intervals.icu calendar for ' + esc(U.prettyDate(r.date)) + ' as \u201c' + esc(IC.intervals.TYPE[r.sport]) + '\u201d; Intervals.icu passes it to Garmin Connect. ' +
        '<button type="button" class="link" data-act="ask-clear" data-testid="button-ask-clear">Clear this workout</button></p>';
      h += '</section></div>';
    }
    return h + '</section>';
  }

  function sendSection(o, S) {
    if (!IC.intervals || !IC.intervals.TYPE[o.id] || !S || !S.plan) return '';
    var p = S.plan, key = p.target.date + '-' + o.id, picks = S.ai && S.ai.note && S.ai.note.picks;
    var w = IC.intervals.choose(o, picks && picks[o.id] ? picks[o.id].intervals : null);
    if (!w) return '';
    var rows = '', notes = 0, kinds = { ride: 'heart-rate zones', run: 'heart-rate zones', row: 'heart-rate zones', weights: 'a timed checklist, no targets', yoga: 'timed steps, no targets' };
    w.items.forEach(function (it) {
      if (it.type === 'note') notes++;
      else if (it.type === 'step') rows += stepRow(it);
      else rows += '<li class="ws-rep"><p class="ws-x">Repeat ' + it.n + ' times</p><ol>' + it.steps.map(stepRow).join('') + '</ol></li>';
    });
    var h = '<section class="detail wide send" data-testid="send-' + o.id + '"><h4>' + icon('watch', 16) + 'Send to Garmin</h4>';
    h += '<p class="target">Workout steps' + DOT + esc(U.durText(w.totalMin)) + DOT + esc(kinds[o.id]) + '</p>';
    h += '<ol class="wsteps" data-testid="steps-' + o.id + '">' + rows + '</ol>';
    h += '<p class="note">' + (w.source === 'ai' ? 'Steps written by the AI coach and checked against Garmin\u2019s rules.' : (w.rejected ? 'The AI coach\u2019s steps did not pass the Garmin checks, so the built-in steps are used.' : 'Built-in steps.')) +
      (notes ? ' Sets and reps travel with it as notes.' : '') + '</p>';
    h += sendRow(S, key, 'send-garmin', o.id);
    h += '<p class="note">Goes on your Intervals.icu calendar for ' + esc(U.prettyDate(p.target.date)) + ' as \u201c' + esc(IC.intervals.TYPE[o.id]) + '\u201d; Intervals.icu passes it to Garmin Connect.</p>';
    return h + '</section>';
  }

  function details(o, tip, S) {
    tip = tip || {};
    var s = o.session, m = o.muscles, w = o.wear, e = o.eat, h = '<div class="detail-grid">';
    h += '<section class="detail"><h4>' + icon('plan', 16) + 'Session plan</h4>' +
      (s.target ? '<p class="target">' + esc(s.target) + '</p>' : '') +
      '<ol class="steps">' + s.steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>' + aiTip(tip.tip, 'Coach\u2019s tweak:') + '</section>';

    h += '<section class="detail"><h4>' + icon('muscle', 16) + 'Muscles worked</h4>';
    if (m.primary.length) h += '<p class="tag-label">Main</p><div class="tags">' + m.primary.map(function (x) { return '<span class="tag strong">' + esc(x) + '</span>'; }).join('') + '</div>';
    if (m.secondary.length) h += '<p class="tag-label">Also</p><div class="tags">' + m.secondary.map(function (x) { return '<span class="tag">' + esc(x) + '</span>'; }).join('') + '</div>';
    if (m.note) h += '<p class="note">' + esc(m.note) + '</p>';
    if (o.fit && o.fit.note && o.id !== 'weights') h += '<p class="fit-note' + (o.fit.over && o.fit.over.length ? ' warn' : '') + '">' + esc(o.fit.note) + '</p>';
    h += '</section>';

    h += '<section class="detail"><h4>' + icon('shirt', 16) + 'What to wear</h4>' +
      (w.head ? '<p class="target">' + esc(w.head) + '</p>' : '') + ul(w.items, 'ticks') +
      (w.tip ? '<p class="note">' + esc(w.tip) + '</p>' : '') + aiTip(tip.wear, 'Coach:') + '</section>';

    h += '<section class="detail wide"><h4>' + icon('food', 16) + 'What to eat</h4>' +
      '<p class="target">' + esc(e.dayType) + DOT + esc(e.targets) + '</p><div class="eat-cols">' +
      '<div><h5>Before</h5>' + ul(e.before) + '</div><div><h5>During</h5>' + ul(e.during) + '</div><div><h5>After</h5>' + ul(e.after) + '</div></div>' +
      (e.logged ? '<p class="note">' + esc(e.logged) + '</p>' : '') + aiTip(tip.fuel, 'Coach:') + '</section>';
    h += sendSection(o, S);
    return h + '</div>';
  }

  function chipsFor(o) {
    var h = '';
    if (o.window) h += chip(win(o.window), 'time') + chip(U.durText(o.durationMin));
    else h += chip('All day');
    if (o.session && o.session.effort) h += chip(o.session.effort, 'effort ' + effortClass(o));
    return h;
  }

  function hero(p, S) {
    var o = p.top[0];
    if (!o) return '';
    var tip = (S.ai.note && S.ai.note.picks && S.ai.note.picks[o.id]) || null;
    var h = '<article class="card hero" data-testid="card-recommended">';
    h += '<p class="eyebrow">' + (p.target.isToday ? 'Recommended for today' : 'Plan for tomorrow' + DOT + esc(U.prettyDate(p.target.date))) + '</p>';
    h += '<div class="hero-head"><div class="sport-icon">' + icon(o.icon, 30) + '</div><div><h2 data-testid="text-recommended">' + esc(o.label) + '</h2>' +
      '<p class="sub">' + esc(o.session.title) + '</p></div></div>';
    h += '<div class="chips">' + chipsFor(o) + '</div>';
    if (o.cond && !(o.why[0] && o.why[0].indexOf(o.cond) === 0)) h += '<p class="cond">' + esc(o.cond) + '</p>';
    h += '<h4 class="why-head">Why this one</h4>' + ul(o.why);
    h += details(o, tip, S) + '</article>';
    return h;
  }

  function alt(o, n, S) {
    var key = 'alt-' + o.id, open = S.open[key];
    var tip = (S.ai.note && S.ai.note.picks && S.ai.note.picks[o.id]) || null;
    var h = '<details class="card alt" data-key="' + key + '"' + (open ? ' open' : '') + ' data-testid="card-option-' + n + '"><summary>';
    h += '<div class="alt-top"><span class="rank">Option ' + n + '</span><span class="more">' + icon('chevron', 16) + '<span class="more-text"></span></span></div>';
    h += '<div class="alt-head"><div class="sport-icon small">' + icon(o.icon, 22) + '</div><div><h3>' + esc(o.label) + '</h3><p class="sub">' + esc(o.session.title) + '</p></div></div>';
    h += '<div class="chips">' + chipsFor(o) + '</div>';
    if (o.why[0]) h += '<p class="cond">' + esc(o.why[0]) + '</p>';
    h += '</summary><div class="alt-body">' + (o.why.length > 1 ? '<h4 class="why-head">More on why</h4>' + ul(o.why.slice(1)) : '') + details(o, tip, S) + '</div></details>';
    return h;
  }

  /* ---------- Readiness ---------- */
  function ring(score, level) {
    var c = 2 * Math.PI * 34, frac = score == null ? 0 : U.clamp(score, 0, 100) / 100;
    return '<svg class="ring lvl-' + level + '" width="88" height="88" viewBox="0 0 88 88" role="img" aria-label="Readiness ' + (score == null ? 'unknown' : score + ' out of 100') + '">' +
      '<circle cx="44" cy="44" r="34" class="ring-bg"/>' +
      (score == null ? '' : '<circle cx="44" cy="44" r="34" class="ring-fg" stroke-dasharray="' + (c * frac).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 44 44)"/>') +
      '<text x="44" y="' + (score == null ? 49 : 51) + '" text-anchor="middle" class="ring-num">' + (score == null ? '?' : score) + '</text></svg>';
  }
  function readiness(p, S) {
    var r = p.readiness, feel = (p.cfg.feel && p.cfg.feel.date === p.today && p.cfg.feel.value) || 'auto';
    var h = '<section class="card" data-testid="card-readiness"><h3 class="card-title">Recovery today</h3>';
    h += '<div class="ready-top">' + ring(r.score, r.level) + '<div><p class="ready-label lvl-' + r.level + '" data-testid="text-readiness">' + esc(r.label) +
      (r.source === 'you' ? ' <span class="by">set by you</span>' : '') + '</p><p class="ready-line">' + esc(r.headline) + '</p></div></div>';
    if (r.flags.length) h += '<ul class="flags">' + r.flags.map(function (f) { return '<li>' + icon('alert', 14) + esc(f) + '</li>'; }).join('') + '</ul>';
    var parts = r.parts.filter(function (x) { return x.value != null || x.note; });
    if (parts.length) {
      h += '<div class="tiles">' + parts.map(function (x) {
        var cls = x.score == null ? 'none' : (x.score >= 75 ? 'good' : (x.score >= 55 ? 'ok' : 'low'));
        return '<div class="tile"><p class="tile-label">' + esc(x.label) + '</p><p class="tile-value">' + esc(x.value == null ? DASH : x.value) + '</p>' +
          '<div class="bar"><span class="bar-fill ' + cls + '" style="width:' + (x.score == null ? 0 : x.score) + '%"></span></div>' +
          '<p class="tile-note">' + esc(x.note) + '</p></div>';
      }).join('') + '</div>';
    }
    var g = p.garmin;
    if (g) {
      var extra = [];
      if (g.vo2 && g.vo2.cycling) extra.push('VO2 max (cycling) ' + g.vo2.cycling.value);
      if (g.vo2 && g.vo2.generic) extra.push('VO2 max (running) ' + g.vo2.generic.value);
      if (U.isNum(g.stress && g.stress.today)) extra.push('Stress today ' + Math.round(g.stress.today));
      if (U.isNum(g.steps)) extra.push(g.steps.toLocaleString('en-GB') + ' steps');
      if (g.weight) extra.push(g.weight.kg + ' kg');
      if (extra.length) h += '<p class="note extra">' + esc(extra.join(DOT)) + '</p>';
    }
    h += '<div class="feel"><p class="feel-q">How do you actually feel?</p><div class="seg" role="group" aria-label="How you feel today">' +
      [['auto', 'Use Garmin'], ['fresh', 'Fresh'], ['normal', 'Normal'], ['tired', 'Tired']].map(function (x) {
        return '<button type="button" class="seg-btn' + (feel === x[0] ? ' on' : '') + '" data-act="feel" data-value="' + x[0] + '" aria-pressed="' + (feel === x[0]) + '" data-testid="button-feel-' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div></div>';
    return h + '</section>';
  }

  /* ---------- AI review ---------- */
  function review(p, S) {
    var a = S.ai, h = '';
    if (a.status === 'off') return '';
    h += '<section class="card ai" data-testid="card-review"><h3 class="ai-title">' + icon('spark', 20) + 'Coach\u2019s review</h3>';
    if (a.status === 'nokey') {
      h += '<p class="note">Add a Gemini or OpenAI key in Settings and the coach will write a short review of your sleep, HRV and week here, with a tweak for each session. Everything else already works without it.</p>' +
        '<button type="button" class="btn small" data-act="settings">Open Settings</button>';
    } else if (a.status === 'loading' && !a.note) {
      h += '<p class="note loading-line"><span class="spinner tiny" aria-hidden="true"></span>Reading your numbers\u2026</p>';
    } else if (a.note) {
      var n = a.note;
      if (n.headline) h += '<p class="ai-headline" data-testid="text-review-headline">' + esc(n.headline) + '</p>';
      h += ul(n.review);
      if (n.watch) h += '<p class="ai-row"><b>Watch:</b> ' + esc(n.watch) + '</p>';
      if (n.tomorrow) h += '<p class="ai-row"><b>Looking ahead:</b> ' + esc(n.tomorrow) + '</p>';
      h += '<p class="ai-foot">' + (a.status === 'loading' ? 'Updating\u2026' : 'Written by ' + esc(a.provider === 'openai' ? 'OpenAI' : 'Gemini') + (a.model ? ' (' + esc(a.model) + ')' : '') + (a.at ? ' at ' + clockOf(a.at) : '')) +
        (a.status === 'error' ? DOT + 'the latest update failed' : '') + ' <button type="button" class="link" data-act="ai-again">Ask again</button></p>';
    } else if (a.status === 'error') {
      h += '<p class="note">' + esc(a.error || 'The AI review could not be written this time.') + '</p><button type="button" class="btn small" data-act="ai-again">Try again</button>';
    } else {
      h += '<p class="note">' + (S.manual ? 'The review is written when you press Update everything.' : 'The review appears here after the next refresh.') + '</p>';
    }
    return h + '</section>';
  }

  /* ---------- Today: what was done and what it changed ---------- */
  function factTiles(list) {
    return '<div class="td-facts">' + list.map(function (f) {
      return '<div class="wx-fact"><p class="tile-label">' + esc(f.label) + '</p><p class="tile-value">' + esc(f.value) + '</p>' + (f.note ? '<p class="tile-note">' + esc(f.note) + '</p>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function minorLine(s) {
    var bits = [U.hhmm(s.start) + DASH + U.hhmm(s.end)];
    s.facts.forEach(function (f) {
      if (f.label === 'Time') bits.push(f.value);
      else if (f.label === 'Battery') bits.push('Body Battery ' + f.value);
      else if (f.label === 'Load') bits.push('load ' + f.value);
      else if (f.label === 'Calories') bits.push(f.value + ' kcal');
      else bits.push(f.value);
    });
    return '<li>' + icon(s.icon, 18) + '<div><p><b>' + esc(s.label) + '</b>' + (s.name && s.name !== s.label ? ' <span class="muted">' + esc(s.name) + '</span>' : '') + '</p><p class="note">' + esc(bits.join(DOT)) + '</p></div></li>';
  }
  function todayCard(p) {
    var r = p.todayReport;
    if (!r) return '';
    var h = '<article class="card today-card' + (r.trained ? ' done' : '') + '" data-testid="card-today">';
    h += '<p class="eyebrow">' + (r.trained ? 'Today' : 'Today so far') + DOT + esc(U.prettyDate(p.today)) + (r.trained ? '<span class="done-pill">' + icon('check', 13) + 'Training done</span>' : '') + '</p>';
    r.trainedSessions.forEach(function (s) {
      h += '<div class="td-sess"><div class="hero-head"><div class="sport-icon">' + icon(s.icon, 30) + '</div><div><h2 data-testid="text-today-done">' + esc(s.label) + '</h2>' +
        '<p class="sub">' + esc((s.name && s.name !== s.label ? s.name + DOT : '') + U.hhmm(s.start) + DASH + U.hhmm(s.end)) + '</p></div></div>';
      h += factTiles(s.facts);
      if (s.exercises.length) h += '<p class="tag-label">Exercises recorded</p><div class="tags">' + s.exercises.map(function (x) {
        return '<span class="tag">' + esc(x.name) + ' <b>' + x.sets + (x.reps ? ' \u00d7 ' + x.reps : (x.sets === 1 ? ' set' : ' sets')) + '</b></span>';
      }).join('') + '</div>';
      h += '</div>';
    });
    if (r.others.length) h += (r.trained ? '<p class="tag-label">Also today</p>' : '') + '<ul class="out td-others">' + r.others.map(minorLine).join('') + '</ul>';

    h += r.trained ? '<h4 class="why-head impact-head">The impact</h4>' : '<div class="td-gap"></div>';
    h += '<div class="td-facts totals">' + r.tiles.map(function (f) {
      return '<div class="tile"><p class="tile-label">' + esc(f.label) + '</p><p class="tile-value">' + esc(f.value) + '</p>' + (f.note ? '<p class="tile-note">' + esc(f.note) + '</p>' : '') + '</div>';
    }).join('') + '</div>';
    if (r.rows.length) {
      h += '<dl class="impact">' + r.rows.map(function (x) {
        var extra = '';
        if (x.key === 'muscles' && r.changed.length) extra = '<div class="mchips">' + r.changed.map(function (c) {
          return '<span class="mchip" title="' + esc(c.label + ': ' + c.wasWord.toLowerCase() + ' before today, ' + c.word.toLowerCase() + ' now') + '"><i class="sw" style="background:' + tone(c.fatigue) + '"></i>' + esc(c.label) + ' <em class="st-' + c.state + '">' + esc(c.word.toLowerCase()) + '</em></span>';
        }).join('') + '</div>';
        return '<div class="impact-row" data-testid="impact-' + x.key + '"><dt>' + esc(x.title) + '</dt><dd>' + esc(x.text) + extra + '</dd></div>';
      }).join('') + '</dl>';
    }
    return h + '</article>';
  }

  /* ---------- One day as a graph: temperature, feels like, rain and wind, with the day's blocks underneath ---------- */
  function fx(v) { return (Math.round(v * 100) / 100).toString(); }
  /* The day the graph and the model table show: today unless another day was picked in the 7-day strip. */
  function graphDate(p, S) {
    var days = p.wxDays || [], sel = S.wxDay === 'next' ? U.dateAdd(p.today, 1) : ((S.wxDay && S.wxDay !== 'today') ? S.wxDay : p.today);
    return (sel >= p.today && days.some(function (d) { return d.date === sel; })) ? sel : p.today;
  }
  /* The weather models side by side for one day, the blend the coach plans with, and how well they agree. */
  function modelsBlock(day, dayName) {
    var c = day.cmp, h = '<h4 class="mini-title">' + icon('models', 14) + 'The models side by side' + DOT + esc(dayName) + '</h4>';
    if (!c || c.agree.n < 2) return h + '<p class="note" data-testid="text-models-msg">' + (c && c.agree.n === 1 ? 'Only one model reaches this day, so there is nothing to compare.' : 'The model comparison was not available this time; a single forecast is in use.') + '</p>';
    h += '<table class="mt" data-testid="table-models"><thead><tr><th scope="col">Model</th><th scope="col">High</th><th scope="col">Low</th><th scope="col">Rain mm</th><th scope="col">Gust km/h</th></tr></thead><tbody>';
    c.rows.forEach(function (r) {
      h += '<tr' + (r.ok ? '' : ' class="na"') + ' data-testid="row-model-' + esc(r.id) + '"><th scope="row">' + esc(r.name) + '</th>';
      if (r.ok) h += '<td>' + U.r0(r.tmax) + '\u00b0</td><td>' + U.r0(r.tmin) + '\u00b0</td><td' + (r.rain >= F.WET_MM ? ' class="wet"' : '') + '>' + r.rain.toFixed(1) + '</td><td>' + (r.gust == null ? DASH : r.gust) + '</td>';
      else h += '<td colspan="4">does not reach this far</td>';
      h += '</tr>';
    });
    h += '<tr class="blend" data-testid="row-model-blend"><th scope="row">Blend used</th><td>' + U.r0(day.tmax) + '\u00b0</td><td>' + U.r0(day.tmin) + '\u00b0</td><td' + (day.rainSum >= F.WET_MM ? ' class="wet"' : '') + '>' + day.rainSum.toFixed(1) + '</td><td>' + U.r0(day.gustMax) + '</td></tr>';
    h += '</tbody></table>';
    h += '<p class="agree lvl-' + esc(c.agree.level || 'none') + '" data-testid="text-agreement"><i></i><span>' + esc(c.agree.label) + '</span></p>';
    return h;
  }
  function dayGraph(p, S) {
    var tomorrow = U.dateAdd(p.today, 1), days = p.wxDays || [];
    function find(date) { for (var i = 0; i < days.length; i++) if (days[i].date === date) return days[i]; return null; }
    var date = graphDate(p, S), day = find(date) || p.day.day, isToday = date === p.today, isNext = date === tomorrow;
    var dayName = isToday ? 'Today' : (isNext ? 'Tomorrow' : U.dayLong(date));
    var cmp = day.cmp && day.cmp.agree && day.cmp.agree.n >= 2 ? day.cmp : null;
    var T = IC.engine.times(p.cfg), rep = isToday ? p.todayReport : null;
    var h0 = Math.min(6, Math.floor(T.dayStart / 60)), h1 = 22, n = h1 - h0;
    function X(t) { return U.clamp((t - h0 * 60) / (n * 60) * 100, 0, 100); }      // t in minutes
    var H = [], k;
    for (k = h0; k <= h1; k++) H.push(day.hours[Math.min(k, 24)]);

    /* scales */
    var all = [];
    H.forEach(function (x) { all.push(x.temp, x.feels); });
    if (cmp) for (k = h0; k <= h1; k++) if (cmp.tLo[Math.min(k, 24)] != null) all.push(cmp.tLo[Math.min(k, 24)], cmp.tHi[Math.min(k, 24)]);
    var vmin = Math.min.apply(null, all), vmax = Math.max.apply(null, all), spanV = Math.max(5, vmax - vmin);
    var hi = vmax + spanV * 0.26, lo = vmin - spanV * 0.12;
    function Y(v) { return (hi - v) / (hi - lo) * 100; }
    var step = (hi - lo) <= 9 ? 2 : ((hi - lo) <= 18 ? 4 : 5), ticks = [];
    for (var tv = Math.ceil(lo / step) * step; tv < hi - spanV * 0.1; tv += step) ticks.push(tv);
    var freezing = lo < 0 && hi > 0;

    var svg = '<svg class="g-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">';
    if (day.sunrise > h0 * 60) svg += '<rect class="g-night" x="0" y="0" width="' + fx(X(day.sunrise)) + '" height="100"/>';
    if (day.sunset < h1 * 60) svg += '<rect class="g-night" x="' + fx(X(day.sunset)) + '" y="0" width="' + fx(100 - X(day.sunset)) + '" height="100"/>';
    ticks.forEach(function (t2) { svg += '<line class="g-grid' + (t2 === 0 ? ' g-zero' : '') + '" x1="0" x2="100" y1="' + fx(Y(t2)) + '" y2="' + fx(Y(t2)) + '"/>'; });
    if (freezing && ticks.indexOf(0) < 0) svg += '<line class="g-grid g-zero" x1="0" x2="100" y1="' + fx(Y(0)) + '" y2="' + fx(Y(0)) + '"/>';
    var labels = '', wetHours = [], rainTotal = 0, bestProb = 0, bestProbH = null, colW = 100 / n;
    if (cmp) {       // where the models put the temperature: one shaded band from the coolest to the warmest
      var up = [], dn = [];
      for (k = h0; k <= h1; k++) { var kk = Math.min(k, 24); if (cmp.tLo[kk] != null) { up.push(fx((k - h0) * colW) + ',' + fx(Y(cmp.tHi[kk]))); dn.unshift(fx((k - h0) * colW) + ',' + fx(Y(cmp.tLo[kk]))); } }
      if (up.length > 2) svg += '<polygon class="g-band" points="' + up.concat(dn).join(' ') + '"/>';
    }
    for (k = h0; k < h1; k++) {
      var mm = day.rain[k] || 0, pr = day.prob[k], wet = mm >= 0.1, chance = pr == null ? (wet ? 60 : 0) : pr;
      if (wet) { wetHours.push(k); rainTotal += mm; }
      if (chance > bestProb) { bestProb = chance; bestProbH = k; }
      if (wet || chance >= 15) {
        var bh = Math.max(wet ? 6 : 0, chance * 0.38), bx = (k - h0) * colW;
        svg += '<rect class="' + (wet ? 'g-rain' : 'g-chance') + '" x="' + fx(bx + colW * 0.12) + '" y="' + fx(100 - bh) + '" width="' + fx(colW * 0.76) + '" height="' + fx(bh) + '"/>';
        if (wet) labels += '<span class="g-rl" style="left:' + fx(bx + colW / 2) + '%;bottom:' + fx(bh) + '%">' + (mm >= 10 ? Math.round(mm) : mm.toFixed(1)) + '</span>';
      }
    }
    function line(key) { return H.map(function (x, i) { return fx(i * colW) + ',' + fx(Y(x[key])); }).join(' '); }
    svg += '<polyline class="g-feels" points="' + line('feels') + '"/><polyline class="g-temp" points="' + line('temp') + '"/></svg>';

    ticks.forEach(function (t3) { labels += '<span class="g-y" style="top:' + fx(Y(t3)) + '%">' + t3 + '\u00b0</span>'; });
    var icons = '', axis = '', windLabels = '';
    var nowIn = isToday && p.now.min >= h0 * 60 && p.now.min <= h1 * 60 && !!p.nowWx;
    /* the readings sit to the right of the "now" line; only where they would run off the graph do they sit to its left */
    var tempLeft = nowIn && X(p.now.min) > 80, windLeft = nowIn && X(p.now.min) > 56;
    /* the hourly numbers step aside for the current readings, which sit beside the "now" line */
    function crowded(k2, reach, left) { if (!nowIn) return false; var d2 = (k2 * 60 - p.now.min) * (left ? -1 : 1); return d2 > -70 && d2 < reach; }
    var gmax = Math.max(30, Math.max.apply(null, H.map(function (x) { return x.gust; })));
    function WY(v) { return 100 - v / gmax * 62; }
    for (k = h0; k <= h1; k++) {
      var x = (k - h0) * colW, hr = H[k - h0];
      if ((k - h0) % 2 === 0) axis += '<span style="left:' + fx(x) + '%"' + (k === h0 ? ' class="first"' : (k === h1 ? ' class="last"' : '')) + '>' + U.pad2(k) + '</span>';
      if ((k - h0) % 2 === 1) { var d = F.describe(hr.code), dark = (k * 60 < day.sunrise || k * 60 > day.sunset); icons += '<span style="left:' + fx(x) + '%" title="' + esc(U.pad2(k) + ':00 ' + d.label) + '">' + icon(dark && d.icon === 'sun' ? 'rest' : d.icon, 17) + '</span>'; }
      if ((k - h0) % 3 === 2 && k < h1) {
        if (!crowded(k, 230, tempLeft)) labels += '<span class="g-pt" style="left:' + fx(x) + '%;top:' + fx(Y(hr.temp)) + '%">' + U.r0(hr.temp) + '\u00b0</span>';
        if (!crowded(k, 420, windLeft)) windLabels += '<span class="g-wl" style="left:' + fx(x) + '%;top:' + fx(WY(hr.gust)) + '%">' + U.r0(hr.wind) + '</span>';
      }
    }
    var cols = '';
    for (k = h0; k < h1; k++) {
      var hh = day.hours[k], dd = F.describe(hh.code), r2 = day.rain[k] || 0, p2 = day.prob[k];
      cols += '<i title="' + esc(U.pad2(k) + ':00 ' + dd.label + ', ' + U.r0(hh.temp) + '\u00b0, feels ' + U.r0(hh.feels) + '\u00b0, wind ' + U.r0(hh.wind) + ' km/h, gusts ' + U.r0(hh.gust) + (r2 >= 0.1 ? ', rain ' + r2.toFixed(1) + ' mm' : (p2 != null ? ', ' + p2 + '% chance of rain' : '')) +
        (cmp && cmp.tLo[k] != null && cmp.tLo[k + 1] != null ? '. Models: ' + F.rangeText((cmp.tLo[k] + cmp.tLo[k + 1]) / 2, (cmp.tHi[k] + cmp.tHi[k + 1]) / 2, 0) + '\u00b0' + (cmp.rHi[k] != null ? ', rain ' + (cmp.rHi[k] < 0.05 ? 'none' : F.rangeText(cmp.rLo[k], cmp.rHi[k], 1) + ' mm') : '') : '')) + '"></i>';
    }
    var nowHtml = '';
    if (nowIn) {
      var nw = p.nowWx, nx = fx(X(p.now.min)), side = tempLeft ? ' left' : '', yT = Y(nw.temp), yF = Y(nw.feels), gapY = 13;
      var upper = Math.min(yT, yF), lower = Math.max(yT, yF);                   // keep the two chips from sitting on top of each other
      if (lower - upper < gapY) { var mid = (upper + lower) / 2; upper = mid - gapY / 2; lower = mid + gapY / 2; }
      if (upper < 8) { lower += 8 - upper; upper = 8; }
      if (lower > 92) { upper -= lower - 92; lower = 92; }
      labels += '<i class="g-dot feels" style="left:' + nx + '%;top:' + fx(yF) + '%"></i><i class="g-dot" style="left:' + nx + '%;top:' + fx(yT) + '%"></i>' +
        '<span class="g-chip temp' + side + '" style="left:' + nx + '%;top:' + fx(yT <= yF ? upper : lower) + '%" data-testid="chip-now-temp">' + U.r0(nw.temp) + '\u00b0</span>' +
        '<span class="g-chip feels' + side + '" style="left:' + nx + '%;top:' + fx(yT <= yF ? lower : upper) + '%" data-testid="chip-now-feels">feels ' + U.r0(nw.feels) + '\u00b0</span>';
      windLabels += '<i class="g-dot wind" style="left:' + nx + '%;top:' + fx(WY(nw.wind)) + '%"></i>' +
        '<span class="g-chip wind' + (windLeft ? ' left' : '') + '" style="left:' + nx + '%;top:' + fx(U.clamp(WY(nw.wind) - 22, 20, 80)) + '%" data-testid="chip-now-wind">' + nw.wind + ' km/h' + DOT + 'gusts ' + nw.gust + '</span>';
      nowHtml = '<div class="g-now' + (X(p.now.min) > 90 ? ' right' : (X(p.now.min) < 10 ? ' left' : '')) + '" style="left:' + nx + '%"><span>Now</span></div>';
    }
    var wsvg = '<svg class="g-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
      '<polygon class="g-gustfill" points="0,100 ' + H.map(function (x2, i) { return fx(i * colW) + ',' + fx(WY(x2.gust)); }).join(' ') + ' 100,100"/>' +
      '<polyline class="g-wind" points="' + H.map(function (x3, i) { return fx(i * colW) + ',' + fx(WY(x3.wind)); }).join(' ') + '"/></svg>';

    /* the day's blocks */
    function blk(cls, a, b, label, tip) { return '<div class="blk ' + cls + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + ' style="left:' + fx(X(a)) + '%;width:' + fx(Math.max(0.8, X(b) - X(a))) + '%"><span>' + esc(label) + '</span></div>'; }
    var track = '', legend = [], walked = rep && rep.sessions.filter(function (s) { return s.label === 'Dog walk'; }).length > 0;
    if (!walked) { track += blk('walk', T.walkStart, T.walkEnd, 'Walk', 'Dog walk window'); legend.push('<span><i class="dot walk"></i>Dog walk ' + esc(p.cfg.walk.start) + DASH + esc(p.cfg.walk.end) + '</span>'); }
    if (rep) rep.sessions.forEach(function (s) {
      var w = X(s.end) - X(s.start);
      track += blk('done', s.start, s.end, w >= 15 ? s.label : '', s.label + ', done ' + U.hhmm(s.start) + DASH + U.hhmm(s.end));
      legend.push('<span><i class="dot done"></i>' + esc(s.label) + ' ' + U.hhmm(s.start) + DASH + U.hhmm(s.end) + '</span>');
    });
    var o = null;
    if (p.target.date === date) o = p.top[0];
    else if (!isToday) (p.week7 || []).forEach(function (e) { if (e.date === date) o = e.pick; });
    if (o && o.window) { track += blk('sess', o.window.start, o.window.end, (X(o.window.end) - X(o.window.start)) >= 10 ? o.short : '', o.label + ', planned'); legend.push('<span><i class="dot sess"></i>' + esc(o.short) + ' ' + win(o.window) + ' (plan)</span>'); }
    var busy = (p.busy && p.busy[date]) || [];
    busy.forEach(function (b) { track += '<div class="blk busy" title="' + esc('In your calendar: ' + (b.title || 'busy') + ', ' + U.hhmm(b.start) + DASH + U.hhmm(b.end)) + '" style="left:' + fx(X(b.start)) + '%;width:' + fx(Math.max(0.8, X(b.end) - X(b.start))) + '%"></div>'; });
    if (busy.length) legend.push('<span><i class="dot busy"></i>In your calendar</span>');

    /* the short version in words */
    var hiH = h0, loH = h0;
    for (k = h0; k <= h1; k++) { if (day.hours[Math.min(k, 24)].temp > day.hours[Math.min(hiH, 24)].temp) hiH = k; if (day.hours[Math.min(k, 24)].temp < day.hours[Math.min(loH, 24)].temp) loH = k; }
    var gustH = h0, windTop = 0;
    for (k = h0; k <= h1; k++) { var q = day.hours[Math.min(k, 24)]; if (q.gust > day.hours[Math.min(gustH, 24)].gust) gustH = k; windTop = Math.max(windTop, q.wind); }
    var rainText, rainNote;
    if (wetHours.length) { rainText = (Math.round(rainTotal * 10) / 10).toFixed(1) + ' mm'; rainNote = U.pad2(wetHours[0]) + ':00' + DASH + U.pad2(wetHours[wetHours.length - 1] + 1) + ':00'; }
    else if (bestProb >= 30) { rainText = bestProb + '% chance'; rainNote = 'around ' + U.pad2(bestProbH) + ':00'; }
    else { rainText = 'Dry'; rainNote = bestProb > 0 ? 'at most ' + bestProb + '% chance' : 'no rain expected'; }
    var facts = [
      { label: 'High', value: U.r0(day.hours[Math.min(hiH, 24)].temp) + '\u00b0', note: 'at ' + U.pad2(hiH) + ':00' },
      { label: 'Low', value: U.r0(day.hours[Math.min(loH, 24)].temp) + '\u00b0', note: 'at ' + U.pad2(loH) + ':00, feels ' + U.r0(day.hours[Math.min(loH, 24)].feels) + '\u00b0' },
      { label: 'Rain', value: rainText, note: rainNote },
      { label: 'Wind', value: U.r0(windTop) + ' km/h', note: 'gusts ' + U.r0(day.hours[Math.min(gustH, 24)].gust) + ' near ' + U.pad2(gustH) + ':00' }
    ];

    var h = '<section class="card" data-testid="card-day"><h3 class="card-title"><span data-testid="text-graph-day">' + esc(dayName) + '\u2019s weather</span>' +
      '<span class="seg mini" role="group" aria-label="Which day to show">' +
      '<button type="button" class="seg-btn' + (isToday ? ' on' : '') + '" data-act="wx-day" data-value="today" aria-pressed="' + isToday + '" data-testid="button-graph-today">Today</button>' +
      '<button type="button" class="seg-btn' + (isNext ? ' on' : '') + '" data-act="wx-day" data-value="next" aria-pressed="' + isNext + '" data-testid="button-graph-tomorrow">Tomorrow</button></span></h3>';
    h += '<p class="g-legend"><span><i class="ln temp"></i>Temperature</span><span><i class="ln feels"></i>Feels like</span>' + (cmp ? '<span><i class="dot band"></i>Model range</span>' : '') + '<span><i class="dot rain"></i>Rain (mm)</span><span><i class="dot chance"></i>Chance of rain</span></p>';
    h += '<div class="g" data-testid="graph-day" role="img" aria-label="' + esc(dayName + ': high ' + facts[0].value + ' ' + facts[0].note + ', low ' + facts[1].value + ' ' + facts[1].note + ', rain ' + rainText + ' ' + rainNote + ', wind up to ' + facts[3].value + (cmp ? '. ' + cmp.agree.label : '')) + '">' +
      '<div class="g-icons">' + icons + '</div>' +
      '<div class="g-plot">' + svg + labels + '<div class="g-cols" style="--n:' + n + '">' + cols + '</div></div>' +
      '<div class="g-windrow"><span class="g-y g-wname">Wind</span>' + wsvg + windLabels + '</div>' +
      '<div class="g-axis">' + axis + '</div>' +
      '<div class="tl-track tall">' + track + '</div>' + nowHtml + '</div>';
    h += '<p class="tl-legend">' + legend.join('') + '</p>';
    h += '<p class="tl-key">Grey shading = dark. Sunrise ' + U.hhmm(day.sunrise) + ', sunset ' + U.hhmm(day.sunset) + '. Wind row: speed in km/h, shaded up to the gusts.' + (cmp ? ' The pale band is the range between the models.' : '') + '</p>';
    h += '<div class="g-facts">' + facts.map(function (f) { return '<div class="wx-fact"><p class="tile-label">' + f.label + '</p><p class="tile-value">' + esc(f.value) + '</p><p class="tile-note">' + esc(f.note) + '</p></div>'; }).join('') + '</div>';

    h += modelsBlock(day, dayName);

    var w = isToday ? p.todayWalk : (p.target.date === date ? p.day.walk : null);
    if (walked) {
      var ws = rep.sessions.filter(function (s) { return s.label === 'Dog walk'; })[0];
      h += '<div class="walk-line">' + icon('dog', 18) + '<div><p><b>Dog walk done</b> <span class="by">' + U.hhmm(ws.start) + DASH + U.hhmm(ws.end) + '</span></p><p class="note">' + esc(ws.facts.filter(function (f) { return f.label !== 'Time' && f.label !== 'Load'; }).map(function (f) { return f.label === 'Battery' ? 'Body Battery ' + f.value : (f.label === 'Calories' ? f.value + ' kcal' : f.value); }).join(DOT)) + '</p></div></div>';
    } else if (w) {
      h += '<div class="walk-line">' + icon('dog', 18) + '<div><p><b>Dog walk ' + esc(p.cfg.walk.start) + DASH + esc(p.cfg.walk.end) + '</b>' + (isToday && w.done ? ' <span class="by">window has passed</span>' : '') + '</p>' +
        '<p class="note">' + esc(w.note) + '</p><p class="note">Wear: ' + esc(w.wear || '') + '</p></div></div>';
    }
    return h + '</section>';
  }

  /* ---------- Last 7 days ---------- */
  var ACT_ICON = { ride: 'bike', run: 'run', row: 'row', weights: 'weights', yoga: 'yoga', walk: 'dog', other: 'muscle' };
  function week(p) {
    var w = p.week, S = IC.engine.SPORTS;
    var h = '<section class="card" data-testid="card-week"><h3 class="card-title">Last 7 days</h3>';
    var anyActs = w.days.some(function (d) { return d.acts.length > 0; });
    if (!p.connected && !anyActs) return h + '<p class="note">Connect Garmin in Settings to see your activities here. Until then the coach cannot check the “twice a week” and “not two days running” rules against what you really did.</p></section>';
    if (!p.connected) h += '<p class="note">Garmin is not connected, so this shows what the app suggested, not what you did.</p>';
    h += '<div class="week">' + w.days.map(function (d) {
      var acts = d.acts.filter(function (a) { return a.sport !== 'walk' || a.durationMin >= 20; });
      return '<div class="wd' + (d.label === 'Today' ? ' today' : '') + '"><p class="wd-name">' + esc(d.label) + '</p>' +
        (acts.length ? acts.map(function (a) {
          return '<p class="wd-act s-' + a.sport + '" title="' + esc((a.name || a.typeKey || a.sport) + (a.load ? ', load ' + a.load : '') + (a.avgHR ? ', avg ' + a.avgHR + ' bpm' : '')) + '">' + icon(ACT_ICON[a.sport] || 'muscle', 15) +
            '<span>' + esc(a.sport === 'walk' ? 'Walk' : (S[a.sport] ? S[a.sport].short : (a.name || 'Other'))) + '</span><span class="wd-min">' + esc(U.durText(a.durationMin)) + '</span></p>';
        }).join('') : '<p class="wd-none">' + (d.label === 'Today' ? 'Nothing yet' : 'Rest') + '</p>') + '</div>';
    }).join('') + '</div>';
    h += '<div class="counts">' + IC.engine.TRAIN.map(function (s) {
      var n = w.counts[s] || 0;
      return '<span class="count' + (n >= w.max ? ' full' : '') + '" title="' + esc(S[s].label + ': ' + n + ' of ' + w.max + ' allowed in 7 days') + '">' + icon(S[s].icon, 14) + esc(S[s].short) + ' <b>' + n + '/' + w.max + '</b></span>';
    }).join('') + '</div>';
    var diff = w.prevLoad > 0 ? Math.round((w.load - w.prevLoad) / w.prevLoad * 100) : null;
    h += '<p class="note">Training time ' + esc(U.durText(w.minutes)) + DOT + 'load ' + w.load +
      (diff == null ? '' : ' (' + (diff >= 0 ? '+' : '') + diff + '% on the week before)') + '</p>';
    return h + '</section>';
  }

  /* ---------- Weather: now, and the week ---------- */
  function weather(p, S) {
    var n = p.nowWx, days = p.wxDays || [], shown = graphDate(p, S);
    if (!n && !days.length) return '';
    var h = '<section class="card wx" data-testid="card-weather"><h3 class="card-title">Weather now <span class="title-note">' + esc(p.cfg.place.name) + '</span></h3>';
    if (n) {
      var d = F.describe(n.code), icn = (!n.isDay && d.icon === 'sun') ? 'rest' : d.icon;
      h += '<div class="wx-now"><div class="wx-main">' + icon(icn, 44) + '<div><p class="wx-temp" data-testid="text-temp">' + U.r0(n.temp) + '\u00b0</p><p class="wx-cond" data-testid="text-conditions">' + esc(d.label) + '</p></div></div>' +
        '<div class="wx-facts">' +
        '<div class="wx-fact"><p class="tile-label">Feels like</p><p class="tile-value" data-testid="text-feels">' + U.r0(n.feels) + '\u00b0</p></div>' +
        '<div class="wx-fact"><p class="tile-label">Wind chill</p><p class="tile-value" data-testid="text-chill">' + (n.chill == null ? DASH : U.r0(n.chill) + '\u00b0') + '</p>' + (n.chill == null ? '<p class="tile-note">' + (n.temp > 10 ? 'none above 10\u00b0' : 'no wind to speak of') + '</p>' : '') + '</div>' +
        '<div class="wx-fact"><p class="tile-label">Wind</p><p class="tile-value" data-testid="text-wind">' + n.wind + ' <span class="unit-s">km/h</span></p><p class="tile-note">' + U.compass(n.dir) + DOT + 'gusts ' + n.gust + '</p></div>' +
        '</div></div>';
    }
    var start = 0;
    for (var i = 0; i < days.length; i++) if (days[i].date === p.today) start = i;
    var seven = days.slice(start, start + 7);
    if (days[start] && days[start].date === p.today) {
      var b = F.brief(days[start], { isToday: true, nowMin: p.now.min });
      h += '<div class="wx-brief" data-testid="wx-brief"><p class="wx-head" data-testid="text-headline">' + esc(b.headline) + '</p><p class="wx-sum" data-testid="text-summary">' + esc(b.summary) + '</p>' +
        (b.watch ? '<p class="wx-watch" data-testid="text-watch">' + icon('alert', 15) + '<span>' + esc(b.watch) + '</span></p>' : '') + '</div>';
    }
    if (seven.length) {
      var split = [];
      h += '<h4 class="mini-title">Next 7 days</h4><div class="wx7">' + seven.map(function (dd, k) {
        var w = F.describe(dd.code), n2 = (dd.models || []).length, mixed = n2 >= 2 && dd.wetModels > 0 && dd.wetModels < n2;
        if (mixed) split.push(U.dayShort(dd.date) + ' (' + dd.wetModels + ' of ' + n2 + ' expect rain)');
        var ag = dd.cmp && dd.cmp.agree.n >= 2 ? dd.cmp.agree : null;
        var tip = w.label + ', wind to ' + U.r0(dd.windMax) + ' km/h, gusts ' + U.r0(dd.gustMax) + (ag ? '. ' + ag.label : '') + (n2 >= 2 ? '. ' + dd.models.map(function (m) { return m.name + ' ' + U.r0(m.tmax) + '\u00b0/' + U.r0(m.tmin) + '\u00b0 ' + m.rain + ' mm'; }).join('; ') : '');
        return '<button type="button" class="wx7-d' + (k === 0 ? ' today' : '') + (dd.date === shown ? ' sel' : '') + '" data-act="wx-date" data-value="' + dd.date + '" aria-pressed="' + (dd.date === shown) + '" data-testid="button-day-' + dd.date + '" title="' + esc(tip) + '"><span class="wx7-n">' + (k === 0 ? 'Today' : esc(U.dayShort(dd.date))) + '</span>' + icon(w.icon, 20) +
          '<span class="wx7-hi">' + U.r0(dd.tmax) + '\u00b0</span><span class="wx7-lo">' + U.r0(dd.tmin) + '\u00b0</span>' +
          '<span class="wx7-r' + (dd.rainSum >= 0.2 ? ' wet' : '') + '">' + (dd.rainSum >= 0.2 ? dd.rainSum.toFixed(1) : DASH) + '</span><span class="wx7-w">' + U.r0(dd.windMax) + '</span>' +
          (ag ? '<span class="wx7-m lvl-' + ag.level + '"><span class="lg">' + esc(ag.chip) + '</span><span class="sm">' + (ag.wetN === 0 ? 'Dry' : (ag.wetN === ag.n ? 'Wet' : ag.wetN + '/' + ag.n)) + '</span></span>' : '<span class="wx7-m none">' + DASH + '</span>') + '</button>';
      }).join('') + '</div><p class="tl-key">Rows: high, low, rain (mm), strongest wind (km/h), and how many models expect rain (green = they agree, amber = mostly, red = they disagree). Click a day to see its graph and model table.</p>';
      var m = p.wxModels || [];
      h += '<p class="note wx-src">' + (m.length > 1 ? 'Blend of ' + m.length + ' forecast models: ' + esc(U.listNames(m.map(function (x) { return x.name; }))) + '.' : 'Single forecast (the model blend was not available this time).') +
        (split.length ? ' The models disagree about rain on ' + esc(U.listNames(split)) + '.' : '') + '</p>';
    }
    return h + '</section>';
  }

  /* ---------- Rain: is it raining, when does it start or stop ---------- */
  function rainBars(list, w, h, wide) {
    var n = list.length, max = 1, i, o = '', bw = w / n, base = h - 13;
    for (i = 0; i < n; i++) max = Math.max(max, list[i].mm);
    for (i = 0; i < n; i++) {
      var b = list[i], bh = b.mm < 0.05 ? 0 : Math.max(3, b.mm / max * (base - 2)), pr = b.prob == null ? 100 : b.prob;
      o += '<rect class="rb-0" x="' + fx(i * bw + 1) + '" y="' + (base - 2) + '" width="' + fx(bw - 2) + '" height="2" rx="1"/>';
      if (bh) o += '<rect class="rb" x="' + fx(i * bw + 1) + '" y="' + fx(base - bh) + '" width="' + fx(bw - 2) + '" height="' + fx(bh) + '" rx="1.5" opacity="' + (0.4 + 0.6 * pr / 100).toFixed(2) + '"><title>' + U.pad2(b.h) + ':00 ' + b.mm.toFixed(1) + ' mm' + (b.prob == null ? '' : ', ' + U.r0(b.prob) + '% chance') + '</title></rect>';
      if (i % 3 === 0) o += '<text x="' + fx(i * bw + 1) + '" y="' + (h - 2) + '">' + U.pad2(b.h) + '</text>';
    }
    if (wide) o += '<text class="rb-max" x="' + w + '" y="9" text-anchor="end">tallest bar ' + max.toFixed(1) + ' mm/h</text>';
    return '<svg class="rbars' + (wide ? ' wide' : '') + '" viewBox="0 0 ' + w + ' ' + h + '"' + (wide ? ' preserveAspectRatio="none"' : ' width="' + w + '" height="' + h + '"') + ' aria-hidden="true">' + o + '</svg>';
  }
  function rainCard(p, S) {
    var r = p.rainNow;
    if (!r) return '';
    function row(k, v) { return '<div class="kv"><dt>' + k + '</dt><dd>' + v + '</dd></div>'; }
    function mm(v) { return v < 0.05 ? 'None' : v.toFixed(1) + ' mm'; }
    var st = r.stats, sub = r.sub.charAt(0).toUpperCase() + r.sub.slice(1), today = null;
    (p.wxDays || []).forEach(function (d) { if (d.date === p.today) today = d; });
    var ag = today && today.cmp && today.cmp.agree.n >= 2 ? today.cmp.agree : null;
    var h = '<section class="card rainc is-' + r.state + '" data-testid="card-rain"><h3 class="card-title">' + icon('umbrella', 16) + 'Rain<span class="title-note">next 12 hours</span></h3>';
    h += '<div class="rain-top"><div class="rain-words"><p class="rain-head" data-testid="text-rain">' + esc(r.head) + '</p><p class="rain-sub" data-testid="text-rain-sub">' + esc(sub) + '</p></div>' +
      '<div class="rain-mini" title="Rain for each of the next 12 hours; taller = more, paler = less likely">' + rainBars(r.bars, 168, 50, false) + '</div></div>';
    h += '<p class="rain-radar" data-testid="text-rain-radar">' + icon('radar', 14) + '<span>' + (r.radar ? 'Radar at ' + clockOf(p.rainObsAt * 1000) + ': ' + esc(r.radar.charAt(0).toLowerCase() + r.radar.slice(1)) + '.' : 'Radar reading not available right now; this is the forecast only.') + '</span></p>';
    h += '<details class="rain-more" data-key="rain-more"' + (S.open['rain-more'] ? ' open' : '') + ' data-testid="rain-more"><summary><span class="more">' + icon('chevron', 15) + '<span>Totals and the next 24 hours</span></span></summary>' +
      '<div class="rain-chart" role="img" aria-label="Rain for each of the next 24 hours">' + rainBars(r.hours, 440, 92, true) + '</div>' +
      '<dl class="kvs" data-testid="list-rain">' + row('Next hour', mm(st.next1)) + row('Next 3 hours', mm(st.next3)) + row('Next 12 hours', mm(st.next12)) + row('Rest of today', mm(st.today)) +
      (st.tomorrow == null ? '' : row('Tomorrow', mm(st.tomorrow))) + (st.probMax == null ? '' : row('Highest chance, next 12 h', U.r0(st.probMax) + '%')) +
      (ag ? row('Models, today', ag.wetN === 0 ? 'All ' + ag.n + ' dry' : ag.wetN + ' of ' + ag.n + ' wet, up to ' + ag.rainMax.toFixed(1) + ' mm') : '') + '</dl>' +
      '<p class="tl-key">Start and stop times come from the hourly forecast, so read them as right to about an hour. The radar line is what is actually falling now, and can show rain the forecast missed.</p></details>';
    return h + '</section>';
  }
  /* The radar map itself lives in radar.js; app.js moves it into this card after every redraw. */
  function radarCard() {
    return '<section class="card" data-testid="card-radar"><h3 class="card-title">' + icon('radar', 16) + 'Rain radar<span class="title-note">the last hour</span></h3><div id="radar-host"></div></section>';
  }

  /* ---------- Body map: green fresh, orange recovering, red overworked ---------- */
  function hue(f) { return U.curve([[0, 140], [0.35, 105], [0.5, 55], [0.85, 35], [1.2, 14], [1.8, 0]], f); }
  function tone(f) { return 'hsl(' + Math.round(hue(f)) + ', 64%, ' + (f >= 1.2 ? 48 : 46) + '%)'; }
  function figure(parts, back) {
    function col(k) { return parts ? tone(parts[k].fatigue) : 'var(--line)'; }
    function tip(k) { return parts ? '<title>' + esc(parts[k].label + ': ' + parts[k].word.toLowerCase() + ', ' + parts[k].when) + '</title>' : ''; }
    function ell(k, cx, cy, rx, ry) { return [cx, 100 - cx].map(function (x) { return '<ellipse class="m" cx="' + x + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + col(k) + '">' + tip(k) + '</ellipse>'; }).join(''); }
    function path(k, dd) { return '<path class="m" d="' + dd + '" fill="' + col(k) + '">' + tip(k) + '</path>'; }
    var g = '<g class="bone"><circle cx="50" cy="15" r="10"/><rect x="46" y="24" width="8" height="8" rx="2"/>' +
      '<ellipse cx="19" cy="92" rx="5" ry="13"/><ellipse cx="81" cy="92" rx="5" ry="13"/><circle cx="17" cy="109" r="4"/><circle cx="83" cy="109" r="4"/>' +
      '<ellipse cx="41" cy="163" rx="6" ry="5"/><ellipse cx="59" cy="163" rx="6" ry="5"/><ellipse cx="40" cy="216" rx="7" ry="4"/><ellipse cx="60" cy="216" rx="7" ry="4"/>' +
      (back ? '' : '<path d="M37 93H63L66 105H34Z"/>') + '</g>';
    g += ell('shoulders', 29, 40, 9, 7.5) + ell(back ? 'triceps' : 'biceps', 23, 62, 6, 13.5);
    if (!back) {
      g += path('chest', 'M49 33H40Q33 35 33 44Q34 54 44 55H49Z') + path('chest', 'M51 33H60Q67 35 67 44Q66 54 56 55H51Z');
      g += '<rect class="m" x="37.5" y="57" width="25" height="34" rx="7" fill="' + col('core') + '">' + tip('core') + '</rect>';
      g += ell('quads', 41.5, 132, 9.5, 27) + ell('calves', 41, 190, 6.5, 21);
    } else {
      g += path('back', 'M35 33H65Q68 46 62 58L60 76H40L38 58Q32 46 35 33Z');
      g += '<rect class="m" x="40" y="78" width="20" height="13" rx="4" fill="' + col('lowerBack') + '">' + tip('lowerBack') + '</rect>';
      g += ell('glutes', 42.2, 103, 8.6, 10) + ell('hamstrings', 41.5, 138, 9, 22) + ell('calves', 41, 189, 7.5, 20);
    }
    return '<figure class="fig"><svg viewBox="0 0 100 222" role="img" aria-label="' + (back ? 'Back' : 'Front') + ' of the body, coloured by muscle freshness">' + g + '</svg><figcaption>' + (back ? 'Back' : 'Front') + '</figcaption></figure>';
  }
  function body(p) {
    var b = p.body, known = b && b.known, parts = known ? b.parts : null;
    var h = '<section class="card" data-testid="card-body"><h3 class="card-title">Muscle freshness</h3><div class="body-wrap"><div class="figs">' + figure(parts, false) + figure(parts, true) + '</div><div class="body-list">';
    if (!known) h += '<p class="note">' + (p.connected ? 'No activities in the last two weeks, so everything counts as fresh.' : 'Connect Garmin in Settings and this picture colours in from your real activities.') + '</p>';
    else {
      var all = Object.keys(parts).map(function (k) { return parts[k]; }).sort(function (x, y) { return y.fatigue - x.fatigue; });
      var busy = all.filter(function (x) { return x.state !== 'fresh'; }), fresh = all.filter(function (x) { return x.state === 'fresh'; });
      if (busy.length) h += '<ul class="body-ul">' + busy.map(function (x) {
        return '<li><i class="sw" style="background:' + tone(x.fatigue) + '"></i><div><p><b>' + esc(x.label) + '</b> <span class="st-' + x.state + '">' + esc(x.word) + '</span></p><p class="note">' + esc(x.when) + DOT + 'fresh in about ' + x.freshIn + (x.freshIn === 1 ? ' day' : ' days') + '</p></div></li>';
      }).join('') + '</ul>';
      if (fresh.length) h += '<p class="fresh-line"><i class="sw" style="background:' + tone(0) + '"></i><span><b>Fresh:</b> ' + esc(fresh.map(function (x) { return x.label.toLowerCase(); }).join(', ')) + '</span></p>';
    }
    h += '</div></div><div class="scale" aria-hidden="true"><div class="scale-bar"></div><div class="scale-words"><span>Fresh</span><span>Recovering</span><span>Overworked</span></div></div>';
    var at = p.attention;
    if (known && at && at.known) {
      var gapOf = function (x) { return x.since == null ? '2 weeks+' : x.since + (x.since === 1 ? ' day' : ' days'); };
      h += '<div class="attn" data-testid="attention">' +
        '<p>' + icon('weights', 16) + '<span><b>Train next:</b> ' + (at.work.length ? esc(at.work.slice(0, 5).map(function (x) { return x.label.toLowerCase() + ' (' + gapOf(x) + ')'; }).join(', ')) + '. <span class="muted">Fresh, and longest without strength work.</span>' : 'nothing is overdue for strength work.') + '</span></p>' +
        (at.rest.length ? '<p>' + icon('rest', 16) + '<span><b>Rest:</b> ' + esc(at.rest.map(function (x) { return x.label.toLowerCase(); }).join(', ')) + '. <span class="muted">Sessions that lean on these are ranked lower.</span></span></p>' : '') + '</div>';
    }
    return h + '</section>';
  }

  /* ---------- The next seven days ---------- */
  function plan7(p, S) {
    var W = p.week7 || [];
    if (!W.length) return '';
    var h = '<section class="card" data-testid="card-plan7"><h3 class="card-title">Your next 7 days <span class="title-note">' + (S.manual ? 're-planned when you update' : 're-planned every hour') + '</span></h3><ol class="p7">';
    W.forEach(function (e, i) {
      var o = e.pick, d = e.day, w = F.describe(d.code), name = e.date === p.today ? 'Today' : (U.dayDiff(p.today, e.date) === 1 ? 'Tomorrow' : U.dayLong(e.date));
      var why = !o ? '' : (o.id === 'rest' ? (o.why && o.why[0]) || '' : (o.id === 'ride' ? o.cond : (e.rideOk === false && !e.rideRule && i > 0 ? 'No ride: ' + String(e.rideNote || '').charAt(0).toLowerCase() + String(e.rideNote || '').slice(1) : (o.id === 'weights' && o.focus ? '' : o.cond))));
      if (i === 0 && o && o.id !== 'ride' && o.id !== 'rest') why = '';
      h += '<li class="p7-row' + (i === 0 ? ' first' : '') + '" data-testid="row-plan-' + e.date + '">' +
        '<div class="p7-day"><b>' + esc(name) + '</b><span>' + esc(U.prettyDate(e.date).split(' ').slice(1).join(' ').replace(/(\w{3})\w*$/, '$1')) + '</span></div>' +
        '<div class="p7-what">' + (o ? '<p class="p7-name">' + icon(o.icon, 17) + '<b>' + esc(o.label) + '</b></p><p class="note">' + esc(o.session ? o.session.title : '') + (why ? DOT + esc(why) : '') + '</p>' : '<p class="note">No plan yet</p>') + '</div>' +
        '<div class="p7-when">' + (o && o.window ? '<b>' + win(o.window) + '</b><span>' + esc(U.durText(o.durationMin)) + (o.session && o.session.effort ? DOT + esc(o.session.effort) : '') + '</span>' : '<span>' + (o ? 'No training' : '') + '</span>') + '</div>' +
        '<div class="p7-wx" title="' + esc(w.label) + '">' + icon(w.icon, 16) + '<span>' + U.r0(d.tmin) + DASH + U.r0(d.tmax) + '\u00b0</span>' + (d.rainSum >= 0.2 ? '<span class="look-rain">' + d.rainSum.toFixed(1) + ' mm</span>' : '') + '</div></li>';
    });
    h += '</ol>';
    var c = S.cal || {}, cc = p.cfg.calendar || {}, y = c.sync || {};
    h += '<div class="cal-line" data-testid="status-calendar">' + icon('plan', 17);
    if (!cc.enabled || !cc.id) h += '<p>Want these in your calendar, with your past workouts?</p><button type="button" class="btn small" data-act="settings-cal" data-testid="button-add-calendar">Add to my calendar</button>';
    else if (c.status && c.status !== 'granted') h += '<p><b>Calendar access is switched off.</b> Allow Health Coach in System Settings, Privacy &amp; Security, Calendars.</p><button type="button" class="btn small" data-act="pane" data-which="calendarPrivacy">Open settings</button>';
    else if (y.error) h += '<p><b>The calendar could not be updated.</b> ' + esc(y.error) + '</p><button type="button" class="btn small" data-act="cal-sync">Try again</button>';
    else if (c.syncing) h += '<p>Updating your calendar\u2026</p>';
    else h += '<p>In your calendar <b>' + esc(cc.name || 'calendar') + '</b>' + (y.at ? DOT + 'updated ' + clockOf(y.at) : '') + (y.count != null ? DOT + y.plans + ' planned, ' + y.acts + ' done' : '') + '</p><button type="button" class="btn small" data-act="cal-sync" data-testid="button-cal-sync">Sync now</button>';
    return h + '</div></section>';
  }

  function notToday(p) {
    if (!p.notToday.length) return '';
    return '<section class="card" data-testid="card-ruled-out"><h3 class="card-title">Ruled out ' + dayWord(p) + '</h3><ul class="out">' + p.notToday.map(function (o) {
      return '<li>' + icon(o.icon, 18) + '<div><p><b>' + esc(o.label) + '</b></p><p class="note">' + esc(o.reason) + '</p></div></li>';
    }).join('') + '</ul></section>';
  }

  function notice(p) {
    if (p.target.isToday) return '';
    if (p.target.reason === 'done' && p.todayReport && p.todayReport.trained) return '';   // the Today card says it
    var S = IC.engine.SPORTS, text;
    if (p.target.reason === 'done') {
      var names = p.doneToday.map(function (a) { return (S[a.sport] ? S[a.sport].label : a.name) + ' (' + U.durText(a.durationMin) + ')'; });
      text = 'Today\u2019s training is done: ' + U.listNames(names) + '. Here is the plan for tomorrow.';
    } else text = 'It is too late to fit a session in before ' + p.cfg.lastFinish + ' today. Here is the plan for tomorrow.';
    return '<div class="notice">' + icon('check', 18) + '<p>' + esc(text) + '</p></div>';
  }

  function render(S) {
    var p = S.plan;
    var rep = p.todayReport, trained = rep && rep.trained;
    var h = '<div class="layout"><div class="col-main">' + askCard(S) + notice(p) + (trained ? todayCard(p) : '') + hero(p, S) + review(p, S) + (rep && !trained ? todayCard(p) : '');
    if (p.top.length > 1) {
      h += '<h3 class="section-title">The next two best options</h3><div class="alts">' + p.top.slice(1).map(function (o, i) { return alt(o, i + 2, S); }).join('') + '</div>';
    }
    h += plan7(p, S) + notToday(p) + '</div>';
    h += '<aside class="col-side">' + readiness(p, S) + weather(p, S) + rainCard(p, S) + dayGraph(p, S) + radarCard() + body(p) + week(p) + '</aside></div>';
    h += '<p class="foot">Health Coach ' + esc(S.info.version || '') + DOT + 'Weather: Open-Meteo, ' + ((p.wxModels || []).length > 1 ? (p.wxModels.length + ' models blended') : 'single forecast') + DOT + 'Radar: RainViewer' + DOT + 'Your data stays on this Mac' + DOT + '<button type="button" class="link" data-act="help">How the coach decides</button></p>';
    return h;
  }

  /* ---------- Banners ---------- */
  function banner(kind, text, actions) {
    return '<div class="banner ' + kind + '" role="status">' + icon(kind === 'info' ? 'info' : 'alert', 18) + '<p>' + text + '</p>' +
      (actions || []).map(function (a) { return '<button type="button" class="btn small" data-act="' + a[0] + '"' + (a[2] ? ' data-url="' + esc(a[2]) + '"' : '') + '>' + esc(a[1]) + '</button>'; }).join('') + '</div>';
  }
  var KEY_PAGE = 'https://connect.garmin.com/app/settings/personalApiToken';
  function banners(S) {
    var h = '', g = S.garminState || {};
    if (S.keys && S.keys.error) h += banner('warn', esc(S.keys.error), [['settings', 'Open Settings']]);
    if (g.status === 'no_key') h += banner('info', '<b>Garmin is not connected yet.</b> Paste your Personal API key in Settings and the coach will use your sleep, HRV, Body Battery and activities. Until then it plans from the weather and your rules.', [['settings', 'Open Settings'], ['open', 'Get a key', KEY_PAGE]]);
    else if (g.status === 'rejected') h += banner('warn', '<b>Garmin did not accept your key.</b> Personal keys expire after the period you chose (30 days to 1 year). Create a new one and paste it in Settings.' + (g.haveOld ? ' Showing the last saved readings.' : ''), [['settings', 'Open Settings'], ['open', 'Garmin key page', KEY_PAGE]]);
    else if (g.status === 'rate_limited') h += banner('warn', '<b>Garmin asked the app to slow down.</b> ' + (g.haveOld ? 'Showing the last saved readings. ' : '') + (S.manual ? 'Press Update everything again' : 'It will try again') + (g.retryAt ? ' after ' + clockOf(g.retryAt) : ' later') + '.');
    else if (g.status === 'offline') h += banner('warn', '<b>Could not reach Garmin.</b> ' + (g.haveOld ? 'Showing the last saved readings' + (g.oldAt ? ' from ' + clockOf(g.oldAt) : '') + '.' : 'Check the internet connection.'), [['refresh', 'Try again']]);
    else if (g.status === 'error') h += banner('warn', '<b>Garmin answered with an error</b> (' + esc(g.detail || 'unknown') + '). ' + (g.haveOld ? 'Showing the last saved readings.' : 'The plan uses the weather and your rules for now.'), [['refresh', 'Try again']]);
    else if (g.status === 'partial' && g.failed && g.failed.length) h += banner('info', 'Some Garmin readings did not load this time: ' + esc(U.listNames(g.failed)) + '. The plan uses what arrived.');
    if (S.weatherStale) h += banner('warn', '<b>Could not update the forecast.</b> Using the one saved at ' + clockOf(S.weatherStale) + '.', [['refresh', 'Try again']]);
    return h;
  }

  function fatal(title, text) {
    return '<div class="fatal">' + icon('alert', 28) + '<h2>' + esc(title) + '</h2><p>' + esc(text) + '</p><button type="button" class="btn primary" data-act="refresh">Try again</button></div>';
  }

  /* The NAS copy before the first update of the day: one clear thing to do. */
  function needUpdate(title, text) {
    return '<div class="fatal idle" data-testid="card-need-update">' + icon('refresh', 28) + '<h2>' + esc(title) + '</h2><p>' + esc(text) + '</p><button type="button" class="btn primary big" data-act="refresh" data-testid="button-update-first">' + icon('refresh', 16) + 'Update everything</button></div>';
  }
  function waiting(title, text) {
    return '<div class="loading" data-testid="card-updating"><div class="spinner" aria-hidden="true"></div><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p></div>';
  }

  return { render: render, banners: banners, fatal: fatal, needUpdate: needUpdate, waiting: waiting, clockOf: clockOf };
})();
