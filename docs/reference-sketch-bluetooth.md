# Reference sketch Bluetooth connection

`firmware/manoktek_esp32/manoktek_esp32.ino` uses the supplied reference code
with the same wiring, LCD, Blynk output and automatic relay rules.

## Pair and save

1. Open an installed ManokTek development build. Expo Go cannot use Bluetooth.
2. Open **Bluetooth**, enable Bluetooth and allow the requested permissions.
3. Tap **Scan for sensor**, then choose **MANOKTEK_ESP32**.
4. Choose the registered node whose **Serial key id** is `MANOKTEK-ESP32-001`.
   An administrator can use **Register this ESP32 and save to the database**
   if this hardware has not yet been registered. Confirm the resulting house,
   sensor placement and assigned operator in Admin tools.
5. Keep the app open. Live values arrive about every ten seconds. The app
   stores one record per wall-clock five-minute window and queues uploads
   when offline. At least 24 usable samples make a complete parameter record;
   joining midway can produce an incomplete first window.
6. When internet returns, inspect Sync status for pending uploads or errors.
   Confirm the node's new record in Analytics and Dashboard.

**Connect for live readings** saves on the signed-in user's phone. Choose
**Assign a registered node** later to transfer those records into the upload
queue. Android system Bluetooth pairing and a PIN are not required.

## Supported payload

```json
{"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"gas_ppm_est":25,"nh3_raw":105,"gas_warning":"HIGH"}
```

The service UUID is `7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001`;
the READ/NOTIFY characteristic is `7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001`.
The app reads the cached sample on connection and subscribes for updates.
Firmware keeps the cache current even when no phone is connected and
resumes advertising when a connection slot is free.

Invalid temperature/humidity readings travel as `null`. Raw ADC accompanies
the ammonia estimate so a capped value of 30 with a changing sensor signal
does not falsely appear frozen. The ADC-to-0–30 mapping remains an
uncalibrated estimate. The existing database stores that value in
`ammonia_ppm` without an estimate flag, so saved records from this sketch
must be treated as estimates too.

## Fan and bulb control

After connecting, open **Settings → Controls**. Fan controls GPIO 19 and
Bulb controls GPIO 18; both relay inputs are active LOW. Each switch waits
for a confirmed GPIO state from the ESP32. Manual ON or OFF survives sensor
updates and disconnects until its separate 30-minute timeout. Rebooting the
board clears overrides. **Return to automatic control** clears both overrides
immediately, restoring the existing temperature/ammonia fan rule and LDR bulb rule.

The READ/WRITE characteristic is `7a6d1003-6b2f-4c8e-9d31-8f2a6b1c0001`.
Write one action with a positive integer sequence, for example
`{"seq":123,"fan":true}`, `{"seq":124,"bulb":false}`, or
`{"seq":125,"auto":true}`. Read status and match `ack` to the sequence.
Status includes `fan`, `bulb`, `fan_manual`, `bulb_manual` and `ack`.
Malformed commands leave the acknowledgement unchanged.

To test both outputs briefly and then restore automatic control:

```powershell
python scripts/firmware-test/ble_smoke.py --exercise-relays
```

Confirmed GPIO state verifies the ESP32 output signal. Check the physical
fan, bulb, relay contacts and load power separately.

## Checks

```powershell
npm.cmd test -- --runInBand src/features/ble/__tests__ src/data/__tests__/offline-api-ble.test.ts src/offline/__tests__/ble-readings.test.ts
npm.cmd run test:db
python scripts/firmware-test/ble_smoke.py
```

The database suite runs the real migration SQL in a local PostgreSQL engine,
including the reference payload → parser → collector → authenticated
`ingest_ble_readings` path, permission checks, and duplicate protection.
The live Bluetooth smoke check reads the sample, receives three updates,
and reconnects. It does not switch relays unless explicitly requested.

## Verification, 21 October 2026

- Compiled for ESP32 Dev Module / Huge APP and flashed the ESP32-D0WD on COM6;
  firmware hash verified. The LCD library reports its existing architecture warning.
- Live Bluetooth discovery, initial READ, three notifications and reconnect passed
  on device `30:AE:A4:C4:CA:7A`. Notifications contained temperature, humidity,
  `gas_ppm_est`, `nh3_raw` and `gas_warning`. Manual relay control was correctly
  identified as unavailable for this sketch.
- USB payload validation passed, including serial ID and raw ADC range.
- All 111 Bluetooth/offline tests and 51 local database tests passed.
  App lint and TypeScript checks passed.
- Read-only checks confirmed the linked cloud database has both required RPCs
  and all repository migrations applied. It currently has no registered sensor
  nodes. A live phone-to-cloud insert remains to be verified after registration;
  no sample records were inserted into the cloud during these checks.

## Relay update verification, 21 October 2026

- Added the READ/WRITE control characteristic to the current reference sketch
  and flashed it to COM6; flash hash verified.
- The final live Bluetooth run confirmed Fan OFF/ON and Bulb OFF/ON with
  matching command acknowledgements, independent outputs, and persistence
  across sensor updates. Both overrides were cleared by Return to automatic
  control. Invalid types, multiple actions, missing/fractional/negative/zero
  sequences, false auto requests and malformed JSON were rejected.
- Initial sensor READ, three notifications and reconnect passed with the new
  control service. Local report: `build/esp32-relay-smoke.json`.
- A first live run observed an inconsistent persistence read. A separate
  repeated-read check and the complete rerun passed; the initial cause was not
  established. The test now checks the acknowledgement during persistence
  reads too, so intervening commands can be identified.
- All 18 app relay/session tests, firmware override compile-time checks,
  lint and TypeScript checks passed. Expiry boundaries and millis rollover
  were tested in code; a real 30-minute expiry was not timed on hardware.
- GPIO readback was verified. Physical fan rotation, bulb illumination and
  relay contact wiring still require observation at the hardware.
