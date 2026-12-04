"use client";

import { useEffect, useRef, useState } from "react";
import { workspaceApi } from "@/features/workspace/workspace-api";

type ViewState = "connecting" | "live" | "waiting" | "finished" | "unavailable";
type ViewMessage = { type: "state"; state: "live" | "waiting" | "finished" } | { type: "frame"; data: string };

export function LiveBrowserView({ projectId, environmentId, runId }: { projectId: string; environmentId: string; runId: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<ViewState>("connecting");

  useEffect(() => {
    let disposed = false;
    let drawing = false;
    const url = new URL(workspaceApi.runLiveViewUrl(projectId, environmentId, runId));
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);

    socket.onmessage = async (event: MessageEvent<string>) => {
      let message: ViewMessage;
      try { message = JSON.parse(event.data) as ViewMessage; }
      catch { return; }
      if (message.type === "state") {
        setState(message.state);
        return;
      }
      if (drawing || !canvasRef.current) return;
      drawing = true;
      try {
        const binary = atob(message.data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
        if (!disposed && canvasRef.current) {
          const canvas = canvasRef.current;
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
      } catch {
        // A dropped frame is harmless; the next CDP frame refreshes the canvas.
      } finally { drawing = false; }
    };
    socket.onerror = () => setState("unavailable");
    socket.onclose = (event) => {
      if (!disposed) setState(event.code === 1000 ? "finished" : "unavailable");
    };
    return () => {
      disposed = true;
      socket.close();
    };
  }, [environmentId, projectId, runId]);

  const labels: Record<ViewState, string> = {
    connecting: "Connecting to the browser…",
    live: "Live browser · view only",
    waiting: "Waiting for the browser…",
    finished: "Run finished",
    unavailable: "Live browser is unavailable",
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-panel p-4" aria-label="Live browser view">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Live browser</h2>
        <span role="status" className="text-xs text-fg-secondary">{labels[state]}</span>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-black">
        <canvas ref={canvasRef} aria-label="Live view of the test browser" className="block max-h-[70vh] w-full object-contain" />
      </div>
      {state === "unavailable" && <p className="text-xs text-fg-tertiary">The run log and saved evidence remain available below.</p>}
    </section>
  );
}
