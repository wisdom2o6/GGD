import { WORLD_SCOPED_MESSAGES } from '../../src/shared/worldProtocol.ts';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, PVP_SUBPROTOCOL, readObject } from '../../src/shared/protocol.ts';
import { COMPACT_SUBPROTOCOL, decodeServerObject } from '../../src/shared/snapshotCodec.ts';
import { AUTH_COMPACT_PROTOCOL, AUTH_LEGACY_PROTOCOL, AUTH_PATH, parseAuthServer } from '../../src/shared/authProtocol.ts';
import { AUTH_CLASSES_PROTOCOL, AUTH_INVENTORY_PROTOCOL, AUTH_WORLD_PROTOCOL, parseInventoryState } from '../../src/shared/inventoryProtocol.ts';
import { AUTH_QUEST_PROTOCOL, parseQuestServer } from '../../src/shared/questProtocol.ts';
import { parseShopServer } from '../../src/shared/shopProtocol.ts';
import { parseCultivationServer } from '../../src/shared/cultivationProtocol.ts';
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
    capacityRetries: 0, failures: 0, errors: [], pausedTransportErrors: {}, unexpectedCloseCauses: {},
    tcpInboundBytes: 0, decode: new Samples(65536),
    rtt: new Samples(65536), intervals: new Samples(65536), jitter: new Samples(65536),
    authHandshake: new Samples(), authJoin: new Samples(), authInitial: new Samples(),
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
        unexpectedCloseCauses: this.unexpectedCloseCauses,
        rttMs: this.rtt.summary(),
        tcpInboundBytes: this.tcpInboundBytes, snapshotDecodeMs: this.decode.summary(),
        snapshotIntervalMs: this.intervals.summary(), snapshotJitterMs: this.jitter.summary(),
        authHandshakeMs: this.authHandshake.summary(), authJoinMs: this.authJoin.summary(), authInitialMs: this.authInitial.summary(),
      };
    },
  };
}

export class LoadClient {
  seq = 0;
  actionId = 0;
  nonce = 0;
  mapGeneration = 0;
  pendingPings = new Map();

  constructor(port, mode, measurements, { latency = 0, uplink = latency, downlink = latency,
    jitter = 0, spike = 0, random = Math.random, cohort,
    format = 'legacy', compression = 'off', trace, auth, endpoint = `ws://127.0.0.1:${port}`, ca } = {}) {
    this.measurements = measurements;
    this.cohort = cohort;
    this.mode = mode;
    this.inbound = new OrderedDelay(downlink, jitter, random, spike);
    this.outbound = new OrderedDelay(uplink, jitter, random, spike);
    this.expandedWorld = auth?.expandedWorld === true;
    const compact = this.expandedWorld || auth?.inventory || auth?.quests || format === 'compact';
    const protocol = this.expandedWorld ? AUTH_WORLD_PROTOCOL : auth?.classes ? AUTH_CLASSES_PROTOCOL : auth?.inventory ? AUTH_INVENTORY_PROTOCOL : auth?.quests ? AUTH_QUEST_PROTOCOL : auth ? (auth.characterId ? (compact ? AUTH_COMPACT_PROTOCOL : AUTH_LEGACY_PROTOCOL)
      : (compact ? 'ggd-auth-v1-compact-1' : 'ggd-auth-v1-legacy'))
      : (compact ? [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL] : PVP_SUBPROTOCOL);
    this.socket = new WebSocket(`${endpoint}${auth ? AUTH_PATH : ''}`, protocol, {
      handshakeTimeout: 5000, perMessageDeflate: compression === 'on', origin: auth?.origin, ca,
    });
    this.socket.on('upgrade', (response) => { this.transport = response.socket; });
    this.closed = new Promise((resolve) => { this.socket.once('close', resolve); });
    this.joined = new Promise((resolve, reject) => {
      let authStarted;
      let joinStarted;
      let joined = false;
      const timeout = setTimeout(() => {
        reject(new Error('Timed out waiting for welcome'));
        this.socket.terminate();
      }, 6500);
      this.socket.on('open', () => {
        this.initialTcpBytes = this.transport.bytesRead;
        if (((compact || auth) && this.socket.protocol !== (auth ? protocol : COMPACT_SUBPROTOCOL)) ||
          (compression === 'on' && this.socket.extensions !== 'permessage-deflate')) {
          reject(new Error('Requested benchmark capability was not negotiated'));
          this.socket.close();
          return;
        }
        if (auth) {
          authStarted = performance.now();
          this.send({ version: PROTOCOL_VERSION, type: 'auth', accessToken: auth.token });
        } else this.send({ version: PROTOCOL_VERSION, type: 'join' });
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
          const object = readObject(json);
          if (this.expandedWorld && object?.type === 'map_transition') {
            this.pendingMap = object.map;
            this.mapGeneration = object.generation;
            this.afterMapTick = object.afterTick;
            this.snapshot = undefined;
            return;
          }
          if (this.expandedWorld && object?.type === 'map_ready') {
            this.map = this.pendingMap;
            this.pendingMap = undefined;
            this.travels = (this.travels ?? 0) + 1;
            return;
          }
          if (this.expandedWorld && object?.type === 'travel_rejected') {
            this.travelRejection = object.reason;
            return;
          }
          const inventory = auth?.inventory && parseInventoryState(object);
          if (inventory) {
            if (inventory.type === 'inventory_state') this.inventory = inventory.inventory;
            if (inventory.requestId !== undefined) {
              this.inventoryReplies ??= new Map();
              if (this.inventoryReplies.size >= 16) this.inventoryReplies.delete(this.inventoryReplies.keys().next().value);
              this.inventoryReplies.set(inventory.requestId, inventory.type);
            }
            return;
          }
          const shop = auth?.inventory && parseShopServer(object);
          if (shop) {
            if (shop.type === 'shop_result') {
              this.shopReplies ??= [];
              if (this.shopReplies.length === 16) this.shopReplies.shift();
              this.shopReplies.push(shop);
            } else this.shopAccess = shop;
            return;
          }
          const cultivation = auth?.inventory && parseCultivationServer(object);
          if (cultivation) {
            if (cultivation.type === 'cultivation_result') {
              this.cultivationReplies ??= [];
              if (this.cultivationReplies.length === 16) this.cultivationReplies.shift();
              this.cultivationReplies.push(cultivation);
            } else if (cultivation.type === 'cultivation_state') {
              this.cultivation = cultivation.view;
              if (cultivation.opened) this.altarOpen = true;
            } else this.altarOpen = false;
            return;
          }
          const quest = (auth?.quests || auth?.inventory) && parseQuestServer(object);
          if (quest) {
            if (quest.type === 'quest_state') this.journal = quest.journal;
            if (quest.requestId !== undefined) this.questReply = quest;
            return;
          }
          const control = auth && parseAuthServer(object);
          if (control) {
            if (control.type === 'auth_result') {
              measurements.authHandshake.add(performance.now() - authStarted);
              joinStarted = performance.now();
              this.send({ version: PROTOCOL_VERSION, type: 'join', characterId: auth.characterId, destination: auth.destination });
            } else if (control.type === 'initial_sync' && this.snapshot?.tick === control.tick) {
              if (this.pendingMap && this.holdTravelAck) {
                this.travelChallenge = control;
                return;
              }
              if (!this.pendingMap) measurements.authInitial.add(performance.now() - joinStarted);
              this.send({ version: PROTOCOL_VERSION, type: 'sync_ack', syncId: control.syncId, tick: control.tick });
              joined = true;
              clearTimeout(timeout);
              if (measurements.active && !this.pendingMap) measurements.connects++;
              resolve(this);
            } else if (control.type === 'character_progress') {
              this.progress = control.progress;
              if (control.gained) this.rewardNotices = (this.rewardNotices ?? 0) + 1;
            } else if (control.type === 'auth_renew_result') this.renewResult?.('OK');
            return;
          }
          const message = decodeServerObject(object, compact);
          if (!message) {
            if (object?.t === 's1') measurements.onInvalidSnapshot?.(object, compact);
            measurements.error('Invalid server frame');
            return;
          }
          if (message.type === 'welcome') {
            if ((message.combatMode ?? 'PVE') !== mode) {
              reject(new Error('Unexpected combat mode'));
              this.socket.close();
              return;
            }
            this.id = message.playerId;
            this.map = message.map;
            this.admission = message.admission;
            if (auth) measurements.authJoin.add(performance.now() - joinStarted);
            else {
              joined = true;
              clearTimeout(timeout);
              if (measurements.active) measurements.connects++;
              resolve(this);
            }
          } else if (message.type === 'snapshot') {
            if (this.expandedWorld && (message.map !== (this.pendingMap ?? this.map) || message.tick <= (this.afterMapTick ?? -1))) {
              measurements.error('Snapshot belongs to another map generation');
              return;
            }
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
            if (this.renewResult && ['AUTH_BUSY', 'AUTH_UNAVAILABLE', 'AUTH_RATE_LIMITED', 'AUTH_STALE'].includes(message.code)) {
              this.renewResult(message.code);
            } else if (joined) measurements.error(message.code);
            else this.joinError = message.code;
          }
        })) this.delayOverflow();
      });
      this.socket.once('close', (code, reason) => {
        if (measurements.active) this.measureTransport();
        clearTimeout(timeout);
        this.inbound.clear();
        this.outbound.clear();
        this.pendingPings.clear();
        this.renewResult?.('CLOSED');
        if (measurements.active && this.id) {
          if (this.intentionalClose || this.wasSlow) measurements.expectedCloses++;
          else {
            measurements.unexpectedCloses++;
            const closeReason = reason?.toString();
            const cause = ['AUTH_EXPIRED', 'AUTH_REVOKED', 'AUTH_UNAVAILABLE'].includes(closeReason) ? closeReason
              : [1001, 1006, 1013, 4401].includes(code) ? String(code) : 'other';
            measurements.unexpectedCloseCauses[cause] = (measurements.unexpectedCloseCauses[cause] ?? 0) + 1;
            if (cohort) cohort.unexpectedCloses++;
          }
        }
        if (!joined) {
          const error = new Error(this.joinError ?? `Socket closed before welcome (${code})`);
          reject(Object.assign(error, { code: this.joinError }));
        }
      });
    });
  }

  renew(accessToken) {
    return new Promise(resolve => {
      const timeout = setTimeout(() => this.renewResult?.('TIMEOUT'), 5500);
      this.renewResult = result => {
        clearTimeout(timeout);
        this.renewResult = undefined;
        resolve(result);
      };
      this.send({ version: PROTOCOL_VERSION, type: 'auth_renew', accessToken });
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

  travel(portal) {
    this.travelRejection = undefined;
    this.send({ version: PROTOCOL_VERSION, type: 'map_travel', portal, generation: this.mapGeneration });
  }

  send(message) {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    if (!this.outbound.push(() => {
      if (this.socket.readyState !== WebSocket.OPEN) return;
      const payload = JSON.stringify(this.expandedWorld && WORLD_SCOPED_MESSAGES.has(message.type) ?
        { generation: this.mapGeneration, ...message } : message);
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
