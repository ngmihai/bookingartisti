"use client";

import { useId, useState } from "react";
import {
  DEFAULT_PHONE_COUNTRY,
  getPhoneCountry,
  normalizePhoneToE164,
  PHONE_COUNTRIES,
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
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const initialSplit = splitPhoneForInput(value ?? defaultValue, DEFAULT_PHONE_COUNTRY);
  const [countryIso, setCountryIso] = useState(initialSplit.iso);
  const [national, setNational] = useState(initialSplit.national);

  const selectedCountry = getPhoneCountry(countryIso);
  const fullValue = buildNormalizedPhone(national, countryIso);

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
            {PHONE_COUNTRIES.map((country) => (
              <option key={country.iso} value={country.iso}>
                {country.flag} {country.dialCode} — {locale === "en" ? country.nameEn : country.nameRo}
              </option>
            ))}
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
          value={national}
          onChange={(event) => handleNumberChange(event.target.value)}
        />
      </div>
      <input type="hidden" name={name} value={fullValue} />
    </div>
  );
}
