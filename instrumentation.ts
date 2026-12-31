// Next.js instrumentation hook: start the raw-data folder watcher once per server process.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as unknown as { __finnWatcherStarted?: boolean };
  if (g.__finnWatcherStarted) return;
  g.__finnWatcherStarted = true;
  const { startWatcher } = await import("./lib/watcher");
  startWatcher();
}
