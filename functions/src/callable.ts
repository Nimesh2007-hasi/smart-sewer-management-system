import { HttpsError, onCall } from "firebase-functions/v2/https";
import { getAuth } from "firebase-admin/auth";
import { z } from "zod";
import { db } from "./config";
import { issueCommand } from "./commands";

const DiversionReq = z.object({ gateId: z.string().min(1).max(40), target: z.enum(["tank", "normal"]), reason: z.string().min(5).max(300) });

/** Operator/admin request. Authorization is checked here, server-side, from the verified ID token. */
export const requestDiversion = onCall(async (req) => {
  const role = req.auth?.token.role as string | undefined;
  if (!req.auth) throw new HttpsError("unauthenticated", "Sign in required.");
  if (role !== "admin" && role !== "operator") throw new HttpsError("permission-denied", "Operator or administrator role required.");
  const parsed = DiversionReq.safeParse(req.data);
  if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid request.");
  const r = await issueCommand({ ...parsed.data, source: "manual", by: req.auth.token.email ?? req.auth.uid });
  if (!r.ok) throw new HttpsError("failed-precondition", r.reasons.join(" "));
  return { commandId: r.commandId, state: "authorized" };
});

/** Administrators assign roles (custom claims). Bootstrap the first admin with the Admin SDK — see README. */
export const setUserRole = onCall(async (req) => {
  if (req.auth?.token.role !== "admin") throw new HttpsError("permission-denied", "Administrator role required.");
  const p = z.object({ uid: z.string().min(1), role: z.enum(["admin", "operator", "viewer"]) }).safeParse(req.data);
  if (!p.success) throw new HttpsError("invalid-argument", "Invalid request.");
  await getAuth().setCustomUserClaims(p.data.uid, { role: p.data.role });
  await db().doc(`users/${p.data.uid}`).set({ role: p.data.role, active: true }, { merge: true });
  return { ok: true };
});
