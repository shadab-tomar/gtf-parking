import * as THREE from "three";
import { reverseGuidePoint } from "./parking-assist";

const segments = 24;
const colors = ["#ff6459", "#ffd36d", "#73ebaf"].map((color) => new THREE.Color(color));

export function createReverseGuides(halfWidth: number, bumper: number) {
  const group = new THREE.Group();
  const positions = new Float32Array(segments * 2 * 6 * 3);
  const colorValues = new Float32Array(positions.length);
  const geometry = new THREE.BufferGeometry();
  const points = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", points);
  for (let index = 0; index < segments; index++) {
    const color = colors[index < 6 ? 0 : index < 12 ? 1 : 2];
    for (let vertex = 0; vertex < 12; vertex++) color.toArray(colorValues, (index * 12 + vertex) * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colorValues, 3));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
  const rails = new THREE.Mesh(geometry, material);
  rails.frustumCulled = false;
  group.add(rails);
  group.visible = false;
  let lastSteering = Infinity;

  return {
    group,
    update(x: number, z: number, yaw: number, steering: number) {
      group.position.set(x, 0.035, z);
      group.rotation.y = yaw;
      if (Math.abs(lastSteering - steering) < 0.001) return;
      lastSteering = steering;
      let offset = 0;
      for (let index = 0; index < segments; index++) {
        const from = 0.26 + index * 0.2;
        const to = from + 0.2;
        for (const side of [-halfWidth, halfWidth]) {
          const a = reverseGuidePoint(steering, from, side - 0.028, bumper);
          const b = reverseGuidePoint(steering, from, side + 0.028, bumper);
          const c = reverseGuidePoint(steering, to, side - 0.028, bumper);
          const d = reverseGuidePoint(steering, to, side + 0.028, bumper);
          for (const point of [a, b, c, c, b, d]) {
            positions[offset++] = point.x;
            positions[offset++] = 0;
            positions[offset++] = point.z;
          }
        }
      }
      points.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
