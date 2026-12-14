export function safeExternalUrl(value) {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300 || /[\s\\]/.test(trimmed)) return null;

  try {
    const url = new URL(trimmed);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    if (!url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function safeImageUrl(value) {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  if (/^data:image\/(?:png|jpeg|webp)[;,]/i.test(trimmed)) return trimmed;
  if (/^blob:/i.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}
