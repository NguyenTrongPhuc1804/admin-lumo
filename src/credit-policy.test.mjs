import test from 'node:test';
import assert from 'node:assert/strict';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const policy = {
  revision: 1, manual7Credits: 70, manual30Credits: 300, monthlyCredits: 2500,
  playProductId: 'pro', basePlanId: 'monthly',
  plans: [
    { productId: 'pro', basePlanId: 'monthly', periodMonths: 1, monthlyCredits: 2500, enabled: true },
    { productId: 'pro', basePlanId: 'yearly', periodMonths: 12, monthlyCredits: 2500, enabled: true },
  ],
  topups: [],
};

test('three sections label every control and keep legacy editable in only one place', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const html = renderToStaticMarkup(createElement(CreditPolicyForm, { policy: { ...policy, topups: [{ productId: 'extra', credits: 5, enabled: false }] }, isOwner: true }));
    for (const title of ['Lượt cấp tay', 'Gói bán trên Google Play', 'Lượt mua thêm']) assert.match(html, new RegExp(`<h3[^>]*>${title}</h3>`));
    for (const control of html.matchAll(/<(?:input|select)\b[^>]*>/g)) {
      const id = control[0].match(/\bid="([^"]+)"/)?.[1];
      assert.ok(id, `Thiếu id: ${control[0]}`);
      assert.ok(html.includes(`for="${id}"`), `Thiếu label: ${id}`);
    }
    assert.match(html, /Tương thích app cũ/);
    assert.match(html, /id="plan-monthlyCredits-1"/);
    assert.equal((html.match(/value="monthly"/g) || []).length, 1);
    assert.doesNotMatch(html, /name="(?:playProductId|basePlanId|monthlyCredits)"/);
    assert.match(html, /hết hạn cùng gói Pro đã chọn khi mua/);
    assert.equal((html.match(/Lưu định mức/g) || []).length, 1);
    assert.doesNotMatch(html, /name="price"|dùng thử.*Google Play|phía trên|sửa ở ô/i);
  } finally { await vite.close(); }
});

test('period select supports monthly, yearly and an unchanged custom six-month plan', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const html = renderToStaticMarkup(createElement(CreditPolicyForm, { policy: { ...policy, plans: [...policy.plans, { ...policy.plans[1], basePlanId: 'six', periodMonths: 6 }] }, isOwner: true }));
    assert.match(html, /<select[^>]*id="plan-periodMonths-3"[^>]*>.*?<option value="6" selected="">Mỗi 6 tháng<\/option>/s);
    assert.match(html, /<option value="1"[^>]*>Mỗi tháng<\/option>/);
    assert.match(html, /<option value="12"[^>]*>Mỗi năm<\/option>/);
    assert.match(html, /<optgroup label="Chu kỳ khác">/);
    for (let period = 2; period <= 11; period++) assert.match(html, new RegExp(`<option value="${period}"`));
    assert.doesNotMatch(html, /<input[^>]*id="plan-periodMonths/);
  } finally { await vite.close(); }
});

test('disabled catalog remains visible; permissions disable the whole fieldset', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    for (const props of [{ isOwner: true }, { isOwner: false }, { isOwner: true, busy: true }]) {
      const html = renderToStaticMarkup(createElement(CreditPolicyForm, {
        policy: { ...policy, plans: policy.plans.map(plan => ({ ...plan, enabled: false })) }, ...props,
      }));
      assert.match(html, /value="yearly"/);
      assert.doesNotMatch(html, /checked=""/);
      assert.equal(/<fieldset disabled=""/.test(html), !props.isOwner || !!props.busy);
    }
  } finally { await vite.close(); }
});

// Harness chỉ thay bộ lưu hook; chạy component, callbacks và mapping thật, không mock submit.
// React 19 không có test renderer trong dependencies hiện tại.
function mountForm(Component, props) {
  const states = [];
  let cursor = 0;
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  return {
    render() {
      cursor = 0;
      const previous = internals.H;
      internals.H = {
        useState(initial) {
          const index = cursor++;
          if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
          return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next; }];
        },
      };
      try { return expand(Component(props)); }
      finally { internals.H = previous; }
    },
  };
}

function expand(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.flatMap(item => expand(item));
  if (typeof node.type === 'function') return expand(node.type(node.props));
  return { ...node, props: { ...node.props, children: expand(node.props.children) } };
}

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}

function control(tree, id) {
  const found = nodes(tree).find(node => node.props.id === id);
  assert.ok(found, `Không tìm thấy ${id}`);
  return found.props;
}

const submitEvent = { preventDefault() {}, currentTarget: {} };

test('submit guards non-owner/busy and owner submits the designated legacy plus disabled custom catalog', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const saved = [];
    for (const permissions of [{ isOwner: false }, { isOwner: true, busy: true }]) {
      const form = mountForm(CreditPolicyForm, { policy, ...permissions, onSave: payload => saved.push(payload) });
      await form.render().props.onSubmit(submitEvent);
    }
    assert.equal(saved.length, 0);
    const form = mountForm(CreditPolicyForm, { policy: { ...policy, plans: [{ ...policy.plans[0], basePlanId: 'other' }, { ...policy.plans[0], enabled: false }, { ...policy.plans[1], basePlanId: 'six', periodMonths: 6, enabled: false }] }, isOwner: true, onSave: payload => saved.push(payload) });
    let tree = form.render();
    assert.equal(control(tree, 'plan-periodMonths-2').disabled, true);
    const remove = nodes(tree).filter(node => node.type === 'button' && node.props.children === 'Bỏ gói');
    assert.equal(remove[1].props.disabled, true);
    remove[0].props.onClick();
    tree = form.render();
    control(tree, 'plan-productId-1').onChange({ target: { value: ' renamed ' } });
    tree = form.render();
    control(tree, 'plan-monthlyCredits-1').onChange({ target: { value: '3500' } });
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0], { revision: 1, manual7Credits: 70, manual30Credits: 300, playProductId: 'renamed', basePlanId: 'monthly', monthlyCredits: 3500, plans: [
      { productId: 'renamed', basePlanId: 'monthly', periodMonths: 1, monthlyCredits: 3500, enabled: false },
      { productId: 'pro', basePlanId: 'six', periodMonths: 6, monthlyCredits: 2500, enabled: false },
    ], topups: [] });
  } finally { await vite.close(); }
});

test('invalid input never saves; rejected save preserves draft and revision for retry', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const saved = [];
    const form = mountForm(CreditPolicyForm, { policy, isOwner: true, onSave: async payload => {
      saved.push(payload);
      throw new Error('Phiên bản đã thay đổi');
    } });
    control(form.render(), 'plan-monthlyCredits-1').onChange({ target: { value: '0' } });
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved.length, 0);
    assert.match(nodes(form.render()).find(node => node.props.role === 'alert').props.children, /Gói 1.*lượt/);
    control(form.render(), 'plan-monthlyCredits-1').onChange({ target: { value: '4321' } });
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved[0].monthlyCredits, 4321);
    assert.equal(control(form.render(), 'plan-monthlyCredits-1').value, 4321);
    assert.match(nodes(form.render()).find(node => node.props.role === 'alert').props.children, /Phiên bản đã thay đổi/);
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved[1].revision, 1);
    assert.equal(saved[1].monthlyCredits, 4321);
    assert.equal(policy.plans[0].monthlyCredits, 2500);
  } finally { await vite.close(); }
});

test('real form submit saves 20 explicit plans plus editable flat legacy and reloads without losing rows', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const plans = Array.from({ length: 20 }, (_, i) => ({ productId: `pro${i}`, basePlanId: 'year', periodMonths: 12, monthlyCredits: 100, enabled: false }));
    const saved = [];
    const form = mountForm(CreditPolicyForm, { policy: { ...policy, plans }, isOwner: true, onSave: payload => saved.push(payload) });
    control(form.render(), 'manual7Credits').onChange({ target: { value: '80' } });
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved.length, 1, 'Đổi cấp tay không được buộc xóa một trong 20 gói thật');
    assert.deepEqual(saved[0].plans, plans);
    assert.equal(saved[0].manual7Credits, 80);
    assert.equal(saved[0].playProductId, 'pro');
    assert.equal(saved[0].basePlanId, 'monthly');
    assert.equal(saved[0].monthlyCredits, 2500);
    control(form.render(), 'plan-productId-1').onChange({ target: { value: 'renamed' } });
    control(form.render(), 'plan-basePlanId-1').onChange({ target: { value: 'edited' } });
    control(form.render(), 'plan-monthlyCredits-1').onChange({ target: { value: '4321' } });
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved[1].playProductId, 'renamed');
    assert.equal(saved[1].basePlanId, 'edited');
    assert.equal(saved[1].monthlyCredits, 4321);
    assert.deepEqual(saved[1].plans, plans);
    const reloaded = mountForm(CreditPolicyForm, { policy: { ...saved[1], revision: 2 }, isOwner: true, onSave: payload => saved.push(payload) });
    assert.equal(control(reloaded.render(), 'plan-productId-1').value, 'renamed');
    assert.equal(control(reloaded.render(), 'plan-periodMonths-1').disabled, true);
    assert.equal(nodes(reloaded.render()).filter(node => node.type === 'button' && node.props.children === 'Bỏ gói')[0].props.disabled, true);
    await reloaded.render().props.onSubmit(submitEvent);
    assert.equal(saved[2].revision, 2);
    assert.deepEqual(saved[2].plans, plans);
  } finally { await vite.close(); }
});

test('20-plan form recalculates add capacity after deletion without counting enabled synthetic legacy', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const plans = Array.from({ length: 20 }, (_, i) => ({ productId: `pro${i}`, basePlanId: 'year', periodMonths: 12, monthlyCredits: 100, enabled: false }));
    const saved = [];
    const form = mountForm(CreditPolicyForm, { policy: { ...policy, plans }, isOwner: true, onSave: payload => saved.push(payload) });
    const add = tree => nodes(tree).find(node => node.type === 'button' && node.props.children === 'Thêm gói').props;
    assert.equal(add(form.render()).disabled, true);
    nodes(form.render()).filter(node => node.type === 'button' && node.props.children === 'Bỏ gói')[1].props.onClick();
    assert.equal(add(form.render()).disabled, false);
    add(form.render()).onClick();
    assert.equal(add(form.render()).disabled, true);
    control(form.render(), 'plan-productId-21').onChange({ target: { value: 'added' } });
    control(form.render(), 'plan-basePlanId-21').onChange({ target: { value: 'six' } });
    control(form.render(), 'plan-periodMonths-21').onChange({ target: { value: '6' } });
    control(form.render(), 'plan-monthlyCredits-21').onChange({ target: { value: '900' } });
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].plans.length, 20);
    assert.deepEqual(saved[0].plans.slice(0, 19), plans.slice(1));
    assert.deepEqual(saved[0].plans[19], { productId: 'added', basePlanId: 'six', periodMonths: 6, monthlyCredits: 900, enabled: true });
    assert.equal(saved[0].playProductId, 'pro');
    assert.equal(saved[0].basePlanId, 'monthly');
  } finally { await vite.close(); }
});

test('full catalog never discards disabled synthetic legacy; explicit removal makes its disabled state persist', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const plans = Array.from({ length: 20 }, (_, i) => ({ productId: `pro${i}`, basePlanId: 'year', periodMonths: 12, monthlyCredits: 100, enabled: false }));
    const saved = [];
    const form = mountForm(CreditPolicyForm, { policy: { ...policy, plans }, isOwner: true, onSave: payload => saved.push(payload) });
    control(form.render(), 'plan-enabled-1').onChange({ target: { checked: false } });
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved.length, 0);
    assert.equal(control(form.render(), 'plan-enabled-1').checked, false);
    assert.match(nodes(form.render()).find(node => node.props.role === 'alert').props.children, /tắt.*tương thích.*20 gói/i);
    nodes(form.render()).filter(node => node.type === 'button' && node.props.children === 'Bỏ gói')[1].props.onClick();
    await form.render().props.onSubmit(submitEvent);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].plans.length, 20);
    assert.deepEqual(saved[0].plans.slice(1), plans.slice(1));
    assert.deepEqual(saved[0].plans[0], { ...policy.plans[0], enabled: false });
    const reloaded = mountForm(CreditPolicyForm, { policy: { ...saved[0], revision: 2 }, isOwner: true, onSave: payload => saved.push(payload) });
    assert.equal(control(reloaded.render(), 'plan-enabled-1').checked, false);
    await reloaded.render().props.onSubmit(submitEvent);
    assert.deepEqual(saved[1].plans, saved[0].plans);
  } finally { await vite.close(); }
});
