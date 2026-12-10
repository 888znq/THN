# EXT OS — Cloud Thin Bridge (Install-Once Extension)

A permanent, static Manifest V3 Thin Bridge extension for Titanium Browser and desktop Chromium.
Install it **once** via **Load Unpacked** — all your EXTOS & DRVBOT UI, tiling, AI, and patches live 100% on GitHub/Render and hot-reload automatically over `/ws-bridge`.

## One-Time Setup
1. Unzip `THIN-BRIDGE-extension-v2.zip` to a permanent folder.
2. Open `chrome://extensions` in Titanium Browser (or Chrome/Edge).
3. Enable **Developer Mode** -> **Load Unpacked** -> select `THIN-BRIDGE-extension-v2`.
4. Tap the **EXT OS — Cloud Thin Bridge** icon -> **Configure Cloud URLs**.
5. Enter:
   - **EXTOS Render URL** (e.g. `https://your-extos.onrender.com`)
   - **DRVBOT Render URL** (optional, e.g. `https://your-drvbot.onrender.com`)
   - **Bridge Secret** (optional, only if you set `BRIDGE_SECRET` on Render)
6. Tap **Save & Launch**.

## What Is Built Into This Static Bridge (So You Never Need to Update It)
- All 6 EXTOS content scripts (`content-po-bridge.js`, `content-po-auth.js`, `content-pair-sync.js`, `content-swipe.js`, `content-ai.js`, `content-bot-dev.js`) upgraded to work inside 2-level cloud framing + dynamic `TRADE_ORIGINS` whitelisting.
- Automatic `declarativeNetRequest` X-Frame-Options & CSP removal so OlympTrade, PocketOption, Quotex, Gemini, and DRVBOT load cleanly inside your cloud-hosted EXTOS split panes.
- Automatic PocketOption `SameSite=None` cookie fixer & `ci_session` WebSocket auth bridge.
- Full `chrome.*` RPC proxy for `cookies`, `tabs`, `windows`, `storage`, and `captureVisibleTab`.
- Dual persistent `/ws-bridge` WebSockets (EXTOS + DRVBOT) with 20s heartbeat + 1-min MV3 `chrome.alarms` keepalive for instant zero-refresh hot-reloading.
