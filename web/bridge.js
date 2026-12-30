/* Health Coach - how the screen reaches its helper when it runs in a web browser (served from the NAS).
   Inside the Mac app the helper is the app itself, and this file does nothing.
   In a browser every request goes to api.php in the same folder, which holds the keys and makes the calls.
   A few things only a browser can do (save a file, pick a file, open a link) are done here. */
(function () {
  'use strict';
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native) return;   // the Mac app

  function post(m) {
    return fetch('api.php', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Coach': '1' }, body: JSON.stringify(m), cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = null;
          try { j = JSON.parse(t); } catch (e) { /* not JSON: reported below */ }
          if (j && j.__error) throw new Error(j.__error);
          if (!r.ok || j === null) throw new Error('The NAS did not answer properly (code ' + r.status + ').');
          return j;
        });
      });
  }

  function stampName(kind) {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    var day = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    return kind === 'ics' ? 'Health Coach workouts ' + day + '.ics' : 'Health Coach backup ' + day + '.json';
  }
  function saveFile(m) {
    try {
      var name = stampName(m.kind), blob = new Blob([String(m.content || '')], { type: m.kind === 'ics' ? 'text/calendar' : 'application/json' });
      var url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = name; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 4000);
      return Promise.resolve({ saved: true, name: name });
    } catch (e) { return Promise.resolve({ saved: false, error: 'This browser could not save the file.' }); }
  }
  function pickFile() {
    return new Promise(function (resolve) {
      var input = document.createElement('input'), done = false;
      input.type = 'file'; input.accept = '.json,application/json'; input.style.display = 'none';
      function finish(v) { if (done) return; done = true; if (input.parentNode) input.parentNode.removeChild(input); resolve(v); }
      input.addEventListener('change', function () {
        var f = input.files && input.files[0];
        if (!f) return finish({ error: '' });
        if (f.size > 5000000) return finish({ error: 'That file is too large to be an Health Coach backup.' });
        var rd = new FileReader();
        rd.onload = function () { finish({ content: String(rd.result || '') }); };
        rd.onerror = function () { finish({ error: 'The file could not be read.' }); };
        rd.readAsText(f);
      });
      input.addEventListener('cancel', function () { finish({ error: '' }); });
      document.body.appendChild(input);
      input.click();
    });
  }

  window.CoachBridge = {
    platform: 'nas',
    postMessage: function (m) {
      switch (m && m.op) {
        case 'export': return saveFile(m);
        case 'import': return pickFile();
        case 'open':
          if (/^(https|webcal):/i.test(String(m.url || ''))) { var w = window.open(m.url, '_blank', 'noopener'); if (w) w.opener = null; }
          return Promise.resolve({ ok: true });
        case 'pane': case 'dataFolder': return Promise.resolve({ ok: true });
        case 'login.set': return Promise.resolve({ ok: false, supported: false, enabled: false });
        default: return post(m);
      }
    }
  };
})();
