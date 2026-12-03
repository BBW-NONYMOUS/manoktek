
#include "secrets.h"

#include <WiFi.h>
#include <BlynkSimpleEsp32.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <freertos/semphr.h>
#include "relay_control.h"

#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <ESP_Mail_Client.h>

// ======================== PIN DEFINITIONS ========================

#define LDR_PIN 34
#define DHT_PIN 23
#define DHT_TYPE DHT22

#define RELAY_BULB 18
#define RELAY_FAN 19

#define MQ137_PIN 35

#define BUZZER_PIN 33
#define LED_PIN 5

// ======================== SETTINGS ========================

#define TEMP_LIMIT 35.0

#define MQ_VCC 5.0
#define MQ_AO_DIVIDER 2.0

#define MQ_LOW_MAX 91
#define MQ_MODERATE_MAX 104
#define MQ_HIGH_MIN 105

#define MQ_RL_KOHM 10.0

// ======================== ALERT SETTINGS ========================

#define ALERT_INTERVAL 2000
#define ALERT_ON_TIME 150
#define ALERT_OFF_TIME 150

// ======================== BLUETOOTH SETTINGS ========================

#define DEVICE_NAME "MANOKTEK_ESP32"
#define SERIAL_KEY_ID "MANOKTEK-ESP32-001"

#define SERVICE_UUID \
  "7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001"

#define CHARACTERISTIC_UUID \
  "7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001"

#define CONTROL_UUID "7a6d1003-6b2f-4c8e-9d31-8f2a6b1c0001"

// ======================== TIMING ========================

#define READ_EVERY_MS 2000
#define BLYNK_EVERY_MS 5000
#define BLE_EVERY_MS 10000
#define BLYNK_RETRY_MS 30000
#define EMAIL_RETRY_MS 60000

// ======================== OBJECTS ========================

DHT dht(DHT_PIN, DHT_TYPE);
LiquidCrystal_I2C lcd(0x27, 16, 2);
BlynkTimer timer;
SMTPSession smtp;

BLEServer* bleServer = nullptr;
BLECharacteristic* bleCharacteristic = nullptr;

SemaphoreHandle_t relayMutex = nullptr;

relay_control::Override fanOverride;
relay_control::Override bulbOverride;

bool automaticFan = false;
bool automaticBulb = false;

uint32_t relayAck = 0;

// ======================== ALERT VARIABLES ========================

unsigned long lastAlertTime = 0;
unsigned long lastAlertChange = 0;

bool alertRunning = false;
bool alertState = false;

int alertCount = 0;
int alertTarget = 0;

String previousWarning = "";

// ======================== RELAY CONTROL ========================

void applyRelayOutputsLocked() {
  const uint32_t now = millis();

  if (!fanOverride.manual(now)) fanOverride.enabled = false;
  if (!bulbOverride.manual(now)) bulbOverride.enabled = false;

  digitalWrite(RELAY_FAN,
    fanOverride.output(automaticFan, now) ? LOW : HIGH);

  digitalWrite(RELAY_BULB,
    bulbOverride.output(automaticBulb, now) ? LOW : HIGH);
}

void publishRelayStatusLocked(BLECharacteristic* characteristic) {
  char status[160];

  snprintf(status, sizeof(status),
    "{\"fan\":%s,\"bulb\":%s,\"fan_manual\":%s,\"bulb_manual\":%s,\"ack\":%lu}",
    digitalRead(RELAY_FAN) == LOW ? "true" : "false",
    digitalRead(RELAY_BULB) == LOW ? "true" : "false",
    fanOverride.enabled ? "true" : "false",
    bulbOverride.enabled ? "true" : "false",
    static_cast<unsigned long>(relayAck));

  characteristic->setValue(status);
}

// ======================== BLE RELAY CALLBACKS ========================

class RelayCallbacks : public BLECharacteristicCallbacks {
  void onRead(BLECharacteristic* characteristic) override {
    xSemaphoreTake(relayMutex, portMAX_DELAY);

    applyRelayOutputsLocked();
    publishRelayStatusLocked(characteristic);

    xSemaphoreGive(relayMutex);
  }

  void onWrite(BLECharacteristic* characteristic) override {
    const auto value = characteristic->getValue();

    JsonDocument command;

    const bool parsed = value.length() <= 128 &&
      !deserializeJson(command, value.c_str(), value.length());

    const bool fan = command["fan"].is<bool>();
    const bool bulb = command["bulb"].is<bool>();

    const bool automatic =
      command["auto"].is<bool>() && command["auto"].as<bool>();

    const bool valid = parsed &&
      command.is<JsonObject>() &&
      command.size() == 2 &&
      command["seq"].is<uint32_t>() &&
      command["seq"].as<uint32_t>() > 0 &&
      static_cast<int>(fan) +
      static_cast<int>(bulb) +
      static_cast<int>(automatic) == 1;

    xSemaphoreTake(relayMutex, portMAX_DELAY);

    if (valid) {
      const uint32_t now = millis();

      if (fan) {
        fanOverride = relay_control::Override(
          true, command["fan"].as<bool>(), now);
      }

      if (bulb) {
        bulbOverride = relay_control::Override(
          true, command["bulb"].as<bool>(), now);
      }

      if (automatic) {
        fanOverride = relay_control::Override();
        bulbOverride = relay_control::Override();
      }

      relayAck = command["seq"].as<uint32_t>();
    }

    applyRelayOutputsLocked();
    publishRelayStatusLocked(characteristic);

    xSemaphoreGive(relayMutex);
  }
};

// ======================== VARIABLES ========================

volatile bool advertisingChanged = false;

unsigned long lastBlynkTry = 0;
unsigned long lastEmailAttempt = 0;

String lastEmailStatus = "";
String pendingEmailStatus = "";

bool emailPending = false;

float temperature = NAN;
float humidity = NAN;

float mqPinVoltage = NAN;
float mqEstimatedAO = NAN;
float mqRsKohm = NAN;

int ldrValue = 0;
int ammoniaValue = 0;

int ammoniaPpmDisplay = 0;

bool dark = false;
bool highTemp = false;
bool ammoniaHighTrend = false;
bool dhtValid = false;

String temperatureStatus = "UNKNOWN";
String ammoniaTrendStatus = "UNKNOWN";
String ammoniaWarningStatus = "UNKNOWN";
String overallStatus = "SENSOR STARTING";

// ======================== BUZZER AND LED ALERT ========================

void handleWarningAlert() {
  unsigned long now = millis();

  String warning = ammoniaWarningStatus;

  // Turn everything off during LOW warning.

  if (warning == "LOW") {
    digitalWrite(BUZZER_PIN, LOW);
    digitalWrite(LED_PIN, LOW);

    alertRunning = false;
    alertState = false;
    alertCount = 0;
    alertTarget = 0;

    previousWarning = warning;
    lastAlertTime = now;

    return;
  }

  // Restart the alert sequence if the warning level changes.

  if (warning != previousWarning) {
    digitalWrite(BUZZER_PIN, LOW);
    digitalWrite(LED_PIN, LOW);

    alertRunning = false;
    alertState = false;
    alertCount = 0;

    previousWarning = warning;
    lastAlertTime = 0;
  }

  // Start a new alert sequence.

  if (!alertRunning) {
    if (lastAlertTime == 0 ||
        now - lastAlertTime >= ALERT_INTERVAL) {

      alertTarget = warning == "HIGH" ? 3 : 2;

      alertCount = 0;
      alertState = true;
      alertRunning = true;

      lastAlertChange = now;

      digitalWrite(BUZZER_PIN, HIGH);
      digitalWrite(LED_PIN, HIGH);
    }

    return;
  }

  // Turn buzzer and LED OFF after the ON duration.

  if (alertState && now - lastAlertChange >= ALERT_ON_TIME) {
    alertState = false;
    lastAlertChange = now;

    digitalWrite(BUZZER_PIN, LOW);
    digitalWrite(LED_PIN, LOW);

    alertCount++;

    // Finish the current alert sequence.

    if (alertCount >= alertTarget) {
      alertRunning = false;
      lastAlertTime = now;
    }

    return;
  }

  // Turn buzzer and LED ON for the next beep/blink.

  if (!alertState &&
      alertCount < alertTarget &&
      now - lastAlertChange >= ALERT_OFF_TIME) {

    alertState = true;
    lastAlertChange = now;

    digitalWrite(BUZZER_PIN, HIGH);
    digitalWrite(LED_PIN, HIGH);
  }
}

// ======================== BLE SERVER CALLBACKS ========================

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    advertisingChanged = true;
    Serial.println("BLE APP CONNECTED");
  }

  void onDisconnect(BLEServer* server) override {
    advertisingChanged = true;
    Serial.println("BLE APP DISCONNECTED");
  }
};

// ======================== START BLUETOOTH ========================

void startBluetooth() {
  BLEDevice::init(DEVICE_NAME);
  BLEDevice::setMTU(185);

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new ServerCallbacks());

  BLEService* service = bleServer->createService(SERVICE_UUID);

  bleCharacteristic = service->createCharacteristic(
    CHARACTERISTIC_UUID,
    BLECharacteristic::PROPERTY_READ |
    BLECharacteristic::PROPERTY_NOTIFY
  );

  bleCharacteristic->addDescriptor(new BLE2902());

  bleCharacteristic->setValue(
    "{\"id\":\"" SERIAL_KEY_ID "\",\"t\":null,\"h\":null,\"gas_ppm_est\":null}"
  );

  BLECharacteristic* control = service->createCharacteristic(
    CONTROL_UUID,
    BLECharacteristic::PROPERTY_READ |
    BLECharacteristic::PROPERTY_WRITE
  );

  control->setCallbacks(new RelayCallbacks());

  xSemaphoreTake(relayMutex, portMAX_DELAY);
  publishRelayStatusLocked(control);
  xSemaphoreGive(relayMutex);

  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();

  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);

  BLEDevice::startAdvertising();

  Serial.println("Bluetooth: " DEVICE_NAME);
  Serial.println("Serial Key ID: " SERIAL_KEY_ID);
  Serial.println("Waiting for the ManokTek app...");
}

// ======================== ADC TO PPM CONVERSION ========================

int convertADCtoPPM(int rawADC) {
  rawADC = constrain(rawADC, 70, 112);

  return map(rawADC, 70, 112, 0, 30);
}

// ======================== READ MQ-137 ========================

void readMqMeasurements() {
  uint32_t adcTotal = 0;
  uint32_t mvTotal = 0;

  const int samples = 10;

  for (int i = 0; i < samples; i++) {
    adcTotal += analogRead(MQ137_PIN);
    mvTotal += analogReadMilliVolts(MQ137_PIN);

    delay(5);
  }

  ammoniaValue = adcTotal / samples;

  mqPinVoltage = (mvTotal / (float)samples) / 1000.0;

  mqEstimatedAO = mqPinVoltage * MQ_AO_DIVIDER;

  if (mqEstimatedAO > 0.05 && mqEstimatedAO < MQ_VCC) {
    mqRsKohm =
      MQ_RL_KOHM * (MQ_VCC - mqEstimatedAO) / mqEstimatedAO;
  } else {
    mqRsKohm = NAN;
  }

  ammoniaPpmDisplay = convertADCtoPPM(ammoniaValue);
}

// ======================== UPDATE STATUSES ========================

void updateStatuses() {
  if (!dhtValid) {
    temperatureStatus = "SENSOR ERROR";
  } else if (temperature < 28.0) {
    temperatureStatus = "BELOW TARGET";
  } else if (temperature <= 32.0) {
    temperatureStatus = "LOW";
  } else if (temperature <= 35.0) {
    temperatureStatus = "MODERATE";
  } else {
    temperatureStatus = "HIGH";
  }

  if (ammoniaValue <= MQ_LOW_MAX) {
    ammoniaTrendStatus = "LOW TREND";
    ammoniaWarningStatus = "LOW";
  } else if (ammoniaValue <= MQ_MODERATE_MAX) {
    ammoniaTrendStatus = "MODERATE TREND";
    ammoniaWarningStatus = "MODERATE";
  } else {
    ammoniaTrendStatus = "HIGH TREND";
    ammoniaWarningStatus = "HIGH";
  }

  highTemp = dhtValid && temperature > TEMP_LIMIT;

  ammoniaHighTrend = ammoniaValue >= MQ_HIGH_MIN;

  if (!dhtValid) {
    overallStatus = "DHT SENSOR ERROR";
  } else if (highTemp || ammoniaHighTrend) {
    overallStatus = "HIGH WARNING";
  } else if (
    temperatureStatus == "MODERATE" ||
    ammoniaTrendStatus == "MODERATE TREND"
  ) {
    overallStatus = "MODERATE WARNING";
  } else if (temperatureStatus == "BELOW TARGET") {
    overallStatus = "TEMP BELOW TARGET";
  } else {
    overallStatus = "LOW / NORMAL";
  }
}

// ======================== LCD HELPER ========================

void printLcdLine(uint8_t row, const char* message) {
  lcd.setCursor(0, row);
  lcd.print("                ");

  lcd.setCursor(0, row);
  lcd.print(message);
}

// ======================== EMAIL ALERTS ========================

String getEmailStatus() {
  if (!dhtValid) return "HIGH";

  if (highTemp || ammoniaHighTrend) return "HIGH";

  if (temperatureStatus == "MODERATE" ||
      ammoniaTrendStatus == "MODERATE TREND") {
    return "MODERATE";
  }

  return "GOOD";
}

void queueEmailAlert() {
  String currentStatus = getEmailStatus();

  if (lastEmailStatus == "") {
    lastEmailStatus = currentStatus;
    pendingEmailStatus = currentStatus;
    emailPending = true;
    return;
  }

  if (currentStatus != lastEmailStatus) {
    lastEmailStatus = currentStatus;
    pendingEmailStatus = currentStatus;
    emailPending = true;
  }
}

bool sendStatusEmail(const String& status) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Email not sent: Wi-Fi is not connected.");
    return false;
  }

  Session_Config config;

  config.server.host_name = "smtp.gmail.com";
  config.server.port = 465;

  config.login.email = SMTP_SENDER_EMAIL;
  config.login.password = SMTP_APP_PASSWORD;
  config.login.user_domain = "";

  SMTP_Message message;

  message.sender.name = "MANOKTEK Device";
  message.sender.email = SMTP_SENDER_EMAIL;
  message.subject = "MANOKTEK Status: " + status;

  message.addRecipient(
    "Receiver 1",
    "j.mantalaba.538646@umindanao.edu.ph"
  );

  message.addRecipient(
    "Receiver 2",
    "g.lerion.517719@umindanao.edu.ph"
  );

  String body = "MANOKTEK monitoring status: " + status + "\n\n";

  body += "Temperature: ";
  body += dhtValid ? String(temperature, 1) + " C" : "DHT22 SENSOR ERROR";

  body += "\nHumidity: ";
  body += dhtValid ? String(humidity, 1) + " % RH" : "Unavailable";

  body += "\nAmmonia estimated display: " + String(ammoniaPpmDisplay) + " ppm";
  body += "\nMQ-137 raw ADC: " + String(ammoniaValue);
  body += "\nAmmonia warning: " + ammoniaWarningStatus;
  body += "\nTemperature status: " + temperatureStatus;
  body += "\nOverall status: " + overallStatus;

  body += "\nBulb: ";
  body += digitalRead(RELAY_BULB) == LOW ? "ON" : "OFF";

  body += "\nFan: ";
  body += digitalRead(RELAY_FAN) == LOW ? "ON" : "OFF";

  body += "\n\nThis email was sent automatically by MANOKTEK.";

  message.text.content = body.c_str();
  message.text.charSet = "utf-8";
  message.text.transfer_encoding =
    Content_Transfer_Encoding::enc_7bit;

  Serial.println("Connecting to Gmail SMTP...");

  if (!smtp.connect(&config)) {
    Serial.printf(
      "Email connection failed: %s\n",
      smtp.errorReason().c_str()
    );

    return false;
  }

  bool sent = MailClient.sendMail(&smtp, &message);

  if (sent) {
    Serial.printf("Email sent to both receivers: %s\n", status.c_str());
  } else {
    Serial.printf(
      "Email send failed: %s\n",
      smtp.errorReason().c_str()
    );
  }

  smtp.closeSession();

  return sent;
}

void processEmailAlert() {
  if (!emailPending) return;

  if (WiFi.status() != WL_CONNECTED) return;

  if (lastEmailAttempt != 0 &&
      millis() - lastEmailAttempt < EMAIL_RETRY_MS) {
    return;
  }

  String statusToSend = pendingEmailStatus;

  lastEmailAttempt = millis();

  if (sendStatusEmail(statusToSend)) {
    emailPending = false;
  }
}

// ======================== READ SENSORS ========================

void readSensors() {
  float newTemperature = dht.readTemperature();
  float newHumidity = dht.readHumidity();

  dhtValid =
    isfinite(newTemperature) &&
    newTemperature >= -40 &&
    newTemperature <= 80 &&
    isfinite(newHumidity) &&
    newHumidity >= 0 &&
    newHumidity <= 100;

  if (dhtValid) {
    temperature = newTemperature;
    humidity = newHumidity;
  }

  ldrValue = analogRead(LDR_PIN);
  dark = ldrValue > 1500;

  readMqMeasurements();

  updateStatuses();
  queueEmailAlert();

  // Active-LOW relays: LOW = ON, HIGH = OFF.

  xSemaphoreTake(relayMutex, portMAX_DELAY);

  automaticBulb = dark;
  automaticFan = highTemp || ammoniaHighTrend;

  applyRelayOutputsLocked();

  xSemaphoreGive(relayMutex);

  // ======================== SERIAL MONITOR ========================

  Serial.println();
  Serial.println("========== MANOKTEK ==========");

  if (dhtValid) {
    Serial.printf("Temperature: %.1f C\n", temperature);
    Serial.printf("Humidity: %.1f %%\n", humidity);

    Serial.printf(
      "Temperature Status: %s\n",
      temperatureStatus.c_str()
    );
  } else {
    Serial.println("DHT22 ERROR!");
  }

  Serial.printf(
    "LDR: %d (%s)\n",
    ldrValue,
    dark ? "DARK" : "WELL LIT"
  );

  Serial.printf(
    "MQ-137: %d ppm (value) | raw ADC: %d | pin: %.2f V\n",
    ammoniaPpmDisplay,
    ammoniaValue,
    mqPinVoltage
  );

  Serial.printf(
    "Ammonia Warning: %s\n",
    ammoniaWarningStatus.c_str()
  );

  Serial.printf(
    "OVERALL WARNING: %s\n",
    overallStatus.c_str()
  );

  Serial.printf(
    "Bulb: %s\n",
    digitalRead(RELAY_BULB) == LOW ? "ON" : "OFF"
  );

  Serial.printf(
    "Fan: %s\n",
    digitalRead(RELAY_FAN) == LOW ? "ON" : "OFF"
  );

  Serial.println("==============================");

  // ======================== LCD DISPLAY ========================

  if (dhtValid) {
    char line1[17];

    snprintf(
      line1,
      sizeof(line1),
      "T:%.1fC H:%.0f%%",
      temperature,
      humidity
    );

    printLcdLine(0, line1);
  } else {
    printLcdLine(0, "DHT22 ERROR!");
  }

  char line2[17];

  const char* shortWarning;

  if (ammoniaWarningStatus == "MODERATE") {
    shortWarning = "MOD";
  } else {
    shortWarning = ammoniaWarningStatus.c_str();
  }

  snprintf(
    line2,
    sizeof(line2),
    "NH3:%dppm %s",
    ammoniaPpmDisplay,
    shortWarning
  );

  printLcdLine(1, line2);
}

// ======================== BLE NUMBER HELPER ========================

void numberOrNull(
  char* out,
  size_t size,
  bool ok,
  float value
) {
  if (ok && !isnan(value) && isfinite(value)) {
    snprintf(out, size, "%.1f", value);
  } else {
    snprintf(out, size, "null");
  }
}

// ======================== SEND DATA TO BLE APP ========================

void sendToApp() {
  if (bleCharacteristic == nullptr) {
    return;
  }

  char t[12];
  char h[12];
  char gas[12];

  char json[183];

  xSemaphoreTake(relayMutex, portMAX_DELAY);

  applyRelayOutputsLocked();

  const unsigned int io =
    (dark ? 1 : 0) |
    (digitalRead(RELAY_FAN) == LOW ? 2 : 0) |
    (digitalRead(RELAY_BULB) == LOW ? 4 : 0) |
    (fanOverride.enabled ? 8 : 0) |
    (bulbOverride.enabled ? 16 : 0);

  xSemaphoreGive(relayMutex);

  numberOrNull(t, sizeof(t), dhtValid, temperature);
  numberOrNull(h, sizeof(h), dhtValid, humidity);

  snprintf(gas, sizeof(gas), "%d", ammoniaPpmDisplay);

  int len = snprintf(
    json,
    sizeof(json),
    "{\"id\":\"%s\",\"t\":%s,\"h\":%s,\"nh3\":%s,\"nh3_est\":true,\"nh3_raw\":%d,\"gas_warning\":\"%s\",\"ldr\":%d,\"io\":%u}",
    SERIAL_KEY_ID,
    t,
    h,
    gas,
    ammoniaValue,
    ammoniaWarningStatus.c_str(),
    ldrValue,
    io
  );

  if (len > 0 && len < sizeof(json)) {
    bleCharacteristic->setValue((uint8_t*)json, len);

    if (bleServer->getConnectedCount() > 0) {
      bleCharacteristic->notify();
    }

    Serial.print("BLE SENT: ");
    Serial.println(json);
  }
}

// ======================== SEND DATA TO BLYNK ========================

void sendToBlynk() {
  if (!Blynk.connected()) {
    return;
  }

  if (dhtValid) {
    Blynk.virtualWrite(V0, temperature);
    Blynk.virtualWrite(V1, (int)humidity);
  }

  String ammoniaDisplay =
    String(ammoniaPpmDisplay) +
    " ppm | " +
    ammoniaWarningStatus;

  Blynk.virtualWrite(V2, ammoniaDisplay);

  Blynk.virtualWrite(
    V3,
    digitalRead(RELAY_BULB) == LOW ? "ON" : "OFF"
  );

  Blynk.virtualWrite(
    V4,
    digitalRead(RELAY_FAN) == LOW ? "ON" : "OFF"
  );

  Blynk.virtualWrite(V5, dark ? "DARK" : "WELL LIT");
  Blynk.virtualWrite(V6, overallStatus);
}

// ======================== MAINTAIN BLYNK CONNECTION ========================

void keepBlynk() {
  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  if (Blynk.connected()) {
    Blynk.run();
  } else if (
    millis() - lastBlynkTry > BLYNK_RETRY_MS ||
    lastBlynkTry == 0
  ) {
    lastBlynkTry = millis();

    Serial.println(
      Blynk.connect(3000)
        ? "Blynk connected"
        : "Blynk not reachable"
    );
  }
}

// ======================== SETUP ========================

void setup() {
  Serial.begin(115200);

  analogReadResolution(12);
  analogSetPinAttenuation(MQ137_PIN, ADC_11db);

  dht.begin();

  pinMode(LDR_PIN, INPUT);
  pinMode(MQ137_PIN, INPUT);

  pinMode(RELAY_BULB, OUTPUT);
  pinMode(RELAY_FAN, OUTPUT);

  // Buzzer and LED.

  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(LED_PIN, OUTPUT);

  digitalWrite(BUZZER_PIN, LOW);
  digitalWrite(LED_PIN, LOW);

  // Active-LOW relay modules: HIGH = OFF.

  digitalWrite(RELAY_BULB, HIGH);
  digitalWrite(RELAY_FAN, HIGH);

  relayMutex = xSemaphoreCreateMutex();

  if (relayMutex == nullptr) {
    Serial.println("Relay lock unavailable; outputs remain off.");

    while (true) {
      delay(1000);
    }
  }

  Wire.begin(21, 22);

  lcd.init();
  lcd.backlight();

  printLcdLine(0, "MANOKTEK");
  printLcdLine(1, "Starting BLE...");

  startBluetooth();

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  Blynk.config(BLYNK_AUTH_TOKEN);

  printLcdLine(0, "System Ready");
  printLcdLine(1, "Monitoring...");

  timer.setInterval(READ_EVERY_MS, readSensors);
  timer.setInterval(BLYNK_EVERY_MS, sendToBlynk);
  timer.setInterval(BLE_EVERY_MS, sendToApp);
}

// ======================== MAIN LOOP ========================

void loop() {
  keepBlynk();

  processEmailAlert();

  // Non-blocking buzzer and LED warning system.

  handleWarningAlert();

  timer.run();

  xSemaphoreTake(relayMutex, portMAX_DELAY);

  applyRelayOutputsLocked();

  xSemaphoreGive(relayMutex);

  if (advertisingChanged) {
    advertisingChanged = false;

    if (bleServer->getConnectedCount() <
        CONFIG_BTDM_CTRL_BLE_MAX_CONN) {

      bleServer->startAdvertising();

      Serial.println("BLE advertising restarted");
    }
  }
}

