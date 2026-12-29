import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Protocol } from '../browser/raw-browser.ts';

function fixture(reply: (method: string) => object | 'disconnect') {
  const requests: { method: string; params: object; sessionId: string }[] = [];
  const socket = Object.assign(new EventTarget(), {
    readyState: Number(WebSocket.OPEN),
    send(message: string) {
      const { id, method, params, sessionId } = JSON.parse(message);
      requests.push({ method, params, sessionId });
      const response = reply(method);
      if (response === 'disconnect') {
        socket.readyState = WebSocket.CLOSED;
        socket.dispatchEvent(new Event('close'));
        return;
      }
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id, ...response }) }));
    },
  });
  return { protocol: new Protocol(socket as WebSocket), requests };
}

const handle = { result: { result: { objectId: 'global' } } };
const detached = { error: { message: 'Target detached during release' } };

test('Protocol.call sends structured arguments separately and preserves a result if cleanup fails', async () => {
  const input = { title: 'A "quote", a backslash \\ and a newline\n', ids: [1, 2] };
  const callback = async (data: typeof input) => data.title;
  const { protocol, requests } = fixture(method => {
    if (method === 'Runtime.evaluate') return handle;
    if (method === 'Runtime.callFunctionOn') return { result: { result: { value: input.title } } };
    return detached;
  });
  assert.equal(await protocol.call('worker', input, callback), input.title);
  assert.deepEqual(requests, [
    { method: 'Runtime.evaluate', params: { expression: 'globalThis' }, sessionId: 'worker' },
    { method: 'Runtime.callFunctionOn', params: {
      objectId: 'global', functionDeclaration: callback.toString(), arguments: [{ value: input }],
      awaitPromise: true, returnByValue: true,
    }, sessionId: 'worker' },
    { method: 'Runtime.releaseObject', params: { objectId: 'global' }, sessionId: 'worker' },
  ]);
});

test('Protocol.call preserves the callback exception when releasing its handle also fails', async () => {
  const { protocol, requests } = fixture(method => {
    if (method === 'Runtime.evaluate') return handle;
    if (method === 'Runtime.callFunctionOn') return { result: { exceptionDetails: { text: 'Callback failed' } } };
    return detached;
  });
  await assert.rejects(protocol.call('worker', 1, n => n), /Callback failed/);
  assert.equal(requests.at(-1)?.method, 'Runtime.releaseObject');
});

test('Protocol.call stops before invoking or releasing an invalid handle', async () => {
  for (const [result, expected] of [
    [{ exceptionDetails: { text: 'Evaluation failed' } }, /Evaluation failed/],
    [{ result: {} }, /Missing global object ID/],
  ] as const) {
    const { protocol, requests } = fixture(() => ({ result }));
    await assert.rejects(protocol.call('worker', 1, n => n), expected);
    assert.deepEqual(requests.map(r => r.method), ['Runtime.evaluate']);
  }
});

test('Protocol.call does not wait for cleanup on a closed socket', { timeout: 2000 }, async () => {
  const { protocol, requests } = fixture(method => method === 'Runtime.evaluate' ? handle : 'disconnect');
  await assert.rejects(protocol.call('worker', 1, n => n), /Browser protocol closed/);
  assert.deepEqual(requests.map(r => r.method), ['Runtime.evaluate', 'Runtime.callFunctionOn']);
});
