/* Health Coach - "Send to Garmin" through Intervals.icu.
   Garmin's Personal API is read-only, so a workout cannot be put on the watch directly. Intervals.icu can: a planned
   workout on its calendar is uploaded to Garmin Connect when "Upload planned workouts" is ticked there.
   This file writes each session in Intervals.icu's workout text, checks text written by the AI against the same
   rules, and builds the event that is sent.

   The rules the text must keep, so that it arrives cleanly on a Garmin watch:
   - every step is one line: "- <cue> <duration> <target> intensity=<type>"
   - ONE kind of target per workout (heart-rate zones for run and row; heart rate or % of FTP for a ride; none for
     weights and yoga, which are a checklist of timed or "press lap" steps)
   - a repeat is a line on its own such as "3x", with one empty line before and after its block; never nested
   - no ramps (Garmin has none) and at most 50 steps */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
if (typeof require !== 'undefined' && !IC.advice) require('./advice.js');
IC.intervals = (function () {
  'use strict';
  var U = IC.util;

  var TYPE = { ride: 'Ride', run: 'Run', row: 'Rowing', weights: 'WeightTraining', yoga: 'Yoga' };
  var KINDS = ['warmup', 'active', 'interval', 'recovery', 'rest', 'cooldown'];
  var KIND_WORDS = { warmup: 'Warm-up', active: 'Main', interval: 'Effort', recovery: 'Recovery', rest: 'Rest', cooldown: 'Cool-down' };
  var MAX_STEPS = 50;

  /* minutes (halves allowed) -> "1h20m", "45m", "1m30s" */
  function dur(min) {
    var sec = Math.max(30, Math.round(min * 60)), h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + 'h' : '') + (m ? m + 'm' : '') + (s ? s + 's' : '');
  }
  function step(cue, min, target, kind, lap) {
    return '- ' + cue + ' ' + dur(min) + (target ? ' ' + target : '') + (lap ? ' press lap' : '') + ' intensity=' + kind;
  }
  /* A cue for the watch: short, plain letters only. Digits are left out on purpose, because a number next to
     a letter in the cue ("3 sets", "5k") can be read as a duration or a distance. */
  function cue(text) {
    var t = String(text || '').split(/[,(:]/)[0].replace(/[^A-Za-z \-&]/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length > 40 ? t.slice(0, 40).trim() : t;
  }
  function round5(v) { return Math.max(5, Math.round(v / 5) * 5); }

  /* ---------- The built-in workout text for one option ---------- */
  function build(o) {
    var D = o.durationMin || 45, I = o.intensity, L = [];
    function repeat(n, lines) { L.push('', n + 'x'); lines.forEach(function (x) { L.push(x); }); L.push(''); }
    if (o.id === 'ride') {
      if (I === 'quality' && D >= 110) {
        var steadyQ = D - 20 - 52 - 10;
        L.push(step('Easy spin', 20, 'Z1-Z2 HR', 'warmup'));
        repeat(4, [step('Hard on a climb or into the wind', 8, 'Z4 HR', 'interval'), step('Easy spin', 5, 'Z1-Z2 HR', 'recovery')]);
        if (steadyQ >= 10) L.push(step('Steady endurance', steadyQ, 'Z2 HR', 'active'));
        L.push(step('Easy spin home', steadyQ >= 10 ? 10 : 10 + Math.max(0, steadyQ), 'Z1 HR', 'cooldown'));
      } else if (I === 'steady' && D >= 100) {
        var rest = D - 30 - 45, before = round5(rest / 2), after = rest - before;
        L.push(step('Easy spin', 15, 'Z1-Z2 HR', 'warmup'));
        L.push(step('Steady endurance', before, 'Z2 HR', 'active'));
        repeat(3, [step('Tempo', 10, 'Z3 HR', 'interval'), step('Easy', 5, 'Z2 HR', 'recovery')]);
        if (after >= 5) L.push(step('Steady endurance', after, 'Z2 HR', 'active'));
        L.push(step('Easy spin home', 15 + (after >= 5 ? 0 : Math.max(0, after)), 'Z1 HR', 'cooldown'));
      } else {
        L.push(step('Gentle spin', 10, 'Z1 HR', 'warmup'));
        L.push(step('Easy endurance', Math.max(10, D - 20), 'Z2 HR', 'active'));
        L.push(step('Very easy spin home', 10, 'Z1 HR', 'cooldown'));
      }
    } else if (o.id === 'run') {
      if (I === 'quality' && D >= 30) {
        var n = Math.min(6, Math.floor((D - 15) / 5)), left = D - 15 - 5 * n;
        L.push(step('Easy jog', 10, 'Z1-Z2 HR', 'warmup'));
        repeat(n, [step('Hard', 3, 'Z4 HR', 'interval'), step('Easy jog', 2, 'Z1-Z2 HR', 'recovery')]);
        if (left >= 3) L.push(step('Easy jog', left, 'Z2 HR', 'active'));
        L.push(step('Walk', 5 + (left >= 3 ? 0 : Math.max(0, left)), 'Z1 HR', 'cooldown'));
      } else if (I === 'steady' && D >= 30) {
        L.push(step('Easy jog', 10, 'Z1-Z2 HR', 'warmup'));
        L.push(step('Steady', Math.max(5, D - 25), 'Z2 HR', 'active'));
        L.push(step('Tempo finish', 10, 'Z3 HR', 'interval'));
        L.push(step('Walk', 5, 'Z1 HR', 'cooldown'));
      } else {
        L.push(step('Brisk walk', 5, 'Z1 HR', 'warmup'));
        L.push(step('Easy jog', Math.max(5, D - 10), 'Z2 HR', 'active'));
        L.push(step('Walk', 5, 'Z1 HR', 'cooldown'));
      }
    } else if (o.id === 'row') {
      if (I === 'quality' && D >= 30) {
        var reps = Math.min(8, Math.floor((D - 11) / 3.5)), cool = D - 8 - 3.5 * reps;
        L.push(step('Warm-up with three hard bursts', 8, 'Z1-Z2 HR', 'warmup'));
        repeat(reps, [step('Hard', 2, 'Z4-Z5 HR', 'interval'), step('Light paddle', 1.5, 'Z1 HR', 'recovery')]);
        L.push(step('Light paddle', Math.max(3, cool), 'Z1 HR', 'cooldown'));
      } else if (I === 'steady' && D >= 30) {
        var w = Math.floor((D - 14) / 3), coolS = D - 5 - 3 * (w + 2);
        L.push(step('Easy strokes', 5, 'Z1-Z2 HR', 'warmup'));
        repeat(3, [step('Steady state', w, 'Z3 HR', 'interval'), step('Light paddle', 2, 'Z1 HR', 'recovery')]);
        L.push(step('Light paddle', Math.max(2, coolS), 'Z1 HR', 'cooldown'));
      } else {
        L.push(step('Easy strokes', 5, 'Z1 HR', 'warmup'));
        L.push(step('Steady and smooth', Math.max(5, D - 8), 'Z2 HR', 'active'));
        L.push(step('Light paddle', 3, 'Z1 HR', 'cooldown'));
      }
    } else if (o.id === 'weights') {
      var f = IC.advice.WEIGHTS[(o.focus && o.focus.id) || 'full'], sets = I === 'easy' ? 2 : 3;
      var finish = D >= 40 ? 6 : 4, each = Math.max(3, Math.floor((D - 5 - finish) / f.moves.length));
      finish = Math.max(3, D - 5 - each * f.moves.length);
      /* the detail goes in plain lines above the steps: only lines starting with "-" become steps on the watch */
      L.push(f.title + '. Dumbbells and bench.');
      L.push(I === 'easy' ? 'Two sets of each, lighter than usual.' : 'Three sets of each. Rest about a minute between sets.');
      f.moves.forEach(function (mv, i) { L.push(mv + ': ' + sets + ' sets of ' + String(f.reps[i]).replace(/\u2013/g, ' to ')); });
      L.push('Press the lap button when you finish each exercise.', '');
      L.push(step('Warm-up', 5, '', 'warmup'));
      f.moves.forEach(function (mv) { L.push(step(cue(mv), each, '', 'active', true)); });
      L.push(step('Core finisher', finish, '', 'active', true));
    } else if (o.id === 'yoga') {
      var third = Math.max(3, Math.floor((D - 10) / 3)), last = Math.max(3, D - 10 - 2 * third);
      if (I === 'recovery') {
        L.push(step('Slow breathing', 5, '', 'warmup'));
        L.push(step('Hips', third, '', 'active'), step('Hamstrings and calves', third, '', 'active'), step('Spine and shoulders', last, '', 'active'));
        L.push(step('Legs up the wall', 5, '', 'cooldown'));
      } else {
        L.push(step('Sun salutations', 5, '', 'warmup'));
        L.push(step('Standing poses', third, '', 'active'), step('Core poses', third, '', 'active'), step('Hips and hamstrings', last, '', 'active'));
        L.push(step('Lying relaxation', 5, '', 'cooldown'));
      }
    } else return '';
    return normalise(L.join('\n'));
  }

  /* ---------- Reading workout text ---------- */
  function normalise(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\\n/g, '\n').split('\n').map(function (l) { return l.replace(/\s+$/, '').replace(/^\s+(?=-|\d+x$)/, ''); });
    var out = [], inRepeat = false;
    lines.forEach(function (l) {
      if (l.replace(/^[*\u2022]\s+/, '- ') !== l) l = l.replace(/^[*\u2022]\s+/, '- ');
      var blank = l.trim() === '';
      if (blank && (!out.length || out[out.length - 1] === '')) return;        // one empty line at most
      var isRep = /^\d+x$/i.test(l.trim());
      if (isRep && !inRepeat && out.length && out[out.length - 1] !== '') out.push('');   // an empty line before a repeat (a repeat inside a repeat is left for the checks to refuse)
      if (blank) inRepeat = false; else if (isRep) inRepeat = true;
      out.push(blank ? '' : l);
    });
    while (out.length && out[out.length - 1] === '') out.pop();
    return out.join('\n');
  }

  var TIME = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i, DIST = /^(\d+(?:\.\d+)?)(km|mtr|mi)$/i;
  function targetKind(t) {
    if (!t) return null;
    if (/\b(HR|LTHR)\b/i.test(t)) return 'hr';
    if (/\bpace\b/i.test(t)) return 'pace';
    if (/%|\d\s*w\b|\bZ\d|\bSS\b|MMP/i.test(t)) return 'power';
    return 'other';
  }
  function parseStep(line) {
    var body = line.replace(/^-\s*/, ''), s = { cue: '', sec: 0, dist: '', target: '', kind: '', lap: false, ramp: false, raw: line, hasDur: false, badKind: '' };
    var mk = body.match(/\bintensity=([A-Za-z]+)/);
    if (mk) { s.kind = mk[1].toLowerCase(); if (KINDS.indexOf(s.kind) < 0) s.badKind = mk[1]; body = body.replace(mk[0], ' '); }
    if (/\bpress lap\b/i.test(body)) { s.lap = true; body = body.replace(/\bpress lap\b/i, ' '); }
    if (/\bramp\b/i.test(body)) s.ramp = true;
    var tok = body.split(/\s+/).filter(Boolean), at = -1;
    for (var i = 0; i < tok.length; i++) {
      var m = tok[i].match(TIME);
      if (m && tok[i] !== '' && (m[1] || m[2] || m[3])) { s.sec = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); at = i; break; }
      if (DIST.test(tok[i])) { s.dist = tok[i]; at = i; break; }
    }
    if (at < 0) { s.cue = tok.join(' '); return s; }
    s.hasDur = true;
    s.cue = tok.slice(0, at).join(' ');
    s.target = tok.slice(at + 1).filter(function (t) { return !/^\d+(-\d+)?rpm$/i.test(t); }).join(' ').replace(/\s*\(.*$/, '').trim();
    s.targetKind = targetKind(s.target);
    return s;
  }
  /* -> [{type:'note', text} | {type:'step', ...} | {type:'repeat', n, steps: [...]}] */
  function parse(text) {
    var items = [], open = null, problems = [];
    normalise(text).split('\n').forEach(function (line, idx, all) {
      var t = line.trim();
      if (t === '') { open = null; return; }
      var rep = t.match(/^(\d+)x$/i);
      if (rep) {
        if (open) problems.push('A repeat sits inside another repeat block');
        open = { type: 'repeat', n: parseInt(rep[1], 10), steps: [] };
        items.push(open);
        if (idx > 0 && all[idx - 1].trim() !== '') problems.push('The repeat line "' + t + '" needs an empty line before it');
        return;
      }
      if (/^-\s/.test(t)) { var st = parseStep(t); st.type = 'step'; (open ? open.steps : items).push(st); return; }
      if (/\b\d+\s*x$/i.test(t)) problems.push('The repeat must be on a line of its own, like "3x" (found "' + t + '")');
      if (open) problems.push('Text inside a repeat block: "' + t + '"');
      items.push({ type: 'note', text: t });
    });
    items.forEach(function (it) { if (it.type === 'repeat' && !it.steps.length) problems.push('A repeat line has no steps under it'); });
    return { items: items, problems: problems };
  }

  var SPORT_TARGET = { run: ['hr'], row: ['hr'], ride: ['hr', 'power'], weights: [], yoga: [] };
  var KIND_NAME = { hr: 'heart rate', power: 'power', pace: 'pace', other: 'an unknown target' };
  /* Checks workout text against the rules. minutes = the planned length (optional). */
  function lint(text, sport, minutes) {
    var pr = parse(text), errors = pr.problems.slice(), steps = [], total = 0, lines = 0, kinds = {};
    pr.items.forEach(function (it) {
      if (it.type === 'step') { steps.push(it); total += it.sec; lines++; }
      else if (it.type === 'repeat') { it.steps.forEach(function (s) { steps.push(s); total += s.sec * it.n; }); lines += it.steps.length + 1; if (!(it.n >= 2 && it.n <= 30)) errors.push('A repeat count of ' + it.n + ' is not sensible'); }
    });
    if (!steps.length) errors.push('No steps found (each step is a line starting with "- ")');
    steps.forEach(function (s, i) {
      if (!s.hasDur) errors.push('Step ' + (i + 1) + ' has no duration ("' + s.raw + '")');
      if (s.badKind) errors.push('Step ' + (i + 1) + ' has an unknown step type "' + s.badKind + '"');
      if (s.ramp) errors.push('Step ' + (i + 1) + ' is a ramp, which Garmin does not support');
      if (s.targetKind) kinds[s.targetKind] = (kinds[s.targetKind] || 0) + 1;
    });
    var used = Object.keys(kinds), allowed = SPORT_TARGET[sport] || ['hr', 'power', 'pace'];
    if (used.length > 1) errors.push('Mixes ' + U.listNames(used.map(function (k) { return KIND_NAME[k]; })) + ' targets; a Garmin workout needs one kind only');
    used.forEach(function (k) { if (allowed.indexOf(k) < 0) errors.push(allowed.length ? 'Uses ' + KIND_NAME[k] + ' targets; this workout must use ' + U.listNames(allowed.map(function (a) { return KIND_NAME[a]; })).replace(' and ', ' or ') : 'Has ' + KIND_NAME[k] + ' targets; weights and yoga steps should have none'); });
    if (allowed.length && used.length === 1 && steps.some(function (s) { return s.hasDur && !s.targetKind; })) errors.push('Some steps have no target; give every step the same kind of target');
    if (allowed.length && !used.length && steps.length) errors.push('No targets found; every step needs one');
    if (lines > MAX_STEPS) errors.push('Has ' + lines + ' steps; Garmin accepts at most ' + MAX_STEPS);
    var totalMin = Math.round(total / 60);
    if (minutes > 0 && steps.length && Math.abs(totalMin - minutes) > Math.max(5, minutes * 0.2)) errors.push('Adds up to ' + totalMin + ' min but the session is planned for ' + minutes + ' min');
    return { ok: errors.length === 0, errors: errors, items: pr.items, steps: steps, totalMin: totalMin, target: used[0] || null };
  }

  /* ---------- Words for the screen ---------- */
  function durWords(sec) { var m = Math.round(sec / 60); return sec < 60 ? sec + ' s' : (sec % 60 && sec < 600 ? Math.floor(sec / 60) + ' min ' + (sec % 60) + ' s' : U.durText(m)); }
  function targetWords(t) {
    if (!t) return '';
    var z = t.match(/^Z(\d)(?:-Z?(\d))?\s+HR$/i);
    if (z) return 'Zone ' + z[1] + (z[2] ? '\u2013' + z[2] : '') + ' heart rate';
    var pc = t.match(/^(\d+)(?:-(\d+))?%$/);
    if (pc) return pc[1] + (pc[2] ? '\u2013' + pc[2] : '') + '% of FTP';
    return t;
  }
  function describeStep(s) {
    return { kind: KIND_WORDS[s.kind] || (s.targetKind ? 'Step' : 'Step'), kindId: s.kind || 'active', cue: s.cue, time: s.dist ? s.dist.replace('mtr', ' m') : durWords(s.sec), target: targetWords(s.target), lap: s.lap };
  }

  /* ---------- What is sent ---------- */
  function externalId(date, id) { return 'health-coach-' + date + '-' + id; }
  function title(o) { return o.label + (o.session && o.session.title ? ': ' + o.session.title : ''); }
  function payload(o, date, description) {
    return {
      category: 'WORKOUT',
      start_date_local: date + 'T00:00:00',
      type: TYPE[o.id],
      name: title(o),
      description: description,
      external_id: externalId(date, o.id)
    };
  }

  /* The text that will be sent for this option: the AI's if it passes every check, otherwise the built-in one. */
  function choose(o, aiText) {
    if (!TYPE[o.id]) return null;
    var own = build(o), ownLint = lint(own, o.id, o.durationMin);
    if (typeof aiText === 'string' && aiText.trim()) {
      var clean = normalise(aiText), l = lint(clean, o.id, o.durationMin);
      if (l.ok) return { text: clean, source: 'ai', items: l.items, totalMin: l.totalMin, rejected: null };
      return { text: own, source: 'builtin', items: ownLint.items, totalMin: ownLint.totalMin, rejected: l.errors };
    }
    return { text: own, source: 'builtin', items: ownLint.items, totalMin: ownLint.totalMin, rejected: null };
  }

  return { TYPE: TYPE, KINDS: KINDS, build: build, normalise: normalise, parse: parse, lint: lint, choose: choose, payload: payload, externalId: externalId, title: title, describeStep: describeStep, dur: dur, cue: cue };
})();
if (typeof module !== 'undefined') module.exports = IC;
