import { useEffect, useState } from 'react';
import { useAdminStore } from '../store/adminStore.mjs';

// Một dòng gói: sản phẩm Google Play, base plan, số tháng mỗi kỳ và số lượt cấp mỗi tháng.
// Dòng trùng ba trường phẳng (gói tháng cho app cũ) không có ô riêng: số lượt của nó do ba ô
// phía trên quyết định, sửa ở hai nơi sẽ gây hiểu nhầm là đã lưu.
function PlanRow({ plan, index, isLast, locked, onChange, onRemove }) {
  if (locked) {
    return <p className="text-xs text-slate-500">
      Gói tháng cho app cũ: {plan.productId} / {plan.basePlanId} · {plan.monthlyCredits} lượt mỗi tháng — sửa ở ô “Lượt Pro mỗi kỳ tháng (app cũ)”, “Subscription productId” và “Base plan tháng” phía trên.
    </p>;
  }
  const set = key => event => onChange({ ...plan, [key]: event.target.value });
  const number = key => event => onChange({ ...plan, [key]: Number(event.target.value) });
  return <div className="flex flex-wrap gap-2">
    <input aria-label={`productId gói ${index + 1}`} id={`plan-productId-${index + 1}`} className="control" required placeholder="productId"
      value={plan.productId} onChange={set('productId')} />
    <input aria-label={`Base plan gói ${index + 1}`} id={`plan-basePlanId-${index + 1}`} className="control" required placeholder="basePlanId"
      value={plan.basePlanId} onChange={set('basePlanId')} />
    <input aria-label={`Số tháng mỗi kỳ gói ${index + 1}`} id={`plan-periodMonths-${index + 1}`} className="control" type="number"
      required min="1" max="12" step="1" value={plan.periodMonths} onChange={number('periodMonths')} />
    <input aria-label={`Số lượt mỗi tháng gói ${index + 1}`} id={`plan-monthlyCredits-${index + 1}`} className="control" type="number"
      required min="1" step="1" value={plan.monthlyCredits} onChange={number('monthlyCredits')} />
    <label><input type="checkbox" aria-label={`Bật gói ${index + 1}`} checked={plan.enabled !== false}
      onChange={event => onChange({ ...plan, enabled: event.target.checked })} /> Bán</label>
    <button type="button" className="soft-button" disabled={isLast} onClick={onRemove}>Bỏ</button>
  </div>;
}

export function CreditPolicyForm({ policy, isOwner, busy, onSave }) {
  const [topups, setTopups] = useState(policy.topups);
  // Policy cũ chưa có plans: dựng sẵn dòng gói tháng để owner thấy đúng cấu hình đang chạy.
  const [plans, setPlans] = useState(policy.plans?.length ? policy.plans
    : [{ productId: policy.playProductId, basePlanId: policy.basePlanId, periodMonths: 1, monthlyCredits: policy.monthlyCredits, enabled: true }]);
  return <form className="grid gap-3 rounded-xl bg-white p-4" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSave({ revision: policy.revision, manual7Credits: Number(data.get('manual7Credits')), manual30Credits: Number(data.get('manual30Credits')), monthlyCredits: Number(data.get('monthlyCredits')), playProductId: data.get('playProductId').trim(), basePlanId: data.get('basePlanId').trim(), plans, topups });
  }}>
    <h2 className="font-heading text-xl font-bold">Định mức lượt Pro và Google Play</h2>
    <p>Chỉ áp dụng cho lần cấp/kỳ tiếp theo. Giá bán do Google Play quản lý.</p>
    <fieldset disabled={!isOwner || busy} className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {[['manual7Credits', 'Lượt gói cấp thử 7 ngày'], ['manual30Credits', 'Lượt gói cấp tay 30 ngày'], ['monthlyCredits', 'Lượt Pro mỗi kỳ tháng (app cũ)']].map(([key, label]) => <label key={key} className="grid gap-1">{label}<input className="control" name={key} type="number" min="1" step="1" required defaultValue={policy[key] || ''} /></label>)}
      </div>
      <label className="grid gap-1">Subscription productId<input className="control" name="playProductId" required defaultValue={policy.playProductId} /></label>
      <label className="grid gap-1">Base plan tháng<input className="control" name="basePlanId" required defaultValue={policy.basePlanId} /></label>

      <h3 className="font-semibold">Gói bán trên Google Play</h3>
      <p>Số tháng mỗi kỳ: 1 là gói tháng, 12 là gói năm. Gói năm cấp số lượt trên mỗi tháng, không cấp cả năm một lần.</p>
      {plans.map((plan, index) => <PlanRow key={index} plan={plan} index={index} isLast={plans.length === 1}
        locked={plan.productId === policy.playProductId && plan.basePlanId === policy.basePlanId}
        onChange={next => setPlans(plans.map((item, i) => i === index ? next : item))}
        onRemove={() => setPlans(plans.filter((_, i) => i !== index))} />)}
      <button type="button" className="soft-button" onClick={() => setPlans([...plans,
        { productId: '', basePlanId: '', periodMonths: 1, monthlyCredits: policy.monthlyCredits || 1, enabled: true }])}>Thêm gói</button>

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
