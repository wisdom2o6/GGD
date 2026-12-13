import { clamp, type Vec2 } from '../shared/math.ts';
import type { ArenaBounds } from '../shared/Player.ts';

export interface ViewTransform extends Vec2 { scale: number }

export function followCamera(view: ArenaBounds, world: ArenaBounds, target: Vec2): ViewTransform {
  const offset = (length: number, size: number, center: number) => size >= length
    ? (size - length) / 2 : 0 - clamp(center - size / 2, 0, length - size);
  return { x: offset(world.width, view.width, target.x), y: offset(world.height, view.height, target.y), scale: 1 };
}

export function mapPoint(position: Vec2, map: ArenaBounds, viewport: ArenaBounds): Vec2 {
  const scale = Math.min(viewport.width / map.width, viewport.height / map.height);
  return worldToScreen(position, {
    scale, x: (viewport.width - map.width * scale) / 2, y: (viewport.height - map.height * scale) / 2,
  });
}

export function worldToScreen(position: Vec2, view: ViewTransform): Vec2 {
  return { x: position.x * view.scale + view.x, y: position.y * view.scale + view.y };
}

export function screenToWorld(position: Vec2, view: ViewTransform): Vec2 {
  return { x: (position.x - view.x) / view.scale, y: (position.y - view.y) / view.scale };
}
