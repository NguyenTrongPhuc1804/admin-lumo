import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { canChangeAccountStatus, providerLabel } from './utils/accounts.mjs';

// Test JSX bằng Vite SSR + react-dom/server giống quota-layout.test.mjs (không thêm dependency).
async function withVite(run) {
  const vite = await createServer({
    configFile: false,
    envFile: false,
    optimizeDeps: { noDiscovery: true },
    esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  try { await run(vite); } finally { await vite.close(); }
}

const render = (Component, props) => renderToStaticMarkup(createElement(Component, props));

// Harness hook tối thiểu: chạy component thật, giữ state/ref theo thứ tự hook và tôn trọng deps
// của useEffect (giống React: deps không đổi thì không chạy lại). Không mô phỏng DOM.
const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

function mount(Component, props) {
  const states = [];
  const refs = [];
  const effects = [];
  const cleanups = [];
  // Deps của lần chạy gần nhất cho mỗi vị trí useEffect (giống React: deps không đổi thì bỏ qua).
  const lastDeps = new Map();
  // Props hiện tại: render() không tham số dùng lại props gần nhất, giống component đang mount.
  let currentProps = props;
  let cursor = 0;
  return {
    render(nextProps) {
      if (nextProps !== undefined) currentProps = nextProps;
      cursor = 0;
      const previous = internals.H;
      internals.H = {
        useState(initial) {
          const index = cursor++;
          if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
          return [states[index], (next) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }];
        },
        useRef(initial) { const index = cursor++; if (!(index in refs)) refs[index] = { current: initial }; return refs[index]; },
        useEffect(fn, deps) {
          const index = cursor++;
          const key = deps ? JSON.stringify(deps) : null;
          if (deps && lastDeps.get(index) === key) return;
          lastDeps.set(index, key);
          effects.push({ index, fn });
        },
        useCallback(fn) { cursor++; return fn; },
        useMemo(fn) { cursor++; return fn(); },
        useSyncExternalStore(_subscribe, getSnapshot) { cursor++; return getSnapshot(); },
        useDebugValue() {},
      };
      try { return expand(createElement(Component, currentProps)); } finally { internals.H = previous; }
    },
    async flush() {
      for (const effect of effects.splice(0)) {
        const result = effect.fn();
        if (typeof result === 'function') cleanups.push(result);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    unmount() { for (const fn of cleanups.splice(0)) fn(); },
  };
}

function expand(node) {
  if (!node || typeof node !== 'object') return node;
  // Mảng con do harness dựng lại từ props.children không còn "static" với React,
  // nên gán key theo vị trí để không sinh cảnh báo giả (không ảnh hưởng app).
  if (Array.isArray(node)) return node.flatMap((item, index) => {
    const expanded = expand(item);
    return Array.isArray(expanded)
      ? expanded.map((child, inner) => (child && child.props ? { ...child, key: child.key ?? `${index}-${inner}` } : child))
      : [expanded && expanded.props ? { ...expanded, key: expanded.key ?? String(index) } : expanded];
  });
  if (typeof node.type === 'function') return expand(node.type(node.props));
  return { ...node, props: { ...node.props, children: expand(node.props.children) } };
}

const nodes = (tree) => (!tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)]);
const byText = (tree, type, text) => nodes(tree).find((node) => node.type === type && node.props.children === text);
const submitOf = (tree) => nodes(tree).find((node) => node.type === 'button' && node.props.type === 'submit');
// Form cấp lượt là controlled: gõ vào control = gọi onChange, giống người dùng nhập thật.
function fillCreditDraft(ui, { entitlementId, credits, reason }) {
  const field = (id) => nodes(ui.render()).find((node) => node.props?.id === id);
  if (entitlementId) field('credit-entitlement').props.onChange({ target: { value: entitlementId } });
  if (credits !== undefined) field('credit-amount').props.onChange({ target: { value: credits } });
  if (reason !== undefined) field('credit-reason').props.onChange({ target: { value: reason } });
}

// Chạy render + effect vài vòng để các promise đọc dữ liệu kịp hoàn tất.
async function settle(ui, rounds = 5) {
  let tree = ui.render();
  for (let index = 0; index < rounds; index += 1) {
    await ui.flush();
    tree = ui.render();
  }
  return tree;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const apiUrl = 'https://api.example/lumo';
const json = (body, status = 200) => Response.json(body, { status });

// Store THẬT của app (đúng instance component dùng) + fetch stub. Test gọi callback component,
// không gọi helper submit trực tiếp, nên bắt được cả trạng thái button/lock.
async function withStore(handler, run) {
  const calls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const path = url.slice(`${apiUrl}/api/admin-web`.length);
    if (path === '/auth/login') return json({ username: 'owner@example.com', role: 'owner', token: 'owner-token' });
    if (path === '/auth/logout') return json({ ok: true });
    if (path.startsWith('/users?')) {
      calls.push(['GET', path, null]);
      return json({ items: [], total: 0, page: 1, limit: 10 });
    }
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push([options.method ?? 'GET', path, body]);
    return handler(path, options, body);
  };
  const vite = await createServer({
    configFile: false,
    envFile: false,
    optimizeDeps: { noDiscovery: true },
    esbuild: { jsx: 'automatic' },
    define: { 'import.meta.env.VITE_BASE_URL_API': JSON.stringify(apiUrl) },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  try {
    const { useAdminStore } = await vite.ssrLoadModule('/src/store/adminStore.mjs');
    await useAdminStore.getState().login('owner@example.com', 'password');
    calls.length = 0;
    await run({ vite, store: useAdminStore, calls, posts: (suffix) => calls.filter(([method, path]) => method === 'POST' && path.endsWith(suffix)) });
  } finally {
    await vite.close();
    // Giữ một fetch stub toàn cục: module store singleton được tạo lazy bằng `fetch` mặc định,
    // nên xóa hẳn sẽ làm các test SSR sau đó lỗi "fetch is not defined".
    globalThis.fetch = previousFetch ?? (async () => json({ ok: true }));
  }
}

const mobileId = '507f1f77bcf86cd799439011';
const mobileAccount = {
  id: mobileId, email: 'ngochan.nguyen.rat.dai@example.com', name: 'Ngọc Hân', avatar: '', provider: 'google',
  role: 'user', status: 'active', plan: 'free', dailyLimit: 300, usageCount: 12,
  createdAt: '2026-01-05T03:00:00Z', lastLoginAt: '2026-12-12T02:57:00Z',
};
const webId = '507f1f77bcf86cd799439012';
const webAccount = {
  id: webId, email: 'web.owner@example.com', provider: 'web', role: 'user',
  webAdminRole: 'viewer', status: 'active', createdAt: '2026-02-01T03:00:00Z', lastLoginAt: null,
};
const policy = { manual7Credits: 70, manual30Credits: 300 };
const freeCredits = {
  summary: { dailyRemaining: 42, proRemaining: 0, proGranted: 0, rewardRemaining: 5, totalAvailable: 47, offlineReserved: 2, proExpiresAt: null, entitlements: [] },
  lots: [{ _id: 'lot-reward', source: 'reward', granted: 10, remaining: 5, expiresAt: null, actor: 'system', reason: 'Giới thiệu bạn bè' }],
  transactions: [{ _id: 'tx-1', kind: 'ai', status: 'committed', createdAt: '2026-12-14T01:00:00Z' }],
  purchases: [],
};
const proCredits = {
  summary: {
    dailyRemaining: 0, proRemaining: 2400, proGranted: 2500, rewardRemaining: 0, totalAvailable: 2400, offlineReserved: 30,
    proExpiresAt: '2027-06-30T00:00:00Z',
    entitlements: [
      { id: 'ent-play', source: 'google_play', startsAt: '2026-07-01T00:00:00Z', expiresAt: '2027-06-30T00:00:00Z' },
      { id: 'ent-manual', source: 'manual', startsAt: '2026-12-15T00:00:00Z', expiresAt: '2026-12-22T00:00:00Z' },
    ],
  },
  lots: [
    { _id: 'lot-play', source: 'pro', granted: 2500, remaining: 2400, expiresAt: '2027-06-30T00:00:00Z', actor: 'play', reason: 'Gói năm' },
    { _id: 'lot-topup', source: 'topup', granted: 500, remaining: 500, expiresAt: '2026-12-22T00:00:00Z', actor: 'owner', reason: 'Đền bù' },
  ],
  transactions: [
    { _id: 'tx-1', kind: 'ai', status: 'committed', createdAt: '2026-12-14T01:00:00Z' },
    { _id: 'tx-2', kind: 'offline', status: 'pending', createdAt: '2026-12-14T02:00:00Z' },
  ],
  purchases: [{ _id: 'purchase-1', productId: 'lumo_pro_year', status: 'granted', action: 'none' }],
};
const grants = [
  { id: 'grant-active', days: 7, credits: 70, actor: 'owner@example.com', reason: 'Hỗ trợ', createdAt: '2026-12-15T02:00:00Z', expiresAt: '2099-01-01T00:00:00Z' },
  { id: 'grant-expired', days: 30, credits: 300, actor: 'owner@example.com', reason: 'Ưu đãi', createdAt: '2026-01-01T02:00:00Z', expiresAt: '2020-01-01T00:00:00Z' },
];
const detail = (extra = {}) => ({ id: mobileId, account: mobileAccount, credits: null, grants: [], policy: null, loading: false, errors: {}, ...extra });
const handlers = {
  onTabChange() {}, onReload() {}, onChanged() {}, onRevokeGrant() {}, onCancelRevoke() {}, onToggleStatus() {},
};
const viewProps = (extra = {}) => ({
  session: { username: 'owner@example.com', role: 'owner' },
  accountId: mobileId, detail: detail(), tab: 'pro', notice: null, revokeGrant: null,
  proBusy: false, pendingPro: null, pendingCredit: null, statusBusy: false, ...handlers, ...extra,
});

test('owner tài khoản ứng dụng: hồ sơ thật, tách lượt Free/Pro/thưởng, không số mẫu', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const html = render(AccountDetailView, viewProps({
    // Tài khoản đang Pro: profile backend đã trả plan + hạn thật.
    detail: detail({ account: { ...mobileAccount, plan: 'pro', proExpiresAt: '2027-06-30T00:00:00Z' }, credits: proCredits, grants, policy }),
  }));

  assert.match(html, /<h1[^>]*class="[^"]*text-2xl[^"]*">Chi tiết Tài khoản/);
  assert.match(html, /href="#accounts"/);
  assert.match(html, /ngochan\.nguyen\.rat\.dai@example\.com/);
  assert.match(html, new RegExp(mobileId));
  assert.match(html, /Ngọc Hân/);
  assert.match(html, /Google/);
  assert.match(html, /Hoạt động/);
  assert.match(html, /09:57/);

  // Số liệu lấy từ summary thật, tách riêng từng loại lượt.
  assert.match(html, /Lượt miễn phí hôm nay/);
  assert.match(html, /Lượt Pro/);
  assert.match(html, /2,400 \/ 2,500/);
  assert.match(html, /Lượt thưởng/);
  assert.match(html, /Giữ ngoại tuyến/);
  // Gói năm: chỉ hiện hạn thật backend trả, không tự gắn "30 ngày" hay cộng thêm ngày.
  assert.match(html, /Hết hạn: 30\/06\/2027/);
  assert.doesNotMatch(html, /30 ngày · 2,500|365 ngày|90 ngày|1 năm/);
  assert.match(html, /google_play/);
  assert.match(html, /manual/);
  assert.match(html, /22\/12\/2026/);
  assert.doesNotMatch(html, /99\.8%|Đồng bộ tự động|Khớp dữ liệu|Purchase Token|8,000|35,000/);

  // Bố cục Stitch: tiêu đề 24px, card chi tiết 7:5, nút chính emerald-700.
  assert.match(html, /xl:grid-cols-12/);
  assert.match(html, /xl:col-span-7/);
  assert.match(html, /xl:col-span-5/);
  assert.match(html, /<button[^>]*class="[^"]*bg-emerald-700[^"]*text-white/);
  assert.doesNotMatch(html, /bg-emerald-600/);
}));

test('gói Free hiển thị lượt/ngày thật, thanh Pro 0/0 không sinh NaN', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const html = render(AccountDetailView, viewProps({ detail: detail({ credits: freeCredits, policy, grants: [] }) }));
  assert.match(html, /42/);
  assert.match(html, /5/);
  assert.match(html, /0 \/ 0/);
  assert.match(html, /Chưa có quyền lợi Pro/);
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
  assert.doesNotMatch(html, /Hết hạn Pro/);
}));

test('admin chỉ đọc lượt: không form Pro/policy, không panel quyền, không tab lịch sử Pro', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const html = render(AccountDetailView, viewProps({
    session: { username: 'admin@example.com', role: 'admin' },
    detail: detail({ credits: proCredits, grants: [], policy: null }),
    tab: 'transactions',
  }));
  assert.match(html, /2,400 \/ 2,500/);
  assert.doesNotMatch(html, /<form/);
  assert.doesNotMatch(html, /Cấp &amp; Gia hạn|Cấp gói Pro|Cấp thêm lượt|Quyền truy cập web/);
  assert.doesNotMatch(html, /id="account-tab-pro"/);
  assert.match(html, /Giao dịch gần nhất/);
}));

test('viewer chỉ thấy hồ sơ; không gọi khối lượt/lịch sử', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const html = render(AccountDetailView, viewProps({
    session: { username: 'viewer@example.com', role: 'viewer' },
    detail: detail({ credits: null }),
  }));
  assert.match(html, /Ngọc Hân/);
  assert.doesNotMatch(html, /Lượt miễn phí hôm nay|Lượt Pro|role="tablist"|<form/);
}));

test('owner tài khoản web: hồ sơ + quản trị quyền web, không khối Pro/lượt', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const html = render(AccountDetailView, viewProps({
    detail: detail({ id: webId, account: webAccount }),
  }));
  assert.match(html, /web\.owner@example\.com/);
  assert.match(html, /Chỉ dùng web/);
  assert.match(html, /Quyền truy cập web/);
  assert.match(html, /Đặt lại mật khẩu/);
  assert.doesNotMatch(html, /Lượt miễn phí hôm nay|Lượt Pro|role="tablist"|Cấp gói Pro|Cấp thêm lượt/);
}));

test('R6: chưa tải/lỗi/rỗng được phân biệt, không kết luận Free khi thiếu summary', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');

  // Đang tải lần đầu (profile đã có, credits chưa): không hiện 0 hay kết luận Free.
  const loading = render(AccountDetailView, viewProps({ detail: detail({ loading: true }) }));
  assert.match(loading, /Đang tải số dư Pro/);
  assert.match(loading, /Đang tải số lượt và danh sách gói/);
  assert.match(loading, /Chưa có dữ liệu lượt/);
  assert.doesNotMatch(loading, /0 \/ 0|đang dùng lượt Free|Chưa có nguồn lượt nào|Chưa có giao dịch nào/);

  // Lỗi đọc credits: báo lỗi, không kết luận số dư bằng 0.
  const failed = render(AccountDetailView, viewProps({
    detail: detail({ errors: { credits: { message: 'Máy chủ bận', status: 500 } } }),
  }));
  assert.match(failed, /Ngọc Hân/);
  assert.match(failed, /role="alert"[^>]*>Máy chủ bận/);
  assert.match(failed, /Thử lại/);
  assert.doesNotMatch(failed, /0 \/ 0|đang dùng lượt Free/);

  // Lỗi policy không được trình bày như "owner chưa cấu hình".
  const policyError = render(AccountDetailView, viewProps({
    detail: detail({ policy: null, errors: { policy: { message: 'Không đọc được định mức', status: 500 } } }),
  }));
  assert.match(policyError, /role="alert"[^>]*>Chưa đọc được định mức Pro/);
  assert.doesNotMatch(policyError, /Owner cần cấu hình định mức/);

  // Lỗi profile khi vẫn giữ profile cũ: hiện cảnh báo, vẫn render hồ sơ.
  const profileError = render(AccountDetailView, viewProps({
    detail: detail({ errors: { profile: { message: 'Máy chủ bận', status: 503 } } }),
  }));
  assert.match(profileError, /Chưa tải lại được hồ sơ: Máy chủ bận/);
  assert.match(profileError, /Ngọc Hân/);

  // 404 (không còn hồ sơ) có đường quay lại.
  const missing = render(AccountDetailView, viewProps({
    detail: detail({ account: null, errors: { profile: { message: 'Không tìm thấy tài khoản', status: 404 } } }),
  }));
  assert.match(missing, /Không tìm thấy tài khoản/);
  assert.match(missing, /href="#accounts"/);
  assert.doesNotMatch(missing, /ngochan\.nguyen\.rat\.dai@example\.com/);

  // Rỗng đã đọc thành công mới được nói "chưa có".
  const empty = render(AccountDetailView, viewProps({
    detail: detail({ credits: { ...proCredits, lots: [], transactions: [], purchases: [] }, grants: [], policy }),
  }));
  assert.match(empty, /Chưa có nguồn lượt nào/);
  assert.match(empty, /Chưa có lượt cấp Pro thủ công/);
}));

test('R7: mỗi tab chỉ render đúng khối dữ liệu của nó', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const base = { detail: detail({ credits: proCredits, grants, policy }) };

  const transactions = render(AccountDetailView, viewProps({ ...base, tab: 'transactions' }));
  assert.match(transactions, /Giao dịch gần nhất/);
  assert.match(transactions, /ai/);
  assert.doesNotMatch(transactions, /id="credit-play-title"|Chưa có giao dịch nào/);

  const play = render(AccountDetailView, viewProps({ ...base, tab: 'play' }));
  assert.match(play, /Đối soát Google Play/);
  assert.match(play, /lumo_pro_year/);
  assert.doesNotMatch(play, /id="credit-transactions-title"/);

  const loading = render(AccountDetailView, viewProps({ ...base, tab: 'transactions', detail: detail({ loading: true }) }));
  assert.match(loading, /Đang tải giao dịch/);
  assert.doesNotMatch(loading, /Chưa có giao dịch nào/);

  const failed = render(AccountDetailView, viewProps({ ...base, tab: 'play', detail: detail({ errors: { credits: { message: 'Lỗi đọc', status: 500 } } }) }));
  assert.match(failed, /role="alert"[^>]*>Lỗi đọc/);
  assert.doesNotMatch(failed, /Chưa có giao dịch nào/);
}));

test('đổi tab không làm mất form cấp Pro/lượt (form nằm ngoài panel)', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const props = { detail: detail({ credits: proCredits, grants, policy }) };
  for (const tab of ['pro', 'transactions', 'play']) {
    const html = render(AccountDetailView, viewProps({ ...props, tab }));
    assert.match(html, /name="days"/, tab);
    assert.match(html, /name="entitlementId"/, tab);
    assert.match(html, /id="pro-grant-reason"/, tab);
  }
}));

test('tabs dùng ARIA đúng và di chuyển bằng bàn phím', () => withVite(async (vite) => {
  const { HistoryTabs, nextTabKey } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const keys = ['pro', 'transactions', 'play'];
  assert.equal(nextTabKey(keys, 'pro', 'ArrowRight'), 'transactions');
  assert.equal(nextTabKey(keys, 'play', 'ArrowRight'), 'pro');
  assert.equal(nextTabKey(keys, 'pro', 'ArrowLeft'), 'play');
  assert.equal(nextTabKey(keys, 'transactions', 'Home'), 'pro');
  assert.equal(nextTabKey(keys, 'pro', 'End'), 'play');
  assert.equal(nextTabKey(keys, 'pro', 'Enter'), null);

  const html = render(HistoryTabs, { tabs: keys.map((key) => ({ key, label: key })), active: 'transactions', onChange() {} });
  assert.match(html, /role="tablist"/);
  assert.match(html, /id="account-tab-transactions"[^>]*aria-selected="true"[^>]*aria-controls="account-panel-transactions"[^>]*tabindex="0"/);
  assert.match(html, /id="account-tab-pro"[^>]*aria-selected="false"[^>]*aria-controls="account-panel-pro"[^>]*tabindex="-1"/);

  const picked = [];
  let focused = '';
  globalThis.document = { getElementById: (id) => ({ focus: () => { focused = id; } }) };
  try {
    const tree = HistoryTabs({ tabs: keys.map((key) => ({ key, label: key })), active: 'pro', onChange: (key) => picked.push(key) });
    const firstTab = tree.props.children[0];
    firstTab.props.onKeyDown({ key: 'ArrowRight', preventDefault() {} });
  } finally {
    delete globalThis.document;
  }
  assert.deepEqual(picked, ['transactions']);
  assert.equal(focused, 'account-tab-transactions');
}));

test('canChangeAccountStatus dùng chung cho danh sách và chi tiết', () => {
  const owner = { role: 'owner' };
  const admin = { role: 'admin' };
  const viewer = { role: 'viewer' };
  const user = { id: mobileId, provider: 'google', role: 'user', status: 'active' };
  assert.equal(canChangeAccountStatus(owner, user), true);
  assert.equal(canChangeAccountStatus(admin, user), true);
  assert.equal(canChangeAccountStatus(viewer, user), false);
  assert.equal(canChangeAccountStatus(null, user), false);
  assert.equal(canChangeAccountStatus(owner, { ...user, provider: 'web' }), false);
  assert.equal(canChangeAccountStatus(admin, { ...user, role: 'admin' }), false);
  assert.equal(canChangeAccountStatus(admin, { ...user, webAdminGranted: true }), false);
  assert.equal(canChangeAccountStatus(owner, { ...user, role: 'admin' }), true);
  assert.equal(canChangeAccountStatus({ role: 'owner', userId: mobileId }, user), false);
  assert.equal(canChangeAccountStatus({ role: 'owner', userId: 'other' }, user), true);
  assert.equal(canChangeAccountStatus({ role: 'admin', mustChangePassword: true }, user), false);
});

test('R5: quyền web giữ đúng provider Google + active; nhãn provider thật', () => withVite(async (vite) => {
  const { AccountPermissionPanel, PermissionForm, permissionOptions } = await vite.ssrLoadModule('/src/components/AccountPermissionPanel.jsx');

  // Google + active: cấp được; đã có quyền: reset/thu hồi được.
  assert.deepEqual(permissionOptions({ provider: 'google', email: 'a@b.c', status: 'active' }), { web: false, grant: true, resetPassword: false, revoke: false, role: false });
  assert.deepEqual(permissionOptions({ provider: 'google', email: 'a@b.c', status: 'active', webAdminGranted: true }), { web: false, grant: false, resetPassword: true, revoke: true, role: false });
  // Provider khác Google không được cấp/reset dù active và có email.
  assert.deepEqual(permissionOptions({ provider: 'password', email: 'a@b.c', status: 'active' }), { web: false, grant: false, resetPassword: false, revoke: false, role: false });
  assert.deepEqual(permissionOptions({ provider: 'facebook', email: 'a@b.c', status: 'active' }), { web: false, grant: false, resetPassword: false, revoke: false, role: false });
  // Google bị khóa: không cấp/reset, nhưng vẫn thu hồi được quyền đang có (server cho phép).
  assert.deepEqual(permissionOptions({ provider: 'google', email: 'a@b.c', status: 'blocked', webAdminGranted: true }), { web: false, grant: false, resetPassword: false, revoke: true, role: false });
  assert.deepEqual(permissionOptions({ provider: 'google', email: 'a@b.c', status: 'blocked' }), { web: false, grant: false, resetPassword: false, revoke: false, role: false });
  // Tài khoản web độc lập không bị áp điều kiện Google/active.
  assert.deepEqual(permissionOptions({ provider: 'web', email: 'a@b.c', status: 'blocked' }), { web: true, grant: false, resetPassword: true, revoke: true, role: true });
  // Tài khoản Google không có email thì không cấp được.
  assert.equal(permissionOptions({ provider: 'google', email: '', status: 'active' }).grant, false);

  assert.equal(providerLabel({ provider: 'password' }), 'Email & mật khẩu');
  assert.equal(providerLabel({ provider: 'facebook' }), 'Facebook');
  assert.equal(providerLabel({ provider: 'web' }), 'Chỉ dùng web');
  assert.equal(providerLabel({}), '—');

  const passwordPanel = render(AccountPermissionPanel, { account: { ...mobileAccount, provider: 'password' } });
  assert.doesNotMatch(passwordPanel, /Cấp quyền web admin|Đặt lại mật khẩu|Thu hồi quyền web admin/);
  assert.match(passwordPanel, /Chỉ tài khoản đăng nhập Google mới cấp được quyền web/);

  const blockedGranted = render(AccountPermissionPanel, { account: { ...mobileAccount, status: 'blocked', webAdminGranted: true } });
  assert.match(blockedGranted, /Thu hồi quyền web admin/);
  assert.doesNotMatch(blockedGranted, /Đặt lại mật khẩu|Cấp quyền web admin/);

  const active = render(AccountPermissionPanel, { account: mobileAccount });
  assert.match(active, /Cấp quyền web admin/);
  assert.doesNotMatch(active, /Đặt lại mật khẩu|Thu hồi quyền/);

  const granted = render(AccountPermissionPanel, { account: { ...mobileAccount, webAdminGranted: true, webAdminLoginEmail: 'admin-web@example.com' } });
  assert.match(granted, /Đặt lại mật khẩu/);
  assert.match(granted, /Thu hồi quyền web admin/);
  assert.doesNotMatch(granted, /Cấp quyền web admin/);

  const web = render(AccountPermissionPanel, { account: webAccount });
  assert.match(web, /Đổi vai trò web/);
  assert.match(web, /<option value="viewer"/);
  assert.match(web, /<option value="admin"/);
  assert.match(web, /Đặt lại mật khẩu/);
  assert.match(web, /Thu hồi quyền/);

  const grantForm = render(PermissionForm, { account: mobileAccount, action: 'grant' });
  assert.match(grantForm, /<input[^>]*type="password"/);
  assert.match(grantForm, /<input[^>]*maxLength="512"/);
  assert.match(grantForm, /<input[^>]*required=""/);
  const revokeForm = render(PermissionForm, { account: mobileAccount, action: 'revoke' });
  assert.doesNotMatch(revokeForm, /type="password"/);
  assert.match(revokeForm, /Xác nhận/);
}));

test('form cấp Pro chỉ có 7/30 theo định mức policy, lý do bắt buộc 500 ký tự', () => withVite(async (vite) => {
  const { ProGrantForm } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
  const html = render(ProGrantForm, { account: mobileAccount, policy, revokeGrant: null, onCancelRevoke() {}, onChanged() {} });
  assert.match(html, /name="days"[^>]*value="7"/);
  assert.match(html, /name="days"[^>]*value="30"/);
  assert.match(html, /7 ngày · 70 lượt/);
  assert.match(html, /30 ngày · 300 lượt/);
  assert.match(html, /<textarea[^>]*name="reason"/);
  assert.match(html, /<textarea[^>]*maxLength="500"/);
  assert.match(html, /<textarea[^>]*required=""/);
  assert.doesNotMatch(html, /value="90"|value="365"|1 năm|Cấp vào lượt Free/);

  const pending = render(ProGrantForm, {
    account: mobileAccount, policy, revokeGrant: null, onCancelRevoke() {}, onChanged() {},
    pending: { requestId: 'request-1', days: 30, reason: 'Đã sửa' },
  });
  assert.match(pending, /Thử lại cấp Pro/);
  assert.match(pending, /cùng mã yêu cầu/);
  assert.match(pending, /<textarea[^>]*disabled=""/);
  assert.match(pending, /<input[^>]*checked=""[^>]*value="30"/);
  // R1: pending + policy không đọc được vẫn phải bấm được nút thử lại.
  assert.doesNotMatch(pending, /<button[^>]*type="submit"[^>]*disabled=""/);

  const revoke = render(ProGrantForm, { account: mobileAccount, policy, revokeGrant: grants[0], onCancelRevoke() {}, onChanged() {} });
  assert.match(revoke, /Xác nhận thu hồi/);
  assert.match(revoke, /Hủy thu hồi/);
  assert.match(revoke, /id="pro-grant-reason"/);

  // R6: policy lỗi được báo là lỗi đọc, không phải "chưa cấu hình"; chỉ yêu cầu mới bị khóa.
  const policyFailed = render(ProGrantForm, { account: mobileAccount, policy: null, policyError: { message: 'Không đọc được định mức', status: 500 }, revokeGrant: null, onCancelRevoke() {}, onChanged() {} });
  assert.match(policyFailed, /Chưa đọc được định mức Pro: Không đọc được định mức/);
  assert.doesNotMatch(policyFailed, /Owner cần cấu hình định mức/);
  assert.match(policyFailed, /<button[^>]*type="submit"[^>]*disabled=""/);
}));

test('lịch sử Pro: canRevoke, busy và trạng thái tải/lỗi/rỗng', () => withVite(async (vite) => {
  const { ProGrantHistory } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
  const readOnly = render(ProGrantHistory, { grants, canRevoke: false });
  assert.doesNotMatch(readOnly, /Thu hồi lượt cấp này/);
  assert.match(readOnly, /Đã hết hạn/);
  const busy = render(ProGrantHistory, { grants, busy: true });
  assert.match(busy, /<button[^>]*disabled=""/);
  assert.match(busy, /Thu hồi lượt cấp này/);
  const missingActor = render(ProGrantHistory, { grants: [{ id: 'g', credits: 10, expiresAt: '2099-01-01T00:00:00Z' }] });
  assert.match(missingActor, /Người cấp: —/);
  assert.match(render(ProGrantHistory, { grants: [], state: 'loading' }), /Đang tải lịch sử cấp Pro/);
  assert.match(render(ProGrantHistory, { grants: [], state: 'error', error: { message: 'Lỗi tải' } }), /role="alert"[^>]*>Lỗi tải/);
  assert.match(render(ProGrantHistory, { grants: [], state: 'unknown' }), /Chưa đọc được lịch sử cấp Pro/);
  assert.match(render(ProGrantHistory, { grants: [] }), /Chưa có lượt cấp Pro thủ công/);
}));

test('form cấp lượt: chỉ entitlement còn hiệu lực, preset chỉ điền số, trạng thái đọc rõ ràng', () => withVite(async (vite) => {
  const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
  const html = render(CreditGrantForm, { accountId: mobileId, summary: proCredits.summary, onChanged() {} });
  assert.match(html, /name="entitlementId"/);
  assert.match(html, /value="ent-play"/);
  assert.match(html, /value="ent-manual"/);
  assert.match(html, /google_play/);
  assert.doesNotMatch(html, /Lượt thường Online|free_online|Cấp vào lượt Free/);
  assert.match(html, /\+100/);
  assert.match(html, /\+500/);
  assert.match(html, /\+1000/);
  assert.match(html, /<input[^>]*maxLength="500"/);
  assert.match(html, /<input[^>]*required=""/);
  assert.match(html, /<input[^>]*name="reason"/);

  const noEntitlement = render(CreditGrantForm, { accountId: mobileId, summary: { ...proCredits.summary, entitlements: [] }, onChanged() {} });
  assert.match(noEntitlement, /Chưa có gói Pro còn hiệu lực/);
  assert.match(render(CreditGrantForm, { accountId: mobileId, summary: null, state: 'loading' }), /Đang tải số lượt và danh sách gói/);
  assert.match(render(CreditGrantForm, { accountId: mobileId, summary: null, state: 'error' }), /Chưa đọc được số lượt và danh sách gói/);
  assert.match(render(CreditGrantForm, { accountId: mobileId, summary: null, state: 'unknown' }), /Chưa đọc được số lượt và danh sách gói/);

  // R1: pending + danh sách entitlement rỗng vẫn có nút retry bấm được.
  const pending = render(CreditGrantForm, { accountId: mobileId, summary: { ...proCredits.summary, entitlements: [] }, onChanged() {}, pending: { requestId: 'r', entitlementId: 'ent-play', credits: 200, reason: 'Đền bù' } });
  assert.match(pending, /Thử lại cùng yêu cầu/);
  assert.match(pending, /200 lượt/);
  assert.doesNotMatch(pending, /<button[^>]*type="submit"[^>]*disabled=""/);
}));

test('nguồn lượt hiển thị lots thật, chỉ thu hồi topup khi được phép', () => withVite(async (vite) => {
  const { CreditSources } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
  const html = render(CreditSources, { accountId: mobileId, lots: proCredits.lots, canManage: true, onChanged() {} });
  assert.match(html, /30\/06\/2027/);
  assert.match(html, /22\/12\/2026/);
  assert.match(html, /2,400/);
  assert.match(html, /Thu hồi nguồn này/);
  assert.doesNotMatch(html, /Nhật ký đồng bộ|snapshot|tự động đồng bộ/);
  assert.equal((html.match(/Thu hồi nguồn này/g) || []).length, 1, 'chỉ lot topup được thu hồi');

  const readOnly = render(CreditSources, { accountId: mobileId, lots: proCredits.lots, canManage: false });
  assert.doesNotMatch(readOnly, /Thu hồi nguồn này/);
  const reward = render(CreditSources, { accountId: mobileId, lots: freeCredits.lots, canManage: true });
  assert.match(reward, /Không hết hạn/);
  assert.doesNotMatch(reward, /Thu hồi nguồn này/);

  // R6: khi đọc lại lỗi vẫn giữ lots cũ và báo dữ liệu có thể chưa mới nhất.
  const stale = render(CreditSources, { accountId: mobileId, lots: proCredits.lots, canManage: true, state: 'error', error: { message: 'Lỗi đọc lượt' } });
  assert.match(stale, /role="alert"[^>]*>Lỗi đọc lượt/);
  assert.match(stale, /Dữ liệu bên dưới có thể chưa phải mới nhất/);
  assert.match(stale, /2,400/);
}));

test('lịch sử giao dịch/Google Play chỉ hiện trường API thật và chỉ loại được chọn', () => withVite(async (vite) => {
  const { CreditHistory } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
  const transactions = render(CreditHistory, { transactions: proCredits.transactions });
  assert.match(transactions, /Giao dịch gần nhất/);
  assert.match(transactions, /committed/);
  assert.match(transactions, /pending/);
  assert.doesNotMatch(transactions, /orderId|purchaseToken|69\.000|Thành công|Đối soát Google Play/);

  const play = render(CreditHistory, { purchases: proCredits.purchases });
  assert.match(play, /Đối soát Google Play/);
  assert.match(play, /lumo_pro_year/);
  assert.match(play, /granted/);
  assert.doesNotMatch(play, /token|orderId|price|giá|Giao dịch gần nhất/i);

  assert.match(render(CreditHistory, { transactions: [] }), /Chưa có giao dịch nào/);
}));

test('R2: CreditSources giữ draft thu hồi lot khi đọc lại credits lỗi', () => withVite(async (vite) => {
  const { AccountDetailView } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
  const ui = mount(AccountDetailView, viewProps({ detail: detail({ credits: proCredits, grants, policy }) }));
  let tree = ui.render();
  byText(tree, 'button', 'Thu hồi nguồn này').props.onClick();
  tree = ui.render();
  const reasonInput = nodes(tree).find((node) => node.props?.id === 'revoke-lot-lot-topup');
  assert.ok(reasonInput, 'phải mở form lý do thu hồi');
  reasonInput.props.onChange({ target: { value: 'Thu hồi do cấp nhầm' } });

  // Lần đọc lại credits lỗi, nhưng component giữ draft vẫn phải còn mount.
  const failed = ui.render(viewProps({ detail: detail({ credits: proCredits, grants, policy, errors: { credits: { message: 'Không đọc được lượt', status: 500 } } }) }));
  assert.match(renderToStaticMarkup(failed), /Không đọc được lượt/);
  const kept = nodes(failed).find((node) => node.props?.id === 'revoke-lot-lot-topup');
  assert.ok(kept, 'CreditSources phải còn mounted khi đọc lại lỗi');
  assert.equal(kept.props.value, 'Thu hồi do cấp nhầm', 'draft lý do không được mất');
}));

test('R1: CreditGrantForm retry qua callback thật, cùng requestId sau lỗi 503', async () => {
  const sent = [];
  await withStore((path, options, body) => {
    if (!path.includes('/credit-grants')) return json({ ok: true });
    sent.push(body);
    return sent.length === 1 ? json({ error: 'Mất kết nối' }, 503) : json({ grant: { id: body.requestId } });
  }, async ({ vite, store }) => {
    const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
    const ui = mount(CreditGrantForm, { accountId: mobileId, summary: proCredits.summary });
    const formNode = () => nodes(ui.render()).find((node) => node.type === 'form');
    const submitNode = () => submitOf(ui.render());

    fillCreditDraft(ui, { entitlementId: 'ent-play', credits: '200', reason: 'Đền bù' });
    await formNode().props.onSubmit({ preventDefault() {} });

    assert.ok(store.getState().pendingCreditGrants[mobileId]?.requestId, 'store phải giữ pending để chống cấp trùng');
    // Lỗi mutation không reset draft: các giá trị vẫn còn để người dùng thấy và thử lại.
    assert.equal(nodes(ui.render()).find((node) => node.props?.id === 'credit-amount').props.value, '200');
    assert.equal(nodes(ui.render()).find((node) => node.props?.id === 'credit-reason').props.value, 'Đền bù');
    assert.equal(sent.length, 1);
    assert.equal(submitNode().props.children, 'Thử lại cùng yêu cầu');
    assert.equal(submitNode().props.disabled, false, 'nút retry phải bấm được sau lỗi');

    await formNode().props.onSubmit({ preventDefault() {} });
    assert.equal(sent.length, 2, 'retry phải gửi lại request');
    assert.deepEqual(sent[1], sent[0], 'payload + requestId không đổi');
    assert.equal(store.getState().pendingCreditGrants[mobileId], undefined);
    assert.equal(submitNode().props.children, 'Cấp thêm lượt');
  });
});

test('R1: pending cấp lượt vẫn retry được khi danh sách entitlement rỗng', async () => {
  const sent = [];
  await withStore((path, options, body) => {
    if (!path.includes('/credit-grants')) return json({ ok: true });
    sent.push(body);
    return sent.length === 1 ? json({ error: 'Bận' }, 503) : json({ grant: { id: body.requestId } });
  }, async ({ vite, store }) => {
    const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
    const first = mount(CreditGrantForm, { accountId: mobileId, summary: proCredits.summary });
    fillCreditDraft(first, { entitlementId: 'ent-play', credits: '150', reason: 'Đền bù' });
    await nodes(first.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(sent.length, 1);

    // Gói đã hết hạn nên summary mới rỗng: replay vẫn hợp lệ vì server kiểm tra lot trước.
    const second = mount(CreditGrantForm, { accountId: mobileId, summary: { ...proCredits.summary, entitlements: [] } });
    const submit = submitOf(second.render());
    assert.match(String(submit.props.children), /Thử lại cùng yêu cầu/);
    assert.equal(submit.props.disabled, false, 'pending retry không phụ thuộc entitlement hiện tại');
    await nodes(second.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], sent[0]);
    assert.equal(store.getState().pendingCreditGrants[mobileId], undefined);
  });
});

test('R1: pending cấp Pro vẫn retry được khi policy lỗi hoặc chưa cấu hình', async () => {
  const sent = [];
  let failNext = true;
  await withStore((path, options, body) => {
    if (!path.endsWith('/pro-grants')) return json({ ok: true });
    sent.push(body);
    if (failNext) { failNext = false; return json({ error: 'Bận' }, 503); }
    return json({ grant: { id: body.requestId } });
  }, async ({ vite, store }) => {
    const { ProGrantForm } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');

    for (const policyError of [null, { message: 'Không đọc được định mức', status: 500 }]) {
      // Mỗi vòng: tạo pending bằng một lần gửi thất bại, rồi retry khi policy thiếu/lỗi.
      failNext = true;
      const first = mount(ProGrantForm, { account: mobileAccount, policy, onCancelRevoke() {}, onChanged() {} });
      await nodes(first.render()).find((node) => node.type === 'form').props.onSubmit({
        preventDefault() {},
        currentTarget: { days: { value: '7' }, reason: { value: 'Hỗ trợ' }, reset() {} },
      });
      const pending = store.getState().pendingProGrants[mobileId];
      assert.ok(pending?.requestId, 'store phải giữ pending sau lỗi');

      const ui = mount(ProGrantForm, { account: mobileAccount, policy: null, policyError, onCancelRevoke() {}, onChanged() {} });
      assert.match(String(submitOf(ui.render()).props.children), /Thử lại cấp Pro/);
      assert.equal(submitOf(ui.render()).props.disabled, false, 'pending retry phải bấm được dù thiếu policy');
      await nodes(ui.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
      assert.deepEqual(sent.at(-1), { days: pending.days, reason: pending.reason, requestId: pending.requestId });
      assert.equal(store.getState().pendingProGrants[mobileId], undefined);
    }
    assert.equal(sent.length, 4);
  });
});

test('R1: trang chi tiết vẫn cho retry pending dù entitlements rỗng và không khóa bởi pending', async () => {
  const sent = [];
  let creditsCalls = 0;
  await withStore((path, options, body) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path.endsWith('/credit-grants')) {
      sent.push(body);
      return sent.length === 1 ? json({ error: 'Bận' }, 503) : json({ grant: { id: body.requestId } });
    }
    if (path.endsWith('/credits')) {
      creditsCalls += 1;
      // Lần đọc sau khi lỗi trả về gói đã hết hạn (entitlements rỗng).
      return json(creditsCalls === 1 ? proCredits : { ...proCredits, summary: { ...proCredits.summary, entitlements: [] } });
    }
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 2);

    const creditForm = () => nodes(ui.render()).filter((node) => node.type === 'form')[1];
    fillCreditDraft(ui, { credits: '120', reason: 'Đền bù' });
    await creditForm().props.onSubmit({ preventDefault() {} });
    assert.equal(sent.length, 1);
    assert.ok(store.getState().pendingCreditGrants[mobileId]?.requestId);

    // Trang vẫn render nút retry và nút đó phải bấm được dù summary mới không còn entitlement.
    const retryButton = nodes(ui.render()).find((node) => node.type === 'button' && node.props.children === 'Thử lại cùng yêu cầu');
    assert.ok(retryButton, 'phải thấy nút thử lại ở trang chi tiết');
    assert.equal(retryButton.props.disabled, false, 'pending không được khóa nút thử lại');
    await creditForm().props.onSubmit({ preventDefault() {} });
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], sent[0]);
  });
});

test('R2: mutation khác thành công rồi refresh credits lỗi vẫn giữ draft thu hồi lot', async () => {
  let creditsCalls = 0;
  let failCredits = false;
  await withStore((path, options, body) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path.endsWith('/credit-grants')) return json({ grant: { id: body.requestId } });
    if (path.endsWith('/credits')) {
      creditsCalls += 1;
      return failCredits ? json({ error: 'Không đọc được lượt' }, 500) : json(proCredits);
    }
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 2);

    // Mở draft thu hồi lot topup và nhập lý do.
    byText(ui.render(), 'button', 'Thu hồi nguồn này').props.onClick();
    let tree = ui.render();
    const reasonInput = () => nodes(ui.render()).find((node) => node.props?.id === 'revoke-lot-lot-topup');
    reasonInput().props.onChange({ target: { value: 'Thu hồi do cấp nhầm' } });

    // Một mutation khác (cấp lượt) thành công, rồi lần đọc lại credits lỗi.
    failCredits = true;
    fillCreditDraft(ui, { credits: '50', reason: 'Đền bù' });
    const creditForm = nodes(ui.render()).filter((node) => node.type === 'form')[1];
    await creditForm.props.onSubmit({ preventDefault() {} });
    tree = await settle(ui, 3);

    assert.match(renderToStaticMarkup(tree), /Không đọc được lượt/);
    assert.ok(reasonInput(), 'draft thu hồi lot phải còn sau khi refresh lỗi');
    assert.equal(reasonInput().props.value, 'Thu hồi do cấp nhầm');

    // Đọc lại thành công: draft vẫn còn (component không bị remount).
    failCredits = false;
    const before = creditsCalls;
    await nodes(ui.render()).find((node) => node.props?.children === 'Tải lại dữ liệu').props.onClick();
    tree = await settle(ui, 3);
    assert.ok(creditsCalls > before, 'phải đọc lại credits');
    assert.equal(reasonInput()?.props.value, 'Thu hồi do cấp nhầm');
  });
});

test('R8: wrapper CreditManagement cũng phân biệt đã lưu với lỗi đọc lại', async () => {
  let creditsFail = false;
  await withStore((path, options, body) => {
    if (path.endsWith('/credit-grants')) return json({ grant: { id: body.requestId } });
    if (path.endsWith('/credits')) return creditsFail ? json({ error: 'Không đọc được lượt' }, 500) : json(proCredits);
    return json({ ok: true });
  }, async ({ vite, posts }) => {
    const { default: CreditManagement } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
    const ui = mount(CreditManagement, { accountId: mobileId });
    let tree = await settle(ui, 3);
    assert.match(renderToStaticMarkup(tree), /Còn online/);

    creditsFail = true;
    fillCreditDraft(ui, { credits: '60', reason: 'Đền bù' });
    const form = nodes(ui.render()).find((node) => node.type === 'form');
    await form.props.onSubmit({ preventDefault() {} });
    tree = await settle(ui, 3);
    assert.equal(posts('/credit-grants').length, 1);
    assert.match(renderToStaticMarkup(tree), /Đã lưu thay đổi nhưng chưa tải lại được dữ liệu/);
    const retry = nodes(tree).find((node) => node.type === 'button' && node.props.children === 'Thử lại');
    assert.ok(retry);
    await retry.props.onClick();
    await settle(ui, 3);
    assert.equal(posts('/credit-grants').length, 1, 'retry chỉ đọc lại, không gửi mutation');
  });
});

test('R4: form quyền đã mở nhận busy từ panel (role đang lưu) nên không submit song song', async () => {
  const roleRequest = deferred();
  await withStore((path) => {
    if (path.endsWith('/role')) return roleRequest.promise;
    return json({ ok: true });
  }, async ({ vite, calls }) => {
    const { AccountPermissionPanel } = await vite.ssrLoadModule('/src/components/AccountPermissionPanel.jsx');
    const ui = mount(AccountPermissionPanel, { account: webAccount });
    const byLabel = (text) => nodes(ui.render()).find((node) => node.type === 'button' && node.props.children === text);

    // Mở form reset-password trước nhưng chưa submit.
    byLabel('Đặt lại mật khẩu').props.onClick();
    assert.ok(nodes(ui.render()).find((node) => node.type === 'form'), 'form phải đang mở');
    assert.equal(submitOf(ui.render()).props.disabled, false);

    // Trong lúc form đang mở, đổi role và giữ request chưa xong.
    const select = nodes(ui.render()).find((node) => node.type === 'select');
    const changingRole = select.props.onChange({ target: { value: 'admin' } });

    // Form đã mở phải bị khóa theo, không cho submit song song.
    const locked = submitOf(ui.render());
    assert.equal(locked.props.disabled, true, 'submit của form đã mở phải bị khóa khi panel bận');
    assert.ok(nodes(ui.render()).some((node) => node.props?.children === 'Đang có thao tác quyền khác chạy. Chờ xong rồi xác nhận.'));

    // Bấm submit bằng tay (bỏ qua disabled) cũng không phát sinh mutation thứ hai.
    await nodes(ui.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {}, currentTarget: { password: { value: 'temporary-1' }, reset() {} } });
    assert.equal(calls.filter(([method]) => method === 'POST').length, 1, 'chỉ có POST role, không có POST reset-password');

    roleRequest.resolve(json({ ok: true }));
    await changingRole;
    assert.equal(submitOf(ui.render()).props.disabled, false, 'xong role thì mở khóa lại form đang mở');
    assert.equal(calls.filter(([, path]) => path.endsWith('/reset-password')).length, 0);
  });
});

test('R6: wrapper Pro coi grants rỗng là đã đọc (empty thật, không phải unknown)', async () => {
  await withStore((path) => {
    if (path.endsWith('/pro-grants')) return json({ grants: [] });
    if (path === '/credit-policy') return json(policy);
    if (path.endsWith('/credits')) return json(proCredits);
    return json({ ok: true });
  }, async ({ vite }) => {
    const { ProManagement } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
    const ui = mount(ProManagement, { account: mobileAccount, onClose() {} });
    const html = renderToStaticMarkup(await settle(ui, 3));
    assert.match(html, /Chưa có lượt cấp Pro thủ công/);
    assert.doesNotMatch(html, /Chưa đọc được lịch sử cấp Pro/);
  });
});

test('R6: policy cũ còn dùng được nhưng lỗi đọc lại vẫn hiện và khóa yêu cầu mới', () => withVite(async (vite) => {
  const { ProGrantForm } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
  const html = render(ProGrantForm, {
    account: mobileAccount, policy, policyError: { message: 'Không đọc được định mức', status: 500 },
    revokeGrant: null, onCancelRevoke() {}, onChanged() {},
  });
  // Lỗi đọc policy phải hiện kể cả khi còn policy cũ.
  assert.match(html, /role="alert"[^>]*>Chưa đọc được định mức Pro: Không đọc được định mức/);
  assert.match(html, /Định mức bên trên là dữ liệu cũ/);
  // Counts cũ vẫn hiển thị nhưng nút cấp mới bị khóa.
  assert.match(html, /7 ngày · 70 lượt/);
  assert.match(html, /<button[^>]*type="submit"[^>]*disabled=""/);
  assert.doesNotMatch(html, /Owner cần cấu hình định mức/);

  // Pending vẫn thử lại được dù policy cũ + lỗi đọc lại.
  const pending = render(ProGrantForm, {
    account: mobileAccount, policy, policyError: { message: 'Không đọc được định mức', status: 500 },
    pending: { requestId: 'r1', days: 7, reason: 'Hỗ trợ' }, revokeGrant: null, onCancelRevoke() {}, onChanged() {},
  });
  assert.equal(/<button[^>]*type="submit"[^>]*disabled=""/.test(pending), false, 'pending retry vẫn phải bấm được');
  assert.match(pending, /Chỉ yêu cầu cấp mới bị khóa/);
}));

test('R9: lỗi đọc lại credits giữ nguyên draft form cấp lượt (gói, số lượt, lý do)', () => withVite(async (vite) => {
  const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
  const ui = mount(CreditGrantForm, { accountId: mobileId, summary: proCredits.summary });
  const field = (id) => nodes(ui.render()).find((node) => node.props?.id === id);

  // Soạn draft vào entitlement thứ hai.
  field('credit-entitlement').props.onChange({ target: { value: 'ent-manual' } });
  field('credit-amount').props.onChange({ target: { value: '250' } });
  field('credit-reason').props.onChange({ target: { value: 'Đền bù sự cố' } });

  // Đọc lại lỗi: form phải còn, giữ đủ draft, chỉ thêm cảnh báo.
  const failed = ui.render({ accountId: mobileId, summary: proCredits.summary, state: 'error', error: { message: 'Không đọc được lượt' } });
  const html = renderToStaticMarkup(failed);
  assert.match(html, /Chưa đọc được số lượt và danh sách gói/);
  assert.ok(field('credit-entitlement'), 'select gói phải còn khi lỗi đọc lại');
  assert.equal(field('credit-entitlement').props.value, 'ent-manual');
  assert.equal(field('credit-amount').props.value, '250');
  assert.equal(field('credit-reason').props.value, 'Đền bù sự cố');
  assert.equal(submitOf(failed).props.disabled, true, 'chưa đọc lại được thì không cho gửi yêu cầu mới');

  // Đọc lại thành công: draft vẫn nguyên.
  const recovered = ui.render({ accountId: mobileId, summary: proCredits.summary });
  assert.equal(field('credit-entitlement').props.value, 'ent-manual');
  assert.equal(field('credit-amount').props.value, '250');
  assert.equal(field('credit-reason').props.value, 'Đền bù sự cố');
  assert.equal(submitOf(recovered).props.disabled, false);

  // Gói đang chọn không còn trong danh sách (hết hạn): vẫn hiện đúng gói đó, không mất draft.
  const shrunk = ui.render({ accountId: mobileId, summary: { ...proCredits.summary, entitlements: [proCredits.summary.entitlements[0]] } });
  assert.equal(field('credit-entitlement').props.value, 'ent-manual');
  assert.match(renderToStaticMarkup(shrunk), /không còn trong danh sách hiện tại/);
}));

test('R9: draft form cấp lượt sống qua refresh lỗi của cả trang chi tiết', async () => {
  let failCredits = false;
  await withStore((path) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path.endsWith('/credits')) return failCredits ? json({ error: 'Không đọc được lượt' }, 500) : json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 2);
    // Pro form cũng có field name="reason" nên chọn theo id của form cấp lượt.
    const field = (id) => nodes(ui.render()).find((node) => node.props?.id === id);

    field('credit-entitlement').props.onChange({ target: { value: 'ent-manual' } });
    field('credit-amount').props.onChange({ target: { value: '333' } });
    field('credit-reason').props.onChange({ target: { value: 'Bù lượt lỗi' } });

    failCredits = true;
    await nodes(ui.render()).find((node) => node.props?.children === 'Tải lại dữ liệu').props.onClick();
    await settle(ui, 2);
    assert.match(renderToStaticMarkup(ui.render()), /Không đọc được lượt/);
    assert.equal(field('credit-entitlement').props.value, 'ent-manual');
    assert.equal(field('credit-amount').props.value, '333');
    assert.equal(field('credit-reason').props.value, 'Bù lượt lỗi');

    failCredits = false;
    await nodes(ui.render()).find((node) => node.props?.children === 'Tải lại dữ liệu').props.onClick();
    await settle(ui, 2);
    assert.equal(field('credit-entitlement').props.value, 'ent-manual');
    assert.equal(field('credit-amount').props.value, '333');
    assert.equal(field('credit-reason').props.value, 'Bù lượt lỗi');
  });
});

test('R9: lỗi mutation 4xx xóa pending nhưng vẫn giữ draft để sửa và gửi lại', async () => {
  await withStore((path) => {
    if (path.endsWith('/credit-grants')) return json({ error: 'Dữ liệu không hợp lệ' }, 400);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
    const ui = mount(CreditGrantForm, { accountId: mobileId, summary: proCredits.summary });
    const field = (id) => nodes(ui.render()).find((node) => node.props?.id === id);

    field('credit-entitlement').props.onChange({ target: { value: 'ent-manual' } });
    field('credit-amount').props.onChange({ target: { value: '40' } });
    field('credit-reason').props.onChange({ target: { value: 'Sai định mức' } });
    await nodes(ui.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });

    // 4xx xóa pending theo hợp đồng store, form quay về chế độ nhập mới nhưng phải giữ draft.
    assert.equal(store.getState().pendingCreditGrants[mobileId], undefined);
    assert.match(renderToStaticMarkup(ui.render()), /Dữ liệu không hợp lệ/);
    assert.equal(field('credit-entitlement').props.value, 'ent-manual');
    assert.equal(field('credit-amount').props.value, '40');
    assert.equal(field('credit-reason').props.value, 'Sai định mức');
    assert.equal(submitOf(ui.render()).props.children, 'Cấp thêm lượt');
  });
});

test('R9: form cấp lượt gửi payload từ state, và nhận gói đầu tiên khi summary tới muộn', async () => {
  const sent = [];
  await withStore((path, options, body) => {
    if (path.includes('/credit-grants')) { sent.push(body); return json({ grant: { id: body.requestId } }); }
    return json({ ok: true });
  }, async ({ vite }) => {
    const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');

    // 1) Mount khi chưa có summary (đang tải), sau đó summary mới tới.
    const late = mount(CreditGrantForm, { accountId: mobileId, summary: null, state: 'loading' });
    late.render();
    assert.equal(nodes(late.render()).find((node) => node.type === 'form'), undefined, 'chưa có dữ liệu thì chưa render form');
    const withData = late.render({ accountId: mobileId, summary: proCredits.summary, state: 'ready' });
    assert.equal(nodes(withData).find((node) => node.props?.id === 'credit-entitlement').props.value, 'ent-play', 'gói đầu tiên được chọn khi summary tới muộn');

    fillCreditDraft(late, { credits: '90', reason: 'Đền bù' });
    await nodes(late.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    const first = sent.at(-1);
    assert.deepEqual(
      { entitlementId: first.entitlementId, credits: first.credits, reason: first.reason },
      { entitlementId: 'ent-play', credits: 90, reason: 'Đền bù' },
    );

    // 2) Payload lấy từ state, không đọc DOM: currentTarget rỗng vẫn gửi đúng draft.
    fillCreditDraft(late, { entitlementId: 'ent-manual', credits: '11', reason: 'Lần hai' });
    await nodes(late.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {}, currentTarget: {} });
    const second = sent.at(-1);
    assert.deepEqual(
      { entitlementId: second.entitlementId, credits: second.credits, reason: second.reason },
      { entitlementId: 'ent-manual', credits: 11, reason: 'Lần hai' },
    );
    // Thành công thì draft được xoá để tránh gửi trùng.
    assert.equal(nodes(late.render()).find((node) => node.props?.id === 'credit-amount').props.value, '');
    assert.equal(nodes(late.render()).find((node) => node.props?.id === 'credit-reason').props.value, '');
  });
});

test('R9: gói mặc định được cố định trong draft, refresh đổi thứ tự không đổi ngầm target', async () => {
  const sent = [];
  await withStore((path, options, body) => {
    if (path.includes('/credit-grants')) { sent.push(body); return json({ grant: { id: body.requestId } }); }
    return json({ ok: true });
  }, async ({ vite }) => {
    const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
    // A = ent-play (hạn dài), B = gói mới cấp (hết hạn sớm hơn nên đứng đầu sau refresh).
    const listA = [{ id: 'ent-play', source: 'google_play', expiresAt: '2027-06-30T00:00:00Z' }];
    const reordered = [
      { id: 'ent-manual-new', source: 'manual', expiresAt: '2026-12-22T00:00:00Z' },
      { id: 'ent-play', source: 'google_play', expiresAt: '2027-06-30T00:00:00Z' },
    ];
    const ui = mount(CreditGrantForm, { accountId: mobileId, summary: { ...proCredits.summary, entitlements: listA } });
    const select = () => nodes(ui.render()).find((node) => node.props?.id === 'credit-entitlement');

    // Owner giữ mặc định A, chỉ nhập số lượt + lý do (không chạm select).
    assert.equal(select().props.value, 'ent-play');
    fillCreditDraft(ui, { credits: '250', reason: 'Đền bù khách hàng' });
    assert.equal(select().props.value, 'ent-play', 'nhập amount/reason không được đổi gói đang chọn');

    // Refresh đổi thứ tự: B đứng đầu, A vẫn active.
    ui.render({ accountId: mobileId, summary: { ...proCredits.summary, entitlements: reordered } });
    assert.equal(select().props.value, 'ent-play', 'dropdown phải giữ A, không nhảy sang B');
    assert.equal(nodes(ui.render()).find((node) => node.props?.id === 'credit-amount').props.value, '250');
    assert.equal(nodes(ui.render()).find((node) => node.props?.id === 'credit-reason').props.value, 'Đền bù khách hàng');

    // POST phải nhắm A, không phải B.
    await nodes(ui.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(sent.at(-1).entitlementId, 'ent-play', 'payload không được tự đổi sang gói đứng đầu');
    assert.equal(sent.at(-1).credits, 250);

    // Cùng ca qua refresh lỗi rồi phục hồi với danh sách đã đổi thứ tự.
    const ui2 = mount(CreditGrantForm, { accountId: mobileId, summary: { ...proCredits.summary, entitlements: listA } });
    const select2 = () => nodes(ui2.render()).find((node) => node.props?.id === 'credit-entitlement');
    fillCreditDraft(ui2, { credits: '60', reason: 'Giữ A' });
    ui2.render({ accountId: mobileId, summary: { ...proCredits.summary, entitlements: reordered }, state: 'error', error: { message: 'Không đọc được lượt' } });
    assert.equal(select2().props.value, 'ent-play', 'lỗi đọc lại cũng không được đổi gói');
    assert.equal(submitOf(ui2.render()).props.disabled, true, 'chưa đọc lại được thì chặn yêu cầu mới');
    ui2.render({ accountId: mobileId, summary: { ...proCredits.summary, entitlements: reordered } });
    assert.equal(select2().props.value, 'ent-play');
    await nodes(ui2.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(sent.at(-1).entitlementId, 'ent-play');
  });
});

test('R9: gói đã chọn bị thu hồi/loại khỏi danh sách được giữ hiển thị và chặn yêu cầu mới', async () => {
  const sent = [];
  await withStore((path, options, body) => {
    if (path.includes('/credit-grants')) { sent.push(body); return json({ grant: { id: body.requestId } }); }
    return json({ ok: true });
  }, async ({ vite }) => {
    const { CreditGrantForm } = await vite.ssrLoadModule('/src/components/CreditManagement.jsx');
    const ui = mount(CreditGrantForm, { accountId: mobileId, summary: proCredits.summary });
    const select = () => nodes(ui.render()).find((node) => node.props?.id === 'credit-entitlement');

    // Chủ động chọn gói thứ hai rồi nhập draft.
    select().props.onChange({ target: { value: 'ent-manual' } });
    fillCreditDraft(ui, { credits: '120', reason: 'Giữ gói cũ' });

    // Gói đó biến mất khỏi danh sách (hết hạn/bị thu hồi) nhưng danh sách vẫn còn gói khác.
    const html = renderToStaticMarkup(ui.render({ accountId: mobileId, summary: { ...proCredits.summary, entitlements: [proCredits.summary.entitlements[0]] } }));
    assert.equal(select().props.value, 'ent-manual', 'option đã chọn không được tự đổi sang gói khác');
    assert.match(html, /không còn trong danh sách hiện tại/);
    assert.match(html, /không còn hiệu lực nên chưa cấp được lượt mới/);
    assert.equal(submitOf(ui.render()).props.disabled, true, 'chặn yêu cầu mới khi gói đã chọn không còn hiệu lực');

    // Bấm submit không gửi gì.
    await nodes(ui.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(sent.length, 0, 'không được POST vào gói không còn hiệu lực');
    assert.equal(nodes(ui.render()).find((node) => node.props?.id === 'credit-amount').props.value, '120', 'draft vẫn giữ');

    // Chọn gói còn hiệu lực thì gửi được trở lại.
    select().props.onChange({ target: { value: 'ent-play' } });
    await nodes(ui.render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(sent.at(-1).entitlementId, 'ent-play');
  });
});

test('R10: wrapper Pro đọc lại credits sau khi cấp Pro thành công (không remount)', async () => {
  let creditsCalls = 0;
  await withStore((path, options, body) => {
    if (path.endsWith('/pro-grants')) return (options.method ?? 'GET') === 'POST' ? json({ grant: { id: 'g-new' } }) : json({ grants });
    if (path === '/credit-policy') return json(policy);
    if (path.endsWith('/credits')) {
      creditsCalls += 1;
      // Lần đọc thứ hai (sau khi cấp Pro) đã có entitlement mới.
      return json(creditsCalls === 1 ? { ...proCredits, summary: { ...proCredits.summary, entitlements: [] } } : proCredits);
    }
    return json({ ok: true });
  }, async ({ vite, posts }) => {
    const { ProManagement } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
    const ui = mount(ProManagement, { account: mobileAccount, onClose() {} });
    let tree = await settle(ui, 3);
    assert.equal(creditsCalls, 1);
    assert.match(renderToStaticMarkup(tree), /Chưa có gói Pro còn hiệu lực/);

    const form = nodes(ui.render()).find((node) => node.type === 'form');
    await form.props.onSubmit({ preventDefault() {}, currentTarget: { days: { value: '7' }, reason: { value: 'Hỗ trợ' }, reset() {} } });
    tree = await settle(ui, 4);

    assert.equal(posts('/pro-grants').length, 1, 'chỉ một mutation Pro');
    assert.equal(creditsCalls, 2, 'phải đọc lại credits sau khi cấp Pro');
    const html = renderToStaticMarkup(tree);
    assert.doesNotMatch(html, /Chưa có gói Pro còn hiệu lực/);
    assert.match(html, /name="entitlementId"/);
  });
});

test('R10: draft form cấp lượt không mất khi wrapper đọc lại credits sau mutation Pro', async () => {
  let creditsCalls = 0;
  await withStore((path, options) => {
    if (path.endsWith('/pro-grants')) return (options.method ?? 'GET') === 'POST' ? json({ grant: { id: 'g-new' } }) : json({ grants });
    if (path === '/credit-policy') return json(policy);
    if (path.endsWith('/credits')) { creditsCalls += 1; return json(proCredits); }
    return json({ ok: true });
  }, async ({ vite }) => {
    const { ProManagement } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
    const ui = mount(ProManagement, { account: mobileAccount, onClose() {} });
    await settle(ui, 3);
    const field = (id) => nodes(ui.render()).find((node) => node.props?.id === id);

    field('credit-entitlement').props.onChange({ target: { value: 'ent-manual' } });
    field('credit-amount').props.onChange({ target: { value: '77' } });
    field('credit-reason').props.onChange({ target: { value: 'Giữ draft' } });

    const proForm = nodes(ui.render()).find((node) => node.type === 'form');
    await proForm.props.onSubmit({ preventDefault() {}, currentTarget: { days: { value: '7' }, reason: { value: 'Hỗ trợ' }, reset() {} } });
    await settle(ui, 4);

    assert.equal(creditsCalls, 2, 'credits phải đọc lại');
    assert.equal(field('credit-entitlement').props.value, 'ent-manual', 'draft gói phải giữ');
    assert.equal(field('credit-amount').props.value, '77');
    assert.equal(field('credit-reason').props.value, 'Giữ draft');
  });
  // Harness không mô phỏng remount theo key, nên chặn bằng source assertion:
  // CreditManagement phải nhận revision qua prop (effect đọc lại), không được key theo revision.
  const source = readFileSync(new URL('./components/ProManagement.jsx', import.meta.url), 'utf8');
  assert.match(source, /<CreditManagement accountId=\{account\.id\} revision=\{creditsRevision\}/);
  assert.doesNotMatch(source, /<CreditManagement[^>]*key=/);
});

test('R10: wrapper Pro đọc lại credits sau khi thu hồi Pro thành công', async () => {
  let creditsCalls = 0;
  await withStore((path, options) => {
    if (path.includes('/revoke')) return json({ grant: { id: 'grant-active', revokedAt: '2026-12-15T03:00:00Z' } });
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    if (path.endsWith('/credits')) { creditsCalls += 1; return json(proCredits); }
    return json({ ok: true });
  }, async ({ vite, posts }) => {
    const { ProManagement } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
    const ui = mount(ProManagement, { account: mobileAccount, onClose() {} });
    await settle(ui, 3);
    assert.equal(creditsCalls, 1);

    byText(ui.render(), 'button', 'Thu hồi lượt cấp này').props.onClick();
    const form = nodes(ui.render()).find((node) => node.type === 'form');
    await form.props.onSubmit({ preventDefault() {}, currentTarget: { reason: { value: 'Cấp nhầm' }, reset() {} } });
    await settle(ui, 4);

    assert.equal(posts('/revoke').length, 1);
    assert.equal(creditsCalls, 2, 'phải đọc lại credits sau khi thu hồi Pro');
  });
});

test('R3: trong lúc thu hồi grant A, lịch sử bị khóa nên không đổi được sang grant B', async () => {
  const revoke = deferred();
  await withStore((path) => {
    if (path.endsWith('/pro-grants/grant-active/revoke')) return revoke.promise;
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store, posts }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 2);

    const historyButtons = () => nodes(ui.render()).filter((node) => node.type === 'button' && node.props.children === 'Thu hồi lượt cấp này');
    assert.equal(historyButtons().length, 1, 'chỉ grant còn hạn có nút thu hồi');
    historyButtons()[0].props.onClick();
    assert.match(renderToStaticMarkup(ui.render()), /Xác nhận thu hồi/);

    const form = nodes(ui.render()).find((node) => node.type === 'form');
    const submitting = form.props.onSubmit({ preventDefault() {}, currentTarget: { reason: { value: 'Cấp nhầm' }, reset() {} } });
    const during = historyButtons();
    assert.ok(during.length >= 1);
    assert.ok(during.every((button) => button.props.disabled === true), 'mọi nút chọn grant phải bị khóa trong lúc thu hồi');
    // Bấm nút bị khóa không đổi được selection.
    during[0].props.onClick();
    assert.match(renderToStaticMarkup(ui.render()), /Xác nhận thu hồi/);

    revoke.resolve(json({ grant: { id: 'grant-active' } }));
    await submitting;
    assert.equal(posts('/revoke').length, 1);
  });
});

test('R4: panel quyền khóa action/role trong lúc form đang lưu', async () => {
  const reset = deferred();
  await withStore((path) => {
    if (path.endsWith('/reset-password')) return reset.promise;
    return json({ ok: true });
  }, async ({ vite, posts }) => {
    const { AccountPermissionPanel } = await vite.ssrLoadModule('/src/components/AccountPermissionPanel.jsx');
    const granted = { ...mobileAccount, webAdminGranted: true, webAdminLoginEmail: 'admin-web@example.com' };
    const ui = mount(AccountPermissionPanel, { account: granted });
    const actionButton = (text) => nodes(ui.render()).find((node) => node.type === 'button' && node.props.children === text);

    actionButton('Đặt lại mật khẩu').props.onClick();
    const form = nodes(ui.render()).find((node) => node.type === 'form');
    const submitting = form.props.onSubmit({ preventDefault() {}, currentTarget: { password: { value: 'temporary-1' }, reset() {} } });

    const during = ui.render();
    assert.equal(actionButton('Thu hồi quyền web admin').props.disabled, true);
    assert.equal(actionButton('Đặt lại mật khẩu').props.disabled, true);
    assert.match(renderToStaticMarkup(during), /Đặt lại mật khẩu:/, 'không được đổi action khi đang gửi');
    // Bấm action khác trong lúc busy không được thay form đang gửi.
    actionButton('Thu hồi quyền web admin').props.onClick();
    assert.match(renderToStaticMarkup(ui.render()), /Đặt lại mật khẩu:/);

    reset.resolve(json({ ok: true }));
    await submitting;
    assert.equal(nodes(ui.render()).find((node) => node.type === 'form'), undefined, 'thành công thì đóng form');
    assert.equal(posts('/reset-password').length, 1);
  });
});

test('R4: đổi vai trò web cũng bị khóa trong lúc đang lưu role', async () => {
  const deferredRole = deferred();
  await withStore(() => deferredRole.promise, async ({ vite, posts }) => {
    const { AccountPermissionPanel } = await vite.ssrLoadModule('/src/components/AccountPermissionPanel.jsx');
    const ui = mount(AccountPermissionPanel, { account: webAccount });
    const select = () => nodes(ui.render()).find((node) => node.type === 'select');

    const submitting = select().props.onChange({ target: { value: 'admin' } });
    assert.equal(select().props.disabled, true);
    assert.equal(nodes(ui.render()).find((node) => node.type === 'button' && node.props.children === 'Thu hồi quyền').props.disabled, true);
    // Đổi role lần nữa trong lúc busy bị bỏ qua.
    select().props.onChange({ target: { value: 'viewer' } });
    deferredRole.resolve(json({ ok: true }));
    await submitting;
    assert.equal(select().props.disabled, false);
    assert.equal(posts('/role').length, 1);
  });
});

test('R8: wrapper ProManagement báo đã lưu khi đọc lại lỗi, retry chỉ gửi GET', async () => {
  let grantsFail = false;
  await withStore((path, options) => {
    // GET lịch sử mới chịu lỗi; POST cấp Pro vẫn thành công để kiểm luồng saved/read-failure.
    if (path.endsWith('/pro-grants')) {
      if ((options.method ?? 'GET') !== 'GET') return json({ grant: { id: 'g-new' } });
      return grantsFail ? json({ error: 'Không đọc được lịch sử' }, 500) : json({ grants });
    }
    if (path === '/credit-policy') return json(policy);
    if (path.endsWith('/credits')) return json(proCredits);
    return json({ ok: true });
  }, async ({ vite, calls, posts }) => {
    const { ProManagement } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
    const ui = mount(ProManagement, { account: mobileAccount, onClose() {} });
    let tree = await settle(ui, 3);
    assert.match(renderToStaticMarkup(tree), /Lịch sử cấp Pro/);
    assert.match(renderToStaticMarkup(tree), /Người cấp: owner@example.com/);

    grantsFail = true;
    const form = nodes(ui.render()).find((node) => node.type === 'form');
    await form.props.onSubmit({ preventDefault() {}, currentTarget: { days: { value: '7' }, reason: { value: 'Hỗ trợ' }, reset() {} } });
    tree = await settle(ui, 3);
    const html = renderToStaticMarkup(tree);

    assert.equal(posts('/pro-grants').length, 1, 'chỉ một mutation, không gửi lại');
    assert.match(html, /Đã lưu thay đổi nhưng chưa tải lại được dữ liệu/);

    const getsBeforeRetry = calls.filter(([method]) => method === 'GET').length;
    const retry = nodes(tree).find((node) => node.type === 'button' && node.props.children === 'Thử lại');
    assert.ok(retry, 'phải có nút Thử lại');
    await retry.props.onClick();
    await settle(ui, 3);
    assert.ok(calls.filter(([method]) => method === 'GET').length > getsBeforeRetry, 'retry phải đọc lại');
    assert.equal(posts('/pro-grants').length, 1, 'retry không gửi mutation');
  });
});

test('R6: khóa tài khoản thành công nhưng đọc lại profile lỗi vẫn báo đã lưu', async () => {
  let profileFail = false;
  await withStore((path) => {
    if (path.endsWith('/block')) return json({ ok: true });
    if (path === `/users/${mobileId}`) return profileFail ? json({ error: 'Không đọc được hồ sơ' }, 503) : json({ account: mobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, posts }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    let tree = await settle(ui, 2);

    const statusButton = nodes(tree).find((node) => node.type === 'button' && node.props.children === 'Khóa tài khoản');
    assert.ok(statusButton, 'owner mobile phải có nút khóa');
    profileFail = true;
    globalThis.window = { confirm: () => true };
    try {
      await statusButton.props.onClick();
    } finally {
      delete globalThis.window;
    }
    tree = await settle(ui, 3);
    const html = renderToStaticMarkup(tree);
    assert.equal(posts('/block').length, 1);
    assert.match(html, /Đã lưu thay đổi nhưng chưa tải lại được dữ liệu/);
    assert.match(html, /Chưa tải lại được hồ sơ: Không đọc được hồ sơ/);
  });
});

test('trang chi tiết focus tiêu đề/form thu hồi và dọn state khi rời trang', () => {
  // Repo không có jsdom nên hành vi focus/cleanup chỉ kiểm tra bằng source; đã ghi rõ trong report.
  const source = readFileSync(new URL('./pages/AccountDetailPage.jsx', import.meta.url), 'utf8');
  assert.match(source, /useEffect\(\(\) => \{ title\.current\?\.focus\(\); \}, \[accountId\]\)/);
  assert.match(source, /getElementById\('pro-grant-reason'\)/);
  assert.match(source, /clearAccountDetail/);
});

// ---------------------------------------------------------------------------
// Task 4: tích hợp route #accounts/<id> và danh sách gọn
// ---------------------------------------------------------------------------

// Stub window: App đọc location.hash và đăng ký hashchange; navigate() mô phỏng Back/Forward.
function hashStub(hash) {
  const listeners = [];
  globalThis.window = {
    location: { hash },
    addEventListener(type, listener) { if (type === 'hashchange') listeners.push(listener); },
    removeEventListener(type, listener) {
      if (type !== 'hashchange') return;
      const index = listeners.indexOf(listener);
      if (index > -1) listeners.splice(index, 1);
    },
  };
  return {
    active: () => listeners.length,
    navigate(next) {
      globalThis.window.location.hash = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

const textOf = (node) => {
  const flat = (child) => {
    if (Array.isArray(child)) return child.flatMap(flat);
    if (child && typeof child === 'object') return flat(child.props?.children);
    return [child];
  };
  return flat(node.props?.children).filter((item) => typeof item === 'string').join(' ').trim();
};
const buttonWithText = (tree, text) => nodes(tree).find((node) => node.type === 'button' && textOf(node).includes(text));

const listAccount = (extra = {}) => ({
  id: mobileId, provider: 'google', email: 'mobile.user@example.com', name: 'Mobile User', role: 'user',
  status: 'active', plan: 'pro', proExpiresAt: '2027-06-30T00:00:00Z', usageCount: 12, dailyLimit: 300,
  lastLoginAt: '2026-12-12T02:57:00Z', ...extra,
});

// Handler cho trang chi tiết owner đầy đủ: profile + credits + grants + policy.
const detailApi = (path) => {
  if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
  if (path === `/users/${mobileId}/credits`) return json(proCredits);
  if (path === `/users/${mobileId}/pro-grants`) return json({ grants });
  if (path === '/credit-policy') return json(policy);
  return json({ ok: true });
};

test('Task4: App chọn danh sách, chi tiết và báo route không hợp lệ theo hash', async () => {
  await withStore(detailApi, async ({ vite, store }) => {
    const { App } = await vite.ssrLoadModule('/src/App.jsx');
    store.setState({ checking: false });
    try {
      hashStub('#accounts');
      const list = renderToStaticMarkup(await settle(mount(App, {}), 2));
      assert.match(list, /<main[^>]*id="accounts"/);
      assert.match(list, /<h1[^>]*>Quản lý Tài khoản<\/h1>/);
      assert.doesNotMatch(list, /Chi tiết Tài khoản/);

      hashStub(`#accounts/${mobileId}`);
      const detail = renderToStaticMarkup(await settle(mount(App, {}), 3));
      assert.match(detail, /<main[^>]*id="accounts"/, 'sidebar vẫn active mục Tài khoản');
      assert.match(detail, /href="#accounts" aria-current="page"/);
      assert.match(detail, /<h1[^>]*>Chi tiết Tài khoản/);
      assert.match(detail, /ngochan\.nguyen\.rat\.dai@example\.com/);
      assert.match(detail, /Quay lại Quản lý Tài khoản/);

      hashStub('#accounts/khong-phai-object-id');
      const invalid = renderToStaticMarkup(await settle(mount(App, {}), 2));
      assert.match(invalid, /role="alert"/);
      assert.match(invalid, /không hợp lệ/i);
      assert.match(invalid, /href="#accounts"/);
      assert.doesNotMatch(invalid, /Chi tiết Tài khoản|ngochan\.nguyen\.rat\.dai/);

      // Trang chi tiết phải remount theo phiên + ID (harness không mô phỏng key nên kiểm bằng source):
      // đổi tài khoản/phải đổi key để tab, draft và notice cũ không đi theo.
      const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
      assert.match(source, /<AccountDetailPage key=\{`\$\{session\.username\}:\$\{session\.role\}:\$\{route\.accountId\}`\}/);
    } finally {
      delete globalThis.window;
    }
  });
});

test('Task4: App giữ ưu tiên đăng nhập/đổi mật khẩu, role gate models-quotas và giữ nguyên hash', async () => {
  await withStore(() => json({ ok: true }), async ({ vite, store }) => {
    const { App } = await vite.ssrLoadModule('/src/App.jsx');
    const signed = store.getState().session;
    try {
      // Chưa đăng nhập: vẫn là màn hình đăng nhập, không đổi hash để sau khi vào vẫn mở đúng chi tiết.
      hashStub(`#accounts/${mobileId}`);
      store.setState({ session: null, checking: false });
      await settle(mount(App, {}), 2);
      assert.equal(globalThis.window.location.hash, `#accounts/${mobileId}`, 'không được đổi hash khi chưa đăng nhập');
      assert.match(renderToStaticMarkup(mount(App, {}).render()), /Đăng nhập quản trị/);

      // Đăng nhập xong giữ nguyên hash và mở đúng chi tiết.
      store.setState({ session: signed, checking: false });
      assert.match(renderToStaticMarkup(await settle(mount(App, {}), 3)), /<h1[^>]*>Chi tiết Tài khoản/);

      // Đổi mật khẩu tạm ưu tiên hơn route chi tiết.
      store.setState({ session: { ...signed, mustChangePassword: true }, checking: false });
      assert.match(renderToStaticMarkup(mount(App, {}).render()), /Đổi mật khẩu tạm/);

      // Viewer không mở được trang cấu hình, quay về danh sách tài khoản.
      store.setState({ session: { ...signed, role: 'viewer' }, checking: false });
      hashStub('#models');
      const viewerModels = renderToStaticMarkup(mount(App, {}).render());
      assert.match(viewerModels, /<main[^>]*id="accounts"/);
      assert.doesNotMatch(viewerModels, /<main[^>]*id="models"/);

      // Owner mở được Model AI.
      store.setState({ session: signed, checking: false });
      const ownerModels = renderToStaticMarkup(mount(App, {}).render());
      assert.match(ownerModels, /<main[^>]*id="models"/);
    } finally {
      delete globalThis.window;
    }
  });
});

test('Task4: hashchange Back/Forward mở chi tiết rồi quay lại danh sách vẫn giữ bộ lọc', async () => {
  await withStore(detailApi, async ({ vite, store }) => {
    const { App } = await vite.ssrLoadModule('/src/App.jsx');
    store.setState({ checking: false });
    try {
      await store.getState().update('query', 'lan');
      await store.getState().update('role', 'admin');
      await store.getState().update('pageSize', 25);
      const filters = store.getState().filters;

      const nav = hashStub('#accounts');
      const ui = mount(App, {});
      assert.match(renderToStaticMarkup(await settle(ui, 2)), /<h1[^>]*>Quản lý Tài khoản/);
      assert.equal(nav.active(), 1, 'App phải đăng ký đúng một listener hashchange');

      nav.navigate(`#accounts/${mobileId}`);
      assert.match(renderToStaticMarkup(await settle(ui, 3)), /<h1[^>]*>Chi tiết Tài khoản/);

      nav.navigate('#accounts');
      const back = renderToStaticMarkup(await settle(ui, 2));
      assert.match(back, /<h1[^>]*>Quản lý Tài khoản/);
      assert.doesNotMatch(back, /Chi tiết Tài khoản/);
      assert.match(back, /value="lan"/);
      assert.match(back, /<option value="admin" selected="">/);
      assert.match(back, /<option value="25" selected="">25<\/option>/);
      assert.deepEqual(store.getState().filters, filters, 'bộ lọc/trang phải giữ nguyên sau khi quay lại');
      ui.unmount();
      assert.equal(nav.active(), 0, 'rời app phải gỡ listener hashchange');
    } finally {
      delete globalThis.window;
    }
  });
});

test('Task4: chi tiết tải theo ID ngoài trang danh sách và bỏ response của ID trước', async () => {
  const slowProfile = deferred();
  await withStore((path) => {
    if (path === `/users/${mobileId}`) return slowProfile.promise;
    if (path === `/users/${webId}`) return json({ account: webAccount });
    return json({ ok: true });
  }, async ({ vite, store, calls }) => {
    const { App } = await vite.ssrLoadModule('/src/App.jsx');
    store.setState({ checking: false });
    try {
      const nav = hashStub(`#accounts/${mobileId}`);
      const ui = mount(App, {});
      await settle(ui, 1);
      assert.ok(calls.some(([, path]) => path === `/users/${mobileId}`), 'phải gọi API hồ sơ theo ID, không lọc danh sách');

      nav.navigate(`#accounts/${webId}`);
      await settle(ui, 3);
      slowProfile.resolve(json({ account: mobileAccount }));
      await settle(ui, 3);
      const html = renderToStaticMarkup(ui.render());
      assert.match(html, /web\.owner@example\.com/);
      assert.doesNotMatch(html, /ngochan\.nguyen\.rat\.dai@example\.com/, 'response của ID cũ không được ghi đè');
    } finally {
      delete globalThis.window;
    }
  });
});

test('Task4: khóa nhanh ở danh sách dùng chung canChangeAccountStatus và confirm như cũ', async () => {
  const posts = [];
  await withStore((path) => {
    if (path.endsWith('/block') || path.endsWith('/unblock')) { posts.push(path); return json({ ok: true }); }
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountsPage } = await vite.ssrLoadModule('/src/pages/AccountsPage.jsx');
    const { canChangeAccountStatus } = await vite.ssrLoadModule('/src/utils/accounts.mjs');
    let allow = false;
    globalThis.window = { confirm: () => allow };
    try {
      const owner = { username: 'owner@example.com', role: 'owner', token: 'owner-token', userId: 'owner-1' };
      const admin = { username: 'admin@example.com', role: 'admin', token: 'admin-token', userId: 'admin-1' };
      const viewer = { username: 'viewer@example.com', role: 'viewer', token: 'viewer-token', userId: 'viewer-1' };
      const normal = listAccount();
      const otherAdmin = listAccount({ id: '507f1f77bcf86cd799439099', email: 'other.admin@example.com', name: 'Other Admin', role: 'admin' });
      const self = listAccount({ id: 'owner-1', email: 'owner@example.com', name: 'Owner' });
      const web = { id: webId, provider: 'web', email: 'web.owner@example.com', role: 'user', webAdminRole: 'viewer', status: 'active', lastLoginAt: null };
      const open = (session, account) => {
        store.setState({ session, loading: false, listError: '', result: { rows: [account], total: 1, page: 1, pageCount: 1, start: 0 } });
        return mount(AccountsPage, {});
      };

      // Nút khóa chỉ render khi predicate dùng chung cho phép (owner/admin/viewer/web/self/privileged).
      for (const [session, account] of [[owner, normal], [owner, otherAdmin], [owner, self], [owner, web], [admin, normal], [admin, otherAdmin], [viewer, normal], [admin, web]]) {
        const html = renderToStaticMarkup(open(session, account).render());
        assert.equal(/Khóa|Mở khóa/.test(html), canChangeAccountStatus(session, account), `${session.role}/${account.provider}/${account.role}/${account.id}`);
      }

      // Từ chối confirm thì không gửi yêu cầu.
      allow = false;
      let ui = open(owner, normal);
      await buttonWithText(ui.render(), 'Khóa').props.onClick();
      assert.deepEqual(posts, []);

      // Đồng ý confirm thì gửi đúng một lần POST block.
      allow = true;
      ui = open(owner, normal);
      await buttonWithText(ui.render(), 'Khóa').props.onClick();
      assert.deepEqual(posts, [`/users/${mobileId}/block`]);

      // Tài khoản đang bị khóa thì mở khóa qua endpoint unblock.
      posts.length = 0;
      ui = open(owner, { ...normal, status: 'blocked' });
      await buttonWithText(ui.render(), 'Mở khóa').props.onClick();
      assert.deepEqual(posts, [`/users/${mobileId}/unblock`]);

      // Danh sách gọn: bỏ checkbox/bulk/placeholder không có chức năng, giữ lọc và nút tạo tài khoản web.
      const html = renderToStaticMarkup(open(owner, normal).render());
      assert.doesNotMatch(html, /type="checkbox"|Khóa hàng loạt|Bộ lọc nâng cao|Xuất CSV/);
      assert.match(html, /Lượt dùng trong ngày/);
      assert.match(html, /Hạn Pro/);
      assert.match(html, /Thêm tài khoản/);

      // Không có DOM thật để bấm vào nút đã bị ẩn, nên phần "handler cũng phải tự chặn"
      // được giữ bằng source assertion (predicate dùng chung, không tự viết lại điều kiện).
      const source = readFileSync(new URL('./pages/AccountsPage.jsx', import.meta.url), 'utf8');
      assert.match(source, /if \(changing \|\| !canChangeAccountStatus\(session, account\)\) return;/);
      assert.match(source, /import \{ canChangeAccountStatus/);
    } finally {
      delete globalThis.window;
    }
  });
});

test('Task4: mutation ở trang chi tiết đọc lại danh sách và giữ bộ lọc', async () => {
  await withStore((path) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store, calls }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    await store.getState().update('role', 'admin');
    await store.getState().update('pageSize', 10);
    const filters = store.getState().filters;

    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 2);
    const listBefore = calls.filter(([method, path]) => method === 'GET' && path.startsWith('/users?')).length;

    const form = nodes(ui.render()).find((node) => node.type === 'form');
    await form.props.onSubmit({ preventDefault() {}, currentTarget: { days: { value: '7' }, reason: { value: 'Hỗ trợ' }, reset() {} } });
    await settle(ui, 4);

    const listAfter = calls.filter(([method, path]) => method === 'GET' && path.startsWith('/users?')).length;
    assert.ok(listAfter > listBefore, 'mutation phải đọc lại danh sách');
    assert.deepEqual(store.getState().filters, filters, 'bộ lọc/trang không bị reset');
  });
});

test('Task4: danh sách co lại sau mutation thì kẹp trang, không reset bộ lọc', async () => {
  // Cơ chế store mà trang chi tiết dùng lại sau mutation: ownerMutation → load() → goToPage(pageCount).
  let total = 25;
  const { createAdminStore } = await import('./store/adminStore.mjs');
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const store = createAdminStore(async (url) => {
    const { pathname, searchParams } = new URL(String(url));
    if (pathname.endsWith('/login')) return json({ username: 'owner@example.com', role: 'owner', token: 'owner-token' });
    if (pathname.endsWith('/users')) {
      const page = Number(searchParams.get('page')) || 1;
      return json({ items: [{ id: 'list-1' }], total, page, limit: 10 });
    }
    return json({ ok: true });
  }, 0, apiUrl, storage);
  await store.getState().login('owner@example.com', 'password');
  await store.getState().update('role', 'admin');
  await store.getState().goToPage(3);
  assert.equal(store.getState().filters.page, 3);
  assert.equal(store.getState().result.pageCount, 3);

  total = 5;
  await store.getState().load();
  assert.equal(store.getState().filters.page, 1, 'trang vượt tổng mới được kẹp về trang cuối có dữ liệu');
  assert.equal(store.getState().filters.role, 'admin', 'bộ lọc giữ nguyên khi kẹp trang');
  assert.equal(store.getState().filters.pageSize, 10);
});

// ---------------------------------------------------------------------------
// Task4 fix1 (R1): callback của instance đã rời không được tải lại/ghi đè trang mới
// ---------------------------------------------------------------------------

const otherMobileId = '507f1f77bcf86cd799439099';
const otherMobileAccount = {
  id: otherMobileId, email: 'b.account@example.com', name: 'Tài khoản B', provider: 'google',
  role: 'user', status: 'active', plan: 'free', dailyLimit: 300, usageCount: 1,
  createdAt: '2026-02-02T03:00:00Z', lastLoginAt: null,
};

test('Task4-fix1 R1: POST của A trả muộn sau khi rời A không tải lại A khi đang xem B', async () => {
  const slowGrant = deferred();
  await withStore((path, options) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path === `/users/${otherMobileId}`) return json({ account: otherMobileAccount });
    if (path === `/users/${mobileId}/credits` || path === `/users/${otherMobileId}/credits`) return json(proCredits);
    if (path === `/users/${mobileId}/pro-grants`) {
      return (options.method ?? 'GET') === 'POST' ? slowGrant.promise : json({ grants });
    }
    if (path === `/users/${otherMobileId}/pro-grants`) return json({ grants: [] });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store, calls }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const pageA = mount(AccountDetailPage, { accountId: mobileId });
    await settle(pageA, 2);
    assert.match(renderToStaticMarkup(pageA.render()), /ngochan\.nguyen\.rat\.dai@example\.com/);

    // Gửi cấp Pro ở A và giữ POST chưa trả, y như owner bấm rồi điều hướng ngay.
    const formA = nodes(pageA.render()).find((node) => node.type === 'form');
    const submitting = formA.props.onSubmit({ preventDefault() {}, currentTarget: { days: { value: '7' }, reason: { value: 'Hỗ trợ' }, reset() {} } });

    // Rời A: cleanup thật của trang chạy (vô hiệu hóa callback + xóa detail đang thuộc A).
    pageA.unmount();
    assert.equal(store.getState().accountDetail.account, null);

    const pageB = mount(AccountDetailPage, { accountId: otherMobileId });
    await settle(pageB, 3);
    assert.equal(store.getState().accountDetail.account.id, otherMobileId);
    assert.equal(store.getState().accountDetail.id, otherMobileId);
    assert.match(renderToStaticMarkup(pageB.render()), /b\.account@example\.com/);
    const callsBeforeResolve = calls.length;

    // POST của A giờ mới trả thành công: callback onChanged của A phải im lặng.
    slowGrant.resolve(json({ grant: { id: 'grant-late' } }));
    await submitting;
    await settle(pageB, 3);

    const after = calls.slice(callsBeforeResolve);
    assert.deepEqual(
      after.filter(([method, path]) => method === 'GET' && path === `/users/${mobileId}`),
      [],
      'không được phát sinh lượt tải A mới sau khi đã rời A',
    );
    const state = store.getState().accountDetail;
    assert.equal(state.id, otherMobileId, 'detail vẫn thuộc B');
    assert.equal(state.account.id, otherMobileId);
    assert.equal(state.account.email, 'b.account@example.com');
    const html = renderToStaticMarkup(pageB.render());
    assert.match(html, /b\.account@example\.com/);
    assert.doesNotMatch(html, /ngochan\.nguyen\.rat\.dai@example\.com/);
    assert.doesNotMatch(html, /Đã cập nhật dữ liệu mới nhất/, 'không được ghi notice của A lên trang B');
  });
});

test('Task4-fix1 R1: callback của A không phục hồi detail sau khi đã rời trang (về danh sách)', async () => {
  const slowGrant = deferred();
  await withStore((path, options) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path === `/users/${mobileId}/pro-grants`) {
      return (options.method ?? 'GET') === 'POST' ? slowGrant.promise : json({ grants });
    }
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store, calls }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 2);

    const formA = nodes(ui.render()).find((node) => node.type === 'form');
    const submitting = formA.props.onSubmit({ preventDefault() {}, currentTarget: { days: { value: '7' }, reason: { value: 'Hỗ trợ' }, reset() {} } });

    // Về danh sách = trang chi tiết unmount, cleanup chạy (harness không tự chạy cleanup khi đổi
    // route, nên gọi rõ ràng như repro trong review).
    ui.unmount();
    assert.equal(store.getState().accountDetail.account, null);
    const callsBeforeResolve = calls.length;

    slowGrant.resolve(json({ grant: { id: 'grant-late' } }));
    await submitting;
    await settle(ui, 2);

    const after = calls.slice(callsBeforeResolve);
    assert.deepEqual(
      after.filter(([, path]) => path === `/users/${mobileId}`),
      [],
      'callback cũ không được gọi lại API chi tiết sau khi đã rời trang',
    );
    assert.equal(store.getState().accountDetail.account, null, 'detail đã cleanup không được phục hồi');
    assert.equal(store.getState().accountDetail.id, null);
    assert.doesNotMatch(renderToStaticMarkup(ui.render()), /Đã cập nhật dữ liệu mới nhất/);
  });
});

test('Task4-fix1 R1: thay session cùng username thì callback cũ không ghi notice/đọc lại', async () => {
  let profileCalls = 0;
  const slowProfile = deferred();
  await withStore((path) => {
    if (path === `/users/${mobileId}`) {
      profileCalls += 1;
      return profileCalls === 1 ? json({ account: mobileAccount }) : slowProfile.promise;
    }
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 2);
    const firstSession = store.getState().session;

    // Chụp callback "Tải lại dữ liệu" của instance hiện tại rồi mới thay session (cùng username,
    // token mới — ví dụ đổi mật khẩu/đăng nhập lại): callback cũ không được ghi đè phiên mới.
    const reload = nodes(ui.render()).find((node) => node.type === 'button' && node.props.children === 'Tải lại dữ liệu');
    const reloading = reload.props.onClick();
    store.setState({ session: { ...firstSession, token: 'owner-token-2' } });
    const callsBeforeResolve = profileCalls;

    slowProfile.resolve(json({ account: { ...mobileAccount, email: 'stale@example.com' } }));
    await reloading;
    await settle(ui, 2);

    assert.equal(profileCalls, callsBeforeResolve, 'callback của phiên cũ không được phát sinh lượt đọc mới');
    assert.doesNotMatch(renderToStaticMarkup(ui.render()), /Đã cập nhật dữ liệu mới nhất/);
    const state = store.getState().accountDetail;
    assert.notEqual(state.account?.email, 'stale@example.com', 'response của phiên cũ không được ghi vào detail');
  });
});

test('Task4-fix1 R1: khóa tài khoản của A trả muộn cũng không đọc lại A khi đang xem B', async () => {
  const slowBlock = deferred();
  await withStore((path) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path === `/users/${otherMobileId}`) return json({ account: otherMobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    if (path === `/users/${mobileId}/block`) return slowBlock.promise;
    return json({ ok: true });
  }, async ({ vite, store, calls }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const pageA = mount(AccountDetailPage, { accountId: mobileId });
    await settle(pageA, 2);

    const blockButton = buttonWithText(pageA.render(), 'Khóa tài khoản');
    assert.ok(blockButton, 'owner phải thấy nút khóa tài khoản');
    globalThis.window = { confirm: () => true };
    const blocking = blockButton.props.onClick();

    // Rời A ngay khi POST khóa đang treo, mở B và tải xong.
    pageA.unmount();
    const pageB = mount(AccountDetailPage, { accountId: otherMobileId });
    await settle(pageB, 3);
    const callsBeforeResolve = calls.length;

    slowBlock.resolve(json({ ok: true }));
    await blocking;
    await settle(pageB, 3);
    delete globalThis.window;

    assert.deepEqual(
      calls.slice(callsBeforeResolve).filter(([, path]) => path === `/users/${mobileId}`),
      [],
      'khóa tài khoản cũ không được phát sinh lượt tải A mới',
    );
    assert.equal(store.getState().accountDetail.account.id, otherMobileId);
    assert.match(renderToStaticMarkup(pageB.render()), /b\.account@example\.com/);
  });
});

test('Task4-fix1 R1: cleanup muộn của A không xóa detail mà B đang hiển thị', async () => {
  await withStore((path) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path === `/users/${otherMobileId}`) return json({ account: otherMobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const pageA = mount(AccountDetailPage, { accountId: mobileId });
    await settle(pageA, 2);
    const pageB = mount(AccountDetailPage, { accountId: otherMobileId });
    await settle(pageB, 3);
    assert.equal(store.getState().accountDetail.account.id, otherMobileId);

    // B đã tải xong rồi A mới bị dọn: không được xóa dữ liệu của B.
    pageA.unmount();
    assert.equal(store.getState().accountDetail.account.id, otherMobileId);
    assert.match(renderToStaticMarkup(pageB.render()), /b\.account@example\.com/);
  });
});

test('Task4-fix1 R1: render bỏ dữ liệu detail khác route thay vì dùng làm form đang hoạt động', async () => {
  await withStore((path) => {
    if (path === `/users/${otherMobileId}`) return json({ account: otherMobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: otherMobileId });
    await settle(ui, 3);
    assert.match(renderToStaticMarkup(ui.render()), /b\.account@example\.com/);

    // Mô phỏng store bị ghi dữ liệu của A trong khi route vẫn là B (đúng kết quả R1 trước khi sửa).
    store.setState({ accountDetail: { ...store.getState().accountDetail, id: mobileId, account: mobileAccount } });
    const html = renderToStaticMarkup(ui.render());
    assert.doesNotMatch(html, /ngochan\.nguyen\.rat\.dai@example\.com/, 'không được hiển thị hồ sơ của tài khoản khác route');
    assert.doesNotMatch(html, /Cấp &amp; Gia hạn Gói Pro|<form/, 'không được tạo form/nút cho tài khoản khác route');
    assert.match(html, /Đang tải hồ sơ/);
  });
});

test('Task4-fix2 R3: URL ObjectId chữ hoa + response chữ thường vẫn hiện đúng hồ sơ và control', async () => {
  const upperId = mobileId.toUpperCase();
  const paths = [];
  await withStore((path, options) => {
    // Backend nhận ID chữ hoa (không phân biệt) nhưng luôn trả account.id canonical chữ thường.
    const lowerPath = path.replace(upperId, mobileId);
    paths.push(path);
    if (lowerPath === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (lowerPath.endsWith('/credits')) return json(proCredits);
    if (lowerPath === `/users/${mobileId}/pro-grants`) {
      return (options.method ?? 'GET') === 'POST' ? json({ grant: { id: 'g-1' } }) : json({ grants });
    }
    if (lowerPath === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: upperId });
    await settle(ui, 3);

    const html = renderToStaticMarkup(ui.render());
    assert.doesNotMatch(html, /Đang tải hồ sơ/, 'không được kẹt ở trạng thái tải với URL chữ hoa');
    assert.match(html, /ngochan\.nguyen\.rat\.dai@example\.com/, 'phải hiện hồ sơ của tài khoản trong URL');
    assert.match(html, /Cấp &amp; Gia hạn Gói Pro/, 'form Pro phải hoạt động');
    assert.match(html, /id="pro-grant-reason"/);
    // Request dùng đúng ID người dùng gõ (parser giữ nguyên chuỗi), không tự lowercases.
    assert.ok(paths.some((path) => path === `/users/${upperId}`), 'API gọi bằng ID trong URL');

    // Detail đã tải thuộc tài khoản của route, nên rời trang phải dọn chính nó.
    ui.unmount();
    assert.equal(store.getState().accountDetail.account, null, 'cleanup phải dọn detail của route chữ hoa');
    assert.equal(store.getState().accountDetail.id, null);
  });
});

test('Task4-fix2 R3: pending cấp Pro/lượt theo khóa canonical vẫn thấy khi URL chữ hoa', async () => {
  const upperId = mobileId.toUpperCase();
  await withStore((path) => {
    const lowerPath = path.replace(upperId, mobileId);
    if (lowerPath === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (lowerPath.endsWith('/credits')) return json(proCredits);
    if (lowerPath.endsWith('/pro-grants')) return json({ grants });
    if (lowerPath === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    // Store ghi pending theo account.id backend (chữ thường) như mọi mutation khác.
    store.setState({
      pendingProGrants: { [mobileId]: { requestId: 'request-1', days: 30, reason: 'Đã sửa' } },
      pendingCreditGrants: { [mobileId]: { requestId: 'request-2', entitlementId: 'ent-play', credits: 200, reason: 'Đền bù' } },
    });
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: upperId });
    await settle(ui, 3);
    const html = renderToStaticMarkup(ui.render());
    assert.match(html, /Thử lại cấp Pro/, 'phải thấy yêu cầu cấp Pro đang chờ');
    assert.match(html, /Thử lại cùng yêu cầu/, 'phải thấy yêu cầu cấp lượt đang chờ');
    // Pending do page tra theo khóa canonical: lịch sử Pro cũng bị khóa chọn grant như khi
    // URL viết thường (nếu chỉ tra state.pendingProGrants[accountId] thì sẽ không khóa).
    const revokeButton = nodes(ui.render()).find((node) => node.type === 'button' && node.props.children === 'Thu hồi lượt cấp này');
    assert.ok(revokeButton, 'phải có nút thu hồi cho grant còn hạn');
    assert.equal(revokeButton.props.disabled, true, 'pending phải khóa chọn grant ở lịch sử');
  });
});

test('Task4-fix2 R3: ID thật sự khác route vẫn bị ẩn, cleanup vẫn không xóa detail B', async () => {
  await withStore((path) => {
    if (path === `/users/${mobileId}`) return json({ account: mobileAccount });
    if (path === `/users/${otherMobileId}`) return json({ account: otherMobileAccount });
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) return json({ grants });
    if (path === '/credit-policy') return json(policy);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: otherMobileId });
    await settle(ui, 3);
    assert.match(renderToStaticMarkup(ui.render()), /b\.account@example\.com/);

    // Dữ liệu A (khác ID thật, không chỉ khác hoa/thường) vẫn bị coi là không khớp route.
    store.setState({ accountDetail: { ...store.getState().accountDetail, id: mobileId, account: mobileAccount } });
    const html = renderToStaticMarkup(ui.render());
    assert.doesNotMatch(html, /ngochan\.nguyen\.rat\.dai@example\.com/);
    assert.doesNotMatch(html, /id="pro-grant-reason"/);
    assert.match(html, /Đang tải hồ sơ/);

    // Khôi phục detail của B rồi unmount A: cleanup của A phải so canonical, không xóa B.
    await store.getState().loadAccountDetail(otherMobileId);
    const pageA = mount(AccountDetailPage, { accountId: mobileId });
    await settle(pageA, 2);
    await store.getState().loadAccountDetail(otherMobileId);
    pageA.unmount();
    assert.equal(store.getState().accountDetail.account.id, otherMobileId, 'cleanup A không được xóa detail B');
  });
});

// F2 (final review) ở mức SSR: store thật + trang thật. Profile lỗi lúc tải lại không được
// biến lỗi grants/policy chưa đọc được thành "rỗng thật"/"chưa cấu hình định mức".
test('F2 (SSR): profile lỗi khi tải lại giữ lỗi grants/policy và chỉ kết luận rỗng khi đọc lại thành công', async () => {
  let profileStatus = 200;
  let blocksOk = false;
  let grantReads = 0;
  await withStore((path) => {
    if (path === `/users/${mobileId}`) {
      return profileStatus === 200 ? json({ account: mobileAccount }) : json({ error: 'Máy chủ bận' }, profileStatus);
    }
    if (path.endsWith('/credits')) return json(proCredits);
    if (path.endsWith('/pro-grants')) {
      grantReads += 1;
      return blocksOk ? json({ grants: [] }) : json({ error: 'Không đọc được lịch sử' }, 503);
    }
    if (path === '/credit-policy') return blocksOk ? json(policy) : json({ error: 'Không đọc được định mức' }, 503);
    return json({ ok: true });
  }, async ({ vite, store }) => {
    const { AccountDetailPage } = await vite.ssrLoadModule('/src/pages/AccountDetailPage.jsx');
    const ui = mount(AccountDetailPage, { accountId: mobileId });
    await settle(ui, 3);

    // Lượt 1: profile OK, grants/policy 503. Grants chưa từng đọc được nên phải báo lỗi.
    const first = renderToStaticMarkup(ui.render());
    assert.match(first, /Không đọc được lịch sử/);
    assert.match(first, /Chưa đọc được định mức Pro: Không đọc được định mức/);
    assert.doesNotMatch(first, /Chưa có lượt cấp Pro thủ công/);
    assert.doesNotMatch(first, /Owner cần cấu hình định mức/);

    // Lượt 2: tải lại nhưng profile 503 nên không đọc lại grants/policy.
    profileStatus = 503;
    const readsBefore = grantReads;
    await nodes(ui.render()).find((node) => node.props?.children === 'Tải lại dữ liệu').props.onClick();
    await settle(ui, 3);
    assert.equal(grantReads, readsBefore, 'profile lỗi thì không được đọc lại grants');
    const failed = renderToStaticMarkup(ui.render());
    assert.match(failed, /Chưa tải lại được hồ sơ: Máy chủ bận/);
    assert.match(failed, /Không đọc được lịch sử/, 'lỗi grants phải còn sau refresh profile lỗi');
    assert.match(failed, /Chưa đọc được định mức Pro/, 'lỗi policy phải còn sau refresh profile lỗi');
    assert.doesNotMatch(failed, /Chưa có lượt cấp Pro thủ công/);
    assert.doesNotMatch(failed, /Owner cần cấu hình định mức/);
    assert.deepEqual(store.getState().accountDetail.errors.grants, { message: 'Không đọc được lịch sử', status: 503 });

    // Lượt 3: hồi phục thật. Grants rỗng lúc này mới là rỗng thật, policy đọc được nên không
    // còn thông báo "cần cấu hình"; lỗi cũ của cả hai khối được xóa đúng.
    profileStatus = 200;
    blocksOk = true;
    await nodes(ui.render()).find((node) => node.props?.children === 'Tải lại dữ liệu').props.onClick();
    await settle(ui, 3);
    const recovered = renderToStaticMarkup(ui.render());
    assert.doesNotMatch(recovered, /Không đọc được lịch sử|Chưa đọc được định mức Pro|Chưa tải lại được hồ sơ/);
    assert.match(recovered, /Chưa có lượt cấp Pro thủ công/);
    assert.doesNotMatch(recovered, /Owner cần cấu hình định mức/);
    assert.deepEqual(store.getState().accountDetail.errors, {});
  });
});
