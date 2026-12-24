// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ResetPasswordForm from "./ResetPasswordForm";
import VerifyEmail from "../../pages/auth/VerifyEmail";
import { verifyEmail } from "../../lib/api/auth";

vi.mock("../../lib/api/auth", () => ({
  resetPassword: vi.fn(),
  verifyEmail: vi.fn(),
}));

vi.mock("../../lib/hooks/useAuthMutation", () => ({
  useAuthMutation: (mutation) => ({
    mutate: mutation,
    isLoading: false,
    error: null,
  }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("auth token links", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it("keeps the reset token usable after cleaning it from the URL", async () => {
    window.history.replaceState({}, "", "/auth?panel=reset#handoff=reset-handoff");

    await act(async () => {
      root.render(<BrowserRouter><ResetPasswordForm /></BrowserRouter>);
    });

    expect(container.textContent).toContain("Set a new password.");
    expect(container.textContent).not.toContain("Invalid or expired link");
    expect(window.location.search).toBe("?panel=reset");
  });

  it("completes email verification after removing the token from the URL", async () => {
    vi.mocked(verifyEmail).mockResolvedValue({});
    window.history.replaceState({}, "", "/auth?panel=verify#handoff=verify-handoff");

    await act(async () => {
      root.render(<BrowserRouter><VerifyEmail /></BrowserRouter>);
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Email verified");
    expect(container.textContent).not.toContain("Verification failed");
    expect(window.location.search).toBe("?panel=verify");
    expect(window.location.hash).toBe("");
    expect(verifyEmail).toHaveBeenCalledWith("verify-handoff");
  });

  it("rejects legacy query-string handoff links", async () => {
    window.history.replaceState({}, "", "/auth?panel=reset&handoff=legacy-handoff");

    await act(async () => {
      root.render(<BrowserRouter><ResetPasswordForm /></BrowserRouter>);
    });

    expect(container.textContent).toContain("Invalid or expired link");
    expect(window.location.search).toBe("?panel=reset&handoff=legacy-handoff");
    expect(window.location.hash).toBe("");
  });
});
