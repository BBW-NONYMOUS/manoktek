// Copy to secrets.h (same folder) and fill in. secrets.h is git-ignored: never commit real values.
#pragma once

#define BLYNK_TEMPLATE_ID "YOUR_TEMPLATE_ID"
#define BLYNK_TEMPLATE_NAME "MANOKTEK"
#define BLYNK_AUTH_TOKEN "YOUR_BLYNK_AUTH_TOKEN"

#define WIFI_SSID "YOUR_WIFI_NAME"
#define WIFI_PASS "YOUR_WIFI_PASSWORD"

// Required for ppm: measured MQ-137 reference resistance for this conditioned
// sensor/circuit, plus a curve verified against known NH3 concentrations.
// Zero/unconfirmed => LCD raw ADC + UNCAL, nh3:null. No fabricated ppm.
// Alternatively use live Serial commands (115200 baud): MQ HELP.
// Reference-based POINT/FIT/CHECK/SAVE stores a profile in NVS across restarts.
#define MQ_R0_KOHM 0.0
#define MQ_CURVE_A 0.0
#define MQ_CURVE_B 0.0
#define MQ_CALIBRATION_CONFIRMED false

// Override only after checking the actual circuit. The firmware honors these
// values from secrets.h; MQ_R0_KOHM must be measured with the same settings.
// #define MQ_VCC 5.0
// #define MQ_AO_DIVIDER 2.0
// #define MQ_RL_KOHM 10.0 // EFFECTIVE load; account for an unbuffered divider.
// Curve: ppm = A * (Rs/R0)^B. A > 0, B < 0, and R0 > 0 must be configured
// using the same reference definition. Defaults deliberately produce no ppm.
// Set MQ_CALIBRATION_CONFIRMED true only after conditioning, checking circuit
// values and validating this fitted curve against a known reference.

// LDR divider orientation and relay stability (raw 12-bit ADC units).
// Default: dark above 1500; once dark, turn off at/below 1400.
// Set false if your divider gives LOWER readings in darkness.
// #define LDR_DARK_WHEN_HIGH true
// #define LDR_DARK_THRESHOLD 1500
// #define LDR_HYSTERESIS 100

// Optional: upload 5-minute records over WiFi to Supabase (the app's Analytics).
// SUPABASE_URL = EXPO_PUBLIC_SUPABASE_URL from the app's .env, no trailing slash.
// DEVICE_ID / DEVICE_KEY = admin app > device > "Create key" (the key is shown once).
// Leave these out to keep WiFi uploads off.
// #define SUPABASE_URL "https://YOUR_PROJECT.supabase.co"
// #define DEVICE_ID "00000000-0000-0000-0000-000000000000"
// #define DEVICE_KEY "YOUR_DEVICE_KEY"

// Optional: PEM root certificate for SUPABASE_URL so the ESP32 verifies the server.
// Without it the connection is still encrypted, but not verified.
// #define SUPABASE_ROOT_CA "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n"
