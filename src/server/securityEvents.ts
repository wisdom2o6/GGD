import { writeSync } from 'node:fs';
import { Writable } from 'node:stream';
import { parentPort, Worker, workerData } from 'node:worker_threads';

export type SecurityEventCategory = 'auth_rejected' | 'rate_limited' | 'refresh_rejected' |
  'session_revoked' | 'admission_rejected' | 'character_unavailable' | 'controller_revoked' |
  'gameplay_rejected' | 'persistence_conflict' | 'transaction_uncertain' | 'final_save_failed' | 'shutdown_incomplete';
export type ReportSecurityEvent = (category: SecurityEventCategory, code: string, correlationId?: string) => void;

const eventsPerSecond = 32;
const outcomeCode = /^[A-Z][A-Z0-9_]{0,31}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function createSecurityEvents(sink: Writable) {
  let windowStart = performance.now();
  let accepted = 0;
  let omitted = 0;
  let pending: string[] = [];
  let scheduled: NodeJS.Immediate | undefined;
  let writing = false;
  let unavailable = false;

  function disable() {
    unavailable = true;
    pending = [];
  }
  sink.on('error', disable);

  function flush() {
    scheduled = undefined;
    if (unavailable || !pending.length) return;
    const batch = pending;
    pending = [];
    if (writing || sink.writableNeedDrain) {
      omitted = Math.min(Number.MAX_SAFE_INTEGER, omitted + batch.length);
      return;
    }
    if (omitted) {
      batch.unshift(JSON.stringify({ event: 'security_events_omitted', timestamp: new Date().toISOString(), count: omitted }));
      omitted = 0;
    }
    writing = true;
    try {
      sink.write(batch.join('\n') + '\n', (error?: Error | null) => {
        writing = false;
        if (error) disable();
        sink.emit('security-write-finished');
      });
    } catch {
      disable();
    }
  }

  const report: ReportSecurityEvent = (category, code, correlationId) => {
    if (unavailable) return;
    const now = performance.now();
    if (now - windowStart >= 1000) {
      accepted = 0;
      windowStart = now;
    }
    if (accepted >= eventsPerSecond || pending.length >= eventsPerSecond || writing || sink.writableNeedDrain) {
      omitted = Math.min(Number.MAX_SAFE_INTEGER, omitted + 1);
      return;
    }
    accepted++;
    pending.push(JSON.stringify({ event: 'security_event', timestamp: new Date().toISOString(), category,
      code: outcomeCode.test(code) ? code : 'UNKNOWN',
      correlationId: correlationId && uuid.test(correlationId) ? correlationId : undefined }));
    scheduled ??= setImmediate(flush);
  };
  async function drain(deadline: number) {
    if (scheduled) {
      clearImmediate(scheduled);
      flush();
    }
    if (!writing || unavailable) return;
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        sink.off('security-write-finished', done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, Math.min(100, deadline - performance.now())));
      sink.once('security-write-finished', done);
    });
  }
  return { report, drain };
}

// Stderr can be synchronous on supported platforms. Keep its writes off the
// simulation thread, with one acknowledged batch in flight.
export function createSecurityStderr() {
  const worker = new Worker(new URL(import.meta.url), { workerData: 'security-stderr' });
  let acknowledge: ((error?: Error | null) => void) | undefined;
  const sink = new Writable({
    write(chunk, _encoding, done) {
      acknowledge = done;
      try { worker.postMessage(chunk); }
      catch { finish(false); }
    },
  });
  function finish(ok: boolean) {
    const done = acknowledge;
    acknowledge = undefined;
    done?.(ok ? undefined : new Error('Security event sink unavailable'));
  }
  worker.on('message', finish);
  worker.on('error', () => { finish(false); sink.destroy(); });
  worker.on('exit', () => { finish(false); sink.destroy(); });
  worker.unref();
  return sink;
}

if (parentPort && workerData === 'security-stderr') {
  const port = parentPort;
  port.on('message', (bytes: Uint8Array) => {
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const written = writeSync(2, bytes, offset, bytes.length - offset);
        if (written <= 0) throw Error('Security event sink closed');
        offset += written;
      }
      port.postMessage(true);
    } catch {
      port.postMessage(false);
    }
  });
}
