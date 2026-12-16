import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAdminStore } from '../store/adminStore.mjs';
import { AccountPermissionPanel } from '../components/AccountPermissionPanel.jsx';
import { ProGrantForm, ProGrantHistory } from '../components/ProManagement.jsx';
import { CreditGrantForm, CreditSources, CreditHistory } from '../components/CreditManagement.jsx';
import { blockState, canChangeAccountStatus, describeRefresh, formatCount, formatDateTime, formatDay, providerLabel, roles, statuses } from '../utils/accounts.mjs';
import { canonicalAccountId, sameAccountId } from '../utils/account-route.mjs';
const TAB_LABELS = { pro: 'Lịch sử cấp Pro', transactions: 'Giao dịch gần nhất', play: 'Đối soát Google Play' };

// Bàn phím cho tablist: Arrow trái/phải vòng quanh, Home/End tới đầu/cuối.
export function nextTabKey(keys, active, key) {
  if (key === 'Home') return keys[0] ?? null;
  if (key === 'End') return keys[keys.length - 1] ?? null;
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return null;
  const step = key === 'ArrowRight' ? 1 : -1;
  const index = keys.indexOf(active);
  if (index < 0) return keys[0] ?? null;
  return keys[(index + step + keys.length) % keys.length] ?? null;
}

export function HistoryTabs({ tabs, active, onChange }) {
  const keys = tabs.map((tab) => tab.key);
  function handleKeyDown(event, key) {
    const next = nextTabKey(keys, key, event.key);
    if (!next) return;
    event.preventDefault();
    onChange(next);
    document.getElementById(`account-tab-${next}`)?.focus();
  }
  return <div role="tablist" aria-label="Lịch sử và đối soát" className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1">
    {tabs.map(({ key, label }) => <button key={key} type="button" role="tab" id={`account-tab-${key}`}
      aria-selected={key === active} aria-controls={`account-panel-${key}`} tabIndex={key === active ? 0 : -1}
      onClick={() => onChange(key)} onKeyDown={(event) => handleKeyDown(event, key)}
      className={`flex-1 rounded-lg px-3 py-2 text-xs disabled:opacity-60 ${key === active ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'font-medium text-slate-600'}`}>
      {label}
    </button>)}
  </div>;
}

function ProfileCard({ account, summary, showTiles, creditsState }) {
  const [roleLabel, , roleTone] = roles[account.role] ?? roles.user;
  const blocked = account.status === 'blocked';
  const name = account.name || account.email || account.id;
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  const plan = account.plan === 'pro' ? 'Pro' : 'Free';
  return <section aria-label="Hồ sơ tài khoản" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
      <div className="flex min-w-0 items-start gap-4 sm:items-center">
        {account.avatar
          ? <img src={account.avatar} alt="" className="size-14 shrink-0 rounded-2xl border border-slate-200 object-cover" />
          : <span aria-hidden="true" className={`grid size-14 shrink-0 place-items-center rounded-2xl border text-lg font-bold ${blocked ? 'border-rose-200 bg-rose-50 text-danger' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>{initials || '—'}</span>}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold break-all text-slate-900">{name}</h2>
            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${roleTone}`}>{roleLabel}</span>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${blocked ? 'border-rose-200 bg-rose-50 text-danger' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{statuses[account.status] ?? 'Chưa xác định'}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span className="text-slate-600">{providerLabel(account)}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-mono break-all text-slate-500">{account.email || '—'}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-mono break-all text-slate-500">ID: {account.id || '—'}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>Đăng nhập gần nhất: <strong className="font-medium tabular-nums text-slate-700">{formatDateTime(account.lastLoginAt)}</strong></span>
          </div>
        </div>
      </div>
      {showTiles && <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4 xl:min-w-[540px]">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-4 py-3">
          <span className="block text-[11px] font-semibold tracking-wider text-emerald-700 uppercase">Gói hiện tại</span>
          <span className="mt-1 block text-base font-bold text-slate-900">{plan}</span>
          <span className="mt-0.5 block text-[11px] tabular-nums text-emerald-700">{account.proExpiresAt ? `Hết hạn: ${formatDay(account.proExpiresAt)}` : 'Không có hạn Pro'}</span>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Lượt miễn phí hôm nay</span>
          <span className="mt-1 block text-base font-bold tabular-nums text-slate-900">{creditsState === 'ready' ? formatCount(summary?.dailyRemaining) : '—'}</span>
          <span className="mt-0.5 block text-[11px] text-slate-500">{creditsState === 'ready' ? (summary?.dailyRemaining ? 'Còn dùng trong ngày' : 'Đã dùng hết hoặc đang dùng Pro') : 'Chưa có dữ liệu lượt'}</span>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Lượt thưởng</span>
          <span className="mt-1 block text-base font-bold tabular-nums text-slate-900">{creditsState === 'ready' ? formatCount(summary?.rewardRemaining) : '—'}</span>
          <span className="mt-0.5 block text-[11px] text-slate-500">{creditsState === 'ready' ? 'Không hết hạn' : 'Chưa có dữ liệu lượt'}</span>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Giữ ngoại tuyến</span>
          <span className="mt-1 block text-base font-bold tabular-nums text-slate-900">{creditsState === 'ready' ? formatCount(summary?.offlineReserved) : '—'}</span>
          <span className="mt-0.5 block text-[11px] text-slate-500">{creditsState === 'ready' ? 'Lượt đã giữ cho dịch ngoại tuyến' : 'Chưa có dữ liệu lượt'}</span>
        </div>
      </div>}
    </div>
  </section>;
}

const BLOCK_NOTICE = {
  loading: 'Đang tải số dư Pro…',
  unknown: 'Chưa đọc được số dư Pro.',
};

function ProBalance({ summary, state, error, busy, onRetry }) {
  if (state !== 'ready') return <section aria-labelledby="pro-balance-title" className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <h2 id="pro-balance-title" className="text-base font-bold text-slate-900">Lượt Pro</h2>
    {state === 'error'
      ? <p role="alert" className="text-xs font-semibold text-danger">{error?.message || 'Không đọc được số dư Pro.'} {onRetry && <button type="button" className="ml-2 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200" disabled={busy} onClick={onRetry}>Thử lại</button>}</p>
      : <p role="status" className="text-xs text-slate-500">{BLOCK_NOTICE[state] ?? BLOCK_NOTICE.unknown}</p>}
  </section>;

  const granted = Number(summary?.proGranted ?? 0);
  const remaining = Number(summary?.proRemaining ?? 0);
  const percent = granted > 0 ? Math.min(100, Math.round((remaining / granted) * 100)) : 0;
  const entitlements = summary?.entitlements ?? [];
  return <section aria-labelledby="pro-balance-title" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <h2 id="pro-balance-title" className="text-base font-bold text-slate-900">Lượt Pro</h2>
    <div className="flex items-center justify-between text-xs">
      <span className="font-semibold text-slate-700">Số dư Pro hiện tại</span>
      <span className="font-mono font-bold tabular-nums text-slate-900">{`${formatCount(remaining)} / ${formatCount(granted)}`}</span>
    </div>
    <div aria-hidden="true" className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
      <div style={{ width: `${percent}%` }} className="h-2 rounded-full bg-emerald-700" />
    </div>
    {!entitlements.length ? <p className="text-xs text-slate-500">Chưa có quyền lợi Pro hoặc đã hết hạn. Tài khoản đang dùng lượt Free.</p> : <ul className="grid gap-1.5">
      {entitlements.map((entitlement) => <li key={entitlement.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
        <span className="font-semibold text-slate-700">{entitlement.source}</span>
        <span className="text-slate-500">Hạn: {formatDateTime(entitlement.expiresAt)}</span>
      </li>)}
    </ul>}
  </section>;
}

// Toàn bộ phần hiển thị của trang chi tiết. Nhận dữ liệu qua props để render tĩnh trong test.
export function AccountDetailView({
  session, accountId, detail, tab = 'pro', notice = null, revokeGrant = null, proBusy = false,
  pendingPro = null, pendingCredit = null, statusBusy = false, titleRef = null,
  onTabChange, onReload, onChanged, onRevokeGrant, onCancelRevoke, onToggleStatus, onFormBusy = () => {},
}) {
  const account = detail?.account ?? null;
  const errors = detail?.errors ?? {};
  const role = session?.role;
  const isOwner = role === 'owner';
  const isAdmin = role === 'admin';
  const isWeb = account?.provider === 'web';
  const canSeeCredits = !isWeb && (isOwner || isAdmin);
  const canSeePro = !isWeb && isOwner;
  const summary = detail?.credits?.summary ?? null;
  const loading = Boolean(detail?.loading);
  // Trạng thái từng khối: không đoán "rỗng" hay "0" khi khối chưa đọc thành công.
  const creditsState = blockState({ data: detail?.credits ?? null, loading, error: errors.credits ?? null });
  const grantsState = errors.grants ? 'error' : loading ? 'loading' : 'ready';

  const availableTabs = canSeePro ? ['pro', 'transactions', 'play'] : ['transactions', 'play'];
  const activeTab = availableTabs.includes(tab) ? tab : availableTabs[0];
  const tabList = availableTabs.map((key) => ({ key, label: TAB_LABELS[key] }));

  return <div className="grid gap-5">
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <a href="#accounts" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-600 shadow-sm hover:bg-slate-50">Quay lại Quản lý Tài khoản</a>
        <span aria-hidden="true" className="text-slate-300">/</span>
        <span className="font-medium text-slate-500">Chi tiết &amp; Quản lý Pro</span>
        <span aria-hidden="true" className="text-slate-300">/</span>
        <span className="font-mono break-all font-medium text-slate-700">{account?.email || accountId}</span>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 ref={titleRef} tabIndex={-1} className="text-2xl font-bold tracking-tight text-slate-900">Chi tiết Tài khoản &amp; Quản lý Pro</h1>
          <p className="mt-1 text-sm text-slate-500">Hồ sơ, gói Pro, nguồn lượt và lịch sử giao dịch của người dùng. Dữ liệu chỉ cập nhật khi tải trang, sau thao tác thành công hoặc khi bấm Tải lại.</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button type="button" className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-sm disabled:opacity-60" disabled={loading} onClick={onReload}>Tải lại dữ liệu</button>
          {account && canChangeAccountStatus(session, account) && <button type="button" className={`rounded-xl px-4 py-2 text-xs font-semibold shadow-sm disabled:opacity-60 ${account.status === 'blocked' ? 'bg-emerald-700 text-white' : 'bg-white text-danger ring-1 ring-rose-200'}`} disabled={statusBusy || proBusy} onClick={() => onToggleStatus?.(account)}>{account.status === 'blocked' ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}</button>}
        </div>
      </div>
    </div>

    {notice && <p role="status" className={`rounded-xl border px-3 py-2 text-xs font-semibold ${notice.tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
      {notice.message}
      {notice.retry && <button type="button" className="ml-2 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-sm" onClick={onReload}>Thử lại</button>}
    </p>}

    {/* Lỗi hồ sơ khi vẫn còn dữ liệu cũ: giữ hồ sơ và báo lỗi đọc riêng. */}
    {account && errors.profile && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
      Chưa tải lại được hồ sơ: {errors.profile.message}{' '}
      <button type="button" className="rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-sm" disabled={loading} onClick={onReload}>Thử lại</button>
    </p>}

    {!account && errors.profile && <section aria-label="Không mở được tài khoản" className="grid gap-2 rounded-2xl border border-rose-200 bg-white p-5 shadow-sm">
      <p role="alert" className="text-sm font-semibold text-danger">{errors.profile.message}</p>
      <p className="text-xs text-slate-500">Tài khoản không tồn tại, đã bị xóa hoặc bạn không có quyền xem. Quay lại danh sách để chọn tài khoản khác.</p>
      <a href="#accounts" className="w-fit rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white">Quay lại danh sách</a>
    </section>}

    {!account && !errors.profile && <p role="status" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500 shadow-sm">Đang tải hồ sơ…</p>}

    {account && <ProfileCard account={account} summary={summary} showTiles={canSeeCredits} creditsState={creditsState} />}

    {account && !canSeeCredits && isWeb && isOwner && <AccountPermissionPanel account={account} onBusyChange={onFormBusy} onChanged={onChanged} />}

    {account && canSeeCredits && <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
      {canSeePro && <div className="grid gap-5 xl:col-span-7">
        <ProGrantForm
          account={account} policy={detail.policy} revokeGrant={revokeGrant} pending={pendingPro}
          busy={proBusy} policyError={errors.policy ?? null}
          onBusyChange={onFormBusy}
          onCancelRevoke={onCancelRevoke} onChanged={onChanged}
        />
        <CreditGrantForm
          accountId={account.id} summary={summary} pending={pendingCredit}
          state={creditsState} busy={proBusy} onBusyChange={onFormBusy}
          onChanged={onChanged}
        />
        {isOwner && <AccountPermissionPanel account={account} disabled={proBusy} onBusyChange={onFormBusy} onChanged={onChanged} />}
      </div>}

      <div className={`grid gap-5 ${canSeePro ? 'xl:col-span-5' : 'xl:col-span-12'}`}>
        <ProBalance summary={summary} state={creditsState} error={errors.credits ?? null} busy={proBusy} onRetry={onReload} />
        {/* Luôn mount CreditSources khi đã có credits để draft thu hồi lot không bị mất khi đọc lại lỗi. */}
        {(detail.credits || errors.credits) && <CreditSources
          accountId={account.id}
          lots={detail.credits?.lots ?? []}
          canManage={isOwner}
          state={creditsState}
          error={errors.credits ?? null}
          busy={proBusy}
          onBusyChange={onFormBusy}
          onChanged={onChanged}
        />}

        <section aria-labelledby="history-title" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 id="history-title" className="text-base font-bold text-slate-900">Lịch sử &amp; Đối soát</h2>
          <HistoryTabs tabs={tabList} active={activeTab} onChange={onTabChange} />
          <div role="tabpanel" id={`account-panel-${activeTab}`} aria-labelledby={`account-tab-${activeTab}`} className="grid gap-3">
            {activeTab === 'pro' && <ProGrantHistory
              grants={detail.grants ?? []}
              busy={proBusy || Boolean(pendingPro)}
              canRevoke={isOwner}
              state={grantsState}
              error={errors.grants ?? null}
              onRetry={onReload}
              onRevoke={onRevokeGrant}
            />}
            {/* Mỗi tab chỉ truyền đúng loại dữ liệu của nó để không tạo empty state giả. */}
            {activeTab === 'transactions' && <CreditHistory transactions={detail.credits?.transactions ?? []} state={creditsState} error={errors.credits ?? null} />}
            {activeTab === 'play' && <CreditHistory purchases={detail.credits?.purchases ?? []} state={creditsState} error={errors.credits ?? null} />}
          </div>
        </section>
      </div>
    </div>}
  </div>;
}

// Trang chi tiết: tự tải dữ liệu theo ID, dọn state khi rời trang và giữ tab/thu hồi ở cấp trang.
// Busy handshake: bất kỳ form nào đang gửi (Pro/lượt/quyền) đều khóa chọn grant, nút khóa tài khoản
// và các action khác để không đổi mục tiêu giữa request.
export function AccountDetailPage({ accountId }) {
  const session = useAdminStore((state) => state.session);
  const detail = useAdminStore((state) => state.accountDetail);
  const loadAccountDetail = useAdminStore((state) => state.loadAccountDetail);
  const clearAccountDetail = useAdminStore((state) => state.clearAccountDetail);
  // Pending được store đánh khóa theo account.id backend (chữ thường). URL có thể viết hoa
  // ObjectId nên tra thêm khóa canonical để vẫn thấy yêu cầu đang chờ.
  const pendingPro = useAdminStore((state) => state.pendingProGrants?.[accountId]
    ?? state.pendingProGrants?.[canonicalAccountId(accountId)] ?? null);
  const pendingCredit = useAdminStore((state) => state.pendingCreditGrants?.[accountId]
    ?? state.pendingCreditGrants?.[canonicalAccountId(accountId)] ?? null);
  const changeStatus = useAdminStore((state) => state.changeStatus);
  const [tab, setTab] = useState('pro');
  const [revokeGrant, setRevokeGrant] = useState(null);
  const [notice, setNotice] = useState(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const title = useRef(null);
  // Một "instance" sống từ lúc mount tới cleanup. Callback async (submit đang chờ, đọc lại
  // sau khi lưu, khóa/mở khóa) giữ ID + session của lần render của nó; khi instance đã rời
  // hoặc route/session đã bị thay, callback phải dừng trước khi bắt đầu request mới.
  // Nếu không, POST của A trả về muộn sẽ tải lại A trong khi URL đang là B.
  const instance = useRef({ accountId, session, active: true });
  instance.current.accountId = accountId;
  instance.current.session = session;
  function isCurrentInstance(target) {
    // So cả snapshot đã chụp (ID + session của lần render tạo callback) với instance hiện tại
    // và với session đang sống trong store: thay session trực tiếp (cùng username) cũng bị chặn.
    // ID so bằng sameAccountId vì ObjectId không phân biệt hoa/thường.
    return instance.current.active
      && sameAccountId(instance.current.accountId, target.accountId)
      && instance.current.session === target.session
      && useAdminStore.getState().session === target.session;
  }

  useEffect(() => { loadAccountDetail(accountId); }, [accountId, loadAccountDetail]);
  // Rời trang thì bỏ dữ liệu chi tiết và vô hiệu hóa callback của instance này.
  // Chỉ dọn khi detail đang thuộc tài khoản vừa rời, để không xóa dữ liệu của trang mới hơn.
  useEffect(() => () => {
    instance.current.active = false;
    const current = useAdminStore.getState().accountDetail;
    if (!current.account || sameAccountId(current.account.id, instance.current.accountId)) clearAccountDetail();
  }, [clearAccountDetail]);
  useEffect(() => { title.current?.focus(); }, [accountId]);
  // Chọn grant để thu hồi thì đưa focus vào ô lý do của form xác nhận.
  useEffect(() => {
    if (!revokeGrant) return;
    const input = document.getElementById('pro-grant-reason');
    input?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    input?.focus();
  }, [revokeGrant]);

  // Mọi callback async đều chụp ID + session của lần render hiện tại rồi kiểm lại trước khi
  // bắt đầu request mới hoặc ghi notice. Instance đã unmount/đổi route/session thì dừng im lặng.
  async function reloadData(afterSave, target) {
    if (!isCurrentInstance(target)) return;
    setNotice(null);
    await loadAccountDetail(target.accountId);
    if (!isCurrentInstance(target)) return;
    setNotice(describeRefresh(useAdminStore.getState().accountDetail.errors, { afterSave }));
  }

  async function handleChangeStatus(target) {
    if (statusBusy || formBusy || !isCurrentInstance(target)) return;
    const action = target.account?.status === 'blocked' ? 'Mở khóa' : 'Khóa';
    const name = target.account?.name || target.account?.email || target.accountId;
    if (!window.confirm(`${action} tài khoản ${name}?`)) return;
    setStatusBusy(true);
    try {
      const changed = await changeStatus(target.account);
      // Rời trang/đổi tài khoản trong lúc gửi: không báo toast, không đọc lại, không đụng trang mới.
      if (!isCurrentInstance(target)) return;
      if (changed) {
        toast.success(`Đã ${action.toLowerCase()} tài khoản ${name}.`);
        // Đọc lại qua cùng luồng để nếu GET lỗi vẫn báo "đã lưu nhưng chưa tải lại".
        await reloadData(true, target);
      }
    } catch (failure) {
      if (isCurrentInstance(target)) toast.error(failure.message);
    } finally {
      if (isCurrentInstance(target)) setStatusBusy(false);
    }
  }

  // Request đang thực thi (khóa thao tác mới). Pending KHÔNG nằm ở đây: pending phải cho phép retry.
  const working = statusBusy || formBusy;
  // Chỉ hiển thị detail thuộc đúng tài khoản của route. Dữ liệu của ID khác (kể cả request cũ
  // ghi muộn) không được trở thành form/nút đang hoạt động; khi đó coi như đang tải lại.
  // So bằng sameAccountId: route có thể viết hoa ObjectId còn backend trả chữ thường.
  const matchesRoute = (!detail.id || sameAccountId(detail.id, accountId))
    && (!detail.account || sameAccountId(detail.account.id, accountId));
  const shown = matchesRoute ? detail : { id: accountId, account: null, credits: null, grants: [], policy: null, loading: true, errors: {} };

  return <AccountDetailView
    titleRef={title}
    session={session}
    accountId={accountId}
    detail={shown}
    tab={tab}
    notice={notice}
    revokeGrant={revokeGrant}
    proBusy={working || shown.loading}
    pendingPro={pendingPro}
    pendingCredit={pendingCredit}
    statusBusy={statusBusy}
    onTabChange={setTab}
    // Snapshot { accountId, session } của lần render này là "danh tính" của callback: nếu
    // trang đã unmount hoặc route/session đã đổi thì handler cũ tự bỏ qua.
    onReload={() => reloadData(false, { accountId, session })}
    onChanged={() => reloadData(true, { accountId, session })}
    onRevokeGrant={(grant) => { if (!working) setRevokeGrant(grant); }}
    onCancelRevoke={() => { if (!working) setRevokeGrant(null); }}
    onFormBusy={setFormBusy}
    onToggleStatus={(account) => handleChangeStatus({ account, accountId, session })}
  />;
}

export default AccountDetailPage;
