import { readFile } from 'node:fs/promises';
import { preview } from 'vite';

export async function startSecurityProxy(origin, backendPort, proof, {
  onRequest, tlsKey = process.env.GGD_FIXTURE_TLS_KEY, tlsCert = process.env.GGD_FIXTURE_TLS_CERT,
} = {}) {
  const { port } = new URL(origin);
  const target = 'http://127.0.0.1:' + backendPort;
  let discardRefresh = false;
  const configure = proxy => {
    function forward(outgoing, incoming) {
      onRequest?.(incoming);
      outgoing.setHeader('x-forwarded-for', incoming.socket.remoteAddress);
      outgoing.setHeader('x-forwarded-proto', 'https');
      outgoing.setHeader('x-ggd-proxy-auth', proof);
    }
    proxy.on('proxyReq', forward);
    proxy.on('proxyReqWs', forward);
    proxy.on('proxyRes', (upstream, incoming, outgoing) => {
      if (!discardRefresh || incoming.url !== '/api/auth/refresh' || upstream.statusCode !== 200) return;
      discardRefresh = false;
      outgoing.destroy();
    });
  };
  const edge = await preview({
    configFile: false, logLevel: 'silent',
    preview: {
      host: '127.0.0.1', port: Number(port), strictPort: true,
      https: { key: await readFile(tlsKey), cert: await readFile(tlsCert) },
      headers: { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' " +
          origin.replace(/^https:/, 'wss:') + "; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" },
      proxy: { '/api': { target, configure }, '/play': { target, ws: true, configure } },
    },
  });
  const sockets = new Set();
  edge.httpServer.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  return {
    close: () => edge.close(),
    async interrupt() {
      for (const socket of sockets) socket.destroy();
      await edge.close();
    },
    discardNextRefresh() { discardRefresh = true; },
  };
}
