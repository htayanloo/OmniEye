CREATE TABLE IF NOT EXISTS building_pins (
 camera_id integer PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
 version integer NOT NULL,
 level integer CHECK (level BETWEEN 0 AND 4),
 x double precision CHECK (x BETWEEN 0 AND 1),
 y double precision CHECK (y BETWEEN 0 AND 1)
);

-- A single short-lived observation per camera. No images or embeddings.
CREATE UNLOGGED TABLE IF NOT EXISTS building_presence (
 camera_id integer PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
 revision integer NOT NULL,
 pin_version integer NOT NULL,
 seen timestamptz NOT NULL,
 people integer[] NOT NULL,
 total integer NOT NULL
);

-- Level numbers are stable, site-wide identifiers. Keep the original 0..4 pins.
ALTER TABLE building_presence ADD COLUMN IF NOT EXISTS tracked integer[] NOT NULL DEFAULT '{}';

ALTER TABLE building_pins DROP CONSTRAINT IF EXISTS building_pins_level_check;
CREATE TABLE IF NOT EXISTS building_layout (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 version integer NOT NULL DEFAULT 1,
 maps jsonb NOT NULL
);
INSERT INTO building_layout(maps)
SELECT jsonb_build_array(jsonb_build_object('name','Main site','buildings',
 jsonb_build_array(jsonb_build_object('name','Main building','x',0,'y',0,
 'floors',jsonb_agg(jsonb_build_object('id',n,'name',CASE WHEN n=0 THEN 'Courtyard' ELSE 'Floor '||n END,
 'yard',n=0,'tiles', CASE WHEN n=0 THEN
'gggggggggggppggggggggggggggggggggggppgggggggggggggtggggtgggppgggtggggtgggggggggggggppggggggggggggggggggggggppggggggggggggggggggggggppgggggggggggppppppppppppppppppppppppppppppppppppppppppppppppgggggggggggppggggggggggggggggggggggppggggggggggggggggggggggppgggggggggggggtggggtgggppgggtggggtgggggggggggggppggggggggggggggggggggggppggggggggggg' ELSE
'wvvvwvvvwvvvwvvvwvvvwvvwwfffffffwfffffffwffffffwwfffffffwfffffffwffffffwwfffffffwfffffffwffffffwwfffffffwfffffffwffffffwwvvvvffvvvvvvffvvvvvvffwwppppppppppppppppppppppwwppppppppppppppppppppppwwvvvvffvvvvvvffvvvvvvffwwfffffffwfffffffwffffffwwfffffffwfffffffwfffsffwwfffffffwfffffffwffffffwwfffffffwfffffffwffffffwwvvvwvvvwvvvwvvvwvvvwvvw'
 END) ORDER BY n)))))
 FROM generate_series(0,4) AS ids(n)
 ON CONFLICT DO NOTHING;
