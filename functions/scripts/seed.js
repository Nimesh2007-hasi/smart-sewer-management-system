/**
 * One-off provisioning script. Run locally (or against the emulator):
 *   cd functions && npm i && GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/seed.js you@example.org
 * The service-account file is used ONLY on your machine. Never commit it, never put it in the web app or Vercel.
 *
 * Creates: monitoringStations, devices, deviceSecrets (random per device — printed once), systemSettings/main
 * (demoMode TRUE: physical actuation stays disabled), and grants the given user the admin role.
 */
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const { randomBytes } = require("node:crypto");
initializeApp();
const db = getFirestore();

// This deployment is configured for one physical turbidity station.
const STATIONS = [["ST-01", "North Trunk Inlet", 6.9395, 79.8503]];

(async () => {
  for (const [i, [id, name, lat, lng]] of STATIONS.entries()) {
    const deviceId = `ESP32-0${i + 1}`;
    const upstream = i <= 3;
    await db.doc(`monitoringStations/${id}`).set({ name, channel: "Main open channel", lat, lng, deviceId, diversionGateId: upstream ? "GATE-01" : null, isGate: id === "ST-04" });
    await db.doc(`devices/${deviceId}`).set({ stationId: id, name: `${name} controller`, notes: "" }, { merge: true });
    const exists = (await db.doc(`deviceSecrets/${deviceId}`).get()).exists;
    if (!exists) {
      const secret = randomBytes(32).toString("hex");
      await db.doc(`deviceSecrets/${deviceId}`).set({ secret, revoked: false, createdAt: Date.now() });
      console.log(`${deviceId} secret (flash into firmware, shown once): ${secret}`);
    }
  }
  await db.doc("systemSettings/main").set({ demoMode: true, operatingMode: "manual" }, { merge: true });
  const email = process.argv[2];
  if (email) {
    const u = await getAuth().getUserByEmail(email);
    await getAuth().setCustomUserClaims(u.uid, { role: "admin" });
    await db.doc(`users/${u.uid}`).set({ email, role: "admin", active: true, notifications: { critical: true, warning: true, info: false, push: true } }, { merge: true });
    console.log(`Granted admin to ${email}. Sign out and in again to refresh the token.`);
  }
  console.log("Seed complete. demoMode is TRUE; set systemSettings/main.demoMode=false only during supervised hardware commissioning.");
})();
