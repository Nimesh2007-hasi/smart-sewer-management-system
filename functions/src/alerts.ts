import { db } from "./config";
import { notifyStaff } from "./notify";
import type { Alert, Severity } from "./shared/types";

const RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };
type NewAlert = Omit<Alert, "id" | "key" | "ts" | "status">;

/** Creates or escalates an alert; de-duplicates by stationId:ruleId. Notifies on create/escalation. */
export async function upsertAlert(p: NewAlert): Promise<void> {
  const key = `${p.stationId}:${p.ruleId}`;
  const open = await db().collection("alerts").where("key", "==", key).where("status", "in", ["active", "acknowledged"]).limit(1).get();
  if (!open.empty) {
    const doc = open.docs[0]; const prev = doc.get("severity") as Severity;
    const escalated = RANK[p.severity] > RANK[prev];
    await doc.ref.update({ severity: p.severity, detail: p.detail, values: p.values, title: p.title, ...(escalated ? { status: "active" } : {}) });
    if (escalated) await notifyStaff(p.severity, { title: p.title, body: `${p.stationName}: ${p.detail}`, alertId: doc.id });
    return;
  }
  const ref = await db().collection("alerts").add({ ...p, key, ts: Date.now(), status: "active" });
  await notifyStaff(p.severity, { title: p.title, body: `${p.stationName}: ${p.detail}`, alertId: ref.id });
}

export async function resolveAlert(key: string): Promise<void> {
  const open = await db().collection("alerts").where("key", "==", key).where("status", "in", ["active", "acknowledged"]).get();
  await Promise.all(open.docs.map((d) => d.ref.update({ status: "resolved", resolvedAt: Date.now() })));
}
