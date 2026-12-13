-- Reference event types, initial provisional contract templates (RO + EN), and M5 booking indexes.
WITH catalogue(key, ro, en) AS (
  VALUES ('wedding', 'Nuntă', 'Wedding'),
         ('corporate', 'Eveniment corporate', 'Corporate event'),
         ('private_party', 'Petrecere privată', 'Private party'),
         ('concert', 'Concert', 'Concert'),
         ('festival', 'Festival', 'Festival'),
         ('baptism', 'Botez', 'Christening'),
         ('other', 'Alt eveniment', 'Other event')
), inserted AS (
  INSERT INTO event_types (key) SELECT key FROM catalogue
  ON CONFLICT (key) DO UPDATE SET key = excluded.key RETURNING id, key
)
INSERT INTO event_type_translations (event_type_id, locale, label)
SELECT i.id, l.locale::locale, l.label
FROM inserted i JOIN catalogue c USING (key)
CROSS JOIN LATERAL (VALUES ('ro', c.ro), ('en', c.en)) AS l(locale, label)
ON CONFLICT (event_type_id, locale) DO NOTHING;
--> statement-breakpoint
WITH schema_doc AS (
  SELECT '[
    {"key":"client_name","type":"text","labels":{"ro":"Nume complet","en":"Full name"},"required":true,"enabled":true,"sensitivity":"normal","placeholder":"client_name","maxLength":120},
    {"key":"client_email","type":"email","labels":{"ro":"Adresă de e-mail","en":"Email address"},"required":true,"enabled":true,"sensitivity":"normal","placeholder":"client_email","maxLength":254},
    {"key":"client_phone","type":"tel","labels":{"ro":"Telefon","en":"Phone number"},"required":true,"enabled":true,"sensitivity":"normal","placeholder":"client_phone","maxLength":32},
    {"key":"event_venue","type":"text","labels":{"ro":"Locația evenimentului (sală / adresă)","en":"Event venue / address"},"required":true,"enabled":true,"sensitivity":"normal","placeholder":"event_venue","maxLength":200},
    {"key":"billing_name","type":"text","labels":{"ro":"Nume / Companie pentru facturare (opțional)","en":"Billing name / company (optional)"},"required":false,"enabled":true,"sensitivity":"normal","placeholder":"billing_name","maxLength":160},
    {"key":"billing_cui","type":"text","labels":{"ro":"CUI / CIF (opțional)","en":"Tax ID / CUI (optional)"},"required":false,"enabled":true,"sensitivity":"normal","placeholder":"billing_cui","maxLength":40},
    {"key":"billing_address","type":"text","labels":{"ro":"Adresă de facturare (opțional)","en":"Billing address (optional)"},"required":false,"enabled":true,"sensitivity":"normal","placeholder":"billing_address","maxLength":250},
    {"key":"id_series_number","type":"text","labels":{"ro":"Serie și număr CI","en":"National ID series & number"},"required":false,"enabled":false,"sensitivity":"sensitive","placeholder":"id_series_number","maxLength":32},
    {"key":"cnp","type":"text","labels":{"ro":"CNP","en":"Personal identification number (CNP)"},"required":false,"enabled":false,"sensitivity":"sensitive","placeholder":"cnp","maxLength":13,"pattern":"^[0-9]{13}$"},
    {"key":"id_address","type":"text","labels":{"ro":"Domiciliu din actul de identitate","en":"Address on ID"},"required":false,"enabled":false,"sensitivity":"sensitive","placeholder":"id_address","maxLength":250},
    {"key":"id_issuer","type":"text","labels":{"ro":"Emitent CI","en":"ID issuing authority"},"required":false,"enabled":false,"sensitivity":"sensitive","placeholder":"id_issuer","maxLength":120},
    {"key":"id_expiry","type":"date","labels":{"ro":"Data expirării CI","en":"ID expiry date"},"required":false,"enabled":false,"sensitivity":"sensitive","placeholder":"id_expiry","maxLength":10}
  ]'::jsonb AS field_schema
), templates(locale, body) AS (
  VALUES
    ('ro'::locale, E'CONTRACT DE REZERVARE ARTISTICĂ — REFERINȚĂ {{reference}}\n\n1. Părțile și obiectul\nPrezentul acord consemnează rezervarea prestației artistice susținute de {{artist_name}} pentru clientul {{client_name}} ({{client_email}}, {{client_phone}}).\n\n2. Detaliile evenimentului\nTip eveniment: {{event_type}}\nOraș: {{location_city}}\nLocație / adresă: {{event_venue}}\nProgram rezervat (ora României, Europe/Bucharest):\n{{event_schedule}}\n\n3. Date de facturare\nBeneficiar: {{billing_name}}\nCUI / CIF: {{billing_cui}}\nAdresă facturare: {{billing_address}}\n\n4. Avans și confirmare\n{{avans_summary}}\nRezervarea devine fermă și confirmată în momentul achitării și înregistrării avansului în termenul comunicat. Nerespectarea termenului duce la expirarea automată a rezervării și eliberarea intervalului.\n\n5. Anulare și protecția datelor\nCondițiile de anulare și prelucrarea datelor cu caracter personal respectă legislația aplicabilă din România și nota de informare acceptată la semnare.'),
    ('en'::locale, E'ARTIST BOOKING AGREEMENT — REFERENCE {{reference}}\n\n1. Parties and scope\nThis agreement records the booking of an artistic performance by {{artist_name}} for the client {{client_name}} ({{client_email}}, {{client_phone}}).\n\n2. Event details\nEvent type: {{event_type}}\nCity: {{location_city}}\nVenue / address: {{event_venue}}\nBooked schedule (Romania time, Europe/Bucharest):\n{{event_schedule}}\n\n3. Billing details\nBilling entity: {{billing_name}}\nTax ID / CUI: {{billing_cui}}\nBilling address: {{billing_address}}\n\n4. Deposit (avans) and confirmation\n{{avans_summary}}\nThe booking becomes confirmed once the deposit is received and recorded within the stated hold deadline. If the deadline lapses, the hold expires automatically and the interval is released.\n\n5. Cancellation and data protection\nCancellation terms and personal data processing follow applicable Romanian law and the privacy notice acknowledged at signing.')
)
INSERT INTO contract_templates (key, locale, version, body, field_schema, status, approved_at, content_hash)
SELECT
  'standard-booking',
  t.locale,
  1,
  t.body,
  s.field_schema,
  'published',
  now(),
  encode(sha256(convert_to(t.body || s.field_schema::text, 'UTF8')), 'hex')
FROM templates t CROSS JOIN schema_doc s
ON CONFLICT (key, locale, version) DO NOTHING;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bookings_artist_status_idx" ON "bookings" USING btree ("artist_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bookings_client_email_status_idx" ON "bookings" USING btree ("client_email", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "holds_active_expires_idx" ON "holds" USING btree ("expires_at") WHERE "holds"."released_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contracts_booking_idx" ON "contracts" USING btree ("booking_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_booking_idx" ON "payments" USING btree ("booking_id");
