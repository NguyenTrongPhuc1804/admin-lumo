// Parser hash thuần cho nhóm trang "accounts" (không phụ thuộc router).
// - Hash rỗng, "#" và "#accounts": danh sách (accountId null).
// - "#accounts/<24 hex>": chi tiết đúng tài khoản đó.
// - Thiếu/sai segment, segment thừa, ID sai định dạng: invalid true.
// - Hash của trang khác (#models, #quotas, ...): page null để App tự xử lý như hiện tại.
const objectId = /^[0-9a-fA-F]{24}$/;

// MongoDB ObjectId không phân biệt hoa/thường, nhưng JS so chuỗi thì có. Chỉ chuẩn hóa khi giá
// trị đúng định dạng ObjectId; giá trị khác giữ nguyên để không "đổi" dữ liệu lạ.
export const canonicalAccountId = (value) => (typeof value === 'string' && objectId.test(value) ? value.toLowerCase() : typeof value === 'string' ? value : '');

// Cùng một tài khoản hay không, sau khi đã chuẩn hóa. Rỗng/không xác định luôn là "khác".
export const sameAccountId = (left, right) => Boolean(canonicalAccountId(left)) && canonicalAccountId(left) === canonicalAccountId(right);

const listRoute = () => ({ page: 'accounts', accountId: null, invalid: false });
const invalidRoute = () => ({ page: 'accounts', accountId: null, invalid: true });

// accountId trả về đúng chuỗi trong hash (không lowercases) để giữ hợp đồng parser;
// nơi so identity dùng canonicalAccountId/sameAccountId.
export function parseAccountRoute(hash) {
  const text = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  if (text === '') return listRoute();
  const segments = text.split('/');
  if (segments[0] !== 'accounts') return { page: null, accountId: null, invalid: false };
  if (text === 'accounts') return listRoute();
  // Chỉ nhận đúng 2 segment "accounts/<24 hex>". Không decode URL nên ID chứa
  // dấu slash hoặc ký tự encode (%xx) rơi vào nhánh invalid thay vì bị hiểu sai.
  if (segments.length === 2 && objectId.test(segments[1])) return { page: 'accounts', accountId: segments[1], invalid: false };
  return invalidRoute();
}
