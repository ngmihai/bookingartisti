import { z } from "zod";
import { localDemo } from "../config";
import { fold } from "../../search-schema";
import { artistTypes } from "../../artist-schema";
import cities from "../../../config/romanian-cities.json";

const choice = z.strictObject({
  genre: z.string().nullable(),
  eventType: z.string().nullable(),
  city: z.string().nullable(),
  date: z.string().nullable(),
});
type Vocabulary = { genres: string[]; events: string[]; today: string };
export interface IntentProvider {
  extract(text: string, vocabulary: Vocabulary): Promise<z.output<typeof choice>>;
}

export function askEnabled() {
  if (process.env.AI_ASK_ENABLED !== "true") return false;
  if (localDemo() && process.env.ASK_DEMO === "true") return true;
  try {
    return Boolean(
      process.env.ASK_API_KEY &&
      process.env.ASK_MODEL &&
      new URL(process.env.ASK_ENDPOINT ?? "").protocol === "https:",
    );
  } catch {
    return false;
  }
}

// No arbitrary prompt, contact information, transcript or DB record goes to a model.
export function musicWords(message: string, genres: string[]) {
  const allowed = new Set(
    fold(
      [
        ...cities,
        ...genres,
        "cluj bucharest dj live formatie trupa cover band solo solist solista vocalist instrumentalist ensemble ansamblu",
        "nunta wedding private party petrecere privata botez baptism christening corporate concert festival muzica populara dance dans rock pop",
        "manele manea lautareasca lautari etno balcanic balkan hip hop trap rnb soul latino reggaeton house afro blues funk acoustic acustic lounge retro nostalgia",
        "vreau caut pentru in la pe cu fara sau nu and for want looking a an on at no without or",
        "maine azi today tomorrow sambata duminica saturday sunday next weekend",
        "ianuarie februarie martie aprilie mai iunie iulie august septembrie octombrie noiembrie decembrie january february march april may june july september october november december",
      ].join(" "),
    ).split(/[\s-]+/),
  );
  return (fold(message).match(/[a-z]+|\b\d{4}-\d{2}-\d{2}\b|\b(?:[1-9]|[12]\d|3[01]|20\d\d)\b/g) ?? [])
    .filter((w) => allowed.has(w) || /^\d/.test(w))
    .join(" ")
    .slice(0, 400);
}

const demo: IntentProvider = {
  async extract(text, { genres }) {
    const has = (word: string) => ` ${text} `.includes(` ${fold(word).replaceAll("-", " ")} `);
    const city = cities.find(has) ?? (has("cluj") ? "Cluj-Napoca" : has("bucharest") ? "București" : null);
    const genre =
      genres.find(has) ??
      (has("dj")
        ? "type-dj"
        : has("cover")
          ? "type-cover_band"
          : has("formatie") || has("band")
            ? "type-live_band"
            : null);
    const eventType =
      has("wedding") || has("nunta")
        ? "wedding"
        : has("botez") || has("christening")
          ? "baptism"
          : has("corporate")
            ? "corporate"
            : has("party") || has("petrecere")
              ? "private_party"
              : null;
    return { genre, eventType, city, date: text.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null };
  },
};

const remote: IntentProvider = {
  async extract(text, { genres, events, today }) {
    const system = `Extract music search intent for Romania as JSON. Today ${today}. Use null for missing or ambiguous values. Keys: genre (one of ${[...genres, ...artistTypes.map((t) => "type-" + t)]}), eventType (one of ${events}), city (Romanian spelling), date (YYYY-MM-DD).`;
    if (Buffer.byteLength(system + text) > 1250) throw new Error("Budget");
    const response = await fetch(process.env.ASK_ENDPOINT!, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.ASK_API_KEY}` },
      body: JSON.stringify({
        model: process.env.ASK_MODEL,
        max_tokens: 250,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: text },
        ],
      }),
    });
    if (!response.ok) throw new Error("Provider unavailable");
    const content = (await response.json()).choices[0].message.content;
    return choice.parse(JSON.parse(content));
  },
};

export function provider() {
  return localDemo() && process.env.ASK_DEMO === "true" ? demo : remote;
}
