import { getMessaging } from "firebase-admin/messaging";
import { db } from "./config";
import type { Severity } from "./shared/types";

/**
 * Sends DATA-ONLY push messages (the app's service worker renders them) to staff whose
 * notification preferences include this severity. Invalid tokens are pruned.
 */
export async function notifyStaff(severity: Severity, p: { title: string; body: string; alertId: string; url?: string }) {
  const users = await db().collection("users").where("active", "==", true).get();
  const targets: { uid: string; token: string }[] = [];
  for (const u of users.docs) {
    const prefs = u.get("notifications") ?? { critical: true, warning: true, info: false, push: true };
    if (!prefs.push || !prefs[severity]) continue;
    const toks = await u.ref.collection("fcmTokens").get();
    toks.forEach((t) => targets.push({ uid: u.id, token: t.id }));
  }
  if (!targets.length) return;
  const res = await getMessaging().sendEachForMulticast({
    tokens: targets.map((t) => t.token),
    data: { title: p.title, body: p.body, severity, alertId: p.alertId, url: p.url ?? "/alerts" },
    webpush: { headers: { Urgency: severity === "critical" ? "high" : "normal" } },
  });
  await Promise.all(res.responses.map((r, i) =>
    !r.success && /registration-token-not-registered|invalid-argument/.test(r.error?.code ?? "")
      ? db().doc(`users/${targets[i].uid}/fcmTokens/${targets[i].token}`).delete() : null));
}
