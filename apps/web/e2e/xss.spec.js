import { test, expect } from "@playwright/test";

test.describe("stored-text XSS safety", () => {
  test("renders attacker text as text and blocks unsafe profile links", async ({ page }) => {
    let dialogShown = false;
    page.on("dialog", async (dialog) => {
      dialogShown = true;
      await dialog.dismiss();
    });

    const payload =
      '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';

    await page.route("**/api/users/public/xss-profile", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            id: "xss-profile",
            name: payload,
            headline: payload,
            bio: payload,
            college: "Synthetic College",
            year: "2026",
            location: "Synthetic City",
            avatarUrl: "javascript:alert(1)",
            createdAt: "2026-01-01T00:00:00.000Z",
            skills: ["Testing"],
            skillProficiency: {},
            links: {
              github: "javascript:alert(1)",
              linkedin: "https://linkedin.com/in/synthetic",
              portfolio: "https://example.com",
            },
            pastHackathons: [
              { name: payload, year: "2026", projectUrl: "javascript:alert(1)" },
            ],
          },
        }),
      });
    });

    await page.goto("/u/xss-profile");

    await expect(page.getByText(payload, { exact: false }).first()).toBeVisible();
    await expect(page.locator(".public-profile img[src*=\"javascript:\"], .public-profile img[src^=\"data:text/html\"]")).toHaveCount(0);
    await expect(page.locator("img[src='x']")).toHaveCount(0);
    await expect(page.locator("script").filter({ hasText: "window.__xss" })).toHaveCount(0);
    await expect(page.locator('.profile-links a[href^="javascript:"], .history-item__link[href^="javascript:"]')).toHaveCount(0);

    const executed = await page.evaluate(() => Boolean(window.__xss));
    expect(executed).toBe(false);
    expect(dialogShown).toBe(false);
  });
});
