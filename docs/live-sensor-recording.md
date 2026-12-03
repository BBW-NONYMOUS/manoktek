# Live sensor recording

The app records one Bluetooth observation per ten-second slot in Supabase
`public.sensor_samples`. Each row contains temperature, humidity, ammonia,
the ammonia estimate flag, raw ADC and the node's warning level, light raw ADC, darkness, fan/bulb output
states, and manual-override flags. Light ADC is not a lux measurement. Relay
states describe the ESP32 GPIO outputs, not independent proof of motor operation.

The existing `dht22_readings` and `ammonia_readings` tables continue to hold
validated five-minute summaries for analytics and health alerts. Raw samples
do not trigger those alerts. Older firmware can still upload temperature,
humidity and ammonia; unsupported light/relay fields remain NULL.

## Enable recording

1. Apply `20261127000001_live_sensor_samples.sql` and `20261129000001_sample_ammonia_warning.sql`
   with `npx.cmd supabase db push --linked`.
2. Compile and flash `firmware/manoktek_esp32` to the actual ESP32 port:
   `arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware/manoktek_esp32`.
   Find the board port with `arduino-cli board list` before uploading. Do not
   assume COM3 is an ESP32; it may be the computer's management port.
3. Run the updated mobile app. As admin, register the node with the serial sent
   by its firmware and assign it to the appropriate operator/house. In Bluetooth,
   assign the registered node to the connected peripheral.
4. Keep the app open, signed in and connected over Bluetooth. Internet is needed
   for cloud delivery. This is a phone-mediated connection, not a direct ESP32
   Supabase upload or a guaranteed background service.

Direct mode stores raw samples on the phone in hourly chunks until registration.
For registered nodes, samples go through durable local storage and the offline
outbox. Network failures retry; refused uploads appear in Sync issues. Samples
deduplicate by device and recorded time. Device deletion is restricted while it
has raw sample history. The phone's clock supplies the recorded time.

## Verify real readings

In Supabase SQL Editor:

```sql
select d.device_name, s.*
from public.sensor_samples s
join public.devices d on d.id = s.device_id
order by s.recorded_at desc
limit 30;
```

With the registered node connected, fresh rows should arrive roughly every ten
seconds. Check both `recorded_at` and `received_at` to distinguish current samples
from an offline backlog. Cover/uncover the LDR and compare `light_raw_adc` and
`is_dark`. Check fan/bulb state against the device's actual outputs. If optional
columns stay NULL, check firmware version; do not fill them with fabricated zeros.

The table is published to Supabase Realtime. Signed-in operators can read and
upload only their assigned nodes; admins can access all nodes. No anonymous
uploads or direct app writes to the table are allowed.
