import { toast } from 'sonner';
import { AccountTable } from '../components/AccountTable.jsx';
import { Icon } from '../components/Icon.jsx';
import { WebAccountCreateButton } from '../components/WebAccountsSection.jsx';
import { useAdminStore } from '../store/adminStore.mjs';
import { canChangeAccountStatus, roles, statuses } from '../utils/accounts.mjs';

// Trang danh sách chỉ giữ lọc/tìm kiếm/phân trang và khóa nhanh.
// Cấp Pro, cấp lượt và quản trị quyền web đều chuyển sang trang chi tiết.
export function AccountsPage() {
  const {
    session, filters, result, update, reset, goToPage, loading, listError, load,
    changeStatus, changing,
  } = useAdminStore();
  const isOwner = session.role === 'owner';

  async function confirmStatus(account) {
    // Chặn lần nữa ở đây: server vẫn là nơi quyết định cuối cùng.
    if (changing || !canChangeAccountStatus(session, account)) return;
    const action = account.status === 'blocked' ? 'Mở khóa' : 'Khóa';
    const name = account.name || account.email || account.id;
    if (!window.confirm(`${action} tài khoản ${name}?`)) return;
    try {
      if (await changeStatus(account)) toast.success(`Đã ${action.toLowerCase()} tài khoản ${name}.`);
    } catch (error) {
      toast.error(error.message);
    }
  }

  return (
    <>
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Quản lý Tài khoản</h1>
          <p className="mt-1 max-w-[70ch] text-sm text-slate-500">Quản trị phân quyền, trạng thái kích hoạt và theo dõi mức tiêu thụ tài nguyên theo người dùng.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isOwner && <WebAccountCreateButton disabled={changing} />}
        </div>
      </section>
      <section aria-label="Lọc tài khoản" className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <label className="relative min-w-0 basis-full lg:flex-1">
          <span className="sr-only">Tìm tài khoản</span>
          <Icon name="search" className="pointer-events-none absolute top-3 left-3 text-muted" />
          <input type="search" className="control w-full pl-10" placeholder="Tìm theo email, họ tên hoặc User ID..." value={filters.query} onChange={(event) => update('query', event.target.value)} />
        </label>
        <select aria-label="Vai trò" className="control max-w-full" value={filters.role} onChange={(event) => update('role', event.target.value)}>
          <option value="">Tất cả vai trò</option>
          {['user', 'admin'].map((key) => <option key={key} value={key}>{roles[key][0]}</option>)}
        </select>
        <select aria-label="Trạng thái" className="control max-w-full" value={filters.status} onChange={(event) => update('status', event.target.value)}>
          <option value="">Tất cả trạng thái</option>
          {['active', 'blocked'].map((key) => <option key={key} value={key}>{statuses[key]}</option>)}
        </select>
        <button type="button" className="soft-button h-10" aria-label="Đặt lại bộ lọc" title="Đặt lại bộ lọc" onClick={reset}><Icon name="restart_alt" /></button>
      </section>
      {listError && <p role="alert" className="text-danger">{listError} <button type="button" className="soft-button" onClick={load}>Thử lại</button></p>}
      {loading ? <p role="status">Đang tải tài khoản…</p> : <AccountTable
        result={result}
        session={session}
        pageSize={filters.pageSize}
        onPageChange={goToPage}
        onPageSizeChange={(size) => update('pageSize', size)}
        onChangeStatus={confirmStatus}
        changing={changing}
      />}
    </>
  );
}
