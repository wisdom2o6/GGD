import { DEFAULT_SERVER_PORT, INPUT_HZ } from '../shared/config';
import { clamp, type Vec2 } from '../shared/math';
import { Input } from './Input';
import { Renderer } from './Renderer';
import { NetworkClient } from './network/NetworkClient';
import { AuthClient } from './network/AuthClient';
import { CharacterClient } from './network/CharacterClient';
import { AUTH_PATH } from '../shared/authProtocol';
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

const renderer = new Renderer(canvas);
const offline = new URLSearchParams(window.location.search).get('mode') === 'offline';

if (offline) {
  modeLink.textContent = 'Chơi online';
  modeLink.href = window.location.pathname;
  startOffline(canvas, new Input(canvas), renderer);
} else {
  status.hidden = false;
  controls.hidden = false;
  const auth = import.meta.env.VITE_WS_AUTH === 'true' ? new AuthClient() : undefined;
  const characters = auth && new CharacterClient(auth);
  const sameOrigin = new URL(AUTH_PATH, window.location.href);
  sameOrigin.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = import.meta.env.VITE_WS_URL || (auth ? sameOrigin.href : `ws://127.0.0.1:${DEFAULT_SERVER_PORT}`);
  const network = new NetworkClient(url, (message) => {
    if (status.textContent !== message) status.textContent = message;
  }, auth, characters);
  if (import.meta.env.DEV && auth && characters && new URLSearchParams(location.search).has('characterDev')) {
    // Explicit local harness for browser acceptance. The normal arena provides no account UI.
    Object.defineProperty(window, 'ggdCharacterDev', { value: {
      auth, characters,
      frame: () => ({ playerId: network.playerId, admission: network.admission, ...network.getRenderFrame(performance.now()) }),
    } });
  }
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) network.stop();
  });
  function getWorldAim(pointer: Vec2) {
    const { world } = network;
    const viewport = renderer.getArenaViewport(world);
    if (viewport.scale <= 0) return;
    return {
      x: clamp((pointer.x - viewport.x) / (world.width * viewport.scale), 0, 1),
      y: clamp((pointer.y - viewport.y) / (world.height * viewport.scale), 0, 1),
    };
  }
  const input = new Input(canvas, (action, aim) => {
    const normalizedAim = aim && getWorldAim(aim);
    if (network.queueAction(action, normalizedAim)) {
      const currentAim = normalizedAim ?? getWorldAim(input.mousePos);
      if (currentAim) network.flushInput(input.getMoveVector(), currentAim);
    }
  }, (move) => {
    const aim = getWorldAim(input.mousePos);
    if (aim) network.flushInput(move, aim);
  });

  window.setInterval(() => {
    const aim = getWorldAim(input.mousePos);
    if (aim) network.sendInput(input.getMoveVector(), aim);
  }, 1000 / INPUT_HZ);

  function loop(now: number) {
    renderer.renderOnline(network.getRenderFrame(now), network.playerId, network.world, now);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}
