import { fileURLToPath } from "node:url";

const required = {
  "content-security-policy": "Content-Security-Policy",
  "strict-transport-security": "Strict-Transport-Security",
  "x-content-type-options": "X-Content-Type-Options",
  "x-frame-options": "X-Frame-Options",
  "referrer-policy": "Referrer-Policy",
  "permissions-policy": "Permissions-Policy",
};

export function validateHeaders(headers) {
  const missing = [];
  const invalid = [];

  for (const [headerName, label] of Object.entries(required)) {
    const value = headers.get(headerName);
    if (!value) {
      missing.push(label);
    } else if (headerName === "strict-transport-security" && !value.includes("max-age=")) {
      invalid.push(`${label}: missing max-age`);
    } else if (headerName === "x-content-type-options" && value.toLowerCase() !== "nosniff") {
      invalid.push(`${label}: expected nosniff`);
    } else if (headerName === "x-frame-options" && value.toUpperCase() !== "DENY") {
      invalid.push(`${label}: expected DENY`);
    }
  }

  const csp = headers.get("content-security-policy") || "";
  const directives = new Map(
    csp.split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name.toLowerCase(), sources]),
  );
  const scriptSources = directives.get("script-src");
  const styleSources = directives.get("style-src");
  const connectSources = directives.get("connect-src");

  if (!scriptSources || !scriptSources.includes("'self'") ||
      scriptSources.includes("'unsafe-inline'") || scriptSources.includes("'unsafe-eval'")) {
    invalid.push("Content-Security-Policy: script-src must include 'self' and disallow unsafe-inline and unsafe-eval");
  }
  if (!styleSources || !styleSources.includes("'self'") || styleSources.includes("'unsafe-inline'")) {
    invalid.push("Content-Security-Policy: style-src must include 'self' and disallow unsafe-inline");
  }
  if (!connectSources || !connectSources.includes("'self'") || connectSources.some((source) => source.includes("*"))) {
    invalid.push("Content-Security-Policy: connect-src must include 'self' and disallow wildcards");
  }

  return { missing, invalid };
}

export async function verifyDeploymentHeaders(target, fetchImpl = fetch) {
  let url;
  try {
    url = new URL(target);
  } catch {
    throw new Error("FRONTEND_URL must be an absolute URL.");
  }

  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("FRONTEND_URL must use HTTPS and cannot contain credentials.");
  }

  const httpUrl = new URL(url);
  httpUrl.protocol = "http:";
  const redirectResponse = await fetchImpl(httpUrl, { redirect: "manual" });
  const redirectLocation = redirectResponse.headers.get("location");
  if (![301, 302, 307, 308].includes(redirectResponse.status) || !redirectLocation) {
    throw new Error("HTTP endpoint must redirect to HTTPS.");
  }

  const redirectedUrl = new URL(redirectLocation, httpUrl);
  if (redirectedUrl.protocol !== "https:" || redirectedUrl.hostname !== url.hostname) {
    throw new Error("HTTP endpoint must redirect to HTTPS on the same host.");
  }

  const response = await fetchImpl(url, { redirect: "follow" });
  const { missing, invalid } = validateHeaders(response.headers);
  if (!response.ok) invalid.push(`HTTPS endpoint returned HTTP ${response.status}`);
  if (missing.length || invalid.length) {
    throw new Error([
      ...(missing.length ? [`Missing headers: ${missing.join(", ")}`] : []),
      ...(invalid.length ? [`Invalid headers: ${invalid.join(", ")}`] : []),
    ].join("\n"));
  }

  return { url, response, redirectResponse };
}

async function main() {
  const target = process.argv[2] || process.env.FRONTEND_URL;
  if (!target) {
    throw new Error("Usage: node scripts/verify-deployment-headers.mjs https://frontend.example.com");
  }

  const { url, response, redirectResponse } = await verifyDeploymentHeaders(target);
  console.log(`deployment: ${url.origin}`);
  console.log(`HTTP redirect: ${redirectResponse.status} ${redirectResponse.headers.get("location")}`);
  console.log(`status: ${response.status}`);
  for (const [headerName, label] of Object.entries(required)) {
    console.log(`${label}: ${response.headers.get(headerName)}`);
  }
  console.log("deployment header verification passed");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
