import { render, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LiveBrowserView } from "./live-browser-view";

vi.mock("@/features/workspace/workspace-api", () => ({ workspaceApi: { runLiveViewUrl: () => "https://backend.test/v1/live/run-a" } }));

class FakeSocket {
  static last: FakeSocket;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  close = vi.fn();
  constructor() { FakeSocket.last = this; }
}

const context = {
  drawImage: vi.fn(), beginPath: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText: vi.fn(),
  arc: vi.fn<(x: number, y: number, radius: number, start: number, end: number) => void>(),
  roundRect: vi.fn<(left: number, top: number, width: number, height: number, radius: number) => void>(),
  measureText: vi.fn(() => ({ width: 90 })),
  // The pointer is a transformed path, not a circle.
  save: vi.fn(), restore: vi.fn(), translate: vi.fn(), closePath: vi.fn(),
  scale: vi.fn<(x: number, y: number) => void>(),
  moveTo: vi.fn<(x: number, y: number) => void>(),
  lineTo: vi.fn<(x: number, y: number) => void>(),
  lineWidth: 0, lineJoin: "", strokeStyle: "", fillStyle: "", font: "", textBaseline: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("createImageBitmap", vi.fn(() => Promise.resolve({ width: 800, height: 600, close: vi.fn() })));
  HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as HTMLCanvasElement["getContext"];
});

async function pushFrame(frame: Record<string, unknown>) {
  render(<LiveBrowserView projectId="project-a" environmentId="env-a" runId="run-a" />);
  FakeSocket.last.onmessage?.({ data: JSON.stringify({ type: "frame", data: btoa("jpeg-bytes"), ...frame }) } as MessageEvent<string>);
  await waitFor(() => expect(context.drawImage).toHaveBeenCalled());
}

const arcs = () => context.arc.mock.calls;

it("draws the measured cursor at the normalized point on the frame it arrived with", async () => {
  await pushFrame({ cursor: { x: 0.42, y: 0.31, phase: "aiming", action: "click" } });
  // Fractions times the canvas's own size: the engine measured, FE only scales.
  expect(arcs().every(([x, y]) => x === 0.42 * 800 && y === 0.31 * 600)).toBe(true);
  expect(context.arc).toHaveBeenCalled();
  // The arrow's tip is translated to that same measured point.
  expect(context.translate).toHaveBeenCalledWith(0.42 * 800, 0.31 * 600);
  expect(context.lineTo).toHaveBeenCalled();
});

it("draws an arrow pointer rather than a bare dot", async () => {
  await pushFrame({ cursor: { x: 0.5, y: 0.5, phase: "aiming", action: "click" } });
  // Six lineTo calls close the seven-point arrow; a circle would need none.
  expect(context.lineTo.mock.calls.length).toBe(6);
  expect(context.moveTo).toHaveBeenCalledWith(0, 0);
  // Scaled with the frame so it stays findable when the canvas is displayed small.
  const [scaleX] = context.scale.mock.calls[0] ?? [0];
  expect(scaleX).toBeGreaterThan(1);
});

it("keeps resting the pointer at its last measured place instead of hiding it", async () => {
  await pushFrame({ cursor: { x: 0.25, y: 0.75, phase: "idle", action: "click" } });
  // A pointer that vanishes between steps reads as a broken view.
  expect(context.translate).toHaveBeenCalledWith(0.25 * 800, 0.75 * 600);
  expect(context.lineTo).toHaveBeenCalled();
});

it("draws nothing but the frame when no cursor was measured", async () => {
  await pushFrame({});
  // Absent means draw nothing — never the last known place.
  expect(context.arc).not.toHaveBeenCalled();
});

it("distinguishes the strike from the aim by shape, not by colour alone", async () => {
  await pushFrame({ cursor: { x: 0.5, y: 0.5, phase: "aiming", action: "click" } });
  const aiming = arcs().map(([, , radius]) => radius);
  vi.clearAllMocks();
  await pushFrame({ cursor: { x: 0.5, y: 0.5, phase: "acting", action: "click" } });
  const acting = arcs().map(([, , radius]) => radius);

  expect(acting.length).toBe(aiming.length + 1);
  expect(Math.max(...acting)).toBeGreaterThan(Math.max(...aiming));
});

it("names the control in a plate beside the dot", async () => {
  await pushFrame({ cursor: { x: 0.5, y: 0.5, phase: "aiming", action: "click", label: "Submit order" } });
  expect(context.roundRect).toHaveBeenCalled();
  expect(context.fillText).toHaveBeenCalledWith("Submit order", expect.any(Number), expect.any(Number));
});

it("keeps the plate inside the frame for a control against the right edge", async () => {
  await pushFrame({ cursor: { x: 1, y: 0.5, phase: "aiming", action: "click", label: "Submit order" } });
  const [plate] = context.roundRect.mock.calls;
  if (!plate) throw new Error("the label plate was never drawn");
  const [left, , width] = plate;
  expect(left).toBeGreaterThanOrEqual(0);
  expect(left + width).toBeLessThanOrEqual(800);
});

it("clamps an out-of-range coordinate inside the canvas instead of trusting it", async () => {
  await pushFrame({ cursor: { x: 1.8, y: -0.4, phase: "aiming", action: "click" } });
  expect(arcs().every(([x, y]) => x === 800 && y === 0)).toBe(true);
  expect(context.arc).toHaveBeenCalled();
});

it("draws no cursor at all for a non-finite coordinate", async () => {
  // JSON has no NaN, so a hostile or broken sender has to send null or a string.
  await pushFrame({ cursor: { x: null, y: 0.3, phase: "aiming", action: "click" } });
  expect(context.arc).not.toHaveBeenCalled();
});
