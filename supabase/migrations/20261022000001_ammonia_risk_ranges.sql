-- Confirmed ammonia ranges: Low <5, Moderate 5..<15, High >=15 ppm.
update public.thresholds
set min_value = case risk_level when 'low' then null when 'moderate' then 5 else 15 end,
    max_value = case risk_level when 'low' then 5 when 'moderate' then 15 else null end
where parameter = 'ammonia';

-- Temperature/humidity keep inclusive edges. Ammonia upper edges are exclusive.
create or replace function public.classify_value(p_parameter public.parameter_type, p_value numeric)
returns public.risk_level
language sql stable set search_path = ''
as $$
  select case when p_value is null then null else coalesce(
    (select t.risk_level from public.thresholds t
     where t.parameter = p_parameter
       and (t.min_value is null or p_value >= t.min_value)
       and (t.max_value is null or
         case when p_parameter = 'ammonia' then p_value < t.max_value
              else p_value <= t.max_value end)
     order by t.risk_level asc limit 1),
    'high'::public.risk_level) end;
$$;
