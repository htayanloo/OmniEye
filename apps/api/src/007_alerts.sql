CREATE TABLE IF NOT EXISTS camera_health (
 camera_id integer PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
 revision integer NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT now(),
 failures integer NOT NULL DEFAULT 0,
 offline_since timestamptz,
 unmatched_at timestamptz
);

CREATE TABLE IF NOT EXISTS scene_state (
 camera_id integer PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
 revision integer NOT NULL,
 version bigserial NOT NULL,
 state jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS scene_events (
 id bigserial PRIMARY KEY,
 camera_id integer NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
 revision integer NOT NULL,
 taken timestamptz NOT NULL DEFAULT clock_timestamp(),
 change jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS scene_events_time ON scene_events(taken DESC);
ALTER TABLE camera_health ADD COLUMN IF NOT EXISTS resolution text;
