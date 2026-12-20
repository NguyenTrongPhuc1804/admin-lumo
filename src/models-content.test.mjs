import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { defaultModelFilters } from './utils/models.mjs';

test('model content preserves permissions, whole-list KPIs and filtered results', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { ModelsContent } = await vite.ssrLoadModule('/src/components/ModelsContent.jsx');
    const models = [
      { id: 'one', name: 'Alpha model', code: 'one', tier: 'free', enabled: true, recommended: true, order: 1, apiKey: 'masked...1234', health: { status: 'success', latencyMs: 200 } },
      { id: 'two', name: 'Beta model', code: 'two', tier: 'pro', enabled: false, order: 2 },
    ];
    const render = (props = {}) => renderToStaticMarkup(createElement(ModelsContent, { models, filters: defaultModelFilters, isOwner: true, ...props }));
    const owner = render();
    assert.match(owner, /Kiểm tra tất cả model/);
    assert.match(owner, /Thêm Model AI/);
    assert.equal((owner.match(/aria-pressed=/g) || []).length, 3);
    for (const label of ['Tìm model', 'Trạng thái', 'Độ trễ', 'Sắp xếp', 'Đặt lại bộ lọc']) assert.match(owner, new RegExp(`aria-label="${label}"`));
    const admin = render({ isOwner: false });
    assert.match(admin, /Tìm model/);
    assert.doesNotMatch(admin, /API key|masked\.\.\.1234|Kiểm tra tất cả model|Thêm Model AI|Chỉnh sửa|role="switch"/);
    const filtered = render({ filters: { ...defaultModelFilters, query: 'alpha', tier: 'free', status: 'on', ping: 'fast' } });
    assert.match(filtered, /Alpha model/);
    assert.doesNotMatch(filtered, /Beta model/);
    assert.match(filtered, /1\/2 model/);
    assert.match(filtered, /data-model-kpi="total"[^>]*>[\s\S]*>2 <small/);
    assert.match(render(), /Beta model/);
    for (const props of [{ loading: true }, { listError: 'Lỗi tải danh sách' }]) {
      const unavailable = render({ models: [], ...props });
      assert.doesNotMatch(unavailable, /data-model-kpi="total"[^>]*>0</);
      assert.doesNotMatch(unavailable, /Chưa có model nào được cấu hình/);
    }
    assert.match(render({ listError: 'Lỗi tải danh sách' }), /role="alert"[^>]*>Lỗi tải danh sách/);
    assert.match(render({ listError: 'Lỗi tải danh sách' }), /Thử lại/);
    assert.match(render({ models: [] }), /Chưa có model nào được cấu hình/);
    const noMatch = render({ filters: { ...defaultModelFilters, query: 'missing' } });
    assert.match(noMatch, /Không tìm thấy model AI phù hợp/);
    assert.match(noMatch, />Đặt lại bộ lọc</);
    for (const [status, label] of [['running', 'Đang kiểm tra'], ['complete', 'Đã kiểm tra'], ['interrupted', 'Kiểm tra bị gián đoạn hoặc lỗi']]) {
      assert.match(render({ batch: { status, completed: 1, total: 2, failed: 1 } }), new RegExp(`${label}: 1/2 · 1 thất bại`));
    }
  } finally {
    await vite.close();
  }
});
