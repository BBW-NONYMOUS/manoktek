/*
 * ManokTek ESP32 node — sensors, relays, LCD, Blynk (WiFi) and Bluetooth (BLE)
 * for the ManokTek app.
 *
 * Bluetooth contract with the app (src/features/ble/constants.ts, payload.ts):
 *   name     MANOKTEK_ESP32
 *   service  7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001
 *   notify   7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001
 *   message  {"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}   every 10 s
 *            t = °C, h = %RH, nh3 = ammonia ppm; null = read failure / not calibrated
 *
 * The app builds 5-minute records (30 samples, ≥ 24 valid) and uploads them to
 * the ManokTek database; WiFi is NOT needed for that. WiFi is only used for Blynk.
 *
 * Board: ESP32 Dev Module. Tools > Partition Scheme: "Huge APP (3MB No OTA/1MB SPIFFS)"
 * (WiFi + Blynk + BLE do not fit the default partition).
 * Libraries: Blynk, DHT sensor library (+ Adafruit Unified Sensor), LiquidCrystal I2C.
 *
 * Put your WiFi and Blynk values in secrets.h (copy secrets.example.h). Never commit it.
 */
#include "secrets.h"  // must come before BlynkSimpleEsp32.h (BLYNK_TEMPLATE_ID …)

#include <WiFi.h>
#include <BlynkSimpleEsp32.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>

#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// ---------------------------------------------------------------------------
// Pins and local relay rules (unchanged from the original sketch)
// ---------------------------------------------------------------------------
#define LDR_PIN 34
#define DHT_PIN 23
#define DHT_TYPE DHT22

#define RELAY_BULB 18
#define RELAY_FAN 19
#define MQ137_PIN 35

#define TEMP_LIMIT 37.5
#define AMMONIA_LIMIT 2000  // raw ADC value that switches the fan on (as before)

// ---------------------------------------------------------------------------
// Bluetooth identity — must match the app and the node's "Serial key id" (Admin)
// ---------------------------------------------------------------------------
#define DEVICE_NAME "MANOKTEK_ESP32"
#define SERIAL_KEY_ID "MANOKTEK-ESP32-001"
#define SERVICE_UUID "7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001"
#define CHARACTERISTIC_UUID "7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001"

// ---------------------------------------------------------------------------
// MQ-137 → ammonia ppm.  CHECK THESE FOR YOUR MODULE.
//   Rs  = RL * (VCC - Vout) / Vout
//   ppm = A * (Rs / R0) ^ B          (A, B: same defaults as the app's Calibration screen)
// Calibrate R0: after 24–48 h of pre-heating, in clean outdoor air, read
// "MQ-137 Rs" on the Serial Monitor and set MQ_R0_KOHM = Rs / MQ_CLEAN_AIR_RATIO.
// Until then ammonia is sent as null (the app records it as invalid, never a fake value).
// ---------------------------------------------------------------------------
#define MQ_RL_KOHM 10.0          // load resistor on the module (10 kΩ on most boards; measure it)
#define MQ_VCC 5.0               // sensor supply voltage
#define MQ_AO_DIVIDER 1.0        // AO through a divider to the ESP32? set (R1+R2)/R2, e.g. 1.5
#define MQ_CURVE_A 102.2
#define MQ_CURVE_B -2.473
#define MQ_CLEAN_AIR_RATIO 3.6   // Rs/R0 in clean air (MQ-137 datasheet)
#define MQ_R0_KOHM 0.0           // <-- set after calibration; 0 = not calibrated

// ---------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------
#define READ_EVERY_MS 2000        // DHT22 needs ≥ 2 s between reads
#define BLYNK_EVERY_MS 5000
#define BLE_EVERY_MS 10000        // the app expects 30 samples per 5 minutes
#define BLYNK_RETRY_MS 30000

DHT dht(DHT_PIN, DHT_TYPE);
LiquidCrystal_I2C lcd(0x27, 16, 2);
BlynkTimer timer;

BLEServer* bleServer = nullptr;
BLECharacteristic* bleCharacteristic = nullptr;

volatile bool deviceConnected = false;
bool oldDeviceConnected = false;
unsigned long lastBlynkTry = 0;

float temperature = NAN;
float humidity = NAN;
float ammoniaPpm = NAN;
float mqRsKohm = NAN;

int ldrValue = 0;
int ammoniaValue = 0;

bool dark = false;
bool highTemp = false;
bool ammoniaDetected = false;
bool dhtValid = false;

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    deviceConnected = true;
    Serial.println("BLE APP CONNECTED");
  }

  void onDisconnect(BLEServer* server) override {
    deviceConnected = false;
    Serial.println("BLE APP DISCONNECTED");
  }
};

void startBluetooth() {
  BLEDevice::init(DEVICE_NAME);
  BLEDevice::setMTU(185);  // one JSON message per notification

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new ServerCallbacks());

  BLEService* service = bleServer->createService(SERVICE_UUID);

  bleCharacteristic = service->createCharacteristic(
    CHARACTERISTIC_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  bleCharacteristic->addDescriptor(new BLE2902());
  bleCharacteristic->setValue("{}");

  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  BLEDevice::startAdvertising();

  Serial.println("Bluetooth: " DEVICE_NAME);
  Serial.println("Serial Key ID: " SERIAL_KEY_ID);
  Serial.println("Waiting for the ManokTek app...");
}

/** MQ-137 resistance (kΩ) from the analog pin, or NAN if the reading is unusable. */
float readMqRs() {
  float vOut = analogReadMilliVolts(MQ137_PIN) / 1000.0 * MQ_AO_DIVIDER;
  if (vOut < 0.05 || vOut >= MQ_VCC) return NAN;
  return MQ_RL_KOHM * (MQ_VCC - vOut) / vOut;
}

float rsToPpm(float rs) {
  if (isnan(rs) || MQ_R0_KOHM <= 0) return NAN;
  return MQ_CURVE_A * pow(rs / MQ_R0_KOHM, MQ_CURVE_B);
}

void readSensors() {
  float newTemperature = dht.readTemperature();
  float newHumidity = dht.readHumidity();
  dhtValid = !isnan(newTemperature) && !isnan(newHumidity);
  if (dhtValid) {
    temperature = newTemperature;
    humidity = newHumidity;
  }

  ldrValue = analogRead(LDR_PIN);
  ammoniaValue = analogRead(MQ137_PIN);
  mqRsKohm = readMqRs();
  ammoniaPpm = rsToPpm(mqRsKohm);

  dark = ldrValue > 1500;
  highTemp = dhtValid && temperature >= TEMP_LIMIT;
  ammoniaDetected = ammoniaValue >= AMMONIA_LIMIT;

  digitalWrite(RELAY_BULB, dark ? LOW : HIGH);
  digitalWrite(RELAY_FAN, (highTemp || ammoniaDetected) ? LOW : HIGH);

  Serial.println("--------------------");
  if (dhtValid) {
    Serial.printf("Temperature: %.1f C\nHumidity: %.1f %%\n", temperature, humidity);
  } else {
    Serial.println("DHT22 ERROR!");
  }
  Serial.printf("LDR: %d (%s)\n", ldrValue, dark ? "DARK" : "WELL LIT");
  Serial.printf("MQ-137 analog: %d  Rs: %.2f kOhm  ", ammoniaValue, mqRsKohm);
  if (MQ_R0_KOHM > 0) {
    Serial.printf("NH3: %.1f ppm\n", ammoniaPpm);
  } else {
    Serial.printf("(not calibrated: in clean air R0 = Rs / %.1f = %.2f kOhm)\n",
                  MQ_CLEAN_AIR_RATIO, mqRsKohm / MQ_CLEAN_AIR_RATIO);
  }
  Serial.printf("Bulb: %s  Fan: %s\n", dark ? "ON" : "OFF", (highTemp || ammoniaDetected) ? "ON" : "OFF");

  lcd.setCursor(0, 0);
  if (dhtValid) {
    lcd.print("T:");
    lcd.print(temperature, 1);
    lcd.print("C H:");
    lcd.print(humidity, 0);
    lcd.print("%  ");
  } else {
    lcd.print("DHT22 ERROR!    ");
  }

  lcd.setCursor(0, 1);
  if (ammoniaDetected) {
    lcd.print("AMMONIA! FAN ON ");
  } else if (highTemp) {
    lcd.print("HOT! FAN ON     ");
  } else if (dark) {
    lcd.print("DARK-BULB ON    ");
  } else {
    lcd.print("NORMAL          ");
  }
}

/** "28.5" or "null" */
void numberOrNull(char* out, size_t size, bool ok, float value) {
  if (ok && !isnan(value)) snprintf(out, size, "%.1f", value);
  else snprintf(out, size, "null");
}

/** The message the app expects: {"id":"…","t":…,"h":…,"nh3":…} (about 60 bytes). */
void sendToApp() {
  if (!deviceConnected || bleCharacteristic == nullptr) return;

  char t[12], h[12], nh3[12], json[96];
  numberOrNull(t, sizeof t, dhtValid, temperature);
  numberOrNull(h, sizeof h, dhtValid, humidity);
  numberOrNull(nh3, sizeof nh3, true, ammoniaPpm);
  int len = snprintf(json, sizeof json, "{\"id\":\"%s\",\"t\":%s,\"h\":%s,\"nh3\":%s}", SERIAL_KEY_ID, t, h, nh3);

  bleCharacteristic->setValue((uint8_t*)json, len);
  bleCharacteristic->notify();

  Serial.print("BLE SENT: ");
  Serial.println(json);
}

void sendToBlynk() {
  if (!Blynk.connected() || !dhtValid) return;

  Blynk.virtualWrite(V0, temperature);
  Blynk.virtualWrite(V1, (int)humidity);
  Blynk.virtualWrite(V2, String(ammoniaValue) + (ammoniaDetected ? " Ammonia present" : " Normal"));
  Blynk.virtualWrite(V3, dark ? "ON" : "OFF");
  Blynk.virtualWrite(V4, (highTemp || ammoniaDetected) ? "ON" : "OFF");
  Blynk.virtualWrite(V5, dark ? "DARK" : "WELL LIT");
}

/** WiFi and Blynk never block: Bluetooth keeps working without WiFi. */
void keepBlynk() {
  if (WiFi.status() != WL_CONNECTED) return;  // the ESP32 reconnects WiFi by itself
  if (Blynk.connected()) {
    Blynk.run();
  } else if (millis() - lastBlynkTry > BLYNK_RETRY_MS || lastBlynkTry == 0) {
    lastBlynkTry = millis();
    Serial.println(Blynk.connect(3000) ? "Blynk connected" : "Blynk not reachable");
  }
}

void setup() {
  Serial.begin(115200);

  dht.begin();

  pinMode(LDR_PIN, INPUT);
  pinMode(MQ137_PIN, INPUT);
  pinMode(RELAY_BULB, OUTPUT);
  pinMode(RELAY_FAN, OUTPUT);

  digitalWrite(RELAY_BULB, HIGH);
  digitalWrite(RELAY_FAN, HIGH);

  Wire.begin(21, 22);

  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("Chick Incubator");
  lcd.setCursor(0, 1);
  lcd.print("Starting BLE...");

  startBluetooth();

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Blynk.config(BLYNK_AUTH_TOKEN);

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("System Ready");

  timer.setInterval(READ_EVERY_MS, readSensors);
  timer.setInterval(BLYNK_EVERY_MS, sendToBlynk);
  timer.setInterval(BLE_EVERY_MS, sendToApp);
}

void loop() {
  keepBlynk();
  timer.run();

  // Advertise again after the app disconnects, so it can reconnect without a reboot.
  if (!deviceConnected && oldDeviceConnected) {
    delay(200);
    bleServer->startAdvertising();
    Serial.println("BLE advertising restarted");
    oldDeviceConnected = false;
  }
  if (deviceConnected && !oldDeviceConnected) {
    oldDeviceConnected = true;
  }
}
