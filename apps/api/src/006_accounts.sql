CREATE TABLE IF NOT EXISTS panel_users (
 id serial PRIMARY KEY, name text UNIQUE NOT NULL, role text NOT NULL CHECK(role IN ('admin','attendance','viewer')),
 enabled boolean NOT NULL DEFAULT true, revision integer NOT NULL DEFAULT 1, key_hash bytea UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS panel_activity (
 id bigserial PRIMARY KEY, occurred timestamptz NOT NULL DEFAULT now(),
 actor_id integer NOT NULL, actor text NOT NULL, method text NOT NULL, path text NOT NULL, status integer
);
