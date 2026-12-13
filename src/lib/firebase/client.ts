import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getDatabase, type Database } from "firebase/database";
import { getFunctions, type Functions } from "firebase/functions";

/**
 * Firebase WEB config values are public identifiers, not secrets. Access is controlled by
 * Firebase Authentication + Security Rules + Cloud Functions. No service-account credential
 * is ever used or referenced in this app.
 */
const cfg = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(cfg.apiKey && cfg.projectId && cfg.databaseURL && cfg.appId);
const requested = process.env.NEXT_PUBLIC_DATA_MODE === "live";
/** "live" only when requested AND configured; otherwise the app runs the clearly-labelled simulator. */
export const DATA_MODE: "live" | "demo" = requested && isFirebaseConfigured ? "live" : "demo";
export const MISCONFIGURED_LIVE = requested && !isFirebaseConfigured;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured) return null;
  return getApps()[0] ?? initializeApp(cfg);
}
export const getAuthClient = (): Auth | null => { const a = getFirebaseApp(); return a ? getAuth(a) : null; };
export const getDb = (): Firestore | null => { const a = getFirebaseApp(); return a ? getFirestore(a) : null; };
export const getRtdb = (): Database | null => { const a = getFirebaseApp(); return a ? getDatabase(a) : null; };
export const getFns = (): Functions | null => {
  const a = getFirebaseApp();
  return a ? getFunctions(a, process.env.NEXT_PUBLIC_FUNCTIONS_REGION || "us-central1") : null;
};
