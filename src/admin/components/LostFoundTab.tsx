import { useEffect, useState, useRef } from 'react';
import type { DragEvent, FormEvent } from 'react';
import { Plus, Trash2, X, UploadCloud, MapPin, Calendar, User, Pencil } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import DatePicker from './DatePicker';

interface LostItem {
  id: string;
  description: string;
  image_url: string | null;
  found_date: string;
  found_by: string | null;
  location_found: string | null;
  status: 'pendiente' | 'reclamado' | 'descartado';
  guest_name: string | null;
  notes: string | null;
  created_at: string;
}

type FormData = {
  description: string;
  found_date: string;
  found_by: string;
  location_found: string;
  guest_name: string;
  notes: string;
  image_url: string;
  status: LostItem['status'];
};

const STATUS_LABEL: Record<string, string> = {
  pendiente: 'Pendiente', reclamado: 'Reclamado', descartado: 'Descartado',
};
const STATUS_STYLE: Record<string, string> = {
  pendiente:  'bg-amber-100 text-amber-700 border-amber-200',
  reclamado:  'bg-green-100 text-green-700 border-green-200',
  descartado: 'bg-gray-100 text-gray-500 border-gray-200',
};

// ── Module-level photo drop zone (stable reference, no remount) ──
function PhotoZone({
  imageUrl, dragOver, uploading,
  onDragOver, onDragLeave, onDrop, onClick, onClear, fileRef, onChange,
}: {
  imageUrl: string; dragOver: boolean; uploading: boolean;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent) => void;
  onClick: () => void;
  onClear: (e: React.MouseEvent) => void;
  fileRef: React.RefObject<HTMLInputElement>;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div
      onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop} onClick={onClick}
      className={`relative border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
        dragOver ? 'border-blue-400 bg-blue-50' : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
      }`}>
      {imageUrl ? (
        <div className="relative inline-block">
          <img src={imageUrl} alt="preview" className="mx-auto max-h-36 rounded-lg object-cover" />
          <button type="button" onClick={onClear}
            className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 text-white rounded-full flex items-center justify-center text-xs">
            ✕
          </button>
        </div>
      ) : uploading ? (
        <div className="space-y-2">
          <UploadCloud size={28} className="mx-auto text-blue-400 animate-pulse" />
          <p className="text-sm text-gray-400">Subiendo foto...</p>
        </div>
      ) : (
        <div className="space-y-2">
          <UploadCloud size={28} className="mx-auto text-gray-300" />
          <p className="text-sm font-medium text-gray-500">Arrastrá la foto aquí</p>
          <p className="text-xs text-gray-400">o hacé click para seleccionar</p>
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onChange} />
    </div>
  );
}

export default function LostFoundTab() {
  const { profile: _profile } = useAuth();
  const [items,        setItems]        = useState<LostItem[]>([]);
  const [loading,      setLoading]      = useState(true);

  // ── Add modal ──
  const [showAdd,      setShowAdd]      = useState(false);
  const [adding,       setAdding]       = useState(false);
  const [addError,     setAddError]     = useState<string | null>(null);
  const [addDragOver,  setAddDragOver]  = useState(false);
  const [addUploading, setAddUploading] = useState(false);
  const addFileRef = useRef<HTMLInputElement>(null);

  // ── Edit modal ──
  const [editTarget,   setEditTarget]   = useState<LostItem | null>(null);
  const [editSaving,   setEditSaving]   = useState(false);
  const [editError,    setEditError]    = useState<string | null>(null);
  const [editDragOver, setEditDragOver] = useState(false);
  const [editUploading,setEditUploading]= useState(false);
  const editFileRef = useRef<HTMLInputElement>(null);

  // ── Delete modal ──
  const [deleteTarget, setDeleteTarget] = useState<LostItem | null>(null);
  const [deleting,     setDeleting]     = useState(false);

  const today = new Date().toISOString().split('T')[0];
  const emptyForm: FormData = {
    description: '', found_date: today, found_by: '',
    location_found: '', guest_name: '', notes: '', image_url: '', status: 'pendiente',
  };
  const [addForm,  setAddForm]  = useState<FormData>(emptyForm);
  const [editForm, setEditForm] = useState<FormData>(emptyForm);

  // ── Fetch ──
  async function fetchItems() {
    setLoading(true);
    const { data } = await supabase.from('lost_items').select('*').order('found_date', { ascending: false });
    setItems(data ?? []);
    setLoading(false);
  }
  useEffect(() => { fetchItems(); }, []);

  // ── Upload ──
  async function uploadImage(file: File, forEdit: boolean) {
    if (!file.type.startsWith('image/')) {
      forEdit ? setEditError('Imagen inválida.') : setAddError('Imagen inválida.');
      return;
    }
    forEdit ? setEditUploading(true) : setAddUploading(true);
    const ext  = file.name.split('.').pop() || 'jpg';
    const path = `lost-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('vitrina-images').upload(path, file);
    if (error) {
      forEdit ? setEditUploading(false) : setAddUploading(false);
      forEdit ? setEditError(error.message) : setAddError(error.message);
      return;
    }
    const { data: pub } = supabase.storage.from('vitrina-images').getPublicUrl(path);
    if (forEdit) { setEditForm(f => ({ ...f, image_url: pub.publicUrl })); setEditUploading(false); }
    else         { setAddForm(f => ({ ...f, image_url: pub.publicUrl }));  setAddUploading(false); }
  }

  // ── Add submit ──
  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    if (!addForm.description.trim()) { setAddError('La descripción es obligatoria.'); return; }
    setAdding(true); setAddError(null);
    const { data, error } = await supabase.from('lost_items').insert({
      description:    addForm.description.trim(),
      image_url:      addForm.image_url      || null,
      found_date:     addForm.found_date,
      found_by:       addForm.found_by.trim()       || null,
      location_found: addForm.location_found.trim() || null,
      status:         addForm.status,
      guest_name:     addForm.guest_name.trim()     || null,
      notes:          addForm.notes.trim()          || null,
    }).select().single();
    setAdding(false);
    if (error) { setAddError(error.message); return; }
    setItems(prev => [data, ...prev]);
    setShowAdd(false);
    setAddForm(emptyForm);
  }

  // ── Open edit ──
  function openEdit(item: LostItem) {
    setEditTarget(item);
    setEditForm({
      description:    item.description,
      found_date:     item.found_date,
      found_by:       item.found_by       ?? '',
      location_found: item.location_found ?? '',
      guest_name:     item.guest_name     ?? '',
      notes:          item.notes          ?? '',
      image_url:      item.image_url      ?? '',
      status:         item.status,
    });
    setEditError(null);
  }

  // ── Edit submit ──
  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    if (!editForm.description.trim()) { setEditError('La descripción es obligatoria.'); return; }
    setEditSaving(true); setEditError(null);
    const updates = {
      description:    editForm.description.trim(),
      image_url:      editForm.image_url      || null,
      found_date:     editForm.found_date,
      found_by:       editForm.found_by.trim()       || null,
      location_found: editForm.location_found.trim() || null,
      status:         editForm.status,
      guest_name:     editForm.guest_name.trim()     || null,
      notes:          editForm.notes.trim()          || null,
    };
    const { error } = await supabase.from('lost_items').update(updates).eq('id', editTarget.id);
    setEditSaving(false);
    if (error) { setEditError(error.message); return; }
    setItems(prev => prev.map(x => x.id === editTarget.id ? { ...x, ...updates } as LostItem : x));
    setEditTarget(null);
  }

  async function updateStatus(item: LostItem, status: LostItem['status']) {
    await supabase.from('lost_items').update({ status }).eq('id', item.id);
    setItems(prev => prev.map(x => x.id === item.id ? { ...x, status } : x));
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    await supabase.from('lost_items').delete().eq('id', deleteTarget.id);
    setItems(prev => prev.filter(x => x.id !== deleteTarget.id));
    setDeleting(false);
    setDeleteTarget(null);
  }

  const pendientes = items.filter(x => x.status === 'pendiente').length;

  // ── Status pill selector (inline, stable) ──
  function StatusPicker({ value, onChange }: { value: LostItem['status']; onChange: (s: LostItem['status']) => void }) {
    return (
      <div className="flex gap-2">
        {(['pendiente', 'reclamado', 'descartado'] as LostItem['status'][]).map(s => (
          <button key={s} type="button" onClick={() => onChange(s)}
            className={`flex-1 py-2 text-xs font-semibold rounded-xl border-2 transition-all ${
              value === s
                ? s === 'pendiente'  ? 'border-amber-400 bg-amber-400 text-white'
                : s === 'reclamado'  ? 'border-green-500 bg-green-500 text-white'
                :                     'border-gray-400 bg-gray-400 text-white'
                : 'border-gray-200 text-gray-400 hover:border-gray-300'
            }`}>
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Sub-header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-sm text-gray-500">
          {items.length} objetos registrados · <span className="text-amber-600 font-semibold">{pendientes} pendientes</span>
        </p>
        <button onClick={() => { setAddForm(emptyForm); setAddError(null); setShowAdd(true); }}
          className="flex items-center gap-1.5 px-4 py-2 bg-gray-900 hover:bg-gray-800 text-white font-semibold text-sm rounded-lg transition-colors">
          <Plus size={16} /> Reportar objeto
        </button>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="text-center py-16 text-gray-400">Cargando...</div>
      ) : items.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <p className="text-5xl mb-3">🔍</p>
          <p className="font-medium text-gray-500">No hay objetos perdidos registrados</p>
          <p className="text-xs mt-1">Cuando el staff encuentre algo, aparecerá aquí</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {items.map(item => (
            <div key={item.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden flex flex-col">
              <div className="relative bg-gray-50 aspect-square">
                {item.image_url
                  ? <img src={item.image_url} alt={item.description} className="w-full h-full object-cover" />
                  : <div className="w-full h-full flex items-center justify-center text-5xl">🔍</div>
                }
                <span className={`absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-full border ${STATUS_STYLE[item.status]}`}>
                  {STATUS_LABEL[item.status]}
                </span>
                <button onClick={() => setDeleteTarget(item)}
                  className="absolute top-2 right-2 w-6 h-6 bg-white/90 rounded-full flex items-center justify-center text-gray-400 hover:text-red-500 shadow-sm transition-colors">
                  <Trash2 size={11} />
                </button>
                <button onClick={() => openEdit(item)}
                  className="absolute bottom-2 right-2 w-7 h-7 bg-white/95 rounded-full flex items-center justify-center text-gray-500 hover:text-amber-600 hover:bg-amber-50 shadow-sm transition-colors">
                  <Pencil size={12} />
                </button>
              </div>
              <div className="p-3 flex-1 flex flex-col gap-1.5">
                <p className="text-xs font-bold text-gray-900 leading-tight line-clamp-2">{item.description}</p>
                {item.location_found && (
                  <p className="text-[11px] text-gray-500 flex items-center gap-1"><MapPin size={10} />{item.location_found}</p>
                )}
                <p className="text-[11px] text-gray-400 flex items-center gap-1">
                  <Calendar size={10} />
                  {new Date(item.found_date + 'T12:00:00').toLocaleDateString('es-BO', { day: '2-digit', month: 'short', year: 'numeric' })}
                </p>
                {item.found_by && (
                  <p className="text-[11px] text-gray-400 flex items-center gap-1"><User size={10} />{item.found_by}</p>
                )}
                {item.guest_name && (
                  <p className="text-[11px] text-green-600 font-medium">Reclamado por: {item.guest_name}</p>
                )}
                {item.notes && <p className="text-[11px] text-gray-400 italic line-clamp-2">{item.notes}</p>}
                <div className="mt-auto pt-2 flex gap-1 flex-wrap">
                  {item.status !== 'reclamado' && (
                    <button onClick={() => updateStatus(item, 'reclamado')}
                      className="flex-1 text-[10px] font-semibold py-1.5 rounded-lg bg-green-50 text-green-700 border border-green-100 hover:bg-green-100 transition-colors">
                      ✓ Reclamado
                    </button>
                  )}
                  {item.status !== 'descartado' && (
                    <button onClick={() => updateStatus(item, 'descartado')}
                      className="flex-1 text-[10px] font-semibold py-1.5 rounded-lg bg-gray-50 text-gray-500 border border-gray-100 hover:bg-gray-100 transition-colors">
                      Descartar
                    </button>
                  )}
                  {item.status !== 'pendiente' && (
                    <button onClick={() => updateStatus(item, 'pendiente')}
                      className="flex-1 text-[10px] font-semibold py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-100 hover:bg-amber-100 transition-colors">
                      Pendiente
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Add Modal ── */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 flex-shrink-0">
              <h2 className="font-bold text-gray-900">Reportar objeto perdido</h2>
              <button onClick={() => setShowAdd(false)} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
            </div>
            <form onSubmit={handleAddSubmit} className="px-6 py-4 space-y-4 overflow-y-auto flex-1">
              <PhotoZone
                imageUrl={addForm.image_url} dragOver={addDragOver} uploading={addUploading}
                onDragOver={e => { e.preventDefault(); setAddDragOver(true); }}
                onDragLeave={() => setAddDragOver(false)}
                onDrop={e => { e.preventDefault(); setAddDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) uploadImage(f, false); }}
                onClick={() => addFileRef.current?.click()}
                onClear={e => { e.stopPropagation(); setAddForm(f => ({ ...f, image_url: '' })); }}
                fileRef={addFileRef}
                onChange={e => { const f = e.target.files?.[0]; if (f) uploadImage(f, false); }}
              />
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Descripción *</label>
                <input type="text" value={addForm.description}
                  onChange={e => setAddForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="Ej: Cargador iPhone negro, billetera café..."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Fecha hallado</label>
                  <DatePicker value={addForm.found_date}
                    onChange={v => setAddForm(f => ({ ...f, found_date: v || today }))}
                    placeholder="Seleccionar fecha" useFixed />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Encontrado en</label>
                  <input type="text" value={addForm.location_found}
                    onChange={e => setAddForm(f => ({ ...f, location_found: e.target.value }))}
                    placeholder="Hab. 203, lobby..."
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Encontrado por</label>
                  <input type="text" value={addForm.found_by}
                    onChange={e => setAddForm(f => ({ ...f, found_by: e.target.value }))}
                    placeholder="Nombre del staff"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Reclamado por</label>
                  <input type="text" value={addForm.guest_name}
                    onChange={e => setAddForm(f => ({ ...f, guest_name: e.target.value }))}
                    placeholder="Nombre del huésped"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Estado</label>
                <StatusPicker value={addForm.status} onChange={s => setAddForm(f => ({ ...f, status: s }))} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Notas</label>
                <textarea value={addForm.notes} rows={2}
                  onChange={e => setAddForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Detalles adicionales..."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300 resize-none" />
              </div>
              {addError && <p className="text-sm text-red-500">{addError}</p>}
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowAdd(false)}
                  className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                  Cancelar
                </button>
                <button type="submit" disabled={adding || addUploading}
                  className="flex-1 py-2.5 bg-gray-900 hover:bg-gray-800 disabled:opacity-50 text-white font-semibold text-sm rounded-xl transition-colors">
                  {adding ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Edit Modal ── */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 flex-shrink-0">
              <h2 className="font-bold text-gray-900">Editar objeto perdido</h2>
              <button onClick={() => setEditTarget(null)} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
            </div>
            <form onSubmit={handleEditSubmit} className="px-6 py-4 space-y-4 overflow-y-auto flex-1">
              <PhotoZone
                imageUrl={editForm.image_url} dragOver={editDragOver} uploading={editUploading}
                onDragOver={e => { e.preventDefault(); setEditDragOver(true); }}
                onDragLeave={() => setEditDragOver(false)}
                onDrop={e => { e.preventDefault(); setEditDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) uploadImage(f, true); }}
                onClick={() => editFileRef.current?.click()}
                onClear={e => { e.stopPropagation(); setEditForm(f => ({ ...f, image_url: '' })); }}
                fileRef={editFileRef}
                onChange={e => { const f = e.target.files?.[0]; if (f) uploadImage(f, true); }}
              />
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Descripción *</label>
                <input type="text" value={editForm.description}
                  onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="Ej: Cargador iPhone negro, billetera café..."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Fecha hallado</label>
                  <DatePicker value={editForm.found_date}
                    onChange={v => setEditForm(f => ({ ...f, found_date: v || today }))}
                    placeholder="Seleccionar fecha" useFixed />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Encontrado en</label>
                  <input type="text" value={editForm.location_found}
                    onChange={e => setEditForm(f => ({ ...f, location_found: e.target.value }))}
                    placeholder="Hab. 203, lobby..."
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Encontrado por</label>
                  <input type="text" value={editForm.found_by}
                    onChange={e => setEditForm(f => ({ ...f, found_by: e.target.value }))}
                    placeholder="Nombre del staff"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Reclamado por</label>
                  <input type="text" value={editForm.guest_name}
                    onChange={e => setEditForm(f => ({ ...f, guest_name: e.target.value }))}
                    placeholder="Nombre del huésped"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Estado</label>
                <StatusPicker value={editForm.status} onChange={s => setEditForm(f => ({ ...f, status: s }))} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Notas</label>
                <textarea value={editForm.notes} rows={2}
                  onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Detalles adicionales..."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300 resize-none" />
              </div>
              {editError && <p className="text-sm text-red-500">{editError}</p>}
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setEditTarget(null)}
                  className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                  Cancelar
                </button>
                <button type="button"
                  onClick={() => { setDeleteTarget(editTarget); setEditTarget(null); }}
                  className="px-4 py-2.5 border border-red-200 text-red-500 hover:bg-red-50 rounded-xl text-sm font-semibold transition-colors">
                  <Trash2 size={15} />
                </button>
                <button type="submit" disabled={editSaving || editUploading}
                  className="flex-1 py-2.5 bg-gray-900 hover:bg-gray-800 disabled:opacity-50 text-white font-semibold text-sm rounded-xl transition-colors">
                  {editSaving ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Delete confirmation ── */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 max-w-sm w-full text-center">
            <p className="text-2xl mb-3">🗑️</p>
            <p className="font-bold text-gray-900 mb-1">¿Eliminar este objeto?</p>
            <p className="text-sm text-gray-500 mb-6 line-clamp-2">"{deleteTarget.description}"</p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-semibold text-gray-600 hover:bg-gray-50 transition-colors">
                Cancelar
              </button>
              <button onClick={confirmDelete} disabled={deleting}
                className="flex-1 py-2.5 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold text-sm rounded-xl transition-colors">
                {deleting ? 'Eliminando...' : 'Sí, eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
