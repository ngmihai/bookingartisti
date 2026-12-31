import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import sharp from "sharp";
import {
  artistEventTypes,
  artistGenres,
  artistLinks,
  artistMedia,
  artists,
  artistSettings,
  artistTranslations,
  availabilityRules,
  bookings,
  bookingSlots,
  eventTypes,
  genres,
  holds,
  users,
} from "../src/server/db/schema";
import { databaseTask } from "./database-task";

type SeedLink = { kind: typeof artistLinks.$inferInsert.kind; label?: string; url: string };

type SeedScheduleRule = {
  id: string;
  weekday: number;
  windowStart: string;
  windowEnd: string;
};

type SeedGallerySlot = {
  id: string;
  storageKey: string;
  altText: string;
  sort: number;
};

type SeedPerformer = {
  id: string;
  userId: string;
  slug: string;
  displayName: string;
  baseCity: string;
  artistType: typeof artists.$inferInsert.artistType;
  featuredRank: number;
  whatsappPhone: string;
  genreKeys: string[];
  eventKeys: string[];
  taglineRo: string;
  taglineEn: string;
  bioRo: string;
  bioEn: string;
  seoTitleRo?: string;
  seoTitleEn?: string;
  seoDescriptionRo?: string;
  seoDescriptionEn?: string;
  previewId: string;
  previewKey: string;
  chords: number[][];
  folkDemo?: boolean;
  links: SeedLink[];
  scheduleRules?: SeedScheduleRule[];
  profilePhoto?: { id: string; storageKey: string; altText: string };
  galleryPhotos?: SeedGallerySlot[];
};

const adminId = "00000000-0000-4000-8000-000000000001";
const georgianaId = "00000000-0000-4000-8000-000000000020";

const performers: SeedPerformer[] = [
  {
    id: georgianaId,
    userId: "00000000-0000-4000-8000-000000000010",
    slug: "georgiana-lobont",
    displayName: "Georgiana Lobonț",
    baseCity: "Cluj-Napoca",
    artistType: "solo_vocalist",
    featuredRank: 1,
    whatsappPhone: "+40700000010",
    genreKeys: ["traditional", "party", "etno"],
    eventKeys: ["wedding", "baptism", "private_party", "festival", "concert", "corporate"],
    taglineRo:
      "Muzică populară, de petrecere și show live cu formația pentru nunți, botezuri și evenimente memorabile.",
    taglineEn:
      "Romanian folk, party music and full live band show for weddings, christenings and unforgettable celebrations.",
    bioRo:
      "Născută în Gherla și formată la Cluj-Napoca, Georgiana Lobonț este una dintre cele mai îndrăgite interprete de muzică populară și de petrecere din România. După debutul la Tezaur Folcloric și lansarea unor piese devenite repere de petrecere precum „Vin nuntașii după mine”, „Jupâneasa” și „Numele tău”, artista aduce pe scenă energie autentică, costum tradițional și un repertoriu adaptat fiecărui moment al serii, alături de orchestra sa live.",
    bioEn:
      "Born in Gherla and trained in Cluj-Napoca, Georgiana Lobonț is one of Romania's most beloved folk and party vocalists. Known for signature wedding and celebration hits including 'Vin nuntașii după mine', 'Jupâneasa' and 'Numele tău', she performs alongside her full live band across Romania and the diaspora, tailoring sets from traditional Transylvanian folklore to modern dance-floor medleys.",
    seoTitleRo: "Georgiana Lobonț — Rezervări și disponibilitate live | BookingArtisti",
    seoTitleEn: "Georgiana Lobonț — Live availability & booking | BookingArtisti",
    seoDescriptionRo:
      "Verifică disponibilitatea live pentru Georgiana Lobonț și formația sa. Muzică populară și de petrecere pentru nunți, botezuri și evenimente private.",
    seoDescriptionEn:
      "Check live calendar availability for Georgiana Lobonț and her band. Romanian folk and party music for weddings, christenings and private events.",
    previewId: "00000000-0000-4000-8000-000000000110",
    previewKey: "00000000-0000-4000-8000-000000000110.wav",
    chords: [],
    folkDemo: true,
    profilePhoto: {
      id: "00000000-0000-4000-8000-000000000200",
      storageKey: "00000000-0000-4000-8000-000000000200.webp",
      altText: "Georgiana Lobonț — portret oficial",
    },
    galleryPhotos: [
      {
        id: "00000000-0000-4000-8000-000000000201",
        storageKey: "00000000-0000-4000-8000-000000000201.webp",
        altText: "Georgiana Lobonț — recital live cu orchestra",
        sort: 0,
      },
      {
        id: "00000000-0000-4000-8000-000000000202",
        storageKey: "00000000-0000-4000-8000-000000000202.webp",
        altText: "Georgiana Lobonț — port popular și moment folcloric",
        sort: 1,
      },
      {
        id: "00000000-0000-4000-8000-000000000203",
        storageKey: "00000000-0000-4000-8000-000000000203.webp",
        altText: "Georgiana Lobonț — atmosferă de petrecere și eveniment live",
        sort: 2,
      },
    ],
    links: [
      { kind: "youtube", url: "https://www.youtube.com/@GeorgianaLobont" },
      { kind: "instagram", url: "https://www.instagram.com/georgianalobont" },
      { kind: "tiktok", url: "https://www.tiktok.com/@georgianalobont" },
      { kind: "facebook", url: "https://www.facebook.com/georgianalobont" },
      { kind: "spotify", url: "https://open.spotify.com/artist/1FHKBoPii3GZjpukDoDs3W" },
      { kind: "apple_music", url: "https://music.apple.com/ro/artist/georgiana-lobont/1482181807" },
      { kind: "website", url: "https://www.georgianalobont.ro" },
    ],
    scheduleRules: [
      { id: "00000000-0000-4000-8000-000000000305", weekday: 5, windowStart: "17:00", windowEnd: "03:00" },
      { id: "00000000-0000-4000-8000-000000000306", weekday: 6, windowStart: "15:00", windowEnd: "03:00" },
      { id: "00000000-0000-4000-8000-000000000307", weekday: 7, windowStart: "15:00", windowEnd: "23:00" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000011",
    userId: "00000000-0000-4000-8000-000000000002",
    slug: "demo-orbita",
    displayName: "Orbita Demo",
    baseCity: "Cluj-Napoca",
    artistType: "live_band",
    featuredRank: 2,
    whatsappPhone: "+40700000011",
    genreKeys: ["jazz"],
    eventKeys: ["wedding"],
    taglineRo: "Cvartet live pentru serile care rămân în memorie.",
    taglineEn: "Live quartet for evenings worth remembering.",
    bioRo: "Muzică pentru serile lungi.",
    bioEn: "Music for long evenings.",
    previewId: "00000000-0000-4000-8000-000000000111",
    previewKey: "00000000-0000-4000-8000-000000000111.wav",
    chords: [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [293.66, 349.23, 440.0, 523.25], // Dm7
    ],
    links: [
      { kind: "instagram", url: "https://instagram.com/orbita.demo" },
      { kind: "spotify", url: "https://open.spotify.com/artist/orbita-demo" },
      { kind: "youtube", url: "https://youtube.com/@orbita-demo" },
      { kind: "tiktok", url: "https://tiktok.com/@orbita.demo" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000012",
    userId: "00000000-0000-4000-8000-000000000003",
    slug: "demo-ecou",
    displayName: "Ecou Demo",
    baseCity: "Iași",
    artistType: "solo_vocalist",
    featuredRank: 3,
    whatsappPhone: "+40700000012",
    genreKeys: ["folk", "acoustic"],
    eventKeys: ["baptism"],
    taglineRo: "Voce și chitară pentru evenimente intime.",
    taglineEn: "Voice and guitar for intimate gatherings.",
    bioRo: "Cântece pentru curți și săli mici.",
    bioEn: "Songs for courtyards and small halls.",
    previewId: "00000000-0000-4000-8000-000000000112",
    previewKey: "00000000-0000-4000-8000-000000000112.wav",
    chords: [
      [220.0, 261.63, 329.63, 392.0], // Am7
      [174.61, 220.0, 261.63, 349.23], // Fmaj7
    ],
    links: [
      { kind: "instagram", url: "https://instagram.com/ecou.demo" },
      { kind: "facebook", url: "https://facebook.com/ecoudemo" },
      { kind: "apple_music", url: "https://music.apple.com/artist/ecou-demo" },
      { kind: "soundcloud", url: "https://soundcloud.com/ecou-demo" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000013",
    userId: "00000000-0000-4000-8000-000000000004",
    slug: "demo-nova",
    displayName: "DJ Nova Demo",
    baseCity: "București",
    artistType: "dj",
    featuredRank: 4,
    whatsappPhone: "+40700000013",
    genreKeys: ["house", "dance", "party"],
    eventKeys: ["private_party", "corporate"],
    taglineRo: "Seturi house & party până în zori.",
    taglineEn: "House & party sets until sunrise.",
    bioRo: "Mixuri energice de afro house, dance și hituri de petrecere pentru nunți moderne și evenimente corporate.",
    bioEn: "High-energy afro house, dance and party sets tailored for modern weddings and corporate nights.",
    previewId: "00000000-0000-4000-8000-000000000113",
    previewKey: "00000000-0000-4000-8000-000000000113.wav",
    chords: [
      [196.0, 246.94, 293.66, 369.99], // Gmaj7
      [220.0, 277.18, 329.63, 415.3], // Amaj7
    ],
    links: [
      { kind: "instagram", url: "https://instagram.com/djnova.demo" },
      { kind: "tiktok", url: "https://tiktok.com/@djnova.demo" },
      { kind: "soundcloud", url: "https://soundcloud.com/djnova-demo" },
      { kind: "other", label: "Mixcloud", url: "https://mixcloud.com/djnova-demo" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000014",
    userId: "00000000-0000-4000-8000-000000000005",
    slug: "demo-meridian",
    displayName: "Meridian Demo",
    baseCity: "București",
    artistType: "cover_band",
    featuredRank: 5,
    whatsappPhone: "+40700000014",
    genreKeys: ["party", "pop", "retro"],
    eventKeys: ["wedding", "corporate"],
    taglineRo: "Hituri live și energie pentru ringul de dans.",
    taglineEn: "Live hits and dance-floor energy.",
    bioRo: "Formație de coveruri cu repertoriu pop, retro și muzică de petrecere, gata să țină ringul plin toată noaptea.",
    bioEn: "Cover band bringing pop, retro classics and party anthems to keep the dance floor packed all night.",
    previewId: "00000000-0000-4000-8000-000000000114",
    previewKey: "00000000-0000-4000-8000-000000000114.wav",
    chords: [
      [246.94, 293.66, 369.99, 440.0], // Bm7
      [196.0, 246.94, 293.66, 392.0], // G
    ],
    links: [
      { kind: "instagram", url: "https://instagram.com/meridian.demo" },
      { kind: "facebook", url: "https://facebook.com/meridiandemo" },
      { kind: "youtube", url: "https://youtube.com/@meridian-demo" },
      { kind: "website", url: "https://meridian-demo.example" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000015",
    userId: "00000000-0000-4000-8000-000000000006",
    slug: "demo-carpati",
    displayName: "Taraful Carpați Demo",
    baseCity: "Brașov",
    artistType: "ensemble",
    featuredRank: 6,
    whatsappPhone: "+40700000015",
    genreKeys: ["lautareasca", "traditional", "manele"],
    eventKeys: ["wedding", "private_party"],
    taglineRo: "Lăutărească, folclor și chef de nuntă.",
    taglineEn: "Lăutărească, folk roots and wedding spirit.",
    bioRo: "Ansamblu tradițional cu repertoriu bogat de muzică lăutărească, populară și momente de petrecere pentru nunți și botezuri.",
    bioEn: "Traditional ensemble performing lăutărească, Romanian folklore and lively party sets for weddings and celebrations.",
    previewId: "00000000-0000-4000-8000-000000000115",
    previewKey: "00000000-0000-4000-8000-000000000115.wav",
    chords: [
      [293.66, 349.23, 440.0, 523.25], // Dm7
      [261.63, 329.63, 392.0, 466.16], // C7
    ],
    links: [
      { kind: "instagram", url: "https://instagram.com/carpati.demo" },
      { kind: "tiktok", url: "https://tiktok.com/@carpati.demo" },
      { kind: "facebook", url: "https://facebook.com/carpatidemo" },
      { kind: "threads", url: "https://threads.net/@carpati.demo" },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000016",
    userId: "00000000-0000-4000-8000-000000000007",
    slug: "demo-ritm",
    displayName: "Ritm Balcanic Demo",
    baseCity: "Timișoara",
    artistType: "instrumentalist",
    featuredRank: 7,
    whatsappPhone: "+40700000016",
    genreKeys: ["manele", "etno", "party"],
    eventKeys: ["wedding", "baptism", "private_party"],
    taglineRo: "Show live de petrecere, manele și etno.",
    taglineEn: "Live party show with manele & Balkan grooves.",
    bioRo: "Saxofon și clape live pentru nunți, botezuri și petreceri unde se dansează de la primul acord.",
    bioEn: "Live sax and keys bringing manele, ethno and Balkan party energy from the very first chord.",
    previewId: "00000000-0000-4000-8000-000000000116",
    previewKey: "00000000-0000-4000-8000-000000000116.wav",
    chords: [
      [329.63, 392.0, 493.88, 587.33], // Em7
      [293.66, 369.99, 440.0, 523.25], // D7
    ],
    links: [
      { kind: "instagram", url: "https://instagram.com/ritmbalcanic.demo" },
      { kind: "tiktok", url: "https://tiktok.com/@ritmbalcanic.demo" },
      { kind: "youtube", url: "https://youtube.com/@ritmbalcanic-demo" },
      { kind: "x", url: "https://x.com/ritmbalcanic" },
    ],
  },
];

function wrapWavPcm16(samples: Float32Array, sampleRate: number): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    const val = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(val * 32767), 44 + i * 2);
  }
  return buffer;
}

function synthesizeWav(chords: number[][]): Buffer {
  const sampleRate = 11025;
  const durationSec = 4;
  const totalSamples = sampleRate * durationSec;
  const samples = new Float32Array(totalSamples);
  const chordLen = Math.floor(totalSamples / chords.length);
  for (let i = 0; i < totalSamples; i++) {
    const chordIdx = Math.min(chords.length - 1, Math.floor(i / chordLen));
    const localPos = (i % chordLen) / sampleRate;
    const localNorm = (i % chordLen) / chordLen;
    const env = Math.min(1, localPos * 12) * Math.max(0, 1 - localNorm * 0.65);
    const notes = chords[chordIdx];
    let sample = 0;
    for (const freq of notes) {
      sample += Math.sin(2 * Math.PI * freq * (i / sampleRate));
    }
    samples[i] = (sample / notes.length) * 0.35 * env;
  }
  return wrapWavPcm16(samples, sampleRate);
}

// Upbeat 6-second folk/hora-inspired melody in D minor / A Phrygian.
function synthesizeFolkHoraWav(): Buffer {
  const sampleRate = 11025;
  const durationSec = 6;
  const totalSamples = sampleRate * durationSec;
  const samples = new Float32Array(totalSamples);
  const bpm = 128;
  const beatSec = 60 / bpm;

  // Lead melody (freq Hz, duration in beats)
  const melody: Array<[number, number]> = [
    [587.33, 0.5], [659.25, 0.5], [698.46, 0.5], [783.99, 0.5],
    [880.0, 1.0], [783.99, 0.5], [698.46, 0.5],
    [659.25, 0.5], [698.46, 0.5], [587.33, 1.0],
    [554.37, 0.5], [587.33, 0.5], [659.25, 1.0],
    [440.0, 0.5], [554.37, 0.5], [587.33, 0.5], [698.46, 0.5],
    [659.25, 0.5], [587.33, 0.5], [554.37, 0.5], [440.0, 0.5],
    [587.33, 0.5], [659.25, 0.5], [587.33, 1.0],
  ];

  // Build note start times
  const events: Array<{ start: number; end: number; freq: number }> = [];
  let cursor = 0;
  for (const [freq, beats] of melody) {
    const dur = beats * beatSec;
    events.push({ start: cursor, end: cursor + dur, freq });
    cursor += dur;
  }

  const bassPattern = [146.83, 146.83, 110.0, 110.0, 146.83, 174.61, 110.0, 146.83];

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const beatPos = (t / beatSec) % 1;
    const beatIdx = Math.floor(t / beatSec);

    // Rhythmic bass / cymbal-like pulse
    const bassFreq = bassPattern[beatIdx % bassPattern.length];
    const bassEnv = Math.max(0, 1 - beatPos * 2.1);
    const bass = (Math.sin(2 * Math.PI * bassFreq * t) + 0.35 * Math.sin(4 * Math.PI * bassFreq * t)) * 0.2 * bassEnv;

    // Off-beat chord stab (hora accompaniment)
    const offPos = ((t / beatSec) + 0.5) % 1;
    const stabEnv = Math.max(0, 1 - offPos * 5.2);
    const isDom = beatIdx % 4 === 2 || beatIdx % 4 === 3;
    const chord = isDom ? [220.0, 277.18, 329.63] : [293.66, 349.23, 440.0];
    let stab = 0;
    for (const f of chord) stab += Math.sin(2 * Math.PI * f * t);
    stab = (stab / chord.length) * 0.14 * stabEnv;

    // Bright reed/violin-like melody
    let lead = 0;
    const loopT = t % cursor;
    for (const ev of events) {
      if (loopT >= ev.start && loopT < ev.end) {
        const lt = loopT - ev.start;
        const norm = lt / (ev.end - ev.start);
        const env = Math.min(1, lt * 35) * Math.max(0, 1 - Math.pow(norm, 2.2) * 0.55);
        const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 6 * t);
        const f = ev.freq * vib;
        lead =
          (Math.sin(2 * Math.PI * f * t) +
            0.4 * Math.sin(4 * Math.PI * f * t) +
            0.18 * Math.sin(6 * Math.PI * f * t)) *
          0.16 *
          env;
        break;
      }
    }

    const masterFade = Math.min(1, t * 20) * Math.min(1, (durationSec - t) * 8);
    samples[i] = (bass + stab + lead) * masterFade;
  }

  return wrapWavPcm16(samples, sampleRate);
}

const UA = "BookingArtistiSeed/1.0 (https://bookingartisti.com)";

type ImageCandidate = { url: string; source: "wikimedia" | "site" | "youtube" };

function isUsableSiteImageUrl(url: string) {
  const lower = url.toLowerCase();
  if (!/^https?:\/\//i.test(url)) return false;
  if (!/\.(jpe?g|png|webp)(\?|$)/i.test(lower)) return false;
  if (/(logo|icon|favicon|sprite|placeholder|150x150|100x100|300x300|banner-text|svg|beauty2|subheader|sectionbg|\/2016\/|discount|cropped-|exe-2)/i.test(lower)) {
    return false;
  }
  return true;
}

async function discoverGeorgianaCandidates(): Promise<ImageCandidate[]> {
  const seen = new Set<string>();
  const out: ImageCandidate[] = [];
  const push = (url: string | undefined | null, source: ImageCandidate["source"]) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    const normalized = url.replace(/&amp;/g, "&");
    if (seen.has(normalized)) return;
    seen.add(normalized);
    out.push({ url: normalized, source });
  };

  // 1. Wikimedia Commons official portrait
  try {
    const wikiApi =
      "https://commons.wikimedia.org/w/api.php?action=query&titles=File:Georgiana_Lobon%C8%9B.jpg&prop=imageinfo&iiprop=url&iiurlwidth=1200&format=json";
    const res = await fetch(wikiApi, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const json = (await res.json()) as {
        query?: { pages?: Record<string, { imageinfo?: Array<{ thumburl?: string; url?: string }> }> };
      };
      for (const page of Object.values(json.query?.pages ?? {})) {
        const info = page.imageinfo?.[0];
        push(info?.thumburl ?? info?.url, "wikimedia");
      }
    }
  } catch {
    // Network unavailable or Wikimedia rate-limited
  }

  // 2. Official website georgianalobont.ro — curated distinct high-res portrait & folk photography
  push("https://www.georgianalobont.ro/wp-content/uploads/2022/08/gl-home3.png", "site");
  push("https://www.georgianalobont.ro/wp-content/uploads/2022/08/gl-home1.png", "site");
  push("https://georgianalobont.ro/wp-content/uploads/2020/04/gl-biografie-scaled.jpg", "site");
  for (const pageUrl of ["https://www.georgianalobont.ro/", "https://www.georgianalobont.ro/biografie/"]) {
    try {
      const res = await fetch(pageUrl, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const ogMatch = html.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
        ?? html.match(/content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
      if (ogMatch?.[1] && isUsableSiteImageUrl(ogMatch[1])) push(ogMatch[1], "site");

      const wpMatches = html.match(/https?:\/\/(?:www\.)?georgianalobont\.ro\/wp-content\/uploads\/[^"'()\s>]+/gi) ?? [];
      for (const url of wpMatches) {
        if (isUsableSiteImageUrl(url)) push(url, "site");
      }
    } catch {
      // Site fetch failed
    }
  }

  // 3. Official @GeorgianaLobont YouTube channel thumbnails
  try {
    const res = await fetch("https://www.youtube.com/@GeorgianaLobont/videos", {
      headers: { "User-Agent": UA, "Accept-Language": "ro,en;q=0.8" },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const html = await res.text();
      const videoIds = new Set<string>();
      for (const m of html.matchAll(/"videoId":"([A-Za-z0-9_-]{11})"/g)) {
        videoIds.add(m[1]);
        if (videoIds.size >= 8) break;
      }
      for (const vid of videoIds) {
        push(`https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`, "youtube");
        push(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, "youtube");
      }
    }
  } catch {
    // YouTube fetch failed
  }

  return out;
}

async function createFallbackWebp(width: number, height: number, title: string, subtitle: string, hue: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${hue}"/>
        <stop offset="100%" stop-color="#161615"/>
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <circle cx="${width * 0.78}" cy="${height * 0.3}" r="${Math.min(width, height) * 0.42}" fill="#fa5023" fill-opacity="0.16"/>
    <circle cx="${width * 0.2}" cy="${height * 0.85}" r="${Math.min(width, height) * 0.35}" fill="#faf9f3" fill-opacity="0.06"/>
    <text x="50%" y="48%" dominant-baseline="middle" text-anchor="middle" fill="#faf9f3" font-family="DejaVu Sans, Arial, sans-serif" font-size="${Math.round(width * 0.08)}" font-weight="700">${title}</text>
    <text x="50%" y="58%" dominant-baseline="middle" text-anchor="middle" fill="#e5e4dc" font-family="DejaVu Sans, Arial, sans-serif" font-size="${Math.round(width * 0.03)}">${subtitle}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 85 }).toBuffer();
}

type DownloadedImage = {
  source: ImageCandidate["source"];
  url: string;
  buffer: Buffer;
  width: number;
  height: number;
};

async function prepareGeorgianaMedia(mediaDir: string, refresh: boolean) {
  const profileSlot = performers[0].profilePhoto!;
  const gallerySlots = performers[0].galleryPhotos!;
  const allSlots = [profileSlot, ...gallerySlots];

  if (!refresh) {
    let allCachedReal = true;
    for (const slot of allSlots) {
      const target = path.join(mediaDir, slot.storageKey);
      const offlineMarker = `${target}.offline`;
      if (!existsSync(target) || existsSync(offlineMarker)) {
        allCachedReal = false;
        break;
      }
      try {
        const meta = await sharp(await readFile(target)).metadata();
        if (!meta.width || !meta.height) {
          allCachedReal = false;
          break;
        }
      } catch {
        allCachedReal = false;
        break;
      }
    }
    if (allCachedReal) {
      return new Map<string, { width: number; height: number }>(
        await Promise.all(
          allSlots.map(async (slot) => {
            const meta = await sharp(await readFile(path.join(mediaDir, slot.storageKey))).metadata();
            return [slot.id, { width: meta.width ?? 1024, height: meta.height ?? 1024 }] as const;
          }),
        ),
      );
    }
  }

  const candidates = await discoverGeorgianaCandidates();
  const downloaded: DownloadedImage[] = [];
  const usedVideoIds = new Set<string>();

  for (const cand of candidates) {
    if (downloaded.length >= 10) break;
    // Don't download both maxresdefault and hqdefault for the same YouTube video
    const ytMatch = cand.url.match(/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\//);
    if (ytMatch && usedVideoIds.has(ytMatch[1])) continue;
    try {
      const res = await fetch(cand.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6000) });
      if (!res.ok) continue;
      const contentType = res.headers.get("content-type") ?? "";
      if (!contentType.startsWith("image/")) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 8_000) continue;
      const meta = await sharp(buf, { limitInputPixels: 25_000_000 }).metadata();
      if (!meta.width || !meta.height) continue;
      if (meta.width < 360 || meta.height < 260) continue;
      if (ytMatch) usedVideoIds.add(ytMatch[1]);
      downloaded.push({ source: cand.source, url: cand.url, buffer: buf, width: meta.width, height: meta.height });
    } catch {
      // Skip invalid or unreachable candidate
    }
  }

  // Pick portrait/square from Wikimedia or official site first for profile avatar
  const portraitRank = (img: DownloadedImage) => {
    const isPortraitish = img.height >= img.width * 0.85 ? 0 : 1;
    const sourceRank = img.source === "wikimedia" ? 0 : img.source === "site" ? 1 : 2;
    return sourceRank * 10 + isPortraitish;
  };
  const sortedForProfile = [...downloaded].sort((a, b) => portraitRank(a) - portraitRank(b));
  const pickedProfile = sortedForProfile[0] ?? null;
  const remaining = downloaded.filter((d) => d !== pickedProfile);
  // Prefer real site portraits/stage shots over YouTube thumbnails (which often have text overlays)
  remaining.sort((a, b) => {
    const sRank = (src: ImageCandidate["source"]) => (src === "site" ? 0 : src === "wikimedia" ? 1 : 2);
    const lRank = (img: DownloadedImage) => (img.width / img.height > 1.1 ? 0 : 1);
    return sRank(a.source) - sRank(b.source) || lRank(a) - lRank(b);
  });

  const dimensions = new Map<string, { width: number; height: number }>();

  const profilePath = path.join(mediaDir, profileSlot.storageKey);
  if (pickedProfile) {
    const out = await sharp(pickedProfile.buffer)
      .autoOrient()
      .resize(1024, 1024, { fit: "cover", position: "top" })
      .webp({ quality: 86 })
      .toBuffer();
    await writeFile(profilePath, out, { mode: 0o600 });
    await unlink(`${profilePath}.offline`).catch(() => {});
    dimensions.set(profileSlot.id, { width: 1024, height: 1024 });
    console.log(`Seeded Georgiana Lobonț profile photo from ${pickedProfile.source}: ${pickedProfile.url}`);
  } else {
    const fallback = await createFallbackWebp(1024, 1024, "GL", "Georgiana Lobonț · Cluj-Napoca", "#7c2d12");
    await writeFile(profilePath, fallback, { mode: 0o600 });
    await writeFile(`${profilePath}.offline`, "offline-fallback\n", { mode: 0o600 });
    dimensions.set(profileSlot.id, { width: 1024, height: 1024 });
    console.log("Used offline fallback for Georgiana Lobonț profile photo.");
  }

  const fallbackMeta = [
    { label: "Recital live cu orchestra", hue: "#451a03" },
    { label: "Port popular & folclor", hue: "#153d42" },
    { label: "Atmosferă de petrecere", hue: "#583454" },
  ];

  const remainingPool = [...remaining];
  for (let i = 0; i < gallerySlots.length; i++) {
    const slot = gallerySlots[i];
    const targetPath = path.join(mediaDir, slot.storageKey);
    let wrote = false;
    while (remainingPool.length > 0 && !wrote) {
      const chosen = remainingPool.shift()!;
      try {
        const out = await sharp(chosen.buffer)
          .autoOrient()
          .resize(1400, 1050, { fit: "cover", position: "top" })
          .webp({ quality: 85 })
          .toBuffer();
        await writeFile(targetPath, out, { mode: 0o600 });
        await unlink(`${targetPath}.offline`).catch(() => {});
        dimensions.set(slot.id, { width: 1400, height: 1050 });
        console.log(`Seeded Georgiana Lobonț gallery #${i + 1} from ${chosen.source}: ${chosen.url}`);
        wrote = true;
      } catch {
        // Skip unreadable image and try next candidate.
      }
    }
    if (!wrote) {
      const fallback = await createFallbackWebp(
        1400,
        1050,
        "Georgiana Lobonț",
        fallbackMeta[i]?.label ?? "Live Show",
        fallbackMeta[i]?.hue ?? "#292524",
      );
      await writeFile(targetPath, fallback, { mode: 0o600 });
      await writeFile(`${targetPath}.offline`, "offline-fallback\n", { mode: 0o600 });
      dimensions.set(slot.id, { width: 1400, height: 1050 });
    }
  }

  return dimensions;
}

if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEMO_DATA !== "true") {
  throw new Error("Seeding requires ALLOW_DEMO_DATA=true on a development or test database.");
}

const refreshMedia = process.argv.includes("--refresh-media");

void databaseTask("Seed", async (db) => {
  const mediaDir = path.join(process.cwd(), ".local-media");
  await mkdir(mediaDir, { recursive: true, mode: 0o700 });

  for (const performer of performers) {
    const wav = performer.folkDemo ? synthesizeFolkHoraWav() : synthesizeWav(performer.chords);
    await writeFile(path.join(mediaDir, performer.previewKey), wav, { mode: 0o600 });
  }

  const photoDimensions = await prepareGeorgianaMedia(mediaDir, refreshMedia);

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: adminId, email: "admin@example.invalid", name: "Admin Demo", role: "admin", status: "active", emailVerified: true,
    }).onConflictDoUpdate({
      target: users.id,
      set: { emailVerified: true },
    });

    const seededIds = performers.map((p) => p.id);
    await tx.delete(artistLinks).where(inArray(artistLinks.artistId, seededIds));

    for (const performer of performers) {
      await tx.insert(users).values({
        id: performer.userId, name: performer.displayName, email: `${performer.slug}@example.invalid`,
        role: "artist", status: "active", emailVerified: true,
      }).onConflictDoUpdate({
        target: users.id,
        set: { name: performer.displayName, emailVerified: true },
      });
      await tx.insert(artists).values({
        id: performer.id, userId: performer.userId, slug: performer.slug,
        displayName: performer.displayName, baseCity: performer.baseCity,
        artistType: performer.artistType, featuredRank: performer.featuredRank,
        whatsappPhone: performer.whatsappPhone, createdBy: adminId, isPublic: true,
      }).onConflictDoUpdate({
        target: artists.id,
        set: {
          displayName: performer.displayName, baseCity: performer.baseCity,
          artistType: performer.artistType, featuredRank: performer.featuredRank,
          whatsappPhone: performer.whatsappPhone, isPublic: true,
        },
      });
      await tx.insert(artistSettings).values({ artistId: performer.id }).onConflictDoNothing();

      await tx.insert(artistMedia).values({
        id: performer.previewId,
        artistId: performer.id,
        kind: "audio_preview",
        storageKey: performer.previewKey,
        mimeType: "audio/wav",
        isPublic: true,
        sort: 0,
      }).onConflictDoUpdate({
        target: artistMedia.id,
        set: {
          kind: "audio_preview",
          storageKey: performer.previewKey,
          mimeType: "audio/wav",
          isPublic: true,
        },
      });

      if (performer.profilePhoto) {
        const dims = photoDimensions.get(performer.profilePhoto.id) ?? { width: 1024, height: 1024 };
        await tx.insert(artistMedia).values({
          id: performer.profilePhoto.id,
          artistId: performer.id,
          kind: "profile",
          storageKey: performer.profilePhoto.storageKey,
          mimeType: "image/webp",
          width: dims.width,
          height: dims.height,
          altText: performer.profilePhoto.altText,
          isPublic: true,
          sort: 0,
        }).onConflictDoUpdate({
          target: artistMedia.id,
          set: {
            kind: "profile",
            storageKey: performer.profilePhoto.storageKey,
            mimeType: "image/webp",
            width: dims.width,
            height: dims.height,
            altText: performer.profilePhoto.altText,
            isPublic: true,
          },
        });
        await tx.update(artists).set({ profileImageId: performer.profilePhoto.id }).where(eq(artists.id, performer.id));
      }

      if (performer.galleryPhotos) {
        for (const item of performer.galleryPhotos) {
          const dims = photoDimensions.get(item.id) ?? { width: 1400, height: 1050 };
          await tx.insert(artistMedia).values({
            id: item.id,
            artistId: performer.id,
            kind: "gallery",
            storageKey: item.storageKey,
            mimeType: "image/webp",
            width: dims.width,
            height: dims.height,
            altText: item.altText,
            isPublic: true,
            sort: item.sort,
          }).onConflictDoUpdate({
            target: artistMedia.id,
            set: {
              kind: "gallery",
              storageKey: item.storageKey,
              mimeType: "image/webp",
              width: dims.width,
              height: dims.height,
              altText: item.altText,
              isPublic: true,
              sort: item.sort,
            },
          });
        }
      }

      for (const [locale, bio, tagline, seoTitle, seoDescription] of [
        ["ro", performer.bioRo, performer.taglineRo, performer.seoTitleRo ?? null, performer.seoDescriptionRo ?? null],
        ["en", performer.bioEn, performer.taglineEn, performer.seoTitleEn ?? null, performer.seoDescriptionEn ?? null],
      ] as const) {
        await tx.insert(artistTranslations).values({
          artistId: performer.id, locale, bio, tagline, seoTitle, seoDescription,
        }).onConflictDoUpdate({
          target: [artistTranslations.artistId, artistTranslations.locale],
          set: { bio, tagline, seoTitle, seoDescription },
        });
      }

      if (performer.links.length > 0) {
        await tx.insert(artistLinks).values(
          performer.links.map((link, sort) => ({
            artistId: performer.id,
            kind: link.kind,
            label: link.label ?? null,
            url: link.url,
            sort,
          })),
        );
      }

      const eventRows = await tx
        .select({ id: eventTypes.id })
        .from(eventTypes)
        .where(inArray(eventTypes.key, performer.eventKeys));
      for (const event of eventRows) {
        await tx.insert(artistEventTypes).values({ artistId: performer.id, eventTypeId: event.id }).onConflictDoNothing();
      }
      const genreRows = await tx
        .select({ id: genres.id })
        .from(genres)
        .where(inArray(genres.key, performer.genreKeys));
      for (const genre of genreRows) {
        await tx.insert(artistGenres).values({ artistId: performer.id, genreId: genre.id }).onConflictDoNothing();
      }

      if (performer.scheduleRules?.length) {
        for (const rule of performer.scheduleRules) {
          await tx.insert(availabilityRules).values({
            id: rule.id,
            artistId: performer.id,
            weekday: rule.weekday,
            isAvailable: true,
            windowStart: rule.windowStart,
            windowEnd: rule.windowEnd,
          }).onConflictDoUpdate({
            target: availabilityRules.id,
            set: {
              weekday: rule.weekday,
              isAvailable: true,
              windowStart: rule.windowStart,
              windowEnd: rule.windowEnd,
            },
          });
        }
      } else {
        await tx.insert(availabilityRules).values({
          id: performer.id, artistId: performer.id, weekday: 6, isAvailable: true,
          windowStart: "16:00", windowEnd: "23:00",
        }).onConflictDoNothing();
      }
    }

    // Two upcoming weekends, built from Bucharest calendar dates, not elapsed hours.
    const today = sql`(now() AT TIME ZONE 'Europe/Bucharest')::date`;
    const saturday = sql`(${today} + 6 - extract(isodow FROM ${today})::int)`;

    const demoBookings = [
      // Georgiana Lobonț fixtures: partial Saturday (Cluj-Napoca) + full-day pending Sunday (Oradea)
      {
        artistId: georgianaId,
        reference: "GL-DEMO-PENDING",
        status: "inquiry" as const,
        days: 15, // Sunday
        city: "Oradea",
        startTime: "15:00",
        endTime: "23:00",
      },
      {
        artistId: georgianaId,
        reference: "GL-DEMO-PARTIAL",
        status: "confirmed" as const,
        days: 14, // Saturday
        city: "Cluj-Napoca",
        startTime: "18:00",
        endTime: "21:00",
      },
      // Orbita Demo fixtures preserved for existing DB & E2E tests
      {
        artistId: "00000000-0000-4000-8000-000000000011",
        reference: "DEMO-INQUIRY",
        status: "inquiry" as const,
        days: 21,
        city: "Brașov",
        startTime: "18:00",
        endTime: "20:00",
      },
      {
        artistId: "00000000-0000-4000-8000-000000000011",
        reference: "DEMO-LIVE",
        status: "confirmed" as const,
        days: 14,
        city: "Brașov",
        startTime: "18:00",
        endTime: "20:00",
      },
    ];

    for (const fixture of demoBookings) {
      const eventDate = sql`${saturday} + ${fixture.days}::int`;
      const timeline = {
        inquirySentAt: sql`now()`,
        artistConfirmedAt: fixture.status === "confirmed" ? sql`now()` : null,
      };
      const [booking] = await tx.insert(bookings).values({
        reference: fixture.reference,
        status: fixture.status,
        artistId: fixture.artistId,
        source: "admin",
        clientLocale: "ro",
        clientName: "Client Demo",
        clientEmail: "client@example.invalid",
        canonicalEmail: "client@example.invalid",
        clientPhone: "+40700000000",
        normalizedPhone: "+40700000000",
        locationCity: fixture.city,
        eventDate,
        ...timeline,
      }).onConflictDoUpdate({
        target: bookings.reference,
        set: { eventDate, locationCity: fixture.city, ...timeline },
        setWhere: and(eq(bookings.artistId, fixture.artistId), eq(bookings.status, fixture.status)),
      }).returning({ id: bookings.id, eventDate: bookings.eventDate });
      if (!booking) continue;

      const range = sql`tstzrange(
        (${booking.eventDate}::date + time ${sql.raw(`'${fixture.startTime}'`)}) AT TIME ZONE 'Europe/Bucharest',
        (${booking.eventDate}::date + time ${sql.raw(`'${fixture.endTime}'`)}) AT TIME ZONE 'Europe/Bucharest', '[)'
      )`;
      const slot = { eventDate: booking.eventDate, eventRange: range, blockedRange: range };
      const updated = await tx.update(bookingSlots).set(slot).where(eq(bookingSlots.bookingId, booking.id));
      if (!updated.count) {
        await tx.insert(bookingSlots).values({ bookingId: booking.id, artistId: fixture.artistId, status: fixture.status, ...slot });
      }
      if (fixture.status === "inquiry") {
        const expiresAt = sql`now() + (SELECT make_interval(hours => inquiry_hours) FROM global_settings)`;
        await tx.insert(holds).values({ bookingId: booking.id, kind: "inquiry", expiresAt }).onConflictDoUpdate({
          target: holds.bookingId, targetWhere: sql`${holds.releasedAt} IS NULL`, set: { expiresAt },
        });
      }
    }
  });
});
