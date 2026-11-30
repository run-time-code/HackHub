export function safeExternalUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\\]/.test(trimmed)) return null;

  try {
    const url = new URL(trimmed);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password || url.hostname.length > 253) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function safeImageUrl(value) {
  if (typeof value !== "string") return null;
  const url = safeExternalUrl(value);
  if (!url) return null;
  const parsed = new URL(url);
  return parsed.protocol === "https:" ? parsed.href : null;
}

export function isSafeOauthOutcome(value) {
  return ["failed", "google_success", "github_success"].includes(value);
}
