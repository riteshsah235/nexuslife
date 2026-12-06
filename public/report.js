// Sends browser errors to the NexusLife server log (message, file and line only).
// No page content, form values or personal data. At most 5 reports per page.
(function () {
  var sent = 0, seen = {};
  function report(message, source, line) {
    var key = String(message).slice(0, 120);
    if (sent >= 5 || seen[key]) return;
    seen[key] = true; sent++;
    try {
      fetch('/api/client-error', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', 'x-nexuslife-request': '1' },
        body: JSON.stringify({ page: location.pathname, message: String(message).slice(0, 300), source: String(source || '').slice(0, 200), line: Number(line) || 0 }) }).catch(function () {});
    } catch (e) {}
  }
  window.addEventListener('error', function (e) { report(e.message || 'Script error', e.filename, e.lineno); });
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; report((r && r.message) || String(r || 'Unhandled rejection')); });
})();
