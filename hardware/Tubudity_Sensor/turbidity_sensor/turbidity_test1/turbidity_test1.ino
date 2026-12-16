
#define TURBIDITY_PIN 35

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);

  Serial.println("TURBIDITY SENSOR TEST");
}

void loop() {
  long total = 0;

  for (int i = 0; i < 20; i++) {
    total += analogRead(TURBIDITY_PIN);
    delay(50);
  }

  int raw = total / 20;

  float voltage = raw * 3.3 / 4095.0;

  Serial.print("Raw ADC: ");
  Serial.println(raw);

  Serial.print("Voltage: ");
  Serial.print(voltage, 3);
  Serial.println(" V");

  Serial.println("------------------");

  delay(1000);
}
