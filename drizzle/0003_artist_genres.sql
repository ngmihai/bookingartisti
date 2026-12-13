-- Reference data is available even without fictional development fixtures.
WITH catalogue(key, ro, en) AS (
  VALUES ('pop', 'Pop', 'Pop'),
         ('rock', 'Rock', 'Rock'),
         ('jazz', 'Jazz', 'Jazz'),
         ('classical', 'Muzică clasică', 'Classical'),
         ('folk', 'Folk', 'Folk'),
         ('traditional', 'Muzică populară', 'Traditional'),
         ('electronic', 'Muzică electronică', 'Electronic'),
         ('dance', 'Dance', 'Dance')
), inserted AS (
  INSERT INTO genres (key) SELECT key FROM catalogue
  ON CONFLICT (key) DO UPDATE SET key = excluded.key RETURNING id, key
)
INSERT INTO genre_translations (genre_id, locale, label)
SELECT i.id, l.locale::locale, l.label
FROM inserted i JOIN catalogue c USING (key)
CROSS JOIN LATERAL (VALUES ('ro', c.ro), ('en', c.en)) AS l(locale, label)
ON CONFLICT (genre_id, locale) DO NOTHING;