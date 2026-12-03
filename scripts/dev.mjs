import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const server = fork('src/server/index.ts', {
  execArgv: ['--env-file-if-exists=.env.local'],
  stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
});
const viteEntry = new URL('./bin/vite.js', import.meta.resolve('vite/package.json'));
const client = spawn(process.execPath, [fileURLToPath(viteEntry)], { stdio: 'inherit' });
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  if (server.connected) server.disconnect();
  if (client.exitCode === null && client.signalCode === null) client.kill();
}

for (const child of [server, client]) {
  child.once('exit', (code) => stop(code ?? 1));
  child.once('error', (error) => {
    console.error(error.message);
    stop(1);
  });
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
