-- A desk is identified independently of its display name and attendance zones.
CREATE TABLE IF NOT EXISTS desk_intervals (
  id bigserial PRIMARY KEY,
  camera_id integer NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  desk_id text NOT NULL,
  occupied boolean NOT NULL,
  started timestamptz NOT NULL,
  observed timestamptz NOT NULL,
  confirmed boolean NOT NULL DEFAULT false,
  pending_since timestamptz,
  CHECK (observed >= started)
);
CREATE INDEX IF NOT EXISTS desk_history ON desk_intervals(camera_id, desk_id, id DESC);

CREATE OR REPLACE FUNCTION observe_desks(cam integer, rev integer, present text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  desk text;
  busy boolean;
  stamp timestamptz;
  prior desk_intervals%ROWTYPE;
BEGIN
  -- Both the live view and background monitor may report the same frame.
  PERFORM pg_advisory_xact_lock(91360283,cam);
  stamp := clock_timestamp();
  FOR desk IN
    SELECT area->>'id' FROM cameras c
    CROSS JOIN LATERAL jsonb_array_elements(c.data->'desks') area
    WHERE c.id=cam AND c.revision=rev AND c.data->>'enabled'='true'
  LOOP
    busy := desk=ANY(present);
    SELECT * INTO prior FROM desk_intervals
    WHERE camera_id=cam AND desk_id=desk ORDER BY id DESC LIMIT 1;
    IF NOT FOUND OR prior.revision<>rev OR stamp-prior.observed>interval '30 seconds' THEN
      INSERT INTO desk_intervals(camera_id,revision,desk_id,occupied,started,observed)
      VALUES(cam,rev,desk,busy,stamp,stamp);
    ELSIF NOT prior.confirmed AND busy<>prior.occupied THEN
      UPDATE desk_intervals SET occupied=busy,started=stamp,observed=stamp WHERE id=prior.id;
    ELSIF busy=prior.occupied THEN
      IF prior.pending_since IS NOT NULL OR stamp-prior.observed>=interval '3 seconds' THEN
        UPDATE desk_intervals SET observed=stamp,pending_since=NULL,
          confirmed=stamp-started>=interval '3 seconds' WHERE id=prior.id;
      END IF;
    ELSIF prior.pending_since IS NULL THEN
      UPDATE desk_intervals SET pending_since=stamp,observed=stamp WHERE id=prior.id;
    ELSIF stamp-prior.pending_since>=interval '3 seconds' THEN
      UPDATE desk_intervals SET pending_since=NULL WHERE id=prior.id;
      INSERT INTO desk_intervals(camera_id,revision,desk_id,occupied,started,observed,confirmed)
      VALUES(cam,rev,desk,busy,prior.pending_since,stamp,true);
    END IF;
  END LOOP;
END;
$$;

-- Visits inherit the desk's retention and cannot span a confirmed vacancy.
CREATE TABLE IF NOT EXISTS desk_visits (
  id bigserial PRIMARY KEY,
  interval_id bigint NOT NULL REFERENCES desk_intervals(id) ON DELETE CASCADE,
  person_id integer NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  started timestamptz NOT NULL,
  observed timestamptz NOT NULL,
  CHECK (observed >= started)
);
CREATE INDEX IF NOT EXISTS desk_visit_history ON desk_visits(interval_id,id DESC);
CREATE INDEX IF NOT EXISTS desk_visit_person ON desk_visits(person_id);

CREATE OR REPLACE FUNCTION observe_desk_people(cam integer, rev integer, present text[], matches jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  seat record;
  prior desk_visits%ROWTYPE;
  stamp timestamptz;
BEGIN
  PERFORM observe_desks(cam,rev,present);
  stamp := clock_timestamp();
  FOR seat IN
    SELECT i.id, p.id AS person FROM jsonb_each_text(matches) m
    JOIN people p ON p.id=m.value::integer
    JOIN LATERAL (
      SELECT * FROM desk_intervals WHERE camera_id=cam AND desk_id=m.key
      ORDER BY id DESC LIMIT 1
    ) i ON true
    WHERE i.revision=rev AND i.occupied AND i.desk_id=ANY(present)
      AND EXISTS (SELECT 1 FROM cameras WHERE id=cam AND revision=rev AND data->>'enabled'='true')
  LOOP
    SELECT * INTO prior FROM desk_visits WHERE interval_id=seat.id ORDER BY id DESC LIMIT 1;
    IF NOT FOUND OR prior.person_id<>seat.person OR stamp-prior.observed>interval '30 seconds' THEN
      INSERT INTO desk_visits(interval_id,person_id,started,observed)
      VALUES(seat.id,seat.person,stamp,stamp);
    ELSIF stamp-prior.observed>=interval '3 seconds' THEN
      UPDATE desk_visits SET observed=stamp WHERE id=prior.id;
    END IF;
  END LOOP;
END;
$$;
