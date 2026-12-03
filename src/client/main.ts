import { DEFAULT_SERVER_PORT, INPUT_HZ } from '../shared/config';
import { clamp } from '../shared/math';
import { Input } from './Input';
import { Renderer } from './Renderer';
import { NetworkClient } from './network/NetworkClient';
import { startOffline } from './offline';

const canvas = document.querySelector<HTMLCanvasElement>('#gameCanvas')!;
const modeLink = document.querySelector<HTMLAnchorElement>('#modeLink')!;
const status = document.querySelector<HTMLElement>('#connectionStatus')!;
const controls = document.querySelector<HTMLElement>('#onlineControls')!;

function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

const input = new Input(canvas);
const renderer = new Renderer(canvas);
const offline = new URLSearchParams(window.location.search).get('mode') === 'offline';

if (offline) {
  modeLink.textContent = 'Chơi online';
  modeLink.href = window.location.pathname;
  startOffline(canvas, input, renderer);
} else {
  status.hidden = false;
  controls.hidden = false;
  const url = import.meta.env.VITE_WS_URL || `ws://127.0.0.1:${DEFAULT_SERVER_PORT}`;
  const network = new NetworkClient(url, (message) => {
    if (status.textContent !== message) status.textContent = message;
  });

  window.setInterval(() => {
    const { world } = network;
    const viewport = renderer.getArenaViewport(world);
    if (viewport.scale <= 0) return;
    network.sendInput(input.getMoveVector(), {
      x: clamp((input.mousePos.x - viewport.x) / (world.width * viewport.scale), 0, 1),
      y: clamp((input.mousePos.y - viewport.y) / (world.height * viewport.scale), 0, 1),
    });
  }, 1000 / INPUT_HZ);

  function loop(now: number) {
    renderer.renderOnline(network.getRenderPlayers(now), network.playerId, network.world);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}
