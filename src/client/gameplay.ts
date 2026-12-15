import { JADE_FOREST, REGIONS } from '../shared/worldMap';
import { createWorldMapUi } from './ui/worldMapUi';
import { DEFAULT_SERVER_PORT, INPUT_HZ } from '../shared/config';
import { clamp, type Vec2 } from '../shared/math';
import { screenToWorld } from './camera';
import { createInventoryUi } from './ui/inventoryUi';
import { createQuestUi } from './ui/questUi';
import { createShopUi } from './ui/shopUi';
import { createCultivationUi } from './ui/cultivationUi';
import { createRpgHud } from './ui/rpgHud';
import { Input } from './Input';
import { Renderer } from './Renderer';
import { NetworkClient } from './network/NetworkClient';
import type { ConnectionEvent } from './network/connectionEvents.ts';
import { AuthClient, LoginRequired } from './network/AuthClient';
import { CharacterClient } from './network/CharacterClient';
import { AUTH_PATH } from '../shared/authProtocol';
import { startOffline } from './offline';
import type { GameplayRoute } from './ui/routes.ts';
import type { WorldEntry, WorldRuntime } from './ui/WorldFlow.ts';

function socketUrl(authenticated: boolean) {
  const sameOrigin = new URL(AUTH_PATH, window.location.href);
  sameOrigin.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return import.meta.env.VITE_WS_URL || (authenticated ? sameOrigin.href : `ws://127.0.0.1:${DEFAULT_SERVER_PORT}`);
}

function mountArena(root: HTMLElement) {
  const template = document.querySelector<HTMLTemplateElement>('#game-shell')!;
  root.replaceChildren(template.content.cloneNode(true));
  const canvas = root.querySelector<HTMLCanvasElement>('#gameCanvas')!;
  const renderer = new Renderer(canvas);
  document.body.classList.add('game');

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);
  return {
    canvas, renderer,
    stop() {
      window.removeEventListener('resize', resize);
      root.replaceChildren();
      document.body.classList.remove('game');
    },
  };
}

function mountOnline(arena: ReturnType<typeof mountArena>, network: NetworkClient, vitals?: HTMLElement,
  hud?: ReturnType<typeof createRpgHud>, root?: HTMLElement, characterId?: string) {
  const { canvas, renderer } = arena;
  let enabled = true;
  const panels = new Set<'quest' | 'inventory' | 'shop' | 'cultivation' | 'map'>();

  const region = () => network.region ? REGIONS[network.region] : JADE_FOREST;
  const canControl = () => enabled && !network.travelingTo && panels.size === 0;
  function getWorldAim(pointer: Vec2) {
    const { world } = network;
    const viewport = renderer.onlineViewport(world, network.forest, region());
    if (viewport.scale <= 0) return;
    const aim = screenToWorld(pointer, viewport);
    return { x: clamp(aim.x / world.width, 0, 1), y: clamp(aim.y / world.height, 0, 1) };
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
  }, vitals ? () => network.neutralize(getWorldAim(input.mousePos) ?? { x: .5, y: .5 }) : undefined);
  if (vitals) input.setEnabled(true);
  const neutral = () => network.neutralize(getWorldAim(input.mousePos) ?? { x: .5, y: .5 });
  function setPanel(panel: 'quest' | 'inventory' | 'shop' | 'cultivation' | 'map', open: boolean) {
    if (open) panels.add(panel);
    else panels.delete(panel);
    input.setEnabled(canControl());
    if (open) neutral();
  }
  const shopUi = root && characterId && network.inventoryEnabled ? createShopUi(root, canvas, characterId,
    action => network.sendShop(action), open => setPanel('shop', open)) : undefined;
  const cultivationUi = root && characterId && network.inventoryEnabled ? createCultivationUi(root, canvas, characterId,
    action => network.sendCultivation(action), open => setPanel('cultivation', open), () => network.progress?.level) : undefined;
  const worldUi = root && network.worldExpansion ? createWorldMapUi(root, canvas, network,
    open => setPanel('map', open)) : undefined;
  const questUi = root && network.questEnabled ? createQuestUi(root, canvas, action => network.sendQuest(action),
    open => setPanel('quest', open), shopUi?.open, cultivationUi?.open, worldUi?.travel) : undefined;
  const inventoryUi = root && network.inventoryEnabled ? createInventoryUi(root, canvas,
    (id, action) => network.sendInventory(id, action), open => setPanel('inventory', open)) : undefined;
  if (questUi) network.onQuest = message => {
    questUi.receive(message);
    if (message.type === 'quest_state') cultivationUi?.setQuest(message.journal.some(entry => entry.id === 'Q003' && entry.state === 'COMPLETED'));
  };
  if (inventoryUi) network.onInventory = message => {
    inventoryUi.receive(message);
    if (message.type === 'inventory_state') {
      shopUi?.updateBalance(message.inventory.balance);
      cultivationUi?.setInventory(message.inventory);
    }
  };
  if (shopUi) network.onShop = shopUi.receive;
  if (cultivationUi) {
    network.onCultivation = cultivationUi.receive;
    network.onProgress = cultivationUi.refresh;
  }

  const interval = window.setInterval(() => {
    const aim = getWorldAim(input.mousePos);
    if (aim) network.sendInput(canControl() ? input.getMoveVector() : { x: 0, y: 0 }, aim);
  }, 1000 / INPUT_HZ);

  let displayedRegion = network.region;
  let wasTraveling = false;
  function loop(now: number) {
    const traveling = !!network.travelingTo;
    if (displayedRegion !== network.region || traveling !== wasTraveling) {
      displayedRegion = network.region;
      wasTraveling = traveling;
      renderer.resetOnline();
      input.setEnabled(canControl());
    }
    const received = network.getRenderFrame(now);
    renderer.renderOnline(received, network.playerId, network.world, now, network.forest, questUi?.journal, traveling ? [] : inventoryUi?.loot.filter(drop =>
      (drop.mapId ?? JADE_FOREST.id) === region().id), region(), network.worldExpansion);
    const own = received.players.find(player => player.id === network.playerId);
    questUi?.render(own, region(), network.worldExpansion);
    inventoryUi?.render(own, network.progress, region());
    worldUi?.render(own, received.enemies, questUi?.journal, now);
    if (hud) hud.render(network.progress, own, network.notice, now, received.ownClassCombat, region().combat === 'SAFE');
    if (vitals) {
      const hp = own?.hp !== undefined && own.maxHp !== undefined ? `Sinh lực ${own.hp}/${own.maxHp}` : '';
      const text = hud ? '' : hp;
      if (vitals.textContent !== text) vitals.textContent = text;
    }
    frame = requestAnimationFrame(loop);
  }
  let frame = requestAnimationFrame(loop);
  return {
    enable(next: boolean, neutralize = false) {
      enabled = next;
      worldUi?.enable(next);
      questUi?.enable(next);
      inventoryUi?.enable(next);
      shopUi?.enable(next);
      cultivationUi?.enable(next);
      input.setEnabled(canControl());
      if (neutralize) neutral();
    },
    stop() {
      cancelAnimationFrame(frame);
      clearInterval(interval);
      network.onQuest = undefined;
      network.onInventory = undefined;
      network.onShop = undefined;
      network.onCultivation = undefined;
      network.onProgress = undefined;
      cultivationUi?.stop();
      shopUi?.stop();
      inventoryUi?.stop();
      questUi?.stop();
      worldUi?.stop();
      input.dispose();
    },
  };
}

export function mountGameplay(route: GameplayRoute, root: HTMLElement) {
  const arena = mountArena(root);
  const modeLink = root.querySelector<HTMLAnchorElement>('#modeLink')!;
  const status = root.querySelector<HTMLElement>('#connectionStatus')!;
  const controls = root.querySelector<HTMLElement>('#onlineControls')!;

  if (route === 'offline') {
    modeLink.textContent = 'Về trang chính';
    modeLink.href = window.location.pathname;
    const input = new Input(arena.canvas);
    const stop = startOffline(arena.canvas, input, arena.renderer);
    return () => { stop(); input.dispose(); arena.stop(); };
  }

  status.hidden = false;
  controls.hidden = false;
  const auth = route === 'characterDev' ? new AuthClient() : undefined;
  const characters = auth && new CharacterClient(auth);
  const network = new NetworkClient(socketUrl(!!auth), message => {
    if (status.textContent !== message) status.textContent = message;
  }, auth, characters);
  if (auth && characters) {
    Object.defineProperty(window, 'ggdCharacterDev', { configurable: true, value: {
      auth, characters,
      frame: () => ({ playerId: network.playerId, admission: network.admission, ...network.getRenderFrame(performance.now()) }),
    } });
  }
  const online = mountOnline(arena, network);
  return () => {
    online.stop();
    network.stop();
    arena.stop();
    if (auth) Reflect.deleteProperty(window, 'ggdCharacterDev');
  };
}

export function mountAuthenticatedWorld(root: HTMLElement, auth: AuthClient, characters: CharacterClient,
  entry: WorldEntry, signal: AbortSignal, observe: (event: ConnectionEvent) => void): WorldRuntime {
  signal.throwIfAborted();
  if (auth.identityGeneration !== entry.accountGeneration) throw new LoginRequired();
  characters.select(entry.characterId);

  let arena: ReturnType<typeof mountArena> | undefined;
  let online: ReturnType<typeof mountOnline> | undefined;
  let network: NetworkClient | undefined;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener('abort', stop);
    online?.stop();
    network?.stop();
    arena?.stop();
    if (characters.selectedId === entry.characterId) characters.select(undefined);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    network = new NetworkClient(socketUrl(true), () => {}, auth, characters, event => {
      if (stopped || signal.aborted) return;
      if (event.phase === 'ready') {
        try {
          if (!online) {
            arena = mountArena(root);
            arena.canvas.tabIndex = -1;
            root.querySelector('.mode')?.remove();
            const vitals = document.createElement('p');
            vitals.className = 'world-vitals';
            root.append(vitals);
            const hud = network!.forest ? createRpgHud(entry.name, network!.worldExpansion) : undefined;
            if (hud) root.append(hud.element);
            online = mountOnline(arena, network!, vitals, hud, root, entry.characterId);
          }
          online.enable(true);
        } catch {
          root.replaceChildren();
          stop();
          observe({ phase: 'failed', reason: 'runtime-load' });
          return;
        }
      } else if (event.phase === 'retrying' || event.phase === 'failed' || event.phase === 'unauthorized') {
        online?.enable(false);
        arena?.renderer.resetOnline();
      }
      observe(event);
    }, entry.destination);
  } catch (error) {
    stop();
    throw error;
  }
  if (stopped) network.stop();
  return { stop, setMenu: open => online?.enable(!open, open) };
}
