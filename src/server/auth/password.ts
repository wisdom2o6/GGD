import { argon2id, hash, verify } from 'argon2';
import { randomBytes } from 'node:crypto';
import { AuthError } from './policy.ts';
import type { AuthConfig } from './config.ts';

interface Waiter {
  start(): void;
  cancel(): void;
}

type PasswordConfig = Pick<AuthConfig, 'memoryCost' | 'timeCost' | 'parallelism' | 'hashConcurrency' | 'hashQueueMax'>;

export class PasswordService {
  private active = 0;
  private peakActive = 0;
  private peakQueue = 0;
  private readonly queue = new Set<Waiter>();
  private readonly config: PasswordConfig;
  private readonly measure?: (ms: number) => void;

  constructor(config: PasswordConfig, measure?: (ms: number) => void) {
    this.config = config;
    this.measure = measure;
  }

  get usage() {
    return { active: this.active, queued: this.queue.size, peakActive: this.peakActive, peakQueue: this.peakQueue };
  }

  hash(password: string, signal?: AbortSignal) {
    return this.run(() => hash(password, {
      type: argon2id, hashLength: 32, salt: randomBytes(16),
      memoryCost: this.config.memoryCost, timeCost: this.config.timeCost, parallelism: this.config.parallelism,
    }), signal);
  }

  verify(encoded: string, password: string, signal?: AbortSignal) {
    // Bound costs from persistent hashes before passing them to the native library.
    const costs = /^\$argon2id\$v=19\$m=(\d{1,5}),t=([2-4]),p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/.exec(encoded);
    if (!costs || +costs[1] < 19456 || +costs[1] > 65536) return Promise.resolve(false);
    return this.run(() => verify(encoded, password), signal);
  }

  private async run<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    if (this.active < this.config.hashConcurrency) {
      this.active++;
      this.peakActive = Math.max(this.peakActive, this.active);
    } else {
      if (this.queue.size >= this.config.hashQueueMax) throw new AuthError(503, 'AUTH_HASH_BUSY', 1);
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          start: () => {
            this.queue.delete(waiter);
            signal?.removeEventListener('abort', waiter.cancel);
            resolve();
          },
          cancel: () => {
            this.queue.delete(waiter);
            reject(signal?.reason);
          },
        };
        this.queue.add(waiter);
        this.peakQueue = Math.max(this.peakQueue, this.queue.size);
        signal?.addEventListener('abort', waiter.cancel, { once: true });
      });
    }
    const started = performance.now();
    try {
      signal?.throwIfAborted();
      const result = await operation();
      signal?.throwIfAborted();
      return result;
    } finally {
      const waiter = this.queue.values().next().value;
      if (waiter) waiter.start();
      else this.active--;
      this.measure?.(performance.now() - started);
    }
  }
}
