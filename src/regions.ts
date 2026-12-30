import { allCountries } from "country-region-data";

// Keep Romanian spelling (including diacritics) and the municipality of București.
export const counties = [
  "Alba",
  "Arad",
  "Argeș",
  "Bacău",
  "Bihor",
  "Bistrița-Năsăud",
  "Botoșani",
  "Brașov",
  "Brăila",
  "București",
  "Buzău",
  "Caraș-Severin",
  "Călărași",
  "Cluj",
  "Constanța",
  "Covasna",
  "Dâmbovița",
  "Dolj",
  "Galați",
  "Giurgiu",
  "Gorj",
  "Harghita",
  "Hunedoara",
  "Ialomița",
  "Iași",
  "Ilfov",
  "Maramureș",
  "Mehedinți",
  "Mureș",
  "Neamț",
  "Olt",
  "Prahova",
  "Sălaj",
  "Satu Mare",
  "Sibiu",
  "Suceava",
  "Teleorman",
  "Timiș",
  "Tulcea",
  "Vâlcea",
  "Vaslui",
  "Vrancea",
] as const;

const regions = new Map<string, readonly string[]>(
  allCountries.map(([, code, subdivisions]) => [code, subdivisions.map(([name]) => name)]),
);
regions.set("RO", counties);

export function regionsIn(country: string) {
  return regions.get(country) ?? [];
}

export function countryOptions(locale: string) {
  const names = new Intl.DisplayNames(locale, { type: "region" });
  const collator = new Intl.Collator(locale);
  return Array.from(regions.keys(), (value) => ({ value, label: names.of(value) ?? value })).sort((a, b) =>
    a.value === "RO" ? -1 : b.value === "RO" ? 1 : collator.compare(a.label, b.label),
  );
}

export type Area = { country?: string; county?: string };

export function areaName({ country, county }: Area, locale: string) {
  const nation = country && new Intl.DisplayNames(locale, { type: "region" }).of(country);
  const region = county === "București" && locale === "en" ? "Bucharest" : county;
  return [region, nation].filter(Boolean).join(", ");
}
