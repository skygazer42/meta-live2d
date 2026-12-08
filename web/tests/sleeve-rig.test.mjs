import assert from 'node:assert/strict';
import test from 'node:test';
import { bendSleevePoint } from '../lib/live2d/src/custom-rig/kinematics.mjs';

test('soft sleeves keep the shoulder fixed, bend continuously, and keep the cuff rigid', () => {
  const shoulder = [0, 0];
  const elbow = [0, 100];
  const bend = point => bendSleevePoint(point, shoulder, elbow, 90, 30);
  const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-8));
  near(bend(shoulder), shoulder);
  const r = 60 / (Math.PI / 2);
  near(bend([0, 150]), [-r - 20, 70 + r]);
  near(bend([10, 150]), [-r - 20, 80 + r]);
  near(bendSleevePoint([10, 115], shoulder, elbow, 0, 30), [10, 115]);
  for (const degrees of [-130, -72, 28, 113, 130]) {
    const a = bendSleevePoint([35, 99.999], shoulder, elbow, degrees, 30);
    const b = bendSleevePoint([35, 100.001], shoulder, elbow, degrees, 30);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01);
    const cuff = bendSleevePoint([0, 145], shoulder, elbow, degrees, 30);
    const paw = bendSleevePoint([0, 165], shoulder, elbow, degrees, 30);
    assert.ok(Math.abs(Math.hypot(cuff[0] - paw[0], cuff[1] - paw[1]) - 20) < 1e-8);
  }
});
