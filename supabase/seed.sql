-- Required risk thresholds. No sample accounts, farms, devices, or readings.
insert into public.thresholds (parameter, risk_level, min_value, max_value) values
  ('temperature', 'high',     null,  26),
  ('temperature', 'moderate', 26,    28),
  ('temperature', 'low',      28,    32),
  ('temperature', 'moderate', 32,    35),
  ('temperature', 'high',     35,    null),
  ('humidity',    'high',     null,  40),
  ('humidity',    'moderate', 40,    50),
  ('humidity',    'low',      50,    70),
  ('humidity',    'moderate', 70,    80),
  ('humidity',    'high',     80,    null),
  ('ammonia',     'low',      null,  15),
  ('ammonia',     'moderate', 15,    24.99),
  ('ammonia',     'high',     24.99, null);
