let pendingToken = null;

export function captureAuthLinkToken() {
  const url = new URL(window.location.href);
  const handoff = new URLSearchParams(url.hash.slice(1)).get("handoff") ||
    url.searchParams.get("handoff");
  if (!handoff) return pendingToken;

  const requestedPanel = url.searchParams.get("panel");
  pendingToken = {
    handoff,
    panel: requestedPanel || (url.pathname.endsWith("/reset-password") ? "reset" : "verify"),
  };
  url.hash = "";
  url.searchParams.delete("handoff");
  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${url.search}`,
  );
  return pendingToken;
}

export function getAuthLinkToken(panel) {
  const linkToken = captureAuthLinkToken();
  return linkToken?.panel === panel ? linkToken.handoff : null;
}

export function clearAuthLinkToken(token) {
  if (pendingToken?.handoff === token) pendingToken = null;
}
