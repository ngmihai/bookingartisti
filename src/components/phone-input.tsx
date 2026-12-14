"use client";

import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { noPasswordManager } from "@/form-attrs";
import {
  DEFAULT_PHONE_COUNTRY,
  getPhoneCountry,
  normalizePhoneToE164,
  PHONE_COUNTRIES,
  type PhoneCountry,
  splitPhoneForInput,
} from "@/phone";

function buildNormalizedPhone(nationalValue: string, countryIso: string): string {
  const trimmed = nationalValue.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
    return normalizePhoneToE164(trimmed, countryIso);
  }
  const country = getPhoneCountry(countryIso);
  if (country.iso === "OTHER") {
    const digits = trimmed.replace(/\D/g, "");
    return digits ? `+${digits}` : "";
  }
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  return normalizePhoneToE164(digits, country.iso);
}

function optionLabel(country: PhoneCountry, locale: "ro" | "en") {
  const name = locale === "en" ? country.nameEn : country.nameRo;
  return `${country.flag} ${country.dialCode} — ${name}`;
}

export function PhoneInput({
  name,
  label,
  countryCodeLabel,
  locale,
  value,
  defaultValue = "",
  onChange,
  required = false,
  ariaDescribedBy,
  id,
}: {
  name: string;
  label: string;
  countryCodeLabel: string;
  locale: "ro" | "en";
  value?: string;
  defaultValue?: string;
  onChange?: (e164: string) => void;
  required?: boolean;
  ariaDescribedBy?: string;
  id?: string;
}) {
  const tb = useTranslations("Booking");
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const initialSplit = splitPhoneForInput(value ?? defaultValue, DEFAULT_PHONE_COUNTRY);
  const [countryIso, setCountryIso] = useState(initialSplit.iso);
  const [national, setNational] = useState(initialSplit.national);

  const selectedCountry = getPhoneCountry(countryIso);
  const fullValue = buildNormalizedPhone(national, countryIso);

  const { defaultCountry, europeCountries, otherCountries } = useMemo(() => {
    const byName = (a: PhoneCountry, b: PhoneCountry) =>
      (locale === "en" ? a.nameEn : a.nameRo).localeCompare(locale === "en" ? b.nameEn : b.nameRo, locale);
    const defaultItem = PHONE_COUNTRIES.find((c) => c.region === "default")!;
    const europe = PHONE_COUNTRIES.filter((c) => c.region === "europe").sort(byName);
    const other = PHONE_COUNTRIES.filter((c) => c.region === "other");
    return { defaultCountry: defaultItem, europeCountries: europe, otherCountries: other };
  }, [locale]);

  function handleCountryChange(nextIso: string) {
    setCountryIso(nextIso);
    const nextValue = buildNormalizedPhone(national, nextIso);
    onChange?.(nextValue);
  }

  function handleNumberChange(rawInput: string) {
    const trimmed = rawInput.trimStart();
    if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
      const split = splitPhoneForInput(trimmed, countryIso);
      setCountryIso(split.iso);
      setNational(split.national);
      onChange?.(normalizePhoneToE164(trimmed, split.iso));
      return;
    }
    setNational(rawInput);
    onChange?.(buildNormalizedPhone(rawInput, countryIso));
  }

  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <div className="phone-group">
        <div className="phone-country">
          <span className="phone-country-face" aria-hidden="true">
            <span>{selectedCountry.flag}</span>
            <span>{selectedCountry.dialCode}</span>
          </span>
          <select
            aria-label={countryCodeLabel}
            value={countryIso}
            onChange={(event) => handleCountryChange(event.target.value)}
          >
            <option value={defaultCountry.iso}>{optionLabel(defaultCountry, locale)}</option>
            <optgroup label={tb("phoneGroupEurope")}>
              {europeCountries.map((country) => (
                <option key={country.iso} value={country.iso}>
                  {optionLabel(country, locale)}
                </option>
              ))}
            </optgroup>
            <optgroup label={tb("phoneGroupOther")}>
              {otherCountries.map((country) => (
                <option key={country.iso} value={country.iso}>
                  {optionLabel(country, locale)}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        <input
          id={inputId}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          required={required}
          minLength={required ? 5 : undefined}
          maxLength={32}
          placeholder={selectedCountry.example}
          aria-describedby={ariaDescribedBy}
          {...noPasswordManager}
          value={national}
          onChange={(event) => handleNumberChange(event.target.value)}
        />
      </div>
      <input type="hidden" name={name} value={fullValue} />
    </div>
  );
}
