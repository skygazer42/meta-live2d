import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { updateAvatarSelection } from '../app/(products)/sentio/avatars/selection.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url));

test('Sentio keeps Cubism out of the root layout and loads each renderer on demand', () => {
  const root = read('../app/layout.tsx').toString();
  const catalog = read('../app/(products)/sentio/avatars/catalog.ts').toString();
  assert.doesNotMatch(root, /live2dcubismcore/);
  assert.match(catalog, /import\('\.\/live2d'\)/);
  assert.match(catalog, /import\('\.\/webgl'\)/);
});

test('Lucky Kid provides the runtime textures and matching PNG preview', () => {
  const base = '../public/sentio/characters/webgl/lucky-kid/';
  for (const file of ['body.png', 'arm.png', 'eyes.png', 'mouth.png', 'preview.png']) {
    assert.equal(read(`${base}${file}`).subarray(1, 4).toString(), 'PNG', file);
  }
});

const haru = { implementation: 'live2d', character: { resource_id: 'FREE_HaruGreeter' } };
const luckyKid = { implementation: 'webgl', character: { resource_id: 'lucky-kid' } };
const shown = { requested: haru, displayed: haru, characters: { live2d: haru.character } };

test('only the most recent avatar request commits a successful first frame', () => {
  const loading = updateAvatarSelection(shown, { type: 'select', selection: luckyKid });
  const newerHaru = { ...haru };
  const back = updateAvatarSelection(loading, { type: 'select', selection: newerHaru });

  assert.equal(updateAvatarSelection(back, { type: 'ready', selection: luckyKid }), back);
  assert.equal(updateAvatarSelection(back, { type: 'fail', selection: luckyKid }), back);
  assert.equal(updateAvatarSelection(back, { type: 'ready', selection: newerHaru }).displayed, newerHaru);
});

test('a failed switch restores the last displayed character once', () => {
  const loading = updateAvatarSelection(shown, { type: 'select', selection: luckyKid });
  const restoring = updateAvatarSelection(loading, { type: 'fail', selection: luckyKid });
  assert.equal(restoring.requested, haru);
  assert.equal(restoring.characters, shown.characters);
  assert.equal(updateAvatarSelection(restoring, { type: 'ready', selection: haru }).failed, undefined);

  const failedRecovery = updateAvatarSelection(restoring, { type: 'fail', selection: haru });
  assert.equal(failedRecovery.requested, haru);
  assert.equal(failedRecovery.failed, haru);
});
