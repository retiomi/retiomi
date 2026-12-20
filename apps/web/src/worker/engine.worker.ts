// The engine worker: packs in, projections out. Nothing here touches the DOM or the network.
import { engineApi } from './engine-api.js';
import { createWorkerLoop } from './handler.js';
import type { EngineRequest } from './protocol.js';

const scope = self as unknown as { onmessage: ((e: MessageEvent<EngineRequest>) => void) | null; postMessage(m: unknown): void };
const loop = createWorkerLoop(engineApi, (message) => scope.postMessage(message));

scope.onmessage = (event) => {
  loop(event.data);
};
