import { useEffect, useState } from 'react';
import { useAdminStore } from '../store/adminStore.mjs';
import { createCreditDraft, buildCreditPolicyInput } from '../lib/credit-policy-form.mjs';

const planFieldClass = 'grid min-w-0 gap-1 text-xs font-medium text-slate-600';
const planInputClass = 'h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900';

// Id để trang cuộn tới panel này bằng scrollIntoView (không đổi hash, tránh router nhảy trang).
export const PRO_CONFIG_ID = 'pro-google-play';

// Một gói Google Play: header (tên gói, badge, đang bán, bỏ gói) và bốn trường 2×2 từ sm trở lên.
function PlanRow({ plan, index, locked, onChange, onRemove }) {
  const set = key => event => onChange({ ...plan, [key]: event.target.value });
  const number = key => event => onChange({ ...plan, [key]: Number(event.target.value) });
  return <article className="flex min-w-0 flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50/40 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-bold">Gói {index + 1}</h4>
        {locked && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">Tương thích app cũ</span>}
      </div>
      <div className="flex items-center gap-3">
        <label htmlFor={`plan-enabled-${index + 1}`} className="inline-flex items-center gap-1.5 text-xs font-semibold">Đang bán
          <input id={`plan-enabled-${index + 1}`} type="checkbox" checked={plan.enabled}
            onChange={event => onChange({ ...plan, enabled: event.target.checked })} />
        </label>
        <button type="button" className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold disabled:text-slate-400" disabled={locked} onClick={onRemove}>Bỏ gói</button>
      </div>
    </div>
    <div className="grid min-w-0 gap-3.5 sm:grid-cols-2">
      <label htmlFor={`plan-productId-${index + 1}`} className={planFieldClass}>Mã sản phẩm
        <input id={`plan-productId-${index + 1}`} className={planInputClass} required
          value={plan.productId} onChange={set('productId')} />
      </label>
      <label htmlFor={`plan-basePlanId-${index + 1}`} className={planFieldClass}>Mã gói cơ bản
        <input id={`plan-basePlanId-${index + 1}`} className={planInputClass} required
          value={plan.basePlanId} onChange={set('basePlanId')} />
      </label>
      <label htmlFor={`plan-periodMonths-${index + 1}`} className={planFieldClass}>Kỳ thanh toán
        <select id={`plan-periodMonths-${index + 1}`} className={planInputClass} disabled={locked}
          value={plan.periodMonths} onChange={number('periodMonths')}>
          <option value="1">Mỗi tháng</option>
          <option value="12">Mỗi năm</option>
          <optgroup label="Chu kỳ khác">{Array.from({ length: 10 }, (_, i) => <option key={i + 2} value={i + 2}>Mỗi {i + 2} tháng</option>)}</optgroup>
        </select>
      </label>
      <label htmlFor={`plan-monthlyCredits-${index + 1}`} className={planFieldClass}>Số lượt mỗi tháng
        <input id={`plan-monthlyCredits-${index + 1}`} className={planInputClass} type="number"
          required min="1" step="1" value={plan.monthlyCredits} onChange={number('monthlyCredits')} />
      </label>
    </div>
    {locked && <p className="text-[11px] text-slate-500">Giữ kỳ 1 tháng cho app cũ. Có thể sửa mã, số lượt hoặc tắt bán; không thể bỏ gói này.</p>}
  </article>;
}

export function CreditPolicyForm({ policy, isOwner, busy, onSave }) {
  const [topups, setTopups] = useState(() => (policy.topups ?? []).map(product => ({ ...product, enabled: product.enabled !== false })));
  const [draft, setDraft] = useState(() => createCreditDraft(policy));
  const [grants, setGrants] = useState({ manual7Credits: policy.manual7Credits, manual30Credits: policy.manual30Credits });
  const [error, setError] = useState('');
  const savedPlanCount = draft.plans.length - (draft.legacySynthetic && draft.plans[draft.legacyIndex].enabled !== false ? 1 : 0);
  return <form className="grid min-w-0 gap-5" onSubmit={async event => {
    event.preventDefault();
    if (!isOwner || busy) return;
    try {
      const payload = buildCreditPolicyInput(policy, draft, grants, topups);
      setError('');
      await onSave(payload);
    } catch (failure) { setError(failure.message); }
  }}>
    <fieldset disabled={!isOwner || busy} className="grid min-w-0 gap-5">
      <section aria-labelledby="manual-grants-title" className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5">
        <div>
          <h3 id="manual-grants-title" className="text-sm font-bold">Lượt cấp tay</h3>
          <p className="mt-0.5 text-xs text-slate-500">Định mức khi quản trị viên cấp Pro thủ công, tách biệt với thanh toán Google Play.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {[['manual7Credits', 'Gói thử 7 ngày'], ['manual30Credits', 'Gói cấp tay 30 ngày']].map(([key, label]) => <label key={key} htmlFor={key} className={planFieldClass}>{label} (lượt)
            <input id={key} className={planInputClass} name={key} type="number" min="1" step="1" required value={grants[key] ?? ''}
              onChange={event => setGrants({ ...grants, [key]: Number(event.target.value) })} />
          </label>)}
        </div>
      </section>
      <section aria-labelledby="play-plans-title" className="grid min-w-0 gap-4 border-t border-slate-200 pt-5">
        <div>
          <h3 id="play-plans-title" className="text-sm font-bold">Gói bán trên Google Play</h3>
          <p className="mt-0.5 text-xs text-slate-500">Mỗi gói cấp số lượt bên dưới theo từng tháng, không cấp cả năm một lần. Tắt bán không xóa cấu hình.</p>
        </div>
        {draft.legacySynthetic && <p className="text-xs text-slate-500">Khi đang bán, gói tương thích được lưu ở cấu hình app cũ, không chiếm chỗ trong danh sách gói. Để tắt bán gói này, cần một chỗ trong giới hạn 20 gói.</p>}
        <div className="grid gap-4 md:grid-cols-2">
          {draft.plans.map((plan, index) => <PlanRow key={index} plan={plan} index={index} locked={index === draft.legacyIndex}
            onChange={next => setDraft({ ...draft, plans: draft.plans.map((item, i) => i === index ? next : item) })}
            onRemove={() => {
              if (index === draft.legacyIndex) return;
              setDraft({ ...draft, plans: draft.plans.filter((_, i) => i !== index), legacyIndex: draft.legacyIndex - (index < draft.legacyIndex ? 1 : 0) });
            }} />)}
        </div>
        <button type="button" className="justify-self-start rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold disabled:text-slate-400" disabled={savedPlanCount >= 20} onClick={() => setDraft({ ...draft, plans: [...draft.plans,
          { productId: '', basePlanId: '', periodMonths: 1, monthlyCredits: 0, enabled: true }] })}>Thêm gói</button>
      </section>
      <section aria-labelledby="topups-title" className="grid min-w-0 gap-4 border-t border-slate-200 pt-5">
        <div>
          <h3 id="topups-title" className="text-sm font-bold">Lượt mua thêm</h3>
          <p className="mt-0.5 text-xs text-slate-500">Lượt mua thêm hết hạn cùng gói Pro đã chọn khi mua.</p>
        </div>
        {topups.length > 0 && <div className="grid gap-4 md:grid-cols-2">
          {topups.map((product, index) => <div key={index} className="grid min-w-0 gap-3 rounded-xl border border-slate-200 bg-slate-50/40 p-4 sm:grid-cols-2">
            <label htmlFor={`topup-productId-${index + 1}`} className={planFieldClass}>Mã sản phẩm
              <input id={`topup-productId-${index + 1}`} className={planInputClass} required value={product.productId} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, productId: event.target.value } : p))} />
            </label>
            <label htmlFor={`topup-credits-${index + 1}`} className={planFieldClass}>Số lượt mua thêm
              <input id={`topup-credits-${index + 1}`} className={planInputClass} type="number" required min="1" step="1" value={product.credits} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, credits: Number(event.target.value) } : p))} />
            </label>
            <label htmlFor={`topup-enabled-${index + 1}`} className="flex items-center gap-2 text-xs font-semibold"><input id={`topup-enabled-${index + 1}`} type="checkbox" checked={product.enabled} onChange={event => setTopups(topups.map((p, i) => i === index ? { ...p, enabled: event.target.checked } : p))} /> Đang bán</label>
            <button type="button" className="justify-self-end rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold" onClick={() => setTopups(topups.filter((_, i) => i !== index))}>Bỏ sản phẩm</button>
          </div>)}
        </div>}
        <button type="button" className="justify-self-start rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold disabled:text-slate-400" disabled={topups.length >= 50} onClick={() => setTopups([...topups, { productId: '', credits: 1, enabled: false }])}>Thêm sản phẩm lượt</button>
      </section>
      {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
      {isOwner && <button type="submit" className="justify-self-end rounded-xl bg-emerald-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50">Lưu định mức</button>}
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
  return <section id={PRO_CONFIG_ID} className="grid scroll-mt-16 gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h2 className="font-heading text-lg font-bold">Định mức lượt Pro và Google Play</h2>
        <p className="mt-0.5 text-sm text-slate-500">Chỉ áp dụng cho lần cấp/kỳ tiếp theo. Giá bán do Google Play quản lý.</p>
      </div>
      <button type="button" className="justify-self-start rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold disabled:text-slate-400 sm:shrink-0" disabled={busy} onClick={load}>Tải lại định mức</button>
    </div>
    {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
    {policy && <CreditPolicyForm key={policy.revision} {...{ policy, isOwner, busy }} onSave={async fields => {
      setBusy(true);
      try { setPolicy(await save(fields)); setError(''); }
      finally { setBusy(false); }
    }} />}
  </section>;
}
