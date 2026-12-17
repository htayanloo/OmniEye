CREATE TABLE IF NOT EXISTS archive_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 days integer NOT NULL CHECK(days BETWEEN 1 AND 365)
);
INSERT INTO archive_policy(days) VALUES(7) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS face_frames (
 id bigserial PRIMARY KEY,
 taken timestamptz NOT NULL DEFAULT clock_timestamp(),
 camera integer NOT NULL, camera_name text NOT NULL,
 jpeg bytea NOT NULL, faces jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS frame_time ON face_frames(taken);
CREATE INDEX IF NOT EXISTS frame_camera ON face_frames(camera,taken DESC);

-- Short-lived, camera-local matches shared by the monitor and dashboard.
-- Never attach a feature vector to an archived face or return it to a client.
CREATE UNLOGGED TABLE IF NOT EXISTS unknown_tracks (
 token bigserial PRIMARY KEY,
 camera integer NOT NULL,
 revision integer NOT NULL,
 last_seen timestamptz NOT NULL,
 feature vector(128) NOT NULL,
 frame_id bigint REFERENCES face_frames(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS unknown_camera ON unknown_tracks(camera,revision,last_seen);
CREATE INDEX IF NOT EXISTS unknown_frame ON unknown_tracks(frame_id);

CREATE OR REPLACE FUNCTION capture_sightings(cam integer, rev integer, image_data bytea, detected jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
 label text;
 seen_at timestamptz;
 item jsonb;
 signature vector(128);
 matched bigint;
 used bigint[] := '{}';
 fresh jsonb := '[]';
 live jsonb := '[]';
 saved bigint;
BEGIN
 IF jsonb_array_length(detected)=0 THEN RETURN live; END IF;
 PERFORM pg_advisory_xact_lock(91360282,cam);
 SELECT data->>'name' INTO label FROM cameras WHERE id=cam AND revision=rev AND data->>'enabled'='true';
 IF NOT FOUND THEN RETURN live; END IF;
 seen_at := clock_timestamp();
 FOR item IN SELECT value FROM jsonb_array_elements(detected) LOOP
   signature := (item->>'feature')::vector(128);
   item := item - 'feature';
   IF item->>'id' IS NULL AND signature IS NOT NULL THEN
     -- Match at most once per frame. A moving person can stay in view indefinitely.
     SELECT token INTO matched FROM unknown_tracks
     WHERE camera=cam AND revision=rev AND last_seen > seen_at - interval '60 seconds'
       AND NOT (token=ANY(used)) AND (feature <=> signature) <= 0.45
     ORDER BY feature <=> signature LIMIT 1;
     IF FOUND THEN
       UPDATE unknown_tracks SET last_seen=seen_at, feature=signature WHERE token=matched;
     ELSE
       INSERT INTO unknown_tracks(camera,revision,last_seen,feature)
       VALUES(cam,rev,seen_at,signature) RETURNING token INTO matched;
       fresh := fresh || jsonb_build_array(item);
     END IF;
     used := array_append(used, matched);
     item := item || jsonb_build_object('track',matched::text);
   ELSIF NOT EXISTS (
     SELECT 1 FROM face_frames a, jsonb_array_elements(a.faces) prev
     WHERE a.camera=cam AND a.taken>seen_at-interval '30 seconds'
     AND (prev.value->>'id') IS NOT DISTINCT FROM (item->>'id')
     AND (item->>'id' IS NOT NULL OR (
       -- Compatibility with older encoders that do not send features.
       a.taken>seen_at-interval '3 seconds'
       AND abs((prev.value->>'x')::float-(item->>'x')::float)<0.08
       AND abs((prev.value->>'y')::float-(item->>'y')::float)<0.08
     ))
   ) THEN
     fresh := fresh || jsonb_build_array(item);
   END IF;
   live := live || jsonb_build_array(item);
 END LOOP;
 IF jsonb_array_length(fresh)>0 THEN
   INSERT INTO face_frames(camera,camera_name,jpeg,faces) VALUES(cam,label,image_data,fresh)
   RETURNING id INTO saved;
   UPDATE unknown_tracks SET frame_id=saved WHERE token=ANY(used) AND frame_id IS NULL;
 END IF;
 RETURN live;
END;
$$;

-- Preserve the existing monitor call signature.
CREATE OR REPLACE FUNCTION archive_capture(cam integer, rev integer, image_data bytea, detected jsonb)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM capture_sightings(cam,rev,image_data,detected);
END;
$$;
