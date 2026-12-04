import { defineConfig, loadEnv } from 'vite';
import { DEFAULT_SERVER_PORT } from './src/shared/config.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'WQL_SERVER_');
  const host = env.WQL_SERVER_HOST === '::1' ? '[::1]' : '127.0.0.1';
  const port = Number(env.WQL_SERVER_PORT ?? DEFAULT_SERVER_PORT);
  return {
    server: { proxy: { '/api/auth': { target: `http://${host}:${port}` } } },
  };
});
