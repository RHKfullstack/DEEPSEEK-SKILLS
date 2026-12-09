// Client-side prediction and the reconciliation loop for the local player.
import type { InputFrame, InputState, Snapshot } from "./types.js";

export function recordInput(state: InputState, frame: InputFrame): void {
  state.pending.push({ ...frame, seq: state.nextSeq });
  state.nextSeq += 1;
}

export function reconcile(state: InputState, ackedSeq: number, authoritative: Snapshot): void {
  state.position = authoritative.position;
  for (const frame of state.pending) {
    if (frame.seq > ackedSeq) state.position = simulate(state.position, frame);
  }
  state.pending = state.pending.filter((frame) => frame.seq > ackedSeq);
}