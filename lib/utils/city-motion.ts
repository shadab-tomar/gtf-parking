import type { Pose } from "../../types/game.ts";

export interface CityBody extends Pose { width: number; length: number }

export function containsCityBody(x: number, z: number, body: CityBody, padding = 0) {
  const dx = x - body.x;
  const dz = z - body.z;
  const sin = Math.sin(body.yaw);
  const cos = Math.cos(body.yaw);
  return Math.abs(dx * cos - dz * sin) < body.width / 2 + padding
    && Math.abs(dx * sin + dz * cos) < body.length / 2 + padding;
}

export function cityBodiesTouch(a: CityBody, b: CityBody) {
  const x = b.x - a.x;
  const z = b.z - a.z;
  if (x * x + z * z > (a.length + b.length) ** 2) return false;
  const gap = a.yaw - b.yaw;
  const cosine = Math.abs(Math.cos(gap));
  const sine = Math.abs(Math.sin(gap));
  function overlaps(body: CityBody, other: CityBody) {
    const sin = Math.sin(body.yaw);
    const cos = Math.cos(body.yaw);
    return Math.abs(x * cos - z * sin) * 2 < body.width + other.width * cosine + other.length * sine
      && Math.abs(x * sin + z * cos) * 2 < body.length + other.length * cosine + other.width * sine;
  }
  return overlaps(a, b) && overlaps(b, a);
}

export function citySteering(steering: number, speed: number) {
  return steering / (1 + (Math.abs(speed) / 7.8) ** 1.75);
}

export function cityGroundMotion(height: number, velocity: number, ground: number, dt: number) {
  if (ground > height - 0.04 && velocity <= 0) return { height: ground, velocity: 0 };
  const fall = velocity - 9.81 * dt;
  const next = height + (velocity + fall) * 0.5 * dt;
  return next <= ground ? { height: ground, velocity: 0 } : { height: next, velocity: fall };
}

export const pedestrianSpacing = 0.72;

export function canPassPedestrian(fromX: number, fromZ: number, x: number, z: number, other: Pick<Pose, "x" | "z">) {
  const next = (x - other.x) ** 2 + (z - other.z) ** 2;
  const previous = (fromX - other.x) ** 2 + (fromZ - other.z) ** 2;
  return next >= pedestrianSpacing ** 2 || next > previous;
}
