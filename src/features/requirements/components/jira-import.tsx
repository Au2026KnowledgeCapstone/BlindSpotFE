"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, FileUp, LoaderCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import { workspaceApi, WorkspaceApiError, type WorkspaceApiTypes } from "@/features/workspace/workspace-api";
import { Button } from "@/components/ui/button";
import { Modal } from "@/shared/ui/Modal";
import { FIELD } from "@/shared/ui/field";

type Result = WorkspaceApiTypes["JiraImportResult"];
export type JiraNotice =
  | { status: "success"; result: Result }
  | { status: "error"; reason?: string }
  | { status: "cancelled" };

const errors: Record<string, string> = {
  jira_permission: "Jira or BlindSpot denied access. Check site consent and project permissions.",
  forbidden: "Project admin access is required.",
  jira_rate_limit: "Jira rate limited the import. Try again later.",
  jira_issue_too_large: "An issue exceeds BlindSpot’s review limits. Shorten it or import a smaller CSV selection.",
  invalid_jira_issue: "An issue has an unsupported shape. Check the Jira fields and try CSV import.",
};

export function JiraImportNotice({ notice }: { notice: JiraNotice }) {
  if (notice.status !== "success") {
    return <div role="alert" className="rounded-xl border border-warn-border bg-warn-tint p-4 text-sm text-warn">
      {notice.status === "cancelled" ? "Jira authorization was cancelled. No issues were imported." : errors[notice.reason ?? ""] ?? "Jira import could not be completed. Try again or use a CSV export."}
    </div>;
  }
  const { created, skipped, needs_clarification, limited } = notice.result;
  return <div role="status" className="space-y-2 rounded-xl border border-border bg-canvas p-4 text-sm text-fg-secondary">
    <h3 className="flex items-center gap-2 font-semibold text-fg"><CheckCircle2 className="size-4 text-pass" />{created} new Jira {created === 1 ? "requirement" : "requirements"} ready for review</h3>
    <p>{skipped} already imported (left unchanged). {needs_clarification} need clarification before approval.</p>
    {!created && !skipped && <p>No matching Epic or Story issues were found in this project.</p>}
    {limited && <p className="text-warn">The import reached its 100-issue limit. Export smaller selections to import the remaining issues.</p>}
    <p>Review Jira source text, add missing criteria, then approve the requirements to make them available for validation runs.</p>
  </div>;
}

// eslint-disable-next-line complexity, max-lines-per-function -- Keep the two mutually exclusive import modes and their modal state together.
export function JiraImport({ projectId, userId, onClose }: { projectId: string; userId: string; onClose: () => void }) {
  const cache = useQueryClient();
  const [mode, setMode] = useState<"oauth" | "csv">("oauth");
  const [site, setSite] = useState("");
  const [projectKey, setProjectKey] = useState("");
  const [field, setField] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (mode === "csv" && (!file || file.size > 2 * 1024 * 1024 || file.size === 0)) {
      setError("Select a Jira CSV export between 1 byte and 2 MiB.");
      return;
    }
    setError(""); setBusy(true);
    try {
      if (mode === "oauth") {
        const authorization = await workspaceApi.authorizeJiraImport(projectId, {
          site: site.trim(), project_key: projectKey.trim(), ...(field.trim() ? { acceptance_field: field.trim() } : {}),
        });
        window.location.assign(authorization.authorization_url);
        return;
      }
      const form = new FormData();
      form.set("site", site.trim());
      form.set("project_key", projectKey.trim());
      form.set("file", file!);
      const response = await workspaceApi.importJiraCsv(projectId, form);
      setResult(response);
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["workspace", userId, projectId, "requirements"] }),
        cache.invalidateQueries({ queryKey: ["workspace", userId, projectId, "overview-requirements"] }),
      ]);
    } catch (cause) {
      setError(cause instanceof WorkspaceApiError ? cause.message : "Could not import Jira requirements. Retry.");
    } finally { setBusy(false); }
  }

  return <Modal title="Import Jira requirements" busy={busy} onClose={onClose}>
    {result ? <div className="space-y-4"><JiraImportNotice notice={{ status: "success", result }} /><div className="flex justify-end border-t border-border pt-5"><Button onClick={onClose}>Review requirements <ArrowRight className="size-4" /></Button></div></div> : <>
      <p className="mb-4 text-sm leading-relaxed text-fg-tertiary">Import epics and stories as draft requirements from Jira Cloud or an exported CSV. Explicit acceptance criteria are copied; missing criteria require review.</p>
      <div role="group" aria-label="Jira import method" className="mb-5 flex gap-2">
        <Button type="button" variant={mode === "oauth" ? "default" : "outline"} aria-pressed={mode === "oauth"} disabled={busy} onClick={() => { setMode("oauth"); setError(""); }}>Connect Jira Cloud</Button>
        <Button type="button" variant={mode === "csv" ? "default" : "outline"} aria-pressed={mode === "csv"} disabled={busy} onClick={() => { setMode("csv"); setError(""); }}><FileUp className="size-4" />Upload CSV</Button>
      </div>
      <form onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy} className="space-y-4">
          <label className="block space-y-2 text-sm font-medium">Jira Cloud site<input className={FIELD} value={site} onChange={(event) => setSite(event.target.value)} placeholder="example.atlassian.net" required maxLength={100} /></label>
          <label className="block space-y-2 text-sm font-medium">Jira project key<input className={FIELD} value={projectKey} onChange={(event) => setProjectKey(event.target.value)} placeholder="SHOP" pattern="[A-Za-z][A-Za-z0-9_]{0,49}" required maxLength={50} /></label>
          {mode === "oauth" ? <label className="block space-y-2 text-sm font-medium">Acceptance criteria custom field (optional)<input className={FIELD} value={field} onChange={(event) => setField(event.target.value)} pattern="customfield_[0-9]+" placeholder="customfield_10042" maxLength={24} /><span className="block text-xs text-fg-tertiary">If not supplied, only an explicit Acceptance Criteria section in the issue description is used.</span></label> : <label className="block space-y-2 text-sm font-medium">Jira CSV export<input aria-label="Jira CSV export" className={FIELD} type="file" accept=".csv,text/csv" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} /><span className="block text-xs text-fg-tertiary">Export Issue key, Issue Type, Summary, Description and Acceptance Criteria from Jira (UTF-8, 2 MiB max).</span></label>}
        </fieldset>
        <div className="mt-5 flex gap-2 rounded-lg border border-border bg-canvas p-3 text-xs leading-relaxed text-fg-tertiary">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /><p>Only import issues you are authorized to share. OAuth reads the selected Jira project once; tokens are not stored. BlindSpot never writes to Jira or auto-approves requirements. Re-imports skip existing issues without overwriting edits.</p>
        </div>
        {error && <p role="alert" className="mt-4 rounded-lg border border-fail-border bg-fail-tint p-3 text-sm text-fail">{error}</p>}
        <div className="mt-5 flex justify-end gap-3 border-t border-border pt-5">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !site.trim() || !projectKey.trim() || (mode === "csv" && !file)}>{busy ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}{busy ? "Importing…" : mode === "oauth" ? "Authorize and import" : "Import Jira CSV"}</Button>
        </div>
      </form>
    </>}
  </Modal>;
}
