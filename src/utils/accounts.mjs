export const roles = {
  admin: ['Admin', 'shield_person', 'bg-lavender text-violet-950'],
  user: ['Người dùng', 'person', 'bg-panel text-muted'],
};

export const statuses = { active: 'Hoạt động', blocked: 'Tạm khóa' };

// Nhãn provider thật của hệ thống (User.provider: google | facebook | password | web).
export const providerLabels = {
  google: 'Google',
  facebook: 'Facebook',
  password: 'Email & mật khẩu',
  web: 'Chỉ dùng web',
};

export const providerLabel = (account) => providerLabels[account?.provider] ?? '—';

// Định dạng ngày/giờ theo giờ Việt Nam để danh sách và trang chi tiết hiển thị giống nhau.
const dayFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' });
const timeFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' });
const countFormat = new Intl.NumberFormat('en-US');

export const formatDay = (value) => (value ? dayFormat.format(new Date(value)) : '—');
export const formatDateTime = (value) => (value ? timeFormat.format(new Date(value)) : '—');
export const formatCount = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  return Number.isFinite(Number(value)) ? countFormat.format(Number(value)) : '—';
};

// Quyền khóa/mở khóa dùng chung cho danh sách và trang chi tiết.
// Server vẫn là nơi quyết định cuối cùng; hàm này chỉ ẩn thao tác không được phép.
export function canChangeAccountStatus(session, account) {
  if (!session || session.mustChangePassword) return false;
  if (!account || account.provider === 'web') return false;
  if (session.role !== 'owner' && session.role !== 'admin') return false;
  if (session.userId && String(session.userId) === String(account.id)) return false;
  if (session.role === 'admin' && (account.role === 'admin' || account.webAdminGranted)) return false;
  return true;
}

// Trạng thái một khối dữ liệu đọc từ API. Phân biệt rõ để UI không kết luận khi chưa có dữ liệu:
// - loading: đang tải lần đầu (chưa có dữ liệu)
// - error: lần đọc gần nhất lỗi
// - ready: đã đọc thành công
// - unknown: không còn request đang chạy nhưng cũng không có dữ liệu và không có lỗi
export function blockState({ data, loading, error }) {
  if (error) return 'error';
  if (data) return 'ready';
  if (loading) return 'loading';
  return 'unknown';
}

// Thông điệp sau khi đọc lại dữ liệu. Sau một thao tác đã lưu thành công (afterSave) thì
// phải nói rõ "đã lưu" và chỉ mời đọc lại, tuyệt đối không mời gửi lại thao tác.
export function describeRefresh(errors = {}, { afterSave = true } = {}) {
  const failed = Object.keys(errors ?? {});
  if (!failed.length) return { tone: 'success', message: 'Đã cập nhật dữ liệu mới nhất.', retry: false };
  if (!afterSave) return { tone: 'warning', message: 'Chưa tải lại được dữ liệu mới nhất. Bấm Thử lại để đọc lại.', retry: true };
  return {
    tone: 'warning',
    message: 'Đã lưu thay đổi nhưng chưa tải lại được dữ liệu mới nhất. Bấm Thử lại để đọc lại dữ liệu; thao tác vừa rồi không cần gửi lại.',
    retry: true,
  };
}
