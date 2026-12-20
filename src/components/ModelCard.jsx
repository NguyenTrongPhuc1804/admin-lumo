import { Icon } from './Icon.jsx';
import { getModelHealth } from '../utils/models.mjs';

export function ModelCard({ model, isOwner, busy, connection, onToggle, onVerify, onEdit }) {
  const checking = connection?.status === 'checking';
  const disabled = busy || checking;
  const health = getModelHealth(model);
  const checkedAt = model.health?.checkedAt ? new Date(model.health.checkedAt) : null;
  const healthColor = health.status === 'failure' || health.speed === 'slow' ? 'bg-rose-50 text-rose-700' : health.speed === 'medium' ? 'bg-amber-50 text-amber-800' : health.speed === 'fast' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600';
  const healthLabel = health.latencyMs !== null ? `${health.latencyMs.toLocaleString('vi-VN')} ms` : health.status === 'failure' ? 'Kiểm tra thất bại' : health.status === 'success' ? 'Chưa có số đo' : 'Chưa kiểm tra';
  return (
    <article className={`flex h-full min-w-0 flex-col gap-4 rounded-2xl border p-5 shadow-sm transition-shadow hover:shadow-md ${model.recommended ? 'border-emerald-300' : 'border-slate-200'} ${model.enabled ? 'bg-white' : 'bg-white/80'}`}>
      <div className="flex items-start gap-3">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl border ${model.enabled ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-500'}`}><Icon name="neurology" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-heading text-sm font-bold" title={model.name}>{model.name}</h3>
          <p className="truncate font-mono text-xs text-slate-500" title={model.code}>{model.code}</p>
        </div>
        <div className="grid shrink-0 justify-items-end gap-1">
          {isOwner && <button type="button" role="switch" aria-checked={model.enabled} aria-label={`Kích hoạt ${model.name}`} disabled={disabled} onClick={() => onToggle(model)} className={`flex h-6 w-11 items-center rounded-full p-1 disabled:opacity-50 ${model.enabled ? 'justify-end bg-primary' : 'justify-start bg-muted'}`}>
            <span className="size-4 rounded-full bg-white" />
          </button>}
          <span className={`text-[11px] font-semibold ${model.enabled ? 'text-primary' : 'text-muted'}`}>{model.enabled ? 'Đang bật' : 'Đã tắt'}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
        <span className={`rounded-full border px-2.5 py-0.5 ${model.tier === 'free' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-700'}`}>{model.tier === 'free' ? 'Free & Guest' : 'Pro'}</span>
        <span role="status" className={`rounded-md px-2 py-1 font-mono ${healthColor}`}>{healthLabel}</span>
      </div>
      {model.recommended && <span className="self-start rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">Tối ưu (Admin chọn)</span>}
      <p className="min-h-8 line-clamp-2 text-xs leading-relaxed break-words text-slate-600">{model.description || 'Chưa có mô tả phong cách dịch.'}</p>
      <dl className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-slate-500">Base URL</dt>
          <dd className="min-w-0 truncate font-mono" title={model.baseUrl}>{model.baseUrl || 'Chưa cấu hình'}</dd>
        </div>
        {isOwner && <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-slate-500">API key</dt>
          <dd className="min-w-0 truncate font-mono text-slate-600">{model.apiKey || 'Chưa cấu hình'}</dd>
        </div>}
      </dl>
      <div className="mt-auto flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500"><span>Kiểm tra cuối</span><span className="font-mono">{checkedAt && Number.isFinite(checkedAt.getTime()) ? checkedAt.toLocaleString('vi-VN') : 'Chưa có dữ liệu'}</span></div>
      {isOwner && connection?.status === 'success' && <p role="status" className="self-start rounded-full bg-mint/40 px-2.5 py-1 text-xs font-semibold text-primary">
        {Number.isInteger(connection.latencyMs) && connection.latencyMs >= 0
          ? `Kết nối thành công · ${connection.latencyMs} ms`
          : 'Kết nối thành công'}
      </p>}
      {isOwner && connection?.status === 'error' && <p role="alert" className="rounded-lg bg-blush/50 px-2.5 py-1.5 text-xs break-words text-danger">Kết nối thất bại: {connection.message}</p>}
      {isOwner && <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
        <button type="button" className="inline-flex min-h-10 items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2 py-2 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50" disabled={disabled} onClick={() => onVerify(model)}>{checking && <Icon name="progress_activity" className="motion-safe:animate-spin" />}{checking ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>
        <button type="button" className="min-h-10 rounded-xl bg-slate-100 px-3 py-2 text-slate-700 hover:bg-slate-200 disabled:opacity-50" aria-haspopup="dialog" disabled={disabled} onClick={() => onEdit(model)}>Chỉnh sửa</button>
      </div>}
    </article>
  );
}
