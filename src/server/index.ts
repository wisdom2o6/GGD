import { startGameServer } from './GameServer.ts';

try {
  const host = process.env.WQL_SERVER_HOST ?? '127.0.0.1';
  const port = process.env.WQL_SERVER_PORT === undefined ? undefined : Number(process.env.WQL_SERVER_PORT);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error('WQL_SERVER_PORT must be an integer from 1 to 65535');
  }
  const server = await startGameServer({ host, port });
  console.log(`Game server listening on ${host}:${server.port}`);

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
