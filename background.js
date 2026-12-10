"use strict";
// EXT OS Cloud Thin Bridge — MV3 Service Worker
// Install ONCE via Load Unpacked. Never needs repacking or local file edits again.

const DEFAULT_CFG = {
  extosUrl: "https://extos-cloud-888znq.onrender.com", // THN_FIXED_EXTOS_URL_V1
  drvbotUrl: "",
  bridgeSecret: "",
  autoReload: true,
  openMode: "tab" // "tab" (best for Titanium mobile) | "popup" (desktop window)
};

const PO_COOKIE_DOMAINS = ["po.trade", "pocketoption.com", "po.market"];
const SESSION_RULE_ID = 9001;
const SESSION_RULE_ID_SW = 9002;
const SESSION_RULE_ID_PO = 9003;

let cfg = Object.assign({}, DEFAULT_CFG);
const sockets = { extos: null, drvbot: null };
const wsStates = { extos: "disconnected", drvbot: "disconnected" };
const bootIds = { extos: "", drvbot: "" };
const retryMs = { extos: 1500, drvbot: 1500 };
const retryTimers = { extos: null, drvbot: null };
const pingTimers = { extos: null, drvbot: null };

async function loadConfig() {
  try {
    const saved = await chrome.storage.local.get(Object.keys(DEFAULT_CFG));
    cfg = Object.assign({}, DEFAULT_CFG, saved || {});
    if (!normBase(cfg.extosUrl)) cfg.extosUrl = DEFAULT_CFG.extosUrl;
  } catch (e) {
    cfg = Object.assign({}, DEFAULT_CFG);
  }
  return cfg;
}

function normBase(url) {
  const s = String(url || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  return /^https?:\/\//i.test(s) ? s : "https://" + s;
}

function originOf(url) {
  const b = normBase(url);
  if (!b) return "";
  try { return new URL(b).origin; } catch (e) { return ""; }
}

function buildWsUrl(httpBase) {
  const base = normBase(httpBase);
  if (!base) return "";
  const wsBase = base.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://");
  const tok = cfg.bridgeSecret ? "&token=" + encodeURIComponent(cfg.bridgeSecret) : "";
  return wsBase + "/ws-bridge?role=thin-bridge" + tok;
}

function overallWsState() {
  if (wsStates.extos === "connected" || wsStates.drvbot === "connected") return "connected";
  if (wsStates.extos === "connecting" || wsStates.drvbot === "connecting") return "connecting";
  return "disconnected";
}

function broadcastToShell(msg) {
  try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch (e) {}
}

function emitStatus() {
  broadcastToShell({
    type: "bridge_status",
    wsState: overallWsState(),
    wsStates: Object.assign({}, wsStates),
    cfg
  });
}

// =========================================================================
// 1. PocketOption Cookie Fixer & Session Helper (preserved 100% from EXTOS)
// =========================================================================
function isPoCookieDomain(domain) {
  const d = String(domain || "").replace(/^\./, "").toLowerCase();
  return PO_COOKIE_DOMAINS.some(base => d === base || d.endsWith("." + base));
}

function isPoSenderUrl(url) {
  try {
    const h = new URL(String(url || "")).hostname.toLowerCase();
    return h === "po.trade" || h.endsWith(".po.trade") || h === "pocketoption.com" || h.endsWith(".pocketoption.com");
  } catch (e) {
    return false;
  }
}

async function fixPoCookie(c) {
  if (!c || c.partitionKey || !isPoCookieDomain(c.domain)) return false;
  if (c.sameSite === "no_restriction" && c.secure) return false;
  const host = String(c.domain || "").replace(/^\./, "");
  if (!host || !c.name) return false;
  const det = {
    url: "https://" + host + (c.path || "/"),
    name: c.name,
    value: c.value || "",
    path: c.path || "/",
    secure: true,
    httpOnly: !!c.httpOnly,
    sameSite: "no_restriction"
  };
  if (!c.hostOnly) det.domain = c.domain;
  if (!c.session && typeof c.expirationDate === "number") det.expirationDate = c.expirationDate;
  if (c.storeId) det.storeId = c.storeId;
  try {
    await chrome.cookies.set(det);
    return true;
  } catch (e) {
    return false;
  }
}

async function fixAllPoCookies() {
  if (!chrome.cookies || !chrome.cookies.getAll) return 0;
  let updated = 0;
  for (let i = 0; i < PO_COOKIE_DOMAINS.length; i++) {
    let list = [];
    try { list = await chrome.cookies.getAll({ domain: PO_COOKIE_DOMAINS[i] }); } catch (e) {}
    for (let j = 0; j < list.length; j++) {
      if (await fixPoCookie(list[j])) updated++;
    }
  }
  return updated;
}

async function getPoSessionCookie(senderUrl) {
  if (!chrome.cookies || !chrome.cookies.getAll) return "";
  const queries = [];
  if (senderUrl) queries.push({ url: senderUrl, name: "ci_session" });
  queries.push({ domain: "po.trade", name: "ci_session" });
  queries.push({ domain: "pocketoption.com", name: "ci_session" });
  for (let i = 0; i < queries.length; i++) {
    let list = [];
    try { list = await chrome.cookies.getAll(queries[i]); } catch (e) {}
    const hit = list.find(c => c && !c.partitionKey && c.value) || list.find(c => c && c.value);
    if (hit && hit.value) return hit.value;
  }
  return "";
}

if (chrome.cookies && chrome.cookies.onChanged) {
  chrome.cookies.onChanged.addListener(info => {
    if (!info || info.removed || !info.cookie) return;
    if (!isPoCookieDomain(info.cookie.domain)) return;
    if (info.cookie.sameSite === "no_restriction" && info.cookie.secure) return;
    fixPoCookie(info.cookie);
  });
}
fixAllPoCookies();

// =========================================================================
// 2. Frame-Unblocking declarativeNetRequest Rules for Shell Tab & PO Frames
// =========================================================================
async function installShellFrameRules(tabId) {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateSessionRules) return;
  await fixAllPoCookies();
  const strip = {
    type: "modifyHeaders",
    responseHeaders: [
      { header: "X-Frame-Options", operation: "remove" },
      { header: "Frame-Options", operation: "remove" },
      { header: "Content-Security-Policy", operation: "remove" },
      { header: "Content-Security-Policy-Report-Only", operation: "remove" },
      { header: "Cross-Origin-Resource-Policy", operation: "remove" },
      { header: "Cross-Origin-Embedder-Policy", operation: "remove" },
      { header: "Cross-Origin-Opener-Policy", operation: "remove" }
    ]
  };
  const tabCond = typeof tabId === "number"
    ? { tabIds: [tabId], resourceTypes: ["sub_frame"] }
    : { initiatorDomains: [chrome.runtime.id], resourceTypes: ["sub_frame"] };
  const poCond = typeof tabId === "number"
    ? { tabIds: [tabId], requestDomains: PO_COOKIE_DOMAINS, resourceTypes: ["sub_frame", "xmlhttprequest", "websocket", "script", "other"] }
    : { requestDomains: PO_COOKIE_DOMAINS, resourceTypes: ["sub_frame", "xmlhttprequest", "websocket", "script", "other"] };

  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [SESSION_RULE_ID, SESSION_RULE_ID_SW, SESSION_RULE_ID_PO],
      addRules: [
        { id: SESSION_RULE_ID, priority: 2, action: strip, condition: tabCond },
        { id: SESSION_RULE_ID_SW, priority: 2, action: strip, condition: { tabIds: [-1], resourceTypes: ["sub_frame", "xmlhttprequest", "other"] } },
        { id: SESSION_RULE_ID_PO, priority: 3, action: strip, condition: poCond }
      ]
    });
  } catch (e) {
    console.warn("[THIN-BRIDGE] DNR rules failed:", e);
  }
}

// =========================================================================
// 3. Dual Persistent WebSocket Cloud Bridge (EXTOS + DRVBOT)
// =========================================================================
function cleanupWs(key) {
  clearInterval(pingTimers[key]);
  pingTimers[key] = null;
  const s = sockets[key];
  if (s) {
    try { s.onclose = null; s.onerror = null; s.onmessage = null; s.close(); } catch (e) {}
    sockets[key] = null;
  }
}

function scheduleReconnect(key) {
  clearTimeout(retryTimers[key]);
  const base = key === "extos" ? cfg.extosUrl : cfg.drvbotUrl;
  if (!normBase(base)) return;
  retryTimers[key] = setTimeout(() => connectOne(key), retryMs[key]);
  retryMs[key] = Math.min(20000, Math.round(retryMs[key] * 1.5));
}

function handleCloudFrame(key, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "welcome") {
    const redeployed = !!(bootIds[key] && msg.bootId && msg.bootId !== bootIds[key]);
    if (msg.bootId) bootIds[key] = msg.bootId;
    wsStates[key] = "connected";
    emitStatus();
    if (redeployed) {
      broadcastToShell({
        type: "cloud_hot_reload",
        target: key,
        reason: "server_redeploy",
        bootId: msg.bootId,
        ts: Date.now()
      });
    }
    return;
  }

  if (msg.type === "patch_applied" || msg.type === "patch_pushed" || msg.type === "reload_ui") {
    broadcastToShell({
      type: "cloud_hot_reload",
      target: key,
      reason: msg.type,
      payload: msg.payload || {},
      ts: Date.now()
    });
    return;
  }

  if (msg.type === "extos_event" || msg.type === "broker_signal") {
    broadcastToShell({ type: msg.type, target: key, payload: msg.payload || {} });
  }
}

function connectOne(key) {
  const httpBase = key === "extos" ? cfg.extosUrl : cfg.drvbotUrl;
  const wsUrl = buildWsUrl(httpBase);
  cleanupWs(key);
  if (!wsUrl) {
    wsStates[key] = "disconnected";
    emitStatus();
    return;
  }
  // Avoid duplicate socket if both URLs point to the exact same host
  if (key === "drvbot" && normBase(cfg.drvbotUrl) === normBase(cfg.extosUrl)) {
    wsStates.drvbot = wsStates.extos;
    emitStatus();
    return;
  }

  wsStates[key] = "connecting";
  emitStatus();
  let ws;
  try { ws = new WebSocket(wsUrl); } catch (e) {
    wsStates[key] = "disconnected";
    emitStatus();
    scheduleReconnect(key);
    return;
  }
  sockets[key] = ws;

  ws.onopen = () => {
    retryMs[key] = 1500;
    wsStates[key] = "connected";
    emitStatus();
    pingTimers[key] = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: "ping", ts: Date.now() })); } catch (e) {}
      }
    }, 20000);
  };
  ws.onmessage = ev => handleCloudFrame(key, ev.data);
  ws.onclose = () => {
    cleanupWs(key);
    wsStates[key] = "disconnected";
    emitStatus();
    scheduleReconnect(key);
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}

async function connectAllWs() {
  await loadConfig();
  connectOne("extos");
  connectOne("drvbot");
}

// =========================================================================
// 4. Full chrome.* RPC Executor for Cloud-Hosted EXTOS (extos-chrome-shim.js)
// =========================================================================
async function executeShimRpc(action, payload, sender) {
  const p = payload || {};
  switch (action) {
    case "runtime.sendMessage": {
      const m = p.message || {};
      if (m.type === "FIX_PO_COOKIES") {
        const updated = await fixAllPoCookies();
        return { ok: true, data: { ok: true, updated } };
      }
      if (m.type === "RELOAD_APP") {
        broadcastToShell({ type: "cloud_hot_reload", target: "extos", reason: "app_request", ts: Date.now() });
        return { ok: true, data: { ok: true } };
      }
      return { ok: true, data: { ok: true } };
    }
    case "runtime.reloadCloud": {
      broadcastToShell({ type: "cloud_hot_reload", target: "extos", reason: "app_request", ts: Date.now() });
      return { ok: true, data: { ok: true } };
    }
    case "tabs.create": {
      const tab = await chrome.tabs.create({ url: p.url, active: p.active !== false });
      return { ok: true, data: tab };
    }
    case "tabs.getCurrent": {
      return { ok: true, data: sender && sender.tab ? sender.tab : null };
    }
    case "tabs.query": {
      const tabs = await chrome.tabs.query(p.queryInfo || {});
      return { ok: true, data: tabs };
    }
    case "tabs.captureVisibleTab": {
      const winId = sender && sender.tab ? sender.tab.windowId : undefined;
      const dataUrl = await chrome.tabs.captureVisibleTab(winId, p.options || { format: "jpeg", quality: 60 });
      return { ok: true, data: dataUrl };
    }
    case "windows.create": {
      const win = await chrome.windows.create(p);
      return { ok: true, data: win };
    }
    case "windows.update": {
      const win = await chrome.windows.update(p.windowId, p.updateInfo || {});
      return { ok: true, data: win };
    }
    case "cookies.getAll": {
      const list = await chrome.cookies.getAll(p);
      return { ok: true, data: list };
    }
    case "cookies.set": {
      const c = await chrome.cookies.set(p);
      return { ok: true, data: c };
    }
    case "cookies.remove": {
      const r = await chrome.cookies.remove(p);
      return { ok: true, data: r };
    }
    case "dnr.updateSessionRules": {
      const tabId = sender && sender.tab ? sender.tab.id : undefined;
      await installShellFrameRules(tabId);
      return { ok: true, data: { ok: true } };
    }
    case "storage.get": {
      const res = await chrome.storage.local.get(p.keys || null);
      return { ok: true, data: res };
    }
    case "storage.set": {
      await chrome.storage.local.set(p.items || {});
      return { ok: true, data: { ok: true } };
    }
    default:
      return { ok: false, error: "Unsupported RPC: " + action };
  }
}

// =========================================================================
// 5. Shell Launcher & Lifecycle Keepalive
// =========================================================================
async function openOrFocusShell() {
  await loadConfig();
  const shellUrl = chrome.runtime.getURL("shell.html");
  const existing = await chrome.tabs.query({ url: shellUrl + "*" });
  if (existing.length > 0 && existing[0].id != null) {
    await installShellFrameRules(existing[0].id);
    await chrome.tabs.update(existing[0].id, { active: true });
    if (existing[0].windowId != null) {
      try { await chrome.windows.update(existing[0].windowId, { focused: true }); } catch (e) {}
    }
    return;
  }
  if (cfg.openMode === "popup") {
    const w = await chrome.windows.create({ url: shellUrl, type: "popup", width: 1280, height: 860 });
    if (w && w.tabs && w.tabs[0] && w.tabs[0].id != null) {
      await installShellFrameRules(w.tabs[0].id);
    }
  } else {
    const t = await chrome.tabs.create({ url: shellUrl, active: true });
    if (t && t.id != null) await installShellFrameRules(t.id);
  }
}

chrome.action.onClicked.addListener(() => { openOrFocusShell(); });

chrome.alarms.create("thin_bridge_keepalive", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== "thin_bridge_keepalive") return;
  ["extos", "drvbot"].forEach(k => {
    const base = k === "extos" ? cfg.extosUrl : cfg.drvbotUrl;
    if (!normBase(base)) return;
    if (!sockets[k] || sockets[k].readyState !== WebSocket.OPEN) connectOne(k);
    else { try { sockets[k].send(JSON.stringify({ type: "ping", ts: Date.now() })); } catch (e) {} }
  });
});

chrome.runtime.onInstalled.addListener(() => { connectAllWs(); });
chrome.runtime.onStartup.addListener(() => { connectAllWs(); });

// =========================================================================
// 6. Runtime Message Hub (Shell + Content Scripts)
// =========================================================================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "GET_CLOUD_ORIGINS") {
    loadConfig().then(() => {
      const origins = [originOf(cfg.extosUrl), originOf(cfg.drvbotUrl)].filter(Boolean);
      sendResponse({ ok: true, origins });
    });
    return true;
  }

  if (msg.type === "FIX_PO_COOKIES") {
    fixAllPoCookies().then(
      n => sendResponse({ ok: true, updated: n }),
      () => sendResponse({ ok: false, updated: 0 })
    );
    return true;
  }

  if (msg.type === "GET_PO_SESSION") {
    if (!sender || !isPoSenderUrl(sender.url)) {
      sendResponse({ ok: false, ci_session: "" });
      return false;
    }
    fixAllPoCookies()
      .then(() => getPoSessionCookie(sender.url))
      .then(val => sendResponse({ ok: true, ci_session: val || "" }))
      .catch(() => sendResponse({ ok: false, ci_session: "" }));
    return true;
  }

  if (msg.type === "RELOAD_APP") {
    broadcastToShell({ type: "cloud_hot_reload", target: "extos", reason: "reload_app", ts: Date.now() });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "shell_boot") {
    const tabId = sender && sender.tab ? sender.tab.id : undefined;
    installShellFrameRules(tabId).then(() => loadConfig()).then(() => {
      sendResponse({ ok: true, cfg, wsState: overallWsState(), wsStates });
    });
    return true;
  }

  if (msg.type === "save_config") {
    const next = Object.assign({}, DEFAULT_CFG, cfg, msg.cfg || {});
    if (!normBase(next.extosUrl)) next.extosUrl = DEFAULT_CFG.extosUrl;
    chrome.storage.local.set(next).then(() => {
      cfg = next;
      connectAllWs();
      sendResponse({ ok: true, cfg });
    });
    return true;
  }

  if (msg.type === "shell_rpc") {
    executeShimRpc(msg.action, msg.payload, sender)
      .then(res => sendResponse(res))
      .catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  return false;
});

connectAllWs();
