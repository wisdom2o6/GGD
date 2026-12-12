export type ConnectionEvent =
  | { phase: 'connecting' | 'authenticating' | 'joining' | 'synchronizing' | 'renewing' | 'renewed' }
  | { phase: 'ready'; admission?: 'fresh' | 'resumed' }
  | { phase: 'retrying'; reason: string; delayMs: number }
  | { phase: 'failed'; reason: string; exhausted?: boolean }
  | { phase: 'unauthorized'; reason: string };
