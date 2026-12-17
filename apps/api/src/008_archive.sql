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

CREATE OR REPLACE FUNCTION archive_capture(cam integer, rev integer, image_data bytea, detected jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE label text;
BEGIN
 IF jsonb_array_length(detected)=0 THEN RETURN; END IF;
 SELECT data->>'name' INTO label FROM cameras WHERE id=cam AND revision=rev AND data->>'enabled'='true';
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(91360282,cam);
 -- Suppress repeat matches for 30 seconds. Unknowns only debounce near the same location for 3 seconds.
 SELECT jsonb_agg(f.value) INTO detected FROM jsonb_array_elements(detected) f
 WHERE NOT EXISTS (
   SELECT 1 FROM face_frames a, jsonb_array_elements(a.faces) prev
   WHERE a.camera=cam AND a.taken>now()-interval '30 seconds'
   AND (prev.value->>'id') IS NOT DISTINCT FROM (f.value->>'id')
   AND (f.value->>'id' IS NOT NULL OR (
     a.taken>now()-interval '3 seconds'
     AND abs((prev.value->>'x')::float-(f.value->>'x')::float)<0.08
     AND abs((prev.value->>'y')::float-(f.value->>'y')::float)<0.08
   ))
 );
 IF detected IS NOT NULL THEN
   INSERT INTO face_frames(camera,camera_name,jpeg,faces) VALUES(cam,label,image_data,detected);
 END IF;
END;
$$;
