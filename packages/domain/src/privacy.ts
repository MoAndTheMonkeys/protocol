const RESERVED_TLDS = new Set(["example", "test", "invalid", "localhost"]);

export function canReceiveMail(email: string): boolean {
  const at = email.trim().toLowerCase().split("@");
  const domain = at.length === 2 && at[0] ? at[1]! : "";
  if (!domain.includes(".")) return false;
  if (RESERVED_TLDS.has(domain.slice(domain.lastIndexOf(".") + 1))) return false;
  return !/(?:^|\.)example\.(?:com|net|org)$/.test(domain);
}

export function scrubUrl(url: string): string {
  const m = /^((?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*)?([^?#]*)/i.exec(url.trim());
  const path = (m?.[2] ?? "")
    .replace(/^\/invite\/[^/]+/, "/invite/:id")
    .replace(/^\/api\/invitations\/[^/]+/, "/api/invitations/:id")
    .replace(/^\/api\/auth\/reset-password\/[^/]+/, "/api/auth/reset-password/:token")
    .replace(/^\/a\/[^/]+/, "/a/:token")
    .replace(/^\/api\/answer\/[^/]+/, "/api/answer/:token")
    .replace(/^\/api\/hooks\/whatsapp\/([^/]+)\/[^/]+/, "/api/hooks/whatsapp/$1/:secret");
  return (m?.[1] ?? "") + path;
}

export function scrubText(text: string): string {
  return text
    .replace(/"[^"]*"/g, '"…"')
    .replace(/[^\s@"'()]+@[^\s@"'()]+/g, "[email]")
    .replace(/\+?\d[\d\s\-().]{6,}\d/g, "[number]");
}
