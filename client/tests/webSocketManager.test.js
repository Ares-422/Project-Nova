import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// Minimal WebSocket stand-in that the tests drive by hand.
class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    FakeWebSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  close() {
    this.readyState = 3;
  }
  send() {}
}

let realWS;
beforeEach(() => {
  realWS = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket;
  FakeWebSocket.instances = [];
});
afterEach(() => {
  globalThis.WebSocket = realWS;
});

const { WebSocketManager } = await import('../src/managers/WebSocketManager.js');

test('reports connecting -> open and loss with a wait time', () => {
  const ws = new WebSocketManager();
  const events = [];
  ws.onStatusChange((e) => events.push(`${e.status}:${e.attempt}:${e.retryInMs}`));
  ws.connect('main', 'ws://localhost:8000/ws', () => {});
  FakeWebSocket.instances[0].open();
  FakeWebSocket.instances[0].drop();
  assert.deepEqual(events, ['connecting:0:0', 'open:0:0', 'closed:0:1000']);
  ws.dispose();
});

test('Backoff grows with each failed attempt and is reset after success', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ws = new WebSocketManager();
  const waits = [];
  ws.onStatusChange((e) => {
    if (e.status === 'closed' && e.retryInMs) waits.push(e.retryInMs);
  });
  ws.connect('main', 'ws://localhost:8000/ws', () => {});

  for (let i = 0; i < 4; i++) {
    const sock = FakeWebSocket.instances.at(-1);
    sock.drop();
    t.mock.timers.tick(waits.at(-1));
  }
  assert.deepEqual(waits, [1000, 1500, 2250, 3375]);

  // Successful connection -> next loss starts again at the base
  const sock = FakeWebSocket.instances.at(-1);
  sock.open();
  sock.drop();
  assert.equal(waits.at(-1), 1000);
  ws.dispose();
});

test('Backoff is capped from above', () => {
  const ws = new WebSocketManager();
  ws.maxReconnectDelay = 2000;
  const waits = [];
  ws.onStatusChange((e) => {
    if (e.status === 'closed' && e.retryInMs) waits.push(e.retryInMs);
  });
  ws.connect('main', 'ws://localhost:8000/ws', () => {}, null, null, null, 10);
  FakeWebSocket.instances[0].drop();
  assert.equal(waits[0], 2000);
  ws.dispose();
});
