import { useEffect, useState } from 'react';
import { useAdminStore } from '../store/adminStore.mjs';
import CreditManagement from './CreditManagement.jsx';
import { blockState, describeRefresh, formatDateTime } from '../utils/accounts.mjs';

const REASON_MAX = 500;

// Xử lý submit form cấp/thu hồi Pro. Tách khỏi JSX để test được mà không cần DOM:
// - lỗi mutation giữ nguyên nội dung form (không reset)
// - lần thử lại dùng lại payload + requestId mà store đang giữ trong pendingProGrants
export async function submitProGrantForm({ form, account, revokeGrant, grantPro, revokePro }) {
  const reason = String(form?.reason?.value ?? '').trim();
  if (!reason) return { error: revokeGrant ? 'Vui lòng nhập lý do thu hồi.' : 'Vui lòng nhập lý do cấp Pro.' };
  if (reason.length > REASON_MAX) return { error: `Lý do tối đa ${REASON_MAX} ký tự.` };
  try {
    const result = revokeGrant
      ? await revokePro(account.id, revokeGrant.id, reason)
      : await grantPro(account.id, { days: Number(form?.days?.value), reason });
    if (!result) return { error: 'Bạn không có quyền thực hiện thao tác này.' };
    form?.reset?.();
    return { ok: true };
  } catch (failure) {
    return { error: failure.message };
  }
}

// Lịch sử cấp Pro. canRevoke=false dùng cho read-only (mặc định true để caller cũ không hỏng).
// state/error cho biết khối đang tải, lỗi hay rỗng thật — không đoán rỗng khi chưa đọc được.
export function ProGrantHistory({ grants = [], onRevoke, busy = false, canRevoke = true, state = 'ready', error = null, onRetry = null }) {
  if (state === 'error') return <p role="alert" className="text-xs font-semibold text-danger">
    {error?.message || 'Không tải được lịch sử cấp Pro.'}
    {onRetry && <button type="button" className="ml-2 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200" disabled={busy} onClick={onRetry}>Thử lại</button>}
  </p>;
  if (state === 'loading') return <p role="status" className="text-xs text-slate-500">Đang tải lịch sử cấp Pro…</p>;
  if (state === 'unknown') return <p role="status" className="text-xs text-slate-500">Chưa đọc được lịch sử cấp Pro.</p>;
  if (!grants.length) return <p className="text-sm text-slate-500">Chưa có lượt cấp Pro thủ công.</p>;
  return <ul className="grid gap-3">
    {grants.map((grant) => {
      const active = !grant.revokedAt && new Date(grant.expiresAt).getTime() > Date.now();
      const status = grant.revokedAt ? 'Đã thu hồi' : active ? 'Còn hạn' : 'Đã hết hạn';
      return <li key={grant.id} className="grid gap-1 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
        <p className="text-xs font-bold text-slate-900">Pro {grant.days ?? 'Google Play'} ngày · {grant.credits} lượt <span className="ml-1 font-semibold text-slate-500">{status}</span></p>
        <p className="text-xs text-slate-500">Người cấp: {grant.actor || '—'} · {formatDateTime(grant.createdAt)}</p>
        <p className="text-xs text-slate-500">Lý do: {grant.reason || '—'}</p>
        <p className="text-xs text-slate-500">Hết hạn: {formatDateTime(grant.expiresAt)}</p>
        {grant.revokedAt && <p className="text-xs text-slate-500">Thu hồi bởi {grant.revokedBy || '—'} · {formatDateTime(grant.revokedAt)} · {grant.revokeReason || '—'}</p>}
        {canRevoke && active && <button type="button" className="mt-1 w-fit rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-danger shadow-sm ring-1 ring-rose-200 disabled:opacity-60" disabled={busy} onClick={() => { if (!busy) onRevoke?.(grant); }}>Thu hồi lượt cấp này</button>}
      </li>;
    })}
  </ul>;
}

// Form cấp Pro 7/30 ngày hoặc xác nhận thu hồi đúng một grant.
// Busy coordination:
// - `busy` là trạng thái của cả trang (đọc dữ liệu/khóa tài khoản), chặn thao tác mới.
// - `pending` là yêu cầu chưa xác nhận do store giữ: khóa nội dung payload nhưng KHÔNG khóa nút
//   "Thử lại cấp Pro" vì store sẽ replay đúng requestId cũ (server kiểm tra trước policy).
// - `onBusyChange` báo lên cấp trang để khóa chọn grant ở lịch sử trong suốt request thu hồi.
export function ProGrantForm({
  account, policy, revokeGrant, onCancelRevoke, onChanged, pending = null, busy = false,
  policyError = null, onBusyChange = () => {},
}) {
  const grantPro = useAdminStore((state) => state.grantPro);
  const revokePro = useAdminStore((state) => state.revokePro);
  const storePending = useAdminStore((state) => state.pendingProGrants?.[account.id] ?? null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Pending thật nằm trong store; prop chỉ dùng khi caller muốn override.
  const retryPayload = storePending ?? pending;
  const pendingRetry = !revokeGrant && Boolean(retryPayload);
  // Pending chỉ khóa field; nút retry vẫn phải dùng được.
  const fieldsLocked = saving || busy || Boolean(retryPayload);
  const missingPolicy = !policy?.manual7Credits || !policy?.manual30Credits;
  const retryBlocked = !pendingRetry && !revokeGrant && (missingPolicy || Boolean(policyError));
  const submitDisabled = saving || busy || retryBlocked;

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving || busy) return;
    const form = event.currentTarget;
    setSaving(true);
    onBusyChange(true);
    setError('');
    // Retry pending thì dùng đúng payload đã gửi, không phụ thuộc field/policy hiện tại.
    const result = retryPayload
      ? await submitProGrantForm({
        form: { days: { value: retryPayload.days }, reason: { value: retryPayload.reason } },
        account, revokeGrant: null, grantPro, revokePro,
      })
      : await submitProGrantForm({ form, account, revokeGrant, grantPro, revokePro });
    if (result.error) setError(result.error);
    else if (revokeGrant) onCancelRevoke?.();
    // chờ đọc lại xong mới mở khóa, để không đổi mục tiêu khi dữ liệu còn đang về
    if (!result.error) await onChanged?.();
    setSaving(false);
    onBusyChange(false);
  }

  return <section aria-labelledby="pro-grant-title" className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div>
      <h2 id="pro-grant-title" className="text-base font-bold text-slate-900">Cấp &amp; Gia hạn Gói Pro</h2>
      <p className="mt-1 text-xs text-slate-500">Chỉ cấp 7 hoặc 30 ngày theo định mức đang cấu hình. Lượt Pro hết hạn cùng gói.</p>
    </div>
    <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">Lượt Pro và lượt bổ sung hết hạn cùng thời điểm kết thúc gói. Thu hồi chỉ vô hiệu hóa đúng gói được chọn, không ảnh hưởng gói khác hoặc lượt thưởng.</p>
    <form className="grid gap-3" onSubmit={handleSubmit}>
      {revokeGrant ? <div className="grid gap-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
        <p role="status" className="text-xs font-semibold text-slate-700">Xác nhận thu hồi</p>
        <p className="text-xs text-slate-600">Thu hồi gói Pro {revokeGrant.days ?? 'Google Play'} ngày cấp bởi {revokeGrant.actor || '—'}. Lượt còn lại của gói này sẽ bị vô hiệu hóa.</p>
      </div> : <fieldset className="grid gap-2" disabled={fieldsLocked}>
        <legend className="mb-2 text-xs font-semibold text-slate-700">Thời hạn &amp; Định mức gói</legend>
        <label htmlFor="pro-days-7" className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700">
          <input id="pro-days-7" type="radio" name="days" value="7" defaultChecked={(retryPayload?.days ?? 7) === 7} />
          {`7 ngày · ${policy?.manual7Credits ?? '…'} lượt`}
        </label>
        <label htmlFor="pro-days-30" className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700">
          <input id="pro-days-30" type="radio" name="days" value="30" defaultChecked={retryPayload?.days === 30} />
          {`30 ngày · ${policy?.manual30Credits ?? '…'} lượt`}
        </label>
      </fieldset>}
      <label htmlFor="pro-grant-reason" className="text-xs font-semibold text-slate-700">{revokeGrant ? 'Lý do thu hồi' : 'Lý do cấp Pro'}</label>
      <textarea
        key={revokeGrant ? `revoke-${revokeGrant.id}` : 'grant'}
        id="pro-grant-reason" name="reason" rows={2} maxLength={REASON_MAX} required
        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
        placeholder={revokeGrant ? 'Ví dụ: Cấp nhầm tài khoản' : 'Ví dụ: Hỗ trợ khách hàng kiểm thử tính năng dịch'}
        defaultValue={revokeGrant ? '' : retryPayload?.reason ?? ''}
        disabled={fieldsLocked}
      />
      {pendingRetry && <p role="status" className="text-xs text-slate-600">Yêu cầu trước chưa có kết quả xác nhận. Thử lại sẽ dùng cùng mã yêu cầu và nội dung cũ để tránh cấp trùng.</p>}
      {error && <p role="alert" className="text-xs font-semibold text-danger">{error}</p>}
      {/* Lỗi đọc policy luôn hiện, kể cả khi còn policy cũ (store giữ policy khi refresh 5xx).
          Có policy cũ thì nói rõ counts đang là dữ liệu cũ, không giả thành "chưa cấu hình". */}
      {policyError && <p role="alert" className="text-xs font-semibold text-danger">
        {`Chưa đọc được định mức Pro: ${policyError.message || 'lỗi không xác định'}.`}
        {policy ? ' Định mức bên trên là dữ liệu cũ, chưa tạo được yêu cầu cấp mới.' : ''}
      </p>}
      {!revokeGrant && !policyError && missingPolicy && <p role="status" className="text-xs text-slate-600">Owner cần cấu hình định mức lượt trước khi cấp Pro.</p>}
      {!revokeGrant && policyError && policy && pendingRetry && <p role="status" className="text-xs text-slate-600">Chỉ yêu cầu cấp mới bị khóa; yêu cầu đang chờ vẫn thử lại được.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60" disabled={submitDisabled}>
          {saving ? 'Đang xử lý…' : pendingRetry ? 'Thử lại cấp Pro' : revokeGrant ? 'Xác nhận thu hồi' : 'Cấp gói Pro'}
        </button>
        {revokeGrant && <button type="button" className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60" disabled={saving || busy} onClick={() => { if (!saving && !busy) onCancelRevoke?.(); }}>Hủy thu hồi</button>}
      </div>
    </form>
  </section>;
}

// Wrapper tương thích cho AccountsPage tới khi Task 4 chuyển hẳn sang trang chi tiết.
// Không chứa logic mutation mới: chỉ tải dữ liệu, ghép component và phân biệt "đã lưu" với
// "chưa đọc lại được" giống trang chi tiết.
export function ProManagement({ account, onClose }) {
  const getProGrants = useAdminStore((state) => state.getProGrants);
  const getCreditPolicy = useAdminStore((state) => state.getCreditPolicy);
  const pending = useAdminStore((state) => state.pendingProGrants[account.id]);
  const [grants, setGrants] = useState(null);
  const [policy, setPolicy] = useState(null);
  const [grantError, setGrantError] = useState(null);
  const [policyError, setPolicyError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [revokeGrant, setRevokeGrant] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  // Tăng sau mỗi mutation Pro để CreditManagement đọc lại credits/entitlements mà không remount.
  const [creditsRevision, setCreditsRevision] = useState(0);

  // Một hàm tải duy nhất: biết lần đọc này có phải ngay sau một thao tác vừa lưu hay không,
  // nên thông báo "đã lưu nhưng chưa tải lại" luôn đúng và retry chỉ đọc lại dữ liệu.
  async function load({ afterSave = false } = {}) {
    setLoading(true);
    setGrantError(null);
    setPolicyError(null);
    const [grantResult, policyResult] = await Promise.allSettled([
      getProGrants(account.id),
      getCreditPolicy(),
    ]);
    const grantsError = grantResult.status === 'rejected' ? { message: grantResult.reason.message } : null;
    const policyReadError = policyResult.status === 'rejected' ? { message: policyResult.reason.message } : null;
    // Mảng rỗng vẫn là kết quả đọc thành công: không dùng length để biểu diễn "chưa đọc".
    if (grantResult.status === 'fulfilled') setGrants(grantResult.value?.grants ?? []);
    if (policyResult.status === 'fulfilled') setPolicy(policyResult.value ?? null);
    setGrantError(grantsError);
    setPolicyError(policyReadError);
    setLoading(false);
    const readErrors = { ...(grantsError && { grants: grantsError }), ...(policyReadError && { policy: policyReadError }) };
    // Lần tải đầu thành công không cần thông báo; chỉ báo khi vừa lưu hoặc có lỗi đọc.
    setNotice(afterSave || Object.keys(readErrors).length ? describeRefresh(readErrors, { afterSave }) : null);
  }

  useEffect(() => { load(); }, [account.id]);

  // null = chưa đọc; mảng rỗng = đã đọc và rỗng thật.
  const grantState = blockState({ data: grants === null ? null : { grants }, loading, error: grantError });

  // Sau mutation Pro thành công: đọc lại grants/policy và bắt credits đọc lại (không remount
  // CreditManagement nên draft form cấp lượt vẫn còn).
  function afterProMutation() {
    setCreditsRevision((value) => value + 1);
    return load({ afterSave: true });
  }

  return <section aria-label="Quản lý Pro" className="grid gap-4 rounded-xl bg-white p-4 shadow-sm">
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-semibold break-all">Quản lý Pro: {account.email || account.name || account.id}</h2>
      <button type="button" className="soft-button" onClick={onClose}>Đóng</button>
    </div>
    <ProGrantForm
      account={account} policy={policy} revokeGrant={revokeGrant} pending={pending}
      busy={busy} policyError={policyError}
      onBusyChange={setBusy}
      onCancelRevoke={() => { if (!busy) setRevokeGrant(null); }}
      onChanged={afterProMutation}
    />
    {notice && <p role="status" className={`rounded-lg px-3 py-2 text-xs font-semibold ${notice.tone === 'warning' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
      {notice.message}
      {notice.retry && <button type="button" className="ml-2 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-sm" onClick={() => { if (!busy) load({ afterSave: false }); }}>Thử lại</button>}
    </p>}
    <h3 className="font-semibold">Lịch sử cấp Pro</h3>
    <ProGrantHistory
      grants={grants ?? []} busy={busy || Boolean(pending)} state={grantState} error={grantError}
      onRetry={() => { if (!busy) load({ afterSave: false }); }}
      onRevoke={(grant) => { if (!busy && !pending) setRevokeGrant(grant); }}
    />
    <CreditManagement accountId={account.id} revision={creditsRevision} onBusyChange={setBusy} />
  </section>;
}
