import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Icon } from '../components/Icon.jsx';
import { useAdminStore } from '../store/adminStore.mjs';
import CreditPolicyPanel, { PRO_CONFIG_ID } from '../components/CreditPolicyPanel.jsx';

// Nút "Áp dụng hạn mức" nằm ở header (ngoài form) vẫn submit form bên dưới nhờ thuộc tính form.
export const QUOTA_FORM_ID = 'quota-limits-form';

// Panel Pro là khối ngay bên dưới, không phải route. Cuộn bằng scrollIntoView để không đổi hash,
// vì App dùng hash làm router và mọi hash lạ sẽ bị đưa về trang Tài khoản (mất draft).
function scrollToProConfig() {
  document.getElementById(PRO_CONFIG_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const tiers = [
  { key: 'guestLimit', icon: 'no_accounts', title: 'Khách vãng lai', subtitle: 'Không cần tài khoản', unit: 'lượt / bản cài', label: 'Tổng lượt thử', min: 0, max: 100, cycle: 'Không tự làm mới. Nhập 0 để tắt dùng thử.', features: ['Dịch thủ công bằng Lens', 'Google Dịch và nhóm model AI Free & Guest'] },
  { key: 'freeLimit', icon: 'person', title: 'Free Registered', subtitle: 'Tài khoản miễn phí', unit: 'lượt / ngày', label: 'Lượt mỗi ngày', min: 1, max: 10000, cycle: 'Làm mới lúc 00:00 giờ Việt Nam.', features: ['Dịch thủ công bằng Lens', 'Google Dịch và nhóm model AI Free & Guest'] },
  { icon: 'verified', title: 'Pro', subtitle: 'Gói thành viên', features: ['Định mức lượt mỗi tháng theo gói', 'Quyền dùng model theo gói'] },
];

const bonusRules = [
  ['referral', 'share', 'Mã giới thiệu bạn bè', ['installation', 'month']],
  ['rewardedVideo', 'smart_display', 'Video tài trợ', ['view', 'day']],
];
const periods = { day: 'Ngày', week: 'Tuần', month: 'Tháng', installation: 'Lần cài', view: 'Lần xem' };
const groupLabels = { guest: 'Khách vãng lai', free: 'Free Registered' };
const fields = { 'bonusRules.checkIn': 'Điểm danh hằng ngày (đã ngừng)', guestLimit: 'Hạn mức Guest', freeLimit: 'Hạn mức Free', sharedAiModelId: 'Model AI cho Free và Guest', ...Object.fromEntries(bonusRules.map(([key, , title]) => [`bonusRules.${key}`, title])) };
const formatTime = (value) => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const formatValue = (value, unit = 'lượt') => value == null ? 'Chưa cấu hình' : typeof value === 'object'
  ? `${value.reward} ${unit}, tối đa ${value.maxClaims} lần / ${periods[value.period].toLowerCase()} · ${value.enabled ? 'Bật' : 'Tắt'}` : String(value);

export function QuotaPolicyPage({ isOwner }) {
  const read = useAdminStore((s) => s.getQuotaPolicy);
  const save = useAdminStore((s) => s.saveQuotaPolicy);
  const [policy, setPolicy] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [bonusDrafts, setBonusDrafts] = useState({});
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState('');
  const readBonus = useAdminStore((s) => s.getBonusRules);
  const saveBonus = useAdminStore((s) => s.saveBonusRule);
  const readAudit = useAdminStore((s) => s.getQuotaAudit);
  const readUsage = useAdminStore((s) => s.getQuotaUsage);
  const [overview, setOverview] = useState({});
  const [conflict, setConflict] = useState(false);
  const [auditVersion, setAuditVersion] = useState(0);

  useEffect(() => {
    let active = true;
    for (const [key, load] of [['bonus', readBonus], ['usage', readUsage]]) {
      load().then((data) => { if (active) setOverview((current) => ({ ...current, [key]: data })); })
        .catch((err) => { if (active) setOverview((current) => ({ ...current, [key]: { error: err.message } })); });
    }
    return () => { active = false; };
  }, [readBonus, readUsage, attempt]);

  useEffect(() => {
    let active = true;
    readAudit().then((data) => { if (active) setOverview((current) => ({ ...current, audit: data })); })
      .catch((err) => { if (active) setOverview((current) => ({ ...current, audit: { error: err.message } })); });
    return () => { active = false; };
  }, [readAudit, attempt, auditVersion]);

  function reload() {
    setConflict(false);
    setError('');
    setFeedback(null);
    setPolicy(null);
    setOverview({});
    setBonusDrafts({});
    setAttempt((value) => value + 1);
  }

  async function submitBonus(event, rule) {
    event.preventDefault();
    if (!isOwner || saving || conflict) return;
    const fields = new FormData(event.currentTarget);
    const revision = overview.bonus.revision;
    setSaving(rule);
    setError('');
    setFeedback(null);
    try {
      const next = await saveBonus(rule, { reward: Number(fields.get('reward')), maxClaims: Number(fields.get('maxClaims')), period: fields.get('period'), enabled: fields.has('enabled'), revision });
      if (next) {
        setOverview((current) => ({ ...current, bonus: next }));
        setPolicy((current) => current?.revision === revision ? { ...current, revision: next.revision } : current);
        setAuditVersion((value) => value + 1);
        setBonusDrafts((current) => ({ ...current, [rule]: undefined }));
        toast.success('Đã lưu cấu hình · Chưa cấp lượt tự động');
      }
    } catch (err) {
      setConflict(err.status === 409);
      setFeedback({ key: rule, message: err.message });
    }
    finally { setSaving(''); }
  }

  useEffect(() => {
    let active = true;
    read().then((data) => {
      if (active && data) { setPolicy(data); setDraft(data); }
    }).catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [read, attempt]);

  async function submit(event) {
    event.preventDefault();
    if (!isOwner || saving || conflict || !window.confirm('Áp dụng hạn mức mới cho tất cả người dùng? Số lượt đã dùng không thay đổi.')) return;
    setSaving('limits');
    setError('');
    setFeedback(null);
    try {
      const next = await save({
        guestLimit: Number(draft.guestLimit), freeLimit: Number(draft.freeLimit), revision: policy.revision,
      });
      if (next) {
        setOverview((current) => current.bonus?.revision === policy.revision
          ? { ...current, bonus: { ...current.bonus, revision: next.revision } } : current);
        setPolicy(next);
        setDraft(next);
        setAuditVersion((value) => value + 1);
        toast.success('Đã áp dụng hạn mức mới.');
      }
    } catch (err) {
      setConflict(err.status === 409);
      setFeedback({ key: 'limits', message: err.message });
    }
    finally { setSaving(''); }
  }

  // Nút chỉ bật khi đã tải xong, là owner, không đang lưu/conflict và thật sự có thay đổi.
  const canApply = !!policy && !!draft && isOwner && tiers.some(({ key }) => key && String(policy[key]) !== String(draft[key]));

  return <>
    {/* Feedback hạn mức chỉ render một lần, ngay dưới nút Áp dụng ở header. */}
    <QuotaPageHeader isOwner={isOwner} canApply={canApply} saving={saving} blocked={conflict} feedback={feedback} onReload={reload} />
    {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
    {((!policy && error) || Object.values(overview).some((section) => section?.error)) &&
      <button type="button" className="soft-button justify-self-start" disabled={!!saving} onClick={reload}>Tải lại dữ liệu</button>}
    {!policy && !error && <p role="status" className="text-sm text-slate-500">Đang tải hạn mức…</p>}
    {/* Form không nhận feedback hạn mức nữa (truyền null) để thông điệp không bị render hai lần. */}
    {policy && <QuotaPolicyForm {...{ policy, draft, isOwner, saving }} feedback={null} blocked={conflict} onReload={reload} onSubmit={submit} onChange={(key, value) => {
      setDraft({ ...draft, [key]: value });
      if (feedback?.key === 'limits') setFeedback(null);
    }} />}
    <CreditPolicyPanel isOwner={isOwner} />
    <QuotaOverview {...overview} {...{ isOwner, saving, feedback, bonusDrafts }} blocked={conflict} onReload={reload} onSave={submitBonus} onChange={(key, values) => {
      setBonusDrafts((current) => ({ ...current, [key]: values }));
      if (feedback?.key === key) setFeedback(null);
    }} />
    <QuotaAudit {...overview.audit} loading={!overview.audit} />
  </>;
}

export function QuotaPageHeader({ isOwner, canApply, saving, blocked, feedback, onReload }) {
  return <section className="flex flex-col gap-4">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Quản lý Gói &amp; Hạn mức</h1>
        <p className="mt-1 text-sm text-slate-500">{isOwner ? 'Cấu hình lượt dịch cho khách và tài khoản Free.' : 'Chính sách lượt dịch hiện tại. Bạn chỉ có quyền xem.'}</p>
      </div>
      {isOwner && <button type="submit" form={QUOTA_FORM_ID} disabled={!canApply || !!saving || blocked}
        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50">
        <Icon name="check" />{saving === 'limits' ? 'Đang lưu…' : 'Áp dụng hạn mức'}
      </button>}
    </div>
    {/* Lỗi/conflict của hạn mức hiện ngay dưới nút vừa bấm, không nằm cuối card ma trận. */}
    {feedback?.key === 'limits' && <SaveFeedback feedback={feedback} blocked={blocked} onReload={onReload} />}
  </section>;
}

function SaveFeedback({ feedback, blocked, onReload }) {
  return <>
    {feedback?.message && <p role="alert" className="text-sm text-danger">{feedback.message}</p>}
    {blocked && <button type="button" className="soft-button" onClick={onReload}>Tải lại dữ liệu</button>}
  </>;
}

export function QuotaPolicyForm({ policy, draft, isOwner, saving, blocked, feedback, onReload, onSubmit, onChange }) {
  return <form id={QUOTA_FORM_ID} onSubmit={onSubmit} className="grid gap-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-labelledby="quota-tier-title">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="quota-tier-title" className="font-heading text-lg font-bold">Ma trận gói tài khoản</h2>
          <p className="mt-0.5 text-sm text-slate-500">So sánh hạn mức, quyền dùng model và tính năng theo từng gói.</p>
        </div>
        {policy.updatedAt && <p className="text-xs text-slate-500">Cập nhật lần cuối: <strong className="font-medium text-slate-700">{formatTime(policy.updatedAt)}</strong> · {policy.updatedBy}</p>}
      </div>
      <div className="grid gap-5 md:grid-cols-3">
        {tiers.map(({ key, icon, title, subtitle, unit, cycle, label, min, max, features }) => <article key={title} className={`flex min-w-0 flex-col gap-4 rounded-2xl border p-5 ${key === 'freeLimit' ? 'border-emerald-500 bg-emerald-50/20' : 'border-slate-200 bg-slate-50/40'}`}>
          <header className="flex items-center gap-3">
            <span className={`grid size-10 shrink-0 place-items-center rounded-xl border ${key === 'freeLimit' ? 'border-emerald-200 bg-emerald-100 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-600'}`}><Icon name={icon} /></span>
            <div className="min-w-0"><h3 className="font-heading text-lg leading-tight font-bold">{title}</h3><p className="mt-1 text-xs text-slate-500">{subtitle}</p></div>
          </header>
          <div className="rounded-xl border border-slate-200/70 bg-white p-3.5">
            <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Hạn mức dịch</p>
            {key
              ? <><p className="mt-1 text-xs font-medium text-slate-500"><strong className="mr-1.5 text-2xl font-bold text-slate-900 tabular-nums">{policy[key].toLocaleString('vi-VN')}</strong>{unit}</p><p className="mt-1 text-[11px] text-slate-500">{cycle}</p></>
              : <p className="mt-1.5 text-xs leading-relaxed text-slate-600">Định mức theo gói, cấu hình tại Gói bán trên Google Play bên dưới.</p>}
          </div>
          <div className="mb-auto">
            <p className="text-xs font-semibold text-slate-700">Tính năng &amp; model</p>
            <ul className="mt-2 grid gap-1.5 text-xs text-slate-600">{features.map((feature) => <li key={feature} className="flex items-start gap-2"><Icon name="check_circle" className="shrink-0 text-emerald-600" />{feature}</li>)}</ul>
          </div>
          {key && isOwner && <label htmlFor={key} className="grid gap-1.5 border-t border-slate-200 pt-4 text-xs font-semibold text-slate-700">{label}
            <input id={key} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-900" type="number" required min={min} max={max} step="1" disabled={!!saving || blocked} value={draft[key]} onChange={(event) => onChange(key, event.target.value)} />
          </label>}
          {!key && <div className="border-t border-slate-200 pt-4">
            <button type="button" onClick={scrollToProConfig}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Đi tới cấu hình Pro<Icon name="keyboard_arrow_down" /></button>
          </div>}
        </article>)}
      </div>
      <section className="flex flex-col gap-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5">
        <p className="text-xs font-bold text-slate-800">Model AI cho Free và Guest</p>
        <p className="text-xs text-slate-600">Cấu hình nhóm model Free &amp; Guest và chọn model tối ưu ngay tại trang <a href="#models" className="font-semibold text-emerald-700 underline decoration-emerald-700/40 underline-offset-2 hover:text-emerald-800">Quản lý Model AI</a>. Dùng chung lượt với Google Dịch và tự động chuyển dự phòng khi lỗi.</p>
      </section>
      {isOwner && feedback?.key === 'limits' && <div className="flex flex-wrap items-center justify-end gap-2">
        <SaveFeedback feedback={feedback} blocked={blocked} onReload={onReload} />
      </div>}
    </form>;
}

export function QuotaOverview({ bonus, usage, isOwner, saving, blocked, onSave, onChange, onReload, feedback, bonusDrafts = {} }) {
  return <div className="grid items-start gap-5 lg:grid-cols-12">
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 lg:col-span-7" aria-labelledby="bonus-rules-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="bonus-rules-title" className="flex items-center gap-2 font-heading text-lg font-bold"><Icon name="card_giftcard" className="text-emerald-600" />Quy tắc cấp lượt thưởng</h2>
          <p className="mt-0.5 text-sm text-slate-500">Chỉ cấu hình lượt thưởng không hết hạn; chưa tự động cấp từ quảng cáo hoặc giới thiệu.</p>
        </div>
        <span className="shrink-0 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">Chỉ lưu cấu hình</span>
      </div>
      {bonus?.error && <p className="mt-3 text-sm font-semibold text-danger" role="alert">{bonus.error}</p>}
      {!bonus && <p className="mt-3 text-sm text-slate-500" role="status">Đang tải quy tắc…</p>}
      <div className="mt-5 grid gap-4">
        {bonusRules.map(([key, icon, title, allowedPeriods]) => {
          const rule = bonus?.rules?.[key];
          const enabled = rule?.enabled === true;
          const draft = bonusDrafts[key] ?? { reward: rule?.reward ?? '', maxClaims: rule?.maxClaims ?? '', period: rule?.period ?? '', enabled };
          const canSave = draft.reward && draft.maxClaims && draft.period && (Number(draft.reward) !== rule?.reward || Number(draft.maxClaims) !== rule?.maxClaims || draft.period !== rule?.period || Boolean(draft.enabled) !== enabled);
          const updateDraft = ({ target }) => onChange(key, { ...draft, [target.name]: target.type === 'checkbox' ? target.checked : target.value });
          return <div key={key} className="grid gap-3.5 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500"><Icon name={icon} /></span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{title}</h3>
                {bonus?.rules && <p className="text-[11px] text-slate-500">{formatValue(rule)}</p>}
              </div>
            </div>
            {isOwner && bonus?.rules && <form aria-label={`Cấu hình ${title}`} onSubmit={(event) => {
              event.preventDefault();
              if (canSave) onSave(event, key);
            }}>
              <fieldset disabled={!!saving || blocked} className="flex min-w-0 flex-wrap items-end gap-2">
                <label className="grid min-w-0 flex-1 gap-1 text-xs">Lượt thưởng<input className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm" name="reward" type="number" required min="1" max="10000" value={draft.reward} onChange={updateDraft} /></label>
                <label className="grid min-w-0 flex-1 gap-1 text-xs">Số lần tối đa<input className="h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm" name="maxClaims" type="number" required min="1" max="100" value={draft.maxClaims} onChange={updateDraft} /></label>
                <label className="grid gap-1 text-xs">Chu kỳ<select className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" name="period" required value={draft.period} onChange={updateDraft}><option value="" disabled>Chọn</option>{allowedPeriods.map((period) => <option key={period} value={period}>{periods[period]}</option>)}</select></label>
                <label className="flex items-center gap-2 text-sm"><input name="enabled" type="checkbox" role="switch" checked={Boolean(draft.enabled)} onChange={updateDraft} />Bật quy tắc</label>
                <button type="submit" className="soft-button" disabled={!canSave || !!saving || blocked} aria-label={`Lưu cấu hình ${title}`}>{saving === key ? 'Đang lưu…' : 'Lưu'}</button>
              </fieldset>
              <SaveFeedback feedback={feedback?.key === key ? feedback : null} blocked={blocked && feedback?.key === key} onReload={onReload} />
            </form>}
          </div>;
        })}
      </div>
    </section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 lg:col-span-5" aria-labelledby="resource-share-title">
      <h2 id="resource-share-title" className="flex items-center gap-2 font-heading text-lg font-bold"><Icon name="pie_chart" className="text-emerald-600" />Tỷ trọng lượt gọi AI</h2>
      <p className="mt-0.5 text-sm text-slate-500">24 khung giờ gần nhất, kể cả giờ hiện tại. Không phản ánh chi phí hoặc tải OCR.</p>
      {!usage && <p className="mt-4 text-sm text-slate-500" role="status">Đang tải thống kê…</p>}
      {usage?.error && <p className="mt-4 text-sm font-semibold text-danger" role="alert">{usage.error}</p>}
      {usage?.total === 0 && <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Chưa có dữ liệu lượt gọi AI trong khoảng này.</p>}
      {usage?.total > 0 && <ul className="mt-4 grid gap-3">
        {usage.groups.map(({ key, calls, share }) => <li key={key} className="grid gap-1.5">
          <div className="flex flex-wrap justify-between gap-2 text-xs"><span className="font-semibold text-slate-700">{groupLabels[key]}</span><span className="font-semibold text-slate-900 tabular-nums">{calls.toLocaleString('vi-VN')} lượt · {share.toLocaleString('vi-VN')}%</span></div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true"><div style={{ width: `${share}%` }} className={`h-full rounded-full ${key === 'free' ? 'bg-emerald-700' : 'bg-slate-500'}`} /></div>
        </li>)}
      </ul>}
      <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">Chỉ thống kê lượt gọi AI của Free và Khách.</p>
    </section>
  </div>;
}

export function QuotaAudit({ items = [], error, loading }) {
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-labelledby="policy-audit-title">
    <h2 id="policy-audit-title" className="flex items-center gap-2 font-heading text-lg font-bold"><Icon name="history" className="text-emerald-600" />Nhật ký điều chỉnh gần nhất</h2>
    <p className="mt-0.5 text-sm text-slate-500">Tối đa 50 lần thay đổi gần nhất · Giờ Việt Nam.</p>
    {loading ? <p className="mt-4 text-sm text-slate-500" role="status">Đang tải nhật ký…</p>
      : error ? <p className="mt-4 text-sm font-semibold text-danger" role="alert">{error}</p>
      : items.length === 0 ? <p className="mt-4 text-sm text-slate-500">Chưa có điều chỉnh nào được ghi nhận.</p>
      : <ol className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100">{items.map(({ updatedBy, updatedAt, changes }, index) => <li key={`${updatedAt}:${index}`} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-bold break-all text-slate-800">{updatedBy}</p>
          <ul className="mt-0.5 grid gap-0.5 text-xs text-slate-600">{changes.map(({ field, before, after }) => <li key={field}><span className="font-semibold text-slate-700">{fields[field]}:</span> {formatValue(before)} → {formatValue(after)}</li>)}</ul>
        </div>
        <time dateTime={updatedAt} className="text-xs text-slate-500 tabular-nums">{formatTime(updatedAt)}</time>
      </li>)}</ol>}
  </section>;
}
