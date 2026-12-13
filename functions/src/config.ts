import { setGlobalOptions } from "firebase-functions/v2";
import { getDatabase } from "firebase-admin/database";
import { getFirestore } from "firebase-admin/firestore";
import { DEFAULT_SETTINGS } from "./shared/defaults";
import type { SystemSettings } from "./shared/types";

/** Must match the region of your Realtime Database instance for database triggers. */
export const REGION = process.env.FUNCTIONS_REGION || "us-central1";
setGlobalOptions({ region: REGION, maxInstances: 10 });

export const db = () => getFirestore();
export const rtdb = () => getDatabase();
export const GATE_ID = "GATE-01";

export async function loadSettings(): Promise<SystemSettings> {
  const snap = await db().doc("systemSettings/main").get();
  return { ...DEFAULT_SETTINGS, ...(snap.data() as Partial<SystemSettings> | undefined) };
}
