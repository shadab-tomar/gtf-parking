import test from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../types/game.ts";
import { advanceDrive, CAR_LENGTH, createDriveState } from "../lib/utils/driving.ts";
import { createParkingSensors, parkingPrecision, reverseGuidePoint } from "../lib/utils/parking-assist.ts";
import { ghostAt } from "../lib/utils/parking-records.ts";

const lot: Level = {
  id: "assist",
  name: "Assist",
  objective: "",
  start: { x: 0, z: 0, yaw: 0 },
  bay: { id: "A", x: 4, z: 4, yaw: 0, width: 2.4, length: 4.5 },
  lot: { width: 10, length: 10 },
  obstacles: [],
};

test("bumper sensors measure obstacles and the actual lot wall in the vehicle heading", () => {
  const sensors = createParkingSensors({
    ...lot, obstacles: [{ kind: "barrier", x: 0, z: 4, yaw: 0 }],
  }, "gt");
  const expected = 4 - 2.35 / 2 - CAR_LENGTH / 2;
  assert.ok(Math.abs(sensors.measure(lot.start).rear - expected) < 0.001);
  assert.equal(sensors.measure(lot.start).front, Infinity);
  const rotated = sensors.measure({ x: 0, z: 0, yaw: Math.PI });
  assert.ok(Math.abs(rotated.front - expected) < 0.001);
  assert.ok(sensors.measure({ x: 3, z: 0, yaw: Math.PI / 2 }).rear < 0.3);
});

test("reverse guidelines bend symmetrically and match the driving arc", () => {
  const state = createDriveState(lot.start);
  state.steering = 0.7;
  let travel = 0;
  const dt = 1 / 120;
  for (let index = 0; index < 90; index++) {
    advanceDrive(state, { steering: 0.7, brake: false, throttle: true, gear: "R" }, lot, dt);
    travel -= state.speed * dt;
  }
  const projected = reverseGuidePoint(0.7, travel, 0, 0);
  assert.ok(Math.abs(projected.x - state.x) < 0.001);
  assert.ok(Math.abs(projected.z - state.z) < 0.001);
  assert.equal(reverseGuidePoint(-0.7, travel, 0, 0).x, -projected.x);
  assert.deepEqual(reverseGuidePoint(0, 2, 0.8, 1.5), { x: 0.8, z: 3.5 });
});

test("automatic creep stops when braking and stays disabled in Neutral", () => {
  const state = createDriveState(lot.start);
  for (let index = 0; index < 60; index++) {
    advanceDrive(state, { steering: 0, brake: false, throttle: false, gear: "D", creep: true }, lot, 1 / 120);
  }
  assert.equal(state.speed, 0.65);
  assert.ok(state.z < 0);
  for (let index = 0; index < 60; index++) {
    advanceDrive(state, { steering: 0, brake: true, throttle: false, gear: "D", creep: true }, lot, 1 / 120);
  }
  assert.equal(state.speed, 0);
  advanceDrive(state, { steering: 0, brake: false, throttle: false, gear: "N", creep: true }, lot, 1 / 120);
  assert.equal(state.speed, 0);
});

test("ghost playback interpolates recorded poses and ends after the trace", () => {
  const samples: [number, number, number][] = [[0, 0, 0], [1, 2, 0.5]];
  assert.deepEqual(ghostAt(samples, 0.0625), { x: 0.5, z: 1, yaw: 0.25 });
  assert.equal(ghostAt(samples, 0.5), undefined);
});

test("the precision result rewards centered parking in either direction", () => {
  const aligned = { ...lot.bay, yaw: lot.bay.yaw + Math.PI };
  assert.equal(parkingPrecision(aligned, lot.bay), 100);
  assert.ok(parkingPrecision({ ...aligned, x: aligned.x + 0.25, yaw: aligned.yaw + 0.1 }, lot.bay) < 85);
});
