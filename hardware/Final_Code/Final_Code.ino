#include <WiFi.h>
#include <Firebase_ESP_Client.h>
#include <ESP32Servo.h>
#include <time.h>
#include <math.h>

#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"


#define WIFI_SSID "HONOR X9d"
#define WIFI_PASSWORD "Nimesh2007"

#define API_KEY "AIzaSyAHjddwqU5DAyfO-xFYiijSUk900hMcueA"
#define DATABASE_URL "https://smart-sewer-management-default-rtdb.firebaseio.com"

#define USER_EMAIL "admin@gmail.com"
#define USER_PASSWORD "admin123"


const bool ENABLE_PH_TRIGGER        = false; // Paused while pH probe is being replaced
const bool ENABLE_TURBIDITY_TRIGGER = false; // Paused while turbidity probe is being replaced
const bool ENABLE_TDS_TRIGGER       = true;  


#define PH_PIN 34
#define TURBIDITY_PIN 35          
#define TDS_PIN 32

#define TRIG_PIN 26
#define ECHO_PIN 27

#define HOLDING_TANK_SERVO_PIN 25  
#define CANAL_SERVO_PIN 33        

// TIMING & FLOW-SPEED GATE DELAYS

const unsigned long CHECK_INTERVAL = 150;           
const unsigned long SEND_INTERVAL = 1000;              
const unsigned long OPEN_HOLDING_TANK_DELAY_MS = 1000; 

unsigned long lastCheck = 0;
unsigned long lastSend = 0;
bool firstUploadDone = false;
float lastUploadedLevelCm = -1.0;

// ULTRASONIC TANK CALIBRATION 

const float TANK_DEPTH_CM = 6.0;              
const float TANK_HEIGHT_CM = TANK_DEPTH_CM;   
const float SENSOR_GAP_ABOVE_TANK_CM = 0.0;  
const float SENSOR_HEIGHT_CM = TANK_DEPTH_CM + SENSOR_GAP_ABOVE_TANK_CM; 
const float SOUND_SPEED_CM_US = 0.0348;      
const int ULTRASONIC_SAMPLES = 7;             
const int MIN_VALID_PINGS = 2;               
const float LEVEL_CHANGE_TRIGGER_CM = 0.20;   

float lastValidDistCm = SENSOR_HEIGHT_CM;

// SENSOR SAMPLING 

const int PH_SAMPLE_COUNT = 100;        
const int TURBIDITY_SAMPLE_COUNT = 30;  
const int TDS_SAMPLE_COUNT = 21;      
const float WATER_TEMP = 25.0;

// PH CALIBRATION 
const float ADC_PH4   = 2333.34;
const float ADC_PH686 = 1686.24;
const float ADC_PH9   = 1200.74;

const float PH_MIN = 6.5;
const float PH_MAX = 8.5;


// TURBIDITY 
const float DIVIDER_RATIO = 10.0 / 20.0;   
const float NORMAL_THRESHOLD = 1800.0;     
const float SUSPICIOUS_THRESHOLD = 1400.0;
const float TDS_LIMIT = 500.0;            
const float TDS_CLEAN_MIN_PPM = 60.5;     


// DUAL SERVO CONFIGURATION

const int HOLDING_TANK_CLOSED_ANGLE = 0;
const int HOLDING_TANK_OPEN_ANGLE   = 60;

const int CANAL_CLOSED_ANGLE        = 180;
const int CANAL_OPEN_ANGLE          = 120;

Servo holdingTankServo;
Servo canalServo;
bool gateIsOpen = false; 

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

// MEDIAN FILTER HELPER
float getMedian(float values[], int count) {
  float temp[count];
  for (int i = 0; i < count; i++) {
    temp[i] = values[i];
  }
  for (int i = 0; i < count - 1; i++) {
    for (int j = 0; j < count - i - 1; j++) {
      if (temp[j] > temp[j + 1]) {
        float t = temp[j];
        temp[j] = temp[j + 1];
        temp[j + 1] = t;
      }
    }
  }
  return temp[count / 2];
}

// PH SENSOR 
float readPHADC() {
  long total = 0;
  analogRead(PH_PIN); // Discard first multiplexer sample
  for (int i = 0; i < PH_SAMPLE_COUNT; i++) {
    total += analogRead(PH_PIN);
    delay(2);
  }
  return total / (float)PH_SAMPLE_COUNT;
}

float calculatePH(float adc) {
  if (ADC_PH4 == ADC_PH686 || ADC_PH686 == ADC_PH9) {
    return NAN;
  }
  if (adc >= ADC_PH686) {
    return 4.01 + (adc - ADC_PH4) * (6.86 - 4.01) / (ADC_PH686 - ADC_PH4);
  } else {
    return 6.86 + (adc - ADC_PH686) * (9.18 - 6.86) / (ADC_PH9 - ADC_PH686);
  }
}

// TURBIDITY SENSOR 
float readTurbidityADC() {
  long total = 0;
  analogRead(TURBIDITY_PIN);
  for (int i = 0; i < TURBIDITY_SAMPLE_COUNT; i++) {
    total += analogRead(TURBIDITY_PIN);
    delay(2);
  }
  return total / (float)TURBIDITY_SAMPLE_COUNT;
}

float readTurbidityProbeVoltage() {
  long totalMv = 0;
  analogReadMilliVolts(TURBIDITY_PIN);
  for (int i = 0; i < TURBIDITY_SAMPLE_COUNT; i++) {
    totalMv += analogReadMilliVolts(TURBIDITY_PIN);
    delay(2);
  }
  float pinVoltage = (totalMv / (float)TURBIDITY_SAMPLE_COUNT) / 1000.0;
  return pinVoltage / DIVIDER_RATIO;
}

String getTurbidityCondition(float adc) {
  if (adc > NORMAL_THRESHOLD) return "NORMAL";
  if (adc >= SUSPICIOUS_THRESHOLD) return "SUSPICIOUS";
  return "HIGHLY CLOUDY";
}

// TDS SENSOR 
float readTDSVoltage() {
  float samples[TDS_SAMPLE_COUNT];
  analogRead(TDS_PIN);
  for (int i = 0; i < TDS_SAMPLE_COUNT; i++) {
    samples[i] = analogReadMilliVolts(TDS_PIN) / 1000.0;
    delay(3);
  }
  return getMedian(samples, TDS_SAMPLE_COUNT);
}

float calculateTDS(float voltage) {
  float compensationCoefficient = 1.0 + 0.02 * (WATER_TEMP - 25.0);
  float compensatedVoltage = voltage / compensationCoefficient;
  float ec = 133.42 * pow(compensatedVoltage, 3)
           - 255.86 * pow(compensatedVoltage, 2)
           + 857.39 * compensatedVoltage;
  float tds = ec * 0.5;
  if (!isfinite(tds) || tds < 0) return 0;
  return tds;
}

// REAL-TIME ULTRASONIC SENSOR 
float readDistanceCM() {
  float validDistances[ULTRASONIC_SAMPLES];
  int validCount = 0;

  for (int i = 0; i < ULTRASONIC_SAMPLES; i++) {
    digitalWrite(TRIG_PIN, LOW);
    delayMicroseconds(4);
    digitalWrite(TRIG_PIN, HIGH);
    delayMicroseconds(10);
    digitalWrite(TRIG_PIN, LOW);

    unsigned long duration = pulseIn(ECHO_PIN, HIGH, 15000);
    if (duration > 0) {
      float distCm = (duration * SOUND_SPEED_CM_US) / 2.0;
      if (distCm >= 1.5 && distCm <= 100.0) {
        validDistances[validCount++] = distCm;
      }
    }
    delay(12); 
  if (validCount < MIN_VALID_PINGS) {
    if (lastValidDistCm <= (SENSOR_GAP_ABOVE_TANK_CM + 2.5)) {
      return SENSOR_GAP_ABOVE_TANK_CM;
    }
    return -1.0;
  }

  float medianDist = getMedian(validDistances, validCount);
  lastValidDistCm = medianDist;
  return medianDist;
}

float calculateWaterLevel(float distance) {
  if (distance < 0) return -1.0;
  float levelCm = SENSOR_HEIGHT_CM - distance;
  if (levelCm < 0.20) levelCm = 0.0;
  return constrain(levelCm, 0.0f, TANK_DEPTH_CM);
}

float calculateWaterPercent(float waterLevelCm) {
  if (waterLevelCm < 0) return -1.0;
  return constrain((waterLevelCm / TANK_DEPTH_CM) * 100.0f, 0.0f, 100.0f);
}

// DUAL SERVO GATE CONTROL
void setGatePositions(bool divertToTank) {
  gateIsOpen = divertToTank;
  if (divertToTank) {
    holdingTankServo.write(HOLDING_TANK_OPEN_ANGLE);
    canalServo.write(CANAL_CLOSED_ANGLE);
  } else {
    holdingTankServo.write(HOLDING_TANK_CLOSED_ANGLE);
    canalServo.write(CANAL_OPEN_ANGLE);
  }
}

bool detectUnsafeWater(float ph, float tds, float turbidityADC, bool printDetails) {
  bool badPH =
    ENABLE_PH_TRIGGER && (!isfinite(ph) || ph < PH_MIN || ph > PH_MAX);
  bool badTDS =
    ENABLE_TDS_TRIGGER && (!isfinite(tds) || tds > TDS_LIMIT);
  bool badTurbidity =
    ENABLE_TURBIDITY_TRIGGER && (!isfinite(turbidityADC) || turbidityADC <= NORMAL_THRESHOLD);

  if (printDetails) {
    Serial.println("\n--- WATER QUALITY CHECK ---");
    Serial.print("pH unsafe        : ");
    Serial.println(ENABLE_PH_TRIGGER ? (badPH ? "YES" : "NO") : "BYPASSED (trigger disabled)");
    Serial.print("TDS unsafe       : ");
    Serial.println(ENABLE_TDS_TRIGGER ? (badTDS ? "YES" : "NO") : "BYPASSED (trigger disabled)");
    Serial.print("Turbidity unsafe : ");
    Serial.println(ENABLE_TURBIDITY_TRIGGER ? (badTurbidity ? "YES" : "NO") : "BYPASSED (trigger disabled)");
  }

  return badPH || badTDS || badTurbidity;
}

bool detectCleanWater(float tds, bool unsafeWater) {
  if (unsafeWater || !isfinite(tds)) return false;
  return (tds > TDS_CLEAN_MIN_PPM && tds <= TDS_LIMIT);
}

String getWaterFlowState(float tds, bool unsafeWater) {
  if (unsafeWater) return "SEWER_WATER";
  if (detectCleanWater(tds, unsafeWater)) return "CLEAN_WATER";
  return "DRY_OR_RESIDUAL";
}

bool controlGate(bool unsafeWater, bool cleanWaterDetected) {
  if (unsafeWater) {
    if (!gateIsOpen) {
      Serial.println("\n[TRIAGE] SEWER WATER DETECTED! Waiting 1 second for water flow before opening Holding Tank...");
      delay(OPEN_HOLDING_TANK_DELAY_MS);

      Serial.println("[GATE] Opening Holding Tank (60 deg) & Closing Canal (180 deg)...");
      setGatePositions(true);
      return true;
    }
  } else if (cleanWaterDetected) {
    if (gateIsOpen) {
      Serial.println("\n[TRIAGE] GOOD CLEAN WATER DETECTED! Closing Holding Tank (0 deg) & Opening Canal (120 deg) immediately...");
      setGatePositions(false);
      return true;
    }
  }

  return false;
}

// TIME, WIFI & FIREBASE
unsigned long long getTimestamp() {
  time_t now;
  time(&now);
  if (now < 1700000000) return 0;
  return (unsigned long long)now * 1000ULL;
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  Serial.println("\nConnecting to WiFi...");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
    Serial.print(".");
    delay(500);
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\nWiFi connected! IP: " + WiFi.localIP().toString());
  } else {
    Serial.println("\nWiFi connection failed!");
  }
}

void connectFirebase() {
  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  auth.user.email = USER_EMAIL;
  auth.user.password = USER_PASSWORD;
  config.token_status_callback = tokenStatusCallback;

  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);

  Serial.println("\nConnecting to Firebase...");
  unsigned long start = millis();
  while (!Firebase.ready() && millis() - start < 30000) {
    Serial.print(".");
    delay(500);
  }

  if (Firebase.ready()) {
    Serial.println("\nFirebase connected!");
  } else {
    Serial.println("\nFirebase connection failed!");
    Serial.println(fbdo.errorReason());
  }
}

// DISPLAY READINGS
void displayReadings(
  float phADC, float ph,
  float turbidityADC, float turbidityVoltage, String condition,
  float tdsVoltage, float tds,
  float distance, float waterLevel, float waterPercent,
  String flowState
) {
  int tankAngle = gateIsOpen ? HOLDING_TANK_OPEN_ANGLE : HOLDING_TANK_CLOSED_ANGLE;
  int canalAngle = gateIsOpen ? CANAL_CLOSED_ANGLE : CANAL_OPEN_ANGLE;

  Serial.println("\n====================================");
  Serial.println(" SMART SEWER MONITORING SYSTEM");
  Serial.println("====================================");

  if (isnan(ph)) {
    Serial.printf("[PH] ADC: %.2f | pH: Calibration Error%s\n", phADC, ENABLE_PH_TRIGGER ? "" : " [BYPASSED]");
  } else {
    Serial.printf("[PH] ADC: %.2f | pH: %.2f%s\n", phADC, ph, ENABLE_PH_TRIGGER ? "" : " [BYPASSED]");
  }

  Serial.printf(
    "[TURBIDITY] ADC: %.2f | Probe: %.2f V | Condition: %s%s\n",
    turbidityADC,
    turbidityVoltage,
    condition.c_str(),
    ENABLE_TURBIDITY_TRIGGER ? "" : " [BYPASSED]"
  );

  Serial.printf(
    "[TDS] Voltage: %.3f V | TDS: %.2f ppm | EC: %.2f uS/cm%s\n",
    tdsVoltage,
    tds,
    tds * 2.0,
    ENABLE_TDS_TRIGGER ? " [ACTIVE]" : " [BYPASSED]"
  );

  Serial.printf("[FLOW STATE] %s\n", flowState.c_str());

  if (distance < 0) {
    Serial.println("[ULTRASONIC] NO ECHO / SENSOR ERROR");
  } else {
    Serial.printf("[ULTRASONIC] Distance: %.2f cm | Level: %.2f cm (%.1f%%)\n", distance, waterLevel, waterPercent);
  }

  Serial.printf(
    "[GATE] %s | Holding Tank Motor: %d deg (%s) | Canal Motor: %d deg (%s)\n",
    gateIsOpen ? "DIVERSION" : "NORMAL",
    tankAngle, gateIsOpen ? "OPEN" : "CLOSED",
    canalAngle, gateIsOpen ? "CLOSED" : "OPEN"
  );
  Serial.println("====================================");
}


// FIREBASE UPLOAD
void sendToFirebase(
  float phADC, float ph,
  float turbidityADC, float turbidityVoltage, String condition,
  float tdsVoltage, float tds,
  float distance, float waterLevel, float waterPercent,
  bool unsafeWater,
  String flowState
) {
  if (WiFi.status() != WL_CONNECTED || !Firebase.ready()) {
    Serial.println("Firebase unavailable.");
    return;
  }

  unsigned long long timestamp = getTimestamp();
  if (timestamp == 0) {
    Serial.println("NTP time not ready.");
    return;
  }

  float safePh = isfinite(ph) ? ph : 0.0;
  int tankAngle = gateIsOpen ? HOLDING_TANK_OPEN_ANGLE : HOLDING_TANK_CLOSED_ANGLE;
  int canalAngle = gateIsOpen ? CANAL_CLOSED_ANGLE : CANAL_OPEN_ANGLE;

  FirebaseJson readingJson;
  readingJson.set("ts", (double)timestamp);
  readingJson.set("dataSource", "live");

  readingJson.set("phTriggerEnabled", ENABLE_PH_TRIGGER);
  readingJson.set("turbidityTriggerEnabled", ENABLE_TURBIDITY_TRIGGER);
  readingJson.set("tdsTriggerEnabled", ENABLE_TDS_TRIGGER);

  // pH
  readingJson.set("ph", safePh);
  readingJson.set("phADC", phADC);

  // Turbidity
  readingJson.set("turbidity", turbidityADC);
  readingJson.set("turbidityADC", turbidityADC);
  readingJson.set("turbidityVoltage", turbidityVoltage);
  readingJson.set("turbidityCondition", ENABLE_TURBIDITY_TRIGGER ? condition : "BYPASSED");
  readingJson.set("turbidityUnit", "index");

  // TDS & EC
  readingJson.set("tds", tds);
  readingJson.set("tds_ppm", tds);
  readingJson.set("tdsVoltage", tdsVoltage);
  readingJson.set("tdsUnit", "ppm");
  readingJson.set("tdsCondition", tds > TDS_LIMIT ? "HIGH" : "NORMAL");
  readingJson.set("ec", tds * 2.0);
  readingJson.set("ec_uScm", tds * 2.0);

  // Ultrasonic Level
  readingJson.set("distanceCm", distance);
  if (distance >= 0) {
    readingJson.set("levelCm", waterLevel);
    readingJson.set("levelPct", waterPercent);
  }
  readingJson.set("ultrasonicOk", distance >= 0);
  readingJson.set("tankHeightCm", TANK_HEIGHT_CM);

  // Dual Servo Gate State
  readingJson.set("gateOpen", gateIsOpen);
  readingJson.set("gatePosition", gateIsOpen ? "tank" : "normal");
  readingJson.set("gateStatus", gateIsOpen ? "DIVERSION OPEN" : "NORMAL CLOSED");
  readingJson.set("holdingTankServoAngle", tankAngle);
  readingJson.set("sewerServoAngle", tankAngle);
  readingJson.set("canalServoAngle", canalAngle);
  readingJson.set("unsafeWater", unsafeWater);
  readingJson.set("waterFlowState", flowState);

  // Valve Node
  FirebaseJson valveJson;
  valveJson.set("commanded", gateIsOpen ? "tank" : "normal");
  valveJson.set("feedback", gateIsOpen ? "tank" : "normal");
  valveJson.set("holdingTankServoAngle", tankAngle);
  valveJson.set("sewerServoAngle", tankAngle);
  valveJson.set("canalServoAngle", canalAngle);
  valveJson.set("limitSwitches/normal", !gateIsOpen);
  valveJson.set("limitSwitches/tank", gateIsOpen);
  valveJson.set("ts", (double)timestamp);

  // Bundle reading, tank, and valve into a single /live update
  FirebaseJson rootJson;
  rootJson.set("reading", readingJson);
  rootJson.set("valve", valveJson);

  if (distance >= 0) {
    FirebaseJson tankJson;
    tankJson.set("heightCm", TANK_HEIGHT_CM);
    tankJson.set("levelCm", waterLevel);
    tankJson.set("levelPct", waterPercent);
    tankJson.set("sensorOk", true);
    tankJson.set("floatSwitchFull", waterPercent >= 95.0);
    tankJson.set("status", waterPercent >= 95.0 ? "full" : "normal");
    tankJson.set("ts", (double)timestamp);
    rootJson.set("tank", tankJson);
  }

  Serial.println("\nUploading combined telemetry to /live...");
  if (Firebase.RTDB.updateNode(&fbdo, "/live", &rootJson)) {
    Serial.println("Firebase /live upload SUCCESS!");
  } else {
    Serial.println("Firebase /live upload FAILED!");
    Serial.println(fbdo.errorReason());
  }
}


void setup() {
  Serial.begin(115200);
  delay(1000);

  analogReadResolution(12);
  analogSetPinAttenuation(PH_PIN, ADC_11db);
  analogSetPinAttenuation(TURBIDITY_PIN, ADC_11db);
  analogSetPinAttenuation(TDS_PIN, ADC_11db);

  pinMode(PH_PIN, INPUT);
  pinMode(TURBIDITY_PIN, INPUT);
  pinMode(TDS_PIN, INPUT);

  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  digitalWrite(TRIG_PIN, LOW);

  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);

  holdingTankServo.setPeriodHertz(50);
  holdingTankServo.attach(HOLDING_TANK_SERVO_PIN, 500, 2400);

  canalServo.setPeriodHertz(50);
  canalServo.attach(CANAL_SERVO_PIN, 500, 2400);

  setGatePositions(false);

  connectWiFi();

  if (WiFi.status() == WL_CONNECTED) {
    configTime(0, 0, "pool.ntp.org", "time.google.com");

    time_t now = 0;
    unsigned long start = millis();
    while (now < 1700000000 && millis() - start < 15000) {
      time(&now);
      delay(500);
    }

    connectFirebase();
  }

  Serial.println("\nSystem initialization complete.");
  Serial.printf(
    "Active Triggers -> pH: %s | Turbidity: %s | TDS: %s\n",
    ENABLE_PH_TRIGGER ? "ON" : "BYPASSED",
    ENABLE_TURBIDITY_TRIGGER ? "ON" : "BYPASSED",
    ENABLE_TDS_TRIGGER ? "ON" : "BYPASSED"
  );
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
  }

  if (millis() - lastCheck >= CHECK_INTERVAL) {
    lastCheck = millis();

    float distance = readDistanceCM();
    float waterLevel = calculateWaterLevel(distance);
    float waterPercent = calculateWaterPercent(waterLevel);

    float phADC = readPHADC();
    float ph = calculatePH(phADC);

    float turbidityADC = readTurbidityADC();
    float turbidityVoltage = readTurbidityProbeVoltage();
    String condition = getTurbidityCondition(turbidityADC);

    float tdsVoltage = readTDSVoltage();
    float tds = calculateTDS(tdsVoltage);

    bool levelChanged =
      (waterLevel >= 0) &&
      (lastUploadedLevelCm < 0 || fabs(waterLevel - lastUploadedLevelCm) >= LEVEL_CHANGE_TRIGGER_CM);

    bool timeToReport = !firstUploadDone || (millis() - lastSend >= SEND_INTERVAL);
    bool unsafeWater = detectUnsafeWater(ph, tds, turbidityADC, timeToReport || levelChanged);
    bool cleanWaterDetected = detectCleanWater(tds, unsafeWater);
    String flowState = getWaterFlowState(tds, unsafeWater);

    bool gateChanged = controlGate(unsafeWater, cleanWaterDetected);

    if (gateChanged || levelChanged || timeToReport) {
      firstUploadDone = true;
      lastSend = millis();
      if (waterLevel >= 0) {
        lastUploadedLevelCm = waterLevel;
      }

      displayReadings(
        phADC, ph,
        turbidityADC, turbidityVoltage, condition,
        tdsVoltage, tds,
        distance, waterLevel, waterPercent,
        flowState
      );

      if (WiFi.status() == WL_CONNECTED && Firebase.ready()) {
        sendToFirebase(
          phADC, ph,
          turbidityADC, turbidityVoltage, condition,
          tdsVoltage, tds,
          distance, waterLevel, waterPercent,
          unsafeWater,
          flowState
        );
      }
    }
  }
}