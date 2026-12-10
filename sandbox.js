window.addEventListener("message", function (ev) {
  var data = ev.data;
  if (!data || !data.__sandboxEval) return;
  var reqId = data.reqId;
  try {
    var fn = new Function("ctx", String(data.code || ""));
    Promise.resolve(fn(data.context || {})).then(
      function (val) { ev.source.postMessage({ __sandboxResult: true, reqId: reqId, ok: true, data: val }, "*"); },
      function (err) { ev.source.postMessage({ __sandboxResult: true, reqId: reqId, ok: false, error: String((err && err.message) || err) }, "*"); }
    );
  } catch (e) {
    ev.source.postMessage({ __sandboxResult: true, reqId: reqId, ok: false, error: String((e && e.message) || e) }, "*");
  }
});
