import type { Result, Run } from "./types";

export function summarizeResults(run: Run, results: Result[]) {
  const passed = results.filter((item) => item.verdict === "pass").length;
  const failed = results.filter((item) => item.verdict === "fail").length;
  const inconclusive = results.length - passed - failed;
  const total = Math.max(run.requirementSnapshots.length, results.length);
  const pending = total - results.length;
  const active = run.status === "queued" || run.status === "running";
  const outcome = active ? "IN PROGRESS" : failed > 0 ? "FAIL" : terminalOutcome(run, { total, pending, inconclusive });
  return { passed, failed, inconclusive, total, pending, executed: results.length,
    score: results.length ? Math.round((passed / results.length) * 100) : null, outcome, active };
}

/** Wall-clock run time: unknown until a worker picks the run up, still climbing while it runs. */
export function runDurationSeconds(run: Run): number | undefined {
  if (!run.startedAt) return undefined;
  const end = run.completedAt ? new Date(run.completedAt).getTime() : Date.now();
  return Math.max(0, (end - new Date(run.startedAt).getTime()) / 1000);
}

function terminalOutcome(run: Run, counts: { total: number; pending: number; inconclusive: number }) {
  if (run.status === "failed") return "ERROR";
  if (run.status === "cancelled") return "CANCELLED";
  if (!counts.total || counts.pending > 0) return "INCOMPLETE";
  return counts.inconclusive ? "INCONCLUSIVE" : "PASS";
}

export type ResultSummary = ReturnType<typeof summarizeResults>;
