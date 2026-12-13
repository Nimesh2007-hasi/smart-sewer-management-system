/*
 * Smart Sewer — ESP32 DevKit V1 (30-pin), turbidity-only station.
 * Sensor: analog turbidity module -> GPIO 35 (ADC1). 30-sample averaging.
 * Sends a signed HTTPS request to the project's Firebase Cloud Function.
 * The ADC-derived cloudiness index is NOT an NTU measurement.
 * Required Arduino library: ArduinoJson 7.x. ESP32 Arduino core 2.x/3.x.
 */
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <time.h>
#include <sys/time.h>
#include <math.h>
#include <string.h>
#include "mbedtls/md.h"
#if __has_include("config.local.h")
  #include "config.local.h"
#else
  #include "config.h"
#endif

static const char *READING_PATH = "/readings";
static const char *STATUS_PATH = "/status";
static const unsigned long MAX_WIFI_WAIT_MS = 20000UL;
static const unsigned long NTP_WAIT_MS = 15000UL;
unsigned long lastReading = 0;
unsigned long lastStatus = 0;
uint64_t lastSignedTimestamp = 0;
bool turbiditySensorOk = false;

float readTurbidityADC() {
  uint32_t total = 0;
  for (int i = 0; i < SAMPLE_COUNT; i++) {
    total += analogRead(PIN_TURB);
    delay(20);
  }
  return total / (float)SAMPLE_COUNT;
}

String getTurbidityCondition(float adc) {
  if (adc > TURBIDITY_NORMAL_ADC) return "NORMAL";
  if (adc >= TURBIDITY_SUSPICIOUS_ADC) return "SUSPICIOUS";
  return "HIGHLY CLOUDY";
}

// Linearly maps the two supplied ADC calibration points to the web app's
// warning=250 and critical=500 thresholds. This is an index, not NTU.
float getCloudinessIndex(float adc) {
  const float indexAtNormal = 250.0f;
  const float indexAtSuspicious = 500.0f;
  const float slope = (indexAtSuspicious - indexAtNormal) /
                      (TURBIDITY_NORMAL_ADC - TURBIDITY_SUSPICIOUS_ADC);
  const float value = indexAtNormal + (TURBIDITY_NORMAL_ADC - adc) * slope;
  return constrain(value, 0.0f, 4000.0f);
}

float getSensorVoltage(float adc) {
  const float adcVoltage = adc * ADC_REFERENCE_V / ADC_MAX_COUNT;
  return adcVoltage / TURBIDITY_DIVIDER_RATIO;
}

uint64_t getEpochMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000) return 0;
  uint64_t value = (uint64_t)tv.tv_sec * 1000ULL + (uint64_t)tv.tv_usec / 1000ULL;
  // The server rejects duplicate/out-of-order timestamps from the same device.
  if (value <= lastSignedTimestamp) value = lastSignedTimestamp + 1;
  lastSignedTimestamp = value;
  return value;
}

String hmacSha256Hex(const String &message) {
  uint8_t digest[32];
  mbedtls_md_context_t ctx;
  mbedtls_md_init(&ctx);
  const mbedtls_md_info_t *info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  if (!info || mbedtls_md_setup(&ctx, info, 1) != 0 ||
      mbedtls_md_hmac_starts(&ctx, (const uint8_t *)DEVICE_SECRET, strlen(DEVICE_SECRET)) != 0 ||
      mbedtls_md_hmac_update(&ctx, (const uint8_t *)message.c_str(), message.length()) != 0 ||
      mbedtls_md_hmac_finish(&ctx, digest) != 0) {
    mbedtls_md_free(&ctx);
    return "";
  }
  mbedtls_md_free(&ctx);
  String result;
  char hex[3];
  for (int i = 0; i < 32; i++) {
    snprintf(hex, sizeof(hex), "%02x", digest[i]);
    result += hex;
  }
  return result;
}

bool connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return true;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  const unsigned long started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < MAX_WIFI_WAIT_MS) {
    Serial.print('.');
    delay(500);
  }
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("\nWi-Fi connection failed");
    return false;
  }
  Serial.printf("\nWi-Fi connected. IP: %s, RSSI: %d dBm\n",
                WiFi.localIP().toString().c_str(), WiFi.RSSI());
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  return true;
}

bool waitForTime() {
  time_t now = 0;
  const unsigned long started = millis();
  while (now < 1700000000 && millis() - started < NTP_WAIT_MS) {
    time(&now);
    delay(250);
  }
  if (now < 1700000000) {
    Serial.println("NTP time not synchronized yet");
    return false;
  }
  Serial.println("NTP time synchronized");
  return true;
}

bool signedPost(const char *path, const String &body) {
  if (WiFi.status() != WL_CONNECTED) return false;
  const uint64_t timestamp = getEpochMs();
  if (!timestamp) {
    Serial.println("Upload skipped: waiting for NTP time");
    return false;
  }
  const String ts = String((unsigned long long)timestamp);
  // MUST match functions/src/device.ts exactly:
  // `${deviceId}.${timestamp}.${method}.${req.path}.${rawBody}`
  const String canonical = String(DEVICE_ID) + "." + ts + ".POST." + path + "." + body;
  const String signature = hmacSha256Hex(canonical);
  if (!signature.length()) {
    Serial.println("Could not calculate HMAC signature");
    return false;
  }

  WiFiClientSecure tls;
  // For first commissioning only. For production, replace setInsecure() with
  // tls.setCACert(<trusted CA certificate for your deployed Cloud Functions host>).
  tls.setInsecure();
  HTTPClient http;
  const String url = String(API_HOST) + path;
  if (!http.begin(tls, url)) {
    Serial.println("HTTPS begin failed");
    return false;
  }
  http.setTimeout(15000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-id", DEVICE_ID);
  http.addHeader("x-timestamp", ts);
  http.addHeader("x-signature", signature);
  const int code = http.POST((uint8_t *)body.c_str(), body.length());
  const String response = code > 0 ? http.getString() : http.errorToString(code);
  http.end();
  Serial.printf("POST %s -> HTTP %d\n", path, code);
  if (code < 200 || code >= 300) Serial.println(response);
  return code >= 200 && code < 300;
}

void sendDeviceStatus() {
  JsonDocument doc;
  doc["firmware"] = FIRMWARE_VERSION;
  doc["rssi"] = WiFi.RSSI();
  doc["uptimeS"] = millis() / 1000;
  doc["power"]["source"] = "mains";
  doc["power"]["ok"] = true;
  JsonArray sensors = doc["sensors"].to<JsonArray>();
  JsonObject turb = sensors.add<JsonObject>();
  turb["sensor"] = "turbidity";
  turb["ok"] = turbiditySensorOk;
  if (!turbiditySensorOk) turb["note"] = "Probe not yet verified or ADC at sensor fault limit";
  String body;
  serializeJson(doc, body);
  if (signedPost(STATUS_PATH, body)) Serial.println("Device status uploaded");
}

void sendTurbidityReading() {
  const float adc = readTurbidityADC();
  Serial.printf("\nADC average: %.1f | Condition: %s\n", adc, getTurbidityCondition(adc).c_str());
  if (adc < 20.0f || adc > 4080.0f) {
    turbiditySensorOk = false;
    Serial.println("SENSOR FAULT: ADC near rail; reading not uploaded");
    sendDeviceStatus();
    return;
  }
  turbiditySensorOk = true;

  const float index = getCloudinessIndex(adc);
  const float voltage = getSensorVoltage(adc);
  JsonDocument doc;
  doc["stationId"] = STATION_ID;
  doc["turbidity"] = roundf(index * 10.0f) / 10.0f;
  doc["turbidityUnit"] = "index";
  doc["turbidityADC"] = roundf(adc * 10.0f) / 10.0f;
  doc["turbidityVoltage"] = roundf(voltage * 1000.0f) / 1000.0f;
  doc["turbidityCondition"] = getTurbidityCondition(adc);
  String body;
  serializeJson(doc, body);

  if (signedPost(READING_PATH, body)) {
    Serial.println("FIREBASE CLOUD FUNCTION UPLOAD SUCCESS");
    Serial.printf("Station: %s | Cloudiness index: %.1f | Raw ADC: %.1f | Sensor voltage: %.3f V\n",
                  STATION_ID, index, adc, voltage);
  } else {
    Serial.println("Reading upload failed; retrying at next interval");
  }
}

void setup() {
  Serial.begin(115200);
  delay(600);
  Serial.println("\nSMART SEWER — TURBIDITY-ONLY ESP32 STATION");
  Serial.println("Station ST-01 / Device ESP32-01 / GPIO 35");
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_TURB, ADC_11db);
  pinMode(PIN_TURB, INPUT);
  if (connectWiFi()) waitForTime();
  if (WiFi.status() == WL_CONNECTED) sendDeviceStatus();
  lastReading = millis() - SEND_INTERVAL_MS;
  lastStatus = millis();
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi disconnected; reconnecting...");
    if (connectWiFi()) waitForTime();
    delay(500);
    return;
  }
  if (millis() - lastReading >= SEND_INTERVAL_MS) {
    lastReading = millis();
    sendTurbidityReading();
  }
  if (millis() - lastStatus >= STATUS_INTERVAL_MS) {
    lastStatus = millis();
    sendDeviceStatus();
  }
  delay(10);
}
