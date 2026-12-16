"use client";

import { useState, type ChangeEvent, type FocusEvent, type ReactNode } from "react";
import { Input, type InputProps } from "./forms.tsx";
import { normalizeBdMobile, toLatinDigits } from "./phone.ts";

export type PhoneInputProps = Omit<InputProps, "type" | "inputMode" | "prefix"> & {
  /** Bangladesh dial prefix inside the field (auth). Checkout leaves this off. */
  dial?: boolean;
  /**
   * The translated "Please enter a valid 11-digit mobile number": shown under the field when it
   * loses focus holding something that is not a BD mobile number (issue 1283). Without it the
   * field only filters what is typed.
   */
  invalidMessage?: ReactNode;
};

/** What a phone number may contain: Latin and Bangla digits, "+", spaces and dashes. */
export function filterPhoneChars(s: string): string {
  return s.replace(/[^0-9০-৯+\s-]/g, "");
}

/**
 * At most as many digits as a BD mobile number can have (issue 1311): 11 ("01XXXXXXXXX"),
 * 13 ("+880 1XXXXXXXXX") or 15 ("00880 1XXXXXXXXX"), one more when the number keeps its 0 after
 * the country code ("+880 (0)1712-345678", which `normalizeBdMobile` accepts). Digits past that
 * are dropped as typed or pasted, so a 20-digit number cannot slip in.
 */
export function limitPhoneDigits(s: string): string {
  const digits = toLatinDigits(s).replace(/\D/g, "");
  const code = digits.startsWith("00880") ? 5 : digits.startsWith("880") ? 3 : 0;
  const base = code === 5 ? 15 : code === 3 ? 13 : 11;
  const max = base + (code && digits.slice(code).startsWith("0") ? 1 : 0);
  let seen = 0;
  let out = "";
  for (const ch of s) {
    if (/[0-9০-৯]/.test(ch)) {
      if (seen === max) break;
      seen++;
    }
    out += ch;
  }
  return out;
}

/**
 * Flag and +880. One country at launch, so there is no picker and no chevron that would suggest
 * one (review of #990).
 */
function BdDialPrefix() {
  return (
    <span className="inline-flex items-center gap-2 text-body font-semibold text-fg-primary">
      <svg
        width={22}
        height={16}
        viewBox="0 0 22 16"
        aria-hidden
        focusable="false"
        className="shrink-0"
      >
        <rect width="22" height="16" rx="1" fill="#006A4E" /> {/* tn-allow-hardcoded */}
        <circle cx="9" cy="8" r="5" fill="#F42A41" /> {/* tn-allow-hardcoded */}
      </svg>
      <span>+880</span>
      <span aria-hidden className="h-6 w-px bg-line-strong" />
    </span>
  );
}

/**
 * BD mobile number field (checkout T-07, login/register): 11 digits
 * "01XXXXXXXXX", phone keypad (inputMode tel, so "+" works), autofill as a national number.
 * Anything but digits, "+", spaces and dashes is dropped as typed or pasted, and so are digits
 * past a BD number's length (`limitPhoneDigits`); on blur a valid
 * number is rewritten as "01XXXXXXXXX" and an invalid one shows `invalidMessage` (issue 1283).
 * The form's own validation (`normalizeBdMobile` on the server) stays the rule; a message passed
 * in `error` wins over the blur message. Client component.
 */
export function PhoneInput({
  placeholder = "01XXXXXXXXX",
  dial = false,
  invalidMessage,
  error,
  helper,
  onChange,
  onBlur,
  ...rest
}: PhoneInputProps) {
  const [invalid, setInvalid] = useState(false);
  const shown = error ?? (invalid ? invalidMessage : undefined);

  const change = (e: ChangeEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const raw = el.value;
    const clean = limitPhoneDigits(filterPhoneChars(raw));
    if (clean !== raw) {
      // Keep the caret where it was, less the characters dropped before it.
      const caret = el.selectionStart ?? raw.length;
      const at = Math.min(filterPhoneChars(raw.slice(0, caret)).length, clean.length);
      el.value = clean;
      el.setSelectionRange?.(at, at);
    }
    // Valid, or emptied (an empty field is not a wrong number): the message goes as typed.
    if (invalid && (!clean.trim() || normalizeBdMobile(clean))) setInvalid(false);
    onChange?.(e);
  };

  const blur = (e: FocusEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const value = el.value.trim();
    const normal = value ? normalizeBdMobile(value) : null;
    if (normal && normal !== el.value) el.value = normal;
    setInvalid(!!value && !normal);
    onBlur?.(e);
  };

  return (
    <Input
      {...rest}
      type="tel"
      inputMode="tel"
      autoComplete="tel-national"
      maxLength={20}
      placeholder={placeholder}
      prefix={dial ? <BdDialPrefix /> : undefined}
      helper={helper}
      error={shown}
      onChange={change}
      onBlur={blur}
    />
  );
}
