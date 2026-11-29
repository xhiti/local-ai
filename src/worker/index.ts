/**
 * Worker entry. Bundled as `dist/worker.js`; the provider starts it with
 * `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`.
 */
import type { WorkerRequest } from "../core/protocol";
import { createWorkerHost, type TransformersLike } from "./host";

/** The parts of `DedicatedWorkerGlobalScope` used here (the DOM lib types `self` as `Window`). */
declare const self: {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<WorkerRequest>) => void): void;
};

const host = createWorkerHost(
  () => import("@huggingface/transformers") as unknown as Promise<TransformersLike>,
  (reply, transfer) => self.postMessage(reply, transfer ?? []),
);

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  void host.handle(event.data);
});
