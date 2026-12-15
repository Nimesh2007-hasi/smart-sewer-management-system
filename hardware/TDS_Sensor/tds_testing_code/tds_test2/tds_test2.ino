
#define TDS_PIN 34

#define VREF 3.3
#define ADC_RESOLUTION 4095.0

const int SAMPLES = 50;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  analogSetPinAttenuation(TDS_PIN, ADC_11db);

  delay(1000);
  Serial.println("=== TDS STABILITY TEST ===");
}

void loop() {
  long total = 0;
  int minimum = 4095;
  int maximum = 0;

  for (int i = 0; i < SAMPLES; i++) {
    int raw = analogRead(TDS_PIN);

    total += raw;

    if (raw < minimum) minimum = raw;
    if (raw > maximum) maximum = raw;

    delay(10);
  }

  float average = (float)total / SAMPLES;
  float voltage = average * VREF / ADC_RESOLUTION;

  Serial.println("------------------------");
  Serial.print("Average ADC: ");
  Serial.println(average, 2);

  Serial.print("Minimum ADC: ");
  Serial.println(minimum);

  Serial.print("Maximum ADC: ");
  Serial.println(maximum);

  Serial.print("Voltage: ");
  Serial.print(voltage, 3);
  Serial.println(" V");

  if (average < 5) {
    Serial.println("WARNING: Check sensor output and wiring!");
  } else {
    Serial.println("Sensor output detected.");
  }

  delay(1000);
}
