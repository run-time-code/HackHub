export function parseOAuthOutcome(value) {
  if (value === "failed") return "failed";
  if (value === "google_success" || value === "github_success") return value;
  return null;
}

export function safeInternalPath(location) {
  if (!location || typeof location !== "object") return "/dashboard";
  if (typeof location.pathname !== "string" || !location.pathname.startsWith("/")) {
    return "/dashboard";
  }
  if (location.pathname.startsWith("//")) return "/dashboard";

  const search = typeof location.search === "string" ? location.search : "";
  if (/[\r\n]/.test(location.pathname + search)) return "/dashboard";
  return `${location.pathname}${search}`;
}

export function safeOAuthApiUrl(apiBaseUrl, provider) {
  if (!["google", "github"].includes(provider)) return null;

  try {
    const url = new URL(apiBaseUrl);
    const isLocalHttp =
      url.protocol === "http:"
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

    if ((!isLocalHttp && url.protocol !== "https:") || url.username || url.password) {
      return null;
    }
    if (url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/$/, "")}/auth/${provider}`;
  } catch {
    return null;
  }
}
