import type { Pose } from "../../types/game.ts";

const prefix = "parkline-parking-record-v1";
export const ghostInterval = 0.125;
export const maxGhostSamples = 960;
export type GhostSample = [x: number, z: number, yaw: number];

interface ParkingRecord {
  time: number;
  samples: GhostSample[];
}

export function readParkingRecord(course: string, vehicle: string): ParkingRecord | undefined {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(`${prefix}:${course}:${vehicle}`) ?? "null");
    if (!stored || typeof stored !== "object" || !("time" in stored) || typeof stored.time !== "number"
      || !Number.isFinite(stored.time) || stored.time <= 0) return;
    const trace = "samples" in stored && Array.isArray(stored.samples) && stored.samples.length <= maxGhostSamples
      && stored.samples.every((sample: unknown) => Array.isArray(sample) && sample.length === 3
        && sample.every((value: unknown) => typeof value === "number" && Number.isFinite(value)));
    return { time: stored.time, samples: trace ? stored.samples as GhostSample[] : [] };
  } catch {
    return;
  }
}

export function saveParkingRecord(course: string, vehicle: string, time: number, samples: GhostSample[]) {
  const previous = readParkingRecord(course, vehicle);
  if (previous && previous.time <= time) return previous;
  const record = { time, samples: time / ghostInterval < maxGhostSamples ? samples : [] };
  try { localStorage.setItem(`${prefix}:${course}:${vehicle}`, JSON.stringify(record)); } catch { /* The record still works for this session. */ }
  return record;
}

export function ghostAt(samples: GhostSample[], elapsed: number): Pose | undefined {
  const position = elapsed / ghostInterval;
  const index = Math.floor(position);
  const from = samples[index];
  if (!from) return;
  const to = samples[index + 1] ?? from;
  const blend = position - index;
  return {
    x: from[0] + (to[0] - from[0]) * blend,
    z: from[1] + (to[1] - from[1]) * blend,
    yaw: from[2] + (to[2] - from[2]) * blend,
  };
}
