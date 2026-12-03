import { DUMMY_ATTACK, MAX_Z_VISUAL } from '../shared/combat';
import { Dummy } from '../shared/Dummy';
import { type ArenaBounds, Player } from '../shared/Player';
import { Projectile } from '../shared/Projectile';
import { PLAYER_RADIUS } from '../shared/config';
import type { PlayerSnapshot } from '../shared/protocol';

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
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

  renderOnline(players: PlayerSnapshot[], localId: string | undefined, arena: ArenaBounds) {
    this.clear();
    const ctx = this.ctx;
    const viewport = this.getArenaViewport(arena);
    ctx.save();
    ctx.translate(viewport.x, viewport.y);
    ctx.scale(viewport.scale, viewport.scale);
    this.drawArena(arena);

    for (const player of players) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.arc(player.x + 6, player.y + 8, PLAYER_RADIUS * 0.9, 0, Math.PI * 2);
      ctx.fill();
      const color = player.id === localId ? '#58a6ff' : '#3fb950';
      this.drawTriangle(player.x, player.y, PLAYER_RADIUS, player.facingAngle, color, true);
    }
    ctx.restore();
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

  private drawProjectile(p: Projectile) {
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
      ctx.strokeStyle = `rgba(121, 192, 255, ${r.alpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Dư ảnh Dash / Skill 1
    for (const ghost of player.afterimages) {
      const gScale = this.getZScale(ghost.z);
      const prefix = ghost.color ?? 'rgba(88, 166, 255, ';
      this.drawTriangle(ghost.x, ghost.y, player.radius * gScale, ghost.angle, `${prefix}${ghost.alpha})`, false);
    }

    // Vùng quạt chém
    if (
      player.state === 'ATTACK_STARTUP' ||
      player.state === 'ATTACK_ACTIVE' ||
      player.state === 'ATTACK_RECOVERY'
    ) {
      const atk = player.currentAttackData;
      ctx.beginPath();
      ctx.moveTo(player.pos.x, player.pos.y);
      ctx.arc(
        player.pos.x,
        player.pos.y,
        atk.range * scale,
        player.facingAngle - atk.arcAngle / 2,
        player.facingAngle + atk.arcAngle / 2
      );
      ctx.closePath();

      if (player.state === 'ATTACK_STARTUP') {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      } else if (player.state === 'ATTACK_ACTIVE') {
        ctx.fillStyle = player.isLauncherSwing ? 'rgba(63, 185, 80, 0.45)' : 'rgba(88, 166, 255, 0.45)';
      } else {
        ctx.fillStyle = 'rgba(210, 153, 34, 0.22)';
      }
      ctx.fill();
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
    if (player.state === 'PARRY_ACTIVE') {
      ctx.beginPath();
      ctx.arc(player.pos.x, player.pos.y, (player.radius + 12) * scale, 0, Math.PI * 2);
      ctx.strokeStyle = '#3fb950';
      ctx.lineWidth = 4;
      ctx.stroke();
    } else if (player.state === 'PARRY_RECOVERY') {
      ctx.beginPath();
      ctx.arc(player.pos.x, player.pos.y, (player.radius + 8) * scale, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(248, 81, 73, 0.45)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Bóng đổ trên mặt đất
    const shadowOffset = player.z * 0.55;
    const shadowScale = Math.max(0.45, 1 - (player.z / MAX_Z_VISUAL) * 0.4);
    ctx.fillStyle = `rgba(0, 0, 0, ${0.45 * shadowScale})`;
    ctx.beginPath();
    ctx.arc(
      player.pos.x + 6 + shadowOffset,
      player.pos.y + 8 + shadowOffset,
      player.radius * 0.9 * shadowScale,
      0,
      Math.PI * 2
    );
    ctx.fill();

    if (player.z > 0) {
      ctx.strokeStyle = 'rgba(88, 166, 255, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(player.pos.x, player.pos.y, player.radius, 0, Math.PI * 2);
      ctx.stroke();
    }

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

  private drawDummy(dummy: Dummy) {
    const ctx = this.ctx;
    const scale = this.getZScale(dummy.z);
    const scaledRadius = dummy.radius * scale;

    if (dummy.groundSlamEffectTimer > 0) {
      const progress = 1 - dummy.groundSlamEffectTimer / 0.35;
      ctx.strokeStyle = `rgba(255, 211, 61, ${1 - progress})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(dummy.pos.x, dummy.pos.y, dummy.radius + progress * 95, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (
      dummy.state === 'ATTACK_STARTUP' ||
      dummy.state === 'ATTACK_ACTIVE' ||
      dummy.state === 'ATTACK_RECOVERY'
    ) {
      ctx.beginPath();
      ctx.moveTo(dummy.pos.x, dummy.pos.y);
      ctx.arc(
        dummy.pos.x,
        dummy.pos.y,
        DUMMY_ATTACK.range,
        dummy.facingAngle - DUMMY_ATTACK.arcAngle / 2,
        dummy.facingAngle + DUMMY_ATTACK.arcAngle / 2
      );
      ctx.closePath();

      if (dummy.state === 'ATTACK_STARTUP') {
        ctx.fillStyle = 'rgba(248, 81, 73, 0.16)';
      } else if (dummy.state === 'ATTACK_ACTIVE') {
        ctx.fillStyle = 'rgba(248, 81, 73, 0.55)';
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      }
      ctx.fill();
    }

    const shadowOffset = dummy.z * 0.55;
    const shadowScale = Math.max(0.45, 1 - (dummy.z / MAX_Z_VISUAL) * 0.4);
    const shadowSize = dummy.radius * 2 * shadowScale;
    ctx.fillStyle = `rgba(0, 0, 0, ${0.45 * shadowScale})`;
    ctx.fillRect(
      dummy.pos.x - shadowSize / 2 + 6 + shadowOffset,
      dummy.pos.y - shadowSize / 2 + 8 + shadowOffset,
      shadowSize,
      shadowSize
    );

    if (dummy.z > 0) {
      ctx.strokeStyle = 'rgba(248, 81, 73, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(dummy.pos.x, dummy.pos.y, dummy.radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle =
      dummy.hitFlashTimer > 0
        ? '#ffffff'
        : dummy.state === 'STAGGER' || dummy.state === 'AIRBORNE'
          ? '#ffd33d'
          : '#f85149';
    ctx.fillRect(dummy.pos.x - scaledRadius, dummy.pos.y - scaledRadius, scaledRadius * 2, scaledRadius * 2);

    ctx.fillStyle = '#30363d';
    ctx.fillRect(dummy.pos.x - 28, dummy.pos.y - scaledRadius - 14, 56, 6);
    ctx.fillStyle = '#f85149';
    ctx.fillRect(dummy.pos.x - 28, dummy.pos.y - scaledRadius - 14, 56 * (dummy.hp / dummy.maxHp), 6);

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
