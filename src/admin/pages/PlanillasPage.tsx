import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import {
  ChevronLeft, ChevronRight, Plus, Pencil, Trash2,
  X, Copy, Check, Sun, CheckCircle2,
} from 'lucide-react';

const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
  'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

// ── Types ─────────────────────────────────────────────────────────────────────
interface Entry {
  id: string; year: number; month: number; ordering: number;
  name: string; occupation: string;
  salary_type: 'por_dia' | 'por_mes';
  rate_main: number; rate_sunday: number; rate_extra: number;
  days_main: number; days_sunday: number; days_extra: number;
  total_earned: number; advances: number; total_to_pay: number;
  notes: string; status: 'pendiente' | 'pagado';
}

type Group = 'recepcion' | 'camarera' | 'cocinera' | 'marketing';

interface StaffMember {
  key: string;
  name: string;
  role: string;
  group: Group;
  defaultRate?: number;
  defaultSalaryType?: 'fijo' | 'por_dia';
  doubleHoliday?: boolean;
}

interface QuickForm {
  salaryType: 'fijo' | 'por_dia';
  // Fijo
  monthlySalary: number;
  daysInMonth: number;
  daysWorked: number;
  feriadoFijoWeekdayDays: number;
  feriadoFijoSundayDays: number;
  feriadoFijoSundayRate: number;
  // Por día
  rateWeekday: number;
  daysSunday: number;
  rateSunday: number;
  feriadoWeekdayDays: number;
  feriadoWeekdayRate: number;
  feriadoSundayDays: number;
  feriadoSundayRate: number;
  // Common
  extras: number;
  extrasDesc: string;
  advances: number;
  status: 'pendiente' | 'pagado';
}

// ── Constants ─────────────────────────────────────────────────────────────────
const STAFF: StaffMember[] = [
  { key: 'kaas',     name: 'Kaas',     role: 'Recep. Mañana', group: 'recepcion', defaultRate: 950,  defaultSalaryType: 'fijo', doubleHoliday: true },
  { key: 'jhoselyn', name: 'Jhoselyn', role: 'Recep. Tarde',  group: 'recepcion', defaultRate: 1000, defaultSalaryType: 'fijo', doubleHoliday: true },
  { key: 'brayan',   name: 'Brayan',   role: 'Recep. Noche',  group: 'recepcion', defaultSalaryType: 'por_dia' },
  { key: 'romina',   name: 'Romina',   role: 'Camarera',      group: 'camarera',  defaultSalaryType: 'por_dia' },
  { key: 'carla',    name: 'Carla',    role: 'Camarera',      group: 'camarera',  defaultSalaryType: 'por_dia' },
  { key: 'jhose',    name: 'Jhose',    role: 'Cocinera',      group: 'cocinera',  defaultSalaryType: 'por_dia' },
  { key: 'sisi',     name: 'Sisi',     role: 'Marketing',     group: 'marketing', defaultSalaryType: 'por_dia' },
];

const GROUP_STYLES: Record<Group, {
  bg: string; border: string; text: string; badge: string;
  dot: string; label: string; avatar: string;
}> = {
  recepcion: {
    bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-700',
    badge: 'bg-blue-100 text-blue-700', dot: 'bg-blue-400',
    label: 'Recepcionistas', avatar: 'bg-blue-500',
  },
  camarera: {
    bg: 'bg-rose-50', border: 'border-rose-200', text: 'text-rose-700',
    badge: 'bg-rose-100 text-rose-700', dot: 'bg-rose-400',
    label: 'Camareras', avatar: 'bg-rose-500',
  },
  cocinera: {
    bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-700',
    badge: 'bg-orange-100 text-orange-700', dot: 'bg-orange-400',
    label: 'Cocinera', avatar: 'bg-orange-500',
  },
  marketing: {
    bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-700',
    badge: 'bg-green-100 text-green-700', dot: 'bg-green-400',
    label: 'Marketing', avatar: 'bg-green-500',
  },
};

function fmtN(n: number) {
  return n.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ── Quick calc ─────────────────────────────────────────────────────────────────
function calcQuick(f: QuickForm) {
  if (f.salaryType === 'fijo') {
    const dim = f.daysInMonth || 30;
    const dailyRate = f.monthlySalary / dim;
    const feriadoTotal = f.feriadoFijoWeekdayDays * dailyRate
      + f.feriadoFijoSundayDays * (f.feriadoFijoSundayRate || dailyRate);
    const total = f.monthlySalary + feriadoTotal + (f.extras || 0);
    return { dailyRate, total, toPay: Math.max(0, total - f.advances) };
  } else {
    const weekdayTotal  = f.daysWorked * f.rateWeekday;
    const sundayTotal   = f.daysSunday * f.rateSunday;
    const feriadoTotal  = f.feriadoWeekdayDays * f.feriadoWeekdayRate
      + f.feriadoSundayDays * f.feriadoSundayRate;
    const total = weekdayTotal + sundayTotal + feriadoTotal + (f.extras || 0);
    return { dailyRate: f.rateWeekday, total, toPay: Math.max(0, total - f.advances) };
  }
}

// ── Employee Card ───────────────────────────────────────────────────────────────
function EmployeeCard({ member, entry, cobroTurno, onToggleCobroTurno, onClick }: {
  member: StaffMember;
  entry: Entry | undefined;
  cobroTurno: boolean;
  onToggleCobroTurno: (e: React.MouseEvent) => void;
  onClick: () => void;
}) {
  const st = GROUP_STYLES[member.group];
  const initials = member.name.slice(0, 2).toUpperCase();

  return (
    <div className="relative">
      <button
        onClick={onClick}
        className={`w-full text-left rounded-2xl border-2 ${st.border} ${st.bg} p-4 hover:shadow-md transition-all hover:scale-[1.02] active:scale-100`}
      >
        {/* Cobro por turno tick */}
        {cobroTurno && (
          <div className="absolute top-2 right-2">
            <CheckCircle2 size={18} className="text-green-500 fill-green-100" />
          </div>
        )}

        {/* Avatar + name */}
        <div className="flex items-center gap-3 mb-3">
          <div className={`w-10 h-10 rounded-xl ${st.avatar} flex items-center justify-center flex-shrink-0`}>
            <span className="text-white font-bold text-sm">{initials}</span>
          </div>
          <div className="min-w-0">
            <p className={`font-bold text-sm ${st.text}`}>{member.name}</p>
            <p className="text-xs text-gray-500 truncate">{member.role}</p>
          </div>
        </div>

        {/* Status */}
        {entry ? (
          <>
            <div className="text-xs font-semibold text-gray-700 mb-1">
              Bs. {fmtN(entry.total_to_pay)}
            </div>
            <div className="flex items-center justify-between">
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                entry.status === 'pagado'
                  ? 'bg-green-100 text-green-700'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                {entry.status === 'pagado' ? '✓ Pagado' : 'Pendiente'}
              </span>
              <Pencil size={11} className="text-gray-400" />
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-gray-400">Sin entrada este mes</span>
            <Plus size={13} className={st.text} />
          </div>
        )}

        {/* Holiday badge */}
        {member.doubleHoliday && (
          <div className="mt-2 flex items-center gap-1">
            <Sun size={10} className="text-amber-500" />
            <span className="text-[9px] text-amber-600 font-medium">Feriado × 2</span>
          </div>
        )}
      </button>

      {/* Cobro por turno toggle button */}
      <button
        onClick={onToggleCobroTurno}
        title={cobroTurno ? 'Quitar cobro por turno' : 'Marcar: cobra por turno'}
        className={`absolute bottom-3 right-3 p-1 rounded-lg transition-colors ${
          cobroTurno
            ? 'bg-green-500 text-white'
            : 'bg-white/70 text-gray-400 hover:bg-green-100 hover:text-green-600 border border-gray-200'
        }`}
      >
        <Check size={12} />
      </button>
    </div>
  );
}

// ── Quick Modal ────────────────────────────────────────────────────────────────
function QuickModal({ member, existing, year, month, onClose, onSave }: {
  member: StaffMember;
  existing: Entry | undefined;
  year: number;
  month: number;
  onClose: () => void;
  onSave: (data: Omit<Entry, 'id'>, id?: string) => void;
}) {
  const st = GROUP_STYLES[member.group];

  const initForm = (): QuickForm => {
    if (existing) {
      // Parse extras from notes (format: "extras:12:Taxi" or "feriados_dom:2@150|extras:12:Taxi")
      let extras = 0;
      let extrasDesc = '';
      if (existing.notes) {
        const extrasSegment = existing.notes.split('|').find(p => p.startsWith('extras:'));
        if (extrasSegment) {
          const parts = extrasSegment.split(':');
          extras = parseFloat(parts[1]) || 0;
          extrasDesc = parts.slice(2).join(':');
        }
      }
      return {
        salaryType: existing.salary_type === 'por_mes' ? 'fijo' : 'por_dia',
        monthlySalary: existing.salary_type === 'por_mes' ? existing.rate_main * existing.days_main : (member.defaultRate ?? 0),
        daysInMonth: existing.days_main > 0 ? existing.days_main : 0,
        daysWorked: existing.days_main,
        feriadoFijoWeekdayDays: existing.salary_type === 'por_mes' ? existing.days_extra : 0,
        feriadoFijoSundayDays: 0,
        feriadoFijoSundayRate: 0,
        rateWeekday: existing.salary_type === 'por_dia' ? existing.rate_main : 0,
        daysSunday: existing.days_sunday,
        rateSunday: existing.rate_sunday,
        feriadoWeekdayDays: existing.salary_type === 'por_dia' ? existing.days_extra : 0,
        feriadoWeekdayRate: existing.salary_type === 'por_dia' ? existing.rate_extra : 0,
        feriadoSundayDays: 0,
        feriadoSundayRate: 0,
        extras,
        extrasDesc,
        advances: existing.advances,
        status: existing.status,
      };
    }
    return {
      salaryType: member.defaultSalaryType === 'fijo' ? 'fijo' : 'por_dia',
      monthlySalary: member.defaultRate ?? 0,
      daysInMonth: 0,
      daysWorked: 0,
      feriadoFijoWeekdayDays: 0,
      feriadoFijoSundayDays: 0,
      feriadoFijoSundayRate: 0,
      rateWeekday: member.defaultRate && member.defaultSalaryType !== 'fijo' ? member.defaultRate : 0,
      daysSunday: 0,
      rateSunday: 0,
      feriadoWeekdayDays: 0,
      feriadoWeekdayRate: 0,
      feriadoSundayDays: 0,
      feriadoSundayRate: 0,
      extras: 0,
      extrasDesc: '',
      advances: 0,
      status: 'pendiente',
    };
  };

  const [form, setForm] = useState<QuickForm>(initForm);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function set<K extends keyof QuickForm>(k: K, v: QuickForm[K]) {
    setForm(f => ({ ...f, [k]: v }));
  }

  const { dailyRate, total, toPay } = calcQuick(form);

  async function handleSave() {
    setSaving(true);
    let entry: Omit<Entry, 'id'>;
    const extrasNote = form.extras > 0
      ? `extras:${form.extras}${form.extrasDesc ? `:${form.extrasDesc}` : ''}`
      : '';
    if (form.salaryType === 'fijo') {
      const dr = form.monthlySalary / (form.daysInMonth || 30);
      const feriadoNote = form.feriadoFijoSundayDays > 0
        ? `feriados_dom:${form.feriadoFijoSundayDays}@${form.feriadoFijoSundayRate}`
        : '';
      const notes = [feriadoNote, extrasNote].filter(Boolean).join('|');
      entry = {
        year, month, ordering: 0,
        name: member.name, occupation: member.role,
        salary_type: 'por_mes',
        rate_main: dr, days_main: form.daysInMonth || 30,
        rate_sunday: form.feriadoFijoSundayRate, days_sunday: form.feriadoFijoSundayDays,
        rate_extra: dr, days_extra: form.feriadoFijoWeekdayDays,
        total_earned: total, advances: form.advances, total_to_pay: toPay,
        notes, status: form.status,
      };
    } else {
      const feriadoNote = form.feriadoSundayDays > 0
        ? `feriados_dom:${form.feriadoSundayDays}@${form.feriadoSundayRate}`
        : '';
      const notes = [feriadoNote, extrasNote].filter(Boolean).join('|');
      entry = {
        year, month, ordering: 0,
        name: member.name, occupation: member.role,
        salary_type: 'por_dia',
        rate_main: form.rateWeekday, days_main: form.daysWorked,
        rate_sunday: form.rateSunday, days_sunday: form.daysSunday,
        rate_extra: form.feriadoWeekdayRate, days_extra: form.feriadoWeekdayDays,
        total_earned: total, advances: form.advances, total_to_pay: toPay,
        notes, status: form.status,
      };
    }
    onSave(entry, existing?.id);
  }

  const inp = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400';
  const num = `${inp} text-right tabular-nums`;
  const lbl = 'text-xs font-semibold text-gray-600 mb-1 block';
  const mesName = MONTH_NAMES[month - 1];

  // WhatsApp message
  const waMsg = (() => {
    const lines: string[] = [];
    lines.push(`Hola ${member.name} 👋`);
    lines.push(`Aquí el resumen de tu planilla de *${mesName} ${year}*:`);
    lines.push('');
    if (form.salaryType === 'fijo') {
      lines.push(`📋 *Sueldo mensual fijo:* Bs. ${fmtN(form.monthlySalary)}`);
      if (form.daysInMonth > 0) lines.push(`📅 *Pago por día:* Bs. ${fmtN(dailyRate)} (${form.daysInMonth} días del mes)`);
      if (form.daysWorked > 0) lines.push(`✅ *Turnos completados:* ${form.daysWorked}`);
      if (form.feriadoFijoWeekdayDays > 0)
        lines.push(`🎉 *Feriados Lun-Sáb:* ${form.feriadoFijoWeekdayDays} × Bs. ${fmtN(dailyRate)} = +Bs. ${fmtN(form.feriadoFijoWeekdayDays * dailyRate)}`);
      if (form.feriadoFijoSundayDays > 0)
        lines.push(`🌞 *Feriados Domingo:* ${form.feriadoFijoSundayDays} × Bs. ${fmtN(form.feriadoFijoSundayRate)} = +Bs. ${fmtN(form.feriadoFijoSundayDays * form.feriadoFijoSundayRate)}`);
    } else {
      lines.push(`📋 *Bs. Lun-Sáb:* Bs. ${fmtN(form.rateWeekday)} × ${form.daysWorked} turnos = Bs. ${fmtN(form.daysWorked * form.rateWeekday)}`);
      if (form.daysSunday > 0)
        lines.push(`🌞 *Domingos:* Bs. ${fmtN(form.rateSunday)} × ${form.daysSunday} = Bs. ${fmtN(form.daysSunday * form.rateSunday)}`);
      if (form.feriadoWeekdayDays > 0)
        lines.push(`🎉 *Feriados Lun-Sáb:* ${form.feriadoWeekdayDays} × Bs. ${fmtN(form.feriadoWeekdayRate)} = +Bs. ${fmtN(form.feriadoWeekdayDays * form.feriadoWeekdayRate)}`);
      if (form.feriadoSundayDays > 0)
        lines.push(`🎉 *Feriados Domingo:* ${form.feriadoSundayDays} × Bs. ${fmtN(form.feriadoSundayRate)} = +Bs. ${fmtN(form.feriadoSundayDays * form.feriadoSundayRate)}`);
    }
    if (form.extras > 0)
      lines.push(`⭐ *Extras${form.extrasDesc ? ` (${form.extrasDesc})` : ''}:* +Bs. ${fmtN(form.extras)}`);
    lines.push('');
    lines.push(`💰 *Total ganado:* Bs. ${fmtN(total)}`);
    if (form.advances > 0) lines.push(`➖ *Adelantos:* Bs. ${fmtN(form.advances)}`);
    lines.push('');
    lines.push(`✅ *Total a pagar: Bs. ${fmtN(toPay)}*`);
    lines.push('', 'Por favor confirma si todo está correcto 🙏', '_Bastille Hotel_');
    return lines.join('\n');
  })();

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] flex flex-col">

        {/* Header */}
        <div className={`flex items-center justify-between px-6 py-4 border-b border-gray-100 flex-shrink-0 ${st.bg} rounded-t-2xl`}>
          <div className="flex items-center gap-3">
            <div className={`w-9 h-9 rounded-xl ${st.avatar} flex items-center justify-center`}>
              <span className="text-white font-bold text-sm">{member.name.slice(0,2).toUpperCase()}</span>
            </div>
            <div>
              <p className={`font-bold text-sm ${st.text}`}>{member.name}</p>
              <p className="text-xs text-gray-500">{member.role} · {mesName} {year}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-black/10 rounded-lg transition-colors">
            <X size={18} className="text-gray-500" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-6 py-4 space-y-4">

          {/* Salary type toggle */}
          <div>
            <label className={lbl}>Tipo de sueldo</label>
            <div className="flex gap-2">
              {(['fijo', 'por_dia'] as const).map(t => (
                <button key={t} onClick={() => set('salaryType', t)}
                  className={`flex-1 py-2 rounded-xl text-sm font-semibold border-2 transition-colors ${
                    form.salaryType === t
                      ? `${st.bg} ${st.border} ${st.text}`
                      : 'border-gray-200 text-gray-500 hover:bg-gray-50'
                  }`}>
                  {t === 'fijo' ? '📅 Fijo mensual' : '📆 Por día'}
                </button>
              ))}
            </div>
          </div>

          {/* ── Fijo mode ── */}
          {form.salaryType === 'fijo' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>Sueldo del mes (Bs.)</label>
                  <input className={num} type="number" step="50" value={form.monthlySalary || ''}
                    onChange={e => set('monthlySalary', +e.target.value)} placeholder="ej. 950" />
                </div>
                <div>
                  <label className={lbl}>Días que viene al mes</label>
                  <input className={num} type="number" value={form.daysInMonth || ''}
                    onChange={e => set('daysInMonth', +e.target.value)} placeholder="ej. 22" />
                  <p className="text-[10px] text-gray-400 mt-0.5">lun-vie ≈ 22 · fines de semana ≈ 8</p>
                </div>
              </div>

              {form.monthlySalary > 0 && form.daysInMonth > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-amber-700 font-semibold">Pago por día (prorrateado)</p>
                    <p className="text-xs text-amber-600">Bs. {fmtN(form.monthlySalary)} ÷ {form.daysInMonth} días</p>
                  </div>
                  <p className="text-xl font-bold text-amber-700">Bs. {fmtN(dailyRate)}</p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>Turnos completados</label>
                  <input className={num} type="number" value={form.daysWorked || ''}
                    onChange={e => set('daysWorked', +e.target.value)} />
                </div>
              </div>

              {/* Feriados fijo */}
              <div>
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Feriados trabajados</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={lbl}>Cantidad Lun-Sáb</label>
                    <input className={num} type="number" value={form.feriadoFijoWeekdayDays || ''}
                      onChange={e => set('feriadoFijoWeekdayDays', +e.target.value)} placeholder="0" />
                    {form.feriadoFijoWeekdayDays > 0 && (
                      <p className="text-[10px] text-green-600 mt-0.5">+Bs. {fmtN(form.feriadoFijoWeekdayDays * dailyRate)} <span className="text-gray-400">({form.feriadoFijoWeekdayDays} × Bs. {fmtN(dailyRate)}: 1 día de sueldo por feriado)</span></p>
                    )}
                  </div>
                  <div>
                    <label className={lbl}>Cantidad Domingo</label>
                    <input className={num} type="number" value={form.feriadoFijoSundayDays || ''}
                      onChange={e => set('feriadoFijoSundayDays', +e.target.value)} placeholder="0" />
                  </div>
                  {form.feriadoFijoSundayDays > 0 && (
                    <div>
                      <label className={lbl}>Bs. feriado domingo</label>
                      <input className={num} type="number" step="10" value={form.feriadoFijoSundayRate || ''}
                        onChange={e => set('feriadoFijoSundayRate', +e.target.value)} placeholder="0" />
                      {form.feriadoFijoSundayRate > 0 && (
                        <p className="text-[10px] text-green-600 mt-0.5">+Bs. {fmtN(form.feriadoFijoSundayDays * form.feriadoFijoSundayRate)}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ── Por día mode ── */}
          {form.salaryType === 'por_dia' && (
            <>
              {/* Lun-Sáb */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>Bs. Lunes a Sábado</label>
                  <input className={num} type="number" step="10" value={form.rateWeekday || ''}
                    onChange={e => set('rateWeekday', +e.target.value)} placeholder="ej. 100" />
                </div>
                <div>
                  <label className={lbl}>Turnos trabajados</label>
                  <input className={num} type="number" value={form.daysWorked || ''}
                    onChange={e => set('daysWorked', +e.target.value)} placeholder="0" />
                </div>
              </div>

              {/* Domingo */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>Bs. Domingo</label>
                  <input className={num} type="number" step="10" value={form.rateSunday || ''}
                    onChange={e => set('rateSunday', +e.target.value)} placeholder="ej. 150" />
                </div>
                <div>
                  <label className={lbl}>Días domingo trabajados</label>
                  <input className={num} type="number" value={form.daysSunday || ''}
                    onChange={e => set('daysSunday', +e.target.value)} placeholder="0" />
                </div>
              </div>

              {/* Feriados */}
              <div>
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Feriados trabajados</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={lbl}>Bs. Feriado Lun-Sáb</label>
                    <input className={num} type="number" step="10" value={form.feriadoWeekdayRate || ''}
                      onChange={e => set('feriadoWeekdayRate', +e.target.value)} placeholder="0" />
                  </div>
                  <div>
                    <label className={lbl}>Cantidad Lun-Sáb</label>
                    <input className={num} type="number" value={form.feriadoWeekdayDays || ''}
                      onChange={e => set('feriadoWeekdayDays', +e.target.value)} placeholder="0" />
                    {form.feriadoWeekdayDays > 0 && form.feriadoWeekdayRate > 0 && (
                      <p className="text-[10px] text-green-600 mt-0.5">+Bs. {fmtN(form.feriadoWeekdayDays * form.feriadoWeekdayRate)}</p>
                    )}
                  </div>
                  <div>
                    <label className={lbl}>Bs. Feriado Domingo</label>
                    <input className={num} type="number" step="10" value={form.feriadoSundayRate || ''}
                      onChange={e => set('feriadoSundayRate', +e.target.value)} placeholder="0" />
                  </div>
                  <div>
                    <label className={lbl}>Cantidad Domingo</label>
                    <input className={num} type="number" value={form.feriadoSundayDays || ''}
                      onChange={e => set('feriadoSundayDays', +e.target.value)} placeholder="0" />
                    {form.feriadoSundayDays > 0 && form.feriadoSundayRate > 0 && (
                      <p className="text-[10px] text-green-600 mt-0.5">+Bs. {fmtN(form.feriadoSundayDays * form.feriadoSundayRate)}</p>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Extras */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Extras (Bs.)</label>
              <input className={num} type="number" step="10" value={form.extras || ''}
                onChange={e => set('extras', +e.target.value)} placeholder="0" />
            </div>
            <div>
              <label className={lbl}>Descripción</label>
              <input className={inp} type="text" value={form.extrasDesc}
                onChange={e => set('extrasDesc', e.target.value)} placeholder="ej. bono, comisión…" />
            </div>
          </div>

          {/* Adelantos */}
          <div>
            <label className={lbl}>Adelantos (Bs.)</label>
            <input className={num} type="number" step="50" value={form.advances || ''}
              onChange={e => set('advances', +e.target.value)} />
          </div>

          {/* Total panel */}
          <div className="bg-gray-50 rounded-xl p-4 space-y-2">
            <div className="flex justify-between text-sm text-gray-600">
              <span>Total ganado</span>
              <span className="font-semibold">Bs. {fmtN(total)}</span>
            </div>
            {form.advances > 0 && (
              <div className="flex justify-between text-sm text-orange-600">
                <span>− Adelantos</span>
                <span>Bs. {fmtN(form.advances)}</span>
              </div>
            )}
            <div className={`flex justify-between font-bold text-base pt-2 border-t border-gray-200 ${st.text}`}>
              <span>Total a pagar</span>
              <span>Bs. {fmtN(toPay)}</span>
            </div>
          </div>

          {/* Estado */}
          <div>
            <label className={lbl}>Estado</label>
            <div className="flex gap-2">
              {(['pendiente', 'pagado'] as const).map(s => (
                <button key={s} onClick={() => set('status', s)}
                  className={`flex-1 py-2 rounded-xl text-sm font-semibold border-2 transition-colors ${
                    form.status === s
                      ? s === 'pagado'
                        ? 'bg-green-500 border-green-500 text-white'
                        : 'bg-amber-400 border-amber-400 text-gray-900'
                      : 'border-gray-200 text-gray-500 hover:bg-gray-50'
                  }`}>
                  {s === 'pagado' ? '✓ Pagado' : '⏳ Pendiente'}
                </button>
              ))}
            </div>
          </div>

          {/* WhatsApp */}
          <div>
            <div className="bg-[#075e54] rounded-t-xl px-4 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-lg">💬</span>
                <span className="text-white text-sm font-semibold">Mensaje WhatsApp</span>
              </div>
              <button onClick={() => {
                navigator.clipboard.writeText(textareaRef.current?.value ?? '').then(() => {
                  setCopied(true); setTimeout(() => setCopied(false), 2000);
                });
              }} className="flex items-center gap-1.5 bg-white/20 hover:bg-white/30 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors">
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? 'Copiado ✓' : 'Copiar'}
              </button>
            </div>
            <textarea ref={textareaRef} readOnly rows={10}
              className="w-full bg-[#ece5dd] text-gray-800 text-xs px-4 py-3 rounded-b-xl font-mono resize-none focus:outline-none leading-relaxed"
              value={waMsg} />
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-100 flex-shrink-0 flex justify-end gap-3">
          <button onClick={onClose}
            className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">
            Cancelar
          </button>
          <button onClick={handleSave} disabled={saving}
            className="px-6 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-gray-900 font-semibold text-sm disabled:opacity-50">
            {saving ? 'Guardando…' : existing ? 'Actualizar' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Full Entry Modal ───────────────────────────────────────────────────────────
const emptyEntry = (): Omit<Entry, 'id'> => ({
  year: new Date().getFullYear(), month: new Date().getMonth() + 1,
  ordering: 0, name: '', occupation: '', salary_type: 'por_dia',
  rate_main: 0, rate_sunday: 0, rate_extra: 0,
  days_main: 0, days_sunday: 0, days_extra: 0,
  total_earned: 0, advances: 0, total_to_pay: 0,
  notes: '', status: 'pendiente',
});

function computeTotals(f: Omit<Entry, 'id'>) {
  const earned = f.rate_main * f.days_main + f.rate_sunday * f.days_sunday + f.rate_extra * f.days_extra;
  return { total_earned: earned, total_to_pay: Math.max(0, earned - f.advances) };
}

function EntryModal({ entry, onClose, onSave }: {
  entry: Partial<Entry> | null;
  onClose: () => void;
  onSave: (data: Omit<Entry, 'id'>, id?: string) => void;
}) {
  const isNew = !entry?.id;
  const [form, setForm] = useState<Omit<Entry, 'id'>>(
    entry ? { ...emptyEntry(), ...entry } : emptyEntry()
  );
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function set<K extends keyof typeof form>(k: K, v: typeof form[K]) {
    setForm(f => {
      const next = { ...f, [k]: v };
      const { total_earned, total_to_pay } = computeTotals(next);
      return { ...next, total_earned, total_to_pay };
    });
  }

  const lbl = 'text-xs font-semibold text-gray-600 mb-1 block';
  const inp = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400';
  const num = `${inp} text-right`;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <h2 className="font-bold text-gray-800 text-lg">{isNew ? 'Nueva entrada' : 'Editar entrada'}</h2>
          <button onClick={onClose}><X size={20} className="text-gray-400" /></button>
        </div>
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={lbl}>Nombre</label>
              <input className={inp} value={form.name} onChange={e => set('name', e.target.value)} />
            </div>
            <div>
              <label className={lbl}>Ocupación</label>
              <input className={inp} value={form.occupation} onChange={e => set('occupation', e.target.value)} />
            </div>
          </div>
          <div>
            <label className={lbl}>Tipo de salario</label>
            <div className="flex gap-3">
              {(['por_dia', 'por_mes'] as const).map(t => (
                <button key={t} onClick={() => set('salary_type', t)}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${form.salary_type === t ? 'bg-amber-400 border-amber-400 text-gray-900' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                  {t === 'por_dia' ? 'Por Día' : 'Por Mes'}
                </button>
              ))}
            </div>
          </div>
          <div className="bg-gray-50 rounded-xl p-4 space-y-3">
            {[
              { rk: 'rate_main' as const, dk: 'days_main' as const, label: form.salary_type === 'por_dia' ? 'Bs. por día (lun-sáb)' : 'Salario mensual' },
              { rk: 'rate_sunday' as const, dk: 'days_sunday' as const, label: 'Bs. domingos' },
              { rk: 'rate_extra' as const, dk: 'days_extra' as const, label: 'Bs. feriados' },
            ].map(({ rk, dk, label }) => (
              <div key={rk} className="grid grid-cols-3 gap-3">
                <div>
                  <label className={lbl}>{label}</label>
                  <input className={num} type="number" step="0.5" value={form[rk] || ''}
                    onChange={e => set(rk, +e.target.value)} />
                </div>
                <div>
                  <label className={lbl}>Cantidad</label>
                  <input className={num} type="number" value={form[dk] || ''}
                    onChange={e => set(dk, +e.target.value)} />
                </div>
                <div>
                  <label className={lbl}>Subtotal</label>
                  <div className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-right bg-white text-gray-500">
                    Bs. {fmtN(form[rk] * form[dk])}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={lbl}>Total ganado</label>
              <div className="border-2 border-amber-300 bg-amber-50 rounded-lg px-3 py-2 text-sm text-right font-bold">
                Bs. {fmtN(form.total_earned)}
              </div>
            </div>
            <div>
              <label className={lbl}>Adelantos</label>
              <input className={num} type="number" step="0.5" value={form.advances || ''}
                onChange={e => set('advances', +e.target.value)} />
            </div>
            <div className="col-span-2">
              <label className={lbl}>Total a pagar</label>
              <div className="border-2 border-green-400 bg-green-50 rounded-lg px-3 py-2 text-right font-bold text-green-800 text-lg">
                Bs. {fmtN(form.total_to_pay)}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={lbl}>Notas</label>
              <input className={inp} value={form.notes} onChange={e => set('notes', e.target.value)} />
            </div>
            <div>
              <label className={lbl}>Estado</label>
              <div className="flex gap-2">
                {(['pendiente', 'pagado'] as const).map(s => (
                  <button key={s} onClick={() => set('status', s)}
                    className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${form.status === s
                      ? s === 'pagado' ? 'bg-green-500 border-green-500 text-white' : 'bg-amber-400 border-amber-400 text-gray-900'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        {form.name.trim() && (
          <div className="px-6 pb-4">
            <div className="bg-[#075e54] rounded-t-xl px-4 py-2.5 flex items-center justify-between">
              <span className="text-white text-sm font-semibold">💬 Mensaje WhatsApp</span>
              <button onClick={() => {
                navigator.clipboard.writeText(textareaRef.current?.value ?? '').then(() => {
                  setCopied(true); setTimeout(() => setCopied(false), 2000);
                });
              }} className="flex items-center gap-1.5 bg-white/20 hover:bg-white/30 text-white text-xs font-semibold px-3 py-1.5 rounded-lg">
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? 'Copiado ✓' : 'Copiar'}
              </button>
            </div>
            <textarea ref={textareaRef} readOnly rows={10}
              className="w-full bg-[#ece5dd] text-gray-800 text-sm px-4 py-3 rounded-b-xl font-mono resize-none focus:outline-none leading-relaxed"
              value={[
                `Hola ${form.name.trim().split(/\s+/)[0]} 👋`,
                `Resumen planilla *${MONTH_NAMES[form.month-1]} ${form.year}*:`,
                '',
                form.salary_type === 'por_mes'
                  ? `📋 *Salario mensual:* Bs. ${fmtN(form.rate_main)}`
                  : `📋 *Días:* ${form.days_main} × Bs. ${fmtN(form.rate_main)} = Bs. ${fmtN(form.rate_main * form.days_main)}`,
                form.days_sunday > 0 ? `🌞 *Domingos:* ${form.days_sunday} × Bs. ${fmtN(form.rate_sunday)} = Bs. ${fmtN(form.rate_sunday * form.days_sunday)}` : null,
                form.days_extra > 0 ? `🎉 *Extras/feriados:* ${form.days_extra} × Bs. ${fmtN(form.rate_extra)} = Bs. ${fmtN(form.rate_extra * form.days_extra)}` : null,
                '',
                `💰 *Total ganado:* Bs. ${fmtN(form.total_earned)}`,
                form.advances > 0 ? `➖ *Adelantos:* Bs. ${fmtN(form.advances)}` : null,
                '',
                `✅ *Total a pagar: Bs. ${fmtN(form.total_to_pay)}*`,
                form.notes.trim() ? `\n📝 ${form.notes.trim()}` : null,
                '',
                'Por favor confirma si todo está correcto 🙏',
                '_Bastille Hotel_',
              ].filter(Boolean).join('\n')}
            />
          </div>
        )}
        <div className="px-6 pb-6 flex justify-end gap-3">
          <button onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
          <button onClick={() => { if (!form.name.trim()) return; setSaving(true); onSave(form, entry?.id); }}
            disabled={saving || !form.name.trim()}
            className="px-5 py-2 rounded-lg bg-amber-400 text-gray-900 font-semibold text-sm hover:bg-amber-500 disabled:opacity-50">
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function PlanillasPage() {
  const { profile } = useAuth();
  const today = new Date();
  const [year, setYear]     = useState(today.getFullYear());
  const [month, setMonth]   = useState(today.getMonth() + 1);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal]   = useState<Partial<Entry> | null | false>(false);
  const [quickMember, setQuickMember] = useState<StaffMember | null>(null);
  const [delId, setDelId]   = useState<string | null>(null);
  // "Cobra por turno" state — stored in localStorage per month
  const cobroKey = `planillas_cobro_${year}_${month}`;
  const [cobroMap, setCobroMap] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(cobroKey) ?? '{}'); } catch { return {}; }
  });

  // Reload cobro state when month/year changes
  useEffect(() => {
    try { setCobroMap(JSON.parse(localStorage.getItem(cobroKey) ?? '{}')); } catch { setCobroMap({}); }
  }, [year, month]); // eslint-disable-line

  function toggleCobro(key: string, e: React.MouseEvent) {
    e.stopPropagation();
    setCobroMap(prev => {
      const next = { ...prev, [key]: !prev[key] };
      localStorage.setItem(cobroKey, JSON.stringify(next));
      return next;
    });
  }

  const role = profile?.role;
  if (role !== 'admin' && role !== 'owner') {
    return <div className="flex items-center justify-center h-64 text-gray-400">Sin acceso</div>;
  }

  async function load() {
    setLoading(true);
    const { data } = await supabase.from('payroll_entries')
      .select('*').eq('year', year).eq('month', month)
      .order('ordering').order('created_at');
    setEntries((data ?? []) as Entry[]);
    setLoading(false);
  }

  useEffect(() => { load(); }, [year, month]); // eslint-disable-line

  async function handleSave(form: Omit<Entry, 'id'>, id?: string) {
    if (id) {
      await supabase.from('payroll_entries').update(form).eq('id', id);
    } else {
      const maxOrd = entries.length > 0 ? Math.max(...entries.map(e => e.ordering)) + 1 : 1;
      await supabase.from('payroll_entries').insert({ ...form, ordering: maxOrd, year, month });
    }
    setModal(false);
    setQuickMember(null);
    load();
  }

  async function handleDelete(id: string) {
    await supabase.from('payroll_entries').delete().eq('id', id);
    setDelId(null);
    load();
  }

  async function toggleStatus(e: Entry) {
    const next = e.status === 'pendiente' ? 'pagado' : 'pendiente';
    await supabase.from('payroll_entries').update({ status: next }).eq('id', e.id);
    setEntries(prev => prev.map(x => x.id === e.id ? { ...x, status: next } : x));
  }

  function prevMonth() { if (month === 1) { setMonth(12); setYear(y => y - 1); } else setMonth(m => m - 1); }
  function nextMonth() { if (month === 12) { setMonth(1); setYear(y => y + 1); } else setMonth(m => m + 1); }

  const totalSueldos   = entries.reduce((s, e) => s + e.total_earned, 0);
  const totalAdelantos = entries.reduce((s, e) => s + e.advances, 0);
  const totalAPagar    = entries.reduce((s, e) => s + e.total_to_pay, 0);

  function entryFor(member: StaffMember) {
    return entries.find(e => e.name.trim().toLowerCase() === member.name.trim().toLowerCase());
  }

  const groups: { group: Group; members: StaffMember[] }[] = [
    { group: 'recepcion', members: STAFF.filter(s => s.group === 'recepcion') },
    { group: 'camarera',  members: STAFF.filter(s => s.group === 'camarera') },
    { group: 'cocinera',  members: STAFF.filter(s => s.group === 'cocinera') },
    { group: 'marketing', members: STAFF.filter(s => s.group === 'marketing') },
  ];

  const th = 'px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap';
  const td = 'px-3 py-2.5 text-sm';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Planilla de Sueldos</h1>
          <p className="text-sm text-gray-400 mt-0.5">Gestión de sueldos y pagos del personal</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-white border border-gray-200 rounded-xl px-3 py-2">
            <button onClick={prevMonth} className="p-1 hover:bg-gray-100 rounded-lg"><ChevronLeft size={16} /></button>
            <span className="text-sm font-semibold text-gray-800 w-36 text-center">
              {MONTH_NAMES[month - 1]} {year}
            </span>
            <button onClick={nextMonth} className="p-1 hover:bg-gray-100 rounded-lg"><ChevronRight size={16} /></button>
          </div>
          <button onClick={() => setModal({})}
            className="flex items-center gap-2 bg-amber-400 hover:bg-amber-500 text-gray-900 font-semibold text-sm px-4 py-2.5 rounded-xl">
            <Plus size={16} /> Nueva entrada
          </button>
        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Total Sueldos</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">Bs. {fmtN(totalSueldos)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Adelantos</p>
          <p className="text-2xl font-bold text-orange-500 mt-1">Bs. {fmtN(totalAdelantos)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Total a Pagar</p>
          <p className="text-2xl font-bold text-amber-500 mt-1">Bs. {fmtN(totalAPagar)}</p>
        </div>
      </div>

      {/* Employee cards */}
      <div className="space-y-4">
        {groups.map(({ group, members }) => {
          const st = GROUP_STYLES[group];
          return (
            <div key={group}>
              <p className={`text-xs font-bold uppercase tracking-widest mb-2 ${st.text}`}>
                <span className={`inline-block w-2 h-2 rounded-full ${st.dot} mr-1.5`} />
                {st.label}
              </p>
              <div className={`grid gap-3 ${members.length === 1 ? 'grid-cols-1 max-w-[200px]' : members.length === 2 ? 'grid-cols-2 max-w-[420px]' : 'grid-cols-3 max-w-[640px]'}`}>
                {members.map(member => (
                  <EmployeeCard
                    key={member.key}
                    member={member}
                    entry={entryFor(member)}
                    cobroTurno={!!cobroMap[member.key]}
                    onToggleCobroTurno={(e) => toggleCobro(member.key, e)}
                    onClick={() => setQuickMember(member)}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Entries table */}
      {!loading && entries.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <h2 className="text-sm font-bold text-gray-700">
              Resumen {MONTH_NAMES[month - 1]} {year} · {entries.length} entrada{entries.length !== 1 ? 's' : ''}
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr>
                  <th className={th}>Nº</th>
                  <th className={th}>Nombre</th>
                  <th className={th}>Ocupación</th>
                  <th className={`${th} text-right`}>Total Ganado</th>
                  <th className={`${th} text-right`}>Adelantos</th>
                  <th className={`${th} text-right`}>Total a Pagar</th>
                  <th className={`${th} text-center`}>Estado</th>
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {entries.map((e, idx) => (
                  <tr key={e.id} className="hover:bg-gray-50 transition-colors">
                    <td className={`${td} text-gray-400 font-medium`}>{idx + 1}</td>
                    <td className={`${td} font-semibold text-gray-800`}>{e.name}</td>
                    <td className={`${td} text-gray-500`}>{e.occupation || '—'}</td>
                    <td className={`${td} text-right font-semibold text-gray-800`}>Bs. {fmtN(e.total_earned)}</td>
                    <td className={`${td} text-right text-orange-500`}>{e.advances > 0 ? `Bs. ${fmtN(e.advances)}` : '—'}</td>
                    <td className={`${td} text-right font-bold text-gray-900`}>Bs. {fmtN(e.total_to_pay)}</td>
                    <td className={`${td} text-center`}>
                      <button onClick={() => toggleStatus(e)}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
                          e.status === 'pagado'
                            ? 'bg-green-100 text-green-700 hover:bg-green-200'
                            : 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                        }`}>
                        {e.status === 'pagado' ? '✓ Pagado' : 'Pendiente'}
                      </button>
                    </td>
                    <td className={td}>
                      <div className="flex items-center gap-1">
                        <button onClick={() => setModal(e)} className="p-1.5 hover:bg-gray-100 rounded-lg text-gray-400 hover:text-blue-500">
                          <Pencil size={14} />
                        </button>
                        <button onClick={() => setDelId(e.id)} className="p-1.5 hover:bg-gray-100 rounded-lg text-gray-400 hover:text-red-500">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 border-t-2 border-gray-200">
                <tr>
                  <td colSpan={3} className={`${td} font-bold text-gray-700 uppercase tracking-wide text-xs`}>
                    TOTAL — {entries.length} persona{entries.length !== 1 ? 's' : ''}
                  </td>
                  <td className={`${td} text-right font-bold text-gray-900`}>Bs. {fmtN(totalSueldos)}</td>
                  <td className={`${td} text-right font-bold text-orange-500`}>Bs. {fmtN(totalAdelantos)}</td>
                  <td className={`${td} text-right font-bold text-amber-600 text-base`}>Bs. {fmtN(totalAPagar)}</td>
                  <td className={`${td} text-center text-xs text-gray-400`}>
                    {entries.filter(e => e.status === 'pagado').length}/{entries.length} pagados
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {loading && (
        <div className="flex justify-center items-center h-32">
          <div className="w-7 h-7 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {/* Quick Modal */}
      {quickMember && (
        <QuickModal
          member={quickMember}
          existing={entryFor(quickMember)}
          year={year} month={month}
          onClose={() => setQuickMember(null)}
          onSave={handleSave}
        />
      )}

      {/* Full Entry Modal */}
      {modal !== false && (
        <EntryModal
          entry={modal && Object.keys(modal).length > 0 ? modal as Entry : null}
          onClose={() => setModal(false)}
          onSave={handleSave}
        />
      )}

      {/* Delete confirm */}
      {delId && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-sm text-center">
            <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <Trash2 size={22} className="text-red-500" />
            </div>
            <h3 className="font-bold text-gray-800 mb-2">¿Eliminar entrada?</h3>
            <p className="text-sm text-gray-500 mb-5">Esta acción no se puede deshacer.</p>
            <div className="flex gap-3">
              <button onClick={() => setDelId(null)} className="flex-1 py-2 border border-gray-200 rounded-xl text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
              <button onClick={() => handleDelete(delId)} className="flex-1 py-2 bg-red-500 text-white rounded-xl text-sm font-semibold hover:bg-red-600">Eliminar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
