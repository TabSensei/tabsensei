// Minimal CDP harness: no Playwright auto-attachment to tabs/service workers.
// Used to distinguish browser fixtures from production behavior and observe idle.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

export class Protocol {
  private next = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  readonly events: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  private socket: WebSocket;
  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener('message', event => {
      const data = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string }; method: string; params: Record<string, unknown>; sessionId?: string };
      if (data.id !== undefined) {
        const request = this.pending.get(data.id); this.pending.delete(data.id);
        if (data.error) request?.reject(new Error(data.error.message)); else request?.resolve(data.result);
      } else this.events.push(data);
    });
    socket.addEventListener('close', () => {
      for (const request of this.pending.values()) request.reject(new Error('Browser protocol closed'));
      this.pending.clear();
    });
  }
  async send<T = Record<string, unknown>>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    // WebSocket.send silently drops messages once the connection starts closing.
    if (this.socket.readyState !== WebSocket.OPEN) throw new Error('Browser protocol closed');
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: value => resolve(value as T), reject });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  async evaluate<T>(sessionId: string, expression: string): Promise<T> {
    const result = await this.send<{ result: { value: T }; exceptionDetails?: unknown }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  // The callback runs in the target and must be self-contained. Send fixture data by value.
  async call<A, T>(sessionId: string, arg: A, fn: (arg: A) => T | Promise<T>): Promise<T> {
    const target = await this.send<{ result: { objectId?: string }; exceptionDetails?: unknown }>(
      'Runtime.evaluate', { expression: 'globalThis' }, sessionId);
    if (target.exceptionDetails) throw new Error(JSON.stringify(target.exceptionDetails));
    const objectId = target.result?.objectId;
    if (!objectId) throw new Error('Missing global object ID');
    try {
      const result = await this.send<{ result: { value: T }; exceptionDetails?: unknown }>('Runtime.callFunctionOn', {
        objectId, functionDeclaration: fn.toString(), arguments: [{ value: arg }], awaitPromise: true, returnByValue: true,
      }, sessionId);
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    } finally {
      // A detached target has already discarded the handle. Preserve the callback outcome.
      await this.send('Runtime.releaseObject', { objectId }, sessionId).catch(() => {});
    }
  }
  close() { this.socket.close(); }
}
export async function poll<T>(check: () => Promise<T | undefined>, timeout = 15000): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check(); if (value !== undefined) return value;
    if (Date.now() >= deadline) throw new Error('Timed out waiting for browser state');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}
export interface TargetInfo { targetId: string; type: string; url: string; title: string }
export async function launchRaw(directory: string, options: { executable?: string; stable?: boolean; headless?: boolean; dark?: boolean } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'tabsensei-raw-'));
  const executable = options.executable ?? process.env['TABSENSEI_CHROMIUM_PATH'] ?? chromium.executablePath();
  const stable = options.stable ?? process.env['TABSENSEI_STABLE'] === '1';
  const path = resolve(directory);
  const child = spawn(executable, [
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--disable-default-apps', '--disable-audio-output',
    ...(options.headless ? ['--headless=new'] : []), ...(options.dark ? ['--force-dark-mode'] : []),
    ...(stable ? ['--enable-unsafe-extension-debugging'] : [`--load-extension=${path}`]), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let logs = ''; child.stderr.on('data', data => { logs += String(data); });
  let protocol: Protocol | undefined;
  async function close() {
    if (child.exitCode === null && child.signalCode === null) {
      await protocol?.send('Browser.close').catch(() => {});
      await Promise.race([new Promise<void>(resolve => child.once('exit', () => resolve())), new Promise<void>(resolve => setTimeout(resolve, 2000))]);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    protocol?.close(); await rm(profile, { recursive: true, force: true });
  }
  try {
    const address = await poll(async () => {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Browser exited: ${logs}`);
      try { const [port, endpoint] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); return `ws://127.0.0.1:${port}${endpoint}`; }
      catch { return undefined; }
    });
    const socket = new WebSocket(address);
    await new Promise<void>((resolve, reject) => { socket.addEventListener('open', () => resolve(), { once: true }); socket.addEventListener('error', () => reject(new Error('WebSocket failed')), { once: true }); });
    protocol = new Protocol(socket);
    let extensionId = createHash('sha256').update(path).digest('hex').slice(0,32).replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + parseInt(digit,16)));
    if (stable) extensionId = (await protocol.send<{id:string}>('Extensions.loadUnpacked', { path })).id;
    const cdp = protocol;
    async function targets() { return (await cdp.send<{ targetInfos: TargetInfo[] }>('Target.getTargets')).targetInfos; }
    const worker = await poll(async () => (await targets()).find(target => target.type === 'service_worker' && target.url === `chrome-extension://${extensionId}/background.js`));
    const version = await cdp.send<{ product: string }>('Browser.getVersion');
    async function attach(targetId: string) { return (await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId; }
    return { cdp, worker, profile, version: version.product, targets, attach, close, logs: () => logs };
  } catch (error) { await close(); throw new Error(`${String(error)}\n${logs.slice(-5000)}`); }
}
