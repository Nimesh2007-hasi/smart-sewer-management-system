#define PH_PIN 34

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  analogSetPinAttenuation(PH_PIN, ADC_11db);
}
void loop() {
  long total = 0;

//avarageADC=avarage of 100 ADC readings
  for (int i = 0; i < 100; i++) {
    total += analogRead(PH_PIN);
    delay(10);
  }
  float averageADC = total / 100.0;

  // Approximate voltage conversion
  float voltage = (averageADC / 4095.0) * 3.3;

  Serial.print("ADC: ");
  Serial.print(averageADC, 2);

  Serial.print(" | Voltage: ");
  Serial.print(voltage, 3);
  Serial.println(" V");

  delay(1000);
}

