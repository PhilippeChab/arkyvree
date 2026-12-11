import { readEnv } from "./environment.ts";

/** Enough time for a stopped Fly worker machine to cold-start and answer its health probe. */
const WORKER_WAKE_TIMEOUT_MS = 5000;

/** Wakes the worker (its Flycast URL) to run a job just queued: it may be stopped. */
export function pingWorker() {
  const url = readEnv("WORKER_FLYCAST_URL");
  if (!url) return;
  fetch(url, { signal: AbortSignal.timeout(WORKER_WAKE_TIMEOUT_MS) }).catch((error) => {
    console.warn("[queue] Failed to wake worker:", error);
  });
}
