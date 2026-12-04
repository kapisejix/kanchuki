// RC-220: on SIGTERM (Railway deploy/stop) or SIGINT (Ctrl+C) stop taking work, let in-flight
// requests/jobs finish, release Redis + Postgres, then exit. Stages run in order; steps inside a
// stage run in parallel and a failed step never blocks the rest. A step that hangs past graceMs
// forces exit 1 — a job killed that way is re-run by BullMQ's stalled-job check.
// `once`: a second Ctrl+C in dev falls through to Node's default and kills at once.
type Step = () => Promise<unknown>;

interface ShutdownOptions {
  graceMs?: number;
  target?: Pick<NodeJS.Process, 'once'> | NodeJS.EventEmitter;
  exit?: (code: number) => void;
  log?: (msg: string) => void;
}

export function registerShutdown(
  stages: Step[][],
  {
    graceMs = 25_000,
    target = process,
    exit = (code) => process.exit(code),
    log = console.info,
  }: ShutdownOptions = {},
): void {
  let started = false;
  const run = async (signal: string) => {
    if (started) return;
    started = true;
    log(`[shutdown] ${signal} received — draining (grace ${graceMs} ms)`);
    setTimeout(() => {
      log('[shutdown] grace period over — forcing exit');
      exit(1);
    }, graceMs).unref();
    for (const stage of stages) await Promise.allSettled(stage.map((step) => step()));
    exit(0);
  };
  for (const sig of ['SIGTERM', 'SIGINT'] as const) target.once(sig, () => void run(sig));
}
