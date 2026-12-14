import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('credit policy editor exposes distinct grant amounts and Play product catalog, no currency', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
    const html = renderToStaticMarkup(createElement(CreditPolicyForm, { policy: { revision: 1, manual7Credits: 70, manual30Credits: 300, monthlyCredits: 400, playProductId: 'pro', basePlanId: 'monthly', topups: [] }, isOwner: true }));
    assert.match(html, /manual7Credits/);
    assert.match(html, /manual30Credits/);
    assert.match(html, /monthlyCredits/);
    assert.match(html, /productId/);
    assert.doesNotMatch(html, /coin|xu mỗi/i);
  } finally { await vite.close(); }
});
