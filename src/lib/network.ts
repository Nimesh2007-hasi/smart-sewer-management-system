import type { Station } from "@/shared/types";

/**
 * Demo network layout. In live mode, stations come from Firestore `monitoringStations`
 * (this file is then only a fallback for map geometry — see docs/ARCHITECTURE.md).
 * Coordinates are placeholders: edit them to your real channel.
 */
export const GATE_ID = "GATE-01";

export const STATIONS: Station[] = [
  { id: "ST-01", name: "North Trunk Inlet", channel: "Main open channel", lat: 6.9395, lng: 79.8503, deviceId: "ESP32-01", diversionGateId: GATE_ID },
];

export const SENSOR_KEYS = ["ph", "turbidity", "ec", "tds", "temp", "level", "flow"] as const;
