import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAdminStore } from '../store/adminStore.mjs';

const date = (value) => value ? new Date(value).toLocaleString('vi-VN') : '—';

export function ProGrantHistory({ grants, onRevoke, busy = false }) {
  return <ul className="grid gap-3">
    {grants.map((grant) => {
      const active = !grant.revokedAt && new Date(grant.expiresAt).getTime() > Date.now();
      return <li key={grant.id} className="grid gap-1 rounded-lg border border-gray-200 p-3">
        <p className="font-semibold">Pro {grant.days} ngày · {grant.coins} xu · {grant.revokedAt ? 'Đã thu hồi' : active ? 'Còn hạn' : 'Đã hết hạn'}</p>
        <p>Người cấp: {grant.actor} · {date(grant.createdAt)}</p>
        <p>Lý do: {grant.reason}</p>
        <p>Hết hạn: {date(grant.expiresAt)}</p>
        {grant.revokedAt && <p>Thu hồi bởi {grant.revokedBy} · {date(grant.revokedAt)} · {grant.revokeReason}</p>}
        {active && <button type="button" className="soft-button w-fit" disabled={busy} onClick={() => onRevoke(grant)}>Thu hồi lượt cấp này</button>}
      </li>;
    })}
  </ul>;
}

export function ProManagement({ account, onClose }) {
  const { getProGrants, grantPro, revokePro, pendingProGrants } = useAdminStore();
  const pending = pendingProGrants[account.id];
  const [grants, setGrants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [revoke, setRevoke] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setHistoryError('');
    getProGrants(account.id).then((data) => {
      if (!cancelled && data) setGrants(data.grants);
    }).catch((failure) => {
      if (!cancelled) setHistoryError(failure.message);
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [account.id, getProGrants, revision]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const reason = String(values.get('reason') ?? '').trim();
    if (!pending && !reason) { setError('Vui lòng nhập lý do.'); return; }
    if (revoke && !reason) { setError('Vui lòng nhập lý do thu hồi.'); return; }
    setBusy(true);
    setError('');
    try {
      const result = revoke
        ? await revokePro(account.id, revoke.id, reason)
        : await grantPro(account.id, { days: Number(values.get('days')), reason });
      if (result) {
        toast.success(revoke ? 'Đã thu hồi lượt cấp Pro.' : 'Đã cấp Pro.');
        setRevoke(null);
        form.reset();
        setRevision((value) => value + 1);
      }
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <section aria-label="Quản lý Pro" className="grid gap-4 rounded-xl bg-white p-4 shadow-sm">
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-semibold break-all">Quản lý Pro: {account.email || account.name || account.id}</h2>
      <button type="button" className="soft-button" disabled={busy} onClick={onClose}>Đóng</button>
    </div>
    <p>Xu Pro hết hạn cùng lượt cấp. Thu hồi chỉ hủy quyền Pro và số xu còn lại của lượt được chọn; các gói khác vẫn được giữ.</p>
    <form key={revoke?.id || pending?.requestId || 'grant'} onSubmit={submit} className="grid gap-2">
      {revoke ? <p role="status">Xác nhận thu hồi lượt Pro {revoke.days} ngày cấp bởi {revoke.actor}?</p> : <label className="grid gap-1">Thời hạn
        <select name="days" className="control" defaultValue={pending?.days ?? 7} disabled={busy || !!pending}>
          <option value="7">7 ngày</option><option value="30">30 ngày</option>
        </select>
      </label>}
      <label className="grid gap-1">Lý do {revoke ? 'thu hồi' : 'cấp Pro'}
        <textarea name="reason" className="control" maxLength={500} required defaultValue={!revoke ? pending?.reason : ''} disabled={busy || (!revoke && !!pending)} />
      </label>
      {pending && !revoke && <p role="status">Yêu cầu trước chưa có kết quả xác nhận. Thử lại sẽ dùng nguyên mã yêu cầu và nội dung cũ để tránh cấp trùng. Đừng tải lại trang hoặc đăng xuất trước khi xác nhận.</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="flex gap-2">
        <button className="soft-button" disabled={busy}>{busy ? 'Đang xử lý…' : revoke ? 'Xác nhận thu hồi' : pending ? 'Thử lại cấp Pro' : 'Cấp Pro'}</button>
        {revoke && <button type="button" className="soft-button" disabled={busy} onClick={() => { setRevoke(null); setError(''); }}>Hủy thu hồi</button>}
      </div>
    </form>
    <h3 className="font-semibold">Lịch sử cấp Pro</h3>
    {loading ? <p role="status">Đang tải lịch sử…</p> : historyError ? <p role="alert" className="text-danger">{historyError} <button className="soft-button" onClick={() => setRevision((value) => value + 1)}>Thử lại</button></p>
      : grants.length ? <ProGrantHistory grants={grants} busy={busy || !!pending || !!revoke} onRevoke={(grant) => { setRevoke(grant); setError(''); }} /> : <p>Chưa có lượt cấp Pro thủ công.</p>}
  </section>;
}
