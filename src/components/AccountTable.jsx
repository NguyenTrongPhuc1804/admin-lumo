import { Icon } from './Icon.jsx';
import { canChangeAccountStatus, formatCount, formatDateTime, formatDay, providerLabel, roles, statuses } from '../utils/accounts.mjs';

// Cột lấy đúng dữ liệu backend đang trả. "Lượt dùng trong ngày" là hạn mức Free theo ngày,
// KHÔNG phải số lượt Pro đã tiêu thụ; Pro chỉ hiển thị hạn gói ở cột riêng.
const columns = ['Người dùng', 'Vai trò', 'Lượt dùng trong ngày', 'Hạn Pro', 'Đăng nhập gần nhất', 'Trạng thái', 'Thao tác'];

// Trang chi tiết là route riêng; mọi vai trò đọc được danh sách đều mở được bằng link thật.
const detailHref = (account) => `#accounts/${account.id}`;

function AccountRow({ account, session, changing, onChangeStatus }) {
  const isWeb = account.provider === 'web';
  const [role, icon, tone] = roles[account.role] ?? roles.user;
  const blocked = account.status === 'blocked';
  const name = account.name || account.email || account.id;
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  const percent = account.dailyLimit > 0 ? Math.round(account.usageCount / account.dailyLimit * 100) : 0;
  // Cùng một predicate với trang chi tiết; server vẫn là nơi quyết định cuối cùng.
  const canBlock = canChangeAccountStatus(session, account);
  const href = detailHref(account);
  const plan = account.plan === 'pro' ? 'Pro' : 'Free';
  return (
    <tr className={`border-b border-slate-100 align-top last:border-b-0 hover:bg-slate-50/70 ${blocked ? 'bg-rose-50/40' : ''}`}>
      <td className="px-3 py-3">
        <div className="flex min-w-56 items-start gap-3">
          <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold ${blocked ? 'bg-rose-100 text-danger' : 'bg-emerald-50 text-emerald-700'}`}>{initials || '—'}</span>
          <div className="min-w-0">
            <a href={href} className={`block font-semibold break-all text-slate-900 hover:text-emerald-700 hover:underline ${blocked ? 'text-danger' : ''}`}>{name}</a>
            {name !== account.email && <span className="mt-0.5 block text-xs break-all text-slate-500">{account.email || '—'}</span>}
            <span className={`mt-1 inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${isWeb ? 'bg-violet-100 text-violet-950' : 'bg-slate-100 text-slate-600'}`}>{providerLabel(account)}</span>
          </div>
        </div>
      </td>
      <td className="px-3 py-3">
        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-bold tracking-wide uppercase ${tone}`}><Icon name={icon} className="text-[13px]" />{role}</span>
      </td>
      <td className="min-w-44 px-3 py-3">
        {isWeb ? '—' : <div className="grid gap-1">
          <div className="flex items-center justify-between gap-2 font-mono text-[11px] font-semibold text-slate-700">
            <span>{account.role === 'admin' ? 'Không giới hạn' : `${formatCount(account.usageCount)} / ${formatCount(account.dailyLimit)}`}</span>
            <span className="text-[11px] font-semibold text-slate-500">{plan}</span>
          </div>
          {account.role !== 'admin' && <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} className={`h-full rounded-full ${percent >= 100 ? 'bg-danger' : 'bg-emerald-700'}`} />
          </div>}
        </div>}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">
        {isWeb ? '—' : <span className="tabular-nums">Hạn Pro: {account.proExpiresAt ? formatDay(account.proExpiresAt) : 'Không có'}</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600"><span className="tabular-nums">{formatDateTime(account.lastLoginAt)}</span></td>
      <td className="px-3 py-3 text-center">
        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-semibold ${blocked ? 'bg-rose-100 text-danger' : account.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{statuses[account.status] ?? 'Chưa xác định'}
        </span>
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap items-center justify-end gap-1">
          <a href={href} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Chi tiết</a>
          {session?.role === 'owner' && !isWeb && <a href={href} className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Quản lý Pro</a>}
          {canBlock && <button type="button" disabled={changing} onClick={() => onChangeStatus(account)}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold shadow-sm disabled:opacity-60 ${blocked ? 'bg-emerald-700 text-white' : 'bg-white text-danger ring-1 ring-rose-200'}`}>
            <Icon name={blocked ? 'lock_open' : 'lock'} className="text-[14px]" />{blocked ? 'Mở khóa' : 'Khóa'}
          </button>}
        </div>
      </td>
    </tr>
  );
}

export function AccountTable({ result, session, pageSize, onPageChange, onPageSizeChange, onChangeStatus, changing = false }) {
  const { rows, total, page, pageCount, start } = result;
  return (
    <section aria-label="Danh sách tài khoản" className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* Cuộn ngang bằng bàn phím trên màn hẹp; bảng giữ độ rộng tối thiểu để không bóp cột. */}
      <div role="region" aria-label="Bảng tài khoản, có thể cuộn ngang" tabIndex={0} className="overflow-x-auto focus-visible:outline-offset-[-2px]">
        <table className="w-full min-w-[920px] text-left text-sm">
          <thead className="bg-slate-50 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
            <tr>
              {columns.map((label, index) => <th scope="col" key={label} className={`px-3 py-3 whitespace-nowrap ${index === 5 ? 'text-center' : ''} ${index === 6 ? 'text-right' : ''}`}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((account) => <AccountRow key={`${account.provider}:${account.id}`} account={account} session={session} changing={changing} onChangeStatus={onChangeStatus} />)}
            {!rows.length && <tr><td colSpan={columns.length} className="p-8 text-center text-sm text-slate-500">Không tìm thấy tài khoản phù hợp.</td></tr>}
          </tbody>
        </table>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-3">
          <span>Hiển thị <strong className="text-slate-900">{total ? `${start + 1}–${start + rows.length}` : '0'}</strong> / {total} tài khoản</span>
          <label className="flex items-center gap-1.5">Dòng/trang:
            <select aria-label="Số dòng mỗi trang" className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono" value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}>
              {[5, 10, 25].map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>
        <nav aria-label="Phân trang tài khoản" className="flex items-center gap-1">
          <button type="button" aria-label="Trang trước" disabled={page === 1} onClick={() => onPageChange(page - 1)}
            className="grid size-8 place-items-center rounded-lg bg-white text-slate-600 shadow-sm disabled:opacity-40"><Icon name="chevron_left" /></button>
          {Array.from({ length: Math.min(5, pageCount) }, (_, index) => Math.max(1, Math.min(page - 2, pageCount - 4)) + index).map((number) => (
            <button key={number} type="button" aria-label={`Trang ${number}`} aria-current={page === number ? 'page' : undefined} onClick={() => onPageChange(number)}
              className={`size-8 rounded-lg font-mono font-semibold ${page === number ? 'bg-emerald-700 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'}`}>{number}</button>
          ))}
          <button type="button" aria-label="Trang sau" disabled={page === pageCount} onClick={() => onPageChange(page + 1)}
            className="grid size-8 place-items-center rounded-lg bg-white text-slate-600 shadow-sm disabled:opacity-40"><Icon name="chevron_right" /></button>
        </nav>
      </footer>
    </section>
  );
}
