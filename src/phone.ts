export type PhoneCountry = {
  iso: string;
  dialCode: string;
  flag: string;
  nameRo: string;
  nameEn: string;
  stripTrunkZero: boolean;
  example: string;
};

export const DEFAULT_PHONE_COUNTRY = "RO";

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: "RO", dialCode: "+40", flag: "🇷🇴", nameRo: "România", nameEn: "Romania", stripTrunkZero: true, example: "745 123 456" },
  { iso: "MD", dialCode: "+373", flag: "🇲🇩", nameRo: "Moldova", nameEn: "Moldova", stripTrunkZero: true, example: "69 123 456" },
  { iso: "GB", dialCode: "+44", flag: "🇬🇧", nameRo: "Regatul Unit", nameEn: "United Kingdom", stripTrunkZero: true, example: "7700 900123" },
  { iso: "DE", dialCode: "+49", flag: "🇩🇪", nameRo: "Germania", nameEn: "Germany", stripTrunkZero: true, example: "151 23456789" },
  { iso: "IT", dialCode: "+39", flag: "🇮🇹", nameRo: "Italia", nameEn: "Italy", stripTrunkZero: false, example: "333 123 4567" },
  { iso: "ES", dialCode: "+34", flag: "🇪🇸", nameRo: "Spania", nameEn: "Spain", stripTrunkZero: false, example: "612 34 56 78" },
  { iso: "FR", dialCode: "+33", flag: "🇫🇷", nameRo: "Franța", nameEn: "France", stripTrunkZero: true, example: "6 12 34 56 78" },
  { iso: "AT", dialCode: "+43", flag: "🇦🇹", nameRo: "Austria", nameEn: "Austria", stripTrunkZero: true, example: "664 1234567" },
  { iso: "BE", dialCode: "+32", flag: "🇧🇪", nameRo: "Belgia", nameEn: "Belgium", stripTrunkZero: true, example: "470 12 34 56" },
  { iso: "NL", dialCode: "+31", flag: "🇳🇱", nameRo: "Olanda", nameEn: "Netherlands", stripTrunkZero: true, example: "6 12345678" },
  { iso: "CH", dialCode: "+41", flag: "🇨🇭", nameRo: "Elveția", nameEn: "Switzerland", stripTrunkZero: true, example: "79 123 45 67" },
  { iso: "IE", dialCode: "+353", flag: "🇮🇪", nameRo: "Irlanda", nameEn: "Ireland", stripTrunkZero: true, example: "85 123 4567" },
  { iso: "PT", dialCode: "+351", flag: "🇵🇹", nameRo: "Portugalia", nameEn: "Portugal", stripTrunkZero: false, example: "912 345 678" },
  { iso: "SE", dialCode: "+46", flag: "🇸🇪", nameRo: "Suedia", nameEn: "Sweden", stripTrunkZero: true, example: "70 123 45 67" },
  { iso: "DK", dialCode: "+45", flag: "🇩🇰", nameRo: "Danemarca", nameEn: "Denmark", stripTrunkZero: false, example: "20 12 34 56" },
  { iso: "NO", dialCode: "+47", flag: "🇳🇴", nameRo: "Norvegia", nameEn: "Norway", stripTrunkZero: false, example: "412 34 567" },
  { iso: "GR", dialCode: "+30", flag: "🇬🇷", nameRo: "Grecia", nameEn: "Greece", stripTrunkZero: true, example: "691 234 5678" },
  { iso: "HU", dialCode: "+36", flag: "🇭🇺", nameRo: "Ungaria", nameEn: "Hungary", stripTrunkZero: true, example: "20 123 4567" },
  { iso: "BG", dialCode: "+359", flag: "🇧🇬", nameRo: "Bulgaria", nameEn: "Bulgaria", stripTrunkZero: true, example: "88 123 4567" },
  { iso: "PL", dialCode: "+48", flag: "🇵🇱", nameRo: "Polonia", nameEn: "Poland", stripTrunkZero: false, example: "512 345 678" },
  { iso: "CZ", dialCode: "+420", flag: "🇨🇿", nameRo: "Cehia", nameEn: "Czechia", stripTrunkZero: false, example: "601 123 456" },
  { iso: "SK", dialCode: "+421", flag: "🇸🇰", nameRo: "Slovacia", nameEn: "Slovakia", stripTrunkZero: false, example: "905 123 456" },
  { iso: "HR", dialCode: "+385", flag: "🇭🇷", nameRo: "Croația", nameEn: "Croatia", stripTrunkZero: true, example: "91 123 4567" },
  { iso: "RS", dialCode: "+381", flag: "🇷🇸", nameRo: "Serbia", nameEn: "Serbia", stripTrunkZero: true, example: "60 1234567" },
  { iso: "UA", dialCode: "+380", flag: "🇺🇦", nameRo: "Ucraina", nameEn: "Ukraine", stripTrunkZero: true, example: "50 123 4567" },
  { iso: "TR", dialCode: "+90", flag: "🇹🇷", nameRo: "Turcia", nameEn: "Turkey", stripTrunkZero: true, example: "532 123 4567" },
  { iso: "IL", dialCode: "+972", flag: "🇮🇱", nameRo: "Israel", nameEn: "Israel", stripTrunkZero: true, example: "50 123 4567" },
  { iso: "AE", dialCode: "+971", flag: "🇦🇪", nameRo: "Emiratele Arabe Unite", nameEn: "United Arab Emirates", stripTrunkZero: true, example: "50 123 4567" },
  { iso: "US", dialCode: "+1", flag: "🇺🇸", nameRo: "SUA", nameEn: "United States", stripTrunkZero: false, example: "201 555 0123" },
  { iso: "CA", dialCode: "+1", flag: "🇨🇦", nameRo: "Canada", nameEn: "Canada", stripTrunkZero: false, example: "416 555 0123" },
  { iso: "AU", dialCode: "+61", flag: "🇦🇺", nameRo: "Australia", nameEn: "Australia", stripTrunkZero: true, example: "412 345 678" },
  { iso: "OTHER", dialCode: "+", flag: "🌐", nameRo: "Altă țară (+...)", nameEn: "Other country (+...)", stripTrunkZero: false, example: "+41 79 123 45 67" },
];

const COUNTRIES_BY_ISO = new Map(PHONE_COUNTRIES.map((country) => [country.iso, country]));

// Match longest dial code first so +353 or +373 always takes precedence over shorter codes.
const PREFIX_COUNTRIES = PHONE_COUNTRIES
  .filter((country) => country.iso !== "OTHER")
  .sort((a, b) => b.dialCode.length - a.dialCode.length);

export function getPhoneCountry(iso: string): PhoneCountry {
  return COUNTRIES_BY_ISO.get(iso) ?? COUNTRIES_BY_ISO.get(DEFAULT_PHONE_COUNTRY)!;
}

export function countPhoneDigits(raw: string): number {
  return raw.replace(/\D/g, "").length;
}

function stripTrunk(nationalDigits: string, country: PhoneCountry | undefined): string {
  if (country?.stripTrunkZero && nationalDigits.startsWith("0")) {
    return nationalDigits.slice(1);
  }
  return nationalDigits;
}

/**
 * Normalizes a human-entered phone string into canonical E.164 (`+<digits>`).
 * Returns cleaned characters unchanged when the input is empty or out of E.164 digit bounds (7–15).
 */
export function normalizePhoneToE164(raw: string, defaultIso = DEFAULT_PHONE_COUNTRY): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  let compact = trimmed.replace(/[\s().-]+/g, "");
  if (compact.startsWith("00")) {
    compact = `+${compact.slice(2)}`;
  }

  let digits: string;
  if (compact.startsWith("+")) {
    const rawDigits = compact.slice(1).replace(/\D/g, "");
    const matched = PREFIX_COUNTRIES.find((country) => rawDigits.startsWith(country.dialCode.slice(1)));
    if (matched) {
      const codeDigits = matched.dialCode.slice(1);
      const national = stripTrunk(rawDigits.slice(codeDigits.length), matched);
      digits = `${codeDigits}${national}`;
    } else {
      digits = rawDigits;
    }
  } else {
    const country = getPhoneCountry(defaultIso);
    const localDigits = compact.replace(/\D/g, "");
    if (!localDigits) return "";
    if (country.iso === "OTHER") {
      digits = localDigits;
    } else {
      const codeDigits = country.dialCode.slice(1);
      const national = stripTrunk(localDigits, country);
      digits = `${codeDigits}${national}`;
    }
  }

  if (digits.length < 7 || digits.length > 15) {
    return compact;
  }
  return `+${digits}`;
}

/**
 * Splits a full or partial phone string into a country ISO code and national display string.
 */
export function splitPhoneForInput(value: string, defaultIso = DEFAULT_PHONE_COUNTRY): { iso: string; national: string } {
  const trimmed = value.trim();
  if (!trimmed) return { iso: defaultIso, national: "" };

  let compact = trimmed.replace(/[\s().-]+/g, "");
  if (compact.startsWith("00")) {
    compact = `+${compact.slice(2)}`;
  }

  if (compact.startsWith("+")) {
    const digits = compact.slice(1).replace(/\D/g, "");
    const matched = PREFIX_COUNTRIES.find((country) => digits.startsWith(country.dialCode.slice(1)));
    if (matched) {
      const codeDigits = matched.dialCode.slice(1);
      const national = stripTrunk(digits.slice(codeDigits.length), matched);
      return { iso: matched.iso, national };
    }
    return { iso: "OTHER", national: digits ? `+${digits}` : "+" };
  }

  return { iso: defaultIso, national: trimmed };
}

export function normalizePhoneForMatch(raw: string): string {
  return normalizePhoneToE164(raw, DEFAULT_PHONE_COUNTRY);
}
