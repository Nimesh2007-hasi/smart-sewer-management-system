//npm run dev -- -p 3100
"use client";

import Link from "next/link";
import {
  Activity,
  Bell,
  Cpu,
  Droplets,
  Gauge,
  Waves,
} from "lucide-react";

import { useData } from "@/lib/data/store";
import { stationStatus, systemStatus } from "@/lib/derive";
import { ago, fmtDateTime, fmtNum, cn } from "@/lib/utils";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import {
  Empty,
  PageHeader,
  QualityBadge,
  SeverityBadge,
  Stat,
  StatusBadge,
  TONE_BG,
} from "@/components/common/status";

import { TankGauge } from "@/components/tank/tank-gauge";
import { TimeSeries } from "@/components/common/charts";

import type {
  DataQuality,
  SensorKey,
  StationStatus,
} from "@/shared/types";

const SENSOR_FIELDS = {
  ph: {
    label: "pH",
    key: "ph" as const,
    unit: "",
    digits: 2,
  },
  turbidity: {
    label: "Turbidity",
    key: "turbidity" as const,
    unit: "",
    digits: 1,
  },
  tds: {
    label: "TDS",
    key: "tds" as const,
    unit: "ppm",
    digits: 0,
  },
};

function hasSensor(
  reading: { availableSensors?: SensorKey[] } | undefined,
  sensor: SensorKey,
  source: "live" | "simulated",
) {
  if (!reading) return false;

  if (reading.availableSensors) {
    return reading.availableSensors.includes(sensor);
  }

  return source === "simulated" || sensor === "turbidity";
}
function metricValues(
  stations: { id: string }[],
  readings: Record<
    string,
    {
      availableSensors?: SensorKey[];
      ph: number;
      turbidity: number;
      tds: number;
    }
  >,
  sensor: SensorKey,
  key: "ph" | "turbidity" | "tds",
  source: "live" | "simulated",
) {
  return stations.flatMap((station) => {
    const reading = readings[station.id];

    return reading &&
      hasSensor(reading, sensor, source) &&
      Number.isFinite(reading[key])
      ? [reading[key]]
      : [];
  });
}

function average(values: number[]) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) /
        values.length
    : null;
}

export default function DashboardPage() {
  const { snap, now, online, source, quality } = useData();

  const statuses = Object.fromEntries(
    snap.stations.map((station) => [
      station.id,
      stationStatus(
        snap,
        station,
        now,
        source,
        online,
      ),
    ]),
  ) as Record<string, StationStatus>;

  const system = systemStatus(
    snap,
    Object.values(statuses),
  );

  const openAlerts = snap.alerts.filter(
    (alert) => alert.status !== "resolved",
  );

  const reporting = snap.stations.filter((station) => {
    const q = quality(station.id);
    return q === "live" || q === "simulated";
  }).length;

  const phValues = metricValues(
    snap.stations,
    snap.readings,
    "ph",
    "ph",
    source,
  );

  const turbidityValues = metricValues(
    snap.stations,
    snap.readings,
    "turbidity",
    "turbidity",
    source,
  );

  const tdsValues = metricValues(
    snap.stations,
    snap.readings,
    "tds",
    "tds",
    source,
  );

  const phAverage = average(phValues);
  const turbidityAverage = average(turbidityValues);
  const tdsAverage = average(tdsValues);

  const firstStation = snap.stations[0];

  const firstReading = firstStation
    ? snap.readings[firstStation.id]
    : undefined;

  const firstHistory = firstStation
    ? snap.history[firstStation.id] ?? []
    : [];

  const tankAge = snap.tank.ts
    ? (now - snap.tank.ts) / 1000
    : Number.POSITIVE_INFINITY;

  let tankQuality: DataQuality = "offline";

  if (snap.tank.ts && snap.tank.sensorOk) {
    if (tankAge > snap.settings.staleAfterSec * 4) {
      tankQuality = "offline";
    } else if (
      !online ||
      tankAge > snap.settings.staleAfterSec
    ) {
      tankQuality = "stale";
    } else {
      tankQuality =
        source === "simulated" ? "simulated" : "live";
    }
  }

  const tankHasReading = tankQuality !== "offline";

  const activityRows = snap.activity.length
    ? snap.activity.slice(0, 8)
    : openAlerts.slice(0, 8).map((alert) => ({
        id: alert.id,
        ts: alert.ts,
        kind: "alert" as const,
        text: `${alert.title} — ${alert.stationName}`,
      }));

  const turbidityUnit =
    firstReading?.turbidityUnit === "NTU"
      ? "NTU"
      : "index";

  return (
    <>
      <PageHeader
        title="Smart Sewer — System overview"
        description="Water-quality readings, holding-tank status, station connectivity and emergency alerts."
        actions={
          <Link
            href="/monitoring"
            className="text-sm font-medium text-teal-700 hover:underline"
          >
            Open monitoring →
          </Link>
        }
      />

      {/* Overall system status */}

      <section
        aria-label="Overall system status"
        className="grid grid-cols-1 gap-3 sm:grid-cols-3"
      >
        <div
          className={cn(
            "rounded-lg p-4 text-white",
            system.tone === "crit"
              ? "bg-crit"
              : system.tone === "warn"
                ? "bg-warn"
                : "bg-navy-800",
          )}
        >
          <div className="text-xs font-medium text-white/75">
            Overall system status
          </div>

          <div className="mt-1.5 flex items-center gap-2 text-xl font-semibold">
            <span
              className={cn(
                "size-2.5 rounded-full",
                system.tone === "ok"
                  ? "bg-[#4ADE80]"
                  : "bg-white",
              )}
            />

            {system.label}
          </div>

          <div className="mt-1 text-xs text-white/75">
            {system.reasons.length
              ? system.reasons.join(" · ")
              : "No active system alerts"}
          </div>
        </div>

        <Stat
          label="Stations reporting"
          value={`${reporting}/${snap.stations.length}`}
          tone={
            reporting === snap.stations.length
              ? "ok"
              : "warn"
          }
          hint="Live or simulated data received recently"
          icon={<Cpu className="size-4" />}
        />

        <Stat
          label="Active alerts"
          value={openAlerts.length}
          tone={
            openAlerts.some(
              (alert) => alert.severity === "critical",
            )
              ? "crit"
              : openAlerts.length
                ? "warn"
                : "ok"
          }
          hint="Unresolved emergency and warning events"
          icon={<Bell className="size-4" />}
        />
      </section>

      {/* Current water quality */}

      <section
        aria-label="Current water quality"
        className="mt-4 grid gap-3 sm:grid-cols-3"
      >
        <Stat
          label="Current pH (station average)"
          value={
            phAverage === null
              ? "—"
              : fmtNum(phAverage, 2)
          }
          hint={
            phValues.length
              ? `${phValues.length} connected station(s)`
              : "No pH probe connected"
          }
          tone={phValues.length ? "info" : "neutral"}
          icon={<Gauge className="size-4" />}
        />

        <Stat
          label={`Current turbidity (${turbidityUnit})`}
          value={
            turbidityAverage === null
              ? "—"
              : fmtNum(turbidityAverage, 1)
          }
          hint={
            turbidityValues.length
              ? `${turbidityValues.length} connected station(s)`
              : "No turbidity probe connected"
          }
          tone={
            turbidityValues.length ? "info" : "neutral"
          }
          icon={<Waves className="size-4" />}
        />

        <Stat
          label="Current TDS"
          value={
            tdsAverage === null
              ? "—"
              : fmtNum(tdsAverage, 0)
          }
          unit={tdsAverage === null ? undefined : "ppm"}
          hint={
            tdsValues.length
              ? `${tdsValues.length} connected station(s)`
              : "No TDS probe connected"
          }
          tone={tdsValues.length ? "info" : "neutral"}
          icon={<Droplets className="size-4" />}
        />
      </section>

      {/* Holding tank and station readings */}

      <section className="mt-4 grid gap-4 lg:grid-cols-[minmax(260px,0.8fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Holding tank</CardTitle>
            <QualityBadge quality={tankQuality} />
          </CardHeader>

          <CardContent className="flex min-h-64 flex-col items-center justify-center">
            {tankHasReading ? (
              <>
                <TankGauge
                  levelPct={snap.tank.levelPct}
                  highPct={snap.settings.tank.highPct}
                  criticalPct={snap.settings.tank.criticalPct}
                  status={snap.tank.status}
                  compact
                />

                <div className="mt-2 text-center text-xs text-muted-foreground">
                  {fmtNum(snap.tank.volumeL, 0)} L of{" "}
                  {fmtNum(snap.tank.capacityL, 0)} L
                  {snap.tank.ts
                    ? ` · Updated ${ago(snap.tank.ts, now)}`
                    : ""}
                </div>
              </>
            ) : (
              <Empty
                icon={<Gauge className="size-6" />}
                title="No tank sensor data"
                hint="Connect a level sensor and send tank readings to Firebase to display the fill percentage."
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>
              Latest readings by monitoring station
            </CardTitle>

            <Link
              href="/monitoring"
              className="text-xs font-medium text-teal-700 hover:underline"
            >
              View history
            </Link>
          </CardHeader>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-y bg-secondary/60 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">
                    Station
                  </th>
                  <th className="px-2 py-2 font-medium">
                    Status
                  </th>
                  <th className="px-2 py-2 text-right font-medium">
                    pH
                  </th>
                  <th className="px-2 py-2 text-right font-medium">
                    Turbidity
                  </th>
                  <th className="px-2 py-2 text-right font-medium">
                    TDS
                  </th>
                  <th className="px-4 py-2 font-medium">
                    Data quality / updated
                  </th>
                </tr>
              </thead>

              <tbody>
                {snap.stations.map((station) => {
                  const reading =
                    snap.readings[station.id];

                  const q = quality(station.id);

                  const stale =
                    q === "stale" || q === "offline";

                  const value = (
                    sensor: SensorKey,
                    key: "ph" | "turbidity" | "tds",
                    digits: number,
                  ) => {
                    if (!reading) return "—";

                    if (!hasSensor(reading, sensor, source)) {
                      return "Not connected";
                    }

                    const number = fmtNum(
                      reading[key],
                      digits,
                    );

                    if (sensor === "turbidity") {
                      return `${number} ${
                        reading.turbidityUnit === "NTU"
                          ? "NTU"
                          : "index"
                      }`;
                    }

                    return sensor === "tds"
                      ? `${number} ppm`
                      : number;
                  };

                  return (
                    <tr
                      key={station.id}
                      className="border-b last:border-0"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-navy-900">
                          {station.name}
                        </div>

                        <div className="text-xs text-muted-foreground">
                          {station.id} · {station.deviceId}
                        </div>
                      </td>

                      <td className="px-2">
                        <StatusBadge
                          status={statuses[station.id]}
                        />
                      </td>

                      <td
                        className={cn(
                          "px-2 text-right tabular-nums",
                          stale && "text-muted-foreground",
                        )}
                      >
                        {value("ph", "ph", 2)}
                      </td>

                      <td
                        className={cn(
                          "px-2 text-right tabular-nums",
                          stale && "text-muted-foreground",
                        )}
                      >
                        {value(
                          "turbidity",
                          "turbidity",
                          1,
                        )}
                      </td>

                      <td
                        className={cn(
                          "px-2 text-right tabular-nums",
                          stale && "text-muted-foreground",
                        )}
                      >
                        {value("tds", "tds", 0)}
                      </td>

                      <td className="px-4 py-2.5">
                        <QualityBadge quality={q} />

                        <div
                          className="mt-1 text-xs text-muted-foreground"
                          title={
                            reading
                              ? fmtDateTime(reading.ts)
                              : "No readings received"
                          }
                        >
                          {reading
                            ? `${ago(reading.ts, now)} · ${fmtDateTime(reading.ts)}`
                            : "No readings received"}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </section>

      {/* Recent sensor trends */}

      <section className="mt-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-navy-900">
            Recent sensor trends
          </h2>

          {firstStation && (
            <span className="text-xs text-muted-foreground">
              {firstStation.id} · {firstStation.name}
            </span>
          )}
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          {(["ph", "turbidity", "tds"] as const).map(
            (sensor) => {
              const config = SENSOR_FIELDS[sensor];

              const points = firstHistory.filter(
                (point) =>
                  hasSensor(point, sensor, source),
              );

              const connected = hasSensor(
                firstReading,
                sensor,
                source,
              );

              const unit =
                sensor === "tds"
                  ? "ppm"
                  : sensor === "turbidity"
                    ? turbidityUnit
                    : undefined;

              return (
                <Card key={sensor}>
                  <CardHeader>
                    <CardTitle>
                      {config.label} history
                      {unit ? ` (${unit})` : ""}
                    </CardTitle>
                  </CardHeader>

                  <CardContent>
                    {connected && points.length > 1 ? (
                      <TimeSeries
                        data={points}
                        series={[
                          {
                            key: config.key,
                            label: config.label,
                            color:
                              sensor === "ph"
                                ? "#0F766E"
                                : sensor === "turbidity"
                                  ? "#2563EB"
                                  : "#7C3AED",
                          },
                        ]}
                        height={190}
                      />
                    ) : (
                      <div className="grid h-[190px] place-items-center text-center text-xs text-muted-foreground">
                        {connected
                          ? "Waiting for historical samples"
                          : "Sensor not connected at this station"}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            },
          )}
        </div>

        <p className="mt-2 text-xs text-muted-foreground">
          Charts use timestamped readings from Firebase
          Realtime Database and the stored Firestore history.
          The first configured station is used for these
          overview charts; use Monitoring to select a station.
        </p>
      </section>

      {/* Alerts and recent activity */}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Active alerts</CardTitle>

            <Link
              href="/alerts"
              className="text-xs font-medium text-teal-700 hover:underline"
            >
              All alerts
            </Link>
          </CardHeader>

          <CardContent className="space-y-2">
            {openAlerts.length === 0 && (
              <Empty
                title="No active alerts"
                hint="Emergency and warning alerts will appear here."
              />
            )}

            {openAlerts.slice(0, 6).map((alert) => (
              <div
                key={alert.id}
                className="rounded-md border p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <SeverityBadge
                    severity={alert.severity}
                  />

                  <span
                    className="text-xs text-muted-foreground"
                    title={fmtDateTime(alert.ts)}
                  >
                    {ago(alert.ts, now)}
                  </span>
                </div>

                <div className="mt-1.5 text-sm font-medium text-navy-900">
                  {alert.title}
                </div>

                <div className="text-xs text-muted-foreground">
                  {alert.stationName} · {alert.detail}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="size-4" />
              Recent activity
            </CardTitle>
          </CardHeader>

          <CardContent>
            {activityRows.length === 0 ? (
              <Empty
                title="No recent activity"
                hint="Station updates and system events will appear here."
              />
            ) : (
              <ul className="max-h-72 space-y-3 overflow-y-auto pr-1">
                {activityRows.map((item) => (
                  <li
                    key={item.id}
                    className="flex gap-2 text-xs"
                  >
                    <span
                      className={cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full",
                        TONE_BG[
                          item.kind === "alert"
                            ? "warn"
                            : "info"
                        ],
                      )}
                    />

                    <div>
                      <div className="text-navy-900">
                        {item.text}
                      </div>

                      <div
                        className="text-muted-foreground"
                        title={fmtDateTime(item.ts)}
                      >
                        {ago(item.ts, now)} ·{" "}
                        {fmtDateTime(item.ts)}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
