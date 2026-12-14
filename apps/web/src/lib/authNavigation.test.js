import { describe, expect, it } from "vitest";
import {
  parseOAuthOutcome,
  safeInternalPath,
  safeOAuthApiUrl,
} from "./authNavigation";

describe("OAuth and auth navigation", () => {
  it("accepts only known OAuth callback outcomes", () => {
    expect(parseOAuthOutcome("failed")).toBe("failed");
    expect(parseOAuthOutcome("google_success")).toBe("google_success");
    expect(parseOAuthOutcome("github_success")).toBe("github_success");
    expect(parseOAuthOutcome("anything_else")).toBeNull();
  });

  it("allows only same-app post-login redirects", () => {
    expect(safeInternalPath({ pathname: "/teams/123", search: "?tab=members" })).toBe(
      "/teams/123?tab=members",
    );
    expect(safeInternalPath({ pathname: "//evil.example", search: "" })).toBe("/dashboard");
    expect(safeInternalPath({ pathname: "/auth\n", search: "" })).toBe("/dashboard");
  });

  it("allows HTTPS API origins and local HTTP development origins", () => {
    expect(safeOAuthApiUrl("https://api.example.com/api", "google")).toBe(
      "https://api.example.com/api/auth/google",
    );
    expect(safeOAuthApiUrl("http://localhost:5000/api", "github")).toBe(
      "http://localhost:5000/api/auth/github",
    );
  });

  it("rejects unsafe OAuth provider and API configurations", () => {
    expect(safeOAuthApiUrl("http://api.example.com/api", "google")).toBeNull();
    expect(safeOAuthApiUrl("https://user:pass@api.example.com/api", "google")).toBeNull();
    expect(safeOAuthApiUrl("javascript:alert(1)", "google")).toBeNull();
    expect(safeOAuthApiUrl("https://api.example.com/api", "admin")).toBeNull();
  });
});
