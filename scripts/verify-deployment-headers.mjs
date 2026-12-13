const target = process.argv[2] || process.env.FRONTEND_URL;

if (!target) {
  console.error("Usage: node scripts/verify-deployment-headers.mjs https://frontend.example.com");
  process.exit(1);
}

let url;
try {
  url = new URL(target);
} catch {
  console.error("FRONTEND_URL must be an absolute URL.");
  process.exit(1);
}

if (url.protocol !== "https:") {
  console.error("FRONTEND_URL must use HTTPS.");
  process.exit(1);
}

const required = {
  "content-security-policy": "Content-Security-Policy",
  "strict-transport-security": "Strict-Transport-Security",
  "x-content-type-options": "X-Content-Type-Options",
  "x-frame-options": "X-Frame-Options",
  "referrer-policy": "Referrer-Policy",
  "permissions-policy": "Permissions-Policy",
};

const response = await fetch(url, { redirect: "follow" });
const missing = [];
const invalid = [];

for (const [headerName, label] of Object.entries(required)) {
  const value = response.headers.get(headerName);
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

const csp = response.headers.get("content-security-policy") || "";
if (csp && /\bconnect-src\s+\*/i.test(csp)) {
  invalid.push("Content-Security-Policy: wildcard connect-src is not allowed");
}

console.log(`deployment: ${url.origin}`);
console.log(`status: ${response.status}`);
for (const headerName of Object.keys(required)) {
  const value = response.headers.get(headerName);
  console.log(`${headerName}: ${value || "<missing>"}`);
}

if (missing.length || invalid.length) {
  if (missing.length) console.error(`Missing headers: ${missing.join(", ")}`);
  if (invalid.length) console.error(`Invalid headers: ${invalid.join(", ")}`);
  process.exit(1);
}

console.log("deployment header verification passed");
