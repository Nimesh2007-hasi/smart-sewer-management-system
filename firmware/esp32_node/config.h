#pragma once
// Copy this file to config.local.h and enter your own Wi-Fi and provisioned device secret.
// Never commit config.local.h or share its contents.
#define WIFI_SSID        "YOUR_WIFI_NAME"
#define WIFI_PASSWORD    "YOUR_WIFI_PASSWORD"
#define DEVICE_ID        "ESP32-01"
#define STATION_ID       "ST-01"
#define DEVICE_SECRET    "PASTE_64_HEX_SECRET_PRINTED_BY_SEED_JS"
#define API_HOST         "https://us-central1-YOUR_FIREBASE_PROJECT.cloudfunctions.net/device"
#define FIRMWARE_VERSION "1.5.0-turbidity-only"

#define PIN_TURB         35
#define TURBIDITY_NORMAL_ADC       490.0f
#define TURBIDITY_SUSPICIOUS_ADC   460.0f
#define TURBIDITY_DIVIDER_RATIO    (15.0f / 25.0f)
#define ADC_REFERENCE_V            3.3f
#define ADC_MAX_COUNT              4095.0f
#define SAMPLE_COUNT               30
#define SEND_INTERVAL_MS           5000UL
#define STATUS_INTERVAL_MS         30000UL
