# Smart Sewer Management System — Monitoring Edition

A trimmed version of the full project with **four pages only**:

| Page | What it does |
|---|---|
| **Dashboard** | Overall status, stations reporting, active alerts, gate position, tank fill, pH / turbidity / EC / TDS per station, flow schematic, recent activity |
| **Live monitoring** | Per-station pH, turbidity, EC, TDS, temperature, water level, flow; live charts with threshold lines; Live / Simulated / Stale badges |
| **Alerts** | Critical / warning / info, history, filtering and search, acknowledgement, push-notification opt-in, demo scenario controls |
| **Reports** | Daily / weekly / monthly water quality, abnormal readings, diversion activity, tank usage, device uptime, CSV export |

Stack: Next.js 14 (App Router) · TypeScript · Tailwind · shadcn-style UI · Recharts · Firebase (Auth, Firestore, Realtime DB, Functions, FCM) · PWA.

The dashboard still **shows** the diversion gate and holding tank (read-only). Controlling the gate, tank management, map, device management, detection tuning and settings pages are not in this edition.

## Run the demo (no Firebase needed)
```bash
npm install
cp .env.example .env.local
# Set NEXT_PUBLIC_DATA_MODE=demo in .env.local for the simulator
npm run dev                       # http://localhost:3000
```
Everything is labelled **Simulated**. Open **Alerts → Demo scenarios**, pick a station, click *Acidic pH drop*, and watch the alert appear (after 3 consecutive readings) on Alerts, Dashboard and Live monitoring. Turn on *Automatic diversion* first to see the gate move and the tank fill, or set the tank level to 94% to see the tank alerts and the local tank-full protection.
Use the role selector in the top bar: viewers are read-only; operators and administrators can acknowledge alerts and use the demo controls.

Production build / PWA: `npm run build && npm start` (the service worker registers only in production).

## Go live (turbidity-only package)
This packaged build is configured for one physical station (ST-01 / ESP32-01) and displays only turbidity. See [TURBIDITY_ONLY_SETUP.md](TURBIDITY_ONLY_SETUP.md) for the complete wiring, provisioning, firmware and deployment procedure.

1. Create a Firebase project; enable Email/Password auth, Firestore, Realtime Database, Cloud Messaging; Blaze plan for Functions.
2. Fill `.env.local`: `NEXT_PUBLIC_DATA_MODE=live`, the web config, and the VAPID key (public identifiers, not secrets).
3. `npm i -g firebase-tools && firebase login && firebase use <project>`
4. `cd functions && npm install && cd .. && npm run functions:build`
5. Create your user in the Auth console, then provision locally with a service account that stays **off the repo and off Vercel**:
   ```bash
   cd functions && GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/seed.js you@example.org
   ```
   (creates stations/devices, prints each device's HMAC secret once, makes you admin).
6. `npm run deploy:firebase`, then put the `device` function URL into `firmware/esp32_node/config.h`.
7. Deploy the web app to Vercel with only the `NEXT_PUBLIC_*` variables.

Detection thresholds, staleness limit and notification preferences have no settings page in this edition. Edit them in Firestore `systemSettings/main` (same shape as `src/shared/defaults.ts`), or ask for the settings page to be added back.

## What is unchanged from the full project
- `src/shared`: detection rules and diversion guard (used by browser simulator **and** Cloud Functions).
- `functions/`: HMAC-authenticated ESP32 ingestion, detection trigger, alert de-duplication, FCM push, watchdog, tank trigger. The diversion-command callable still exists server-side (role-protected; refused while `demoMode` is true) but this edition has **no UI for it**. Delete `requestDiversion` from `functions/src/callable.ts` if you want the cloud to have no command path at all, and remove command polling from the firmware.
- `firestore.rules`, `database.rules.json`, `public/sw.js` (shell-only caching, sensor data never cached), manifest, `firmware/esp32_node`.

## Honest limitations
- Built without network access: the logic layer is type-checked and behaviour-tested (detection, guard, command lifecycle, interlocks, alerts), but `npm install`, a full `next build` and live Firebase were not run. Expect small fixes on first build.
- Demo thresholds are not calibrated for any real site. The system flags unusual conditions; it does not identify chemicals or prove toxicity.
- Reports are synthetic and labelled so; real reports need a scheduled aggregation function.
- The firmware is a reference skeleton, not certified safety equipment.
