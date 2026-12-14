import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiRequest, errorMessage } from "./http.js";

function textResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

describe("http apiRequest session refresh", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  });

  it("refreshes and replays GET /users/me after the access cookie expires", async () => {
    const calls = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, init = {}) => {
        const target = String(url);
        calls.push({ target, method: init.method || "GET" });

        if (target.endsWith("/auth/csrf-token")) {
          return textResponse(200, { csrfToken: "csrf" });
        }
        if (target.endsWith("/auth/refresh")) {
          return textResponse(200, { message: "Token refreshed successfully" });
        }
        if (target.endsWith("/users/me")) {
          const attempts = calls.filter((call) => call.target.endsWith("/users/me"));
          if (attempts.length === 1) {
            return textResponse(401, { message: "Authentication required" });
          }
          return textResponse(200, { success: true, data: { user: { id: "1" } } });
        }
        return textResponse(200, {});
      })
    );

    const data = await apiRequest("/users/me");

    expect(data).toEqual({ user: { id: "1" } });
    expect(calls.some((call) => call.target.endsWith("/auth/refresh"))).toBe(true);
    expect(calls.filter((call) => call.target.endsWith("/users/me"))).toHaveLength(2);
  });

  it("uses a generic message for server and non-JSON failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockResolvedValueOnce(textResponse(500, { message: "MongoServerError: private detail" }))
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          text: async () => "<html>private proxy diagnostics</html>",
        })
    );

    await expect(apiRequest("/users/me")).rejects.toThrow("Something went wrong. Please try again.");
    await expect(apiRequest("/users/me")).rejects.toThrow("Something went wrong. Please try again.");
  });

  it("does not expose stack-like or 4xx internal messages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockResolvedValueOnce(textResponse(403, {
          message: "Forbidden at /app/controllers/team.js:42",
        }))
        .mockResolvedValueOnce(textResponse(413, {
          error: { message: "PayloadTooLargeError: private request bytes" },
        }))
        .mockResolvedValueOnce(textResponse(400, {
          message: "MongoServerError: stack at /home/app/db.js",
        }))
    );

    await expect(apiRequest("/teams")).rejects.toThrow("You do not have permission to do that.");
    await expect(apiRequest("/upload")).rejects.toThrow("The request is too large.");
    await expect(apiRequest("/profile")).rejects.toThrow(
      "The request could not be completed. Please check the details and try again.",
    );
  });

  it("maps status-based UI errors to generic user-safe copy", () => {
    expect(errorMessage({ status: 429 })).toBe(
      "You are moving fast. Try again in a little while.",
    );
    expect(errorMessage({ status: 404, message: "private stack" })).toBe(
      "We could not find that page or record.",
    );
    expect(errorMessage({ status: 403, message: "private detail" })).toBe(
      "You do not have permission to do that.",
    );
  });
});
