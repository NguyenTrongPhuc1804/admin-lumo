import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AdminShell } from './components/AdminShell.jsx';
import { AccountDetailPage } from './pages/AccountDetailPage.jsx';
import { AccountsPage } from './pages/AccountsPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { ModelsPage } from './pages/ModelsPage.jsx';
import { QuotaPolicyPage } from './pages/QuotaPolicyPage.jsx';
import { useAdminStore } from './store/adminStore.mjs';
import { parseAccountRoute } from './utils/account-route.mjs';

// Hash là router duy nhất của app: #accounts là danh sách, #accounts/<24 hex> là chi tiết.
// Hash lạ vẫn rơi về trang Tài khoản như trước (kể cả khi không đủ quyền xem Models/Quotas).
function InvalidAccountRoute() {
  return <section aria-label="Route tài khoản không hợp lệ" className="grid gap-3 rounded-2xl border border-rose-200 bg-white p-5 shadow-sm">
    <p role="alert" className="text-sm font-semibold text-danger">Đường dẫn tài khoản không hợp lệ.</p>
    <p className="text-xs text-slate-500">Mã tài khoản không đúng định dạng nên không thể mở hồ sơ. Chọn lại tài khoản từ danh sách để xem chi tiết.</p>
    <a href="#accounts" className="w-fit rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white">Quay lại danh sách tài khoản</a>
  </section>;
}

export function App() {
  const session = useAdminStore((state) => state.session);
  const checking = useAdminStore((state) => state.checking);
  const restoreSession = useAdminStore((state) => state.restoreSession);
  const logout = useAdminStore((state) => state.logout);
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => { restoreSession(); }, [restoreSession]);
  // Nghe hashchange để Back/Forward và link nội trang hoạt động mà không cần reload.
  useEffect(() => {
    function syncHash() { setHash(window.location.hash); }
    window.addEventListener('hashchange', syncHash);
    // Gỡ listener khi App unmount để Back/Forward không gắn trùng qua nhiều lần mount.
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);
  if (checking) return <p className="p-6" role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (!session) return <LoginPage />;

  async function signOut() {
    try {
      await logout();
      toast.success('Đã đăng xuất.');
    } catch (error) {
      toast.error('Đã thoát trên trình duyệt, nhưng chưa xác nhận được đăng xuất trên máy chủ.', { description: error.message });
    }
  }

  if (session.mustChangePassword) return <LoginPage key="change-password" mustChangePassword onLogout={signOut} />;

  const canViewSettings = session.role === 'owner' || session.role === 'admin';
  const isOwner = session.role === 'owner';
  const route = parseAccountRoute(hash);
  const requestedPage = hash.slice(1);
  // Chỉ #accounts* do parseAccountRoute quyết định; hash khác giữ nguyên luật cũ.
  const page = route.page === null && canViewSettings && ['models', 'quotas'].includes(requestedPage) ? requestedPage : 'accounts';
  // Sidebar luôn active mục Tài khoản khi đang xem chi tiết.
  const isDetail = page === 'accounts' && !route.invalid && Boolean(route.accountId);

  return (
    <AdminShell username={session.username} onLogout={signOut} page={page} canViewSettings={canViewSettings}>
      {page === 'models' && <ModelsPage key={`${session.username}:${session.role}`} isOwner={isOwner} />}
      {page === 'quotas' && <QuotaPolicyPage key={`${session.username}:${session.role}`} isOwner={isOwner} />}
      {page === 'accounts' && route.invalid && <InvalidAccountRoute />}
      {isDetail && <AccountDetailPage key={`${session.username}:${session.role}:${route.accountId}`} accountId={route.accountId} />}
      {page === 'accounts' && !route.invalid && !route.accountId && <AccountsPage />}
    </AdminShell>
  );
}
