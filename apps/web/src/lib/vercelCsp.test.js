import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildCsp } from "../../../../scripts/configure-vercel-csp.mjs";

const policy = "default-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self';";

const vercelConfig = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../../vercel.json", import.meta.url)), "utf8"),
);

const securityHeaders = vercelConfig.headers
  .flatMap((rule) => rule.headers)
  .reduce((headers, header) => {
    headers[header.key.toLowerCase()] = header.value;
    return headers;
  }, {});

describe("Vercel Content Security Policy configuration", () => {
  it("allows only the configured API origin and Cloudinary avatars", () => {
    expect(buildCsp("https://api.example.com/api", policy)).toBe(
      "default-src 'self'; img-src 'self' data: https://res.cloudinary.com; " +
      "connect-src 'self' https://api.example.com; base-uri 'self';",
    );
  });

  it("allows localhost HTTP for development", () => {
    expect(buildCsp("http://localhost:5000/api", policy)).toContain(
      "connect-src 'self' http://localhost:5000",
    );
  });

  it.each([
    "http://api.example.com/api",
    "javascript:alert(1)",
    "https://user:password@api.example.com/api",
  ])("rejects an unsafe API URL: %s", (url) => {
    expect(() => buildCsp(url, policy)).toThrow();
  });

  it("deploys the core frontend security headers", () => {
    expect(securityHeaders["content-security-policy"]).toContain("connect-src 'self'");
    expect(securityHeaders["strict-transport-security"]).toContain("max-age=31536000");
    expect(securityHeaders["x-content-type-options"]).toBe("nosniff");
    expect(securityHeaders["x-frame-options"]).toBe("DENY");
    expect(securityHeaders["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });

  it("does not permit broad API or wildcard origins", () => {
    const csp = buildCsp("https://api.example.com/api", policy);
    expect(csp).toContain("connect-src 'self' https://api.example.com");
    expect(csp).not.toContain("connect-src *");
    expect(csp).not.toContain("connect-src 'self' *");
  });
});
