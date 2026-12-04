// Loaded by Vite only in the responsiveness benchmark.
import { NetworkClient } from '/src/client/network/NetworkClient.ts';
import { Renderer } from '/src/client/Renderer.ts';
import { decodeServerFrame, COMPACT_SUBPROTOCOL } from '/src/shared/snapshotCodec.ts';

const { port, up, down, jitter, seed, legacy, spike, periodic } = window.ggdProbeConfig;
const probe = window.ggdProbe = { inputs: [], sent: [], actions: [], snapshots: [], frames: [], sockets: [], protocols: [] };
function keep(list, item) {
  list.push(item);
  if (list.length > 2048) list.shift();
}
for (const type of ['keydown', 'keyup', 'mousedown']) {
  window.addEventListener(type, (event) => keep(probe.inputs, {
    type, key: event.code, button: event.button, at: performance.now(),
  }), true);
}
function schedule(base, direction) {
  let state = (seed ^ direction) >>> 0;
  let count = 0;
  let queue = [];
  let timer;
  function flush() {
    timer = undefined;
    while (queue.length && queue[0].at <= performance.now()) queue.shift().callback();
    if (queue.length) timer = setTimeout(flush, Math.max(0, queue[0].at - performance.now()));
  }
  return (callback) => {
    if (!base && !jitter && !spike) return callback();
    if (queue.length >= 512) throw Error('Impairment queue exceeded 512 messages');
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const lag = Math.max(0, base + (2 * state / 2 ** 32 - 1) * jitter) + (++count % 29 === 0 ? spike : 0);
    queue.push({ at: performance.now() + lag, callback });
    if (timer === undefined) timer = setTimeout(flush, lag);
  };
}
const NativeWebSocket = window.WebSocket;
window.WebSocket = class extends NativeWebSocket {
  constructor(url, protocols) {
    const hmr = protocols === 'vite-hmr';
    super(hmr ? url : `ws://127.0.0.1:${port}`, hmr || !legacy ? protocols : 'ggd-pvp-v1');
    if (hmr) return;
    this.game = true;
    this.up = schedule(up, 37);
    this.down = schedule(down, 83);
    probe.sockets.push(this);
    super.addEventListener('open', () => probe.protocols.push(this.protocol));
  }
  send(raw) {
    if (!this.game) return super.send(raw);
    const message = JSON.parse(raw);
    if (message.type === 'input') keep(probe.sent, { ...message, at: performance.now() });
    this.up(() => { if (this.readyState === NativeWebSocket.OPEN) super.send(raw); });
  }
  addEventListener(type, listener, options) {
    if (type !== 'message' || !this.game) return super.addEventListener(type, listener, options);
    return super.addEventListener(type, (event) => this.down(() => {
      if (this.readyState !== NativeWebSocket.OPEN) return;
      const at = performance.now();
      listener.call(this, event);
      const handledAt = performance.now();
      const message = decodeServerFrame(event.data, this.protocol === COMPACT_SUBPROTOCOL);
      if (message?.type === 'snapshot' || message?.type === 'welcome') {
        keep(probe.snapshots, { ...message, at, handledAt });
      }
    }), options);
  }
};

const queueAction = NetworkClient.prototype.queueAction;
if (periodic && NetworkClient.prototype.flushInput) NetworkClient.prototype.flushInput = function () {};
NetworkClient.prototype.queueAction = function (type, aim) {
  const id = this.actionId;
  const at = performance.now();
  const result = queueAction.call(this, type, aim);
  if (id !== this.actionId) keep(probe.actions, { at, id, type });
  return result;
};
const getRenderFrame = NetworkClient.prototype.getRenderFrame;
NetworkClient.prototype.getRenderFrame = function (now) {
  const { interpolation } = window.ggdProbeConfig;
  if (interpolation !== undefined) this.interpolationDelay = interpolation;
  const frame = getRenderFrame.call(this, now);
  const snapshots = this.snapshots;
  if (snapshots.length) {
    const target = now - this.interpolationDelay;
    const index = snapshots.findIndex((item) => item.receivedAt > target);
    const previous = snapshots[index - 1] ?? snapshots[index] ?? snapshots.at(-1);
    probe.selection = { occupancy: snapshots.length, underrun: index === -1, age: now - previous.receivedAt,
      tick: previous.message.tick, latestTick: snapshots.at(-1).message.tick };
  }
  return frame;
};
const renderOnline = Renderer.prototype.renderOnline;
Renderer.prototype.renderOnline = function (frame, own, world, now) {
  renderOnline.call(this, frame, own, world, now);
  keep(probe.frames, { ...frame, own, ...probe.selection, at: performance.now() });
};
await import('/src/client/main.ts');
