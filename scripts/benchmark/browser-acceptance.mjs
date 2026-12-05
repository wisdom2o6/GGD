
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { startGameServer } from '../../src/server/GameServer.ts';
import { GameWorld } from '../../src/server/GameWorld.ts';
import { Player } from '../../src/shared/Player.ts';
import { Dummy } from '../../src/shared/Dummy.ts';
import { decodeServerFrame, COMPACT_SUBPROTOCOL } from '../../src/shared/snapshotCodec.ts';

const { values } = parseArgs({ options: {
  output: { type: 'string', default: 'benchmarks/results/phase25f/browser' },
  'server-root': { type: 'string', default: 'benchmarks/results/phase25c/baseline-source' },
  chrome: { type: 'string', default: process.env.GGD_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' },
} });
const output = resolve(values.output);
await mkdir(output, { recursive: true });
const paths = await mkdtemp(join(output, new Date().toISOString().replace(/[:.]/g, '-') + '-'));
const { startGameServer: startLegacyServer } = await import(pathToFileURL(
  resolve(values['server-root'], 'src/server/GameServer.ts'),
).href);
const worlds = new Map();
const original = GameWorld.prototype.snapshot;
GameWorld.prototype.snapshot = function (...args) {
  worlds.set(this.combatMode, this);
  return original.apply(this, args);
};
const worldsServers = await Promise.all(['PVP','PVE'].map(combatMode => startGameServer({port:0,combatMode,log(){}})));
const archived = await startLegacyServer({port:0, combatMode:'PVP', log(){}});
const vite = await createServer({ server: { host:'127.0.0.1', port:0, hmr:false }, logLevel:'error' });
await vite.listen();
const app = 'http://127.0.0.1:' + vite.httpServer.address().port;
const profile = await mkdtempDisposable(join(tmpdir(),'ggd25f-chrome-'));
const chrome = spawn(values.chrome, [
  '--headless=new', '--remote-debugging-port=0', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--no-first-run', '--user-data-dir='+profile.path, 'about:blank',
], { windowsHide:true, stdio:'ignore' });
let cdp;
let spawnError;
chrome.on('error', error => { spawnError = error; });
const pending = new Map();
const verified = [];
let version;
let failure;
function pass(test) {
  verified.push(test);
  console.log('PASS', test);
}
async function until(check, label, timeout = 4000) {
  const stop = performance.now() + timeout;
  do {
    if (spawnError) throw spawnError;
    const value = await check();
    if (value) return value;
    await delay(18);
  } while (performance.now() < stop);
  throw Error(`Timed out: ${label}`);
}
try {
  const address = await until(() => readFile(join(profile.path,'DevToolsActivePort'),'utf8').catch(() => undefined),'DevToolsActivePort');
  const [port, path] = address.trim().split(/\r?\n/);
  cdp = new WebSocket('ws://127.0.0.1:'+port+path);
  await new Promise((resolve,reject) => { cdp.onopen=resolve; cdp.onerror=reject; });
  let requestId = 0;
  cdp.onmessage = ({ data }) => {
    const response = JSON.parse(data);
    const request = pending.get(response.id);
    if (!request) return;
    pending.delete(response.id);
    clearTimeout(request.timer);
    if (response.error) request.reject(Error(response.error.message));
    else request.resolve(response.result);
  };
  const command = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++requestId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error(`Chrome did not reply to ${method}`));
    }, 6000);
    pending.set(id, { resolve, reject, timer });
    cdp.send(JSON.stringify({ id, method, params, sessionId }));
  });
  version = await command('Browser.getVersion');
  async function page(width,height,gamePort,legacy=false) {
    const {browserContextId} = await command('Target.createBrowserContext');
    const {targetId} = await command('Target.createTarget',{url:'about:blank',browserContextId});
    const {sessionId} = await command('Target.attachToTarget',{targetId,flatten:true});
    const call = (method, params) => command(method,params,sessionId);
    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await call('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.gg = { raw: [], text: [], sockets: [], protocols: [] };
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = class extends NativeWebSocket {
        constructor(url, protocols) { if (protocols === 'vite-hmr') { super(url, protocols); return; }
          super(${JSON.stringify('ws://127.0.0.1:'+gamePort)}, ${legacy ? '"ggd-pvp-v1"' : 'protocols'});
          gg.sockets.push(this);
          this.addEventListener('open', () => gg.protocols.push(this.protocol));
          this.addEventListener('message', (event) => {
            gg.raw.push(event.data);
            if (gg.raw.length > 250) gg.raw.shift();
          });
        }
      };
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        gg.text.push(text);
        if (gg.text.length > 1600) gg.text.shift();
        return original.call(this, text, ...args);
      };
    `});
    const evaluate = async expression => {
      const response = await call('Runtime.evaluate',{expression,returnByValue:true});
      if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? expression);
      return response.result.value;
    };
    const frames = async () => {
      const { raw, protocols } = await evaluate('({raw: window.gg?.raw ?? [], protocols: window.gg?.protocols ?? []})');
      return raw.map(frame => decodeServerFrame(frame, protocols.at(-1) === COMPACT_SUBPROTOCOL));
    };
    const recent = async () => (await frames()).findLast(frame => frame?.type==='snapshot');
    const matching = async (fn,label) => until(async () => (await frames()).findLast(frame => frame?.type==='snapshot' && fn(frame)), label);
    const welcome = async () => until(async () => (await frames()).findLast(frame => frame?.type==='welcome'),'welcome');
    const key = async (code,type) => call('Input.dispatchKeyEvent',{type,code,key:code==='Space'?' ':code==='ShiftLeft'?'Shift':code.at(-1)});
    const tap = async code => { await key(code,'keyDown'); await key(code,'keyUp'); };
    const worldToScreen = ({x,y}) => {
      const scale = Math.min(width/1280,height/720);
      return {x:(width-1280*scale)/2+x*scale,y:(height-720*scale)/2+y*scale};
    };
    const pointer = async (type, pos, button) => call('Input.dispatchMouseEvent',{
      type,...worldToScreen(pos), ...(button ? {button,clickCount:1} : {}),
    });
    const hit = async pos => { await pointer('mousePressed',pos,'left'); await pointer('mouseReleased',pos,'left'); };
    const screenshot = async name => {
      const {data} = await call('Page.captureScreenshot',{format:'png'});
      await writeFile(join(paths,name+'.png'),Buffer.from(data,'base64'));
    };
    const navigate = mode => call('Page.navigate',{url:app+(mode==='offline'?'/?mode=offline':'/?mode=guest')});
    return {call,evaluate,frames,recent,matching,welcome,key,tap,pointer,hit,screenshot,navigate};
  }
  const [a,b,c] = await Promise.all([
    page(1000,650,worldsServers[0].port),page(720,900,worldsServers[0].port),page(900,700,worldsServers[0].port,true),
  ]);
  await a.navigate();
  const wa=await a.welcome();
  await b.navigate();
  const wb=await b.welcome();
  await c.navigate();
  const wc=await c.welcome();
  assert.equal(wa.combatMode,'PVP');
  assert.deepEqual(await a.evaluate('gg.protocols'),[COMPACT_SUBPROTOCOL]);
  assert.deepEqual(await b.evaluate('gg.protocols'),[COMPACT_SUBPROTOCOL]);
  assert.deepEqual(await c.evaluate('gg.protocols'),['ggd-pvp-v1']);
  await c.matching(f => f.players.length===3,'3-player roster');
  pass('PvP compact/compact/legacy, three viewports');
  const local = (f,id=wa.playerId) => f.players.find(player=>player.id===id);
  const w = worlds.get('PVP');
  let tick = w.currentTick;
  let initial = local(await a.recent()).x;
  await a.key('KeyD','keyDown'); await delay(260); await a.key('KeyD','keyUp');
  await b.matching(f=>f.tick>tick && local(f).x>initial+20,'remote movement');
  tick = w.currentTick;
  await a.tap('Space');
  await b.matching(f=>f.tick>tick && local(f).z>30,'remote jump');
  await a.tap('ShiftLeft');
  await c.matching(f=>f.tick>tick && local(f).dashing,'legacy sees dash');
  await a.matching(f=>f.tick>tick+15 && local(f).z===0 && !local(f).dashing,'landing');
  pass('Remote movement, jump, dash and landing');
  function place(world,id,x,y,hp=100,height=0) {
    const entry=world.players.get(id);
    entry.player=new Player(x,y);
    entry.player.hp=hp;
    entry.player.z=height;
  }
  function position({health=100,height=0,opponentX=672}={}) {
    place(w,wa.playerId,600,450,100,height);
    place(w,wb.playerId,opponentX,450,health,height);
    place(w,wc.playerId,120,100);
    w.dummy=new Dummy(1050,125,false);
  }
  for(const air of [false,true]) {
    position({height:air?450:0,opponentX:1000});
    for (const stage of [1,2,3]) {
      if (air) { const player=w.players.get(wa.playerId).player; player.z=450; player.vz=0; }
      tick=w.currentTick;
      await a.hit({x:1000,y:450});
      const active=await b.matching(f=>f.tick>tick && local(f).attack?.stage===stage && local(f).attack.air===air,'combo '+air+' '+stage);
      await a.matching(f=>f.tick>active.tick && !local(f).attack,'combo recovery '+stage);
    }
    const label = air ? 'Trên không' : 'Mặt đất';
    await until(()=>b.evaluate(`gg.text.includes(${JSON.stringify(label+' 3/3')})`),'Canvas combo '+label);
  }
  pass('All 3 ground and 3 air combo stages render');
  position();
  tick=w.currentTick;
  await b.hit({x:600,y:450});
  await a.tap('KeyE');
  const parry=await a.matching(f=>f.tick>tick && f.parryEvents?.some(event=>event.targetId===wa.playerId),'parry event');
  assert.equal(local(parry).hp,100);
  await until(()=>c.evaluate('gg.text.includes("PARRIED! STAGGER")'),'Canvas parry text');
  pass('PvP parry event and Canvas feedback, exact HP');
  position();
  tick = w.currentTick;
  await a.pointer('mousePressed', {x:672,y:450}, 'right');
  await a.pointer('mouseReleased', {x:672,y:450}, 'right');
  await b.matching(f => f.tick > tick && local(f).parry === 'PARRY_ACTIVE', 'right mouse Parry');
  pass('Right mouse button activates authoritative Parry');
  position({health:14,opponentX:840});
  tick=w.currentTick;
  await a.pointer('mouseMoved',{x:840,y:450});
  await a.tap('Digit2');
  await b.matching(f=>f.tick>tick && f.projectiles?.some(p=>p.ownerId===wa.playerId),'live sword');
  const defeat=await a.matching(f=>f.tick>tick && f.projectileEvents?.some(e=>e.targetId===wb.playerId) && local(f,wb.playerId).hp===0,'sword impact and player defeat');
  const same=await c.matching(f=>f.tick===defeat.tick,'same tick legacy');
  assert.deepEqual(JSON.parse(JSON.stringify(defeat)),same);
  await b.matching(f=>f.tick>defeat.tick && local(f,wb.playerId).hp===100,'player respawn');
  pass('Tam Kiếm Trận, projectile motion/impact, same-tick legacy HP, player defeat and respawn');
  await a.screenshot('browser-pvp-1000x650');
  await b.screenshot('browser-pvp-720x900');
  await c.screenshot('browser-legacy-900x700');
  const oldC=wc.playerId;
  await c.evaluate('gg.sockets.at(-1).close()');
  await a.matching(f=>!local(f,oldC),'old roster member removed');
  const joined=await until(async ()=>{const item=await c.welcome(); return item.playerId!==oldC && item;},'new legacy ID');
  assert.equal(joined.combatMode,'PVP');
  const firstNew=(await c.frames()).find(f=>f?.type==='snapshot' && local(f,joined.playerId));
  if (firstNew) assert.ok(!firstNew.projectileEvents?.some(e=>e.id===defeat.projectileEvents[0].id));
  await a.evaluate('gg.sockets.at(-1).close()');
  const compactNew=await until(async ()=>{const item=await a.welcome(); return item.playerId!==wa.playerId && item;},'new compact ID');
  assert.equal(compactNew.combatMode,'PVP');
  assert.deepEqual(await a.evaluate('gg.protocols'),[COMPACT_SUBPROTOCOL,COMPACT_SUBPROTOCOL]);
  pass('Late join, despawn and legacy/compact reconnect');
  const pve = await page(1000,650,worldsServers[1].port);
  await pve.navigate();
  const pv=await pve.welcome();
  assert.equal(pv.combatMode,'PVE');
  const we=worlds.get('PVE');
  place(we,pv.playerId,600,360);
  we.dummy=new Dummy(670,360,false);
  tick = we.currentTick;
  await pve.matching(f => f.tick > tick && local(f, pv.playerId).hp < 100, 'Dummy counterattack damages Player');
  pass('PvE Dummy counterattack and authoritative Player HP');
  place(we,pv.playerId,600,360);
  we.dummy=new Dummy(670,360,false);
  we.dummy.hp=15;
  tick=we.currentTick;
  await pve.hit({x:670,y:360});
  const deadDummy=await pve.matching(f=>f.tick>tick && f.dummy?.state==='DEFEATED','dummy defeat');
  assert.equal(deadDummy.dummy.hp,0);
  await pve.matching(f=>f.tick>deadDummy.tick && f.dummy?.hp===100,'dummy respawn');
  await until(()=>pve.evaluate('gg.text.includes("Dummy đã gục")'),'Canvas Dummy defeat');
  pass('PvE melee event, Dummy defeat, exact HP and respawn');
  await pve.navigate('offline');
  await until(()=>pve.evaluate('window.gg && location.search === "?mode=offline" && document.querySelector("canvas")?.width === innerWidth'),'offline initial');
  await pve.tap('Space');
  await pve.hit({x:850,y:350});
  await delay(800);
  await pve.pointer('mouseMoved',{x:850,y:350});
  await pve.tap('Digit2');
  await delay(200);
  assert.deepEqual(await pve.evaluate('gg.protocols'),[]);
  assert.ok(await pve.evaluate('document.querySelector("canvas").getContext("2d").getImageData(0,0,1,1).data[3]>0'));
  await pve.screenshot('browser-offline-1000x650');
  pass('Offline Canvas with jump/melee/volley input and zero game sockets');
  const fallback = await page(900,700,archived.port);
  await fallback.navigate();
  assert.equal((await fallback.welcome()).combatMode,'PVP');
  assert.deepEqual(await fallback.evaluate('gg.protocols'),['ggd-pvp-v1']);
  await fallback.matching(frame=>frame.players.length===1,'archived server fallback snapshot');
  pass('New browser offers both protocols and connects to actual Phase 2.5B PvP server via legacy');
} catch (error) {
  failure = error.stack ?? String(error);
  throw error;
} finally {
  await writeFile(join(paths, 'browser-verification.json'), JSON.stringify({
    chrome: version, verified, failure, archivedServerRoot: values['server-root'],
    fixture: 'PvP position, height, HP and fresh Player; PvE position and HP',
  }, null, 2));
  console.log(paths);
  if (cdp?.readyState===1) cdp.close();
  if (chrome.pid && chrome.exitCode === null && !chrome.signalCode) {
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    chrome.kill();
    await exited;
  }
  await Promise.all([vite.close(),archived.close(),...worldsServers.map(server=>server.close())]);
  await profile.remove().catch(error => console.warn(error.message));
}



