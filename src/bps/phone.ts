/** "+880 1712-345678", "8801712345678" or "০১৭১২৩৪৫৬৭৮" -> "01712345678". Undefined when it is not a Bangladeshi mobile number. */
export function normalisePhone(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const digits = value
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .replace(/[\s\-().]/g, '')
    .replace(/^(\+|00)?880?(?=1)/, '0');
  return /^01[3-9]\d{8}$/.test(digits) ? digits : undefined;
}
