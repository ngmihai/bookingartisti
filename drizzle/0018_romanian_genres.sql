-- Add mainstream Romanian and international music genres.
WITH catalogue(key, ro, en) AS (
  VALUES ('manele', 'Manele', 'Manele'),
         ('party', 'Muzică de petrecere', 'Party music'),
         ('lautareasca', 'Muzică lăutărească', 'Lăutărească'),
         ('etno', 'Etno & Balcanic', 'Ethno & Balkan'),
         ('hip-hop', 'Hip-Hop & Trap', 'Hip-Hop & Trap'),
         ('rnb', 'R&B & Soul', 'R&B & Soul'),
         ('latino', 'Latino & Reggaeton', 'Latino & Reggaeton'),
         ('house', 'House & Afro House', 'House & Afro House'),
         ('blues', 'Blues & Funk', 'Blues & Funk'),
         ('acoustic', 'Acustic & Lounge', 'Acoustic & Lounge'),
         ('retro', 'Retro & Nostalgia', 'Retro & Nostalgia')
), inserted AS (
  INSERT INTO genres (key) SELECT key FROM catalogue
  ON CONFLICT (key) DO UPDATE SET key = excluded.key RETURNING id, key
)
INSERT INTO genre_translations (genre_id, locale, label)
SELECT i.id, l.locale::locale, l.label
FROM inserted i JOIN catalogue c USING (key)
CROSS JOIN LATERAL (VALUES ('ro', c.ro), ('en', c.en)) AS l(locale, label)
ON CONFLICT (genre_id, locale) DO NOTHING;
