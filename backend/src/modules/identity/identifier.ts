/**
 * Canonical form of a login identifier: NFKC (folds look-alikes such as full-width letters or the
 * Kelvin sign), trimmed, emails lower-cased, technician codes upper-cased — matching how they are
 * stored. Used for BOTH the account lookup and the brute-force lockout keys.
 */
export function normalizeLoginIdentifier(raw: string): string {
  const value = raw.normalize('NFKC').trim();
  return value.includes('@') ? value.toLowerCase() : value.toUpperCase();
}
