
"use client";

import { useMemo, useState } from "react";
import {
  Droplets,
  Gauge,
  Waves,
  Activity,
} from "lucide-react";

import { useData } from "@/lib/data/store";
import { stationStatus } from "@/lib/derive";
import { ago, fmtDateTime, fmtNum } from "@/lib/utils";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import { Select } from "@/components/ui/input";

import {
  PageHeader,
  QualityBadge,
  StatusBadge,
} from "@/components/common/status";

import { TimeSeries } from "@/components/common/charts";

import type { SensorKey } from "@/shared/types";

const SENSOR_CONFIG = {
  ph: {
    label: "pH",
    unit: "",
    digits: 2,
    key: "ph" as const,
    description: "Water acidity and alkalinity",
    icon: Gauge,
  },

  turbidity: {
    label: "Turbidity",
    unit: "index",
    digits: 1,
    key: "turbidity" as const,
    description: "Water cloudiness index",
    icon: Waves,
  },

  tds: {
    label: "TDS",
    unit: "ppm",
    digits: 0,
    key: "tds" as const,
    description: "Total dissolved solids",
    icon: Droplets,
  },
};

type DisplaySensor = keyof typeof SENSOR_CONFIG;

function hasSensor(
  reading: {
    availableSensors?: SensorKey[];
  } | undefined,
  sensor: SensorKey,
  source: "live" | "simulated",
) {
  if (!reading) return false;

  if (reading.availableSensors) {
    return reading.availableSensors.includes(sensor);
  }

  // Backward compatibility with older turbidity-only readings.
  return source === "simulated" || sensor === "turbidity";
}

export default function MonitoringPage() {

  const {
    snap,
    now,
    online,
    source,
    quality,
  } = useData();

  const [id, setId] = useState(
    snap.stations[0]?.id ?? "ST-01",
  );

  const [win, setWin] = useState(60);

  const [sensor, setSensor] =
    useState<DisplaySensor>("turbidity");

  const station =
    snap.stations.find((s) => s.id === id) ??
    snap.stations[0];

  const reading = station
    ? snap.readings[station.id]
    : undefined;

  const stationId = station?.id ?? id;

  const q = quality(stationId);

  const device = station
    ? snap.devices.find(
        (d) => d.id === station.deviceId,
      )
    : undefined;

  const config = SENSOR_CONFIG[sensor];

  const hasCurrentSensor = hasSensor(
    reading,
    sensor,
    source,
  );

  const currentValue =
    reading && hasCurrentSensor
      ? reading[config.key]
      : null;

  const history = useMemo(
    () =>
      (snap.history[stationId] ?? []).slice(-win),
    [snap.history, stationId, win],
  );

  const historyPoints = history.filter(
    (point) => hasSensor(point, sensor, source),
  );

  const stale =
    q === "stale" || q === "offline";

  const sensorValue =
    currentValue !== null &&
    Number.isFinite(currentValue)
      ? fmtNum(currentValue, config.digits)
      : "—";

  const unit =
    sensor === "turbidity"
      ? reading?.turbidityUnit === "NTU"
        ? "NTU"
        : "index"
      : config.unit;

  const Icon = config.icon;

  const chartColor =
    sensor === "ph"
      ? "#0F766E"
      : sensor === "turbidity"
        ? "#2563EB"
        : "#7C3AED";

  return (
    <>
      <PageHeader
        title="Live sensor monitoring"
        description="Monitor real-time pH, turbidity and total dissolved solids readings from the ESP32 monitoring station."
        actions={
          <>
            <Select
              aria-label="Station"
              value={id}
              onChange={(e) => setId(e.target.value)}
            >
              {snap.stations.map((s) => (
                <option
                  key={s.id}
                  value={s.id}
                >
                  {s.id} — {s.name}
                </option>
              ))}
            </Select>

            <Select
              aria-label="History window"
              value={win}
              onChange={(e) =>
                setWin(Number(e.target.value))
              }
            >
              <option value={12}>
                Latest 12 readings
              </option>
              <option value={60}>
                Last 2 minutes
              </option>
              <option value={150}>
                Last 5 minutes
              </option>
            </Select>
          </>
        }
      />

      {/* Station information */}

      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-4 text-sm">

          <div>
            <div className="text-xs text-muted-foreground">
              Monitoring station
            </div>

            <div className="font-semibold text-navy-900">
              {station?.name ?? "No station"}
            </div>
          </div>

          <div>
            <div className="text-xs text-muted-foreground">
              Controller
            </div>

            <div className="font-medium">
              {station?.deviceId ?? "—"}
            </div>
          </div>

          <div>
            <div className="text-xs text-muted-foreground">
              WiFi signal
            </div>

            <div className="font-medium">
              {device ? `${device.rssi} dBm` : "—"}
            </div>
          </div>

          <div>
            <div className="text-xs text-muted-foreground">
              Last update
            </div>

            <div className="font-medium">
              {reading
                ? `${ago(reading.ts, now)}`
                : "No readings"}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <StatusBadge
              status={
                station
                  ? stationStatus(
                      snap,
                      station,
                      now,
                      source,
                      online,
                    )
                  : "offline"
              }
            />

            <QualityBadge quality={q} />
          </div>

        </CardContent>
      </Card>

      {/* Sensor selection */}

      <section className="mb-4 grid gap-3 sm:grid-cols-3">

        {(
          ["ph", "turbidity", "tds"] as const
        ).map((key) => {

          const item = SENSOR_CONFIG[key];

          const SensorIcon = item.icon;

          const connected = hasSensor(
            reading,
            key,
            source,
          );

          const value =
            reading && connected
              ? reading[item.key]
              : null;

          return (
            <button
              key={key}
              type="button"
              onClick={() => setSensor(key)}
              className={`rounded-lg border p-4 text-left transition ${
                sensor === key
                  ? "border-teal-600 bg-teal-50"
                  : "border-border bg-card hover:border-teal-400"
              }`}
            >
              <div className="flex items-center justify-between">

                <span className="text-sm font-medium">
                  {item.label}
                </span>

                <SensorIcon className="size-5 text-teal-700" />

              </div>

              <div className="mt-3 text-2xl font-semibold tabular-nums">

                {value !== null &&
                Number.isFinite(value)
                  ? fmtNum(value, item.digits)
                  : "—"}

                {key === "turbidity"
                  ? reading?.turbidityUnit === "NTU"
                    ? " NTU"
                    : " index"
                  : key === "tds"
                    ? " ppm"
                    : ""}
              </div>

              <div className="mt-1 text-xs text-muted-foreground">
                {connected
                  ? "Sensor connected"
                  : "Sensor not connected"}
              </div>

            </button>
          );
        })}

      </section>

      {/* Stale warning */}

      {stale && (
        <div
          role="status"
          className="mb-4 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-navy-900"
        >
          {q === "offline"
            ? "Station offline. Showing the last received reading."
            : "Sensor data is stale. Waiting for new readings."}
        </div>
      )}

      {/* Selected sensor */}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_2fr]">

        <Card>
          <CardContent className="pt-5">

            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="size-4" />
              {config.label}
            </div>

            <div
              className={`mt-3 text-4xl font-semibold tabular-nums ${
                stale
                  ? "text-muted-foreground"
                  : "text-navy-900"
              }`}
            >
              {hasCurrentSensor
                ? sensorValue
                : "—"}

              {hasCurrentSensor && unit
                ? ` ${unit}`
                : ""}
            </div>

            <div className="mt-2 text-xs text-muted-foreground">
              {config.description}
            </div>

            <div className="mt-4 border-t pt-3 text-xs text-muted-foreground">

              {reading && (
                <>
                  <div>
                    Updated: {fmtDateTime(reading.ts)}
                  </div>

                  {sensor === "turbidity" && (
                    <>
                      {reading.turbidityADC !== undefined && (
                        <div className="mt-1">
                          Raw ADC:{" "}
                          {fmtNum(
                            reading.turbidityADC,
                            1,
                          )}
                        </div>
                      )}

                      {reading.turbidityVoltage !== undefined && (
                        <div className="mt-1">
                          Sensor voltage:{" "}
                          {fmtNum(
                            reading.turbidityVoltage,
                            3,
                          )} V
                        </div>
                      )}

                      {reading.turbidityCondition && (
                        <div className="mt-2 font-medium text-navy-900">
                          {reading.turbidityCondition}
                        </div>
                      )}
                    </>
                  )}

                  {sensor === "tds" && (
                    <div className="mt-1">
                      EC: {fmtNum(reading.ec, 1)} µS/cm
                    </div>
                  )}

                  {sensor === "ph" && (
                    <div className="mt-1">
                      Calibrated pH reading
                    </div>
                  )}
                </>
              )}

            </div>

          </CardContent>
        </Card>

        {/* History chart */}

        <Card>

          <CardHeader>
            <CardTitle>
              {config.label} history
              {unit ? ` (${unit})` : ""}
            </CardTitle>
          </CardHeader>

          <CardContent>

            {hasCurrentSensor &&
            historyPoints.length > 1 ? (

              <TimeSeries
                data={historyPoints}
                series={[
                  {
                    key: config.key,
                    label: config.label,
                    color: chartColor,
                  },
                ]}
                height={250}
              />

            ) : (

              <div className="grid h-[250px] place-items-center text-center text-sm text-muted-foreground">

                <div>
                  <Activity className="mx-auto mb-2 size-7" />

                  {!hasCurrentSensor
                    ? "This sensor is not connected or its data has not been received."
                    : "Waiting for historical samples."}
                </div>

              </div>
            )}


          </CardContent>
        </Card>

      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        Readings are received from the ESP32 through Firebase
        Realtime Database. Historical charts use stored station
        readings.
      </p>

    </>
  );
}
