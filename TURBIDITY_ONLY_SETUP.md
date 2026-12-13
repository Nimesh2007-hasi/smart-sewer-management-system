# Turbidity-only ESP32 deployment (ST-01)

This build sends ONLY turbidity data. The API normalizes the old shared Reading shape with zero values for unused fields, but sets `availableSensors: ["turbidity"]`; the UI and detection engine ignore all other sensor fields.

## Hardware
- ESP32 DevKit V1, 30-pin.
- Turbidity sensor analog output -> GPIO 35.
- Sensor ground -> ESP32 GND.
- Sensor supply -> use the voltage required by the sensor module, and ensure its analog output reaching GPIO35 never exceeds 3.3 V. Keep your existing voltage divider and calibration.
- The supplied calibration points are retained: ADC > 490 NORMAL; ADC 460..490 SUSPICIOUS; ADC < 460 HIGHLY CLOUDY.
- Cloudiness index maps ADC 490 to 250 and ADC 460 to 500. It is NOT NTU.

## Arduino IDE
Install/select ESP32 board package and install **ArduinoJson 7.x**. Open `firmware/esp32_node/esp32_node.ino`. Copy `config.local.h.example` to `config.local.h` in the same folder and fill Wi-Fi credentials, the device secret, and the deployed function URL. Do not commit or share `config.local.h`.

The device is configured as `ESP32-01` paired to `ST-01`, matching the one-station provisioning script. API_HOST must be the exact HTTPS URL of the deployed `device` Cloud Function, without `/readings` appended; firmware adds that path.

## Firebase one-time setup
1. Create/choose Firebase project and enable Email/Password Authentication, Firestore, and Realtime Database. Cloud Functions require the Blaze plan.
2. Install Node.js 20 and Firebase CLI. From project root: `npm install -g firebase-tools`, `firebase login`, `firebase use YOUR_PROJECT_ID`.
3. In Firebase Authentication, create the admin user that will log into the web app.
4. Download a service-account key for local provisioning only. Place it at `functions/service-account.json` (not committed). From `functions/`, run `npm install` then `GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/seed.js admin@example.com`. On Windows PowerShell use `$env:GOOGLE_APPLICATION_CREDENTIALS="./service-account.json"; node scripts/seed.js admin@example.com`.
5. Copy the one-time `ESP32-01 secret` printed by the seed script into `config.local.h` as `DEVICE_SECRET`. If the secret is lost, provision a new one or rotate the Firestore `deviceSecrets/ESP32-01` secret and update firmware.
6. Deploy: from project root run `npm install`, `npm --prefix functions install`, `npm run deploy:firebase`. The command deploys Functions, Firestore rules, and Realtime Database rules. Confirm `device` is deployed in `us-central1` (or update `FUNCTIONS_REGION`).
7. Copy the exact HTTPS URL shown for the `device` function into `API_HOST`.
8. In Firestore, check `systemSettings/main`. `demoMode` may remain true for this turbidity-only sensor; it disables physical actuation, not sensor ingestion. Keep `operatingMode` manual.
9. Create `.env.local` from `.env.example`, set `NEXT_PUBLIC_DATA_MODE=live`, and fill the Firebase web app config values from Project settings > General > Your apps. Never put a service-account key or device secret in `.env.local`.
10. Start web app: `npm run dev`. Log in with the Firebase Auth admin user. Open `/monitoring` and select ST-01.

## Firebase paths
- Latest: `live/stations/ST-01/reading`
- Recent chart points: `live/stations/ST-01/recent` (last 12 points)
- Device heartbeat: `live/devices/ESP32-01`
- Long-term downsampled records: Firestore `sensorReadings` (one per minute)

## Security note
The sketch currently uses `WiFiClientSecure::setInsecure()` for first commissioning, matching the source firmware's approach. This disables TLS certificate validation. Before production, replace it with `setCACert()` using the correct trusted CA certificate for the deployed Cloud Functions host. HMAC still authenticates each request, but it does not replace TLS certificate validation.

## Calibration / units
The sketch preserves the ADC thresholds and voltage-divider ratio supplied in the conversation. The cloudiness index is an arbitrary calibrated index. Do not label it NTU. Only label it NTU after calibration against traceable turbidity standards and implementing the corresponding conversion.
