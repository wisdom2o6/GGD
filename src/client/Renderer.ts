import { ADVANCED_SKILLS, type BoltKind, type ClassCombatView } from '../shared/classCombat.ts';
import {
  AIR_COMBO, BASIC_COMBO, DUMMY_ATTACK, DUMMY_GROUND_SLAM_SECONDS, isAttackPhase, isParryPhase, MAX_Z_VISUAL, PARRY_CONFIG,
  PROJECTILE_CONFIG, SKILL_CONFIG,
  type AttackFrameData, type AttackPhase, type ParryPhase,
} from '../shared/combat';
import { DUMMY_RADIUS, type Dummy } from '../shared/Dummy';
import { type ArenaBounds, Player } from '../shared/Player';
import { Projectile } from '../shared/Projectile';
import { PLAYER_RADIUS, SIMULATION_HZ } from '../shared/config';
import type { Vec2 } from '../shared/math';
import { MAX_COMBAT_EVENTS, type CombatEvent, type DummySnapshot, type PlayerSnapshot, type ProjectileSnapshot } from '../shared/protocol';
import { ENEMY_DEFINITIONS, JADE_FOREST, PORTALS, PORTAL_IDS, REGIONS, type WorldMap, type Rectangle } from '../shared/worldMap';
import { lootName, type GroundDrop } from '../shared/items';
import { INTERACTABLES, QUESTS, TARGET_IDS, type QuestJournal } from '../shared/quests';
import { followCamera, screenToWorld, type ViewTransform } from './camera';
import type { RenderFrame } from './network/NetworkClient';

interface OnlinePlayerEffects {
  airborne: boolean;
  ripples: { x: number; y: number; maxRadius: number; startedAt: number }[];
  ghosts: { x: number; y: number; z: number; angle: number; startedAt: number }[];
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private onlineEffects = new Map<string, OnlinePlayerEffects>();
  private forestView?: ViewTransform;
  private onlineEvents: { event: CombatEvent; shownAt: number }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context unavailable');
    this.ctx = context;
  }

  private feedbackDuration(event: CombatEvent) {
    return event.type === 'PARRY_SUCCESS' ? PARRY_CONFIG.staggerInflicted * 1000 : 600;
  }

  private getZScale(z: number): number {
    return 1 + Math.min(z / MAX_Z_VISUAL, 1) * 0.45;
  }

  render(player: Player, dummy: Dummy, projectiles: Projectile[], arena: ArenaBounds) {
    this.clear();
    this.drawArena(arena);

    // 2. Vẽ các thực thể theo thứ tự độ cao Z
    if (player.z <= dummy.z) {
      this.drawDummy(dummy);
      this.drawPlayer(player);
    } else {
      this.drawPlayer(player);
      this.drawDummy(dummy);
    }

    // 3. Vẽ Phi kiếm hình học (Projectiles)
    for (const p of projectiles) {
      this.drawProjectile(p);
    }

    // 4. HUD & Thanh kỹ năng
    this.drawHUD(player, dummy, arena);
  }

  getArenaViewport(arena: ArenaBounds) {
    const scale = Math.min(this.canvas.width / arena.width, this.canvas.height / arena.height);
    return {
      scale,
      x: (this.canvas.width - arena.width * scale) / 2,
      y: (this.canvas.height - arena.height * scale) / 2,
    };
  }

  onlineViewport(arena: ArenaBounds, forest: boolean, map = JADE_FOREST) {
    return forest ? this.forestView ?? followCamera(this.canvas, arena, map.spawn) : this.getArenaViewport(arena);
  }

  resetOnline() {
    this.forestView = undefined;
    this.onlineEffects.clear();
    this.onlineEvents = [];
  }

  renderOnline({ players, projectiles, dummy, enemies, events, classCombat }: RenderFrame, localId: string | undefined,
    arena: ArenaBounds, now: number, forest = false, journal?: QuestJournal, loot: readonly GroundDrop[] = [], map = JADE_FOREST, travelEnabled = false) {
    this.clear();
    const ctx = this.ctx;
    const own = players.find(player => player.id === localId);
    this.forestView = forest ? followCamera(this.canvas, arena, own ?? map.spawn) : undefined;
    const viewport = this.onlineViewport(arena, forest, map);
    const origin = screenToWorld({ x: 0, y: 0 }, viewport);
    const width = this.canvas.width / viewport.scale;
    const height = this.canvas.height / viewport.scale;
    const visibleAt = (point: Vec2) => !forest || (point.x >= origin.x - 180 && point.x <= origin.x + width + 180 &&
      point.y >= origin.y - 180 && point.y <= origin.y + height + 180);
    ctx.save();
    ctx.translate(viewport.x, viewport.y);
    ctx.scale(viewport.scale, viewport.scale);
    if (forest) this.drawRegion(map, { ...origin, width, height }, !!journal);
    else this.drawArena(arena);

    this.onlineEvents = localId
      ? this.onlineEvents.filter(({ event, shownAt }) => now - shownAt < this.feedbackDuration(event))
        .concat(events.map((event) => ({ event, shownAt: now }))).slice(-MAX_COMBAT_EVENTS)
      : [];
    if (dummy) this.drawOnlineDummy(dummy, now);
    if (forest && journal) this.drawInteractables(map, journal, visibleAt);
    if (travelEnabled) this.drawPortals(map, visibleAt);
    if (forest) this.drawGroundLoot(loot, visibleAt);
    const schools = new Map(classCombat?.players.map(player => [player.ownerId, player.classCode]));
    const bolts = new Map(classCombat?.bolts.map(shot => [shot.id, shot.kind]));
    if (classCombat) this.drawClassZones(classCombat, visibleAt);

    for (const enemy of enemies ?? []) {
      if (!visibleAt(enemy)) continue;
      this.drawForestEnemy(enemy);
    }
    const visible = new Set(players.map((player) => player.id));
    for (const id of this.onlineEffects.keys()) {
      if (!visible.has(id)) this.onlineEffects.delete(id);
    }
    for (const player of players) {
      if (!visibleAt(player)) {
        this.onlineEffects.delete(player.id);
        continue;
      }
      const z = player.z ?? 0;
      const school = schools.get(player.id);
      const color = school === 'SPELL_CULTIVATOR' ? '#b68aff' : school === 'FORMATION_MASTER' ? '#efc56d' :
        player.id === localId ? '#58a6ff' : '#3fb950';
      this.drawOnlineEffects(player, z, now, player.id === localId);
      if (player.attack) {
        const combo = player.attack.air ? AIR_COMBO : BASIC_COMBO;
        const attack = combo[(player.attack.stage ?? 1) - 1];
        this.drawAttackArc(player, z, player.facingAngle, attack, player.attack.phase);
      }
      if (player.parry) this.drawParryRing(player, PLAYER_RADIUS, this.getZScale(z), player.parry);
      this.drawPlayerGround(player.x, player.y, z, PLAYER_RADIUS);
      const defeated = player.reaction === 'DEFEATED';
      const flash = this.onlineEvents.some(({ event, shownAt }) =>
        event.type !== 'PARRY_SUCCESS' && event.targetId === player.id && now - shownAt < 140);
      let bodyColor = color;
      if (defeated) bodyColor = '#6e7681';
      else if (flash) bodyColor = '#ffffff';
      else if (player.reaction === 'STAGGER') bodyColor = '#d29922';
      const radius = PLAYER_RADIUS * this.getZScale(z);
      this.drawTriangle(player.x, player.y, radius, player.facingAngle, bodyColor, true);
      if (player.hp !== undefined && player.maxHp !== undefined) {
        const top = player.y - radius - 12;
        this.drawHealthBar(player.x, top, 42, player.hp / player.maxHp, color);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.fillStyle = '#c9d1d9';
        ctx.font = '12px monospace';
        ctx.fillText(defeated ? 'Đã gục' : `${player.hp}/${player.maxHp}`, player.x, top - 4);
        if (player.attack && !defeated) {
          const combo = player.attack.air ? AIR_COMBO : BASIC_COMBO;
          ctx.fillText(`${player.attack.air ? 'Trên không' : 'Mặt đất'} ${player.attack.stage ?? 1}/${combo.length}`, player.x, top - 19);
        }
        if (player.casting) {
          ctx.fillStyle = color;
          ctx.fillText(school && school !== 'SWORD_CULTIVATOR' ? 'Đang thi triển' : 'Tam Kiếm Trận', player.x, top - 19);
        }
        ctx.restore();
      }
    }
    for (const shot of projectiles) {
      if (!visibleAt(shot)) continue;
      const kind = bolts.get(shot.id);
      if (kind) this.drawSpell(shot, kind);
      else this.drawOnlineProjectile(shot);
    }
    this.drawCombatFeedback(now);
    ctx.restore();
  }

  private drawClassZones(view: ClassCombatView, visible: (point: Vec2) => boolean) {
    const ctx = this.ctx;
    for (const field of view.fields) {
      if (!visible(field)) continue;
      const radius = ADVANCED_SKILLS.HO_LINH_TRAN.range;
      ctx.save();
      ctx.translate(field.x, field.y);
      ctx.globalAlpha = Math.min(1, field.remainingMs / 320);
      ctx.fillStyle = '#edba4829';
      ctx.strokeStyle = '#e9be61';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      for (let i = 0; i < 2; i++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath();
        for (let j = 0; j <= 3; j++) {
          const angle = j * Math.PI * 2 / 3;
          ctx.lineTo(Math.sin(angle) * radius * .92, -Math.cos(angle) * radius * .92);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const flash of view.flashes) {
      if (!visible(flash)) continue;
      const alpha = flash.remainingMs / 280;
      const radius = flash.kind === 'explosion' ? ADVANCED_SKILLS.HUYEN_LINH_BAO.explosionRadius : 38;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 4;
      ctx.strokeStyle = flash.kind === 'explosion' ? '#c49aff' : '#f1c66e';
      ctx.beginPath();
      if (flash.kind === 'explosion') ctx.arc(flash.x, flash.y, radius * (1 - alpha * .65), 0, Math.PI * 2);
      else {
        ctx.moveTo(flash.x, flash.y - radius);
        ctx.lineTo(flash.x + radius, flash.y);
        ctx.lineTo(flash.x, flash.y + radius);
        ctx.lineTo(flash.x - radius, flash.y);
        ctx.closePath();
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawSpell(shot: ProjectileSnapshot, kind: BoltKind) {
    const ctx = this.ctx;
    const radius = kind === 'blast' ? 13 : 8;
    ctx.save();
    ctx.translate(shot.x, shot.y - shot.z);
    ctx.rotate(shot.angle);
    ctx.fillStyle = '#8751bd88';
    ctx.beginPath();
    ctx.ellipse(-radius, 0, radius * 2.7, radius * .65, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#cfa6ff';
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawGroundLoot(loot: readonly GroundDrop[], visible: (point: Vec2) => boolean) {
    const clusters = new Map<string, GroundDrop[]>();
    for (const drop of loot) {
      if (!visible(drop)) continue;
      const key = drop.x + '/' + drop.y;
      const stack = clusters.get(key);
      if (stack) stack.push(drop);
      else clusters.set(key, [drop]);
    }
    const ctx = this.ctx;
    ctx.save();
    for (const drops of clusters.values()) {
      const { x, y } = drops[0];
      ctx.fillStyle = '#dab868';
      ctx.beginPath();
      ctx.moveTo(x, y - 12); ctx.lineTo(x + 8, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 8, y); ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f5dda8';
      ctx.textAlign = 'center';
      ctx.font = '12px system-ui';
      ctx.fillText(drops.length === 1 ? lootName(drops[0].code) : drops.length + ' chiến lợi phẩm', x, y - 16);
    }
    ctx.restore();
  }

  private drawPortals(map: WorldMap, visible: (point: Vec2) => boolean) {
    const ctx = this.ctx;
    for (const id of PORTAL_IDS) {
      const portal = PORTALS[id];
      if (map.code !== portal.from || !visible(portal)) continue;
      ctx.save();
      ctx.translate(portal.x, portal.y);
      ctx.fillStyle = '#18354a';
      ctx.strokeStyle = '#8cd4e2';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, 0, 35, 20, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = 'bold 14px system-ui';
      ctx.fillStyle = '#c9ebf2';
      ctx.fillText(REGIONS[portal.to].name, 0, -30);
      ctx.restore();
    }
  }

  private drawInteractables(map: WorldMap, journal: QuestJournal, visible: (point: Vec2) => boolean) {
    const ctx = this.ctx;
    for (const id of TARGET_IDS) {
      const target = INTERACTABLES[id];
      if (target.map !== map.code || !visible(target)) continue;
      const { x, y } = target;
      const ready = journal.some(q => q.state === 'READY' && QUESTS[q.id].turnIn === id);
      const available = journal.some(q => q.state === 'AVAILABLE' && QUESTS[q.id].giver === id);
      ctx.save();
      ctx.fillStyle = target.kind === 'npc' ? '#8ad8bc' : '#55bbdc';
      ctx.strokeStyle = '#28525d';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y - 16); ctx.lineTo(x + 13, y);
      ctx.lineTo(x, y + 13); ctx.lineTo(x - 13, y); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '13px system-ui';
      ctx.fillStyle = '#e1efeb';
      ctx.fillText(target.name, x, y - 20);
      if (available || ready) {
        ctx.fillStyle = '#ffdd92';
        ctx.font = 'bold 21px system-ui';
        ctx.fillText(ready ? '?' : '!', x, y - 40);
      }
      ctx.restore();
    }
  }

  private drawRegion(map: WorldMap, view: Rectangle, interactive: boolean) {
    const ctx = this.ctx;

    const intersects = (box: Rectangle) => box.x < view.x + view.width && box.x + box.width > view.x &&
      box.y < view.y + view.height && box.y + box.height > view.y;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, map.width, map.height);
    ctx.clip();
    ctx.fillStyle = map.combat === 'SAFE' ? '#222f41' : map.code === 'HUYEN_CO_RUINS' ? '#2b241f' : '#102828';
    ctx.fillRect(view.x, view.y, view.width, view.height);
    for (const patch of map.terrain) {
      if (!intersects(patch)) continue;
      ctx.fillStyle = map.combat === 'SAFE' ? '#3c5160' :
        map.code === 'HUYEN_CO_RUINS' ? '#45392d' : patch.kind === 'path' ? '#304039' : '#19372e';
      ctx.fillRect(patch.x, patch.y, patch.width, patch.height);
    }
    const left = Math.max(0, Math.floor(view.x / 42) * 42);
    const top = Math.max(0, Math.floor(view.y / 42) * 42);
    for (let y = top; y < Math.min(map.height, view.y + view.height); y += 42) {
      for (let x = left; x < Math.min(map.width, view.x + view.width); x += 42) {
        const seed = (x * 53 + y * 19) % 89;
        ctx.fillStyle = seed % 4 ? '#406457' : '#78917e';
        ctx.fillRect(x + seed % 27, y + seed % 31, 2 + seed % 6, 1);
      }
    }
    if (map.combat === 'SAFE') {
      const { x, y } = map.spawn;
      ctx.strokeStyle = '#7998a1';
      ctx.lineWidth = 3;
      for (const radius of [64, 100, 176]) {
        ctx.beginPath(); ctx.arc(x - 70, y, radius, 0, Math.PI * 2); ctx.stroke();
      }
    } else if (map.code === 'HUYEN_CO_RUINS') {
      const core = map.enemies.find(spawn => spawn.definition === 'RUIN_BOSS')!;
      ctx.strokeStyle = '#796344';
      ctx.lineWidth = 4;
      for (const radius of [145, 246, 320]) {
        ctx.beginPath(); ctx.arc(core.x, core.y, radius, 0, Math.PI * 2); ctx.stroke();
      }
    }
    for (const box of map.obstacles) {
      if (!intersects(box)) continue;
      ctx.fillStyle = box.kind === 'water' ? '#153a4d' : box.kind === 'grove' ? '#173f34' : '#303d47';
      ctx.strokeStyle = box.kind === 'water' ? '#437e89' : '#486c61';
      ctx.lineWidth = 2;
      if (map.combat === 'SAFE' && box.kind === 'rock') {
        const { x, y, width, height } = box;
        ctx.fillStyle = '#273542';
        ctx.fillRect(x, y, width, height);
        ctx.fillStyle = '#416071';
        ctx.fillRect(x + 10, y + 10, width - 20, height - 32);
        ctx.fillStyle = '#93a88d';
        ctx.fillRect(x + 14, y + height - 25, width - 28, 5);
        ctx.strokeStyle = '#7098ab';
        ctx.strokeRect(x + 25, y + 26, width - 50, height - 66);
        ctx.beginPath();
        ctx.moveTo(x + width / 2, y + 26);
        ctx.lineTo(x + width / 2, y + height - 40);
        ctx.stroke();
        continue;
      }
      ctx.fillRect(box.x, box.y, box.width, box.height);
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.width, box.height);
      ctx.clip();
      for (let y = box.y + 20; y < box.y + box.height; y += 41) {
        for (let x = box.x + 20; x < box.x + box.width; x += 45) {
          const offset = (x * 13 + y * 7) % 15;
          if (box.kind === 'water') {
            ctx.fillStyle = '#356373';
            ctx.fillRect(x + offset, y, 19, 1);
          } else if (box.kind === 'rock') {
            ctx.fillStyle = '#5c6e76';
            ctx.beginPath();
            ctx.moveTo(x - 14, y + 9); ctx.lineTo(x - 9, y - 9);
            ctx.lineTo(x + 2, y - 13); ctx.lineTo(x + 15, y + 3); ctx.lineTo(x + 8, y + 9);
            ctx.fill();
          } else {
            ctx.fillStyle = offset > 7 ? '#36745b' : '#295b4c';
            ctx.beginPath();
            ctx.ellipse(x + offset, y, 15, 22, 0.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore();
    }
    ctx.strokeStyle = '#62ad96';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(map.spawn.x, map.spawn.y, 53, 0, Math.PI * 2);
    ctx.stroke();
    if (!interactive && map.code === 'JADE_FOREST') {
      ctx.fillStyle = '#8dc9b7';
      ctx.textAlign = 'center';
      ctx.font = '13px system-ui';
      ctx.fillText('Trạm dẫn đường', map.spawn.x, map.spawn.y + 74);
    }
    ctx.strokeRect(1, 1, map.width - 2, map.height - 2);
    ctx.restore();
  }

  private drawForestEnemy(enemy: NonNullable<RenderFrame['enemies']>[number]) {
    const ctx = this.ctx;
    const { x, y, hp } = enemy;
    const definition = ENEMY_DEFINITIONS[enemy.definition];
    ctx.save();
    ctx.translate(x, y);
    if (enemy.warning) {
      ctx.fillStyle = enemy.warning.kind === 'shockwave' ? '#fa6e3844' : '#f4b45338';
      ctx.strokeStyle = enemy.warning.kind === 'shockwave' ? '#ff7858' : '#ffcc75';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, enemy.warning.radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    if (enemy.phase) ctx.scale(1.7, 1.7);
    ctx.globalAlpha = hp > 0 ? 1 : .37;
    ctx.fillStyle = '#0a1c1b';
    ctx.beginPath(); ctx.ellipse(0, 10, 25, 12, 0, 0, Math.PI * 2); ctx.fill();
    if (enemy.definition === 'JADE_BEAST') {
      ctx.fillStyle = enemy.slowMs ? '#a983d1' : enemy.state === 'ATTACK' ? '#d29a63' : '#6eaa76';
      ctx.beginPath();
      ctx.moveTo(-21, 11); ctx.lineTo(-15, -15); ctx.lineTo(-5, -9);
      ctx.lineTo(11, -20); ctx.lineTo(19, -6); ctx.lineTo(23, 11);
      ctx.lineTo(8, 18); ctx.lineTo(-11, 17); ctx.fill();
      ctx.fillStyle = '#e1f8bb';
      ctx.fillRect(-8, -2, 4, 3); ctx.fillRect(8, -2, 4, 3);
    } else {
      const core = enemy.warning ? '#ffc17b' : enemy.slowMs ? '#c6a1f2' :
        enemy.definition === 'RUIN_GUARD' ? '#9cd7d7' : '#ef995b';
      ctx.fillStyle = '#242c33';
      ctx.strokeStyle = enemy.phase ? '#e4b075' : '#869e9e';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-21, -8); ctx.lineTo(-12, -20); ctx.lineTo(12, -20); ctx.lineTo(21, -8);
      ctx.lineTo(19, 14); ctx.lineTo(0, 23); ctx.lineTo(-19, 14); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.strokeStyle = core;
      ctx.beginPath(); ctx.arc(0, 2, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = core;
      ctx.fillRect(-2, -2, 4, 8);
      ctx.fillRect(-17, 10, 6, 2); ctx.fillRect(11, 10, 6, 2);
    }
    if (hp > 0) this.drawHealthBar(0, -29, 46, hp / enemy.maxHp, '#dfb175');
    ctx.font = '12px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e6edcf';
    ctx.fillText(hp ? definition.name : 'Đang hồi sinh', 0, -36);
    ctx.restore();
  }

  private drawOnlineDummy(dummy: DummySnapshot, now: number) {
    const defeated = dummy.state === 'DEFEATED';
    const flashing = this.onlineEvents.some(({ event, shownAt }) => event.targetId === dummy.id && now - shownAt < 120);
    const color = flashing ? '#ffffff' : defeated ? '#6e7681' : dummy.state === 'IDLE' ? '#f85149' : '#ffd33d';
    const top = dummy.y - DUMMY_RADIUS * this.getZScale(dummy.z);
    if (dummy.groundSlam) this.drawGroundSlam(dummy, DUMMY_RADIUS, dummy.groundSlam);
    if (dummy.attack && dummy.facingAngle !== undefined) {
      this.drawDummyAttackArc(dummy, dummy.facingAngle, dummy.attack.phase);
    }
    this.drawDummyBody(dummy, dummy.z, DUMMY_RADIUS, color);
    if (!defeated && dummy.facingAngle !== undefined) {
      const ctx = this.ctx;
      ctx.strokeStyle = '#e6edf3';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(dummy.x, dummy.y);
      ctx.lineTo(dummy.x + Math.cos(dummy.facingAngle) * 18, dummy.y + Math.sin(dummy.facingAngle) * 18);
      ctx.stroke();
    }
    this.drawHealthBar(dummy.x, top - 14, 56, dummy.hp / dummy.maxHp, '#f85149');

    const ctx = this.ctx;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '12px monospace';
    ctx.fillStyle = '#c9d1d9';
    ctx.fillText(defeated ? 'Dummy đã gục' : `Dummy ${dummy.hp}/${dummy.maxHp}`, dummy.x, top - 19);
    ctx.restore();
  }

  private drawCombatFeedback(now: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    for (const { event, shownAt } of this.onlineEvents) {
      const progress = (now - shownAt) / this.feedbackDuration(event);
      if (event.type === 'PARRY_SUCCESS') {
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#3fb950';
        ctx.fillText('PARRIED! STAGGER', event.x, event.y - 62);
        continue;
      }
      if (event.type === 'PROJECTILE_HIT' && now - shownAt < 160) {
        const impact = (now - shownAt) / 160;
        ctx.globalAlpha = 1 - impact;
        ctx.strokeStyle = '#a5d6ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(event.x, event.y, (4 + impact * 12) * this.getZScale(event.z), 0, 2 * Math.PI);
        ctx.stroke();
      }
      ctx.globalAlpha = 1 - progress;
      ctx.fillStyle = '#ffd33d';
      const offset = ((event.id % 3) - 1) * 26;
      ctx.fillText(`-${event.damage}`, event.x + offset, event.y - 62 - progress * 24);
    }
    ctx.restore();
  }

  private drawOnlineEffects(player: PlayerSnapshot, z: number, now: number, local: boolean) {
    const airborne = z > 0;
    let effects = this.onlineEffects.get(player.id);
    if (!effects) {
      effects = { airborne, ripples: [], ghosts: [] };
      this.onlineEffects.set(player.id, effects);
    }
    if (airborne !== effects.airborne) {
      effects.ripples.push({ x: player.x, y: player.y, maxRadius: airborne ? 44 : 52, startedAt: now });
      effects.airborne = airborne;
    }
    effects.ripples = effects.ripples.filter((ripple) => {
      const age = (now - ripple.startedAt) / 1000;
      const radius = PLAYER_RADIUS * 0.6 + age * 110;
      const alpha = 0.7 - age * 2.2;
      if (radius >= ripple.maxRadius || alpha <= 0) return false;
      this.drawRipple(ripple.x, ripple.y, radius, alpha);
      return true;
    });

    const lastGhost = effects.ghosts.at(-1);
    if (player.dashing && (!lastGhost || now - lastGhost.startedAt >= 1000 / SIMULATION_HZ)) {
      effects.ghosts.push({ x: player.x, y: player.y, z, angle: player.facingAngle, startedAt: now });
    }
    const color = local ? '88, 166, 255' : '63, 185, 80';
    effects.ghosts = effects.ghosts.filter((ghost) => {
      const alpha = 0.45 - (now - ghost.startedAt) / 1000 * 4.5;
      if (alpha <= 0) return false;
      this.drawTriangle(ghost.x, ghost.y, PLAYER_RADIUS * this.getZScale(ghost.z), ghost.angle, `rgba(${color}, ${alpha})`, false);
      return true;
    });
  }

  private drawRipple(x: number, y: number, radius: number, alpha: number) {
    const ctx = this.ctx;
    ctx.strokeStyle = `rgba(121, 192, 255, ${alpha})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  private clear() {
    this.ctx.fillStyle = '#090c10';
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private drawArena(arena: ArenaBounds) {
    const ctx = this.ctx;
    ctx.fillStyle = '#11161d';
    ctx.fillRect(0, 0, arena.width, arena.height);

    ctx.strokeStyle = '#1b222c';
    ctx.lineWidth = 1;
    const step = 64;
    for (let x = 0; x <= arena.width; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, arena.height); ctx.stroke();
    }
    for (let y = 0; y <= arena.height; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(arena.width, y); ctx.stroke();
    }

    ctx.strokeStyle = '#30363d';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, arena.width, arena.height);
  }

  private drawOnlineProjectile(shot: ProjectileSnapshot) {
    const age = PROJECTILE_CONFIG.lifetime - shot.life;
    const count = Math.min(PROJECTILE_CONFIG.trailLength, Math.floor(age * SIMULATION_HZ + 1e-8));
    const stride = SKILL_CONFIG.swordVolley.projectileSpeed / SIMULATION_HZ;
    const dx = Math.cos(shot.angle) * stride;
    const dy = Math.sin(shot.angle) * stride;
    const trail = Array.from({ length: count }, (_, i) => ({
      x: shot.x - dx * (count - i),
      y: shot.y - dy * (count - i),
    }));
    this.drawProjectile({ pos: shot, z: shot.z, angle: shot.angle, trail });
  }

  private drawProjectile(p: Pick<Projectile, 'pos' | 'z' | 'angle' | 'trail'>) {
    const ctx = this.ctx;
    const scale = this.getZScale(p.z);

    // Bóng đổ dưới mặt đất
    const shadowOffset = p.z * 0.55;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.arc(p.pos.x + 4 + shadowOffset, p.pos.y + 6 + shadowOffset, 5, 0, Math.PI * 2);
    ctx.fill();

    // Vệt sáng đường bay
    for (let i = 0; i < p.trail.length; i++) {
      const t = p.trail[i];
      const alpha = ((i + 1) / p.trail.length) * 0.4;
      ctx.fillStyle = `rgba(121, 192, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 4 * scale, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mũi phi kiếm tam giác nhọn
    ctx.save();
    ctx.translate(p.pos.x, p.pos.y);
    ctx.rotate(p.angle);
    ctx.fillStyle = '#a5d6ff';
    ctx.beginPath();
    ctx.moveTo(14 * scale, 0);
    ctx.lineTo(-8 * scale, 5 * scale);
    ctx.lineTo(-4 * scale, 0);
    ctx.lineTo(-8 * scale, -5 * scale);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawPlayer(player: Player) {
    const ctx = this.ctx;
    const scale = this.getZScale(player.z);

    // Vòng sóng mặt đất khi giậm nhảy / tiếp đất
    for (const r of player.groundRipples) {
      this.drawRipple(r.x, r.y, r.radius, r.alpha);
    }

    // Dư ảnh Dash / Skill 1
    for (const ghost of player.afterimages) {
      const gScale = this.getZScale(ghost.z);
      const prefix = ghost.color ?? 'rgba(88, 166, 255, ';
      this.drawTriangle(ghost.x, ghost.y, player.radius * gScale, ghost.angle, `${prefix}${ghost.alpha})`, false);
    }

    // Vùng quạt chém
    if (isAttackPhase(player.state)) {
      this.drawAttackArc(player.pos, player.z, player.facingAngle, player.currentAttackData, player.state, player.isLauncherSwing);
    }

    // Vòng chém xuyên khi dùng Skill 1
    if (player.state === 'SKILL_PIERCE') {
      ctx.beginPath();
      ctx.arc(player.pos.x, player.pos.y, 46 * scale, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(63, 185, 80, 0.8)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Vòng Parry
    if (isParryPhase(player.state)) this.drawParryRing(player.pos, player.radius, scale, player.state);

    this.drawPlayerGround(player.pos.x, player.pos.y, player.z, player.radius);

    const bodyColor =
      player.hitFlashTimer > 0
        ? '#ffffff'
        : player.state === 'STAGGER'
          ? '#d29922'
          : player.state === 'SKILL_PIERCE'
            ? '#3fb950'
            : '#58a6ff';

    this.drawTriangle(player.pos.x, player.pos.y, player.radius * scale, player.facingAngle, bodyColor, true);
  }

  private drawAttackArc(
    pos: Vec2, z: number, angle: number, attack: AttackFrameData, phase: AttackPhase, launcher = false,
  ) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.arc(pos.x, pos.y, attack.range * this.getZScale(z), angle - attack.arcAngle / 2, angle + attack.arcAngle / 2);
    ctx.closePath();
    if (phase === 'ATTACK_STARTUP') ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    else if (phase === 'ATTACK_ACTIVE') ctx.fillStyle = launcher ? 'rgba(63, 185, 80, 0.45)' : 'rgba(88, 166, 255, 0.45)';
    else ctx.fillStyle = 'rgba(210, 153, 34, 0.22)';
    ctx.fill();
  }

  private drawParryRing(pos: Vec2, radius: number, scale: number, phase: ParryPhase) {
    const ctx = this.ctx;
    const active = phase === 'PARRY_ACTIVE';
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, (radius + (active ? 12 : 8)) * scale, 0, Math.PI * 2);
    ctx.strokeStyle = active ? '#3fb950' : 'rgba(248, 81, 73, 0.45)';
    ctx.lineWidth = active ? 4 : 2;
    ctx.stroke();
  }

  private drawPlayerGround(x: number, y: number, z: number, radius: number) {
    const ctx = this.ctx;
    // Bóng đổ trên mặt đất
    const shadowOffset = z * 0.55;
    const shadowScale = Math.max(0.45, 1 - (z / MAX_Z_VISUAL) * 0.4);
    ctx.fillStyle = `rgba(0, 0, 0, ${0.45 * shadowScale})`;
    ctx.beginPath();
    ctx.arc(
      x + 6 + shadowOffset,
      y + 8 + shadowOffset,
      radius * 0.9 * shadowScale,
      0,
      Math.PI * 2
    );
    ctx.fill();

    if (z > 0) {
      ctx.strokeStyle = 'rgba(88, 166, 255, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawDummy(dummy: Dummy) {
    const ctx = this.ctx;
    const scale = this.getZScale(dummy.z);
    const scaledRadius = dummy.radius * scale;

    if (dummy.groundSlamEffectTimer > 0) {
      this.drawGroundSlam(dummy.pos, dummy.radius, dummy.groundSlamEffectTimer);
    }

    if (isAttackPhase(dummy.state)) {
      this.drawDummyAttackArc(dummy.pos, dummy.facingAngle, dummy.state);
    }

    const bodyColor =
      dummy.hitFlashTimer > 0
        ? '#ffffff'
        : dummy.state === 'STAGGER' || dummy.state === 'AIRBORNE'
          ? '#ffd33d'
          : '#f85149';
    this.drawDummyBody(dummy.pos, dummy.z, dummy.radius, bodyColor);
    this.drawHealthBar(dummy.pos.x, dummy.pos.y - scaledRadius - 14, 56, dummy.hp / dummy.maxHp, '#f85149');

    if (dummy.damageTextTimer > 0) {
      ctx.fillStyle = '#ffd33d';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(`-${dummy.lastDamageTaken}`, dummy.pos.x - 14, dummy.pos.y - scaledRadius - 24);
    }

    if (dummy.statusTextTimer > 0) {
      ctx.fillStyle = '#3fb950';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(dummy.statusText, dummy.pos.x - 45, dummy.pos.y - scaledRadius - 42);
    }
  }

  private drawGroundSlam(pos: Vec2, radius: number, remaining: number) {
    const ctx = this.ctx;
    const progress = 1 - remaining / DUMMY_GROUND_SLAM_SECONDS;
    ctx.strokeStyle = `rgba(255, 211, 61, ${1 - progress})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius + progress * 95, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawDummyAttackArc(pos: Vec2, angle: number, phase: AttackPhase) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.arc(pos.x, pos.y, DUMMY_ATTACK.range, angle - DUMMY_ATTACK.arcAngle / 2, angle + DUMMY_ATTACK.arcAngle / 2);
    ctx.closePath();
    if (phase === 'ATTACK_STARTUP') ctx.fillStyle = 'rgba(248, 81, 73, 0.16)';
    else if (phase === 'ATTACK_ACTIVE') ctx.fillStyle = 'rgba(248, 81, 73, 0.55)';
    else ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
  }

  private drawDummyBody(pos: Vec2, z: number, radius: number, color: string) {
    const ctx = this.ctx;
    const scaledRadius = radius * this.getZScale(z);
    const shadowOffset = z * 0.55;
    const shadowScale = Math.max(0.45, 1 - (z / MAX_Z_VISUAL) * 0.4);
    const shadowSize = radius * 2 * shadowScale;
    ctx.fillStyle = `rgba(0, 0, 0, ${0.45 * shadowScale})`;
    ctx.fillRect(
      pos.x - shadowSize / 2 + 6 + shadowOffset,
      pos.y - shadowSize / 2 + 8 + shadowOffset,
      shadowSize,
      shadowSize
    );

    if (z > 0) {
      ctx.strokeStyle = 'rgba(248, 81, 73, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = color;
    ctx.fillRect(pos.x - scaledRadius, pos.y - scaledRadius, scaledRadius * 2, scaledRadius * 2);
  }

  private drawHealthBar(x: number, y: number, width: number, ratio: number, color: string) {
    const left = x - width / 2;
    this.ctx.fillStyle = '#30363d';
    this.ctx.fillRect(left, y, width, 6);
    this.ctx.fillStyle = color;
    this.ctx.fillRect(left, y, width * ratio, 6);
  }

  private drawHUD(player: Player, dummy: Dummy, arena: ArenaBounds) {
    const ctx = this.ctx;
    ctx.fillStyle = '#8b949e';
    ctx.font = '14px monospace';
    ctx.fillText(
      'WQL | WASD: Di chuyển | Space: Nhảy | Shift: Dash | LMB: Chém | RMB/E: Parry | Q: Hất tung | 1: Xuyên Kiếm | 2: Tam Kiếm',
      20,
      28
    );
    ctx.fillStyle = '#58a6ff';
    ctx.fillText(
      `Player Z: ${Math.round(player.z)} | State: ${player.state} (${player.z > 0 ? 'AIR' : 'GROUND'} ${player.comboIndex + 1}/3)`,
      20,
      50
    );
    ctx.fillStyle = '#f85149';
    ctx.fillText(`Dummy  Z: ${Math.round(dummy.z)} | State: ${dummy.state}`, 20, 72);

    // Thanh ô kỹ năng ở cạnh dưới màn hình
    const slots = [
      { key: 'SPACE', name: 'Nhảy', cd: player.z > 0 ? 0.1 : 0 },
      { key: 'SHIFT', name: 'Dash', cd: player.dashCooldownTimer },
      { key: 'E/RMB', name: 'Parry', cd: player.parryCooldownTimer },
      { key: 'Q', name: 'Hất Tung', cd: player.launcherCooldownTimer },
      { key: '1', name: 'Xuyên Kiếm', cd: player.skill1CooldownTimer },
      { key: '2', name: 'Tam Kiếm', cd: player.skill2CooldownTimer },
    ];

    const slotW = 104;
    const slotH = 54;
    const gap = 12;
    const totalW = slots.length * slotW + (slots.length - 1) * gap;
    const startX = (arena.width - totalW) / 2;
    const startY = arena.height - slotH - 20;

    slots.forEach((s, idx) => {
      const x = startX + idx * (slotW + gap);
      const ready = s.cd <= 0;

      ctx.fillStyle = ready ? 'rgba(22, 27, 34, 0.9)' : 'rgba(13, 17, 23, 0.9)';
      ctx.fillRect(x, startY, slotW, slotH);

      ctx.strokeStyle = ready ? '#58a6ff' : '#30363d';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, startY, slotW, slotH);

      ctx.fillStyle = '#8b949e';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(`[${s.key}]`, x + 8, startY + 16);

      ctx.fillStyle = ready ? '#e6edf3' : '#6e7681';
      ctx.font = '12px monospace';
      ctx.fillText(s.name, x + 8, startY + 34);

      ctx.fillStyle = ready ? '#3fb950' : '#f85149';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(ready ? 'READY' : `${s.cd.toFixed(1)}s`, x + 8, startY + 48);
    });
  }

  private drawTriangle(x: number, y: number, r: number, angle: number, color: string, isCore: boolean) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(r + 6, 0);
    ctx.lineTo(-r * 0.85, r * 0.85);
    ctx.lineTo(-r * 0.85, -r * 0.85);
    ctx.closePath();
    ctx.fill();

    if (isCore) {
      ctx.fillStyle = '#e6edf3';
      ctx.beginPath();
      ctx.arc(-2, 0, Math.max(4, r * 0.22), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
