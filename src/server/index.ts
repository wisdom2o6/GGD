import { startGameServer } from './GameServer.ts';

try {
  const host = process.env.WQL_SERVER_HOST ?? '127.0.0.1';
  const port = process.env.WQL_SERVER_PORT === undefined ? undefined : Number(process.env.WQL_SERVER_PORT);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error('WQL_SERVER_PORT must be an integer from 1 to 65535');
  }
  const combatMode = (process.env.GAME_MODE ?? 'PVE').trim().toUpperCase();
  if (combatMode !== 'PVE' && combatMode !== 'PVP') {
    throw new Error('GAME_MODE must be pve or pvp');
  }
  const server = await startGameServer({ host, port, combatMode });
  console.log(`Game server listening on ${host}:${server.port} (${combatMode})`);

  async function shutdown() {
    try {
      await server.close();
    } catch (error) {
      console.error('Unable to close game server:', error);
      process.exitCode = 1;
    } finally {
      if (process.connected) process.disconnect?.();
    }
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  process.once('disconnect', shutdown);
  if (process.connected === false) await shutdown();
} catch (error) {
  console.error('Unable to start game server:', error);
  process.exitCode = 1;
}
