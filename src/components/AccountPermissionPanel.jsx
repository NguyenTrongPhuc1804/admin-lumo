import { useState } from 'react';
import { toast } from 'sonner';
import { useAdminStore } from '../store/adminStore.mjs';

const successMessage = {
  grant: 'Đã cấp quyền web admin.',
  revoke: 'Đã thu hồi quyền truy cập web.',
  'reset-password': 'Đã đặt lại mật khẩu.',
};

// Quyền web hiện có, tách khỏi AccountsPage. Không thêm chức năng mới.
// Điều kiện giữ đúng như bản cũ và như server:
// - grant/reset trên tài khoản ứng dụng cần provider 'google' + active + có email (server trả 400 nếu sai).
// - revoke không áp điều kiện Google/active (server chỉ cần đang có webAdmin).
// - tài khoản web độc lập (provider 'web') không bị áp điều kiện Google/active.
export function permissionOptions(account) {
  if (!account) return { web: false, grant: false, resetPassword: false, revoke: false, role: false };
  if (account.provider === 'web') return { web: true, grant: false, resetPassword: true, revoke: true, role: true };
  const googleActive = account.provider === 'google' && account.status === 'active';
  const hasWebAdmin = Boolean(account.webAdminGranted);
  return {
    web: false,
    grant: Boolean(googleActive && account.email && !hasWebAdmin),
    resetPassword: Boolean(googleActive && hasWebAdmin),
    revoke: hasWebAdmin,
    role: false,
  };
}

// Xử lý submit form quyền. Tách khỏi JSX để test không cần DOM.
export async function submitPermissionForm({ form, account, action, actions }) {
  const isWeb = account.provider === 'web';
  const password = form?.password?.value ?? undefined;
  if (action !== 'revoke' && !String(password ?? '').trim()) return { error: 'Vui lòng nhập mật khẩu tạm.' };
  try {
    const result = !isWeb ? await actions.changeWebAdmin(account.id, action, password)
      : action === 'revoke' ? await actions.revokeWebAccount(account.id)
        : await actions.resetWebAccountPassword(account.id, password);
    if (!result) return { error: 'Bạn không có quyền thực hiện thao tác này.' };
    return { ok: true, message: successMessage[action] };
  } catch (failure) {
    return { error: failure.message };
  }
}

// Form xác nhận cho một hành động quyền (cấp/thu hồi/đặt lại mật khẩu).
// onBusyChange báo lên panel để khóa action selector/role trong suốt request.
// disabled: panel đang bận (action khác/role đang gửi) — khóa luôn form đang mở để không có
// hai mutation credential chạy song song.
export function PermissionForm({ account, action, onCancel, onDone, onBusyChange = () => {}, disabled = false }) {
  const changeWebAdmin = useAdminStore((state) => state.changeWebAdmin);
  const resetWebAccountPassword = useAdminStore((state) => state.resetWebAccountPassword);
  const revokeWebAccount = useAdminStore((state) => state.revokeWebAccount);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const locked = saving || disabled;
  const isWeb = account.provider === 'web';
  const title = action === 'grant' ? 'Cấp quyền web admin'
    : action === 'revoke' ? (isWeb ? 'Thu hồi quyền truy cập web' : 'Thu hồi quyền web admin')
      : 'Đặt lại mật khẩu';

  async function handleSubmit(event) {
    event.preventDefault();
    if (locked) return;
    const form = event.currentTarget;
    setSaving(true);
    onBusyChange(true);
    setError('');
    const result = await submitPermissionForm({ form, account, action, actions: { changeWebAdmin, resetWebAccountPassword, revokeWebAccount } });
    if (result.error) setError(result.error);
    else {
      form.reset();
      toast.success(result.message);
      onDone?.();
    }
    setSaving(false);
    onBusyChange(false);
  }

  return <form onSubmit={handleSubmit} className="mt-3 grid gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
    <h3 className="text-xs font-bold break-all text-slate-900">{title}: {account.webAdminLoginEmail || account.email}</h3>
    {action === 'revoke'
      ? <p className="text-xs text-slate-600">{isWeb ? 'Tài khoản này sẽ không thể đăng nhập web nữa và các phiên hiện tại sẽ hết hiệu lực.' : 'Phiên web admin hiện tại của tài khoản này sẽ hết hiệu lực.'}</p>
      : <>
        <label htmlFor={`permission-password-${account.id}`} className="text-xs font-semibold text-slate-700">Mật khẩu tạm</label>
        <input id={`permission-password-${account.id}`} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" type="password" name="password" autoComplete="new-password" maxLength={512} required disabled={locked} />
      </>}
    {disabled && !saving && <p role="status" className="text-xs text-slate-600">Đang có thao tác quyền khác chạy. Chờ xong rồi xác nhận.</p>}
    {error && <p role="alert" className="text-xs font-semibold text-danger">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60" disabled={locked}>{saving ? 'Đang lưu…' : 'Xác nhận'}</button>
      <button type="button" className="rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60" disabled={locked} onClick={() => { if (!locked) onCancel?.(); }}>Hủy</button>
    </div>
  </form>;
}

// Panel owner-only: chuyển nguyên logic cấp/thu hồi quyền web, đổi vai trò web và đặt lại mật khẩu.
// Busy: trong khi form con đang gửi, khóa action + đổi role và không cho đổi action (tránh unmount request).
export function AccountPermissionPanel({ account, onChanged, disabled = false, onBusyChange = () => {} }) {
  const changeWebAccountRole = useAdminStore((state) => state.changeWebAccountRole);
  const [action, setAction] = useState(null);
  const [savingChild, setSavingChild] = useState(false);
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState('');
  const options = permissionOptions(account);
  const busy = disabled || savingChild || roleBusy;

  // Báo trạng thái đang lưu lên cấp trang để khóa các action khác (khóa tài khoản, chọn grant).
  function setChildBusy(value) {
    setSavingChild(value);
    onBusyChange(value);
  }

  async function changeRole(role) {
    if (busy) return;
    setRoleBusy(true);
    onBusyChange(true);
    setRoleError('');
    try {
      if (await changeWebAccountRole(account.id, role)) {
        toast.success('Đã cập nhật vai trò tài khoản.');
        onChanged?.();
      }
    } catch (failure) {
      setRoleError(failure.message);
    } finally {
      setRoleBusy(false);
      onBusyChange(false);
    }
  }

  // Nút thao tác hiện theo đúng quyền đang có, không render nút rồi disable.
  const actions = [];
  if (options.grant) actions.push(['grant', 'Cấp quyền web admin', 'bg-emerald-700 text-white']);
  if (options.resetPassword) actions.push(['reset-password', 'Đặt lại mật khẩu', 'bg-slate-100 text-slate-700']);
  if (options.revoke) actions.push(['revoke', 'Thu hồi quyền web admin', 'bg-white text-danger ring-1 ring-rose-200']);

  return <section aria-labelledby="permission-panel-title" className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <h2 id="permission-panel-title" className="text-base font-bold text-slate-900">Quyền truy cập web</h2>
    <p className="text-xs text-slate-500">Cấp quyền cho phép tài khoản dùng thêm bảng quản trị web. Chỉ tài khoản Google đang hoạt động mới cấp hoặc đặt lại mật khẩu được.</p>
    <p className="text-xs text-slate-600 break-all">{account.email || '—'}</p>
    {options.role && <>
      <label htmlFor="web-account-role" className="text-xs font-semibold text-slate-700">Đổi vai trò web</label>
      <select id="web-account-role" className="w-full max-w-xs rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={account.webAdminRole ?? 'viewer'} disabled={busy} onChange={(event) => changeRole(event.target.value)}>
        <option value="viewer">Người dùng</option>
        <option value="admin">Admin</option>
      </select>
    </>}
    {options.web ? <div className="flex flex-wrap gap-2">
      <button type="button" className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60" disabled={busy} onClick={() => { if (!busy) setAction('reset-password'); }}>Đặt lại mật khẩu</button>
      <button type="button" className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-danger ring-1 ring-rose-200 disabled:opacity-60" disabled={busy} onClick={() => { if (!busy) setAction('revoke'); }}>Thu hồi quyền</button>
    </div> : <div className="flex flex-wrap gap-2">
      {actions.map(([key, label, className]) => <button key={key} type="button" className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 ${className}`} disabled={busy} onClick={() => { if (!busy) setAction(key); }}>{label}</button>)}
      {!actions.length && <p className="text-xs text-slate-500">
        {account.provider === 'google'
          ? 'Tài khoản chưa có quyền web và hiện không thể cấp (cần đang hoạt động và có email).'
          : 'Chỉ tài khoản đăng nhập Google mới cấp được quyền web.'}
      </p>}
    </div>}
    {roleError && <p role="alert" className="text-xs font-semibold text-danger">{roleError}</p>}
    {action && <PermissionForm
      key={`${account.id}:${action}`}
      account={account}
      action={action}
      // Panel bận vì lý do khác (role đang lưu, trang đang bận) cũng phải khóa form đang mở.
      // Không cộng savingChild ở đây: form tự biết `saving` của nó, tránh vòng phản hồi.
      disabled={disabled || roleBusy}
      onBusyChange={setChildBusy}
      onCancel={() => { if (!savingChild) setAction(null); }}
      onDone={() => { setAction(null); onChanged?.(); }}
    />}
  </section>;
}
