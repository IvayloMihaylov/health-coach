/* Health Coach - what each session looks like: the plan, the muscles, what to wear and what to eat.
   Built-in advice, so the app is complete without any AI key. Food ideas follow a low-FODMAP pattern and
   the user's usual meals (porridge with fruit and whey; wraps and salads; fish, tofu or chicken with rice). */
var IC = (typeof IC !== 'undefined') ? IC : (typeof require !== 'undefined' ? require('./util.js') : {});
if (typeof require !== 'undefined' && !IC.engine) require('./engine.js');
IC.advice = (function () {
  'use strict';
  var U = IC.util;

  /* ---- Heart-rate zones from Garmin, when present ---- */
  function zoneText(garmin, sport, lo, hi) {
    var key = { ride: 'CYCLING', run: 'RUNNING', row: 'ROWING' }[sport];
    var z = garmin && garmin.zones ? (garmin.zones[key] || garmin.zones.DEFAULT) : null;
    var name = lo === hi ? 'Zone ' + lo : 'Zone ' + lo + '\u2013' + hi;
    if (!z || !z.floors || z.floors.length < 5) return name;
    var from = z.floors[lo - 1], to = hi >= 5 ? (z.max || null) : z.floors[hi] - 1;
    if (!U.isNum(from) || from <= 0) return name;
    return name + ' \u00b7 ' + from + (to ? '\u2013' + to : '+') + ' bpm';
  }

  var EFFORT = { easy: 'Easy', steady: 'Steady', quality: 'Harder efforts', recovery: 'Gentle', flow: 'Moderate' };

  var WEIGHTS = {
    push: {
      title: 'Upper body: chest, shoulders and triceps',
      moves: ['Dumbbell bench press', 'Incline dumbbell press (bench at 30\u00b0)', 'Seated dumbbell shoulder press', 'Lateral raises', 'Lying dumbbell triceps extensions'],
      reps: ['8\u201312', '10', '8\u201310', '12\u201315', '12'],
      core: 'Finish: dead bugs 3 \u00d7 10 each side and side planks 2 \u00d7 30 s each side',
      primary: ['Chest', 'Shoulders', 'Triceps'], secondary: ['Core']
    },
    pull: {
      title: 'Upper body: back and biceps',
      moves: ['One-arm dumbbell row, hand on the bench', 'Chest-supported row, lying face down on the incline bench', 'Dumbbell pullover across the bench', 'Reverse flyes, bent over', 'Incline dumbbell curls'],
      reps: ['10 each side', '10', '12', '12\u201315', '10\u201312'],
      core: 'Finish: bird-dogs 3 \u00d7 8 each side and a front plank 3 \u00d7 40 s',
      primary: ['Lats and mid-back', 'Rear shoulders', 'Biceps'], secondary: ['Core', 'Grip']
    },
    legs: {
      title: 'Legs and glutes',
      moves: ['Goblet squat', 'Dumbbell Romanian deadlift', 'Bulgarian split squat, back foot on the bench', 'Hip thrust, shoulders on the bench', 'Standing calf raises'],
      reps: ['10', '10', '8 each side', '12', '15'],
      core: 'Finish: Pallof-style dumbbell holds or a front plank 3 \u00d7 40 s',
      primary: ['Quads', 'Glutes', 'Hamstrings'], secondary: ['Calves', 'Core']
    },
    full: {
      title: 'Whole body',
      moves: ['Goblet squat', 'Dumbbell bench press', 'One-arm dumbbell row', 'Dumbbell Romanian deadlift', 'Seated dumbbell shoulder press'],
      reps: ['10', '10', '10 each side', '10', '10'],
      core: 'Finish: front plank 3 \u00d7 40 s',
      primary: ['Legs and glutes', 'Chest', 'Back'], secondary: ['Shoulders', 'Arms', 'Core']
    }
  };

  function session(o, p) {
    var g = p.garmin, mins = o.durationMin, I = o.intensity, s = { title: '', target: '', steps: [] };
    if (o.id === 'ride') {
      if (I === 'quality') {
        s.title = 'Endurance ride with hill efforts';
        s.target = zoneText(g, 'ride', 2, 2) + ', efforts in ' + zoneText(g, 'ride', 4, 4);
        s.steps = ['20 min easy spin to warm up', '4 \u00d7 8 min hard on a climb or into the wind, 5 min easy between', 'The rest steady in Zone 2, cadence 85\u201395 rpm', 'Last 10 min easy'];
      } else if (I === 'steady') {
        s.title = 'Endurance ride with some tempo';
        s.target = zoneText(g, 'ride', 2, 3);
        s.steps = ['15 min easy spin to warm up', 'Steady Zone 2: you can still talk in sentences', 'In the middle hour: 3 \u00d7 10 min tempo (Zone 3), 5 min easy between', 'Last 15 min easy'];
      } else {
        s.title = 'Easy endurance ride';
        s.target = zoneText(g, 'ride', 2, 2);
        s.steps = ['10 min gentle spin to warm up', 'All in Zone 2: easy, conversational, cadence 85\u201395 rpm', 'Stay seated on hills; nothing above Zone 3', 'Last 10 min very easy'];
      }
    } else if (o.id === 'run') {
      if (I === 'quality') {
        s.title = 'Treadmill intervals';
        s.target = 'Efforts in ' + zoneText(g, 'run', 4, 4);
        s.steps = ['10 min easy jog, 1% incline', '6 \u00d7 3 min hard with 2 min easy jog between', 'Easy jog for whatever time is left', '5 min walk to cool down'];
      } else if (I === 'steady') {
        s.title = 'Steady run with a strong finish';
        s.target = zoneText(g, 'run', 2, 3);
        s.steps = ['10 min easy jog, 1% incline', 'Steady Zone 2 for the middle', 'Final 10 min at tempo (Zone 3)', '5 min walk to cool down'];
      } else {
        s.title = 'Easy run';
        s.target = zoneText(g, 'run', 2, 2);
        s.steps = ['5 min brisk walk', 'Easy jog in Zone 2 at 1% incline: full sentences should be easy', 'Walk for a minute whenever the heart rate drifts up', '5 min walk to cool down'];
      }
    } else if (o.id === 'row') {
      if (I === 'quality') {
        s.title = '8 \u00d7 500 m';
        s.target = 'Efforts in ' + zoneText(g, 'row', 4, 5);
        s.steps = ['8 min warm-up with three bursts of 10 hard strokes', '8 \u00d7 500 m hard at 26\u201328 strokes a minute, 90 s easy between', '5 min light paddle to finish'];
      } else if (I === 'steady') {
        var rw = Math.max(5, Math.floor(((mins || 40) - 14) / 3)), rc = Math.max(2, (mins || 40) - 5 - 3 * (rw + 2));   // same sums as the watch workout
        s.title = '3 \u00d7 ' + rw + ' min steady state';
        s.target = zoneText(g, 'row', 3, 3);
        s.steps = ['5 min warm-up at 18 strokes a minute', '3 \u00d7 ' + rw + ' min at 22 strokes a minute, 2 min easy after each', 'Sequence: legs, then body, then arms; long strokes', rc + ' min light paddle to finish'];
      } else {
        s.title = 'Easy steady row';
        s.target = zoneText(g, 'row', 2, 2);
        s.steps = ['5 min warm-up at 18 strokes a minute', 'Steady at 18\u201320 strokes a minute, easy breathing', 'Think long and smooth: legs, then body, then arms', '3 min light paddle to finish'];
      }
    } else if (o.id === 'yoga') {
      if (I === 'recovery') {
        s.title = 'Gentle recovery flow';
        s.target = 'Slow breathing, nothing forced';
        s.steps = ['5 min breathing: in for 4, hold 4, out for 4, hold 4', 'Hips: low lunge, figure-four, 90/90, 5 breaths each side', 'Hamstrings and calves: downward dog, standing forward fold', 'Spine and shoulders: cat-cow, thread the needle, lying twist', '5 min legs up the wall'];
      } else {
        s.title = 'Mobility and core flow';
        s.target = 'Steady breathing, hold each pose 5 breaths';
        s.steps = ['5 min sun salutations to warm up', 'Standing: warrior 1 and 2, triangle, side angle', 'Core: boat pose, plank into side plank, locust', 'Hips and hamstrings: pigeon, lizard, seated forward fold', '5 min lying relaxation'];
      }
    } else if (o.id === 'weights') {
      var f = WEIGHTS[(o.focus && o.focus.id) || 'full'];
      var sets = I === 'easy' ? 2 : 3;
      s.title = f.title;
      s.target = I === 'easy' ? '2 sets each, lighter than usual: stop 4 reps short of your limit' : (I === 'quality' ? '3 sets each, last set close to your limit' : '3 sets each, stop 2 reps short of your limit');
      s.steps = ['5 min warm-up: arm circles, bodyweight squats, one light set of the first move'];
      f.moves.forEach(function (mv, i) { s.steps.push(mv + ': ' + sets + ' \u00d7 ' + f.reps[i]); });
      s.steps.push(f.core);
      s.steps.push('Rest 60\u201390 s between sets');
    } else {
      s.title = 'Recovery day';
      s.target = 'No training';
      s.steps = ['Let the dog walk be today\u2019s movement, at a relaxed pace', '10 min easy mobility at home: hips, hamstrings, upper back', 'Eat normally with full protein; recovery needs fuel', 'Aim to be in bed 30 min earlier tonight'];
    }
    s.effort = EFFORT[I] || '';
    void mins;
    return s;
  }

  function muscles(o) {
    if (o.id === 'ride') return { primary: ['Quads', 'Glutes'], secondary: ['Hamstrings', 'Calves', 'Core (holding position)'], note: 'Legs only: upper body gets no real work.' };
    if (o.id === 'run') return { primary: ['Calves', 'Hamstrings', 'Glutes', 'Quads'], secondary: ['Core', 'Hip stabilisers'], note: 'Higher impact than cycling for the same time.' };
    if (o.id === 'row') return { primary: ['Legs (quads and glutes)', 'Back (lats, mid-back)'], secondary: ['Core', 'Biceps and forearms'], note: 'The most complete of your cardio options: legs and upper body together.' };
    if (o.id === 'yoga') return { primary: ['Hips', 'Hamstrings', 'Spine'], secondary: ['Shoulders', 'Core'], note: 'Mobility and breathing rather than load.' };
    if (o.id === 'weights') { var f = WEIGHTS[(o.focus && o.focus.id) || 'full']; return { primary: f.primary, secondary: f.secondary, note: o.focus ? o.focus.why : '' }; }
    return { primary: [], secondary: [], note: 'Nothing is loaded today, so every muscle group recovers.' };
  }

  /* ---- Clothing ---- */
  function wear(o, p, dayOverride) {
    var st = o.st, day = dayOverride || p.day.day, out = { head: '', items: [], tip: '' };
    if (o.id === 'rest') { out.head = 'Nothing special'; out.items = ['Comfortable clothes for mobility work at home']; return out; }
    if (!st || !st.n) return out;
    var f = st.feels;
    if (o.id === 'ride') {
      out.head = (U.r0(st.tempMin) === U.r0(st.tempMax) ? U.r0(st.temp) : U.r0(st.tempMin) + '\u2013' + U.r0(st.tempMax)) + '\u00b0, feels ' + U.r0(f) + '\u00b0, wind ' + U.r0(st.wind) + ' km/h';
      if (f < 3) out.items = ['Thermal base layer', 'Winter softshell jacket', 'Thermal bib tights', 'Winter gloves', 'Overshoes', 'Neck buff and a skull cap under the helmet'];
      else if (f < 7) out.items = ['Long-sleeve thermal base layer', 'Thermal long-sleeve jersey with a windproof gilet, or a light winter jacket', 'Bib tights', 'Full-finger gloves', 'Overshoes or toe covers', 'Neck buff'];
      else if (f < 11) out.items = ['Base layer', 'Long-sleeve jersey and a gilet', 'Bib tights, or shorts with leg warmers', 'Light full-finger gloves', 'Toe covers'];
      else if (f < 15) out.items = ['Long-sleeve jersey, or short sleeves with arm warmers', 'Bib shorts (knee warmers if you run cold)', 'Gilet in the back pocket', 'Mitts'];
      else if (f < 21) out.items = ['Short-sleeve jersey and bib shorts', 'Light gilet in the pocket for descents'];
      else out.items = ['Lightweight short-sleeve jersey and bib shorts', 'Sun cream', 'Two full bottles'];
      if (st.prob >= 30) out.items.push('Packable rain jacket in the pocket (' + U.r0(st.prob) + '% shower risk)');
      if (st.gust >= 35 && f >= 11) out.items.push('Windproof gilet: gusts reach ' + U.r0(st.gust) + ' km/h');
      var dim = st.code >= 3 || o.window.start < day.sunrise + 60 || o.window.end > day.sunset - 75;
      if (dim) out.items.push('Front and rear lights on');
      out.items.push(st.code <= 1 ? 'Sunglasses' + (day.sunset < 17 * 60 ? ' (the sun sits low)' : '') : 'Clear or light-tint glasses');
      if (st.feelsMin < f - 2) out.tip = 'It feels as cold as ' + U.r0(st.feelsMin) + '\u00b0 at the start: begin slightly cool and you will be right after 10 minutes.';
      return out;
    }
    if (o.id === 'run') {
      out.head = 'Garden, under cover: ' + U.r0(st.temp) + '\u00b0, feels ' + U.r0(f) + '\u00b0';
      if (f < 2) out.items = ['Long-sleeve thermal top', 'Light jacket or gilet for the first 10 min', 'Tights', 'Thin gloves and a headband'];
      else if (f < 8) out.items = ['Long-sleeve top', 'Shorts or light tights', 'Thin gloves for the warm-up'];
      else if (f < 15) out.items = ['T-shirt and shorts', 'A light layer for the warm-up only'];
      else if (f < 22) out.items = ['Vest or light T-shirt and shorts', 'Water bottle within reach'];
      else out.items = ['Vest and shorts', 'A fan if you have one', 'Cold water within reach'];
      if (st.gust >= 40) out.items.push('Windproof top: the cover keeps rain off, not the wind');
      if (st.rain >= 0.1 || st.prob >= 60) out.items.push('A dry top and a towel by the door for afterwards');
      out.tip = 'A treadmill makes no headwind, so dress one layer lighter than you would on the road.';
      return out;
    }
    out.head = 'Indoors';
    if (o.id === 'row') out.items = ['Fitted shorts or tights (loose fabric catches in the seat rollers)', 'Light T-shirt or vest', 'Trainers with a flat, firm sole', 'Towel and a bottle; a fan or open window helps'];
    else if (o.id === 'weights') out.items = ['T-shirt and shorts or joggers you can squat in', 'Flat, firm shoes', 'Towel and water'];
    else out.items = ['Stretchy shorts or leggings and a fitted top', 'Bare feet on the mat', 'A warm layer and socks for the final relaxation'];
    if (st.temp < 6) out.tip = 'It is ' + U.r0(st.temp) + '\u00b0 outside: if the room is unheated, start in a long-sleeve layer and take it off after the warm-up.';
    return out;
  }

  function walkWear(walk) {
    var st = walk.st, f = st.feels, items = [];
    if (f < 2) items.push('Insulated coat, hat and gloves');
    else if (f < 8) items.push('Warm jacket, hat and light gloves');
    else if (f < 14) items.push('Light jacket or fleece');
    else if (f < 20) items.push('Long sleeves, or a T-shirt with a spare layer');
    else items.push('T-shirt and sun cream; water for the dog');
    if (st.rain >= 0.1 || st.prob >= 50) items.push('waterproof jacket and boots');
    if (walk.icy) items.push('boots with grip: it may be icy');
    return items.join(', ');
  }

  /* ---- Food ---- */
  function eat(o, p) {
    var cfg = p.cfg, kg = (p.garmin && p.garmin.weight && p.garmin.weight.kg) || cfg.weightKg;
    var S = o.window ? o.window.start : null, E = o.window ? o.window.end : null, mins = o.durationMin;
    var long = o.id === 'ride' && mins >= 120, hard = o.intensity === 'quality';
    var dayType = o.id === 'rest' || o.id === 'yoga' ? 'rest' : ((long && (mins >= 150 || hard)) ? 'long' : 'train');
    var perKg = { rest: [3, 4], train: [4, 5], long: [5, 7] }[dayType];
    var out = {
      dayType: { rest: 'Light day', train: 'Training day', long: 'Long ride day' }[dayType],
      targets: 'Carbohydrate ' + Math.round(perKg[0] * kg / 5) * 5 + '\u2013' + Math.round(perKg[1] * kg / 5) * 5 + ' g \u00b7 protein ' + cfg.protein.low + '\u2013' + cfg.protein.high + ' g for the day',
      before: [], during: [], after: [], logged: ''
    };
    /* Never schedule food in the middle of the dog walk: move it to just before. */
    var T = IC.engine.times(cfg), walkAhead = !(p.target.isToday && p.now.min >= T.walkEnd);
    function clear(t) { return (walkAhead && t > T.walkStart - 15 && t < T.walkEnd) ? T.walkStart - 15 : t; }
    var soonAfterWalk = walkAhead && S != null && S >= T.walkEnd && S - T.walkEnd <= 120;
    function gone(t) { return p.target.isToday && p.now.min > t; }   // that time has already passed today
    function pre2(snack) {
      if (soonAfterWalk) {
        out.before.push('Before the dog walk, by ' + U.hhmm(T.walkStart - 15) + ': your usual breakfast of porridge with fruit and whey.');
        out.before.push((S - T.walkEnd <= 45 ? 'Straight after the walk' : 'At ' + U.hhmm(S - 40)) + ': ' + snack + '.');
      } else {
        out.before.push(gone(S - 150) ? 'Your last proper meal should be about two hours behind you. If it was longer ago, have the snack below.' : 'A normal meal finished by ' + U.hhmm(S - 150) + '.');
        out.before.push((gone(S - 40) ? 'Now' : 'At ' + U.hhmm(S - 40)) + ': ' + snack + '.');
      }
    }
    var lunchAfter = E != null && E >= 11 * 60 + 30 && E <= 14 * 60 + 30;
    if (o.id === 'ride') {
      var pre = Math.round(1.3 * kg / 5) * 5, rate = hard ? 70 : (mins >= 150 ? 60 : 50), total = Math.round(rate * mins / 60 / 10) * 10;
      var meal = clear(S - 150), gap = S - meal;
      out.before.push((gone(meal) ? 'Ideally eaten by ' : (meal < S - 150 ? 'Before the dog walk, by ' : 'By ')) + U.hhmm(meal) + ': a big breakfast with about ' + pre + ' g carbohydrate and 25\u201330 g protein. Porridge from 80 g oats with lactose-free milk, a firm banana, maple syrup and a scoop of whey.');
      out.before.push(gap >= 200
        ? 'At ' + U.hhmm(S - 30) + ': a larger top-up of 40\u201350 g carbohydrate, because breakfast was a while ago. A banana and two rice cakes with jam.'
        : 'At ' + U.hhmm(S - 20) + ': a top-up of 25\u201330 g carbohydrate, such as a banana or two rice cakes with jam.');
      out.during.push('About ' + rate + ' g carbohydrate an hour (' + total + ' g in total). Start at 30 minutes, then eat a little every 20\u201330 minutes.');
      out.during.push('Easy mix: a bottle with 40 g carbohydrate drink each hour, plus one of: a firm banana, a rice-cake bar, 5 jelly sweets or a square of plain flapjack.');
      out.during.push((st(o).tempMax >= 20 ? '750 ml' : '500 ml') + ' of fluid an hour, with electrolytes in at least one bottle.');
      out.during.push('Avoid gels sweetened with fructose, honey or polyols (sorbitol, xylitol): they are high FODMAP.');
      out.after.push('By ' + U.hhmm(E + 45) + ': 30\u201340 g protein with about ' + Math.round(1.1 * kg / 5) * 5 + ' g carbohydrate.');
      out.after.push(lunchAfter ? 'Lunch idea: chicken, salmon or firm tofu on a large portion of rice with spinach, carrot and courgette. Or a wrap with chicken or egg, salad and a little cheese, plus fruit.' : 'Straight away: lactose-free yoghurt with berries and oats, or a whey shake with a banana. Then your normal meal within two hours.');
      out.after.push('Drink 500\u2013750 ml over the next hour.');
    } else if (o.id === 'run' || o.id === 'row') {
      pre2(hard ? '20\u201330 g carbohydrate for the hard efforts: a banana, or a rice cake with jam' : 'half a banana or a rice cake if you are hungry; otherwise nothing');
      out.during.push('Water only: 300\u2013500 ml. No food is needed for a session under an hour.');
      out.after.push('By ' + U.hhmm(E + 60) + ': 30\u201335 g protein with some carbohydrate.');
      out.after.push(lunchAfter ? 'Lunch idea: a wrap with chicken or egg, salad and a little cheese; or tuna, rice and salad. Keep hummus to about two tablespoons.' : 'Ideas: two eggs on sourdough toast, or lactose-free yoghurt with berries and a handful of oats.');
    } else if (o.id === 'weights') {
      pre2('lactose-free yoghurt and a banana, so you lift with some protein and carbohydrate on board');
      out.during.push('Water between sets.');
      out.after.push('By ' + U.hhmm(E + 60) + ': 30\u201340 g protein. This is the meal that matters most on a strength day.');
      out.after.push(lunchAfter ? 'Lunch idea: chicken or tofu rice bowl with vegetables, or a three-egg omelette with sourdough and salad.' : 'Ideas: a whey shake with fruit, a chicken or tuna wrap, or scrambled tofu on sourdough.');
    } else if (o.id === 'yoga') {
      out.before.push(soonAfterWalk ? 'Breakfast before the dog walk, by ' + U.hhmm(T.walkStart - 15) + ', and nothing more until afterwards: yoga is best on a light stomach.' : 'Go in on a light stomach: finish any meal by ' + U.hhmm(S - 90) + '.');
      out.during.push('Sips of water.');
      out.after.push('Your normal meal, with about 30 g protein. No special recovery food is needed.');
    } else {
      out.before.push('Three normal meals, each built around 30\u201340 g protein: eggs or whey at breakfast, chicken or tuna at lunch, fish or tofu at dinner.');
      out.during.push('Keep drinking through the day: around 2 litres.');
      out.after.push('Slightly smaller portions of rice, pasta and oats than on a training day; keep the vegetables and protein the same.');
    }
    var n = p.garmin && p.garmin.nutrition;
    if (n && p.target.isToday && U.isNum(n.protein)) {
      var left = Math.max(0, cfg.protein.low - Math.round(n.protein));
      out.logged = 'Logged in Garmin so far today: ' + (U.isNum(n.kcal) ? Math.round(n.kcal).toLocaleString('en-GB') + ' kcal, ' : '') + Math.round(n.protein) + ' g protein' +
        (left > 0 ? '. About ' + left + ' g protein still to go: spread it over the meals you have left.' : '. Protein target already met.');
    }
    return out;
  }
  function st(o) { return o.st || { tempMax: 10 }; }

  /* =====================================================================================
     TODAY: what was actually done, and what it changed
     ===================================================================================== */
  var AREA_WORDS = { push: 'chest, shoulders and triceps', pull: 'back and biceps', legs: 'legs and glutes', core: 'core', full: 'the whole body' };
  function loadWord(n) { return n < 30 ? 'light' : (n < 80 ? 'moderate' : (n < 150 ? 'solid' : 'hard')); }
  function low(s) { return String(s || '').toLowerCase(); }
  function partWord(label) { return low(label).replace(' and lats', ''); }
  function mainArea(a) {
    var best = null;
    Object.keys(a.areas || {}).forEach(function (k) { if (k !== 'core' && (!best || a.areas[k] > a.areas[best])) best = k; });
    return best;
  }
  function today(p) {
    var acts = (p.actsToday || []).filter(function (a) { return a.durationMin >= 5; });
    if (!acts.length) return null;
    var E = IC.engine, S = E.SPORTS, g = p.garmin || {}, T = E.times(p.cfg), kg = (g.weight && g.weight.kg) || p.cfg.weightKg;
    var DASH = '\u2013';
    function isTraining(a) { return E.TRAIN.indexOf(a.sport) > -1 && a.durationMin >= E.COUNTS_FROM_MIN; }
    function labelOf(a) {
      if (a.sport === 'walk') return (a.startMin >= T.walkStart - 60 && a.startMin <= T.walkEnd + 30) ? 'Dog walk' : 'Walk';
      return S[a.sport] ? S[a.sport].label : (a.name || 'Activity');
    }
    var sessions = acts.map(function (a) {
      var facts = [], zone2 = Math.round((a.zones[1] || 0) / 60), zone3 = Math.round(((a.zones[2] || 0) + (a.zones[3] || 0) + (a.zones[4] || 0)) / 60);
      facts.push({ label: 'Time', value: U.durText(a.durationMin), note: U.hhmm(a.startMin) + DASH + U.hhmm(a.endMin) });
      if (a.sport === 'weights' && U.isNum(a.sets)) facts.push({ label: 'Sets', value: String(a.sets), note: U.isNum(a.reps) ? a.reps + ' reps' : '' });
      if (U.isNum(a.distanceKm) && a.distanceKm > 0) facts.push({ label: 'Distance', value: a.distanceKm + ' km', note: a.sport === 'ride' && a.avgSpeedKmh ? a.avgSpeedKmh + ' km/h' : (U.isNum(a.climbM) && a.climbM > 20 ? a.climbM + ' m climbed' : '') });
      if (U.isNum(a.avgHR)) facts.push({ label: 'Heart rate', value: a.avgHR + ' bpm', note: U.isNum(a.maxHR) ? 'peak ' + a.maxHR : '' });
      if (U.isNum(a.calories)) facts.push({ label: 'Calories', value: String(a.calories), note: 'kcal' });
      facts.push({ label: 'Load', value: String(E.loadOf(a)), note: U.isNum(a.load) && a.load > 0 ? loadWord(a.load) : 'estimated' });
      if (U.isNum(a.bbDelta) && a.bbDelta !== 0) facts.push({ label: 'Battery', value: (a.bbDelta > 0 ? '+' : '\u2212') + Math.abs(a.bbDelta), note: 'Body Battery' });
      var worked = [];
      if (a.sport === 'weights') worked = Object.keys(a.muscles || {}).map(function (k) { return { key: k, label: E.BODY[k] || k, sets: a.muscles[k] }; }).sort(function (x, y) { return y.sets - x.sets; });
      return {
        id: a.id, sport: a.sport, icon: a.sport === 'walk' ? 'dog' : (S[a.sport] ? S[a.sport].icon : 'muscle'), label: labelOf(a), name: a.name || '', training: isTraining(a),
        start: a.startMin, end: a.endMin, durationMin: a.durationMin, facts: facts, zone2Min: zone2, zone3Min: zone3,
        exercises: (a.exercises || []).map(function (x) { return { name: x.name, sets: x.sets, reps: U.isNum(x.reps) && x.sets ? Math.round(x.reps / x.sets) : null }; }),
        worked: worked, raw: a
      };
    });
    var trained = sessions.filter(function (s) { return s.training; }), others = sessions.filter(function (s) { return !s.training; });
    var main = trained.slice().sort(function (x, y) { return E.loadOf(y.raw) * 1 + y.durationMin / 10 - (E.loadOf(x.raw) + x.durationMin / 10); })[0] || null;
    var loadToday = acts.reduce(function (s, a) { return s + E.loadOf(a); }, 0);
    var kcal = acts.reduce(function (s, a) { return s + (U.isNum(a.calories) ? a.calories : 0); }, 0);
    var bb = acts.reduce(function (s, a) { return s + (U.isNum(a.bbDelta) ? a.bbDelta : 0); }, 0), anyBB = acts.some(function (a) { return U.isNum(a.bbDelta); });
    var trainMin = trained.reduce(function (s, x) { return s + x.durationMin; }, 0), walkMin = sessions.reduce(function (s, x) { return s + (x.sport === 'walk' ? x.durationMin : 0); }, 0);

    var tiles = [];
    if (trainMin) tiles.push({ label: 'Training', value: U.durText(trainMin), note: trained.length > 1 ? trained.length + ' sessions' : low(trained[0].label) });
    if (walkMin) tiles.push({ label: 'Walking', value: U.durText(walkMin), note: U.isNum(g.steps) ? g.steps.toLocaleString('en-GB') + ' steps so far' : '' });
    if (kcal) tiles.push({ label: 'Burned', value: kcal + ' kcal', note: 'in today\u2019s activities' });
    tiles.push({ label: 'Load added', value: String(loadToday), note: '7-day total ' + p.week.load });
    if (anyBB) tiles.push({ label: 'Body Battery', value: (bb > 0 ? '+' : (bb < 0 ? '\u2212' : '')) + Math.abs(bb), note: g.battery && U.isNum(g.battery.now) ? 'now ' + g.battery.now : 'from activities' });

    /* ---- what today changed in the muscles ---- */
    var changed = [];
    if (p.body && p.body.known && p.bodyBefore) {
      Object.keys(p.body.parts).forEach(function (k) {
        var now = p.body.parts[k], was = p.bodyBefore.parts[k], d = now.fatigue - was.fatigue;
        if (d >= 0.1) changed.push({ key: k, label: now.label, state: now.state, word: now.word, was: was.state, wasWord: was.word, fatigue: now.fatigue, delta: d, freshIn: now.freshIn });
      });
      changed.sort(function (x, y) { return y.delta - x.delta; });
    }

    var rows = [];
    function row(key, title, text) { if (text) rows.push({ key: key, title: title, text: text }); }

    if (main) {
      var a = main.raw, t = '';
      if (a.sport === 'weights') {
        t = (U.isNum(a.sets) ? a.sets + ' sets' + (U.isNum(a.reps) ? ' and ' + a.reps + ' reps' : '') + ' in ' + U.durText(a.durationMin) + '. ' : U.durText(a.durationMin) + ' of strength work. ');
        if (U.isNum(a.avgHR)) t += 'Heart rate stayed ' + (a.avgHR < 105 ? 'low' : 'moderate') + ' (average ' + a.avgHR + (U.isNum(a.maxHR) ? ', peak ' + a.maxHR : '') + '). ';
        if (U.isNum(a.load) && a.load < 40) t += 'Garmin\u2019s load of ' + a.load + ' is built from heart rate, so it under-rates strength work: judge this one by the sets, not the load.';
      } else {
        t = 'Load ' + E.loadOf(a) + ', a ' + loadWord(E.loadOf(a)) + ' session' + (E.isHard(a) ? ' that counts as a hard day' : '') + '. ';
        if (U.isNum(a.avgHR)) t += 'Average ' + a.avgHR + ' bpm' + (U.isNum(a.maxHR) ? ', peak ' + a.maxHR : '') + '. ';
        if (main.zone2Min + main.zone3Min >= 5) t += main.zone2Min + ' min in zone 2' + (main.zone3Min >= 3 ? ' and ' + main.zone3Min + ' min in zone 3 or above' : '') + '. ';
        if (U.isNum(a.aerobicTE) && a.aerobicWord) t += 'Garmin rates the aerobic effect ' + a.aerobicTE + ' out of 5: ' + a.aerobicWord + '.';
      }
      row('effort', 'How hard', t.trim());
    }

    if (changed.length && trained.length) {
      var top3 = changed.slice(0, 3).map(function (c) { return partWord(c.label); });
      var over = changed.filter(function (c) { return c.state === 'overworked'; }), rec = changed.filter(function (c) { return c.state === 'recovering'; });
      var mt = 'Worked most: ' + U.listNames(top3) + '. ';
      var slow = changed.filter(function (c) { return c.state !== 'fresh'; }).reduce(function (m, c) { return Math.max(m, c.freshIn); }, 0);
      if (over.length) mt += 'Now in the red: ' + U.listNames(over.map(function (c) { return partWord(c.label); })) + ', because today came on top of earlier sessions. ';
      if (slow) mt += 'Everything should be fresh again in about ' + slow + (slow === 1 ? ' day.' : ' days.');
      else mt += 'Nothing was pushed out of the green.';
      void rec;
      row('muscles', 'Muscles', mt.trim());
    }

    if (g.battery && U.isNum(g.battery.now) && anyBB) {
      var bits = sessions.filter(function (s) { return U.isNum(s.raw.bbDelta) && s.raw.bbDelta !== 0; }).map(function (s) { return 'the ' + low(s.label) + (s.raw.bbDelta < 0 ? ' cost ' : ' gave back ') + Math.abs(s.raw.bbDelta); });
      var start = U.isNum(g.battery.wake) ? g.battery.wake : g.battery.peak;
      row('battery', 'Energy', (U.isNum(start) ? (U.isNum(g.battery.wake) ? 'You woke on ' : 'Body Battery peaked at ') + start + '. ' : '') + (bits.length ? U.listNames(bits).replace(/^t/, 'T') + '. ' : '') +
        'Body Battery is now ' + g.battery.now + (g.battery.now >= 50 ? ', so plenty is left for the rest of the day.' : (g.battery.now >= 25 ? ', so keep the rest of the day easy.' : ', which is low: rest and an early night.')));
    }

    if (trained.length) {
      var prev = p.week.prevLoad, diff = prev > 0 ? Math.round((p.week.load - prev) / prev * 100) : null;
      var wk = 'Today added ' + loadToday + ', taking your 7-day load to ' + p.week.load + (diff == null ? '.' : ': ' + (diff === 0 ? 'level with' : Math.abs(diff) + '% ' + (diff > 0 ? 'above' : 'below')) + ' the week before (' + prev + ').');
      if (diff != null && diff > 30) wk += ' That is a big step up, so the coming days are kept steadier.';
      var seen = {}, rules = [];
      trained.forEach(function (s) {
        if (seen[s.sport]) return; seen[s.sport] = 1;
        var n = p.week.counts[s.sport] || 0;
        rules.push(S[s.sport].short + ' ' + n + ' of ' + p.week.max + ' this week' + (n >= p.week.max ? ' (limit reached)' : ''));
      });
      wk += ' ' + U.listNames(rules) + '.' + (p.cfg.noBackToBack ? ' No ' + low(U.listNames(Object.keys(seen).map(function (k) { return S[k].short; })).replace(/ and /g, ' or ')) + ' tomorrow (never two days running).' : '');
      row('week', 'Your week', wk);
    }

    var pl = p.plannedToday;
    if (pl && main) {
      var a2 = main.raw, plannedName = S[pl.pick].label + (pl.pick === 'weights' && pl.focus && AREA_WORDS[pl.focus] ? ' for ' + AREA_WORDS[pl.focus] : '');
      var pt;
      if (pl.pick !== a2.sport) pt = 'The plan was ' + low(plannedName) + '; you did ' + low(main.label) + ' instead. That is fine: the coming days are re-planned around what you actually did.';
      else {
        var did = a2.sport === 'weights' ? mainArea(a2) : null;
        if (did && pl.focus && pl.focus !== 'full' && did !== pl.focus) {
          pt = 'The plan was weights for ' + AREA_WORDS[pl.focus] + '; the exercises you did were mostly ' + AREA_WORDS[did] + (a2.areas.core >= 4 ? ' plus core' : '') + '. ' +
            AREA_WORDS[pl.focus].charAt(0).toUpperCase() + AREA_WORDS[pl.focus].slice(1) + ' move to the front of the queue for your next weights session.';
        } else pt = 'As planned' + (pl.minutes && Math.abs(pl.minutes - a2.durationMin) >= 10 ? ', though ' + (a2.durationMin < pl.minutes ? 'shorter' : 'longer') + ': ' + U.durText(a2.durationMin) + ' against ' + U.durText(pl.minutes) + ' suggested.' : '.');
      }
      row('plan', 'Against the plan', pt);
    }

    if (main) {
      var a3 = main.raw, E3 = main.end, by = E3 + 60, late = p.now.min > by, lead = late ? 'If you have not eaten since finishing: ' : 'By ' + U.hhmm(by) + ': ', ft;
      if (a3.sport === 'ride' && a3.durationMin >= 90) ft = lead + '30\u201340 g protein with about ' + Math.round(1.1 * kg / 5) * 5 + ' g carbohydrate, for example chicken, salmon or firm tofu on a large portion of rice. Drink 500\u2013750 ml.';
      else if (a3.sport === 'weights') ft = lead + '30\u201340 g protein, for example a whey shake with fruit, a chicken or tuna wrap, or a three-egg omelette with sourdough. This is the meal that matters most after strength work.';
      else if (a3.sport === 'yoga') ft = 'Your normal meal with about 30 g protein. No special recovery food is needed.';
      else ft = lead + '30\u201335 g protein with some carbohydrate: a wrap with chicken or egg and salad, or lactose-free yoghurt with berries and oats.';
      ft += ' Day target: ' + p.cfg.protein.low + DASH + p.cfg.protein.high + ' g protein.';
      if (g.nutrition && U.isNum(g.nutrition.protein)) ft += ' Logged so far: ' + Math.round(g.nutrition.protein) + ' g.';
      row('refuel', 'Refuel', ft);
    }

    if (!p.target.isToday && p.top[0]) {
      var o = p.top[0];
      row('next', 'Next', 'Tomorrow: ' + o.label + (o.window ? ', ' + U.hhmm(o.window.start) + DASH + U.hhmm(o.window.end) : '') + (o.id === 'rest' ? '.' : '. Details are just below.'));
    }

    return { trained: trained.length > 0, main: main, sessions: sessions, trainedSessions: trained, others: others, tiles: tiles, changed: changed, rows: rows,
      totals: { load: loadToday, kcal: kcal, bb: anyBB ? bb : null, trainMin: trainMin, walkMin: walkMin } };
  }

  /* Attach everything to each of the options that will be shown. */
  function decorate(p) {
    p.top.forEach(function (o) {
      o.session = session(o, p);
      o.muscles = muscles(o);
      o.wear = wear(o, p);
      o.eat = eat(o, p);
    });
    /* the rest of the seven-day plan: the session outline and clothing, for the plan list and the calendar */
    (p.week7 || []).forEach(function (e) {
      var o = e.pick;
      if (!o || o.session) return;
      o.session = session(o, p);
      o.muscles = muscles(o);
      o.wear = wear(o, p, e.day);
    });
    p.todayWalk.wear = walkWear(p.todayWalk);
    p.day.walk.wear = walkWear(p.day.walk);
    try { p.todayReport = today(p); } catch (e) { p.todayReport = null; p.todayReportError = String(e && e.message || e); }
    return p;
  }

  return { decorate: decorate, today: today, session: session, muscles: muscles, wear: wear, eat: eat, walkWear: walkWear, zoneText: zoneText, WEIGHTS: WEIGHTS };
})();
if (typeof module !== 'undefined') module.exports = IC;
