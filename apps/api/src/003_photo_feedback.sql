CREATE TABLE IF NOT EXISTS photo_rejections (
    photo_id integer NOT NULL REFERENCES person_photos(id) ON DELETE CASCADE,
    model text NOT NULL,
    model_version text NOT NULL,
    reason text NOT NULL,
    PRIMARY KEY (photo_id, model, model_version)
);
