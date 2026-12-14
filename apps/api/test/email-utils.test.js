"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  buildPasswordResetUrl,
  buildVerificationUrl,
} = require("../utils/emailUtils");

describe("email authentication links", () => {
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalApiBaseUrl = process.env.API_BASE_URL;

  it("uses opaque handoff IDs instead of tokens for frontend auth panels", () => {
    process.env.FRONTEND_URL = "https://frontend.example.com";

    for (const [link, panel] of [
      [buildVerificationUrl("verify-secret"), "verify"],
      [buildPasswordResetUrl("reset-secret"), "reset"],
    ]) {
      const url = new URL(link);
      assert.equal(url.searchParams.get("panel"), panel);
      assert.equal(url.searchParams.has("token"), false);
      assert.equal(url.searchParams.has("handoff"), false);
      assert.equal(
        new URLSearchParams(url.hash.slice(1)).get("handoff"),
        `${panel === "verify" ? "verify" : "reset"}-secret`,
      );
    }
  });

  it("uses the API handoff page when FRONTEND_URL is not configured", () => {
    delete process.env.FRONTEND_URL;
    process.env.API_BASE_URL = "https://api.example.com";

    const url = new URL(buildVerificationUrl("verify-secret"));
    assert.equal(url.pathname, "/api/auth/verify-email");
    assert.equal(url.searchParams.has("handoff"), false);
    assert.equal(new URLSearchParams(url.hash.slice(1)).get("handoff"), "verify-secret");
  });

  it("restores the environment after its test cases", () => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
    if (originalApiBaseUrl === undefined) delete process.env.API_BASE_URL;
    else process.env.API_BASE_URL = originalApiBaseUrl;
  });
});
