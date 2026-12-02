export interface Vec2 {
  x: number;
  y: number;
}

export function normalize(v: Vec2): Vec2 {
  const len = Math.hypot(v.x, v.y);
  if (len === 0) return { x: 0, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeAngle(angle: number): number {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

export function checkArcHit(
  origin: Vec2,
  facingAngle: number,
  range: number,
  arcAngle: number,
  targetPos: Vec2,
  targetRadius: number
): boolean {
  const dx = targetPos.x - origin.x;
  const dy = targetPos.y - origin.y;
  const dist = Math.hypot(dx, dy);

  if (dist > range + targetRadius) return false;
  if (dist <= targetRadius) return true;

  const angleToTarget = Math.atan2(dy, dx);
  const diff = Math.abs(normalizeAngle(angleToTarget - facingAngle));
  return diff <= arcAngle * 0.5;
}