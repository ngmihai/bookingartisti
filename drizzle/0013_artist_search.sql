CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TABLE "artist_search_documents" (
	"artist_id" uuid NOT NULL,
	"locale" "locale" NOT NULL,
	"normalized_name" text NOT NULL,
	"normalized_city" text NOT NULL,
	"normalized_text" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artist_search_documents_artist_id_locale_pk" PRIMARY KEY("artist_id","locale")
);
--> statement-breakpoint
ALTER TABLE "artist_search_documents" ADD CONSTRAINT "artist_search_documents_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "search_text" ON "artist_search_documents" USING gin ("normalized_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "search_city" ON "artist_search_documents" USING btree ("locale","normalized_city");--> statement-breakpoint
CREATE INDEX "search_name" ON "artist_search_documents" USING btree ("locale","normalized_name" text_pattern_ops);
--> statement-breakpoint
CREATE FUNCTION ba_fold(s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT translate(lower(coalesce(s,'')),'ăâîșşțţ','aaisstt')
$$;
--> statement-breakpoint
CREATE FUNCTION ba_reindex(target uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO artist_search_documents
 SELECT a.id,l.lang,ba_fold(a.display_name),ba_fold(a.base_city),
 ba_fold(concat_ws(' ',a.display_name,coalesce(nullif(t.tagline,''),fallback.tagline),
 coalesce(nullif(t.bio,''),fallback.bio),replace(a.artist_type,'_',' '),
 CASE a.artist_type WHEN 'live_band' THEN 'formație trupă live' WHEN 'ensemble' THEN 'ansamblu'
 WHEN 'solo_vocalist' THEN 'solist solistă' WHEN 'cover_band' THEN 'trupă cover' END,
 (SELECT string_agg(g.key||' '||gt.label,' ') FROM artist_genres ag JOIN genres g ON g.id=ag.genre_id
 JOIN genre_translations gt ON gt.genre_id=g.id WHERE ag.artist_id=a.id))), now()
 FROM artists a CROSS JOIN unnest(enum_range(NULL::locale)) l(lang)
 LEFT JOIN artist_translations t ON t.artist_id=a.id AND t.locale=l.lang
 LEFT JOIN artist_translations fallback ON fallback.artist_id=a.id AND fallback.locale<>l.lang
 WHERE a.id=target ON CONFLICT(artist_id,locale) DO UPDATE SET
 normalized_name=excluded.normalized_name,normalized_city=excluded.normalized_city,
 normalized_text=excluded.normalized_text,updated_at=now()
$$;
--> statement-breakpoint
CREATE FUNCTION ba_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='artists' THEN PERFORM ba_reindex(NEW.id);
 ELSIF TG_TABLE_NAME='genre_translations' THEN
  PERFORM ba_reindex(artist_id) FROM artist_genres WHERE genre_id=coalesce(NEW.genre_id,OLD.genre_id);
 ELSE
  IF TG_OP<>'INSERT' THEN PERFORM ba_reindex(OLD.artist_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM ba_reindex(NEW.artist_id); END IF;
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER refresh_search AFTER INSERT OR UPDATE ON artists FOR EACH ROW EXECUTE FUNCTION ba_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_search AFTER INSERT OR UPDATE OR DELETE ON artist_translations FOR EACH ROW EXECUTE FUNCTION ba_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_search AFTER INSERT OR UPDATE OR DELETE ON artist_genres FOR EACH ROW EXECUTE FUNCTION ba_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_search AFTER INSERT OR UPDATE OR DELETE ON genre_translations FOR EACH ROW EXECUTE FUNCTION ba_refresh();
--> statement-breakpoint
SELECT ba_reindex(id) FROM artists;
