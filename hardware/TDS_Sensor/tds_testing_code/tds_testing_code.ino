#define TDS_PIN 32

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("=== TDS Sensor Test ===");
}

void loop() {
  long sum = 0;
  for (int i = 0; i < 10; i++) {
    sum += analogRead(TDS_PIN);
    delay(20);
  }
  int rawAvg = sum / 10;
  float voltage = rawAvg * (3.3 / 4095.0);
  
  float tdsValue = (133.42 * pow(voltage, 3) - 255.86 * pow(voltage, 2) + 857.39 * voltage) * 0.5;

  Serial.print("Raw: ");
  Serial.print(rawAvg);
  Serial.print(" | Voltage: ");
  Serial.print(voltage, 2);
  Serial.print(" V | TDS: ");
  Serial.print(tdsValue, 1);
  Serial.println(" ppm");

  delay(1000);
}
