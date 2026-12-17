CREATE TABLE IF NOT EXISTS camera_health (
 camera_id integer PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
 revision integer NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT now(),
 failures integer NOT NULL DEFAULT 0,
 offline_since timestamptz,
 unmatched_at timestamptz
);
