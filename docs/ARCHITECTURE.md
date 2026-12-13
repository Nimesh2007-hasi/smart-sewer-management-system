> **Monitoring Edition:** the web app contains only Dashboard, Live monitoring, Alerts and Reports. The backend and firmware below are unchanged from the full project; the diversion-command path has no UI in this edition.

# Architecture

```
 ESP32 stations ──HTTPS + HMAC──▶ Cloud Function `device` ──▶ Realtime DB  live/…   ──▶ Web app (listeners)
 (sensors, gate,                    (validate, replay-check)    Firestore history/alerts
  tank, local safety)                                                 ▲
        ▲                                                              │
        │ poll GET /commands                RTDB trigger processReading ─┤ detection (shared rules)
        │ ack  POST /commands/ack           RTDB trigger processTank     │ alerts + FCM
        │                                   scheduled   watchdog         │ comms loss, command timeout
        └──────────── authorised command ◀── callable requestDiversion ◀─┘ operator (Firebase ID token, role claim)
```

## Trust boundaries
| Actor | Can do | Cannot do |
|---|---|---|
| Browser (operator/admin) | read live data, acknowledge alerts, call `requestDiversion`, edit settings (admin) | write sensor data, valve state, tank state, alerts, commands |
| ESP32 | post readings/status/valve/tank, poll & ack its own commands | read other devices' data, hold any Firebase credential |
| Cloud Functions | everything (Admin SDK, own identity) | — |
| Service-account JSON | used only by `functions/scripts/seed.js` on an admin's laptop | never in Vercel, never in the browser bundle |

## Device authentication
`x-signature = HMAC-SHA256(secret, deviceId.timestamp.METHOD.path.rawBody)`; timestamp within ±2 min and strictly increasing per device; secret in `deviceSecrets/{id}` (client access denied by rules); per-device revoke flag. For production, move secrets to Secret Manager and pin the TLS root CA in firmware.

## Data layout
Realtime Database (live, ephemeral)
- `live/stations/{id}/{reading,recent,status,lastStored}`
- `live/devices/{deviceId}` · `live/tank` · `live/valves/{gateId}`
- `commands/{deviceId}/{commandId}` — `authorized → sent → (executing) → confirmed | failed | timeout`
- `meta/lastTs/{deviceId}` — replay protection

Firestore (durable): `users`, `devices`, `deviceSecrets`, `monitoringStations`, `sensorReadings` (1/min/station), `alerts`, `diversionEvents` (command lifecycle + audit log), `tankRecords`, `disposalRecords`, `systemSettings/main`.

## Diversion command lifecycle
1. Operator confirms in the dialog (pre-flight checklist + reason). 2. Callable verifies role, runs the **shared guard** against live telemetry, writes the command. 3. ESP32 polls, runs its **own** interlocks, may refuse. 4. Gate moves. 5. ESP32 acks `confirmed` with the *measured* position; the server marks success only if `position == target`. 6. No confirmation before `expiresAt` → `timeout` + critical alert, gate treated as *position unknown*.

## Safety layers (outermost = least trusted)
1. UI hints (role, disabled buttons). 2. Callable authorisation + shared guard. 3. Firestore/RTDB rules. 4. **ESP32 local logic** (`safetyTick`): tank-full, float switch, level-sensor fault, comms-loss timeout, travel timeout, physical e-stop — always returns to the NORMAL route. 5. **Hardware**: float-switch interlock cutting the "to tank" drive, spring-return/fail-safe actuator. Layers 4–5 must not depend on the cloud.

`demoMode` (systemSettings/main) defaults to **true**: the callable refuses all physical commands. Turn it off only during supervised commissioning.

## Shared code
`src/shared` (types, detection, guard, defaults) is the single implementation used by the browser simulator and Cloud Functions; `npm run sync:shared` copies it to `functions/src/shared` before build.

## Staged delivery status
| Stage | Status in this repo |
|---|---|
| 1 UI + simulated data | **Complete**; simulator runs the real detection + guard |
| 2 Firebase + auth | Implemented (client, roles via custom claims, rules, seed script); needs your Firebase project |
| 3 Storage + live updates | Implemented (ingest → RTDB/Firestore → listeners); untested against real project |
| 4 ESP32 integration | Reference firmware skeleton; sensor calibration and TLS pinning are yours |
| 5 Detection | Implemented in Cloud Function `processReading` (same rules as demo) |
| 6 Tank + diversion | Implemented end-to-end (callable, ack, watchdog); validate on bench with the actuator disconnected |
| 7 Reports, notifications, PWA | PWA, FCM, CSV done; **reports use synthetic data** until a scheduled aggregation job is added |
