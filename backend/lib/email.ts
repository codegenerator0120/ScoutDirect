const placeholder = /(?:noreply|no-reply|donotreply|example\.(?:com|net|org)|test@test|email@email)/i;

export function extractEmails(text: string): string[] {
  const found = text.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || [];
  return [...new Set(found.map(normalizeEmail).filter(Boolean))];
}

export function normalizeEmail(value: string) {
  const email = String(value || "").trim().toLowerCase();
  if (!email || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return "";
  if (placeholder.test(email)) return "";
  return email;
}

export function emailKind(email: string): "personal" | "business" | "unknown" {
  const domain = email.split("@")[1] || "";
  if (!domain) return "unknown";
  if (/^(gmail|googlemail|yahoo|hotmail|outlook|live|icloud|me|proton(?:mail)?|fastmail|pm\.me|aol|mail)\./i.test(domain) || /^(gmail|yahoo|hotmail|outlook|icloud|protonmail|fastmail)\.com$/i.test(domain)) {
    return "personal";
  }
  return "business";
}

export function isValidEmail(email: string) {
  return Boolean(normalizeEmail(email));
}
