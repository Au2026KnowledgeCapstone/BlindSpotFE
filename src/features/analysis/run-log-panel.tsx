"use client";

import type { WorkspaceApiTypes } from "@/features/workspace";
import { ChevronDown } from "lucide-react";
import { useRunLogs } from "./api/use-run-logs";

type RunLog = WorkspaceApiTypes["RunTraceLog"];

const STEP_LABELS: Record<string, string> = {
  "worker.started": "Worker started",
  "engine.initialize": "Prepare test engine",
  "browser.prepare": "Prepare browser session",
  "browser.launch": "Launch browser",
  "browser.create": "Create browser process",
  "browser.context": "Create isolated context",
  "browser.open_target": "Open target application",
  "browser.network.blocked": "Network request blocked",
  "auth.skipped": "Login skipped",
  "auth.login": "Log in",
  "auth.credentials": "Check login configuration",
  "auth.proof_check": "Check signed-in state",
  "auth.fill_username": "Enter username",
  "auth.fill_password": "Enter password",
  "auth.submit": "Submit login",
  "auth.confirm": "Confirm login",
  "auth.firebase_response": "Firebase response",
  "run.survey": "Prepare requirements",
  "requirement.started": "Start requirement",
  "requirement.evaluate": "Evaluate requirement",
  "requirement.discover": "Inspect application",
  "requirement.plan": "Plan browser checks",
  "requirement.execute": "Run browser checks",
  "action.execute": "Browser action",
  "requirement.assess": "Assess results",
  "requirement.failure": "Requirement failed",
  "requirement.finished": "Requirement finished",
  "run.finished": "Run finished",
  "run.failed": "Run failed",
  "run.cancelled": "Run cancelled",
};

function statusClass(status: RunLog["status"]) {
  if (status === "failed") return "bg-fail-tint text-fail";
  if (status === "succeeded") return "bg-pass-tint text-pass";
  if (status === "started") return "bg-accent-tint text-accent";
  return "bg-raised text-fg-secondary";
}

function TraceEntry({ entry }: { entry: RunLog }) {
  const detail = [
    entry.requirement_index ? "Requirement " + entry.requirement_index : null,
    entry.action_index ? "Step " + entry.action_index + (entry.action_type ? " · " + entry.action_type : "") : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className="grid gap-2 border-t border-subtle px-5 py-4 sm:grid-cols-[92px_minmax(0,1fr)]">
      <time className="pt-0.5 text-xs tabular-nums text-fg-tertiary">{new Date(entry.occurred_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</time>
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className={"rounded-full px-2 py-0.5 text-[11px] font-semibold " + statusClass(entry.status)}>{entry.status}</span>
          <span className="text-sm font-medium text-fg">{STEP_LABELS[entry.step] ?? entry.step}</span>
          {detail && <span className="text-xs text-fg-tertiary">{detail}</span>}
          {entry.duration_ms !== undefined && entry.duration_ms !== null && <span className="text-xs tabular-nums text-fg-tertiary">{entry.duration_ms} ms</span>}
        </div>
        <p className="text-sm leading-5 text-fg-secondary">{entry.message}</p>
        {(entry.host || entry.error_type || entry.http_status) && (
          <p className="break-all text-xs text-fg-tertiary">
            {[entry.host, entry.endpoint, entry.http_status ? "HTTP " + entry.http_status : null, entry.error_type ? "Error: " + entry.error_type : null].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
    </li>
  );
}

export function RunLogPanel({ projectId, environmentId, runId, active }: { projectId: string; environmentId: string; runId: string; active: boolean }) {
  const logs = useRunLogs(projectId, environmentId, runId, active);
  const entries = logs.data?.items ?? [];
  return (
    <details className="group overflow-hidden rounded-2xl border border-border bg-panel">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <div>
          <h2 className="text-base font-semibold text-fg">Run activity</h2>
          <p className="mt-1 text-sm text-fg-secondary">Saved step-by-step diagnostics for this run.</p>
        </div>
        <span className="flex items-center gap-2 text-xs text-fg-tertiary">
          {entries.length} log entries
          <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      {logs.isPending && <p role="status" className="border-t border-subtle px-5 py-4 text-sm text-fg-tertiary">Loading run activity…</p>}
      {logs.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle px-5 py-4 text-sm"><span className="text-fail">Run activity could not be loaded.</span><button type="button" className="text-accent underline" onClick={() => void logs.refetch()}>Retry</button></div>}
      {!logs.isPending && !logs.isError && entries.length === 0 && <p className="border-t border-subtle px-5 py-5 text-sm text-fg-tertiary">{active ? "Waiting for the worker to start logging." : "No diagnostic entries were saved for this run."}</p>}
      {entries.length > 0 && <ol aria-label="Saved run activity">{entries.map((entry) => <TraceEntry key={entry.id} entry={entry} />)}</ol>}
    </details>
  );
}
