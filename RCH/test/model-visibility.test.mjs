import assert from 'node:assert/strict';
import test from 'node:test';
import { canUseModel, isOwnerModel } from '../service/model-visibility.mjs';

test('private subscription routes require the exact configured account email', () => {
  const previous = process.env.REACH_PRIVATE_MODEL_EMAIL;
  try {
    for (const model of [
      {id: 'glm-5.3'},
      {id: 'private-alias', bridge: {kind: 'codegpt-direct', model: 'ox-alpha'}},
      {id: 'private-alias', bridge: {kind: 'tray', model: 'codegpt-eco-example'}},
    ]) {
      assert.ok(isOwnerModel(model));
      delete process.env.REACH_PRIVATE_MODEL_EMAIL;
      assert.equal(canUseModel(model, 'owner@example.test'), false);
      process.env.REACH_PRIVATE_MODEL_EMAIL = 'Owner@example.test';
      assert.ok(canUseModel(model, 'owner@example.test'));
      for (const email of [null, '', 'other-admin@example.test', 'owner+other@example.test']) {
        assert.equal(canUseModel(model, email), false);
      }
    }
    assert.ok(canUseModel({id: 'd3-nano', bridge: {kind: 'gpu'}}, null));
  } finally {
    if (previous === undefined) delete process.env.REACH_PRIVATE_MODEL_EMAIL;
    else process.env.REACH_PRIVATE_MODEL_EMAIL = previous;
  }
});
