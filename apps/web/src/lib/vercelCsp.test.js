import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildCsp,
  resolveApiBaseUrl,
} from "../../../../scripts/configure-vercel-csp.mjs";
import {
  validateHeaders,
  verifyDeploymentHeaders,
} from "../../../../scripts/verify-deployment-headers.mjs";

const policy = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self';";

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
  it("falls back to the frontend's local API default", () => {
    expect(resolveApiBaseUrl({})).toBe("http://localhost:5000/api");
    expect(resolveApiBaseUrl({ VITE_API_URL: "https://api.example.com/api" }))
      .toBe("https://api.example.com/api");
  });

  it("allows only the configured API origin and Cloudinary avatars", () => {
    expect(buildCsp("https://api.example.com/api", policy)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self'; " +
      "img-src 'self' data: https://res.cloudinary.com; " +
      "connect-src 'self' https://api.example.com; base-uri 'self';",
    );
  });

  it("adds a separate API origin for preview deployments", () => {
    expect(buildCsp("https://preview-api.example.com/api", policy))
      .toContain("connect-src 'self' https://preview-api.example.com");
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
    const csp = securityHeaders["content-security-policy"];
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).toContain("connect-src 'self'");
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

  it("rejects weak deployed CSP directives", () => {
    const headers = new Headers({
      "content-security-policy":
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; connect-src *",
      "strict-transport-security": "max-age=31536000",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "camera=()",
    });

    expect(validateHeaders(headers).invalid).toEqual(expect.arrayContaining([
      expect.stringContaining("script-src"),
      expect.stringContaining("connect-src"),
    ]));
  });

  it("requires an HTTP-to-HTTPS redirect before checking deployed headers", async () => {
    const headers = new Headers({
      "content-security-policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.example.com",
      "strict-transport-security": "max-age=31536000",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "camera=()",
    });
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response("", {
        status: 308,
        headers: { location: "https://frontend.example.com/" },
      }))
      .mockResolvedValueOnce(new Response("", { status: 200, headers }));

    await expect(verifyDeploymentHeaders(
      "https://frontend.example.com/",
      fetchImpl,
    )).resolves.toMatchObject({ response: { status: 200 } });
  });
});
