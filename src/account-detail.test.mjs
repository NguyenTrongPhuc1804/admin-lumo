import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminApi } from './services/adminApi.mjs';
import { createAdminStore } from './store/adminStore.mjs';

const apiUrl = 'https://api.example/lumo';
const ownerId = '507f1f77bcf86cd799439011';
const otherId = '507f1f77bcf86cd799439012';

const json = (body, status = 200) => Response.json(body, { status });
const profile = (id = ownerId, extra = {}) => json({ account: { id, email: `${id}@example.com`, provider: 'google', role: 'user', status: 'active', plan: 'free', ...extra } });
const listPage = (id = 'list-user-1') => json({ items: [{ id }], total: 1, page: 1, limit: 10 });
const creditsBody = (totalAvailable = 12) => json({ summary: { totalAvailable, offlineReserved: 0, entitlements: [] }, lots: [], transactions: [], purchases: [] });
const grantsBody = () => json({ grants: [{ id: 'grant-1', days: 7, credits: 70, expiresAt: '2099-01-01' }] });
const policyBody = () => json({ manual7Credits: 70, manual30Credits: 300 });

// Mỗi phần tử là [method, path, header Authorization] để so khớp đúng hợp đồng API.
// Tên đăng nhập dạng "<role>@example.com" để một test có thể đổi phiên trực tiếp.
function createHarness(handler, { role = 'owner' } = {}) {
  const calls = [];
  const storage = sessionStorageStub();
  const store = createAdminStore(async (url, options = {}) => {
    const path = url.slice(`${apiUrl}/api/admin-web`.length);
    if (path === '/auth/login') {
      const username = JSON.parse(options.body).username;
      const loginRole = username.split('@')[0];
      return json({ username, role: loginRole, token: `${loginRole}-token` });
    }
    calls.push([options.method, path, options.headers.Authorization]);
    return handler(path, options);
  }, 0, apiUrl, storage);
  const signIn = async (as = role) => { await store.getState().login(`${as}@example.com`, 'password'); calls.length = 0; };
  return { store, calls, storage, signIn };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function sessionStorageStub() {
  const entries = new Map();
  return {
    entries,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
}

test('adminApi.getUser gọi GET /users/<id> đã encode', async () => {
  const calls = [];
  const adminApi = createAdminApi(async (url, options) => {
    calls.push([url, options.method, options.headers.Authorization]);
    return json({ account: { id: ownerId } });
  }, apiUrl);
  const data = await adminApi.getUser('a/b', 'owner-token');
  assert.deepEqual(data, { account: { id: ownerId } });
  assert.deepEqual(calls, [[`${apiUrl}/api/admin-web/users/a%2Fb`, 'GET', 'Bearer owner-token']]);
});

test('tải chi tiết theo ID độc lập bộ lọc danh sách, không reset filters/page/selected', async () => {
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path.endsWith('/credits')) return creditsBody();
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  const actions = harness.store.getState();
  actions.toggleRows(['list-user-1'], true);
  await actions.update('role', 'admin');
  await actions.goToPage(2);
  const filters = harness.store.getState().filters;
  const result = harness.store.getState().result;
  const selected = harness.store.getState().selected;

  // ID chi tiết không nằm trong trang danh sách hiện tại vẫn được tải theo URL riêng.
  await actions.loadAccountDetail(ownerId);
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.id, ownerId);
  assert.equal(accountDetail.account.id, ownerId);
  assert.equal(accountDetail.loading, false);
  assert.equal(accountDetail.errors.profile, undefined);
  assert.deepEqual(harness.store.getState().filters, filters);
  assert.deepEqual(harness.store.getState().result, result);
  assert.deepEqual(harness.store.getState().selected, selected);
  assert.equal(harness.calls.some(([, path]) => path.startsWith('/users?')), true);
  assert.deepEqual(harness.store.getState().accountDetail.credits.summary.totalAvailable, 12);
});

test('ma trận endpoint theo vai trò: owner mobile đủ 4, admin mobile 2, viewer 1, owner web 1', async () => {
  const expectations = [
    { role: 'owner', provider: 'google', paths: [`/users/${ownerId}`, `/users/${ownerId}/credits`, `/users/${ownerId}/pro-grants`, '/credit-policy'] },
    { role: 'admin', provider: 'google', paths: [`/users/${ownerId}`, `/users/${ownerId}/credits`] },
    { role: 'viewer', provider: 'google', paths: [`/users/${ownerId}`] },
    { role: 'owner', provider: 'web', paths: [`/users/${ownerId}`] },
  ];
  for (const { role, provider, paths } of expectations) {
    const harness = createHarness(path => {
      if (path === `/users/${ownerId}`) return profile(ownerId, { provider });
      if (path.endsWith('/credits')) return creditsBody();
      if (path.endsWith('/pro-grants')) return grantsBody();
      if (path === '/credit-policy') return policyBody();
      return listPage();
    }, { role });
    await harness.signIn();
    await harness.store.getState().loadAccountDetail(ownerId);
    const sent = harness.calls.map(([method, path, auth]) => {
      assert.equal(method, 'GET');
      assert.equal(auth, `Bearer ${role}-token`);
      return path;
    });
    assert.deepEqual(sent, paths, `${role}/${provider}`);
    const { accountDetail } = harness.store.getState();
    assert.deepEqual(accountDetail.errors, {}, `${role}/${provider}`);
    if (paths.includes(`/users/${ownerId}/credits`)) assert.equal(accountDetail.credits.summary.totalAvailable, 12);
    else assert.equal(accountDetail.credits, null);
    if (paths.includes(`/users/${ownerId}/pro-grants`)) assert.equal(accountDetail.grants[0].id, 'grant-1');
    else assert.deepEqual(accountDetail.grants, []);
    if (paths.includes('/credit-policy')) assert.equal(accountDetail.policy.manual7Credits, 70);
    else assert.equal(accountDetail.policy, null);
  }
});

test('profile 400/404 dừng ngay, không gọi API phụ và giữ lỗi có status', async () => {
  for (const status of [400, 404]) {
    const harness = createHarness(path => path === `/users/${ownerId}` ? json({ error: 'Không tìm thấy tài khoản' }, status) : listPage());
    await harness.signIn();
    await harness.store.getState().loadAccountDetail(ownerId);
    assert.deepEqual(harness.calls.map(([, path]) => path), [`/users/${ownerId}`]);
    const { accountDetail } = harness.store.getState();
    assert.deepEqual(accountDetail.errors.profile, { message: 'Không tìm thấy tài khoản', status });
    assert.equal(accountDetail.account, null);
    assert.equal(accountDetail.credits, null);
    assert.deepEqual(accountDetail.grants, []);
    assert.equal(accountDetail.policy, null);
    assert.equal(accountDetail.loading, false);
  }
});

test('chưa đăng nhập hoặc phải đổi mật khẩu không gửi yêu cầu chi tiết', async () => {
  const anonymous = createHarness(() => json({}));
  await anonymous.store.getState().loadAccountDetail(ownerId);
  assert.deepEqual(anonymous.calls, []);

  const pending = createHarness(() => json({}));
  pending.store.setState({ session: { username: 'admin@example.com', role: 'admin', token: 'admin-token', mustChangePassword: true } });
  await pending.store.getState().loadAccountDetail(ownerId);
  assert.deepEqual(pending.calls, []);
  assert.equal(pending.store.getState().accountDetail.id, null);
});

test('đổi ID A→B: response A tới muộn không ghi đè B và không tạo lỗi', async () => {
  const first = deferred();
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return first.promise;
    if (path === `/users/${otherId}`) return profile(otherId);
    if (path.endsWith('/credits')) return creditsBody(5);
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  const slow = harness.store.getState().loadAccountDetail(ownerId);
  await harness.store.getState().loadAccountDetail(otherId);
  assert.equal(harness.store.getState().accountDetail.id, otherId);
  first.resolve(profile(ownerId));
  await slow;
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.id, otherId);
  assert.equal(accountDetail.account.id, otherId);
  assert.deepEqual(accountDetail.errors, {});
});

test('A→B→A: chỉ lần A mới nhất được ghi state', async () => {
  const firstA = deferred();
  const latestA = deferred();
  let aCount = 0;
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return ++aCount === 1 ? firstA.promise : latestA.promise;
    if (path === `/users/${otherId}`) return profile(otherId);
    if (path.endsWith('/credits')) return creditsBody();
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  const stale = harness.store.getState().loadAccountDetail(ownerId);
  const middle = harness.store.getState().loadAccountDetail(otherId);
  const latest = harness.store.getState().loadAccountDetail(ownerId);
  latestA.resolve(profile(ownerId, { email: 'latest@example.com' }));
  await latest;
  firstA.resolve(profile(ownerId, { email: 'stale@example.com' }));
  await stale;
  await middle;
  assert.equal(harness.store.getState().accountDetail.account.email, 'latest@example.com');
});

test('stale 401 không xóa phiên mới; 401 của phiên hiện tại xóa token', async () => {
  const stale = deferred();
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return stale.promise;
    if (path === `/users/${otherId}`) return profile(otherId);
    if (path.endsWith('/credits')) return creditsBody();
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    if (path === '/auth/logout') return json({ ok: true });
    return listPage();
  });
  await harness.signIn();
  const outdated = harness.store.getState().loadAccountDetail(ownerId);
  await harness.store.getState().logout();
  await harness.signIn();
  stale.resolve(json({ error: 'Phiên hết hạn' }, 401));
  await outdated;
  assert.equal(harness.store.getState().session.role, 'owner');
  assert.deepEqual([...harness.storage.entries.values()], ['owner-token']);

  const expired = createHarness(path => path.startsWith(`/users/${ownerId}`) ? json({ error: 'Phiên hết hạn' }, 401) : listPage());
  await expired.signIn();
  await expired.store.getState().loadAccountDetail(ownerId);
  assert.equal(expired.store.getState().session, null);
  assert.equal(expired.storage.entries.size, 0);
  assert.equal(expired.store.getState().accountDetail.id, null);
});

test('phản hồi API phụ của ID cũ tới muộn không ghi vào chi tiết mới', async () => {
  const staleCredits = deferred();
  const staleStarted = deferred();
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile(ownerId);
    if (path === `/users/${ownerId}/credits`) { staleStarted.resolve(); return staleCredits.promise; }
    if (path === `/users/${otherId}`) return profile(otherId);
    if (path === `/users/${otherId}/credits`) return creditsBody(7);
    if (path === `/users/${otherId}/pro-grants`) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  const slow = harness.store.getState().loadAccountDetail(ownerId);
  await staleStarted.promise; // chờ A đã gọi xong profile và đang chờ credits
  await harness.store.getState().loadAccountDetail(otherId);
  staleCredits.resolve(creditsBody(999));
  await slow;
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.id, otherId);
  assert.equal(accountDetail.credits.summary.totalAvailable, 7);
  assert.deepEqual(accountDetail.errors, {});
});

test('401 của API phụ thuộc ID cũ không xóa phiên hiện tại', async () => {
  const staleCredits = deferred();
  const staleStarted = deferred();
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile(ownerId);
    if (path === `/users/${ownerId}/credits`) { staleStarted.resolve(); return staleCredits.promise; }
    if (path === `/users/${otherId}`) return profile(otherId);
    if (path === `/users/${otherId}/credits`) return creditsBody(7);
    if (path === `/users/${otherId}/pro-grants`) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  const slow = harness.store.getState().loadAccountDetail(ownerId);
  await staleStarted.promise;
  await harness.store.getState().loadAccountDetail(otherId);
  staleCredits.resolve(json({ error: 'Phiên hết hạn' }, 401));
  await slow;
  assert.equal(harness.store.getState().session.role, 'owner');
  assert.equal(harness.store.getState().accountDetail.credits.summary.totalAvailable, 7);
  assert.deepEqual(harness.store.getState().accountDetail.errors, {});
});

test('clearAccountDetail bỏ request đang chạy và xóa dữ liệu chi tiết', async () => {
  const slow = deferred();
  const harness = createHarness(path => path === `/users/${ownerId}` ? slow.promise : listPage());
  await harness.signIn();
  const running = harness.store.getState().loadAccountDetail(ownerId);
  assert.equal(harness.store.getState().accountDetail.loading, true);
  assert.equal(harness.store.getState().clearAccountDetail(), undefined);
  assert.deepEqual(harness.store.getState().accountDetail, { id: null, account: null, credits: null, grants: [], policy: null, loading: false, errors: {} });
  slow.resolve(profile(ownerId));
  await running;
  assert.equal(harness.store.getState().accountDetail.account, null);
});

test('cùng ID tải lại: lỗi tạm giữ dữ liệu đã có, lỗi từng khối độc lập', async () => {
  let creditsFail = false;
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path.endsWith('/credits')) return creditsFail ? json({ error: 'Máy chủ bận' }, 500) : creditsBody(12);
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  await harness.store.getState().loadAccountDetail(ownerId);
  creditsFail = true;
  await harness.store.getState().loadAccountDetail(ownerId);
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.account.id, ownerId);
  assert.equal(accountDetail.credits.summary.totalAvailable, 12);
  assert.deepEqual(accountDetail.errors.credits, { message: 'Máy chủ bận', status: 500 });
  assert.equal(accountDetail.errors.profile, undefined);
  assert.equal(accountDetail.errors.grants, undefined);
});

test('lần tải đầu: lỗi API phụ không che profile và tách theo từng khối', async () => {
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path.endsWith('/credits')) return json({ error: 'Không đọc được lượt' }, 500);
    if (path.endsWith('/pro-grants')) return json({ error: 'Không đọc được lịch sử' }, 503);
    if (path === '/credit-policy') return json({ error: 'Không đọc được định mức' }, 500);
    return listPage();
  });
  await harness.signIn();
  await harness.store.getState().loadAccountDetail(ownerId);
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.account.id, ownerId);
  assert.deepEqual(accountDetail.errors, {
    credits: { message: 'Không đọc được lượt', status: 500 },
    grants: { message: 'Không đọc được lịch sử', status: 503 },
    policy: { message: 'Không đọc được định mức', status: 500 },
  });
});

// F2 (final review): profile lỗi khi tải lại không được xóa lỗi của khối chưa đọc lại.
// Trước fix, errors:{} ở đầu nhánh cùng ID làm grants/policy bị trình bày như rỗng/chưa cấu hình.
test('F2: refresh profile lỗi giữ lỗi grants/policy; lần đọc lại thành công mới xóa và phân biệt rỗng thật', async () => {
  let profileStatus = 200;
  let blocksOk = false;
  let grantsOk = false;
  let policyOk = false;
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profileStatus === 200 ? profile() : json({ error: 'Máy chủ bận' }, profileStatus);
    if (path.endsWith('/credits')) return creditsBody(12);
    if (path.endsWith('/pro-grants')) return (blocksOk || grantsOk) ? json({ grants: [] }) : json({ error: 'Không đọc được lịch sử' }, 503);
    if (path === '/credit-policy') return (blocksOk || policyOk) ? policyBody() : json({ error: 'Không đọc được định mức' }, 503);
    return listPage();
  });
  await harness.signIn();

  // Hai lượt liên tiếp lỗi grants/policy: lỗi phải được ghi đúng theo từng khối.
  for (const round of [1, 2]) {
    await harness.store.getState().loadAccountDetail(ownerId);
    const { accountDetail } = harness.store.getState();
    assert.deepEqual(accountDetail.errors.grants, { message: 'Không đọc được lịch sử', status: 503 }, `lượt ${round}`);
    assert.deepEqual(accountDetail.errors.policy, { message: 'Không đọc được định mức', status: 503 }, `lượt ${round}`);
    assert.deepEqual(accountDetail.grants, [], `lượt ${round}`);
    assert.equal(accountDetail.policy, null, `lượt ${round}`);
  }

  // Lượt này profile lỗi: không gọi lại API phụ, lỗi của hai khối phải còn nguyên.
  profileStatus = 503;
  const before = harness.calls.length;
  await harness.store.getState().loadAccountDetail(ownerId);
  assert.deepEqual(harness.calls.slice(before).map(([, path]) => path), [`/users/${ownerId}`]);
  const failed = harness.store.getState().accountDetail;
  assert.deepEqual(failed.errors.profile, { message: 'Máy chủ bận', status: 503 });
  assert.deepEqual(failed.errors.grants, { message: 'Không đọc được lịch sử', status: 503 });
  assert.deepEqual(failed.errors.policy, { message: 'Không đọc được định mức', status: 503 });
  assert.equal(failed.loading, false);

  // Chỉ grants đọc lại được: xóa đúng lỗi grants, giữ lỗi policy của khối chưa đọc lại.
  profileStatus = 200;
  grantsOk = true;
  await harness.store.getState().loadAccountDetail(ownerId);
  const partial = harness.store.getState().accountDetail;
  assert.equal(partial.errors.grants, undefined);
  assert.deepEqual(partial.errors.policy, { message: 'Không đọc được định mức', status: 503 });
  assert.deepEqual(partial.grants, []);

  // Rồi chỉ policy đọc lại được: lỗi policy cũng phải được xóa đúng lúc khối đó thành công.
  policyOk = true;
  await harness.store.getState().loadAccountDetail(ownerId);
  assert.equal(harness.store.getState().accountDetail.errors.policy, undefined);

  // Hồi phục hoàn toàn: grants rỗng là rỗng thật nên không còn lỗi.
  blocksOk = true;
  await harness.store.getState().loadAccountDetail(ownerId);
  const recovered = harness.store.getState().accountDetail;
  assert.deepEqual(recovered.errors, {});
  assert.deepEqual(recovered.grants, []);
  assert.equal(recovered.policy.manual7Credits, 70);
});

// F1 (final review): response muộn (hoặc 4xx) của R1 không được xóa pending R2.
// Trước fix, closure clear chỉ so session rồi xóa cả entry theo account ID.
test('F1: response muộn của R1 không xóa pending R2 (cả grantPro và grantCredits)', async () => {
  const variants = [
    { name: 'grantPro', pendingKey: 'pendingProGrants', suffix: '/pro-grants', first: { days: 7, reason: 'Hỗ trợ' }, second: { days: 30, reason: 'Đã sửa' } },
    { name: 'grantCredits', pendingKey: 'pendingCreditGrants', suffix: '/credit-grants', first: { entitlementId: 'ent-play', credits: 100, reason: 'Đền bù' }, second: { entitlementId: 'ent-manual', credits: 200, reason: 'Bù lỗi' } },
  ];
  for (const variant of variants) {
    for (const late of ['success', '400']) {
      const label = `${variant.name}/${late}`;
      const firstPost = deferred();
      const posts = [];
      const harness = createHarness((path, options) => {
        if (path.endsWith(variant.suffix) && options.method === 'POST') {
          posts.push(JSON.parse(options.body));
          if (posts.length === 1) return firstPost.promise; // R1 chưa trả
          if (posts.length === 2) return json({ grant: { id: 'replay-r1' } }); // replay R1 thành công
          if (posts.length === 3) return json({ error: 'Máy chủ bận' }, 503); // R2 chưa xác nhận
          return json({ grant: { id: 'retry-r2' } });
        }
        return listPage();
      });
      await harness.signIn();
      const actions = harness.store.getState();
      const firstCall = actions[variant.name](ownerId, variant.first);
      const r1 = harness.store.getState()[variant.pendingKey][ownerId];
      assert.ok(r1?.requestId, label);

      // Rời trang rồi quay lại: form mới replay đúng pending R1, không dùng fields mới.
      await actions[variant.name](ownerId, variant.second);
      assert.equal(posts.length, 2, label);
      assert.deepEqual(posts[1], posts[0], label);
      assert.equal(harness.store.getState()[variant.pendingKey][ownerId], undefined, label);

      // R2 là yêu cầu mới; server 503 nên kết quả chưa xác nhận và store phải giữ R2.
      await assert.rejects(actions[variant.name](ownerId, variant.second), { status: 503 }, label);
      const r2 = harness.store.getState()[variant.pendingKey][ownerId];
      assert.ok(r2?.requestId, label);
      assert.notEqual(r2.requestId, r1.requestId, `${label}: R2 phải có requestId mới`);
      assert.equal(posts[2].requestId, r2.requestId, label);

      // Response của R1 tới muộn: không được xóa pending R2.
      firstPost.resolve(late === 'success' ? json({ grant: { id: 'late-r1' } }) : json({ error: 'Yêu cầu không hợp lệ' }, 400));
      if (late === 'success') await firstCall;
      else await assert.rejects(firstCall, { status: 400 }, label);
      assert.deepEqual(harness.store.getState()[variant.pendingKey][ownerId], r2, `${label}: pending R2 phải nguyên vẹn`);

      // Lần thử tiếp theo phải replay đúng requestId/body R2, không sinh request mới.
      await actions[variant.name](ownerId, { ...variant.second, reason: 'Field mới không được dùng' });
      assert.deepEqual(posts[3], posts[2], `${label}: retry phải replay đúng R2`);
      assert.equal(harness.store.getState()[variant.pendingKey][ownerId], undefined, label);
    }
  }
});

test('refresh gặp profile 404 xóa dữ liệu cũ để không hiện hồ sơ đã bị loại', async () => {
  let missing = false;
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return missing ? json({ error: 'Không tìm thấy tài khoản' }, 404) : profile();
    if (path.endsWith('/credits')) return creditsBody();
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  await harness.store.getState().loadAccountDetail(ownerId);
  missing = true;
  const before = harness.calls.length;
  await harness.store.getState().loadAccountDetail(ownerId);
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.account, null);
  assert.equal(accountDetail.credits, null);
  assert.deepEqual(accountDetail.grants, []);
  assert.equal(accountDetail.policy, null);
  assert.deepEqual(accountDetail.errors.profile, { message: 'Không tìm thấy tài khoản', status: 404 });
  assert.deepEqual(harness.calls.slice(before).map(([, path]) => path), [`/users/${ownerId}`]);
});

test('loadAccountDetail không xóa pending grant hay bộ lọc danh sách', async () => {
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path.endsWith('/credits')) return creditsBody();
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn();
  harness.store.setState({ pendingProGrants: { [ownerId]: { requestId: 'request-1', days: 7, reason: 'Hỗ trợ' } }, filters: { query: 'a', role: 'admin', status: 'active', page: 2, pageSize: 10 } });
  await harness.store.getState().loadAccountDetail(ownerId);
  assert.equal(harness.store.getState().pendingProGrants[ownerId].requestId, 'request-1');
  assert.equal(harness.store.getState().filters.page, 2);
});

// P1 (review round 1): đổi phiên không qua logout phải xóa dữ liệu chi tiết của phiên cũ.
test('login phiên viewer trực tiếp (không logout) xóa ngay dữ liệu chi tiết của owner', async () => {
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path.endsWith('/credits')) return creditsBody(999);
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn('owner');
  await harness.store.getState().loadAccountDetail(ownerId);
  assert.equal(harness.store.getState().accountDetail.credits.summary.totalAvailable, 999);
  assert.equal(harness.store.getState().accountDetail.grants.length, 1);
  assert.equal(harness.store.getState().accountDetail.policy.manual7Credits, 70);

  await harness.signIn('viewer');
  // Xóa ngay khi chấp nhận phiên mới, không chờ tải lại.
  assert.deepEqual(harness.store.getState().accountDetail, { id: null, account: null, credits: null, grants: [], policy: null, loading: false, errors: {} });

  await harness.store.getState().loadAccountDetail(ownerId);
  const { accountDetail } = harness.store.getState();
  assert.deepEqual(harness.calls.map(([, path]) => path), [`/users/${ownerId}`]);
  assert.equal(harness.store.getState().session.role, 'viewer');
  assert.equal(accountDetail.account.id, ownerId);
  assert.equal(accountDetail.credits, null);
  assert.deepEqual(accountDetail.grants, []);
  assert.equal(accountDetail.policy, null);
  assert.equal(accountDetail.loading, false);
});

test('session bị thay trực tiếp bằng setState cũng bị coi là phiên mới khi tải chi tiết', async () => {
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path.endsWith('/credits')) return creditsBody(999);
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn('owner');
  await harness.store.getState().loadAccountDetail(ownerId);
  assert.equal(harness.store.getState().accountDetail.credits.summary.totalAvailable, 999);

  // Không qua setSession/clearSession: mô phỏng code khác ghi đè session trực tiếp.
  harness.store.setState({ session: { username: 'viewer@example.com', role: 'viewer', token: 'viewer-token' } });
  await harness.store.getState().loadAccountDetail(ownerId);
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.credits, null);
  assert.deepEqual(accountDetail.grants, []);
  assert.equal(accountDetail.policy, null);
  assert.equal(accountDetail.account.id, ownerId);
});

test('đổi phiên khi request chi tiết còn chạy: response cũ không ghi lại dữ liệu owner', async () => {
  const staleCredits = deferred();
  const staleStarted = deferred();
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path === `/users/${ownerId}/credits`) { staleStarted.resolve(); return staleCredits.promise; }
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn('owner');
  const running = harness.store.getState().loadAccountDetail(ownerId);
  await staleStarted.promise;
  await harness.signIn('viewer');
  staleCredits.resolve(creditsBody(999));
  await running;
  assert.deepEqual(harness.store.getState().accountDetail, { id: null, account: null, credits: null, grants: [], policy: null, loading: false, errors: {} });
});

// P2 (review round 1): loading phải còn true khi API phụ chưa xong; profile có thể render sớm.
test('loading giữ true trong lúc API phụ đang chạy, chỉ false khi mọi khối kết thúc', async () => {
  const slowCredits = deferred();
  const creditsStarted = deferred();
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile();
    if (path === `/users/${ownerId}/credits`) { creditsStarted.resolve(); return slowCredits.promise; }
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn('owner');
  const running = harness.store.getState().loadAccountDetail(ownerId);
  await creditsStarted.promise;
  const during = harness.store.getState().accountDetail;
  assert.equal(during.account.id, ownerId); // profile đã có để UI render hồ sơ
  assert.equal(during.credits, null); // khối phụ chưa xong
  assert.equal(during.loading, true); // loading phản ánh lifecycle còn chạy
  assert.deepEqual(during.errors, {});
  slowCredits.resolve(creditsBody(30));
  await running;
  const after = harness.store.getState().accountDetail;
  assert.equal(after.credits.summary.totalAvailable, 30);
  assert.equal(after.loading, false);
});

test('loading về false ngay khi không có API phụ (viewer, tài khoản web)', async () => {
  for (const { role, provider } of [{ role: 'viewer', provider: 'google' }, { role: 'owner', provider: 'web' }]) {
    const harness = createHarness(() => profile(ownerId, { provider }), { role });
    await harness.signIn();
    await harness.store.getState().loadAccountDetail(ownerId);
    assert.equal(harness.store.getState().accountDetail.loading, false, `${role}/${provider}`);
    assert.equal(harness.store.getState().accountDetail.account.provider, provider);
  }
});

test('cùng phiên tải lại cùng ID khi tài khoản chuyển thành web thì xóa credits/grants/policy', async () => {
  let isWeb = false;
  const harness = createHarness(path => {
    if (path === `/users/${ownerId}`) return profile(ownerId, isWeb ? { provider: 'web' } : {});
    if (path.endsWith('/credits')) return creditsBody(999);
    if (path.endsWith('/pro-grants')) return grantsBody();
    if (path === '/credit-policy') return policyBody();
    return listPage();
  });
  await harness.signIn('owner');
  await harness.store.getState().loadAccountDetail(ownerId);
  assert.equal(harness.store.getState().accountDetail.credits.summary.totalAvailable, 999);
  isWeb = true;
  await harness.store.getState().loadAccountDetail(ownerId);
  const { accountDetail } = harness.store.getState();
  assert.equal(accountDetail.account.provider, 'web');
  assert.equal(accountDetail.credits, null);
  assert.deepEqual(accountDetail.grants, []);
  assert.equal(accountDetail.policy, null);
  assert.equal(accountDetail.loading, false);
});
