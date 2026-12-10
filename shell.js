"use strict";
// Full-viewport EXT OS Cloud Shell — bridges extos-chrome-shim.js <-> background.js & sandbox.html
(function () {
  const cloudFrame = document.getElementById("cloudFrame");
  const sandboxFrame = document.getElementById("sandboxFrame");
  const wsDot = document.getElementById("wsDot");
  const emptyState = document.getElementById("emptyState");
  const settingsModal = document.getElementById("settingsModal");
  const toastEl = document.getElementById("toast");

  const btnExtos = document.getElementById("btnExtos");
  const btnDrv = document.getElementById("btnDrv");
  const btnReload = document.getElementById("btnReload");
  const btnSettings = document.getElementById("btnSettings");
  const btnOpenSetup = document.getElementById("btnOpenSetup");
  const btnCancelCfg = document.getElementById("btnCancelCfg");
  const btnSaveCfg = document.getElementById("btnSaveCfg");

  const inpExtosUrl = document.getElementById("inpExtosUrl");
  const inpDrvbotUrl = document.getElementById("inpDrvbotUrl");
  const inpSecret = document.getElementById("inpSecret");
  const selOpenMode = document.getElementById("selOpenMode");
  const chkAutoReload = document.getElementById("chkAutoReload");

  let cfg = { extosUrl: "https://extos-cloud-888znq.onrender.com", drvbotUrl: "", bridgeSecret: "", autoReload: true, openMode: "tab" };
  let activeMode = "extos"; // THN_FIXED_EXTOS_URL_V1 // extos | drvbot
  let sandboxPending = new Map();
  let toastTimer = null;

  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 3500);
  }

  function normBase(url) {
    const s = String(url || "").trim().replace(/\/+$/, "");
    if (!s) return "";
    return /^https?:\/\//i.test(s) ? s : "https://" + s;
  }

  function setStatus(state) {
    wsDot.className = "dot " + (state || "disconnected");
    wsDot.title = "Cloud WebSocket: " + (state || "disconnected");
  }

  function urlForMode(mode, bust) {
    const eBase = normBase(cfg.extosUrl);
    const dBase = normBase(cfg.drvbotUrl);
    let url = "";
    if (mode === "extos") url = eBase ? (eBase + "/") : (dBase ? (dBase + "/dev") : "");
    else url = dBase ? (dBase + "/dev") : (eBase ? (eBase + "/dev") : "");
    if (!url) return "";
    if (bust) url += (url.includes("?") ? "&" : "?") + "_cb=" + Date.now();
    return url;
  }

  function updateButtons() {
    btnExtos.classList.toggle("on", activeMode === "extos");
    btnDrv.classList.toggle("on", activeMode === "drvbot");
  }

  function loadFrame(bust) {
    updateButtons();
    const url = urlForMode(activeMode, !!bust);
    if (!url) {
      emptyState.classList.add("show");
      cloudFrame.removeAttribute("src");
      return;
    }
    emptyState.classList.remove("show");
    cloudFrame.src = url;
  }

  function openSettings() {
    inpExtosUrl.value = cfg.extosUrl || "";
    inpDrvbotUrl.value = cfg.drvbotUrl || "";
    inpSecret.value = cfg.bridgeSecret || "";
    selOpenMode.value = cfg.openMode || "tab";
    chkAutoReload.checked = cfg.autoReload !== false;
    settingsModal.classList.add("show");
  }

  function closeSettings() {
    settingsModal.classList.remove("show");
  }

  function runSandboxEval(code, context) {
    return new Promise(resolve => {
      const reqId = "sb_" + Date.now() + "_" + Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        sandboxPending.delete(reqId);
        resolve({ ok: false, error: "Sandbox timeout" });
      }, 10000);
      sandboxPending.set(reqId, res => {
        clearTimeout(timer);
        resolve(res);
      });
      sandboxFrame.contentWindow.postMessage({ __sandboxEval: true, reqId, code, context }, "*");
    });
  }

  // Handle RPC calls from extos-chrome-shim.js inside cloudFrame + replies from sandboxFrame
  window.addEventListener("message", async ev => {
    const d = ev.data;
    if (!d || typeof d !== "object") return;

    if (ev.source === sandboxFrame.contentWindow && d.__sandboxResult) {
      const fn = sandboxPending.get(d.reqId);
      if (fn) {
        sandboxPending.delete(d.reqId);
        fn({ ok: !!d.ok, data: d.data, error: d.error || null });
      }
      return;
    }

    if (d.__extosBridge && d.reqId) {
      let res;
      if (d.action === "sandbox.eval") {
        res = await runSandboxEval(d.payload && d.payload.code, d.payload && d.payload.context);
      } else {
        try {
          res = await chrome.runtime.sendMessage({
            type: "shell_rpc",
            action: d.action,
            payload: d.payload || {}
          });
        } catch (e) {
          res = { ok: false, error: String((e && e.message) || e) };
        }
      }
      try {
        ev.source.postMessage({
          __extosBridgeReply: true,
          reqId: d.reqId,
          ok: !!(res && res.ok),
          data: res ? res.data : null,
          error: res && res.error ? res.error : null
        }, "*");
      } catch (e) {}
    }
  });

  // Listen to real-time push events from background.js
  chrome.runtime.onMessage.addListener(msg => {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "bridge_status") {
      setStatus(msg.wsState);
      return;
    }

    if (msg.type === "cloud_hot_reload") {
      const matchesView = !msg.target || msg.target === activeMode || (activeMode === "extos" && !cfg.extosUrl);
      toast("Cloud sync (" + (msg.target || "app") + ": " + (msg.reason || "patch") + ")");
      if (matchesView && cfg.autoReload !== false && cloudFrame.src) {
        const delay = msg.reason === "patch_pushed" ? 1500 : 400;
        setTimeout(() => loadFrame(true), delay);
      }
      return;
    }

    if (msg.type === "extos_event" || msg.type === "broker_signal") {
      try {
        cloudFrame.contentWindow.postMessage({ __extosCloudEvent: true, event: msg }, "*");
      } catch (e) {}
    }
  });

  btnExtos.addEventListener("click", () => { activeMode = "extos"; loadFrame(false); });
  btnDrv.addEventListener("click", () => { activeMode = "drvbot"; loadFrame(false); });
  btnReload.addEventListener("click", () => { loadFrame(true); toast("Cloud frame reloaded"); });
  btnSettings.addEventListener("click", openSettings);
  btnOpenSetup.addEventListener("click", openSettings);
  btnCancelCfg.addEventListener("click", closeSettings);

  btnSaveCfg.addEventListener("click", async () => {
    const nextCfg = {
      extosUrl: normBase(inpExtosUrl.value),
      drvbotUrl: normBase(inpDrvbotUrl.value),
      bridgeSecret: inpSecret.value.trim(),
      openMode: selOpenMode.value === "popup" ? "popup" : "tab",
      autoReload: !!chkAutoReload.checked
    };
    const res = await chrome.runtime.sendMessage({ type: "save_config", cfg: nextCfg });
    if (res && res.ok) {
      cfg = res.cfg;
      closeSettings();
      loadFrame(true);
      toast("Connected to Render Cloud!");
    }
  });

  chrome.runtime.sendMessage({ type: "shell_boot" }).then(res => {
    if (res && res.ok) {
      cfg = Object.assign(cfg, res.cfg || {});
      setStatus(res.wsState);
      loadFrame(false);
    }
  });
})();
