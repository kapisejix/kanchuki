// RC-220 — SIGTERM only disconnected Prisma (packages/db), and once a listener exists Node no
// longer exits on the signal (node is PID 1 in the container, where the default exit never
// applies anyway). Old containers kept serving and pulling jobs on a dead pool until SIGKILL.
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { registerShutdown } from './graceful-shutdown.js';

function fakeProcess() {
  const target = new EventEmitter();
  const exit = vi.fn();
  return { target, exit };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('registerShutdown (RC-220)', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)('%s drains, then releases, then exits 0', async (sig) => {
    const { target, exit } = fakeProcess();
    const order: string[] = [];
    const step = (name: string) => async () => {
      order.push(name);
    };
    registerShutdown(
      [
        [step('server'), step('workers')],
        [step('redis'), step('db')],
      ],
      { target, exit },
    );
    target.emit(sig);
    await flush();
    expect(order).toEqual(['server', 'workers', 'redis', 'db']);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('a failing step does not stop the rest, and a second signal does not re-run', async () => {
    const { target, exit } = fakeProcess();
    const db = vi.fn(async () => {});
    registerShutdown([[async () => Promise.reject(new Error('boom'))], [db]], { target, exit });
    target.emit('SIGTERM');
    target.emit('SIGINT');
    await flush();
    expect(db).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('forces exit 1 when a step hangs past the grace period', async () => {
    const { target, exit } = fakeProcess();
    registerShutdown([[() => new Promise(() => {})]], { target, exit, graceMs: 20 });
    target.emit('SIGTERM');
    await new Promise((r) => setTimeout(r, 60));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('defaults to a 25 s grace period', () => {
    const src = readFileSync(new URL('./graceful-shutdown.ts', import.meta.url), 'utf8');
    expect(src).toContain('graceMs = 25_000');
  });
});

describe('shutdown wiring (RC-220, source pins)', () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

  it('packages/db no longer owns process signals', () => {
    const db = read('../../../../packages/db/src/client.ts');
    expect(db).not.toMatch(/process\.on\(\s*'SIG/);
    expect(db).toContain('export async function disconnectPrisma');
  });

  it('every BullMQ worker is closed by stopWorkers', () => {
    const jobs = read('../jobs/index.ts');
    const names = [...jobs.matchAll(/const (\w+Worker) = new Worker\(/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThanOrEqual(9);
    const push = jobs.slice(jobs.indexOf('workers.push('));
    for (const n of names) expect(push.slice(0, push.indexOf(');'))).toContain(n);
    expect(jobs).toMatch(/export async function stopWorkers[\s\S]{0,200}\.close\(\)/);
  });

  it('the API registers shutdown with server, workers, redis and prisma', () => {
    const api = read('../index.ts');
    const call = api.slice(api.indexOf('registerShutdown('));
    const body = call.slice(0, call.indexOf(');'));
    for (const s of ['server.close()', 'stopWorkers()', 'getRedis().quit()', 'disconnectPrisma()'])
      expect(body).toContain(s);
  });
});
