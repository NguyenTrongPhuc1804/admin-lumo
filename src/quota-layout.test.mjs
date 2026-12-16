import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Test JSX bằng Vite SSR transform giống models.test.mjs / credit-policy.test.mjs, không thêm dependency.
function withVite(run) {
  return (async () => {
    const vite = await createServer({
      configFile: false,
      envFile: false,
      optimizeDeps: { noDiscovery: true },
      esbuild: { jsx: 'automatic' },
      server: { middlewareMode: true, watch: null, ws: false },
    });
    try { await run(vite); } finally { await vite.close(); }
  })();
}

const render = (Component, props) => renderToStaticMarkup(createElement(Component, props));

// Duyệt cây JSX trả về từ function component (không cần DOM) để lấy element theo loại.
function collect(node, type, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) { node.forEach((child) => collect(child, type, found)); return found; }
  if (node.type === type) found.push(node);
  collect(node.props?.children, type, found);
  return found;
}
const findButton = (tree, label) => collect(tree, 'button').find((node) => {
  const children = Array.isArray(node.props.children) ? node.props.children : [node.props.children];
  return children.some((child) => child === label);
});

const quotaPolicy = { guestLimit: 3, freeLimit: 300 };

const creditPolicy = {
  revision: 1, manual7Credits: 70, manual30Credits: 300, monthlyCredits: 2500,
  playProductId: 'pro', basePlanId: 'monthly',
  plans: [
    { productId: 'pro', basePlanId: 'monthly', periodMonths: 1, monthlyCredits: 2500, enabled: true },
    { productId: 'pro', basePlanId: 'yearly', periodMonths: 12, monthlyCredits: 2500, enabled: true },
  ],
  topups: [],
};

test('nút Áp dụng hạn mức nằm ngoài form nhưng submit đúng form và khóa theo quyền/trạng thái', () => withVite(async (vite) => {
  const { QuotaPageHeader, QuotaPolicyForm } = await vite.ssrLoadModule('/src/pages/QuotaPolicyPage.jsx');

  const form = render(QuotaPolicyForm, { policy: quotaPolicy, draft: { ...quotaPolicy }, isOwner: true });
  const id = form.match(/<form[^>]*\bid="([^"]+)"/)?.[1];
  assert.ok(id, 'Form ma trận hạn mức phải có id để nút ở header tham chiếu tới');
  assert.equal((form.match(/<form\b/g) || []).length, 1, 'Không được lồng form trong form');
  assert.equal((form.match(/<\/form>/g) || []).length, 1);

  const owner = render(QuotaPageHeader, { isOwner: true, canApply: true });
  assert.match(owner, /<h1[^>]*class="[^"]*text-2xl[^"]*">Quản lý Gói &amp; Hạn mức<\/h1>/);
  assert.match(owner, /<button[^>]*type="submit"/);
  assert.match(owner, new RegExp(`<button[^>]*\\bform="${id}"`));
  assert.match(owner, /Áp dụng hạn mức/);
  assert.doesNotMatch(owner, /disabled=""/);
  // Chữ trắng trên nền phải là emerald-700 để đạt tương phản AA.
  assert.match(owner, /<button[^>]*class="[^"]*bg-emerald-700[^"]*text-white/);
  assert.doesNotMatch(owner, /bg-emerald-600/);

  for (const props of [{ canApply: false }, { saving: true }, { blocked: true }]) {
    assert.match(render(QuotaPageHeader, { isOwner: true, canApply: true, ...props }), /<button[^>]*disabled=""/, JSON.stringify(props));
  }
  const viewer = render(QuotaPageHeader, { isOwner: false, canApply: true });
  assert.match(viewer, /Chính sách lượt dịch hiện tại/);
  assert.doesNotMatch(viewer, /<button|Áp dụng hạn mức/);
}));

test('ma trận gói là một card trắng ba cột md, Free nổi bật và Pro có link tới cấu hình Pro', () => withVite(async (vite) => {
  const { QuotaPolicyForm } = await vite.ssrLoadModule('/src/pages/QuotaPolicyPage.jsx');
  const html = render(QuotaPolicyForm, { policy: { ...quotaPolicy, updatedAt: '2026-12-14T10:03:00Z', updatedBy: 'owner-test' }, draft: { ...quotaPolicy }, isOwner: true });

  assert.match(html, /<form[^>]*class="[^"]*rounded-2xl[^"]*border-slate-200[^"]*"/);
  assert.match(html, /md:grid-cols-3/);
  assert.equal((html.match(/<article\b/g) || []).length, 3);

  const cards = html.match(/<article[\s\S]*?<\/article>/g);
  assert.match(cards[0], /<h3[^>]*>Khách vãng lai<\/h3>/);
  assert.match(cards[1], /<h3[^>]*>Free Registered<\/h3>/);
  assert.match(cards[2], /<h3[^>]*>Pro<\/h3>/);

  // Free phải nổi bật bằng viền emerald, hai thẻ còn lại dùng viền slate.
  assert.match(cards[1], /border-emerald-500/);
  assert.doesNotMatch(cards[0], /border-emerald-500/);
  assert.doesNotMatch(cards[2], /border-emerald-500/);

  // Khối số lượt nền trắng thay vì nền xanh nhạt; số lượt vẫn là dữ liệu thật.
  assert.match(cards[0], /<div class="[^"]*bg-white[^"]*"><p[^>]*>Hạn mức dịch<\/p>[\s\S]*?<strong[^>]*>3<\/strong>/);
  assert.match(cards[1], /<div class="[^"]*bg-white[^"]*"><p[^>]*>Hạn mức dịch<\/p>[\s\S]*?<strong[^>]*>300<\/strong>/);
  assert.doesNotMatch(html, /14\.8M|38\.0%/);

  // Pro không có input nhưng có nút cuộn tới khu cấu hình Pro (không dùng link đổi hash);
  // banner model vẫn nằm trong card.
  assert.doesNotMatch(cards[2], /<input/);
  assert.match(cards[2], /<button[^>]*type="button"[^>]*>.*Đi tới cấu hình Pro/);
  assert.doesNotMatch(cards[2], /href="#pro-google-play"/);
  assert.match(html, /href="#models"/);

  // Viewer không thấy input nhưng vẫn thấy đủ ba gói.
  const viewer = render(QuotaPolicyForm, { policy: quotaPolicy, draft: { ...quotaPolicy }, isOwner: false });
  assert.doesNotMatch(viewer, /id="guestLimit"|id="freeLimit"/);
  assert.equal((viewer.match(/<article\b/g) || []).length, 3);
}));

test('thứ tự trang: ma trận → Pro/Google Play → thưởng & thống kê → nhật ký', () => {
  // Trang thật cần store + fetch nên không render tĩnh được; giữ hợp đồng thứ tự bằng thứ tự compose trong source.
  const source = readFileSync(new URL('./pages/QuotaPolicyPage.jsx', import.meta.url), 'utf8');
  const positions = ['<QuotaPolicyForm', '<CreditPolicyPanel', '<QuotaOverview', '<QuotaAudit'].map((tag) => source.indexOf(tag));
  assert.ok(positions.every((index) => index > -1), 'Thiếu một trong bốn section của trang');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'CreditPolicyPanel phải đứng ngay sau ma trận và trước thưởng/thống kê');
});

test('panel Pro: cấp tay nền nhạt, gói hai cột với bốn trường 2×2, topup rỗng vẫn thêm được, nút lưu xanh', () => withVite(async (vite) => {
  const { CreditPolicyForm } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
  const html = render(CreditPolicyForm, { policy: creditPolicy, isOwner: true });

  assert.match(html, /<section[^>]*aria-labelledby="manual-grants-title"[^>]*class="[^"]*bg-slate-50[^"]*"/);
  assert.match(html, /grid[^"]*md:grid-cols-2/);
  assert.match(html, /sm:grid-cols-2/);
  assert.doesNotMatch(html, /xl:grid-cols-4/);

  // Mỗi gói: tiêu đề, badge legacy, checkbox đang bán, nút bỏ gói và bốn trường.
  const cards = html.match(/<article\b[\s\S]*?<\/article>/g) || [];
  assert.equal(cards.length, 2, 'Phải render đủ hai gói Google Play');
  assert.match(cards[0], /Gói 1/);
  assert.match(cards[0], /Tương thích app cũ/);
  assert.match(cards[0], /id="plan-enabled-1"/);
  assert.match(cards[0], /Bỏ gói/);
  for (const id of ['plan-productId-1', 'plan-basePlanId-1', 'plan-periodMonths-1', 'plan-monthlyCredits-1']) assert.match(cards[0], new RegExp(`id="${id}"`));
  assert.doesNotMatch(cards[1], /Tương thích app cũ/);

  // Topup rỗng vẫn còn nút thêm, chưa có nút bỏ sản phẩm.
  assert.match(html, /Thêm sản phẩm lượt/);
  assert.doesNotMatch(html, /Bỏ sản phẩm/);

  assert.match(html, /<button[^>]*type="submit"[^>]*class="[^"]*bg-emerald-700[^"]*"[^>]*>Lưu định mức<\/button>/);

  // Có dữ liệu topup thì render đầy đủ, không ẩn theo mockup rỗng.
  const withTopup = render(CreditPolicyForm, { policy: { ...creditPolicy, topups: [{ productId: 'extra', credits: 5, enabled: false }] }, isOwner: true });
  assert.match(withTopup, /id="topup-productId-1"/);
  assert.match(withTopup, /id="topup-credits-1"/);
  assert.match(withTopup, /value="extra"/);
}));

test('panel Pro có id neo, scroll-mt cho header sticky và nút tải lại gọn trong header panel', () => withVite(async (vite) => {
  const { default: CreditPolicyPanel } = await vite.ssrLoadModule('/src/components/CreditPolicyPanel.jsx');
  const html = render(CreditPolicyPanel, { isOwner: true });
  assert.match(html, /<section[^>]*id="pro-google-play"[^>]*class="[^"]*scroll-mt-16[^"]*"/);
  assert.match(html, /<h2[^>]*class="[^"]*font-heading[^"]*">Định mức lượt Pro và Google Play<\/h2>/);
  assert.match(html, /Chỉ áp dụng cho lần cấp\/kỳ tiếp theo/);
  assert.match(html, /<button[^>]*type="button"[^>]*>Tải lại định mức<\/button>/);
}));

test('nút Đi tới cấu hình Pro cuộn nội trang, không đổi hash nên không rời trang', () => withVite(async (vite) => {
  const { QuotaPolicyForm } = await vite.ssrLoadModule('/src/pages/QuotaPolicyPage.jsx');
  const tree = QuotaPolicyForm({ policy: quotaPolicy, draft: { ...quotaPolicy }, isOwner: true });
  const button = findButton(tree, 'Đi tới cấu hình Pro');
  assert.ok(button, 'Phải có nút Đi tới cấu hình Pro');
  assert.equal(button.props.type, 'button', 'Không được là submit của form hạn mức');
  assert.equal(button.props.href, undefined, 'Không dùng href vì hash là router của App');

  // Giả lập DOM: chỉ cho getElementById trả về target có scrollIntoView.
  const scrolled = [];
  globalThis.document = { getElementById: (id) => ({ scrollIntoView: (options) => scrolled.push([id, options]) }) };
  globalThis.location = { hash: '#quotas' };
  let hashAfterClick;
  try {
    button.props.onClick();
    hashAfterClick = globalThis.location.hash;
  } finally {
    delete globalThis.document;
    delete globalThis.location;
  }
  assert.deepEqual(scrolled, [['pro-google-play', { behavior: 'smooth', block: 'start' }]]);
  assert.equal(hashAfterClick, '#quotas', 'Bấm nút không được đổi hash (đổi hash sẽ unmount trang và mất draft)');
}));

test('lỗi/conflict khi áp dụng hạn mức hiện ngay dưới nút header, không lặp trong form', () => withVite(async (vite) => {
  const { QuotaPageHeader, QuotaPolicyForm } = await vite.ssrLoadModule('/src/pages/QuotaPolicyPage.jsx');
  const onReload = () => {};
  const header = render(QuotaPageHeader, { isOwner: true, canApply: false, blocked: true, feedback: { key: 'limits', message: 'Định mức đã thay đổi' }, onReload });
  assert.match(header, /role="alert"[^>]*>Định mức đã thay đổi/);
  assert.match(header, /Tải lại dữ liệu/);
  assert.match(header, /<button[^>]*disabled=""/);

  // Trang truyền feedback={null} xuống form nên thông điệp chỉ xuất hiện một lần.
  const pageForm = render(QuotaPolicyForm, { policy: quotaPolicy, draft: { ...quotaPolicy }, isOwner: true, blocked: true, feedback: null, onReload });
  assert.doesNotMatch(pageForm, /role="alert"|Định mức đã thay đổi/);

  // Vẫn giữ tương thích khi dùng QuotaPolicyForm độc lập và tự truyền feedback.
  const standalone = render(QuotaPolicyForm, { policy: quotaPolicy, draft: { ...quotaPolicy }, isOwner: true, blocked: true, feedback: { key: 'limits', message: 'Định mức đã thay đổi' }, onReload });
  assert.match(standalone, /role="alert"[^>]*>Định mức đã thay đổi/);

  // Trang thật (cần store + fetch, không render tĩnh được) phải truyền feedback cho header và chặn form
  // bằng feedback={null}; nếu không, alert sẽ xuất hiện hai lần ở hai vị trí.
  const source = readFileSync(new URL('./pages/QuotaPolicyPage.jsx', import.meta.url), 'utf8');
  assert.match(source, /<QuotaPageHeader[^>]*feedback=\{feedback\}/);
  assert.match(source, /<QuotaPolicyForm[^>]*feedback=\{null\}/);
}));

test('thưởng và thống kê cạnh nhau 7:5, nhãn Lượt thưởng, thanh AI slate cho Khách và emerald cho Free', () => withVite(async (vite) => {
  const { QuotaOverview } = await vite.ssrLoadModule('/src/pages/QuotaPolicyPage.jsx');
  const html = render(QuotaOverview, {
    isOwner: true,
    bonus: { rules: { referral: { reward: 3, maxClaims: 1, period: 'month', enabled: true } } },
    usage: { total: 10, groups: [{ key: 'guest', calls: 3, share: 30 }, { key: 'free', calls: 7, share: 70 }] },
  });

  assert.match(html, /lg:grid-cols-12/);
  assert.match(html, /lg:col-span-7/);
  assert.match(html, /lg:col-span-5/);

  assert.match(html, /Lượt thưởng/);
  assert.doesNotMatch(html, /Xu thưởng/);
  assert.match(html, /Mã giới thiệu bạn bè/);
  assert.match(html, /Video tài trợ/);

  // Thanh AI dùng màu đủ tương phản trên track slate-100: Khách slate-500, Free emerald-700.
  assert.match(html, /style="width:30%"[^>]*bg-slate-500/);
  assert.match(html, /style="width:70%"[^>]*bg-emerald-700/);
  assert.doesNotMatch(html, /bg-slate-400|bg-emerald-600/);

  // Chu kỳ vẫn lấy đúng allowedPeriods thật của từng rule: referral có Lần cài, video có Lần xem, không có Tuần.
  assert.match(html, /Lần cài/);
  assert.match(html, /Lần xem/);
  assert.doesNotMatch(html, /<option value="week"|>Tuần</);

  // Lỗi tải bonus vẫn hiện, không mất hành vi cũ.
  const failed = render(QuotaOverview, { isOwner: true, bonus: { error: 'Không tải được quy tắc' } });
  assert.match(failed, /role="alert"[^>]*>Không tải được quy tắc/);
}));

test('nhật ký cuối trang là list bo góc, giờ Việt Nam, không có nút tải lại phá draft', () => withVite(async (vite) => {
  const { QuotaAudit } = await vite.ssrLoadModule('/src/pages/QuotaPolicyPage.jsx');
  const html = render(QuotaAudit, { items: [{ updatedBy: 'owner-test', updatedAt: '2026-12-15T03:04:05Z', changes: [{ field: 'freeLimit', before: 300, after: 15 }] }] });
  assert.match(html, /<ol[^>]*class="[^"]*rounded-xl[^"]*"/);
  assert.match(html, /Giờ Việt Nam/);
  assert.match(html, /300 → 15/);
  assert.match(html, /10:04:05/);
  assert.doesNotMatch(html, /<button/);

  const empty = render(QuotaAudit, { items: [] });
  assert.match(empty, /Chưa có điều chỉnh nào được ghi nhận/);
}));
