CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS person_groups (
    id serial PRIMARY KEY,
    revision integer NOT NULL DEFAULT 1,
    name text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS people (
    id serial PRIMARY KEY,
    revision integer NOT NULL DEFAULT 1,
    name text NOT NULL,
    group_id integer REFERENCES person_groups(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS people_group ON people(group_id);
CREATE TABLE IF NOT EXISTS person_photos (
    id serial PRIMARY KEY,
    person_id integer NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    jpeg bytea NOT NULL
);
CREATE INDEX IF NOT EXISTS photos_person ON person_photos(person_id);
CREATE TABLE IF NOT EXISTS face_embeddings (
    photo_id integer NOT NULL REFERENCES person_photos(id) ON DELETE CASCADE,
    model text NOT NULL,
    model_version text NOT NULL,
    embedding vector NOT NULL,
    PRIMARY KEY (photo_id, model, model_version)
);
