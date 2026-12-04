/**
 * Normalize an email address for validation and storage.
 *
 * Mobile keyboards and copy-paste often inject invisible characters into
 * email inputs (trailing spaces, non-breaking spaces U+00A0, zero-width
 * spaces U+200B/U+200C/U+200D, BOM U+FEFF). These characters make regex
 * validation fail and corrupt stored records, even though the email
 * "looks" correct to the user.
 *
 * This strips ALL Unicode whitespace and zero-width characters, then
 * lowercases the result. It does NOT validate format — pair with a
 * regex check (e.g. /^[^\s@]+@[^\s@]+\.[^\s@]+$/) after normalizing.
 */
export function normalizeEmail(input: unknown): string {
    if (typeof input !== 'string') return '';
    // \s in JS covers U+0020, U+00A0, U+1680, U+2000-200A, U+2028,
    // U+2029, U+202F, U+205F, U+3000, U+FEFF — plus we strip U+200B-D.
    return input.replace(/[\s\u200B-\u200D]+/g, '').toLowerCase();
}

/**
 * Strict-ish email format check for use AFTER normalizeEmail().
 */
export function isValidEmailFormat(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const COMMON_DOMAIN_TYPOS: Record<string, string> = {
    "gamil.com": "gmail.com",
    "gmali.com": "gmail.com",
    "gmal.com": "gmail.com",
    "gnail.com": "gmail.com",
    "gmaill.com": "gmail.com",
    "gmail.con": "gmail.com",
    "gmail.co": "gmail.com",
    "gmail.cm": "gmail.com",
    "yaho.com": "yahoo.com",
    "yahooo.com": "yahoo.com",
    "yahoo.con": "yahoo.com",
    "yhoo.com": "yahoo.com",
    "hotmial.com": "hotmail.com",
    "hotmal.com": "hotmail.com",
    "outlok.com": "outlook.com",
    "outllok.com": "outlook.com",
    "iclod.com": "icloud.com",
};

/**
 * Detects obvious typos in major consumer email domains (e.g. @gamil.com -> @gmail.com)
 * so applicants don't get stuck waiting for verification emails that bounce.
 */
export function detectEmailDomainTypo(email: string): { badDomain: string; suggestedDomain: string; suggestedEmail: string } | null {
    const normalized = normalizeEmail(email);
    const parts = normalized.split("@");
    if (parts.length !== 2) return null;
    const [local, domain] = parts;
    const suggested = COMMON_DOMAIN_TYPOS[domain];
    if (!suggested) return null;
    return {
        badDomain: domain,
        suggestedDomain: suggested,
        suggestedEmail: `${local}@${suggested}`,
    };
}
