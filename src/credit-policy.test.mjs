import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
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

test('credit policy editor exposes distinct grant amounts and Play product catalog, no currency', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const html = renderToStaticMarkup(createElement(CreditPolicyForm, { policy, isOwner: true }));
    assert.match(html, /manual7Credits/);
    assert.match(html, /manual30Credits/);
    assert.match(html, /monthlyCredits/);
    assert.match(html, /productId/);
    assert.doesNotMatch(html, /coin|xu mỗi/i);
  } finally { await vite.close(); }
});

// Form phải cho owner cấu hình cả gói tháng và gói năm, kèm số lượt mỗi tháng.
test('credit policy editor configures monthly and yearly plans', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const html = renderToStaticMarkup(createElement(CreditPolicyForm, { policy, isOwner: true }));
    assert.match(html, /plan-productId-2/);
    assert.match(html, /plan-periodMonths-2/);
    assert.match(html, /plan-monthlyCredits-2/);
    assert.match(html, /value="12"/);
    assert.match(html, /value="yearly"/);
    assert.match(html, /Thêm gói/);
    // Giá bán do Google Play quản lý, admin không nhập giá.
    assert.doesNotMatch(html, /type="number"[^>]*name="price"/);
  } finally { await vite.close(); }
});

// Gói đã tắt bán vẫn phải hiển thị để owner bật lại hoặc kiểm tra cấu hình cũ.
test('disabled plans are still listed for the owner', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const html = renderToStaticMarkup(createElement(CreditPolicyForm, {
      policy: { ...policy, plans: [{ ...policy.plans[1], enabled: false }] }, isOwner: true,
    }));
    assert.match(html, /value="yearly"/);
    // Gói đang tắt: checkbox "Bật" không được tick.
    assert.doesNotMatch(html, /checked=""/);
  } finally { await vite.close(); }
});

// Gói tháng trùng ba trường phẳng: không hiện ô sửa riêng, chỉ nhắc sửa ở ba ô phía trên.
test('the monthly plan row that mirrors the legacy fields has no duplicate inputs', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const html = renderToStaticMarkup(createElement(CreditPolicyForm, { policy, isOwner: true }));
    // Gói tháng trùng playProductId/basePlanId không có ô nhập riêng...
    assert.doesNotMatch(html, /plan-monthlyCredits-1/);
    assert.match(html, /Gói tháng cho app cũ/);
    // ...còn gói năm vẫn có ô nhập bình thường.
    assert.match(html, /plan-monthlyCredits-2/);
  } finally { await vite.close(); }
});
