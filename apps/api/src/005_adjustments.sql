CREATE TABLE IF NOT EXISTS attendance_adjustments (
    id serial PRIMARY KEY,
    workday date NOT NULL,
    kind text NOT NULL CHECK (kind IN ('leave','mission','holiday','add','replace','exclude')),
    person_id integer REFERENCES people(id) ON DELETE CASCADE,
    event_id bigint REFERENCES attendance_events(id) ON DELETE CASCADE,
    effective_at timestamptz,
    role text CHECK (role IN ('ورود','خروج','حضور')),
    reason text NOT NULL CHECK (length(trim(reason)) > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revoked_at timestamptz,
    CHECK ((kind='holiday') = (person_id IS NULL)),
    CHECK ((kind IN ('replace','exclude')) = (event_id IS NOT NULL)),
    CHECK ((kind IN ('add','replace')) = (effective_at IS NOT NULL)),
    CHECK ((effective_at IS NULL) = (role IS NULL))
);
CREATE INDEX IF NOT EXISTS adjustment_dates ON attendance_adjustments(workday);
CREATE UNIQUE INDEX IF NOT EXISTS one_calendar_entry
    ON attendance_adjustments(workday,coalesce(person_id,0))
    WHERE revoked_at IS NULL AND kind IN ('leave','mission','holiday');
CREATE UNIQUE INDEX IF NOT EXISTS one_correction
    ON attendance_adjustments(event_id) WHERE revoked_at IS NULL AND event_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_manual_event
    ON attendance_adjustments(person_id,effective_at,role) WHERE revoked_at IS NULL AND effective_at IS NOT NULL;
CREATE OR REPLACE VIEW effective_events AS
    SELECT e.id,e.observed_at,e.person_id,e.camera_name,e.role,e.zone,e.similarity
    FROM attendance_events e
    WHERE NOT EXISTS (SELECT 1 FROM attendance_adjustments a WHERE a.event_id=e.id AND a.revoked_at IS NULL)
    UNION ALL
    SELECT -a.id::bigint,a.effective_at,a.person_id,
           CASE WHEN a.kind='add' THEN 'ثبت دستی' ELSE 'اصلاح دستی' END,
           a.role,'—',NULL::double precision
    FROM attendance_adjustments a WHERE a.revoked_at IS NULL AND a.effective_at IS NOT NULL;
