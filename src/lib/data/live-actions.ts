import { doc, updateDoc } from "firebase/firestore";
import { getDb } from "@/lib/firebase/client";

/** The only write the browser performs: acknowledging an alert (allowed by Firestore rules for operator/admin). */
export async function liveAcknowledge(id: string, by: string) {
  const db = getDb(); if (!db) return;
  await updateDoc(doc(db, "alerts", id), { status: "acknowledged", acknowledgedBy: by, acknowledgedAt: Date.now() });
}
