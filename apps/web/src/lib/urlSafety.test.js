import { describe, expect, it } from "vitest";
import { safeExternalUrl, safeImageUrl } from "./urlSafety";

describe("safeExternalUrl", () => {
  it("accepts HTTP and HTTPS URLs", () => {
    expect(safeExternalUrl("https://example.com/profile")).toBe("https://example.com/profile");
    expect(safeExternalUrl("http://example.com/event")).toBe("http://example.com/event");
  });

  describe("safeImageUrl", () => {
    it("allows HTTPS images and local blob/data previews", () => {
      expect(safeImageUrl("https://res.cloudinary.com/demo/image/upload/avatar.png")).toBe(
        "https://res.cloudinary.com/demo/image/upload/avatar.png",
      );
      expect(safeImageUrl("blob:http://localhost/123")).toBe("blob:http://localhost/123");
      expect(safeImageUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
        "data:image/png;base64,iVBORw0KGgo=",
      );
    });

    it("rejects SVG and executable image protocols", () => {
      expect(safeImageUrl("data:image/svg+xml,<svg onload='alert(1)'/>")).toBeNull();
      expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    });
  });

  it("rejects executable and non-web schemes", () => {
    expect(safeExternalUrl("javascript:alert(document.domain)")).toBeNull();
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeExternalUrl("vbscript:msgbox(1)")).toBeNull();
  });

  it("rejects credentials, whitespace, backslashes, and malformed URLs", () => {
    expect(safeExternalUrl("https://user:password@example.com")).toBeNull();
    expect(safeExternalUrl("https://example.com/a b")).toBeNull();
    expect(safeExternalUrl("https:\\\\example.com")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
  });
});
