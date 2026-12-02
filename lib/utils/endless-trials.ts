import type { ApproachGate, Gear, Level, Obstacle, ParkingBay, Pose } from "../../types/game.ts";
import { advanceDrive, createDriveState, LOT_LENGTH, LOT_WIDTH, STALL_SPACING, obstaclesOverlap, parkingRow } from "./driving.ts";

type Route = readonly (readonly [gear: Gear, steering: -1 | 0 | 1, frames: number])[];

export const endlessRoutes = {
  parallel: [["R", 0, 12], ["R", -1, 130], ["R", 0, 24], ["R", 1, 106], ["P", 0, 140]],
  offset: [
    ["D", 0, 177], ["D", -1, 87], ["D", 1, 87], ["D", 0, 75],
    ["D", -1, 118], ["P", 0, 48], ["R", 0, 527], ["P", 0, 140],
  ],
  switchback: [["D", 0, 347], ["D", -1, 233], ["D", 0, 136], ["P", 0, 140]],
  master: [
    ["D", -1, 108], ["D", 1, 36], ["D", 0, 36], ["D", 1, 72], ["D", 0, 36], ["D", 1, 36],
    ["D", -1, 108], ["D", 1, 36], ["D", 0, 72], ["D", -1, 36], ["P", 0, 36],
    ["R", 0, 36], ["R", 1, 147], ["R", -1, 14], ["R", 1, 66], ["P", 0, 140],
  ],
} as const satisfies Record<string, Route>;

const layouts = ["offset", "switchback", "parallel", "master"] as const;
const finishes = ["#3a6370", "#b77636", "#a3a6aa", "#943f4b", "#6a7862"];

export function replayTrial(level: Level, route: Route, clearance = 0) {
  const car = createDriveState(level.start);
  for (const [gear, steering, frames] of route) {
    for (let tick = 0; tick < frames && !car.result; tick++) {
      advanceDrive(car, { gear, steering, throttle: gear !== "P", brake: gear === "P" }, level, 1 / 120, clearance, "both");
    }
  }
  return car;
}

function hasRoom(level: Level, route: Route) {
  const inset = (bay: ParkingBay) => ({ ...bay, width: bay.width - 0.1, length: bay.length - 0.14 });
  const checked = { ...level, bay: inset(level.bay), stops: level.stops?.map(inset) };
  return replayTrial(checked, route, 0.065).result === "parked";
}

function seededRandom(trial: number) {
  let seed = Math.imul(trial ^ Math.floor(trial / 2 ** 32), 0x9e3779b1) >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function reflect<T extends Pose>(pose: T, sx: number, sz: number): T {
  return {
    ...pose, x: pose.x * sx, z: sz < 0 ? Math.round((0.2 - pose.z) * 1000) / 1000 : pose.z,
    yaw: Math.atan2(Math.sin(pose.yaw) * sx, Math.cos(pose.yaw) * sz),
  };
}

function fromOrigin(pose: Pose, origin: Pose): Pose {
  const sin = Math.sin(origin.yaw);
  const cos = Math.cos(origin.yaw);
  return {
    x: origin.x + pose.x * cos + pose.z * sin,
    z: origin.z - pose.x * sin + pose.z * cos,
    yaw: origin.yaw + pose.yaw,
  };
}

function bayLimits(pressure: number, index: number) {
  return {
    width: 2.15 - 0.08 * pressure - index * 0.024,
    length: 3.94 - 0.12 * pressure - index * 0.052,
    centerTolerance: 0.155 - 0.065 * pressure - index * 0.019,
    angleTolerance: (6.5 - 2.2 * pressure - index * 0.65) * Math.PI / 180,
    requireFacing: true as const,
  };
}

function leadIn(template: Level, destination: Pose, gear: "D" | "R", pressure: number, turns: readonly number[], pattern: number) {
  const emptyLot: Level = {
    ...template, start: { x: 0, z: 0, yaw: 0 }, bay: { ...template.bay, width: 0, length: 0 },
    lot: { width: 250, length: 250 }, obstacles: [],
  };
  const moves: Array<Route[number]> = [];
  const parkLocations: Pose[] = [];
  const entries: Array<{ pose: Pose; direction: "D" | "R" }> = [];
  for (const [index, turn] of turns.entries()) {
    const direction = pattern > 0 && turns.length > 1 && index % 2 === pattern % 2
      ? (gear === "D" ? "R" : "D") : gear;
    const side = turn > 0 ? 1 : -1;
    const counter = side === 1 ? -1 : 1;
    const ticks = direction === "D" ? Math.abs(turn) : Math.round(Math.abs(turn) * 1.55);
    const layout = (pattern + index) % 3;
    const attack = layout === 2 ? Math.round(ticks * 0.85) : ticks;
    const correction = Math.round(ticks * (layout === 0 ? 0.57 : layout === 1 ? 0.72 : 0.48));
    const straight = (direction === "D" ? 49 : 60) + Math.round(pressure * 20) + index * 6;
    moves.push([direction, 0, straight], [direction, side, attack]);
    entries.push({ pose: replayTrial(emptyLot, moves), direction });
    moves.push([direction, counter, correction], [direction, 0, direction === "D" ? 42 : 63], ["P", 0, 140]);
    parkLocations.push(replayTrial(emptyLot, moves));
  }
  moves.push([gear, 0, 110 + Math.round(112 * pressure)], ["P", 0, 75]);
  const final = replayTrial(emptyLot, moves);
  const yaw = destination.yaw - final.yaw;
  const offset = fromOrigin(final, { x: 0, z: 0, yaw });
  const start = { x: destination.x - offset.x, z: destination.z - offset.z, yaw };
  const stops = parkLocations.map((pose, index): ParkingBay & { approach: ApproachGate; centerTolerance: number; angleTolerance: number } => ({
    ...fromOrigin(pose, start),
    id: `E0${index + 1}`,
    ...bayLimits(pressure, index),
    approach: {
      ...fromOrigin(entries[index].pose, start),
      direction: entries[index].direction,
      centerTolerance: 0.38 - 0.16 * pressure - index * 0.04,
      angleTolerance: (11 - 4 * pressure - index * 0.85) * Math.PI / 180,
    },
  }));
  return { start, stops, moves };
}

function courseSignature(level: Level) {
  const cos = Math.cos(level.start.yaw);
  const sin = Math.sin(level.start.yaw);
  const points = [...(level.stops ?? []), level.bay];
  const encode = (mirror: number) => points.map((point) => {
    const dx = point.x - level.start.x;
    const dz = point.z - level.start.z;
    const angle = 2 * (point.yaw - level.start.yaw) * mirror;
    return [Math.round((dx * cos - dz * sin) * mirror * 2.5), Math.round((dx * sin + dz * cos) * 2.5),
      Math.round(Math.sin(angle) * 8), Math.round(Math.cos(angle) * 8)].join(".");
  }).join("_");
  const forward = encode(1);
  const mirrored = encode(-1);
  return forward < mirrored ? forward : mirrored;
}

interface CourseHistory { excluded?: ReadonlySet<string>; previous?: string }
interface GeneratedTrial { level: Level; route: Route; signature: string }

export function createEndlessTrial(catalog: Level[], number: number, history?: CourseHistory): GeneratedTrial {
  const depth = number - catalog.length;
  const pressure = depth / (depth + 32);
  const random = seededRandom(number);
  const preferred = (depth - 1 + Math.floor((depth - 1) / layouts.length)) % layouts.length;
  const sx = random() < 0.5 ? -1 : 1;
  const sz = random() < 0.5 ? -1 : 1;
  const intermediateStops = 1 + Number(depth >= 10) + Number(depth >= 30);
  const lot = { width: LOT_WIDTH + 5 + 19 * pressure + 10 * intermediateStops, length: LOT_LENGTH + 2 + 10 * pressure };
  const row = parkingRow(lot.width);
  const turn = Math.round(35 + 16 * pressure);
  const approach = Array.from({ length: intermediateStops }, () => {
    const side = random() < 0.5 ? -1 : 1;
    return side * Math.round(turn * (1 + 0.22 * random()));
  });
  const angle = (random() < 0.5 ? -1 : 1) * (0.09 + random() * 0.26);
  const offset = { x: (random() - 0.5) * 6, z: (random() - 0.5) * 2.4 };
  const difficulties = [1, 0.82, 0.68];
  const placements = number > 30 ? [1, 0.5, 0] : [0];
  const patterns = [1 + number % 3, 1 + (number + 1) % 3, 0];
  let available: GeneratedTrial | undefined;

  for (const slalom of difficulties) for (const pattern of patterns) for (const placement of placements) for (let attempt = 0; attempt < layouts.length; attempt++) {
    const key = layouts[(preferred + attempt) % layouts.length];
    const random = seededRandom(number + attempt * 167 + pattern * 709 + Math.round(placement * 10) * 1013
      + Math.round(slalom * 100) * 101);
    const template = catalog.find((level) => level.id === key);
    if (!template) continue;
    const gear = endlessRoutes[key][0][0];
    const place = <T extends Pose>(pose: T): T => {
      const reflected = reflect(pose, sx, sz);
      return {
        ...reflected,
        ...fromOrigin(reflected, { x: offset.x * placement, z: offset.z * placement, yaw: angle * placement }),
      };
    };
    const turns = approach.map((value) => Math.round(value * slalom));
    const { start, stops, moves } = leadIn(template, place(template.start), gear, pressure, turns, pattern);
    if (stops.some((stop, index) => {
      const previous = stops[index - 1] ?? start;
      const gate = stop.approach;
      const rotation = Math.acos(Math.cos(gate.yaw - previous.yaw));
      const across = (stop.x - previous.x) * Math.cos(previous.yaw) - (stop.z - previous.z) * Math.sin(previous.yaw);
      return rotation < gate.angleTolerance + Math.PI / 60 || Math.abs(across) < 0.36;
    })) continue;
    const finish = replayTrial({
      ...template, bay: { ...template.bay, width: 0, length: 0 }, obstacles: [], lot: { width: 250, length: 250 },
    }, endlessRoutes[key]);
    const bay = place({ ...template.bay, x: finish.x, z: finish.z, yaw: finish.yaw });
    if (placement) {
      bay.id = "E" + String(stops.length + 1).padStart(2, "0");
    } else if (bay.id[0] === "A" || bay.id[0] === "B") {
      const stall = Math.floor((bay.x - row.start) / STALL_SPACING) + 1;
      bay.id = `${bay.z < 0 ? "A" : "B"}${String(stall).padStart(2, "0")}`;
    }
    const route: Route = [...moves, ...endlessRoutes[key].map(([gear, steering, frames]) => [
      gear, (steering * sx * sz) as -1 | 0 | 1, frames,
    ] as const)];
    let level: Level = {
      ...template,
      id: `endless-${number}`,
      name: key === "master" ? "Precision chicane" : template.name,
      lot,
      start,
      stops,
      bay: {
        ...bay,
        ...bayLimits(pressure, stops.length),
      },
      obstacles: template.obstacles.filter((obstacle) => !obstacle.campaignExtra).map(place),
    };
    if (!hasRoom(level, route)) continue;

    const signature = courseSignature(level);
    if (history?.excluded?.has(signature)) continue;
    if (history?.previous && history.previous !== signature && available) continue;

    const shift = (random() - 0.5) * 0.24;
    const shifted = { ...level, start: { ...level.start, x: level.start.x + shift } };
    if (hasRoom(shifted, route)) level = shifted;

    const dividers = level.obstacles.flatMap((item, index) => item.kind === "barrier" ? [index] : []);
    for (const index of dividers) {
      const original = level.obstacles[index];
      const travel = 0.22 + 0.66 * pressure;
      const offset = (random() - 0.5) * travel;
      const moved = { ...original, x: original.x + Math.cos(original.yaw) * offset, z: original.z - Math.sin(original.yaw) * offset };
      if (level.obstacles.some((item, i) => i !== index && obstaclesOverlap(moved, item))) continue;
      const candidate = { ...level, obstacles: level.obstacles.map((item, i) => i === index ? moved : item) };
      if (hasRoom(candidate, route)) level = candidate;
    }

    for (const [index, stop] of stops.entries()) {
      const from = index === 0 ? level.start : stops[index - 1];
      const portion = 0.91;
      const gateCenter = { x: from.x + (stop.x - from.x) * portion, z: from.z + (stop.z - from.z) * portion };
      const gap = 2.56 - 0.33 * pressure - index * 0.065;
      const gate: Obstacle[] = [-1, 1].map((side) => ({
        kind: "barrier", yaw: stop.yaw,
        x: gateCenter.x + Math.cos(stop.yaw) * side * (gap + 0.54) / 2,
        z: gateCenter.z - Math.sin(stop.yaw) * side * (gap + 0.54) / 2,
      }));
      const gated = { ...level, obstacles: [...level.obstacles, ...gate] };
      if (gate.every((rail) => level.obstacles.every((obstacle) => !obstaclesOverlap(rail, obstacle))) && hasRoom(gated, route)) level = gated;
    }

    for (const extra of template.obstacles) {
      if (!extra.campaignExtra) continue;
      const obstacle = place(extra);
      if (level.obstacles.some((existing) => obstaclesOverlap(existing, obstacle))) continue;
      const candidate = { ...level, obstacles: [...level.obstacles, obstacle] };
      if (hasRoom(candidate, route)) level = candidate;
    }

    const slots = [-6.7, 6.9].flatMap((z) => Array.from({ length: row.count }, (_, i) => ({ x: row.start + (i + 0.5) * STALL_SPACING, z, order: random() })));
    slots.sort((a, b) => a.order - b.order);
    const limit = 4 + Math.floor(pressure * 6);
    let added = 0;
    for (const { x, z } of slots) {
      if (added >= limit) break;
      if (Math.abs(level.bay.x - x) < 2.4 && Math.abs(level.bay.z - z) < 4.2) continue;
      if (level.obstacles.some((obstacle) => Math.abs(obstacle.x - x) < 2.5 && Math.abs(obstacle.z - z) < 4.2)) continue;
      const car: Obstacle = { kind: "car", x, z, yaw: random() < 0.5 ? 0 : Math.PI, style: random() < 0.5 ? "hatch" : "utility", color: finishes[Math.floor(random() * finishes.length)] };
      if (level.obstacles.some((obstacle) => obstaclesOverlap(car, obstacle))) continue;
      const candidate = { ...level, obstacles: [...level.obstacles, car] };
      if (hasRoom(candidate, route)) {
        level = candidate;
        added++;
      }
    }
    const generated = { level, route, signature };
    if (!history?.previous || history.previous === signature) return generated;
    available = generated;
  }
  if (available) return available;
  throw new Error(`No verified layout for trial ${number}`);
}
