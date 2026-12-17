CREATE TABLE IF NOT EXISTS attendance_events (
    id bigserial PRIMARY KEY,
    observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    person_id integer NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    camera_id integer NOT NULL,
    camera_revision integer NOT NULL,
    camera_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('ورود','خروج','حضور')),
    zone text NOT NULL,
    similarity double precision NOT NULL CHECK (similarity BETWEEN -1 AND 1),
    model_version text NOT NULL
);
CREATE INDEX IF NOT EXISTS attendance_recent
    ON attendance_events(person_id, camera_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS attendance_time ON attendance_events(observed_at,id);
