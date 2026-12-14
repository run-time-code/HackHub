let pendingToken = null;

export function captureAuthLinkToken() {
  const url = new URL(window.location.href);
  const hashParams = new URLSearchParams(url.hash.slice(1));
  const token = url.searchParams.get("token") || hashParams.get("token");
  if (!token) return pendingToken;

  const requestedPanel = url.searchParams.get("panel");
  pendingToken = {
    token,
    panel: requestedPanel || (url.pathname.endsWith("/reset-password") ? "reset" : "verify"),
  };
  url.searchParams.delete("token");
  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${url.search}`,
  );
  return pendingToken;
}

export function getAuthLinkToken(panel) {
  const linkToken = captureAuthLinkToken();
  return linkToken?.panel === panel ? linkToken.token : null;
}

export function clearAuthLinkToken(token) {
  if (pendingToken?.token === token) pendingToken = null;
}
