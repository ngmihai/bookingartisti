import { readFile } from "node:fs/promises";
import path from "node:path";
import { getTranslations } from "next-intl/server";
import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { parseShortlistSlugs } from "@/search-schema";
import { loadPublicPhoto, loadPublicProfile } from "@/server/catalogue";
import { getDb } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cachedFonts: { regular: Buffer; bold: Buffer } | null = null;

async function getFonts() {
  if (cachedFonts) return cachedFonts;
  const base = path.join(process.cwd(), "node_modules/dejavu-fonts-ttf/ttf");
  const [regular, bold] = await Promise.all([
    readFile(path.join(base, "DejaVuSans.ttf")),
    readFile(path.join(base, "DejaVuSans-Bold.ttf")),
  ]);
  cachedFonts = { regular, bold };
  return cachedFonts;
}

const PALETTES = ["#153d42", "#d74921", "#583454"];

function initialsOf(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "BA"
  );
}

const TYPE_LABELS: Record<"ro" | "en", Record<string, string>> = {
  ro: {
    dj: "DJ",
    live_band: "Formație live",
    cover_band: "Trupă de coveruri",
    solo_vocalist: "Solist vocal",
    instrumentalist: "Instrumentist",
    ensemble: "Ansamblu muzical",
  },
  en: {
    dj: "DJ",
    live_band: "Live band",
    cover_band: "Cover band",
    solo_vocalist: "Solo vocalist",
    instrumentalist: "Instrumentalist",
    ensemble: "Musical ensemble",
  },
};

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const locale: "ro" | "en" = searchParams.get("locale") === "en" ? "en" : "ro";
  const slug = searchParams.get("slug")?.trim() ?? "";
  const shortlistParam = searchParams.get("shortlist")?.trim() ?? "";
  const fonts = await getFonts();
  const db = getDb();

  let badge = locale === "en" ? "BookingArtisti · Romania" : "BookingArtisti · România";
  let title = locale === "en" ? "Find your artist." : "Găsește artistul potrivit.";
  let subtitle =
    locale === "en"
      ? "From the first song to the last dance. See live availability and book directly."
      : "De la prima piesă la ultimul dans. Vezi când e liber și trimite o cerere.";
  let chips: string[] = [];
  let accentColor = "#ff633a";
  let monogram = "BA";
  let photoDataUri: string | null = null;

  if (slug && /^[a-z0-9-]+$/.test(slug)) {
    const artist = await loadPublicProfile(db, slug, locale);
    if (artist) {
      const typeLabel = artist.artistType ? TYPE_LABELS[locale][artist.artistType] : null;
      badge = [typeLabel, artist.baseCity].filter(Boolean).join(" · ") || badge;
      title = artist.displayName;
      subtitle =
        artist.tagline ||
        artist.bio ||
        (locale === "en"
          ? "Check live availability and send your inquiry."
          : "Verifică disponibilitatea și trimite o solicitare.");
      chips = artist.genres.slice(0, 4).map((g) => g.label);
      accentColor = PALETTES[artist.displayName.charCodeAt(0) % 3] ?? "#d74921";
      monogram = initialsOf(artist.displayName);
      if (artist.photoId) {
        const photoBuf = await loadPublicPhoto(db, artist.photoId);
        if (photoBuf) {
          const png = await sharp(photoBuf).resize(340, 340, { fit: "cover" }).png().toBuffer();
          photoDataUri = `data:image/png;base64,${png.toString("base64")}`;
        }
      }
    }
  } else if (shortlistParam) {
    const slugs = parseShortlistSlugs(shortlistParam);
    if (slugs.length > 0) {
      const sl = await getTranslations({locale, namespace: "Shortlist"});
      badge = "BookingArtisti";
      title = sl("count", { count: slugs.length });
      subtitle = sl("preview");
      monogram = String(slugs.length);
    }
  }

  const image = new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          backgroundColor: "#161615",
          color: "#faf9f3",
          padding: "64px 72px",
          fontFamily: "DejaVu Sans",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            width: "700px",
            height: "470px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "14px",
                height: "14px",
                borderRadius: "999px",
                backgroundColor: "#ff633a",
              }}
            />
            <span style={{ fontSize: "24px", fontWeight: 700, color: "#faf9f3" }}>
              BookingArtisti
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            <span
              style={{
                fontSize: "24px",
                fontWeight: 700,
                color: "#ff633a",
              }}
            >
              {badge}
            </span>
            <span
              style={{
                fontSize: title.length > 26 ? "56px" : "70px",
                fontWeight: 700,
                lineHeight: 1.06,
                letterSpacing: "-0.02em",
                color: "#faf9f3",
              }}
            >
              {title}
            </span>
            <span
              style={{
                fontSize: "25px",
                lineHeight: 1.4,
                color: "#b6b6ae",
                maxWidth: "660px",
              }}
            >
              {subtitle.length > 135 ? `${subtitle.slice(0, 132)}...` : subtitle}
            </span>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "12px" }}>
            {chips.length > 0 ? (
              chips.map((chip) => (
                <div
                  key={chip}
                  style={{
                    display: "flex",
                    padding: "10px 20px",
                    borderRadius: "999px",
                    backgroundColor: "#242422",
                    border: "1px solid #3c3c38",
                    fontSize: "20px",
                    fontWeight: 700,
                    color: "#faf9f3",
                  }}
                >
                  {chip}
                </div>
              ))
            ) : (
              <div
                style={{
                  display: "flex",
                  padding: "10px 20px",
                  borderRadius: "999px",
                  backgroundColor: "#242422",
                  border: "1px solid #3c3c38",
                  fontSize: "20px",
                  fontWeight: 700,
                  color: "#faf9f3",
                }}
              >
                bookingartisti.com
              </div>
            )}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: "340px",
            height: "340px",
            borderRadius: photoDataUri ? "36px" : "999px",
            overflow: "hidden",
            backgroundColor: accentColor,
            border: "4px solid #2b2b29",
            color: "#fff4d8",
            fontSize: "124px",
            fontWeight: 700,
          }}
        >
          {photoDataUri ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photoDataUri}
              alt={title}
              width={340}
              height={340}
              style={{ width: "340px", height: "340px", objectFit: "cover" }}
            />
          ) : (
            monogram
          )}
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "DejaVu Sans", data: fonts.regular, weight: 400, style: "normal" },
        { name: "DejaVu Sans", data: fonts.bold, weight: 700, style: "normal" },
      ],
    },
  );

  image.headers.set(
    "Cache-Control",
    "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
  );
  return image;
}
