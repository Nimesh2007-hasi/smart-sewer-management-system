
#define PH_PIN 34


const float ADC_PH4   = 2333.34;
const float ADC_PH686 = 1686.24;
const float ADC_PH9   = 1200.74;

float calculatePH(float adc) {


  if (ADC_PH4 == ADC_PH686 ||
      ADC_PH686 == ADC_PH9) {
    return NAN;
  }

  if (adc >= ADC_PH686) {

    return 4.01 +
      (adc - ADC_PH4) *
      (6.86 - 4.01) /
      (ADC_PH686 - ADC_PH4);
  }

  else {

    return 6.86 +
      (adc - ADC_PH686) *
      (9.18 - 6.86) /
      (ADC_PH9 - ADC_PH686);
  }
}

void setup() {
  Serial.begin(115200);

  analogReadResolution(12);
  analogSetPinAttenuation(PH_PIN, ADC_11db);
}

void loop() {

  long total = 0;

  for (int i = 0; i < 100; i++) {
    total += analogRead(PH_PIN);
    delay(10);
  }

  float averageADC = total / 100.0;

  float pH = calculatePH(averageADC);

  Serial.print("ADC: ");
  Serial.print(averageADC, 2);

  Serial.print(" | pH: ");

  if (isnan(pH)) {
    Serial.println("Calibration Error");
  } else {
    Serial.println(pH, 2);
  }

  delay(1000);
}
