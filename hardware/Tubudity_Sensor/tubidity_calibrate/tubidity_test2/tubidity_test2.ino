
const int TURBIDITY_PIN = 35;


const float DIVIDER_RATIO = 15.0 / 25.0;

const int SAMPLE_COUNT = 30;

void setup() {
  Serial.begin(115200);

  analogReadResolution(12);
  analogSetPinAttenuation(
    TURBIDITY_PIN,
    ADC_11db
  );

  delay(1000);

  Serial.println("SMART SEWER - TURBIDITY MONITOR");
}

void loop() {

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

  Serial.print("Average ADC: ");
  Serial.println(averageADC);

  Serial.print("Water condition: ");
  Serial.println(condition);

  Serial.println("----------------------------");

  delay(2000);
}
