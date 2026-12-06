"use client";

import { useEffect, useRef, useState } from "react";
import { workspaceApi } from "@/features/workspace/workspace-api";

type ViewState = "connecting" | "live" | "waiting" | "finished" | "unavailable";
type Cursor = { x: number; y: number; phase: "aiming" | "acting"; action: string; label?: string };
type ViewMessage = { type: "state"; state: "live" | "waiting" | "finished" } | { type: "frame"; data: string; cursor?: Cursor };

const clamp = (value: number) => Math.min(1, Math.max(0, value));

function token(canvas: HTMLCanvasElement, name: string) {
  return getComputedStyle(canvas).getPropertyValue(name).trim();
}

function ring(context: CanvasRenderingContext2D, x: number, y: number, radius: number, stroke: string, width: number) {
  context.lineWidth = width;
  context.strokeStyle = stroke;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.stroke();
}

function drawLabel(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, x: number, y: number, label: string) {
  context.font = "600 13px ui-sans-serif, system-ui, sans-serif";
  const width = Math.ceil(context.measureText(label).width) + 16;
  // Biased back inside the frame, so a control near an edge keeps its name.
  const left = Math.max(4, Math.min(x + 18, canvas.width - width - 4));
  const top = y + 40 > canvas.height ? y - 40 : y + 18;
  context.fillStyle = token(canvas, "--bs-cursor-plate");
  context.beginPath();
  context.roundRect(left, top, width, 22, 6);
  context.fill();
  context.fillStyle = token(canvas, "--bs-cursor-plate-text");
  context.textBaseline = "middle";
  context.fillText(label, left + 8, top + 11);
}

function drawCursor(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, cursor: Cursor) {
  // The payload crosses a trust boundary like any other.
  if (!Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return;
  const x = clamp(cursor.x) * canvas.width;
  const y = clamp(cursor.y) * canvas.height;
  // Dark halo under a white ring, so the dot reads on a white page and a dark one.
  ring(context, x, y, 13, token(canvas, "--bs-cursor-halo"), 3);
  ring(context, x, y, 10, token(canvas, "--bs-cursor-ring"), 3);
  context.fillStyle = token(canvas, "--bs-cursor-dot");
  context.beginPath();
  context.arc(x, y, 6, 0, Math.PI * 2);
  context.fill();
  // Phase reads as shape, not colour (PRODUCT.md principle 8): the strike adds
  // a ripple the steady aim never has.
  if (cursor.phase === "acting") ring(context, x, y, 22, token(canvas, "--bs-cursor-ripple"), 2);
  if (cursor.label) drawLabel(context, canvas, x, y, cursor.label.slice(0, 60));
}

function decode(data: string) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: "image/jpeg" });
}

function paint(canvas: HTMLCanvasElement, bitmap: ImageBitmap, cursor?: Cursor) {
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.drawImage(bitmap, 0, 0);
  // Drawn into the canvas, not over it: the canvas is CSS-scaled, so drawing in
  // canvas space inherits that scaling for free. The cursor arrives with its
  // own frame, so a redraw is complete on its own — nothing to hold in a ref,
  // nothing to expire on a timer.
  if (cursor) drawCursor(context, canvas, cursor);
}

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
        const bitmap = await createImageBitmap(decode(message.data));
        if (!disposed && canvasRef.current) paint(canvasRef.current, bitmap, message.cursor);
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
