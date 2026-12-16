#include <WiFi.h>
#include <Firebase_ESP_Client.h>

#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"

#define WIFI_SSID "HONOR X9d"
#define WIFI_PASSWORD "Nimesh2007"


#define API_KEY "AIzaSyAHjddwqU5DAyfO-xFYiijSUk900hMcueA"

#define DATABASE_URL "https://smart-sewer-management-default-rtdb.firebaseio.com"

#define USER_EMAIL "admin@gmail.com"
#define USER_PASSWORD "admin123"

 
const int TURBIDITY_PIN = 35;
const float DIVIDER_RATIO = 15.0 / 25.0;
const int SAMPLE_COUNT = 30;

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

unsigned long lastSend = 0;

void setup() {
  Serial.begin(115200);

  analogReadResolution(12);
  analogSetPinAttenuation(TURBIDITY_PIN, ADC_11db);

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  Serial.print("Connecting to WiFi");

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("\nWiFi connected!");
  Serial.println(WiFi.localIP());

  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;

  if (!Firebase.signUp(&config, &auth, "", "")) {
    Serial.printf("Firebase signup failed: %s\n",
                  config.signer.signupError.message.c_str());
  } else {
    Serial.println("Firebase authentication successful");
  }

  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);
}

void loop() {

  if (WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    delay(1000);
    return;
  }

  if (!Firebase.ready()) {
    delay(500);
    return;
  }

  if (millis() - lastSend >= 3000) {
    lastSend = millis();

    long total = 0;

    for (int i = 0; i < SAMPLE_COUNT; i++) {
      total += analogRead(TURBIDITY_PIN);
      delay(20);
    }

    float averageADC = total / (float)SAMPLE_COUNT;

    String condition;

    if (averageADC > 490) {
      condition = "NORMAL";
    }
    else if (averageADC >= 460) {
      condition = "SUSPICIOUS";
    }
    else {
      condition = "HIGHLY CLOUDY";
    }

    Serial.println("----------------------------");
    Serial.printf("Average ADC: %.2f\n", averageADC);
    Serial.println("Condition: " + condition);

    FirebaseJson json;

    json.set("stationId", "ST-01");
    json.set("ts", (double)millis());
    json.set("turbidityADC", averageADC);
    json.set("turbidityCondition", condition);

    String path = "/live/stations/ST-01/reading";

    if (Firebase.RTDB.updateNode(&fbdo, path, &json)) {
      Serial.println("Firebase upload SUCCESS!");
      Serial.println(fbdo.dataPath());
    }
    else {
      Serial.println("Firebase upload FAILED!");
      Serial.println(fbdo.errorReason());
    }

    Serial.println("----------------------------");
  }
}
