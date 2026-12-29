import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JiraImport, JiraImportNotice } from "./jira-import";
import { RequirementDetails } from "./requirement-details";
import { mapRequirement } from "../api/map-requirement";
import { workspaceApi, WorkspaceApiError } from "@/features/workspace/workspace-api";

vi.mock("@/shared/ui/Modal", () => ({ Modal: ({ title, children }: { title: string; children: React.ReactNode }) => <div role="dialog" aria-label={title}>{children}</div> }));
vi.mock("@/features/workspace/workspace-api", async (original) => ({
  ...(await original<typeof import("@/features/workspace/workspace-api")>()),
  workspaceApi: { authorizeJiraImport: vi.fn(), importJiraCsv: vi.fn() },
}));

const project = "22222222-2222-4222-8222-222222222222";
const user = "11111111-1111-4111-8111-111111111111";
function renderImport() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><JiraImport projectId={project} userId={user} onClose={() => {}} /></QueryClientProvider>);
}
function enterSiteAndProject() {
  fireEvent.change(screen.getByLabelText("Jira Cloud site"), { target: { value: "demo.atlassian.net" } });
  fireEvent.change(screen.getByLabelText("Jira project key"), { target: { value: "SHOP" } });
}
beforeEach(() => vi.resetAllMocks());

describe("Jira requirements import", () => {
  it("uploads only the selected export and directs PM to review", async () => {
    vi.mocked(workspaceApi.importJiraCsv).mockResolvedValue({ created: 2, skipped: 1, needs_clarification: 1, limited: false });
    renderImport();
    enterSiteAndProject();
    fireEvent.click(screen.getByRole("button", { name: "Upload CSV" }));
    const input = screen.getByLabelText("Jira CSV export", { exact: true });
    const file = new File(["Issue key,Issue Type,Summary\nSHOP-1,Story,Checkout"], "jira.csv", { type: "text/csv" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    fireEvent.change(input);
    fireEvent.submit(screen.getByRole("button", { name: "Import Jira CSV" }).closest("form")!);
    await waitFor(() => expect(screen.getByText(/2 new Jira requirements ready for review/)).toBeVisible());
    const [sentProject, form] = vi.mocked(workspaceApi.importJiraCsv).mock.calls[0]!;
    expect(sentProject).toBe(project);
    expect(form.get("site")).toBe("demo.atlassian.net");
    expect(form.get("project_key")).toBe("SHOP");
    expect(form.get("file")).toEqual(file);
    expect(screen.getByRole("status")).toHaveTextContent(/1 need clarification/);
    expect(screen.getByRole("button", { name: /Review requirements/ })).toBeVisible();
  });

  it("uses a one-time OAuth request with selected site and no user token", async () => {
    vi.mocked(workspaceApi.authorizeJiraImport).mockRejectedValue(new WorkspaceApiError(503, "jira_not_configured", "Use a Jira CSV export."));
    renderImport();
    enterSiteAndProject();
    fireEvent.change(screen.getByLabelText(/Acceptance criteria custom field/), { target: { value: "customfield_10042" } });
    fireEvent.submit(screen.getByRole("button", { name: "Authorize and import" }).closest("form")!);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Use a Jira CSV export."));
    expect(workspaceApi.authorizeJiraImport).toHaveBeenCalledWith(project, { site: "demo.atlassian.net", project_key: "SHOP", acceptance_field: "customfield_10042" });
    expect(screen.queryByLabelText(/password|token/i)).not.toBeInTheDocument();
  });

  it("maps Jira source into the review dialog and calls approval only when explicit criteria exist", async () => {
    const requirement = mapRequirement({
      id: "33333333-3333-4333-8333-333333333333", project_id: project, title: "Pay by card", description: "Story context",
      category: "functional", priority: "medium", approval_status: "draft",
      acceptance_criteria: [{ text: "Show receipt", position: 0 }],
      source: { kind: "jira", jira_site: "https://demo.atlassian.net", jira_issue_key: "SHOP-2", jira_issue_type: "Story", jira_parent_key: "SHOP-1", warnings: [] },
      created_at: "2026-12-29", updated_at: "2026-12-29",
    });
    const approve = vi.fn().mockResolvedValue(undefined);
    const view = render(<RequirementDetails requirement={requirement} canManage onClose={() => {}} onEdit={() => {}} onApprove={approve} />);
    expect(screen.getByRole("link", { name: "SHOP-2" })).toHaveAttribute("href", "https://demo.atlassian.net/browse/SHOP-2");
    expect(screen.getByText("Show receipt")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Approve", exact: true }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith(requirement.id, true));
    view.rerender(<RequirementDetails requirement={{ ...requirement, approvalStatus: "needs_clarification", acceptanceCriteria: [] }} canManage onClose={() => {}} onEdit={() => {}} onApprove={approve} />);
    expect(screen.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
  });

  it("reports skipped/limited issues rather than pretending they were updated", () => {
    render(<JiraImportNotice notice={{ status: "success", result: { created: 0, skipped: 100, needs_clarification: 0, limited: true } }} />);
    expect(screen.getByRole("status")).toHaveTextContent("100 already imported (left unchanged)");
    expect(screen.getByRole("status")).toHaveTextContent("100-issue limit");
  });
});
