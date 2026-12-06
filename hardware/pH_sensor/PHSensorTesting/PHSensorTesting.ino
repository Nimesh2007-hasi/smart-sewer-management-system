#define PH_PIN 34

void setup() {
  Serial.begin(115200);
  analogReadResolution(12); // Set ADC resolution to 12 bits (0–4095)
  analogSetPinAttenuation(PH_PIN, ADC_11db); // Configure ADC input range
}

void loop() {
  int ADC = analogRead(PH_PIN);
  float voltage = (ADC / 4095.0) * 3.3;

  Serial.print("ADC: ");
  Serial.print(ADC);

  Serial.print(" | Voltage: ");
  Serial.print(voltage, 3);
  Serial.println(" V");

  delay(1000);
}