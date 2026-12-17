CREATE TABLE IF NOT EXISTS shift_plans (
    id serial PRIMARY KEY,
    revision integer NOT NULL DEFAULT 1,
    name text NOT NULL,
    first_day date NOT NULL,
    last_day date NOT NULL,
    weekdays integer[] NOT NULL,
    start_min integer NOT NULL,
    end_min integer NOT NULL,
    grace integer NOT NULL
);
CREATE TABLE IF NOT EXISTS shift_slots (
    plan_id integer NOT NULL REFERENCES shift_plans(id) ON DELETE CASCADE,
    person_id integer NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    workday date NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    PRIMARY KEY (person_id,workday)
);
CREATE INDEX IF NOT EXISTS shifts_day ON shift_slots(workday);
CREATE INDEX IF NOT EXISTS shifts_plan ON shift_slots(plan_id);
CREATE INDEX IF NOT EXISTS attendance_person_time ON attendance_events(person_id, observed_at);
