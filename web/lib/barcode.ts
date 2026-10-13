// Same rule as pipeline/src/export.py `canonical_barcode`: GTIN-14 with a leading 0
// and UPC-A (12 digits) become EAN-13; other lengths stay as they are.
export function canonicalBarcode(code: string): string {
  const digits = code.replace(/\D/g, "");
  if (digits.length === 14 && digits.startsWith("0")) return digits.slice(1);
  if (digits.length === 12) return "0" + digits;
  return digits;
}

/** EAN-13 / EAN-8 / UPC-A check digit (mod 10, weights 3 and 1 from the right). */
export function validBarcode(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
