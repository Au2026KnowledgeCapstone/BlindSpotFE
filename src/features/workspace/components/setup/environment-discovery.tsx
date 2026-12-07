"use client";

import { useEffect, useState } from "react";
import { Compass, LoaderCircle, Square, RotateCw, Check, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { workspaceApi, type WorkspaceApiTypes } from "../../workspace-api";

type Discovery = WorkspaceApiTypes["Discovery"];
const ACTIVE = new Set(["queued", "running"]);
const LABELS: Record<Discovery["status"], string> = {
  queued: "Queued", running: "Exploring", finished: "Complete", failed: "Failed",
  cancelled: "Cancelled", interrupted: "Interrupted", stale: "Out of date",
};

export function EnvironmentDiscovery({ environment, canManage, projectId }: { environment: WorkspaceApiTypes["Environment"]; canManage: boolean; projectId: string }) {
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const savedId = window.sessionStorage.getItem(`blindspot:discovery:${environment.id}`);
    if (!savedId) return;
    const controller = new AbortController();
    void workspaceApi.getDiscovery(projectId, environment.id, savedId, controller.signal)
      .then(setDiscovery)
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the saved discovery."); });
    return () => controller.abort();
  }, [environment.id, projectId]);

  useEffect(() => {
    if (!discovery || !ACTIVE.has(discovery.status)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void workspaceApi.getDiscovery(projectId, environment.id, discovery.id, controller.signal)
        .then((latest) => { setDiscovery(latest); setError(""); })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) {
            setError(cause instanceof Error ? cause.message : "Could not refresh discovery status.");
            setDiscovery((current) => current ? { ...current } : current);
          }
        });
    }, 2000);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [discovery, environment.id, projectId]);

  async function start() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const started = await workspaceApi.startDiscovery(projectId, environment.id);
      window.sessionStorage.setItem(`blindspot:discovery:${environment.id}`, started.id);
      setDiscovery(started);
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not start application discovery."); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (!discovery || busy) return;
    setBusy(true); setError("");
    try { setDiscovery(await workspaceApi.cancelDiscovery(projectId, environment.id, discovery.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not cancel discovery."); }
    finally { setBusy(false); }
  }

  const active = !!discovery && ACTIVE.has(discovery.status);
  const map = discovery?.application_map;
  const states = Array.isArray(map?.states) ? map.states.length : 0;
  const transitions = Array.isArray(map?.transitions) ? map.transitions.length : 0;
  const cost = Number(discovery?.usage.amount_usd ?? 0);

  return <section className="rounded-2xl border border-border bg-panel p-6 shadow-ambient" aria-labelledby="discovery-heading">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-raised"><Compass className="size-4" /></span>
        <div><h2 id="discovery-heading" className="text-base font-semibold">Application discovery</h2><p className="mt-1 max-w-2xl text-xs leading-relaxed text-fg-tertiary">Explore this environment and save a map of its pages and navigation. Discovery is read-only; it does not evaluate requirements.</p></div>
      </div>
      {canManage && <Button variant={active ? "outline" : "default"} disabled={busy || active} onClick={() => void start()}>{active || busy ? <LoaderCircle className="size-4 animate-spin" /> : <Compass className="size-4" />}{active ? "Exploring…" : busy ? "Starting…" : discovery ? "Explore again" : "Explore application"}</Button>}
    </div>

    {/* Outside the discovery block: a failed first start has no discovery to render under. */}
    {error && <div role="alert" className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-fail-border bg-fail-tint px-4 py-3 text-xs text-fail"><span>{error}</span>{active && <Button size="xs" variant="outline" onClick={() => setError("")}><RotateCw className="size-3" />Dismiss</Button>}</div>}
    {!discovery &&<p className="mt-5 rounded-xl border border-subtle bg-canvas px-4 py-3 text-xs text-fg-tertiary">The map is tied to this environment’s current configuration. Changing its URL or login settings requires a new discovery.</p>}
    {discovery && <div className="mt-5 space-y-4 border-t border-subtle pt-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-fg"><span className={`size-2 rounded-full ${active ? "animate-pulse bg-warn" : discovery.status === "finished" ? "bg-pass" : discovery.status === "failed" ? "bg-fail" : "bg-fg-tertiary"}`} />{LABELS[discovery.status]}</span>
        <span className="text-fg-tertiary">{discovery.progress.actions_completed} actions · {discovery.progress.states_discovered} pages found</span>
        {Number.isFinite(cost) && <span className="text-fg-tertiary">${cost.toFixed(4)} AI usage</span>}
        {active && canManage && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void cancel()}><Square className="size-3" />Cancel</Button>}
      </div>
      {discovery.progress.current_step && <p role="status" className="text-sm text-fg-secondary">{discovery.progress.current_step}</p>}
      {discovery.status === "failed" && discovery.error && <p role="alert" className="flex items-start gap-2 text-xs text-fail"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{discovery.error}</p>}
      {discovery.status === "finished" && <div className="space-y-3">
        <p role="status" className="flex items-center gap-2 text-sm font-medium text-pass"><Check className="size-4" />Map saved for environment revision {discovery.revision}</p>
        <div className="flex flex-wrap gap-2 text-xs text-fg-secondary"><span className="rounded-lg bg-raised px-3 py-2">{states} pages</span><span className="rounded-lg bg-raised px-3 py-2">{transitions} navigation paths</span><span className="rounded-lg bg-raised px-3 py-2">{discovery.progress.queue_remaining} unexplored items</span></div>
        {!!discovery.evidence.length && <div className="flex flex-wrap gap-2">{discovery.evidence.slice(0, 8).map((item, index) => <a key={item.id} href={workspaceApi.discoveryEvidenceUrl(item.url)} target="_blank" rel="noreferrer" className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-raised">View screenshot {index + 1}</a>)}</div>}
        <p className="text-xs leading-relaxed text-fg-tertiary">The saved map is automatically included in future test runs for this environment revision.</p>
      </div>}
      {discovery.status === "interrupted" && <p className="text-xs text-fg-secondary">Discovery stopped before it could finish. Start another exploration to build a map.</p>}
      {discovery.status === "stale" && <p className="text-xs text-fg-secondary">This map belongs to an older environment revision. Start another exploration to map the current configuration.</p>}
    </div>}
  </section>;
}
