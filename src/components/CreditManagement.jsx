import { useEffect, useState } from 'react';
import { useAdminStore } from '../store/adminStore.mjs';

export default function CreditManagement({ accountId, revision }) {
  const { getCredits, grantCredits, revokeCredits, pendingCreditGrants } = useAdminStore();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = pendingCreditGrants[accountId];
  async function load() {
    try { setData(await getCredits(accountId)); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { void load(); }, [accountId, revision]);
  return <section className="grid gap-2">
    <h3 className="font-semibold">Lượt dịch và nguồn cấp</h3>
    {error && <p role="alert">{error}</p>}
    {data && <>
      <p>Còn online: {data.summary.totalAvailable} lượt · giữ ngoại tuyến: {data.summary.offlineReserved}</p>
      <form className="grid gap-2" onSubmit={async event => {
        event.preventDefault();
        if (busy) return;
        const values = new FormData(event.currentTarget);
        setBusy(true);
        try { await grantCredits(accountId, { entitlementId: values.get('entitlementId'), credits: Number(values.get('credits')), reason: String(values.get('reason')).trim() }); setError(''); await load(); }
        catch (failure) { setError(failure.message); }
        finally { setBusy(false); }
      }}>
        <label>Gói nhận lượt<select className="control" name="entitlementId" required defaultValue={pending?.entitlementId} disabled={busy || !!pending}>
          {data.summary.entitlements.map(g => <option key={g.id} value={g.id}>{g.source} · {new Date(g.expiresAt).toLocaleString('vi-VN')}</option>)}
        </select></label>
        <label>Số lượt<input className="control" type="number" name="credits" min="1" step="1" required defaultValue={pending?.credits} disabled={busy || !!pending} /></label>
        <label>Lý do<input className="control" name="reason" maxLength={500} required defaultValue={pending?.reason} disabled={busy || !!pending} /></label>
        {pending && <p role="status">Thử lại giữ nguyên yêu cầu để tránh cấp trùng. Không tải lại trang hoặc đăng xuất khi chưa xác nhận.</p>}
        <button className="soft-button" disabled={busy || (!pending && !data.summary.entitlements.length)}>{pending ? 'Thử lại cùng yêu cầu' : 'Cấp thêm lượt'}</button>
      </form>
      <ul className="grid gap-2">{data.lots.map(lot => <li key={lot._id}>
        {lot.source}: {lot.remaining}/{lot.granted} · {lot.expiresAt ? new Date(lot.expiresAt).toLocaleString('vi-VN') : 'Không hết hạn'} · {lot.actor} · {lot.reason}
        {lot.source === 'topup' && !lot.revokedAt && <button className="soft-button" disabled={busy} onClick={async () => {
          const reason = window.prompt('Lý do thu hồi lượt bổ sung');
          if (!reason?.trim()) return;
          setBusy(true);
          try { await revokeCredits(accountId, lot._id, reason); await load(); }
          catch (failure) { setError(failure.message); }
          finally { setBusy(false); }
        }}>Thu hồi nguồn này</button>}
      </li>)}</ul>
      <details><summary>Lịch sử giao dịch gần nhất</summary>{data.transactions.map(tx => <p key={tx._id}>{tx.kind} · {tx.status} · {new Date(tx.createdAt).toLocaleString('vi-VN')}</p>)}</details>
      <details><summary>Đối soát Google Play</summary>{data.purchases?.map(purchase => <p key={purchase._id}>{purchase.productId} · {purchase.status} · {purchase.action === 'refund' ? 'Đang chờ hoàn tiền, server sẽ thử lại' : purchase.action}</p>)}</details>
    </>}
    <button className="soft-button" disabled={busy} onClick={load}>Tải lại lượt</button>
  </section>;
}
