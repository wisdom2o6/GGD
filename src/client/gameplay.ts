import { DEFAULT_SERVER_PORT, INPUT_HZ } from '../shared/config';
import { clamp, type Vec2 } from '../shared/math';
import { Input } from './Input';
import { Renderer } from './Renderer';
import { NetworkClient } from './network/NetworkClient';
import { AuthClient } from './network/AuthClient';
import { CharacterClient } from './network/CharacterClient';
import { AUTH_PATH } from '../shared/authProtocol';
import { startOffline } from './offline';

import type { GameplayRoute } from './ui/routes.ts';

export function mountGameplay(route: GameplayRoute, root: HTMLElement) {
  const offline = route === 'offline';
  const template = document.querySelector<HTMLTemplateElement>('#game-shell')!;
  root.replaceChildren(template.content.cloneNode(true));
  document.body.classList.add('game');
  const canvas = root.querySelector<HTMLCanvasElement>('#gameCanvas')!;
  const modeLink = root.querySelector<HTMLAnchorElement>('#modeLink')!;
  const status = root.querySelector<HTMLElement>('#connectionStatus')!;
  const controls = root.querySelector<HTMLElement>('#onlineControls')!;

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  const renderer = new Renderer(canvas);

  if (offline) {
    modeLink.textContent = 'V? trang ch?nh';
    modeLink.href = window.location.pathname;
    const input = new Input(canvas);
    const stop = startOffline(canvas, input, renderer);
    return () => {
      stop();
      input.dispose();
      window.removeEventListener('resize', resizeCanvas);
    };
  } else {
    status.hidden = false;
    controls.hidden = false;
    const auth = route === 'characterDev' ? new AuthClient() : undefined;
    const characters = auth && new CharacterClient(auth);
    const sameOrigin = new URL(AUTH_PATH, window.location.href);
    sameOrigin.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = import.meta.env.VITE_WS_URL || (auth ? sameOrigin.href : `ws://127.0.0.1:${DEFAULT_SERVER_PORT}`);
    const network = new NetworkClient(url, (message) => {
      if (status.textContent !== message) status.textContent = message;
    }, auth, characters);
    if (auth && characters) {
      // Explicit local harness for character admission and browser acceptance.
      Object.defineProperty(window, 'ggdCharacterDev', { configurable: true, value: {
        auth, characters,
        frame: () => ({ playerId: network.playerId, admission: network.admission, ...network.getRenderFrame(performance.now()) }),
      } });
    }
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

    const interval = window.setInterval(() => {
      const aim = getWorldAim(input.mousePos);
      if (aim) network.sendInput(input.getMoveVector(), aim);
    }, 1000 / INPUT_HZ);

    function loop(now: number) {
      renderer.renderOnline(network.getRenderFrame(now), network.playerId, network.world, now);
      frame = requestAnimationFrame(loop);
    }
    let frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(interval);
      input.dispose();
      network.stop();
      window.removeEventListener('resize', resizeCanvas);
      if (auth) Reflect.deleteProperty(window, 'ggdCharacterDev');
    };
  }
}
