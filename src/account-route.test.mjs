import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalAccountId, parseAccountRoute, sameAccountId } from './utils/account-route.mjs';

const detailId = '507f1f77bcf86cd799439011';

const list = { page: 'accounts', accountId: null, invalid: false };
const detail = { page: 'accounts', accountId: detailId, invalid: false };
const invalid = { page: 'accounts', accountId: null, invalid: true };
const notAccounts = { page: null, accountId: null, invalid: false };

test('hash rỗng, # và #accounts là danh sách', () => {
  assert.deepEqual(parseAccountRoute(''), list);
  assert.deepEqual(parseAccountRoute('#'), list);
  assert.deepEqual(parseAccountRoute('#accounts'), list);
  assert.deepEqual(parseAccountRoute(undefined), list);
});

test('#accounts/<24 hex> là trang chi tiết', () => {
  assert.deepEqual(parseAccountRoute(`#accounts/${detailId}`), detail);
  assert.deepEqual(parseAccountRoute(`#accounts/${detailId.toUpperCase()}`), { ...detail, accountId: detailId.toUpperCase() });
});

test('segment thiếu hoặc sai định dạng là route không hợp lệ', () => {
  const malformed = [
    '#accounts/',
    '#accounts/user-1',
    '#accounts/507f1f77bcf86cd79943901',
    '#accounts/507f1f77bcf86cd7994390111',
    '#accounts/507f1f77bcf86cd79943901g',
    `#accounts/%35${detailId.slice(2)}`,
    `#accounts/${detailId}?tab=grants`,
  ];
  for (const hash of malformed) assert.deepEqual(parseAccountRoute(hash), invalid, hash);
});

test('segment thừa sau ID là route không hợp lệ, ID không chứa dấu slash', () => {
  assert.deepEqual(parseAccountRoute(`#accounts/${detailId}/`), invalid);
  assert.deepEqual(parseAccountRoute(`#accounts/${detailId}/grants`), invalid);
  assert.deepEqual(parseAccountRoute(`#accounts/${detailId}//`), invalid);
});

test('hash ngoài nhóm accounts được trả page null để App tự xử lý', () => {
  assert.deepEqual(parseAccountRoute('#models'), notAccounts);
  assert.deepEqual(parseAccountRoute('#quotas'), notAccounts);
  assert.deepEqual(parseAccountRoute('#accounts-archive'), notAccounts);
  assert.deepEqual(parseAccountRoute(`#accounts2/${detailId}`), notAccounts);
});

// Task 4: App dùng nguyên accountId làm key (session + ID) và gọi GET /users/<id>;
// hash có/không có dấu # đầu đều phải ra cùng kết quả để link nội trang và URL dán tay khớp nhau.
test('accountId trả về đúng chuỗi trong hash để App dùng làm key và gọi API chi tiết', () => {
  assert.equal(parseAccountRoute(`#accounts/${detailId}`).accountId, detailId);
  assert.equal(parseAccountRoute(`accounts/${detailId}`).accountId, detailId);
  assert.equal(parseAccountRoute(`#accounts/${detailId.toUpperCase()}`).accountId, detailId.toUpperCase());
  assert.equal(parseAccountRoute(`#accounts/${detailId}`).invalid, false);
  assert.equal(parseAccountRoute(`#accounts/${detailId}/`).accountId, null);
});

// Task4 fix2 (R3): parser KHÔNG lowercases ID — giữ nguyên chuỗi trong hash làm hợp đồng,
// còn so sánh identity dùng canonicalAccountId/sameAccountId bên dưới.
test('parser giữ nguyên chữ hoa của ID; canonical dùng riêng khi so identity', () => {
  const upper = detailId.toUpperCase();
  assert.equal(parseAccountRoute(`#accounts/${upper}`).accountId, upper, 'parser giữ nguyên chữ hoa trong URL');
  assert.equal(parseAccountRoute(`#accounts/${upper}`).invalid, false);
  assert.equal(canonicalAccountId(upper), detailId);
  assert.equal(canonicalAccountId(detailId), detailId);
  assert.equal(sameAccountId(upper, detailId), true);
  assert.equal(sameAccountId(detailId, detailId), true);
  // ID thật sự khác vẫn khác.
  assert.equal(sameAccountId('507f1f77bcf86cd799439012', detailId), false);
  // Giá trị không phải ObjectId không bị "chuẩn hóa" thành chuỗi khác rỗng.
  assert.equal(canonicalAccountId('user-1'), 'user-1');
  assert.equal(canonicalAccountId(undefined), '');
  assert.equal(sameAccountId(null, detailId), false);
  assert.equal(sameAccountId(detailId, null), false);
  // ID sai định dạng vẫn là route invalid, không được nhận nhờ canonical.
  assert.equal(parseAccountRoute('#accounts/507F1F77BCF86CD79943901').invalid, true);
});
