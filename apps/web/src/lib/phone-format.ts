const separatedDigits = /^[0-9 ().-]+$/u;

/**
 * Display grouping for a 10-digit national number (`642 157 4540`). Anything else (with `+`, country code,
 * extension, letters or another length) is returned untouched. The server still normalizes what is saved.
 */
export function formatPhoneForDisplay(value: string): string {
  const text = value.trim();
  if (!separatedDigits.test(text)) return value;
  const digits = text.replace(/[^0-9]/gu, "");
  if (digits.length !== 10) return value;
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}
