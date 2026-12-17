-- Use the midpoint of short gaps so one event never belongs to two shifts.
WITH windows AS (
    SELECT s.*,p.name AS person_name,g.name AS group_name,plan.name AS shift_name,plan.grace,
        greatest(s.starts_at - interval '2 hours',
                 prev.ends_at + (s.starts_at-prev.ends_at)/2) AS lo,
        least(s.ends_at + interval '2 hours',
              s.ends_at + (nxt.starts_at-s.ends_at)/2) AS hi
    FROM shift_slots s JOIN shift_plans plan ON plan.id=s.plan_id
    JOIN people p ON p.id=s.person_id
    LEFT JOIN person_groups g ON g.id=p.group_id
    LEFT JOIN LATERAL (
        SELECT ends_at FROM shift_slots
        WHERE person_id=s.person_id AND workday<s.workday ORDER BY workday DESC LIMIT 1
    ) prev ON true
    LEFT JOIN LATERAL (
        SELECT starts_at FROM shift_slots
        WHERE person_id=s.person_id AND workday>s.workday ORDER BY workday LIMIT 1
    ) nxt ON true
    WHERE s.workday BETWEEN $1::text::date AND $2::text::date
      AND ($3::integer IS NULL OR p.id=$3) AND ($4::integer IS NULL OR p.group_id=$4)
)
SELECT to_char(w.workday,'YYYY-MM-DD'), w.person_id,w.person_name,w.group_name,w.shift_name,
       floor(extract(epoch FROM w.starts_at)*1000)::bigint,
       floor(extract(epoch FROM w.ends_at)*1000)::bigint,w.grace,
       floor(extract(epoch FROM w.hi)*1000)::bigint,
       floor(extract(epoch FROM now())*1000)::bigint,
       floor(extract(epoch FROM e.observed_at)*1000)::bigint,e.role,
       coalesce(personal.kind,holiday.kind)
FROM windows w
LEFT JOIN attendance_adjustments personal ON personal.person_id=w.person_id AND personal.workday=w.workday
  AND personal.kind IN ('leave','mission') AND personal.revoked_at IS NULL
LEFT JOIN attendance_adjustments holiday ON holiday.workday=w.workday AND holiday.kind='holiday' AND holiday.revoked_at IS NULL
LEFT JOIN effective_events e
 ON e.person_id=w.person_id AND e.observed_at BETWEEN w.lo AND w.hi
 AND (e.observed_at>w.lo OR e.role<>'خروج')
 AND (e.observed_at<w.hi OR e.role='خروج')
ORDER BY w.workday,w.person_id,e.observed_at,e.id
