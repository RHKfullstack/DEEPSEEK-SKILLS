/** Public surface of the opt-in authoritative realtime gateway module. */

export { startRealtimeGateway } from "./server.mjs";
export { RealtimeClient } from "./client.mjs";
export { AuthoritativeSimulation, stepPlayerMovement, normalizeMoveVector, distance2D, enemyPositionAtTick } from "./simulation.mjs";
export { PredictionController } from "./prediction.mjs";
export { SnapshotInterpolator } from "./interpolation.mjs";
export { attachWebSocketServer, WebSocketConnection, websocketAcceptKey } from "./transport.mjs";
export { startImpairmentRelay, DROP_TYPES, mulberry32 } from "./impairment.mjs";
export * from "./protocol.mjs";
