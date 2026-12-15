import { useEffect, useState } from 'react';
import { useAdminStore } from '../store/adminStore.mjs';
import { createCreditDraft, buildCreditPolicyInput } from '../lib/credit-policy-form.mjs';

function PlanRow({ plan, index, locked, onChange, onRemove }) {
  const set = key => event => onChange({ ...plan, [key]: event.target.value });
  const number = key => event => onChange({ ...plan, [key]: Number(event.target.value) });
  return <div className="grid min-w-0 gap-3 rounded-xl border border-line p-4">
    <h4 className="font-semibold">Gói {index + 1}{locked && <span className="ml-2 inline-block rounded bg-mint/30 px-2 py-1 text-xs text-primary">Tương thích app cũ</span>}</h4>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <label htmlFor={`plan-productId-${index + 1}`} className="grid min-w-0 gap-1 text-sm">Mã sản phẩm
        <input id={`plan-productId-${index + 1}`} className="control w-full min-w-0" required
          value={plan.productId} onChange={set('productId')} />
      </label>
      <label htmlFor={`plan-basePlanId-${index + 1}`} className="grid min-w-0 gap-1 text-sm">Mã gói cơ bản
        <input id={`plan-basePlanId-${index + 1}`} className="control w-full min-w-0" required
          value={plan.basePlanId} onChange={set('basePlanId')} />
      </label>
      <label htmlFor={`plan-periodMonths-${index + 1}`} className="grid min-w-0 gap-1 text-sm">Kỳ thanh toán
        <select id={`plan-periodMonths-${index + 1}`} className="control w-full min-w-0" disabled={locked}
          value={plan.periodMonths} onChange={number('periodMonths')}>
          <option value="1">Mỗi tháng</option>
          <option value="12">Mỗi năm</option>
          <optgroup label="Chu kỳ khác">{Array.from({ length: 10 }, (_, i) => <option key={i + 2} value={i + 2}>Mỗi {i + 2} tháng</option>)}</optgroup>
        </select>
      </label>
      <label htmlFor={`plan-monthlyCredits-${index + 1}`} className="grid min-w-0 gap-1 text-sm">Số lượt mỗi tháng
        <input id={`plan-monthlyCredits-${index + 1}`} className="control w-full min-w-0" type="number"
          required min="1" step="1" value={plan.monthlyCredits} onChange={number('monthlyCredits')} />
      </label>
    </div>
    {locked && <p className="text-xs text-muted">Giữ kỳ 1 tháng cho app cũ. Có thể sửa mã, số lượt hoặc tắt bán; không thể bỏ gói này.</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={`plan-enabled-${index + 1}`} className="flex items-center gap-2 text-sm"><input id={`plan-enabled-${index + 1}`} type="checkbox" checked={plan.enabled}
        onChange={event => onChange({ ...plan, enabled: event.target.checked })} /> Đang bán</label>
      <button type="button" className="soft-button" disabled={locked} onClick={onRemove}>Bỏ gói</button>
    </div>
  </div>;
}

export function CreditPolicyForm({ policy, isOwner, busy, onSave }) {
  const [topups, setTopups] = useState(() => (policy.topups ?? []).map(product => ({ ...product, enabled: product.enabled !== false })));
  const [draft, setDraft] = useState(() => createCreditDraft(policy));
  const [grants, setGrants] = useState({ manual7Credits: policy.manual7Credits, manual30Credits: policy.manual30Credits });
  const [error, setError] = useState('');
  const savedPlanCount = draft.plans.length - (draft.legacySynthetic && draft.plans[draft.legacyIndex].enabled !== false ? 1 : 0);
  return <form className="grid min-w-0 gap-4 rounded-xl border border-line bg-white p-4 sm:p-5" onSubmit={async event => {
    event.preventDefault();
    if (!isOwner || busy) return;
    try {
      const payload = buildCreditPolicyInput(policy, draft, grants, topups);
      setError('');
      await onSave(payload);
    } catch (failure) { setError(failure.message); }
  }}>
    <h2 className="font-heading text-xl font-bold">Định mức lượt Pro và Google Play</h2>
    <p className="text-sm text-muted">Chỉ áp dụng cho lần cấp/kỳ tiếp theo. Giá bán do Google Play quản lý.</p>
    <fieldset disabled={!isOwner || busy} className="grid min-w-0 gap-5">
      <section aria-labelledby="manual-grants-title" className="grid gap-3">
        <h3 id="manual-grants-title" className="font-semibold">Lượt cấp tay</h3>
        <p className="text-sm text-muted">Định mức khi quản trị viên cấp Pro thủ công, tách biệt với thanh toán Google Play.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {[['manual7Credits', 'Gói thử 7 ngày'], ['manual30Credits', 'Gói cấp tay 30 ngày']].map(([key, label]) => <label key={key} htmlFor={key} className="grid min-w-0 gap-1 text-sm">{label} (lượt)
            <input id={key} className="control w-full min-w-0" name={key} type="number" min="1" step="1" required value={grants[key] ?? ''}
              onChange={event => setGrants({ ...grants, [key]: Number(event.target.value) })} />
          </label>)}
        </div>
      </section>
      <section aria-labelledby="play-plans-title" className="grid min-w-0 gap-3 border-t border-line pt-5">
        <h3 id="play-plans-title" className="font-semibold">Gói bán trên Google Play</h3>
        <p className="text-sm text-muted">Mỗi gói cấp số lượt bên dưới theo từng tháng, không cấp cả năm một lần. Tắt bán không xóa cấu hình.</p>
        {draft.legacySynthetic && <p className="text-sm text-muted">Khi đang bán, gói tương thích được lưu ở cấu hình app cũ, không chiếm chỗ trong danh sách gói. Để tắt bán gói này, cần một chỗ trong giới hạn 20 gói.</p>}
        {draft.plans.map((plan, index) => <PlanRow key={index} plan={plan} index={index} locked={index === draft.legacyIndex}
          onChange={next => setDraft({ ...draft, plans: draft.plans.map((item, i) => i === index ? next : item) })}
          onRemove={() => {
            if (index === draft.legacyIndex) return;
            setDraft({ ...draft, plans: draft.plans.filter((_, i) => i !== index), legacyIndex: draft.legacyIndex - (index < draft.legacyIndex ? 1 : 0) });
          }} />)}
        <button type="button" className="soft-button justify-self-start" disabled={savedPlanCount >= 20} onClick={() => setDraft({ ...draft, plans: [...draft.plans,
          { productId: '', basePlanId: '', periodMonths: 1, monthlyCredits: 0, enabled: true }] })}>Thêm gói</button>
      </section>
      <section aria-labelledby="topups-title" className="grid min-w-0 gap-3 border-t border-line pt-5">
        <h3 id="topups-title" className="font-semibold">Lượt mua thêm</h3>
        <p className="text-sm text-muted">Lượt mua thêm hết hạn cùng gói Pro đã chọn khi mua.</p>
        {topups.map((product, index) => <div key={index} className="grid min-w-0 gap-3 rounded-xl border border-line p-4 sm:grid-cols-2">
          <label htmlFor={`topup-productId-${index + 1}`} className="grid min-w-0 gap-1 text-sm">Mã sản phẩm
            <input id={`topup-productId-${index + 1}`} className="control w-full min-w-0" required value={product.productId} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, productId: event.target.value } : p))} />
          </label>
          <label htmlFor={`topup-credits-${index + 1}`} className="grid min-w-0 gap-1 text-sm">Số lượt mua thêm
            <input id={`topup-credits-${index + 1}`} className="control w-full min-w-0" type="number" required min="1" step="1" value={product.credits} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, credits: Number(event.target.value) } : p))} />
          </label>
          <label htmlFor={`topup-enabled-${index + 1}`} className="flex items-center gap-2 text-sm"><input id={`topup-enabled-${index + 1}`} type="checkbox" checked={product.enabled} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, enabled: event.target.checked } : p))} /> Đang bán</label>
          <button type="button" className="soft-button justify-self-end" onClick={() => setTopups(topups.filter((_, i) => i !== index))}>Bỏ sản phẩm</button>
        </div>)}
        <button type="button" className="soft-button justify-self-start" disabled={topups.length >= 50} onClick={() => setTopups([...topups, { productId: '', credits: 1, enabled: false }])}>Thêm sản phẩm lượt</button>
      </section>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {isOwner && <button type="submit" className="soft-button justify-self-end">Lưu định mức</button>}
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
      finally { setBusy(false); }
    }} />}
  </section>;
}
