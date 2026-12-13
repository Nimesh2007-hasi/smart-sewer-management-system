import { initializeApp } from "firebase-admin/app";
initializeApp();
import "./config";

export { device } from "./device";
export { requestDiversion, setUserRole } from "./callable";
export { processReading, processTank, watchdog } from "./triggers";
