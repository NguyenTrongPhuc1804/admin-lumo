import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { createAdminStore } from './store/adminStore.mjs';
import { parseAccountRoute } from './utils/account-route.mjs';

test('bảng dẫn tới trang chi tiết cho mọi người đọc; không còn form quyền hay checkbox trên danh sách', async () => {
  const vite = await createServer({
    configFile: false,
    envFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  try {
    const { AccountTable } = await vite.ssrLoadModule('/src/components/AccountTable.jsx');
    // ID phải là ObjectId 24 hex thật: server trả _id MongoDB cho cả tài khoản web,
    // và link chỉ mở được khi parser của App chấp nhận đúng ID đó.
    const webRowId = '507f1f77bcf86cd799439012';
    const googleRowId = '507f1f77bcf86cd799439011';
    const rows = [
      { id: webRowId, provider: 'web', email: 'web@example.com', name: '', role: 'user', webAdminRole: 'viewer', status: 'active', lastLoginAt: null },
      { id: googleRowId, provider: 'google', email: 'google@example.com', name: 'Google User', role: 'user', status: 'active', webAdminGranted: true, lastLoginAt: '2026-12-12T02:57:00Z', plan: 'pro', proExpiresAt: '2027-06-30T00:00:00Z', usageCount: 4, dailyLimit: 10 },
    ];
    const render = (session) => renderToStaticMarkup(createElement(AccountTable, {
      result: { rows, total: 2, page: 1, pageCount: 1, start: 0 },
      session, pageSize: 10,
      onPageChange() {}, onPageSizeChange() {}, onChangeStatus() {}, changing: false,
    }));

    for (const session of [{ role: 'owner' }, { role: 'admin' }, { role: 'viewer' }]) {
      const html = render(session);
      const [webRow, googleRow] = html.match(/<tbody>(.*?)<\/tbody>/s)[1].match(/<tr\b.*?<\/tr>/gs);
      // Mọi vai trò (kể cả viewer) đều mở được chi tiết bằng link thật.
      assert.match(webRow, new RegExp(`href="#accounts/${webRowId}"`), session.role);
      assert.match(googleRow, new RegExp(`href="#accounts/${googleRowId}"`), session.role);
      assert.match(googleRow, /Chi tiết/, session.role);
      // Link phải qua parser thật của App: link web trước đây dùng ID không phải 24 hex
      // nên bấm vào sẽ ra màn hình "route không hợp lệ" mà test vẫn xanh.
      for (const id of [webRowId, googleRowId]) {
        assert.deepEqual(parseAccountRoute(`#accounts/${id}`), { page: 'accounts', accountId: id, invalid: false }, session.role);
      }
      // Form quyền, đổi role và checkbox đã chuyển sang trang chi tiết (kiểm trên từng hàng).
      for (const row of [webRow, googleRow]) {
        assert.doesNotMatch(row, /<select|<textarea|type="checkbox"/, session.role);
        assert.doesNotMatch(row, /Cấp quyền web admin|Đặt lại mật khẩu|Thu hồi quyền/, session.role);
      }
      assert.doesNotMatch(html, /Khóa hàng loạt|Bỏ chọn tất cả|Cấp \+500 lượt/, session.role);
    }

    const ownerHtml = render({ role: 'owner' });
    const [webRow, googleRow] = ownerHtml.match(/<tbody>(.*?)<\/tbody>/s)[1].match(/<tr\b.*?<\/tr>/gs);
    assert.match(webRow, /web@example\.com/);
    assert.match(webRow, /Chỉ dùng web/);
    assert.match(webRow, /<td[^>]*>—<\/td>/);
    assert.match(googleRow, />Google<\/span>/);
    assert.match(googleRow, /4 \/ 10/);
    // Nhãn đúng nghĩa: lượt dùng trong ngày, không phải số lượt Pro đã tiêu thụ.
    assert.match(ownerHtml, /Lượt dùng trong ngày/);
    assert.doesNotMatch(ownerHtml, /Lượt Pro đã dùng|Mức tiêu thụ Pro/);
    assert.match(googleRow, /Hạn Pro: 30\/06\/2027/);
    assert.match(googleRow, /Khóa/);
    assert.match(googleRow, /Quản lý Pro/);
    assert.doesNotMatch(webRow, /Quản lý Pro/);
    // Không sao chép KPI/thiết bị/OCR/sắp xếp của mockup.
    assert.doesNotMatch(ownerHtml, /128,450|99\.8|Thiết bị|OCR|Moderator|Enterprise|VIP/);
  } finally {
    await vite.close();
  }
});

test('quyền web chuyển sang panel ở trang chi tiết, không còn trên danh sách', async () => {
  const vite = await createServer({
    configFile: false, envFile: false, optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false },
  });
  try {
    const { AccountPermissionPanel } = await vite.ssrLoadModule('/src/components/AccountPermissionPanel.jsx');
    const { AccountTable } = await vite.ssrLoadModule('/src/components/AccountTable.jsx');
    const granted = { id: '507f1f77bcf86cd799439011', provider: 'google', email: 'g@example.com', role: 'user', status: 'active', webAdminGranted: true, webAdminLoginEmail: 'admin-web@example.com' };
    const panel = renderToStaticMarkup(createElement(AccountPermissionPanel, { account: granted }));
    assert.match(panel, /Đặt lại mật khẩu/);
    assert.match(panel, /Thu hồi quyền web admin/);
    assert.doesNotMatch(panel, /Cấp quyền web admin/);

    const notGranted = renderToStaticMarkup(createElement(AccountPermissionPanel, { account: { ...granted, webAdminGranted: false } }));
    assert.match(notGranted, /Cấp quyền web admin/);

    const table = renderToStaticMarkup(createElement(AccountTable, {
      result: { rows: [granted], total: 1, page: 1, pageCount: 1, start: 0 },
      session: { role: 'owner' }, pageSize: 10,
      onPageChange() {}, onPageSizeChange() {}, onChangeStatus() {}, changing: false,
    }));
    assert.doesNotMatch(table, /Cấp quyền web admin|Đặt lại mật khẩu|Thu hồi quyền|webAdminLoginEmail/);
    assert.match(table, /href="#accounts\/507f1f77bcf86cd799439011"/);
  } finally {
    await vite.close();
  }
});

test('owner dùng đúng hợp đồng API tài khoản web độc lập', async () => {
  const calls = [];
  const account = { id: 'web/1', email: 'viewer@example.com', role: 'viewer' };
  const storage = sessionStorageStub();
  const store = createAdminStore(async (url, options) => {
    const path = url.slice(`${apiUrl}/api/admin-web`.length);
    if (path === '/auth/login') return json({ username: 'owner', role: 'owner', token: 'owner-token' });
    calls.push([options.method, path, options.body && JSON.parse(options.body), options.headers.Authorization]);
    if (path.startsWith('/users?')) return page('user-1', Number(new URL(url).searchParams.get('page')));
    return path === '/auth/accounts' ? json(account, 201) : json({ ok: true });
  }, 0, apiUrl, storage);
  await store.getState().login('owner', 'password');
  const actions = store.getState();
  await assert.rejects(async () => actions.createWebAccount(account.email, 'test-temporary', 'owner'), /vai trò/i);
  await assert.rejects(async () => actions.changeWebAccountRole(account.id, 'owner'), /vai trò/i);
  await actions.update('role', 'admin');
  await actions.update('status', 'active');
  await actions.goToPage(2);
  calls.length = 0;

  await actions.createWebAccount(' viewer@example.com ', 'test-temporary', 'viewer');
  assert.equal(store.getState().result.page, 1);
  await actions.goToPage(2);
  await actions.changeWebAccountRole(account.id, 'admin');
  await actions.resetWebAccountPassword(account.id, 'new-temporary');
  await actions.revokeWebAccount(account.id);
  const pageOne = ['GET', '/users?q=&role=admin&status=active&page=1&limit=10', undefined, 'Bearer owner-token'];
  const pageTwo = ['GET', '/users?q=&role=admin&status=active&page=2&limit=10', undefined, 'Bearer owner-token'];
  assert.deepEqual(calls, [
    ['POST', '/auth/accounts', { email: 'viewer@example.com', password: 'test-temporary', role: 'viewer' }, 'Bearer owner-token'],
    pageOne,
    pageTwo,
    ['POST', '/auth/accounts/web%2F1/role', { role: 'admin' }, 'Bearer owner-token'],
    pageTwo,
    ['POST', '/auth/accounts/web%2F1/reset-password', { password: 'new-temporary' }, 'Bearer owner-token'],
    pageTwo,
    ['POST', '/auth/accounts/web%2F1/revoke', {}, 'Bearer owner-token'],
    pageTwo,
  ]);
  assert.equal(JSON.stringify(store.getState()).includes('temporary'), false);
  assert.deepEqual([...storage.entries.values()], ['owner-token']);
});

test('viewer chỉ tải, lọc và phân trang; không gửi yêu cầu thay đổi', async () => {
  const calls = [];
  const store = createAdminStore(async (url) => {
    calls.push(url);
    if (url.endsWith('/login')) return json({ username: 'viewer@example.com', role: 'viewer', token: 'viewer-token' });
    return page('user-1', Number(new URL(url).searchParams.get('page')));
  }, 0, apiUrl, sessionStorageStub());
  await store.getState().login('viewer@example.com', 'password');
  const actions = store.getState();
  await actions.update('status', 'active');
  await actions.goToPage(2);
  assert.equal(store.getState().result.page, 2);
  assert.match(calls.at(-1), /status=active&page=2/);
  const count = calls.length;
  await actions.changeStatus({ id: 'user-1', status: 'active' });
  actions.toggleRows(['user-1'], true);
  assert.deepEqual(store.getState().selected, []);
  assert.equal(calls.length, count);
  await actions.createWebAccount('viewer@example.com', 'test-temporary', 'viewer');
  await actions.changeWebAccountRole('web-1', 'admin');
  await actions.resetWebAccountPassword('web-1', 'test-temporary');
  await actions.revokeWebAccount('web-1');
  await actions.changeWebAdmin('user-1', 'grant', 'test-temporary');
  assert.equal(calls.length, count);
});

test('admin vẫn khóa người dùng thường nhưng không quản lý tài khoản web độc lập', async () => {
  const calls = [];
  const store = createAdminStore(async (url) => {
    calls.push(url);
    if (url.endsWith('/login')) return json({ username: 'admin@example.com', role: 'admin', token: 'admin-token' });
    if (url.endsWith('/block')) return json({ ok: true });
    return page('user-1');
  }, 0, apiUrl, sessionStorageStub());
  await store.getState().login('admin@example.com', 'password');
  const actions = store.getState();
  assert.equal(await actions.changeStatus({ id: 'user-1', status: 'active' }), true);
  assert.match(calls.at(-2), /\/users\/user-1\/block$/);
  const count = calls.length;
  await actions.changeWebAccountRole('web-1', 'viewer');
  await actions.resetWebAccountPassword('web-1', 'test-temporary');
  await actions.revokeWebAccount('web-1');
  assert.equal(calls.length, count);
});

test('lỗi khóa tài khoản được trả về mà không làm mất bảng tài khoản', async () => {
  const store = createAdminStore(async (url) => {
    if (url.endsWith('/login')) return json({ username: 'admin', role: 'admin', token: 'admin-token' });
    if (url.endsWith('/block')) return json({ error: 'Không thể khóa tài khoản' }, 403);
    return page('user-1');
  }, 0, apiUrl, sessionStorageStub());
  await store.getState().login('admin', 'password');
  await assert.rejects(store.getState().changeStatus({ id: 'user-1', status: 'active' }), { status: 403 });
  assert.equal(store.getState().listError, '');
  assert.equal(store.getState().changing, false);
  assert.equal(store.getState().result.rows[0].id, 'user-1');
});

test('401 của API tài khoản web độc lập xóa phiên và token', async () => {
  const storage = sessionStorageStub();
  const store = createAdminStore(async (url) => {
    if (url.endsWith('/login')) return json({ username: 'owner', role: 'owner', token: 'owner-token' });
    if (url.endsWith('/auth/accounts')) return json({ error: 'Phiên hết hạn' }, 401);
    return page('user-1');
  }, 0, apiUrl, storage);
  await store.getState().login('owner', 'password');
  await assert.rejects(store.getState().createWebAccount('viewer@example.com', 'test-temporary', 'viewer'), { status: 401 });
  assert.equal(store.getState().session, null);
  assert.equal(storage.entries.size, 0);
});

test('không gửi yêu cầu khóa tài khoản chỉ dùng web', async () => {
  const store = createAdminStore(async (url, options) => {
    if (url.endsWith('/login')) return json({ username: 'owner', role: 'owner', token: 'owner-token' });
    if (options.method === 'GET') return page('web-1');
    return json({ error: 'Không thể khóa tài khoản chỉ dùng web' }, 400);
  }, 0, apiUrl, sessionStorageStub());
  await store.getState().login('owner', 'password');
  await store.getState().changeStatus({ id: 'web-1', provider: 'web', status: 'active' });
  assert.equal(store.getState().listError, '');
});

test('Owner quản lý Pro qua API và tải lại gói sau thay đổi; admin/viewer không gửi yêu cầu', async () => {
  for (const role of ['owner', 'admin', 'viewer']) {
    const calls = [];
    const store = createAdminStore(async (url, options) => {
      if (url.endsWith('/login')) return json({ username: role, role, token: 'token' });
      calls.push([options.method, new URL(url).pathname, options.body && JSON.parse(options.body)]);
      if (url.includes('/users?')) return page('user-1');
      return json(options.method === 'GET' ? { grants: [] } : { grant: { id: 'request-123' } });
    }, 0, apiUrl, sessionStorageStub());
    await store.getState().login(role, 'password');
    calls.length = 0;
    const actions = store.getState();
    await actions.getProGrants('user/1');
    const fields = { requestId: 'request-123', days: 7, reason: 'Hỗ trợ khách hàng' };
    await actions.grantPro('user/1', fields);
    await actions.revokePro('user/1', 'request-123', 'Cấp nhầm');
    assert.deepEqual(calls, role === 'owner' ? [
      ['GET', '/lumo/api/admin-web/users/user%2F1/pro-grants', undefined],
      ['POST', '/lumo/api/admin-web/users/user%2F1/pro-grants', fields],
      ['GET', '/lumo/api/admin-web/users', undefined],
      ['POST', '/lumo/api/admin-web/users/user%2F1/pro-grants/request-123/revoke', { reason: 'Cấp nhầm' }],
      ['GET', '/lumo/api/admin-web/users', undefined],
    ] : []);
  }
});

test('thử lại cấp Pro giữ nguyên mã và nội dung sau lỗi mạng', async () => {
  const sent = [];
  const store = createAdminStore(async (url, options = {}) => {
    if (url.endsWith('/pro-grants')) {
      sent.push(JSON.parse(options.body));
      if (sent.length === 1) throw new TypeError('Failed to fetch');
      return json({ grant: { id: sent.at(-1).requestId } });
    }
    return json({ items: [], total: 0, page: 1, limit: 10 });
  }, 0, apiUrl, sessionStorageStub());
  store.setState({ session: { role: 'owner', token: 'owner-token' } });
  await assert.rejects(store.getState().grantPro('mobile-user', { days: 7, reason: 'Hỗ trợ' }));
  const pending = store.getState().pendingProGrants['mobile-user'];
  assert.ok(pending.requestId);
  await store.getState().grantPro('mobile-user', { days: 30, reason: 'Đã sửa' });
  assert.deepEqual(sent[1], sent[0]);
  assert.equal(sent[0].days, 7);
  assert.equal(store.getState().pendingProGrants['mobile-user'], undefined);
});

test('lịch sử Pro hiển thị người cấp/thu hồi và chỉ cho thu hồi lượt còn hạn', async () => {
  const vite = await createServer({ configFile: false, envFile: false, optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, watch: null, ws: false } });
  try {
    const { ProGrantHistory } = await vite.ssrLoadModule('/src/components/ProManagement.jsx');
    const html = renderToStaticMarkup(createElement(ProGrantHistory, {
      grants: [
        { id: 'active-grant', days: 7, credits: 70, actor: 'owner@example.com', reason: 'Hỗ trợ', createdAt: '2026-01-01', expiresAt: '2099-01-01' },
        { id: 'revoked-grant', days: 30, credits: 300, actor: 'owner', reason: 'Ưu đãi', expiresAt: '2099-01-01', revokedAt: '2026-01-02', revokedBy: 'other-owner', revokeReason: 'Cấp nhầm' },
        { id: 'expired-grant', days: 7, credits: 70, actor: 'owner', reason: 'Dùng thử', expiresAt: '2020-01-01' },
      ],
    }));
    assert.match(html, /owner@example.com/);
    assert.match(html, /70 lượt/);
    assert.match(html, /other-owner/);
    assert.match(html, /Cấp nhầm/);
    assert.equal((html.match(/<button/g) ?? []).length, 1);
    assert.match(html, /Đã hết hạn/);
  } finally { await vite.close(); }
});

const apiUrl = 'https://api.example/lumo';
const json = (body, status = 200) => Response.json(body, { status });
const page = (id, current = 1) => json({ items: [{ id }], total: 15, page: current, limit: 10 });

function sessionStorageStub() {
  const entries = new Map();
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
}

test('reload xác minh token trước khi tải bảng; logout và 401 xóa token', async () => {
  const storage = sessionStorageStub();
  const calls = [];
  let sessionStatus = 200;
  const request = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/login')) return json({ username: 'owner', role: 'owner', token: 'owner-token' });
    if (url.endsWith('/session')) return json({ username: 'owner', role: 'owner', mustChangePassword: false }, sessionStatus);
    if (url.endsWith('/logout')) return json({ ok: true });
    return page('user-1');
  };
  const open = () => createAdminStore(request, 0, apiUrl, storage);
  await open().getState().login('owner', 'test-password');
  assert.deepEqual([...storage.entries.values()], ['owner-token']);
  const reloaded = open();
  assert.equal(reloaded.getState().session, null);
  await reloaded.getState().restoreSession();
  assert.equal(calls[2].url, `${apiUrl}/api/admin-web/auth/session`);
  assert.equal(calls[2].options.headers.Authorization, 'Bearer owner-token');
  assert.equal(reloaded.getState().result.rows[0].id, 'user-1');
  await reloaded.getState().logout();
  assert.equal(storage.entries.size, 0);
  await open().getState().login('owner', 'test-password');
  sessionStatus = 401;
  const expired = open();
  await expired.getState().restoreSession();
  assert.equal(expired.getState().session, null);
  assert.equal(storage.entries.size, 0);
});

test('lọc, phân trang và cấp quyền dùng đúng API; phản hồi cũ không ghi đè bảng', async () => {
  const calls = [];
  let resolveOld;
  const store = createAdminStore(async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/login')) return json({ username: 'owner', role: 'owner', token: 'owner-token' });
    if (url.endsWith('/grant')) return json({ ok: true });
    const params = new URL(url).searchParams;
    if (params.get('role') === 'admin') return new Promise((resolve) => { resolveOld = resolve; });
    return page('user-1', Number(params.get('page')));
  }, 0, apiUrl, sessionStorageStub());
  await store.getState().login('owner', 'test-password');
  const old = store.getState().update('role', 'admin');
  await store.getState().update('role', 'user');
  resolveOld(page('old'));
  await old;
  assert.equal(store.getState().result.rows[0].id, 'user-1');
  await store.getState().update('status', 'blocked');
  await store.getState().goToPage(2);
  assert.match(calls.at(-1).url, /role=user&status=blocked&page=2&limit=10$/);
  await store.getState().changeWebAdmin('user-1', 'grant', 'temporary-password');
  assert.match(calls.at(-2).url, /\/auth\/users\/user-1\/grant$/);
  assert.equal(calls.at(-2).options.headers.Authorization, 'Bearer owner-token');
  assert.match(calls.at(-1).url, /\/users\?/);
  assert.equal(JSON.stringify(store.getState()).includes('temporary-password'), false);
});

test('reload phiên tạm không tải bảng và đổi mật khẩu cập nhật token', async () => {
  const storage = sessionStorageStub();
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    const pending = { username: 'admin@example.com', role: 'admin', mustChangePassword: true };
    if (url.endsWith('/login')) return json({ ...pending, token: 'temporary' });
    if (url.endsWith('/session')) return json(pending);
    if (url.endsWith('/change-password')) return json({ ...pending, mustChangePassword: false, token: 'new-token' });
    return page('user-1');
  };
  await createAdminStore(request, 0, apiUrl, storage).getState().login('admin@example.com', '2');
  const store = createAdminStore(request, 0, apiUrl, storage);
  await store.getState().restoreSession();
  assert.equal(calls.length, 2);
  assert.equal(store.getState().session.mustChangePassword, true);
  await store.getState().changePassword('1');
  assert.equal(calls[2].options.headers.Authorization, 'Bearer temporary');
  assert.equal(calls[3].options.headers.Authorization, 'Bearer new-token');
  assert.deepEqual([...storage.entries.values()], ['new-token']);
});
