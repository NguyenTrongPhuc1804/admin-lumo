import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultModelFilters, getModelHealth, selectModels, summarizeModels } from './utils/models.mjs';

test('health classifies valid ping boundaries and ignores invalid or stale measurements', () => {
  for (const [latencyMs, speed] of [[0, 'fast'], [1999, 'fast'], [2000, 'medium'], [4999, 'medium'], [5000, 'slow']]) {
    assert.deepEqual(getModelHealth({ health: { status: 'success', latencyMs } }), { status: 'success', latencyMs, speed });
  }
  for (const latencyMs of [-1, NaN, Infinity, '1000', null, undefined]) {
    assert.deepEqual(getModelHealth({ health: { status: 'success', latencyMs } }), { status: 'success', latencyMs: null, speed: null });
  }
  assert.deepEqual(getModelHealth({ health: { status: 'failure', latencyMs: 100 } }), { status: 'failure', latencyMs: null, speed: null });
  assert.deepEqual(getModelHealth({}), { status: 'untested', latencyMs: null, speed: null });
});

const models = Object.freeze([
  Object.freeze({ id: 'pro', name: 'Alpha', code: 'gpt', description: 'Friendly', baseUrl: 'https://provider.test/v1', apiKey: 'secret', tier: 'pro', enabled: true, recommended: true, order: 2, health: { status: 'success', latencyMs: 2000 } }),
  Object.freeze({ id: 'free', name: 'Beta', code: 'qwen', tier: 'free', enabled: false, order: 1, health: { status: 'success', latencyMs: 0 } }),
  Object.freeze({ id: 'failed', name: 'Gamma', tier: 'free', enabled: true, recommended: true, order: 3, health: { status: 'failure', latencyMs: 100 } }),
  Object.freeze({ id: 'new', name: 'Delta', tier: 'pro', enabled: false }),
]);
const ids = (filters) => selectModels(models, { ...defaultModelFilters, ...filters }).map((model) => model.id);

test('summary counts all models and averages only successful valid ping including zero', () => {
  assert.deepEqual(summarizeModels([]), { total: 0, enabled: 0, recommended: 0, free: 0, pro: 0, averageLatencyMs: null });
  assert.deepEqual(summarizeModels(models), { total: 4, enabled: 2, recommended: 2, free: 2, pro: 2, averageLatencyMs: 1000 });
  assert.equal(summarizeModels([{ health: { status: 'success', latencyMs: NaN } }]).averageLatencyMs, null);
});

test('search trims and matches name, code, description and URL but never key', () => {
  for (const query of [' ALPHA ', 'GPT', 'friendly', 'PROVIDER.TEST']) assert.deepEqual(ids({ query }), ['pro']);
  assert.deepEqual(ids({ query: 'secret' }), []);
});

test('tier, status and ping filters combine and distinguish failed from untested', () => {
  assert.deepEqual(ids({ tier: 'free', status: 'off', ping: 'fast' }), ['free']);
  assert.deepEqual(ids({ tier: 'free', status: 'on', ping: 'fast' }), []);
  assert.deepEqual(ids({ ping: 'failure' }), ['failed']);
  assert.deepEqual(ids({ ping: 'untested' }), ['new']);
  assert.deepEqual(ids({ ping: 'medium' }), ['pro']);
  assert.deepEqual(ids({ ping: 'slow' }), []);
});

test('sorts with deterministic order ties without mutating input and reset restores defaults', () => {
  assert.deepEqual(ids({ sort: 'ping-asc' }), ['free', 'pro', 'new', 'failed']);
  assert.deepEqual(ids({ sort: 'recommended' }), ['pro', 'failed', 'new', 'free']);
  assert.deepEqual(ids(defaultModelFilters), ['new', 'free', 'pro', 'failed']);
  assert.deepEqual(models.map((model) => model.id), ['pro', 'free', 'failed', 'new']);
  const ties = [{ id: 'first' }, { id: 'second', order: Infinity }, { id: 'third', order: 0 }];
  assert.deepEqual(selectModels(ties, defaultModelFilters).map((model) => model.id), ['first', 'second', 'third']);
});
