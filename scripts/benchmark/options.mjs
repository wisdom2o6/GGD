import { parseArgs } from 'node:util';
import { MAX_PLAYERS } from '../../src/shared/config.ts';
import { SCENARIOS } from './scenarios.mjs';

const PRESETS = {
  default: { clients: '8', scenario: 'movement', warmup: '10', duration: '60', cooldown: '1', repetitions: '1' },
  smoke: { clients: '8', scenario: 'idle,movement,pve,pvp,burst,churn,slow', warmup: '1', duration: '3', cooldown: '0', repetitions: '1' },
  full: { clients: '1,8,16,32,64', scenario: SCENARIOS.join(','), warmup: '10', duration: '60', cooldown: '1', repetitions: '3' },
  soak: { clients: '64', scenario: 'churn', warmup: '10', duration: '300', cooldown: '1', repetitions: '1' },
};

export function parseOptions(args) {
  const keys = [
    'preset', 'clients', 'scenario', 'mode', 'warmup', 'duration', 'cooldown', 'repetitions', 'seed',
    'output', 'metrics', 'latency', 'uplink', 'downlink', 'jitter', 'spike', 'slow-clients', 'slow-start', 'slow-stagger', 'slow-pause',
    'churn-clients', 'churn-interval', 'traffic', 'reconnect-timing', 'server-root', 'format', 'compression',
    'slow-repeat', 'slow-short-pause',
  ];
  const { values } = parseArgs({
    args, options: { ...Object.fromEntries(keys.map((key) => [key, { type: 'string' }])),
      help: { type: 'boolean' }, trace: { type: 'boolean' }, 'server-trace': { type: 'boolean' },
      'heap-diagnostics': { type: 'boolean' }, 'slow-reconnect': { type: 'boolean' } },
  });
  if (values.help) return { help: true };
  const preset = Object.hasOwn(PRESETS, values.preset ?? 'default') ? PRESETS[values.preset ?? 'default'] : undefined;
  if (!preset) throw new Error('Unknown --preset');
  const options = { ...preset, ...values };
  const number = (label, value, min, max, integer = false) => {
    const parsed = Number(value);
    if (!value.trim() || !Number.isFinite(parsed) || parsed < min || parsed > max || (integer && !Number.isInteger(parsed))) {
      throw new Error(`--${label} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`);
    }
    return parsed;
  };
  const list = (label, value, allowed) => {
    const entries = [...new Set(value.toLowerCase().split(','))];
    if (!entries.every((entry) => allowed.includes(entry))) throw new Error(`Invalid --${label}: ${value}`);
    return entries;
  };
  const clients = [...new Set(options.clients.split(',').map((n) => number('clients', n, 1, MAX_PLAYERS, true)))];
  const scenarios = list('scenario', options.scenario, SCENARIOS);
  const one = (label, choices) => {
    if (options[label] === undefined) return;
    if (!choices.includes(options[label])) throw new Error(`Invalid --${label}: ${options[label]}`);
    return options[label];
  };
  const modes = options.mode ? list('mode', options.mode, ['pve', 'pvp']) : undefined;
  if (modes?.length > 1) throw new Error('Choose one --mode per invocation');
  if ((scenarios.includes('pve') && modes?.[0] === 'pvp') || (scenarios.includes('pvp') && modes?.[0] === 'pve')) {
    throw new Error('Combat scenarios require their corresponding game mode');
  }

  return {
    clients, scenarios, mode: modes?.[0].toUpperCase(), output: options.output ?? 'benchmarks/results',
    warmup: number('warmup', options.warmup, 0, 3600),
    duration: number('duration', options.duration, 0.1, 7200),
    cooldown: number('cooldown', options.cooldown, 0, 60),
    repetitions: number('repetitions', options.repetitions, 1, 20, true),
    seed: number('seed', options.seed ?? '2025', 0, 2 ** 32 - 1, true),
    instrumentation: list('metrics', options.metrics ?? 'on', ['on', 'off']),
    latency: number('latency', options.latency ?? '0', 0, 250, true),
    uplink: number('uplink', options.uplink ?? options.latency ?? '0', 0, 250, true),
    downlink: number('downlink', options.downlink ?? options.latency ?? '0', 0, 250, true),
    jitter: number('jitter', options.jitter ?? '0', 0, 100, true),
    spike: number('spike', options.spike ?? '0', 0, 500, true),
    slowClients: options['slow-clients'] === undefined ? undefined : number('slow-clients', options['slow-clients'], 0, MAX_PLAYERS, true),
    slowStart: number('slow-start', options['slow-start'] ?? '0', 0, 3600),
    slowStagger: number('slow-stagger', options['slow-stagger'] ?? '0', 0, 60),
    slowPause: number('slow-pause', options['slow-pause'] ?? '0', 0, 3600),
    slowRepeat: number('slow-repeat', options['slow-repeat'] ?? '0', 0, 3600),
    slowShortPause: number('slow-short-pause', options['slow-short-pause'] ?? '0', 0, 3600),
    slowReconnect: values['slow-reconnect'] ?? false,
    traffic: one('traffic', ['movement', 'pve', 'pvp', 'burst']),
    reconnectTiming: one('reconnect-timing', ['client-close', 'early', 'slot-release']) ?? 'client-close',
    format: one('format', ['legacy', 'compact']) ?? 'legacy',
    compression: one('compression', ['off', 'on']) ?? 'off',
    trace: values.trace ?? false,
    serverTrace: values['server-trace'] ?? false,
    heapDiagnostics: values['heap-diagnostics'] ?? false,
    serverRoot: options['server-root'],
    churnClients: number('churn-clients', options['churn-clients'] ?? '2', 1, MAX_PLAYERS, true),
    churnInterval: number('churn-interval', options['churn-interval'] ?? '2', 0.5, 120),
  };
}
