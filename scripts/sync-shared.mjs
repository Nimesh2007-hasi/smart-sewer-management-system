// Copies pure-TypeScript domain logic (detection rules, diversion guard, types)
// into the Cloud Functions package so the browser demo, the server and the
// documentation all use ONE implementation of the safety-relevant rules.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "src", "shared");
const to = join(root, "functions", "src", "shared");
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
console.log("[sync-shared] src/shared -> functions/src/shared");
