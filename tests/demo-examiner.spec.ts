import { test, expect } from "@playwright/test";

test.describe("Examiner Demo Features & PGlite Populated State", () => {
  test("dashboard shows seeded demo data, settings shows AI fallback & reset, and demo-guide runs Scope Guard demo", async ({
    page,
  }) => {
    // 1. Login with setup defaults
    await page.goto("/login");
    await page.fill('input[type="email"]', "admin@aeha.local");
    await page.fill('input[type="password"]', "Admin@12345");
    await page.click('button[type="submit"]');
    await page.waitForURL("**/");

    // 2. Verify populated dashboard KPIs and seeded assessments
    await expect(page.locator("body")).toContainText("Q1 FinTech Core Banking Perimeter Audit");
    await expect(page.locator("body")).toContainText("Enterprise Cloud & Legacy Subnet Audit");
    await expect(page.locator("body")).not.toContainText("NaN");

    // 3. Verify Settings shows "AI: rule-based fallback" badge and Reset demo data button
    await page.goto("/settings");
    await expect(page.locator("body")).toContainText("AI: rule-based fallback");
    await expect(page.locator('button:has-text("Reset demo data")')).toBeVisible();

    // 4. Verify /demo-guide shows 8 steps and runs interactive Scope Guard demo
    await page.goto("/demo-guide");
    await expect(page.locator("body")).toContainText("EXAMINER DEMO GUIDE");
    await expect(page.locator("body")).toContainText("Cryptographic Audit Chain Verification");

    await page.click('button:has-text("Scope guard demo")');
    await expect(page.locator("body")).toContainText("169.254.169.254", { timeout: 15000 });
    await expect(page.locator("body")).toContainText("Private address blocked in Passive mode");
    await expect(page.locator("body")).toContainText("SCOPE_VIOLATION_BLOCKED");

    // 5. Verify Audit Chain Integrity passes
    await page.goto("/audit");
    await page.click('button:has-text("Verify Integrity Now")');
    await expect(page.locator("body")).toContainText("CHAIN INTEGRITY VERIFIED", { timeout: 10000 });
  });
});
