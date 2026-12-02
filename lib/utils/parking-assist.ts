import type { Level, ParkingBay, Pose } from "../../types/game.ts";
import type { VehicleId } from "../../types/vehicle.ts";
import { CAR_LENGTH, CAR_WIDTH, LOT_LENGTH, LOT_WIDTH, obstacleOutline, playerOutline, steeringCurvature } from "./driving.ts";

export const sensorRange = 2.4;

interface Point { x: number; z: number }
export interface ParkingClearance { front: number; rear: number }

export function createParkingSensors(level: Level, vehicle: VehicleId) {
  const halfWidth = (level.lot?.width ?? LOT_WIDTH) / 2;
  const halfLength = (level.lot?.length ?? LOT_LENGTH) / 2;
  const edges = [...level.obstacles.map(obstacleOutline), [
    { x: -halfWidth, z: -halfLength }, { x: halfWidth, z: -halfLength },
    { x: halfWidth, z: halfLength }, { x: -halfWidth, z: halfLength },
  ]].flatMap((polygon) => polygon.map((point, index) => {
    const end = polygon[(index + 1) % polygon.length];
    return { x: point.x, z: point.z, dx: end.x - point.x, dz: end.z - point.z };
  }));

  const body = playerOutline(vehicle);
  const bumper = (sign: number) => {
    const center = Math.max(...body.map(([, z]) => z * sign));
    const corners = body.filter(([, z]) => z * sign >= center - 0.15);
    const side = Math.max(...corners.map(([x]) => Math.abs(x)));
    const end = Math.max(...corners.filter(([x]) => Math.abs(x) >= side - 0.02).map(([, z]) => z * sign));
    return [[0, center * sign], [-side, end * sign], [side, end * sign]].map(([x, z]) => ({
      x: x * CAR_WIDTH, z: z * CAR_LENGTH,
    }));
  };
  const front = bumper(-1);
  const rear = bumper(1);

  function distance(pose: Pose, origins: Point[], sign: number) {
    const sin = Math.sin(pose.yaw);
    const cos = Math.cos(pose.yaw);
    const dx = sin * sign;
    const dz = cos * sign;
    let closest = Infinity;
    for (const origin of origins) {
      const x = pose.x + origin.x * cos + origin.z * sin;
      const z = pose.z - origin.x * sin + origin.z * cos;
      for (const edge of edges) {
        const determinant = dx * edge.dz - dz * edge.dx;
        if (Math.abs(determinant) < 1e-8) continue;
        const ox = edge.x - x;
        const oz = edge.z - z;
        const travel = (ox * edge.dz - oz * edge.dx) / determinant;
        if (travel < 0 || travel > sensorRange || travel >= closest) continue;
        const segment = (ox * dz - oz * dx) / determinant;
        if (segment >= 0 && segment <= 1) closest = travel;
      }
    }
    return closest;
  }

  return {
    measure: (pose: Pose): ParkingClearance => ({ front: distance(pose, front, -1), rear: distance(pose, rear, 1) }),
    rearBumper: rear[0].z,
    halfWidth: Math.max(...body.map(([x]) => Math.abs(x) * CAR_WIDTH)),
  };
}

export function reverseGuidePoint(steering: number, travel: number, side: number, rearBumper: number): Point {
  const curvature = steeringCurvature(steering);
  if (Math.abs(curvature) < 1e-6) return { x: side, z: travel + rearBumper };
  const angle = curvature * travel;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  return {
    x: (1 - cos) / curvature + cos * side + sin * rearBumper,
    z: sin / curvature - sin * side + cos * rearBumper,
  };
}

export function parkingPrecision(pose: Pose, bay: ParkingBay) {
  const sin = Math.sin(bay.yaw);
  const cos = Math.cos(bay.yaw);
  const dx = pose.x - bay.x;
  const dz = pose.z - bay.z;
  const positionError = Math.hypot((dx * cos - dz * sin) / (bay.width / 2), (dx * sin + dz * cos) / (bay.length / 2));
  const angleError = Math.acos(Math.abs(Math.cos(pose.yaw - bay.yaw)));
  const positionScore = Math.max(0, 1 - positionError);
  const angleScore = Math.max(0, 1 - angleError / (Math.PI / 15));
  return Math.round(100 * (positionScore * 0.7 + angleScore * 0.3));
}
