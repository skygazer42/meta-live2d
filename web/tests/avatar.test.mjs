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

test('the built-in Sentio apps can load MochiStar-42 with five motions', () => {
  const apps = JSON.parse(read('../../configs/apps/sentio_apps.json'));
  for (const appId of ['default', 'demo', 'meta-live2d']) {
    const { character, ext } = apps[appId];
    assert.equal(ext.avatar_implementation ?? 'live2d', 'live2d', appId);
    assert.equal(character.resource_id, 'FREE_mochistar-42', appId);
    assert.equal(read(`../public${character.link.replace(/^\/meta-live2d/, '')}`).subarray(1, 4).toString(), 'PNG', appId);
  }

  const modelName = 'mochistar-42';
  const base = `../public/sentio/characters/free/${modelName}/`;
  const { FileReferences: files } = JSON.parse(read(`${base}${modelName}.model3.json`));
  assert.equal(read(base + files.Moc).subarray(0, 4).toString(), 'MOC3', modelName);
  for (const texture of files.Textures) {
    assert.equal(read(base + texture).subarray(1, 4).toString(), 'PNG', `${modelName}:${texture}`);
  }
  for (const state of ['Idle', 'Greeting', 'Listening', 'Thinking', 'Speaking']) {
    const motion = JSON.parse(read(base + files.Motions[state][0].File));
    assert.ok(motion.Meta.Duration > 0, `${modelName}:${state}`);
  }
  const appearance = JSON.parse(read(`${base}appearance.json`));
  assert.ok(Object.keys(JSON.parse(read(base + appearance.meshData))).length > 0, modelName);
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
