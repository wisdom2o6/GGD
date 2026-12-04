import { WebSocket } from 'ws';
import { parseServerMessage, PROTOCOL_VERSION, PVP_SUBPROTOCOL } from '../../src/shared/protocol.ts';
import { COMPACT_SUBPROTOCOL, decodeServerFrame } from '../../src/shared/snapshotCodec.ts';
import { Samples } from '../../src/server/metrics/ServerMetrics.ts';

// Delay complete JSON messages in FIFO order at the load client boundary.
class OrderedDelay {
  queue = [];
  timer;
  count = 0;
  constructor(delayMs, jitterMs, random, spikeMs) {
    this.delayMs = delayMs;
    this.jitterMs = jitterMs;
    this.random = random;
    this.spikeMs = spikeMs;
  }

  push(deliver) {
    if (!this.delayMs && !this.jitterMs && !this.spikeMs) {
      deliver();
      return true;
    }
    if (this.queue.length >= 512) return false;
    const delay = Math.max(0, this.delayMs + (2 * this.random() - 1) * this.jitterMs) +
      (++this.count % 29 === 0 ? this.spikeMs : 0);
    this.queue.push({ at: performance.now() + delay, deliver });
    if (!this.timer) this.schedule();
    return true;
  }

  schedule() {
    if (!this.queue.length) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const now = performance.now();
      while (this.queue.length && this.queue[0].at <= now) this.queue.shift().deliver();
      this.schedule();
    }, Math.max(1, Math.ceil(this.queue[0].at - performance.now())));
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.queue.length = 0;
  }
}

export function createMeasurements() {
  return {
    active: false, started: 0, snapshotCount: 0, snapshotBytes: 0, inboundBytes: 0, outboundBytes: 0,
    sentActions: {}, pings: 0, pongs: 0, connects: 0, expectedCloses: 0, unexpectedCloses: 0,
    capacityRetries: 0, failures: 0, errors: [], pausedTransportErrors: {},
    tcpInboundBytes: 0, decode: new Samples(65536),
    rtt: new Samples(65536), intervals: new Samples(65536), jitter: new Samples(65536),
    error(message) {
      this.failures++;
      if (this.errors.length < 32) this.errors.push(message);
    },
    report() {
      return {
        snapshotCount: this.snapshotCount, snapshotBytes: this.snapshotBytes, inboundBytes: this.inboundBytes,
        outboundBytes: this.outboundBytes, sentActions: this.sentActions, pings: this.pings, pongs: this.pongs,
        connects: this.connects, expectedCloses: this.expectedCloses, unexpectedCloses: this.unexpectedCloses,
        capacityRetries: this.capacityRetries,
        failures: this.failures, errors: this.errors, pausedTransportErrors: this.pausedTransportErrors,
        rttMs: this.rtt.summary(),
        tcpInboundBytes: this.tcpInboundBytes, snapshotDecodeMs: this.decode.summary(),
        snapshotIntervalMs: this.intervals.summary(), snapshotJitterMs: this.jitter.summary(),
      };
    },
  };
}

export class LoadClient {
  seq = 0;
  actionId = 0;
  nonce = 0;
  pendingPings = new Map();

  constructor(port, mode, measurements, { latency = 0, uplink = latency, downlink = latency,
    jitter = 0, spike = 0, random = Math.random, cohort,
    format = 'legacy', compression = 'off', trace } = {}) {
    this.measurements = measurements;
    this.cohort = cohort;
    this.mode = mode;
    this.inbound = new OrderedDelay(downlink, jitter, random, spike);
    this.outbound = new OrderedDelay(uplink, jitter, random, spike);
    const compact = format === 'compact';
    this.socket = new WebSocket(`ws://127.0.0.1:${port}`, compact ? [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL] : PVP_SUBPROTOCOL, {
      handshakeTimeout: 5000, perMessageDeflate: compression === 'on',
    });
    this.socket.on('upgrade', (response) => { this.transport = response.socket; });
    this.closed = new Promise((resolve) => { this.socket.once('close', resolve); });
    this.joined = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timed out waiting for welcome'));
        this.socket.terminate();
      }, 6500);
      this.socket.on('open', () => {
        this.initialTcpBytes = this.transport.bytesRead;
        if ((compact && this.socket.protocol !== COMPACT_SUBPROTOCOL) ||
          (compression === 'on' && this.socket.extensions !== 'permessage-deflate')) {
          reject(new Error('Requested benchmark capability was not negotiated'));
          this.socket.close();
          return;
        }
        this.send({ version: PROTOCOL_VERSION, type: 'join' });
      });
      this.socket.on('error', (error) => this.recordTransportError(error));
      this.socket.on('unexpected-response', (_request, response) => {
        this.joinError = response.statusCode === 503 ? 'UPGRADE_BUSY' : `HTTP_${response.statusCode}`;
        response.resume();
        this.socket.terminate();
      });
      this.socket.on('message', (data) => {
        if (measurements.active) {
          measurements.inboundBytes += data.byteLength;
          if (cohort) cohort.inboundBytes += data.byteLength;
        }
        if (!this.inbound.push(() => {
          const started = measurements.active ? performance.now() : 0;
          const json = data.toString();
          const message = compact ? decodeServerFrame(json, true) : parseServerMessage(json);
          if (!message) {
            measurements.error('Invalid server frame');
            return;
          }
          if (message.type === 'welcome') {
            if ((message.combatMode ?? 'PVE') !== mode) {
              reject(new Error('Unexpected combat mode'));
              this.socket.close();
              return;
            }
            clearTimeout(timeout);
            this.id = message.playerId;
            if (measurements.active) measurements.connects++;
            resolve(this);
          } else if (message.type === 'snapshot') {
            if ((message.combatMode ?? 'PVE') !== this.mode) {
              measurements.error('Snapshot combat mode mismatch');
              this.socket.close();
              return;
            }
            if (measurements.active) {
              measurements.decode.add(performance.now() - started);
              if (trace && trace.length < 256) trace.push(json);
            }
            this.receiveSnapshot(message, data.byteLength);
          } else if (message.type === 'pong') this.receivePong(message.nonce);
          else if (message.type === 'error') {
            if (this.id) measurements.error(message.code);
            else this.joinError = message.code;
          }
        })) this.delayOverflow();
      });
      this.socket.once('close', (code) => {
        if (measurements.active) this.measureTransport();
        clearTimeout(timeout);
        this.inbound.clear();
        this.outbound.clear();
        this.pendingPings.clear();
        if (measurements.active && this.id) {
          if (this.intentionalClose || this.wasSlow) measurements.expectedCloses++;
          else {
            measurements.unexpectedCloses++;
            if (cohort) cohort.unexpectedCloses++;
          }
        }
        if (!this.id) {
          const error = new Error(this.joinError ?? `Socket closed before welcome (${code})`);
          reject(Object.assign(error, { code: this.joinError }));
        }
      });
    });
  }

  measureTransport() {
    if (this.initialTcpBytes === undefined) return;
    this.measurements.tcpInboundBytes += this.transport.bytesRead - this.initialTcpBytes;
    this.initialTcpBytes = this.transport.bytesRead;
  }

  measureFromNow() {
    this.initialTcpBytes = this.transport.bytesRead;
    this.lastArrival = undefined;
    this.previousInterval = undefined;
    this.pendingPings.clear();
  }

  receiveSnapshot(snapshot, bytes) {
    this.snapshot = snapshot;
    const stats = this.measurements;
    if (!stats.active) return;
    const now = performance.now();
    stats.snapshotCount++;
    stats.snapshotBytes += bytes;
    if (this.cohort) {
      this.cohort.snapshotCount++;
      this.cohort.snapshotBytes += bytes;
    }
    if (this.lastArrival !== undefined) {
      const interval = now - this.lastArrival;
      stats.intervals.add(interval);
      this.cohort?.intervals.add(interval);
      if (this.previousInterval !== undefined) {
        const jitter = Math.abs(interval - this.previousInterval);
        stats.jitter.add(jitter);
        this.cohort?.jitter.add(jitter);
      }
      this.previousInterval = interval;
    }
    this.lastArrival = now;
  }

  input(move, aim, action) {
    const request = action ? { id: this.actionId++, type: action } : undefined;
    this.send({ version: PROTOCOL_VERSION, type: 'input', seq: this.seq++, move, aim, action: request });
  }

  ping() {
    const nonce = this.nonce++;
    this.pendingPings.set(nonce, performance.now());
    if (this.pendingPings.size > 8) this.pendingPings.delete(this.pendingPings.keys().next().value);
    this.send({ version: PROTOCOL_VERSION, type: 'ping', nonce });
  }

  receivePong(nonce) {
    const started = this.pendingPings.get(nonce);
    this.pendingPings.delete(nonce);
    if (!this.slowReceiver && nonce === this.resumeProbeNonce) {
      this.resumeProbeNonce = undefined;
      this.wasSlow = false;
    }
    if (!this.measurements.active || started === undefined || started < this.measurements.started) return;
    const rtt = performance.now() - started;
    this.measurements.rtt.add(rtt);
    this.cohort?.rtt.add(rtt);
    this.measurements.pongs++;
  }

  send(message) {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    if (!this.outbound.push(() => {
      if (this.socket.readyState !== WebSocket.OPEN) return;
      const payload = JSON.stringify(message);
      this.socket.send(payload, (error) => {
        if (error) this.recordTransportError(error);
      });
      if (!this.measurements.active) return;
      this.measurements.outboundBytes += Buffer.byteLength(payload, 'utf8');
      if (message.type === 'ping') this.measurements.pings++;
      const action = message.action?.type;
      if (action) this.measurements.sentActions[action] = (this.measurements.sentActions[action] ?? 0) + 1;
    })) this.delayOverflow();
  }

  recordTransportError(error) {
    if (this.intentionalClose || this.joinError) return;
    if (this.id && this.wasSlow && ['ECONNRESET', 'EPIPE', 'ERR_STREAM_DESTROYED'].includes(error.code)) {
      const errors = this.measurements.pausedTransportErrors;
      errors[error.code] = (errors[error.code] ?? 0) + 1;
      return;
    }
    this.measurements.error(error.message);
  }

  delayOverflow() {
    this.measurements.error('Artificial latency message queue overflow');
    this.socket.terminate();
  }

  pauseReception() {
    this.wasSlow = true;
    this.slowReceiver = true;
    this.resumeProbeNonce = undefined;
    this.socket.pause();
  }

  resumeReception() {
    this.slowReceiver = false;
    this.socket.resume();
    // Buffered snapshots may arrive before a close that happened during the pause.
    // A pong for this new ping proves the server was reachable after resuming.
    this.resumeProbeNonce = this.nonce;
    this.ping();
  }

  async close() {
    this.intentionalClose = true;
    this.inbound.clear();
    this.outbound.clear();
    if (this.socket.readyState === WebSocket.CLOSED) return;
    this.socket.resume();
    this.socket.close();
    const deadline = setTimeout(() => this.socket.terminate(), 1200);
    try {
      await this.closed;
    } finally {
      clearTimeout(deadline);
    }
  }
}
