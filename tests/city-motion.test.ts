import assert from "node:assert/strict";
import test from "node:test";
import { canPassPedestrian, cityBodiesTouch, cityGroundMotion, citySteering, containsCityBody } from "../lib/utils/city-motion.ts";
import { createCityRoute } from "../lib/utils/city-transit.ts";

test("oriented bodies detect collisions without treating adjacent lanes as contact", () => {
  const sedan = { x: 0, z: 0, yaw: 0, width: 1.9, length: 3.55 };
  assert.ok(cityBodiesTouch(sedan, { ...sedan, z: 3.3 }));
  assert.ok(cityBodiesTouch(sedan, { ...sedan, x: 1.9, yaw: Math.PI / 2 }));
  assert.equal(cityBodiesTouch(sedan, { ...sedan, x: 2.15 }), false);
  assert.equal(containsCityBody(1.55, 0, sedan), false);
  assert.ok(containsCityBody(1.55, 0, { ...sedan, yaw: Math.PI / 2 }));
});

test("street steering falls off at speed and a drop accelerates until the ground catches it", () => {
  assert.equal(citySteering(1, 0), 1);
  assert.ok(citySteering(1, 14) < 0.3);
  assert.ok(citySteering(1, 14) < citySteering(1, 8));
  let motion = { height: 2, velocity: 0 };
  motion = cityGroundMotion(motion.height, motion.velocity, 0, 0.1);
  assert.ok(motion.height < 2 && motion.velocity < 0);
  for (let frame = 0; frame < 60; frame++) motion = cityGroundMotion(motion.height, motion.velocity, 0, 1 / 60);
  assert.deepEqual(motion, { height: 0, velocity: 0 });
});

test("traffic keeps a continuous heading as it rounds corners", () => {
  const route = createCityRoute([[0, 0], [30, 0], [30, 30], [0, 30]]);
  const before = { x: 0, z: 0, yaw: 0 };
  const after = { ...before };
  route.sample(29.95, before);
  route.sample(30.05, after);
  assert.ok(Math.abs(before.yaw - after.yaw) < 0.05);
  assert.ok(before.x < 30 && after.z > 0);
});

test("pedestrian spacing blocks approach from both sides and allows overlap recovery", () => {
  const person = { x: 0, z: 0 };
  assert.equal(canPassPedestrian(0, 0.8, 0, 0.65, person), false);
  assert.equal(canPassPedestrian(0, -0.8, 0, -0.65, person), false);
  assert.equal(canPassPedestrian(0, 0.5, 0, 0.6, person), true);
  assert.equal(canPassPedestrian(0, 0.8, 0.13, 0.76, person), true);
});
