import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ModelsContent } from '../components/ModelsContent.jsx';
import { ModelDialog } from '../components/ModelDialog.jsx';
import { useAdminStore } from '../store/adminStore.mjs';
import { defaultModelFilters } from '../utils/models.mjs';

export function ModelsPage({ isOwner }) {
  const listModels = useAdminStore((state) => state.listModels);
  const saveModel = useAdminStore((state) => state.saveModel);
  const deleteModel = useAdminStore((state) => state.deleteModel);
  const startModelChecks = useAdminStore((state) => state.startModelChecks);
  const readModelChecks = useAdminStore((state) => state.readModelChecks);
  const dialog = useRef(null);
  const [models, setModels] = useState([]);
  const [filters, setFilters] = useState({ ...defaultModelFilters });
  const [editor, setEditor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [listError, setListError] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [busy, setBusy] = useState('');
  const [connections] = useState({});
  const [batch, setBatch] = useState(null);
  const checking = useRef(false);

  useEffect(() => {
    if (!batch?.batchId || batch.status !== 'running') return;
    let active = true;
    let timer;
    async function poll() {
      try {
        const result = await readModelChecks(batch.batchId);
        if (!active || !result) return;
        if (result.status === 'running') {
          setBatch(result);
          timer = setTimeout(poll, 1500);
        } else {
          const updated = await listModels();
          if (active) {
            if (updated) setModels(updated);
            setBatch(result);
            checking.current = false;
            setBusy('');
          }
        }
      } catch (error) {
        if (active) {
          toast.error(error.message);
          checking.current = false;
          setBusy('');
          setBatch(null);
        }
      }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [batch?.batchId, batch?.status, readModelChecks, listModels]);

  useEffect(() => {
    let active = true;
    listModels().then((data) => {
      if (active && data) setModels(data);
    }).catch((error) => {
      if (active) setListError(error.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt, listModels]);

  function retry() {
    setListError('');
    setLoading(true);
    setAttempt(attempt + 1);
  }

  function openEditor(model) {
    setEditor({ model });
    setDialogError('');
  }

  async function checkConnection(model) {
    if (!isOwner || busy || checking.current) return;
    if (!window.confirm('Kiểm tra có thể phát sinh phí API. Model thất bại sẽ bị tắt ngay. Tiếp tục?')) return;
    checking.current = true;
    setBusy('check');
    try {
      const result = await startModelChecks(model?.id);
      if (!result) { checking.current = false; setBusy(''); return; }
      setBatch({ batchId: result.batchId, status: 'running', completed: 0 });
    } catch (error) {
      checking.current = false;
      setBusy('');
      toast.error(error.message);
    }
  }

  async function run(action, model, fields) {
    if (!isOwner || busy) return;
    const inDialog = action === 'save' || action === 'delete';
    setBusy(action);
    setDialogError('');
    try {
      if (action === 'delete') {
        if (!await deleteModel(model.id)) return;
        setModels((current) => current.filter((entry) => entry.id !== model.id));
        toast.success(`Đã xóa ${model.name}.`);
      } else {
        const updated = await saveModel(model?.id, action === 'toggle' ? { enabled: !model.enabled } : fields);
        if (!updated) return;
        setModels((current) => {
          const nextList = model ? current.map((entry) => entry.id === model.id ? updated : entry) : [...current, updated];
          if (!updated.recommended) return nextList;
          return nextList.map((entry) => entry.id !== updated.id && entry.tier === updated.tier ? { ...entry, recommended: false } : entry);
        });
        toast.success(action === 'toggle' ? `Đã ${updated.enabled ? 'bật' : 'tắt'} ${updated.name}.` : `Đã lưu ${updated.name}.`);
      }
      if (inDialog) {
        dialog.current?.close();
      }
    } catch (error) {
      if (inDialog) setDialogError(error.message);
      else toast.error(`${model.name}: ${error.message}`);
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <ModelsContent models={models} filters={filters} loading={loading} listError={listError} isOwner={isOwner} busy={busy} batch={batch} onFiltersChange={(patch) => setFilters((current) => ({ ...current, ...patch }))} onResetFilters={() => setFilters({ ...defaultModelFilters })} onRetry={retry} onAdd={() => openEditor(null)} onCheck={checkConnection} onEdit={openEditor} onToggle={(model) => run('toggle', model)} />
      {isOwner && editor && <ModelDialog dialog={dialog} model={editor.model} busy={!!busy} error={dialogError} onClose={() => setEditor(null)} onSave={(fields) => run('save', editor.model, fields)} onDelete={() => {
        if (window.confirm(`Xóa model ${editor.model.name}? Thao tác này không thể hoàn tác.`)) run('delete', editor.model);
      }} />}
    </>
  );
}
