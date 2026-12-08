import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { advanceSpring, bendEarPoint, earTarget } from '../lib/live2d/src/custom-rig/kinematics.mjs';

const near = (actual, expected, epsilon = 1e-8) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < epsilon));

test('plush ears anchor their pivot and have zero-pose identity', () => {
  const pivot = [421, 440];
  for (const angle of [-18, -10, 0, 6, 18]) {
    near(bendEarPoint(pivot, pivot, angle, 12, 350, 1.04), pivot);
  }
  for (const point of [[250, 400], [350, 90], [580, 270], [490, 620]]) {
    near(bendEarPoint(point, pivot, 0, 0, 350), point);
  }
});

test('tip flex changes continuously, retains the root tangent and stays finite', () => {
  const pivot = [0, 0];
  for (const degrees of [-30, -12, 0, 12, 30]) {
    const bend = point => bendEarPoint(point, pivot, degrees, 15, 350, 1.035);
    for (const y of [-350, -180, 0, 100]) {
      const a = bend([20, y - .0001]);
      const b = bend([20, y + .0001]);
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < .001);
    }
    for (let y = -400; y <= 180; y += 5) {
      assert.ok(bend([80, y]).every(Number.isFinite));
    }
    const root = bendEarPoint([0, -.001], pivot, 0, 15, 350);
    near(root, [0, -.001]);
  }
});

test('ear choreography is asymmetric, sparse at idle, and spring transitions are bounded', () => {
  let flickFrames = 0;
  for (let i = 0; i < 1200; i++) {
    const t = i / 60;
    if (Math.abs(earTarget(t, 'left').angle) > 3) flickFrames++;
    for (const side of ['left', 'right']) {
      for (const activity of ['Idle', 'Greeting', 'Listening', 'Thinking', 'Speaking']) {
        const target = earTarget(t, side, activity, t, .9);
        assert.ok(Object.values(target).every(Number.isFinite));
        assert.ok(Math.abs(target.angle) < 16);
      }
    }
  }
  assert.ok(flickFrames > 0 && flickFrames < 100);
  assert.ok(earTarget(1, 'left', 'Listening').angle > 4);
  assert.ok(earTarget(1, 'right', 'Listening').angle < -4);
  assert.ok(earTarget(1, 'left', 'Thinking').angle < earTarget(1, 'right', 'Thinking').angle - 4);
  assert.ok(earTarget(.48, 'left', 'Greeting').angle < -8);
  assert.ok(earTarget(1.2, 'left', 'Greeting').angle < -7);
  let spring = {value: 0, velocity: 0};
  for (let i = 0; i < 300; i++) {
    const next = advanceSpring(spring, i < 80 ? 14 : -10, 1 / 60, 22, 130);
    assert.ok(Math.abs(next.value - spring.value) < 2.2);
    assert.ok(Object.values(next).every(Number.isFinite));
    spring = next;
  }
  assert.ok(Math.abs(spring.value + 10) < 1e-8);
});

test('MochiStar opts into independent ears below HEAD, using matching dense meshes', () => {
  const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
  const base = '../public/sentio/characters/free/';
  const mochi = read(base + 'mochistar-42/appearance.json');
  const meshes = read(base + 'mochistar-42/reference-mesh.json');
  const ears = mochi.groups.filter(group => group.ear);
  assert.equal(ears.length, 2);
  for (const group of ears) {
    assert.equal(group.follow, 'HEAD');
    assert.equal(group.deformFollow, 'HEAD');
    assert.ok(group.renderOrder < mochi.groups.find(group => group.mesh === 'HEAD').renderOrder);
    assert.ok(meshes[group.mesh].positions.length >= 120);
    assert.equal(meshes[group.mesh].positions.length, meshes[group.mesh].uvs.length);
    assert.equal(group.bone, undefined);
  }
  const slots = ears.map(group => {
    const uv = meshes[group.mesh].uvs;
    const xs = uv.filter((_, i) => i % 2 === 0), ys = uv.filter((_, i) => i % 2 === 1);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
  for (const group of mochi.groups.filter(group => group.bone && group.bone.part !== 'sleeve')) {
    const uv = meshes[group.mesh].uvs;
    for (let i = 0; i < uv.length; i += 2) {
      assert.ok(slots.every(([x0, y0, x1, y1]) => uv[i] < x0 || uv[i] > x1 || uv[i + 1] < y0 || uv[i + 1] > y1));
    }
  }
});
