
#include <WiFi.h>
#include <Firebase_ESP_Client.h>
#include <time.h>
#include <math.h>

#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"


#define WIFI_SSID ""
#define WIFI_PASSWORD ""


#define API_KEY ""

#define DATABASE_URL "https://smart-sewer-management-default-rtdb.firebaseio.com"

#define USER_EMAIL ""
#define USER_PASSWORD ""


#define TDS_PIN 32

const char* STATION_ID = "ST-01";

const float VREF = 3.3;
const float ADC_MAX = 4095.0;

const float WATER_TEMP = 25.0;

const int TDS_SAMPLE_COUNT = 50;

const unsigned long SEND_INTERVAL = 5000;

unsigned long lastSend = 0;


FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

float readTDSADC() {

  long total = 0;

  int minimum = 4095;
  int maximum = 0;

  for (int i = 0; i < TDS_SAMPLE_COUNT; i++) {

    int raw = analogRead(TDS_PIN);

    total += raw;

    if (raw < minimum) {
      minimum = raw;
    }

    if (raw > maximum) {
      maximum = raw;
    }

    delay(10);
  }

  Serial.print("Minimum ADC: ");
  Serial.println(minimum);

  Serial.print("Maximum ADC: ");
  Serial.println(maximum);

  return total / (float)TDS_SAMPLE_COUNT;
}

float calculateTDS(float voltage) {

  float compensationCoefficient =
    1.0 + 0.02 * (WATER_TEMP - 25.0);

  float compensatedVoltage =
    voltage / compensationCoefficient;

  float ec =
    133.42 * pow(compensatedVoltage, 3)
    - 255.86 * pow(compensatedVoltage, 2)
    + 857.39 * compensatedVoltage;

  float tds = ec * 0.5;

  if (!isfinite(tds) || tds < 0) {
    return 0;
  }

  return tds;
}


unsigned long long getTimestamp() {

  time_t now;
  time(&now);

  if (now < 1700000000) {
    return 0;
  }

  return (unsigned long long)now * 1000ULL;
}


void connectWiFi() {

  if (WiFi.status() == WL_CONNECTED) {
    return;
  }

  Serial.println("\nConnecting to WiFi...");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long start = millis();

  while (
    WiFi.status() != WL_CONNECTED &&
    millis() - start < 20000
  ) {

    Serial.print(".");
    delay(500);
  }

  if (WiFi.status() == WL_CONNECTED) {

    Serial.println("\nWiFi Connected!");

    Serial.print("IP Address: ");
    Serial.println(WiFi.localIP());

    Serial.print("Signal Strength: ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");

  } else {

    Serial.println("\nWiFi Connection Failed!");
  }
}


void connectFirebase() {

  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;

  auth.user.email = USER_EMAIL;
  auth.user.password = USER_PASSWORD;

  config.token_status_callback = tokenStatusCallback;

  Firebase.reconnectWiFi(true);

  fbdo.setBSSLBufferSize(4096, 1024);

  Firebase.begin(&config, &auth);

  Serial.println("\nConnecting to Firebase...");

  unsigned long start = millis();

  while (
    !Firebase.ready() &&
    millis() - start < 30000
  ) {

    Serial.print(".");
    delay(500);
  }

  if (Firebase.ready()) {

    Serial.println("\nFirebase Connected!");

  } else {

    Serial.println("\nFirebase Connection Failed!");
    Serial.println(fbdo.errorReason());
  }
}


void displayReadings(
  float adc,
  float voltage,
  float tds
) {

  Serial.println("\n====================================");
  Serial.println("       TDS SENSOR TEST");
  Serial.println("====================================");

  Serial.print("Average ADC: ");
  Serial.println(adc, 2);

  Serial.print("Voltage: ");
  Serial.print(voltage, 3);
  Serial.println(" V");

  Serial.print("TDS Value: ");
  Serial.print(tds, 2);
  Serial.println(" ppm");

  Serial.print("EC Value: ");
  Serial.print(tds * 2.0, 2);
  Serial.println(" uS/cm");

  Serial.print("Sensor Status: ");

  Serial.println(adc < 5 ? "CHECK SENSOR" : "OUTPUT DETECTED");

  Serial.println("\n[ CONNECTION STATUS ]");

  Serial.println(
    WiFi.status() == WL_CONNECTED
      ? "WiFi CONNECTED"
      : "WiFi DISCONNECTED"
  );

  Serial.println(
    Firebase.ready()
      ? "Firebase READY"
      : "Firebase NOT READY"
  );

  Serial.println("====================================");
}

void sendToFirebase(
  float adc,
  float voltage,
  float tds,
  int minimum,
  int maximum
) {

  if (WiFi.status() != WL_CONNECTED ||
      !Firebase.ready()) {

    Serial.println("Firebase unavailable.");
    return;
  }

  unsigned long long timestamp = getTimestamp();

  if (timestamp == 0) {
    Serial.println("Waiting for NTP time...");
    return;
  }

  FirebaseJson json;

  json.set("stationId", STATION_ID);
  json.set("ts", (double)timestamp);

  json.set("averageADC", adc);
  json.set("minimumADC", minimum);
  json.set("maximumADC", maximum);

  json.set("voltage", voltage);

  json.set("tds", tds);
  json.set("tdsUnit", "ppm");

  json.set("ec", tds * 2.0);
  json.set("ecUnit", "uS/cm");

  json.set(
    "sensorStatus",
    adc < 5 ? "CHECK_SENSOR" : "CONNECTED"
  );

  json.set("dataSource", "live");

  String path =
    String("/tds_test/") + STATION_ID;

  Serial.println("\nUploading TDS data to Firebase...");

  if (Firebase.RTDB.setJSON(
    &fbdo,
    path.c_str(),
    &json
  )) {

    Serial.println("\n================================");
    Serial.println("FIREBASE UPLOAD SUCCESS!");
    Serial.println("================================");

    Serial.print("Station: ");
    Serial.println(STATION_ID);

    Serial.print("TDS: ");
    Serial.print(tds, 2);
    Serial.println(" ppm");

    Serial.print("Database Path: ");
    Serial.println(path);

  } else {

    Serial.println("\nFIREBASE UPLOAD FAILED!");

    Serial.print("Error: ");
    Serial.println(fbdo.errorReason());

    Serial.print("HTTP Code: ");
    Serial.println(fbdo.httpCode());
  }
}


void setup() {

  Serial.begin(115200);
  delay(1000);

  Serial.println("\nSMART SEWER MANAGEMENT SYSTEM");
  Serial.println("TDS SENSOR FIREBASE TEST");
  Serial.println("--------------------------------");

  analogReadResolution(12);
  analogSetPinAttenuation(TDS_PIN, ADC_11db);

  pinMode(TDS_PIN, INPUT);

  connectWiFi();

  if (WiFi.status() == WL_CONNECTED) {

    configTime(
      0,
      0,
      "pool.ntp.org",
      "time.google.com"
    );

    Serial.println("\nSynchronizing time...");

    time_t now = 0;
    unsigned long start = millis();

    while (
      now < 1700000000 &&
      millis() - start < 15000
    ) {

      time(&now);
      delay(500);
    }

    if (now >= 1700000000) {
      Serial.println("Time synchronized!");
    } else {
      Serial.println("Time synchronization failed!");
    }

    connectFirebase();
  }

  Serial.println("\nSystem initialization complete.");
}


void loop() {

  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
    delay(1000);
    return;
  }

  if (millis() - lastSend >= SEND_INTERVAL) {

    lastSend = millis();

    int minimum = 4095;
    int maximum = 0;

    long total = 0;

    for (int i = 0; i < TDS_SAMPLE_COUNT; i++) {

      int raw = analogRead(TDS_PIN);

      total += raw;

      if (raw < minimum) minimum = raw;
      if (raw > maximum) maximum = raw;

      delay(10);
    }

    float adc = total / (float)TDS_SAMPLE_COUNT;

    float voltage = adc * VREF / ADC_MAX;

    float tds = calculateTDS(voltage);

    displayReadings(adc, voltage, tds);

    sendToFirebase(
      adc,
      voltage,
      tds,
      minimum,
      maximum
    );
  }
}
