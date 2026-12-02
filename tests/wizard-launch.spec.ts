import { test, expect } from "@playwright/test";

test.describe("Assessment Launch Wizard E2E", () => {
  test("launches Demo assessment with demo.authorized-lab.local and 10.0.4.0/24 and opens assessment console", async ({
    page,
  }) => {
    // 1. Authenticate as Admin
    await page.goto("/login");
    await page.fill('input[type="email"]', "admin@aeha.local");
    await page.fill('input[type="password"]', "AdminSecurePassword123!");
    await page.click('button[type="submit"]');
    await page.waitForURL("**/");

    // 2. Navigate to /assessments/new
    await page.goto("/assessments/new");
    await expect(page.locator("h1")).toContainText("NEW ASSESSMENT WIZARD");

    // Step 1: Verify default targets (demo.authorized-lab.local & 10.0.4.0/24) are present and continue
    const targetInputs = page.locator('input[aria-label="Target value"]');
    await expect(targetInputs.nth(0)).toHaveValue("demo.authorized-lab.local");
    await expect(targetInputs.nth(1)).toHaveValue("10.0.4.0/24");
    await page.click('button:has-text("Continue")');

    // Step 2: Rules of Engagement -> Continue
    await expect(page.locator("h3")).toContainText("Rules of Engagement");
    await page.click('button:has-text("Continue")');

    // Step 3: Authorization Gate -> tick checkbox and Continue
    await expect(page.locator("text=Mandatory Legal Authorization Gate")).toBeVisible();
    await page.locator('input[type="checkbox"]').check();
    await page.click('button:has-text("Continue")');

    // Step 4: Safe Demo Mode is selected -> Launch Assessment Workflow
    await expect(page.locator("text=Safe Demo Mode")).toBeVisible();
    await page.click('button:has-text("Launch Assessment Workflow")');

    // Expect redirect to /assessments/<id>
    await page.waitForURL(/\/assessments\/(?!new$)[0-9a-zA-Z-]+$/, { timeout: 15000 });
    await expect(page.locator("body")).toContainText("Infrastructure Security Assessment");
    await expect(page.locator("body")).toContainText("Autonomous State Machine Trajectory:");

    // Wait for auto-driver to reach AWAITING_APPROVAL without stalling
    await expect(page.locator("body")).toContainText("AWAITING APPROVAL", { timeout: 20000 });
  });
});
