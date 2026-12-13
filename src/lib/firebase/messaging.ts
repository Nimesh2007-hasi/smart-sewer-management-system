import { getMessaging, getToken, isSupported } from "firebase/messaging";
import { doc, setDoc } from "firebase/firestore";
import { getDb, getFirebaseApp } from "./client";

/** Registers this browser for Firebase Cloud Messaging. Uses the app's own service worker (/sw.js). */
export async function enablePush(uid: string): Promise<{ ok: boolean; message: string }> {
  const app = getFirebaseApp(); const db = getDb();
  if (!app || !db) return { ok: false, message: "Push notifications need Firebase (live mode)." };
  if (!(await isSupported()) || !("serviceWorker" in navigator)) return { ok: false, message: "This browser does not support push notifications." };
  if ((await Notification.requestPermission()) !== "granted") return { ok: false, message: "Notification permission was not granted." };
  const registration = await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY, serviceWorkerRegistration: registration });
  if (!token) return { ok: false, message: "Could not obtain a push token." };
  await setDoc(doc(db, "users", uid, "fcmTokens", token), { token, createdAt: Date.now(), agent: navigator.userAgent.slice(0, 120) });
  return { ok: true, message: "Push notifications enabled on this device." };
}
