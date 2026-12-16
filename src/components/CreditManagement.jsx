import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAdminStore } from '../store/adminStore.mjs';
import { blockState, describeRefresh, formatCount, formatDateTime } from '../utils/accounts.mjs';

const REASON_MAX = 500;
// Preset chỉ để điền nhanh số lượt, không tự gửi yêu cầu.
const CREDIT_PRESETS = [100, 500, 1000];

// Xử lý submit form cấp lượt. Tách khỏi JSX để test được không cần DOM.
// Lỗi mutation không reset form; store giữ pendingCreditGrants để lần thử lại dùng đúng requestId.
export async function submitCreditGrantForm({ form, accountId, grantCredits }) {
  const credits = Number(form?.credits?.value);
  const reason = String(form?.reason?.value ?? '').trim();
  const entitlementId = String(form?.entitlementId?.value ?? '');
  if (!entitlementId) return { error: 'Chưa có gói Pro còn hiệu lực để nhận lượt.' };
  if (!Number.isSafeInteger(credits) || credits < 1) return { error: 'Số lượt phải là số nguyên lớn hơn 0.' };
  if (!reason) return { error: 'Vui lòng nhập lý do cấp lượt.' };
  if (reason.length > REASON_MAX) return { error: `Lý do tối đa ${REASON_MAX} ký tự.` };
  try {
    const result = await grantCredits(accountId, { entitlementId, credits, reason });
    if (!result) return { error: 'Bạn không có quyền thực hiện thao tác này.' };
    form?.reset?.();
    return { ok: true };
  } catch (failure) {
    return { error: failure.message };
  }
}

// Form cấp thêm lượt chỉ vào entitlement Pro còn hiệu lực (không cấp vào lượt Free).
// Busy coordination:
// - `state` cho biết summary đã đọc được chưa: 'loading' | 'error' | 'unknown' | 'ready'.
// - `pending` (store giữ) khóa nội dung payload nhưng KHÔNG khóa nút "Thử lại cùng yêu cầu":
//   server kiểm tra lot của requestId trước khi kiểm tra entitlement đang active, nên replay
//   vẫn hợp lệ dù danh sách entitlement hiện tại rỗng/lỗi.
export function CreditGrantForm({ accountId, summary, onChanged, pending = null, busy = false, state = 'ready', onBusyChange = () => {} }) {
  const grantCredits = useAdminStore((state) => state.grantCredits);
  const storePending = useAdminStore((state) => state.pendingCreditGrants?.[accountId] ?? null);
  // Pending thật nằm trong store (caller vẫn có thể truyền prop để override).
  const retryPayload = storePending ?? pending;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const entitlements = summary?.entitlements ?? [];
  // Draft được giữ trong state component để không phụ thuộc DOM uncontrolled:
  // refresh lỗi/thành công không làm mất số lượt, lý do hay gói đang chọn.
  const [credits, setCredits] = useState(retryPayload?.credits != null ? String(retryPayload.credits) : '');
  const [reason, setReason] = useState(retryPayload?.reason ?? '');
  // Gói nhận lượt được CỐ ĐỊNH trong state ngay khi có lựa chọn đầu tiên, không suy ra lại
  // từ entitlements[0] mỗi render: refresh đổi thứ tự/thêm gói mới không được đổi ngầm target.
  const [entitlementId, setEntitlementId] = useState(retryPayload?.entitlementId ?? '');
  const firstEntitlementId = entitlements[0]?.id ?? '';
  // Cố định gói mặc định ngay lần render đầu tiên có danh sách (React hỗ trợ cập nhật state
  // trong render cho đúng ca "props vừa tới"); sau đó state đã có giá trị nên không chạy lại.
  if (!entitlementId && firstEntitlementId) setEntitlementId(firstEntitlementId);
  const selectedEntitlementId = entitlementId || firstEntitlementId;
  const pendingRetry = Boolean(retryPayload);
  const locked = saving || busy || pendingRetry;
  // Chỉ chặn yêu cầu MỚI khi dữ liệu chưa đọc được; retry pending luôn cho phép.
  const blockedNewGrant = !pendingRetry && state !== 'ready';
  const noEntitlement = !entitlements.length;
  // Form chỉ ẩn khi chưa có gì để soạn: chưa có summary, hoặc summary đã đọc mà không còn gói
  // và người dùng chưa nhập gì. Có draft (số lượt/lý do) thì luôn giữ control để không mất chữ đã gõ.
  const hasDraft = Boolean(credits) || Boolean(reason);
  const canRenderForm = pendingRetry || (Boolean(summary) && (entitlements.length > 0 || hasDraft));
  // Gói đã chọn có thể không còn trong danh sách (hết hạn/bị thu hồi) — vẫn giữ để không mất draft
  // và không tự nhảy sang gói khác, nhưng chặn yêu cầu MỚI trên gói không còn hiệu lực.
  const selectedMissing = Boolean(selectedEntitlementId) && !entitlements.some((entitlement) => entitlement.id === selectedEntitlementId);
  const selectedUnavailable = selectedMissing || !selectedEntitlementId;

  async function handleSubmit(event) {
    event.preventDefault();
    // Pending chỉ khóa field; nút/callback retry vẫn phải chạy được.
    if (saving || busy) return;
    // Yêu cầu MỚI vào gói không còn hiệu lực thì không gửi (retry pending vẫn đi tiếp).
    if (!retryPayload && selectedUnavailable) return;
    setSaving(true);
    onBusyChange(true);
    setError('');
    // Payload lấy từ state đã kiểm soát (không đọc DOM), nên retry và submit mới dùng cùng nguồn.
    const payload = retryPayload
      // Replay đúng payload pending, không phụ thuộc dữ liệu đọc hiện tại.
      ? { entitlementId: retryPayload.entitlementId, credits: retryPayload.credits, reason: retryPayload.reason }
      : { entitlementId: selectedEntitlementId, credits: Number(credits), reason };
    const result = await submitCreditGrantForm({
      form: {
        entitlementId: { value: payload.entitlementId },
        credits: { value: payload.credits },
        reason: { value: payload.reason },
        reset: () => { setCredits(''); setReason(''); },
      },
      accountId, grantCredits,
    });
    if (result.error) setError(result.error);
    else await onChanged?.();
    setSaving(false);
    onBusyChange(false);
  }

  function renderStateNotice() {
    if (state === 'error') return <p role="alert" className="text-xs font-semibold text-danger">Chưa đọc được số lượt và danh sách gói: dữ liệu bên dưới (nếu có) là bản cũ, nên chưa thể tạo yêu cầu cấp lượt mới.</p>;
    if (state === 'loading') return <p role="status" className="text-xs text-slate-500">Đang tải số lượt và danh sách gói…</p>;
    if (state === 'unknown') return <p role="status" className="text-xs text-slate-500">Chưa đọc được số lượt và danh sách gói.</p>;
    if (noEntitlement) return <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">Chưa có gói Pro còn hiệu lực để nhận lượt. Cấp gói Pro trước khi cấp thêm lượt.</p>;
    return null;
  }

  return <section aria-labelledby="credit-grant-title" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div>
      <h2 id="credit-grant-title" className="text-base font-bold text-slate-900">Cấp thêm lượt dịch thủ công</h2>
      <p className="mt-1 text-xs text-slate-500">Chỉ cộng lượt vào gói Pro còn hiệu lực. Lượt cấp thêm hết hạn cùng gói nhận.</p>
    </div>
    {renderStateNotice()}
    {canRenderForm && <form className="grid gap-3" onSubmit={handleSubmit}>
      <label htmlFor="credit-entitlement" className="text-xs font-semibold text-slate-700">Gói nhận lượt</label>
      <select id="credit-entitlement" name="entitlementId" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800" value={selectedEntitlementId} onChange={(event) => setEntitlementId(event.target.value)} disabled={locked || noEntitlement}>
        {selectedMissing && <option value={selectedEntitlementId}>{`${selectedEntitlementId} · không còn trong danh sách hiện tại`}</option>}
        {entitlements.map((entitlement) => <option key={entitlement.id} value={entitlement.id}>{`${entitlement.source} · hết hạn ${formatDateTime(entitlement.expiresAt)}`}</option>)}
      </select>
      {selectedMissing && !pendingRetry && <p role="status" className="text-xs text-slate-600">Gói đã chọn ({selectedEntitlementId}) không còn hiệu lực nên chưa cấp được lượt mới. Chọn gói khác trong danh sách; số lượt và lý do đã nhập vẫn được giữ.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="credit-amount" className="text-xs font-semibold text-slate-700">Số lượt cấp thêm</label>
        <div className="flex items-center gap-1">
          {CREDIT_PRESETS.map((value) => <button key={value} type="button" className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums disabled:opacity-60" disabled={locked} onClick={() => { if (!locked) setCredits(String(value)); }}>{`+${value}`}</button>)}
        </div>
      </div>
      <input id="credit-amount" name="credits" type="number" min="1" step="1" required className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 tabular-nums" value={credits} onChange={(event) => setCredits(event.target.value)} disabled={locked} />
      <label htmlFor="credit-reason" className="text-xs font-semibold text-slate-700">Lý do cấp thêm lượt</label>
      <input id="credit-reason" name="reason" type="text" maxLength={REASON_MAX} required className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800" placeholder="Ví dụ: Đền bù lượt dịch bị gián đoạn" value={reason} onChange={(event) => setReason(event.target.value)} disabled={locked} />
      {pendingRetry && <p role="status" className="text-xs text-slate-600">{`Yêu cầu trước chưa có kết quả xác nhận (${retryPayload.credits} lượt cho gói ${retryPayload.entitlementId}). Thử lại giữ nguyên mã yêu cầu để tránh cấp trùng.`}</p>}
      {error && <p role="alert" className="text-xs font-semibold text-danger">{error}</p>}
      <div>
        <button type="submit" className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60" disabled={saving || busy || (!pendingRetry && (blockedNewGrant || noEntitlement || selectedUnavailable))}>{saving ? 'Đang xử lý…' : pendingRetry ? 'Thử lại cùng yêu cầu' : 'Cấp thêm lượt'}</button>
      </div>
    </form>}
  </section>;
}

// Nguồn lượt thật từ API (lots), không đổi tên thành nhật ký đồng bộ.
// Component này luôn được mount khi đã có credits (kể cả khi lần đọc lại lỗi) để không mất
// draft thu hồi lot; lỗi/loading được hiển thị cạnh dữ liệu cũ.
export function CreditSources({ accountId, lots = [], canManage = false, onChanged, state = 'ready', error = null, busy = false, onBusyChange = () => {} }) {
  const revokeCredits = useAdminStore((state) => state.revokeCredits);
  const [saving, setSaving] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [revokeLot, setRevokeLot] = useState(null);
  const [reason, setReason] = useState('');
  const locked = saving || busy;

  async function confirmRevoke(event) {
    event.preventDefault();
    if (locked || !reason.trim()) return;
    setSaving(true);
    onBusyChange(true);
    setRequestError('');
    try {
      const result = await revokeCredits(accountId, revokeLot._id, reason.trim());
      if (result) {
        toast.success('Đã thu hồi nguồn lượt.');
        setRevokeLot(null);
        setReason('');
        onChanged?.();
      }
    } catch (failure) {
      setRequestError(failure.message);
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }

  return <section aria-labelledby="credit-sources-title" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <h2 id="credit-sources-title" className="text-base font-bold text-slate-900">Nguồn cấp lượt</h2>
    {(error || requestError) && <p role="alert" className="text-xs font-semibold text-danger">
      {error?.message || requestError}
      {error && <span className="font-normal"> Dữ liệu bên dưới có thể chưa phải mới nhất.</span>}
    </p>}
    {state === 'loading' && <p role="status" className="text-xs text-slate-500">Đang tải nguồn lượt…</p>}
    {state === 'unknown' && <p role="status" className="text-xs text-slate-500">Chưa đọc được nguồn lượt.</p>}
    {!lots.length ? state === 'ready' && <p className="text-xs text-slate-500">Chưa có nguồn lượt nào.</p> : <ul className="grid max-h-72 gap-2 overflow-y-auto">
      {lots.map((lot) => <li key={lot._id} className="grid gap-1 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
        <p className="text-xs font-bold text-slate-900">{lot.source} · {formatCount(lot.remaining)} / {formatCount(lot.granted)} lượt</p>
        <p className="text-xs text-slate-500">Hạn: {lot.expiresAt ? formatDateTime(lot.expiresAt) : 'Không hết hạn'}</p>
        <p className="text-xs text-slate-500">Người cấp: {lot.actor || '—'} · {lot.reason || '—'}</p>
        {canManage && lot.source === 'topup' && !lot.revokedAt && <button type="button" className="mt-1 w-fit rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-danger shadow-sm ring-1 ring-rose-200 disabled:opacity-60" disabled={locked} onClick={() => { if (!locked) { setRevokeLot(lot); setReason(''); setRequestError(''); } }}>Thu hồi nguồn này</button>}
        {revokeLot?._id === lot._id && <form className="mt-2 grid gap-2 rounded-lg border border-rose-200 bg-white p-2" onSubmit={confirmRevoke}>
          <label htmlFor={`revoke-lot-${lot._id}`} className="text-xs font-semibold text-slate-700">Lý do thu hồi</label>
          <input id={`revoke-lot-${lot._id}`} name="reason" type="text" maxLength={REASON_MAX} required className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" value={reason} onChange={(event) => setReason(event.target.value)} disabled={locked} />
          <div className="flex gap-2">
            <button type="submit" className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60" disabled={locked || !reason.trim()}>{saving ? 'Đang thu hồi…' : 'Xác nhận thu hồi'}</button>
            <button type="button" className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60" disabled={saving} onClick={() => { if (!saving) { setRevokeLot(null); setReason(''); } }}>Hủy</button>
          </div>
        </form>}
      </li>)}
    </ul>}
  </section>;
}

// Lịch sử giao dịch và đối soát Google Play: chỉ hiển thị trường API thật trả về.
// Chỉ render loại được yêu cầu để mỗi tab không tạo empty state giả cho dữ liệu không truyền.
export function CreditHistory({ transactions = null, purchases = null, state = 'ready', error = null }) {
  const showTransactions = transactions !== null;
  const showPurchases = purchases !== null;
  const loadingOrError = (label) => state === 'loading'
    ? <p role="status" className="text-xs text-slate-500">Đang tải {label}…</p>
    : state === 'error'
      ? <p role="alert" className="text-xs font-semibold text-danger">{error?.message || `Không tải được ${label}.`}</p>
      : state === 'unknown' ? <p role="status" className="text-xs text-slate-500">Chưa đọc được {label}.</p> : null;
  return <div className="grid gap-4">
    {showTransactions && <section aria-labelledby="credit-transactions-title" className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 id="credit-transactions-title" className="text-base font-bold text-slate-900">Giao dịch gần nhất</h2>
      {loadingOrError('giao dịch')}
      {state === 'ready' && (!transactions.length ? <p className="text-xs text-slate-500">Chưa có giao dịch nào.</p> : <ul className="grid max-h-64 gap-2 overflow-y-auto">
        {transactions.map((transaction) => <li key={transaction._id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
          <span className="font-semibold text-slate-800">{transaction.kind}</span>
          <span className="text-slate-500">{transaction.status}</span>
          <span className="tabular-nums text-slate-500">{formatDateTime(transaction.createdAt)}</span>
        </li>)}
      </ul>)}
    </section>}
    {showPurchases && <section aria-labelledby="credit-play-title" className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 id="credit-play-title" className="text-base font-bold text-slate-900">Đối soát Google Play</h2>
      <p className="text-xs text-slate-500">Dữ liệu đọc từ API khi tải trang hoặc bấm Tải lại dữ liệu.</p>
      {loadingOrError('đối soát Google Play')}
      {state === 'ready' && (!purchases.length ? <p className="text-xs text-slate-500">Chưa có giao dịch nào.</p> : <ul className="grid max-h-64 gap-2 overflow-y-auto">
        {purchases.map((purchase) => <li key={purchase._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
          <span className="font-mono font-semibold text-slate-800">{purchase.productId || '—'}</span>
          <span className="text-slate-500">{purchase.status}</span>
          <span className="text-slate-500">{purchase.action === 'refund' ? 'Đang chờ hoàn tiền, server sẽ thử lại' : purchase.action}</span>
        </li>)}
      </ul>)}
    </section>}
  </div>;
}

// Wrapper tương thích cho ProManagement (AccountsPage) tới khi Task 4 chuyển hẳn.
// `revision` vẫn được nhận để caller cũ (nếu có) ép tải lại; nội bộ dùng localRevision.
export default function CreditManagement({ accountId, revision = 0, onBusyChange = () => {} }) {
  const getCredits = useAdminStore((state) => state.getCredits);
  const pending = useAdminStore((state) => state.pendingCreditGrants[accountId]);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [localRevision, setLocalRevision] = useState(0);
  const [readAfterSave, setReadAfterSave] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    getCredits(accountId)
      .then((result) => { if (active) setData(result); })
      .catch((failure) => { if (active) setError({ message: failure.message }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, getCredits, revision, localRevision]);

  useEffect(() => {
    if (loading) return;
    // Lần tải đầu thành công không cần thông báo; chỉ báo khi vừa lưu hoặc có lỗi đọc.
    if (!readAfterSave && !error) setNotice(null);
    else setNotice(describeRefresh(error ? { credits: error } : {}, { afterSave: readAfterSave }));
    setReadAfterSave(false);
  }, [loading, error]);

  function reload({ afterSave = false } = {}) {
    setReadAfterSave(afterSave);
    setLocalRevision((value) => value + 1);
  }

  const state = blockState({ data, loading, error });
  return <section className="grid gap-3">
    <h3 className="font-semibold">Lượt dịch và nguồn cấp</h3>
    {notice && <p role="status" className={`rounded-lg px-3 py-2 text-xs font-semibold ${notice.tone === 'warning' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
      {notice.message}
      {notice.retry && <button type="button" className="ml-2 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-sm" onClick={() => reload({ afterSave: false })}>Thử lại</button>}
    </p>}
    {data && <p className="text-xs text-slate-600">Còn online: {formatCount(data.summary?.totalAvailable)} lượt · giữ ngoại tuyến: {formatCount(data.summary?.offlineReserved)}</p>}
    <CreditGrantForm
      accountId={accountId} summary={data?.summary ?? null} pending={pending}
      state={state} busy={busy}
      onBusyChange={(value) => { setBusy(value); onBusyChange(value); }}
      onChanged={() => reload({ afterSave: true })}
    />
    {/* Giữ CreditSources mounted khi đọc lại lỗi để không mất draft thu hồi lot. */}
    <CreditSources
      accountId={accountId} lots={data?.lots ?? []} canManage
      state={state} error={error} busy={busy}
      onBusyChange={(value) => { setBusy(value); onBusyChange(value); }}
      onChanged={() => reload({ afterSave: true })}
    />
    <CreditHistory
      transactions={data ? data.transactions ?? [] : null}
      purchases={data ? data.purchases ?? [] : null}
      state={state} error={error}
    />
    <button type="button" className="soft-button w-fit" disabled={busy} onClick={() => { if (!busy) reload({ afterSave: false }); }}>Tải lại lượt</button>
  </section>;
}
