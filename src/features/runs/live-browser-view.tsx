"use client";

import { useEffect, useRef, useState } from "react";
import { workspaceApi } from "@/features/workspace/workspace-api";

type ViewState = "connecting" | "live" | "waiting" | "finished" | "unavailable";
// `idle` is the pointer resting at the last position actually measured, between
// one step's action and the next step's. It is not a third kind of guess.
type Cursor = { x: number; y: number; phase: "aiming" | "acting" | "idle"; action: string; label?: string };
type ViewMessage = { type: "state"; state: "live" | "waiting" | "finished" } | { type: "frame"; data: string; cursor?: Cursor };

const clamp = (value: number) => Math.min(1, Math.max(0, value));

// Frames are captured up to 1440px wide and then displayed at roughly half
// that, so anything sized in raw canvas pixels renders too small to read or
// find. Scaling with the frame holds apparent size constant at any width.
const frameScale = (canvas: HTMLCanvasElement) => Math.max(2, canvas.width / 450);
// The pointer is sized independently, and far smaller than it once was: it was
// oversized so it could be found at a glance against arbitrary page pixels, and
// the red body does that job now. Roughly 40% of the frame scale, which lands a
// little under a real OS cursor once a 1440px frame is shown at about half
// width. It carries its own floor rather than deriving from frameScale's —
// scaling that floor down would let a narrow frame shrink the pointer away.
// The label plate keeps the full frame scale: shrinking its text is what
// actually costs legibility, and colour does nothing for a glyph that small.
// Halo and ripple follow the pointer so they stay visually attached to it.
const pointerScale = (canvas: HTMLCanvasElement) => Math.max(1.2, canvas.width / 1100);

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
  // Sized off the frame, not off the pointer: fixed-pixel text on a 1440px
  // frame shown at half size is unreadable.
  const scale = frameScale(canvas);
  const font = Math.round(scale * 5.5);
  const height = Math.round(font * 1.9);
  context.font = `600 ${font}px ui-sans-serif, system-ui, sans-serif`;
  const width = Math.ceil(context.measureText(label).width) + font;
  // Biased back inside the frame, so a control near an edge keeps its name.
  const left = Math.max(4, Math.min(x + scale * 7, canvas.width - width - 4));
  const top = y + height + scale * 7 > canvas.height ? y - height - scale * 2 : y + scale * 7;
  context.fillStyle = token(canvas, "--bs-cursor-plate");
  context.beginPath();
  context.roundRect(left, top, width, height, 6);
  context.fill();
  context.fillStyle = token(canvas, "--bs-cursor-plate-text");
  context.textBaseline = "middle";
  context.fillText(label, left + font / 2, top + height / 2);
}

// Standard arrow pointer, tip at the origin, in a 12x19 box.
const ARROW: readonly (readonly [number, number])[] = [
  [0, 0], [0, 17], [4.2, 13.2], [6.8, 18.6], [9.6, 17.3], [7, 12], [12, 12],
];

function drawArrow(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, x: number, y: number) {
  const scale = pointerScale(canvas);
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  context.beginPath();
  context.moveTo(ARROW[0]![0], ARROW[0]![1]);
  for (const [px, py] of ARROW.slice(1)) context.lineTo(px, py);
  context.closePath();
  context.restore();
  context.lineJoin = "round";
  // Floor of 1, not 2: at the smaller pointer size a 2px outline is a sixth of
  // the arrow's width and swamps the red it is meant to separate.
  context.lineWidth = Math.max(1, scale * 1.1);
  context.strokeStyle = token(canvas, "--bs-cursor-ring");
  context.stroke();
  context.fillStyle = token(canvas, "--bs-cursor-dot");
  context.fill();
}

function drawCursor(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, cursor: Cursor) {
  // The payload crosses a trust boundary like any other.
  if (!Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return;
  const x = clamp(cursor.x) * canvas.width;
  const y = clamp(cursor.y) * canvas.height;
  const scale = pointerScale(canvas);
  // Soft halo behind the arrow so it separates from busy page content.
  context.fillStyle = token(canvas, "--bs-cursor-halo");
  context.beginPath();
  context.arc(x, y, scale * 2.2, 0, Math.PI * 2);
  context.fill();
  drawArrow(context, canvas, x, y);
  // Phase reads as shape, not colour (PRODUCT.md principle 8): the strike adds
  // a ripple that aiming and resting never have. `idle` keeps the pointer where
  // it was last measured rather than removing it — a pointer that vanishes
  // between steps reads as a broken view, and the position is still real.
  if (cursor.phase === "acting") ring(context, x, y, scale * 7, token(canvas, "--bs-cursor-ripple"), Math.max(1, scale));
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
