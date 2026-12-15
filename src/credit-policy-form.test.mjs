import test from 'node:test';
import assert from 'node:assert/strict';
import { createCreditDraft, buildCreditPolicyInput } from './lib/credit-policy-form.mjs';

const policy = { revision: 4, manual7Credits: 70, manual30Credits: 300, playProductId: 'pro', basePlanId: 'old', monthlyCredits: 2500, topups: [] };
const legacy = { productId: 'pro', basePlanId: 'old', periodMonths: 1, monthlyCredits: 2500, enabled: true };
const grants = { manual7Credits: 70, manual30Credits: 300 };
const build = (draft, topups = []) => buildCreditPolicyInput(policy, draft, grants, topups);

test('flat-only policy becomes one independent legacy row and round-trips', () => {
  const draft = createCreditDraft(policy);
  assert.deepEqual(draft, { plans: [legacy], legacyIndex: 0, legacySynthetic: true });
  assert.deepEqual(build(draft), { ...policy, plans: [] });
  draft.plans[0].monthlyCredits = 400;
  assert.equal(policy.monthlyCredits, 2500);
});

test('missing legacy is prepended once; disabled matching row is never duplicated or enabled', () => {
  const year = { productId: 'pro', basePlanId: 'year', periodMonths: 12, monthlyCredits: 900, enabled: false };
  assert.deepEqual(createCreditDraft({ ...policy, plans: [year] }), { plans: [legacy, year], legacyIndex: 0, legacySynthetic: true });
  const source = { ...policy, plans: [year, { ...legacy, enabled: false }] };
  const before = structuredClone(source);
  const draft = createCreditDraft(source);
  assert.equal(draft.legacyIndex, 1);
  assert.equal(draft.plans.length, 2);
  assert.deepEqual(build(draft).plans, [year, { ...legacy, enabled: false }]);
  draft.plans[0].basePlanId = 'changed';
  assert.deepEqual(source, before);
});

test('flat identity follows the designated legacy row, not another monthly plan or its edited IDs', () => {
  const draft = createCreditDraft({ ...policy, plans: [{ ...legacy, basePlanId: 'other', monthlyCredits: 100 }, legacy] });
  draft.plans[0].monthlyCredits = 500;
  assert.equal(build(draft).monthlyCredits, 2500);
  draft.plans[1] = { ...draft.plans[1], productId: ' renamed ', basePlanId: ' new ', monthlyCredits: 3200, enabled: false };
  const payload = build(draft);
  assert.equal(payload.playProductId, 'renamed');
  assert.equal(payload.basePlanId, 'new');
  assert.equal(payload.monthlyCredits, 3200);
  assert.equal(payload.plans[1].enabled, false);
  draft.plans.splice(0, 1);
  draft.legacyIndex -= 1;
  assert.equal(build(draft).basePlanId, 'new');
});

test('custom periods, defaults, disabled catalog and topups survive save and reload', () => {
  const plans = [legacy, ...Array.from({ length: 10 }, (_, index) => ({ productId: 'pro', basePlanId: `custom${index + 2}`, periodMonths: index + 2, monthlyCredits: 850, enabled: false })), { ...legacy, basePlanId: 'year', periodMonths: 12, enabled: false }];
  const draft = createCreditDraft({ ...policy, plans });
  draft.plans[0].enabled = false;
  const topups = [{ productId: ' extra ', credits: 12, enabled: false }];
  const payload = build(draft, topups);
  assert.deepEqual(payload.plans.map(plan => plan.periodMonths), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.ok(payload.plans.every(plan => plan.enabled === false));
  assert.deepEqual(payload.topups, [{ productId: 'extra', credits: 12, enabled: false }]);
  assert.deepEqual(createCreditDraft(payload), draft);
  assert.equal(createCreditDraft({ ...policy, plans: [{ ...legacy, enabled: undefined }] }).plans[0].enabled, true);
});

test('unconfigured policy preserves zero values instead of inventing a quota or IDs', () => {
  const draft = createCreditDraft({ monthlyCredits: 0, playProductId: '', basePlanId: '' });
  assert.deepEqual(draft.plans, [{ productId: '', basePlanId: '', monthlyCredits: 0, periodMonths: 1, enabled: true }]);
  assert.throws(() => build(draft), /Gói 1.*[Mm]ã/);
});

test('invalid plans and grants report their field or row in Vietnamese', () => {
  for (const [change, message] of [
    [draft => draft.plans.push({ ...legacy }), /Gói 2.*trùng/],
    [draft => { draft.plans[0].monthlyCredits = 0; }, /Gói 1.*lượt/],
    [draft => { draft.plans[0].monthlyCredits = Number.MAX_SAFE_INTEGER + 1; }, /Gói 1.*lượt/],
    [draft => { draft.plans[0].periodMonths = 0; }, /Gói 1.*kỳ/],
    [draft => { draft.plans[0].periodMonths = 12; }, /tương thích.*1 tháng/],
    [draft => { draft.legacySynthetic = false; draft.plans = Array.from({ length: 21 }, (_, i) => ({ ...legacy, basePlanId: `p${i}` })); }, /20 gói/],
    [draft => { draft.legacyIndex = -1; }, /tương thích/],
    [draft => { draft.plans[0].productId = 'not valid!'; }, /Gói 1.*[Mm]ã/],
  ]) {
    const draft = createCreditDraft(policy);
    change(draft);
    assert.throws(() => build(draft), message);
  }
  assert.throws(() => buildCreditPolicyInput(policy, createCreditDraft(policy), { ...grants, manual7Credits: 0 }, []), /7 ngày.*lượt/);
  assert.throws(() => buildCreditPolicyInput(policy, createCreditDraft(policy), { ...grants, manual30Credits: 1.5 }, []), /30 ngày.*lượt/);
});

test('topup validation matches server restrictions without changing the source', () => {
  const draft = createCreditDraft(policy);
  for (const [topups, message] of [
    [[{ productId: 'extra', credits: 0 }], /Mua thêm 1.*lượt/],
    [[{ productId: 'pro', credits: 1 }], /Mua thêm 1.*trùng/],
    [[{ productId: 'extra', credits: 1 }, { productId: ' extra ', credits: 2 }], /Mua thêm 2.*trùng/],
    [Array.from({ length: 51 }, () => ({ productId: 'extra', credits: 1 })), /50/],
  ]) assert.throws(() => build(draft, topups), message);
  const topups = [{ productId: ' extra ', credits: 3 }];
  assert.deepEqual(build(draft, topups).topups, [{ productId: 'extra', credits: 3, enabled: true }]);
  assert.deepEqual(topups, [{ productId: ' extra ', credits: 3 }]);
});

test('20 explicit plans missing legacy round-trip unchanged while grants and flat legacy remain editable', () => {
  const plans = Array.from({ length: 20 }, (_, i) => ({ productId: `pro${i}`, basePlanId: 'year', periodMonths: 12, monthlyCredits: 100, enabled: false }));
  const source = { ...policy, plans };
  const before = structuredClone(source);
  const draft = createCreditDraft(source);
  const payload = buildCreditPolicyInput(source, draft, { ...grants, manual7Credits: 80 }, []);
  assert.deepEqual(payload.plans, plans);
  assert.equal(payload.manual7Credits, 80);
  assert.equal(payload.playProductId, 'pro');
  assert.equal(payload.basePlanId, 'old');
  assert.equal(payload.monthlyCredits, 2500);
  assert.equal(draft.legacySynthetic, true);
  assert.equal(draft.plans.length, 21);
  draft.plans[0] = { ...draft.plans[0], productId: ' renamed ', basePlanId: ' edited ', monthlyCredits: 3200 };
  const edited = buildCreditPolicyInput(source, draft, grants, []);
  assert.equal(edited.playProductId, 'renamed');
  assert.equal(edited.basePlanId, 'edited');
  assert.equal(edited.monthlyCredits, 3200);
  assert.deepEqual(edited.plans, plans);
  const reloaded = createCreditDraft({ ...edited, revision: 5 });
  assert.deepEqual(reloaded.plans[0], { productId: 'renamed', basePlanId: 'edited', periodMonths: 1, monthlyCredits: 3200, enabled: true });
  assert.deepEqual(buildCreditPolicyInput({ ...edited, revision: 5 }, reloaded, grants, []).plans, plans);
  assert.deepEqual(source, before);
});

test('synthetic legacy uses a catalog slot only when disabled and never silently re-enables on reload', () => {
  const plans = Array.from({ length: 20 }, (_, i) => ({ productId: `pro${i}`, basePlanId: 'year', periodMonths: 12, monthlyCredits: 100, enabled: false }));
  const source = { ...policy, plans };
  const draft = createCreditDraft(source);
  draft.plans[0].enabled = false;
  assert.throws(() => buildCreditPolicyInput(source, draft, grants, []), /tắt.*tương thích.*20 gói/i);
  draft.plans.splice(1, 1);
  const saved = buildCreditPolicyInput(source, draft, grants, []);
  assert.equal(saved.plans.length, 20);
  assert.deepEqual(saved.plans[0], { ...legacy, enabled: false });
  assert.deepEqual(saved.plans.slice(1), plans.slice(1));
  const reloaded = createCreditDraft(saved);
  assert.equal(reloaded.legacySynthetic, false);
  assert.equal(reloaded.plans[0].enabled, false);
  assert.deepEqual(buildCreditPolicyInput(saved, reloaded, grants, []), saved);
});

test('deleting and adding explicit plans preserves synthetic identity and enforces 20 persisted slots', () => {
  const plans = Array.from({ length: 20 }, (_, i) => ({ productId: `pro${i}`, basePlanId: 'year', periodMonths: 12, monthlyCredits: 100, enabled: false }));
  const source = { ...policy, plans };
  const draft = createCreditDraft(source);
  draft.plans.splice(1, 1);
  const removed = buildCreditPolicyInput(source, draft, grants, []);
  assert.deepEqual(removed.plans, plans.slice(1));
  assert.equal(createCreditDraft(removed).legacySynthetic, true);
  draft.plans.push({ productId: 'added', basePlanId: 'six', periodMonths: 6, monthlyCredits: 900, enabled: true });
  const added = buildCreditPolicyInput(source, draft, grants, []);
  assert.equal(added.plans.length, 20);
  assert.equal(added.playProductId, 'pro');
  assert.deepEqual(added.plans.slice(0, 19), plans.slice(1));
  draft.plans.push({ productId: 'overflow', basePlanId: 'monthly', periodMonths: 1, monthlyCredits: 200, enabled: true });
  assert.throws(() => buildCreditPolicyInput(source, draft, grants, []), /20 gói/);
  draft.plans.pop();
  draft.plans[0].productId = 'pro1';
  draft.plans[0].basePlanId = 'year';
  assert.throws(() => buildCreditPolicyInput(source, draft, grants, []), /trùng/);
});
