import { useEffect, useState } from 'react';
import { useAdminStore } from '../store/adminStore.mjs';

export function CreditPolicyForm({ policy, isOwner, busy, onSave }) {
  const [topups, setTopups] = useState(policy.topups);
  return <form className="grid gap-3 rounded-xl bg-white p-4" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSave({ revision: policy.revision, manual7Credits: Number(data.get('manual7Credits')), manual30Credits: Number(data.get('manual30Credits')), monthlyCredits: Number(data.get('monthlyCredits')), playProductId: data.get('playProductId').trim(), basePlanId: data.get('basePlanId').trim(), topups });
  }}>
    <h2 className="font-heading text-xl font-bold">Định mức lượt Pro và Google Play</h2>
    <p>Chỉ áp dụng cho lần cấp/kỳ tiếp theo. Giá bán do Google Play quản lý.</p>
    <fieldset disabled={!isOwner || busy} className="grid gap-3">
      {[['manual7Credits', 'Lượt gói cấp thử 7 ngày'], ['manual30Credits', 'Lượt gói cấp tay 30 ngày'], ['monthlyCredits', 'Lượt Pro mỗi kỳ tháng']].map(([key, label]) => <label key={key} className="grid gap-1">{label}<input className="control" name={key} type="number" min="1" step="1" required defaultValue={policy[key] || ''} /></label>)}
      <label className="grid gap-1">Subscription productId<input className="control" name="playProductId" required defaultValue={policy.playProductId} /></label>
      <label className="grid gap-1">Base plan tháng<input className="control" name="basePlanId" required defaultValue={policy.basePlanId} /></label>
      <h3 className="font-semibold">Sản phẩm mua thêm lượt (productId)</h3>
      {topups.map((product, index) => <div key={index} className="flex flex-wrap gap-2">
        <input aria-label={`productId ${index + 1}`} className="control" required value={product.productId} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, productId: event.target.value } : p))} />
        <input aria-label={`Số lượt ${index + 1}`} className="control" type="number" required min="1" step="1" value={product.credits} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, credits: Number(event.target.value) } : p))} />
        <label><input type="checkbox" checked={product.enabled} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, enabled: event.target.checked } : p))} /> Bật</label>
        <button type="button" className="soft-button" onClick={() => setTopups(topups.filter((_, i) => i !== index))}>Bỏ</button>
      </div>)}
      <button type="button" className="soft-button" onClick={() => setTopups([...topups, { productId: '', credits: 1, enabled: false }])}>Thêm sản phẩm lượt</button>
      {isOwner && <button className="soft-button">Lưu định mức</button>}
    </fieldset>
  </form>;
}

export default function CreditPolicyPanel({ isOwner }) {
  const read = useAdminStore(s => s.getCreditPolicy);
  const save = useAdminStore(s => s.saveCreditPolicy);
  const [policy, setPolicy] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setPolicy(await read()); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { void load(); }, [read]);
  return <section className="grid gap-2">
    {error && <p role="alert">{error}</p>}
    <button className="soft-button" disabled={busy} onClick={load}>Tải lại định mức</button>
    {policy && <CreditPolicyForm key={policy.revision} {...{ policy, isOwner, busy }} onSave={async fields => {
      setBusy(true);
      try { setPolicy(await save(fields)); setError(''); }
      catch (failure) { setError(failure.message); }
      finally { setBusy(false); }
    }} />}
  </section>;
}
