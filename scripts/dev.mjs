import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const server = fork('src/server/index.ts', process.argv.slice(2), {
  execArgv: ['--env-file-if-exists=.env.local'],
  stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
});
const viteEntry = new URL('./bin/vite.js', import.meta.resolve('vite/package.json'));
const client = spawn(process.execPath, [fileURLToPath(viteEntry)], { stdio: 'inherit' });
let stopping = false;
let backendDeadline;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  if (server.connected) server.disconnect();
  if (server.exitCode === null && server.signalCode === null) {
    // Allow the backend's ten-second drain and time to report its exit status.
    backendDeadline = setTimeout(() => server.kill(), 11_000);
  }
  if (client.exitCode === null && client.signalCode === null) client.kill();
}

server.once('exit', (code) => {
  clearTimeout(backendDeadline);
  if (code !== 0) process.exitCode = code ?? 1;
});
for (const child of [server, client]) {
  child.once('exit', (code) => stop(code ?? 1));
  child.once('error', (error) => {
    console.error(error.message);
    stop(1);
  });
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
process.on('disconnect', () => stop(0));
