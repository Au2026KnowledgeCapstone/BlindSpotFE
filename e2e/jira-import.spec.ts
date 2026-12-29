import { test, expect, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());
const backend = process.env.NEXT_PUBLIC_API_BASE_URL!.replace(/\/$/, "");
const projectId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const requirementId = "33333333-3333-4333-8333-333333333333";
const now = "2026-12-29T00:00:00Z";
const list = (items: unknown[]) => ({ items, next_cursor: null });

async function mockBackend(page: Page) {
  let imported = false, approved = false;
  const project = { id: projectId, name: "Jira demo", owner_id: userId, role: "owner", description: "", created_at: now };
  const requirement = () => ({
    id: requirementId, project_id: projectId, title: "Pay by card", description: "Customers can pay.",
    category: "functional", priority: "medium", approval_status: approved ? "approved" : "draft",
    acceptance_criteria: [{ id: "44444444-4444-4444-8444-444444444444", text: "Show receipt", position: 0 }],
    source: { kind: "jira", jira_site: "https://demo.atlassian.net", jira_issue_key: "SHOP-2", jira_issue_type: "Story", jira_parent_key: "SHOP-1", excerpt: "Show receipt", warnings: [] },
    latest_result: null, created_at: now, updated_at: now,
  });
  // eslint-disable-next-line complexity -- The mock mirrors the specific project API routes used by this integration test.
  await page.route(`${backend}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let result: unknown = list([]);
    let status = 200;
    if (request.method() === "OPTIONS") status = 204;
    else if (path === "/auth/me") result = { id: userId, email: "demo@example.test" };
    else if (path === "/projects") result = list([project]);
    else if (path === `/projects/${projectId}`) result = project;
    else if (path.endsWith("/imports/jira/csv")) {
      expect(request.method()).toBe("POST");
      expect(request.headers()["x-csrf-protection"]).toBe("1");
      expect(request.postData()).toContain("SHOP");
      imported = true; status = 201;
      result = { created: 1, skipped: 0, needs_clarification: 0, limited: false };
    } else if (path.endsWith("/requirements")) result = list(imported ? [requirement()] : []);
    else if (path.endsWith("/approval")) {
      expect(request.postDataJSON()).toEqual({ approved: true });
      approved = true; result = requirement();
    } else if (path.endsWith("/workspace")) result = { applications: list([]), environments: list([]) };
    await route.fulfill({ status, headers: {
      "Content-Type": "application/json", "Access-Control-Allow-Origin": "http://localhost:3000",
      "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,X-CSRF-Protection,X-Request-ID,sentry-trace,baggage",
    }, ...(status !== 204 && { body: JSON.stringify(result) }) });
  });
}

test("real Requirements page imports a Jira export, reviews provenance, and approves explicit criteria", async ({ page }) => {
  await mockBackend(page);
  await page.goto(`/projects/${projectId}/requirements`);
  await page.getByRole("button", { name: "Import Jira", exact: true }).click();
  await page.getByRole("button", { name: "Upload CSV" }).click();
  await page.getByLabel("Jira Cloud site").fill("demo.atlassian.net");
  await page.getByLabel("Jira project key").fill("SHOP");
  await page.getByLabel("Jira CSV export", { exact: true }).setInputFiles({
    name: "jira.csv", mimeType: "text/csv", buffer: Buffer.from("Issue key,Issue Type,Summary,Acceptance Criteria\nSHOP-2,Story,Pay by card,Show receipt"),
  });
  await page.getByRole("button", { name: "Import Jira CSV" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 new Jira requirement ready for review" })).toBeVisible();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "View Pay by card" }).click();
  await expect(page.getByRole("link", { name: "SHOP-2" })).toHaveAttribute("href", "https://demo.atlassian.net/browse/SHOP-2");
  await expect(page.getByText("Show receipt", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("button", { name: "Return to draft", exact: true })).toBeVisible();
});
