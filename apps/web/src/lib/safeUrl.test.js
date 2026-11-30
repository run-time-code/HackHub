import { describe, expect, it } from "vitest";
import { isSafeOauthOutcome, safeExternalUrl, safeImageUrl } from "./safeUrl";

describe("safeExternalUrl", () => {
  it("allows normal HTTP and HTTPS URLs", () => {
    expect(safeExternalUrl("https://example.com/event")).toBe("https://example.com/event");
    expect(safeExternalUrl("http://localhost:3000")).toBe("http://localhost:3000/");
  });

  it("rejects script and credential-bearing URLs", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeExternalUrl("https://user:password@example.com")).toBeNull();
  });

  it("rejects malformed and whitespace-containing URLs", () => {
    expect(safeExternalUrl("")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
    expect(safeExternalUrl("https://example.com/a b")).toBeNull();
  });

  it("allows only HTTPS remote avatars", () => {
    expect(safeImageUrl("https://res.cloudinary.com/demo/image/upload/avatar.png")).toContain("https://");
    expect(safeImageUrl("http://example.com/avatar.png")).toBeNull();
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
  });

  it("allows only known OAuth callback outcomes", () => {
    expect(isSafeOauthOutcome("google_success")).toBe(true);
    expect(isSafeOauthOutcome("github_success")).toBe(true);
    expect(isSafeOauthOutcome("failed")).toBe(true);
    expect(isSafeOauthOutcome("https://evil.example")).toBe(false);
  });
});
