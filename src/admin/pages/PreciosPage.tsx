import { useEffect, useState, useMemo } from 'react';
import { Navigate } from 'react-router-dom';
import {
  TrendingUp, Users, Building2, Star, RefreshCw,
  BarChart2, Sliders, BedDouble, AlertTriangle, GraduationCap,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../contexts/AuthContext';

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtBs(n: number) { return `Bs. ${n.toLocaleString('es-BO', { maximumFractionDigits: 0 })}`; }
function fmtPct(n: number) { return `${(n * 100).toFixed(1)}%`; }

const MONTHS = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto',
                'Septiembre','Octubre','Noviembre','Diciembre'];

const SYSTEM_NAMES = ['📝 Nota', '🏠 Habilitación', 'Habilitación', '⚠️'];

const DEFAULT_PRICES: Record<string, number> = {
  'Simple':             200,
  'Doble':              300,
  'Matrimonial':        250,
  'Matri más Camita':   320,
  'Suite Simple':       250,
  'Suite Matri':        300,
  'Suite Matri+camita': 350,
  'Familiar':           420,
};

type Tab = 'ocupacion' | 'simulador' | 'empresas' | 'habitaciones' | 'escuela';

interface Reservation {
  id: string;
  room_id: string;
  room_subtype: string | null;
  guest_name: string;
  check_in: string;
  check_out: string;
  price_per_night: number | null;
  is_empresa: boolean;
  empresa_name: string | null;
}

// ── Recommendation logic ──────────────────────────────────────────────────────
function recommendation(occ: number, isTopSeller: boolean, hasData: boolean) {
  const diesel = 'El alza del diesel en Bolivia encareció costos operativos. Hoteles de Sucre ya ajustaron entre 10–25%.';
  if (!hasData) return { label: 'Ajuste por inflación recomendado', color: 'text-blue-700 bg-blue-50 border-blue-200', pct: 10, reason: `Sin datos en el período. ${diesel} Ajuste base del 10%.` };
  if (occ >= 0.70) return { label: isTopSeller ? 'Muy alta demanda — subir precio' : 'Alta demanda — subir precio', color: 'text-green-700 bg-green-50 border-green-200', pct: isTopSeller ? 25 : 20, reason: `Ocupación del ${(occ*100).toFixed(0)}%. ${diesel}` };
  if (occ >= 0.50) return { label: 'Buena ocupación — ajuste moderado', color: 'text-blue-700 bg-blue-50 border-blue-200', pct: 15, reason: `Con ${(occ*100).toFixed(0)}% de ocupación. ${diesel}` };
  return { label: 'Ajuste mínimo por inflación', color: 'text-amber-700 bg-amber-50 border-amber-200', pct: 10, reason: `Ocupación del ${(occ*100).toFixed(0)}%. ${diesel}` };
}

// ── Main component ────────────────────────────────────────────────────────────
export default function PreciosPage() {
  const { profile } = useAuth();
  if (profile && profile.role !== 'admin') return <Navigate to="/admin" replace />;

  const today = new Date();
  const [tab,          setTab]          = useState<Tab>('ocupacion');
  const [loading,      setLoading]      = useState(true);
  const [reservations,   setReservations]   = useState<Reservation[]>([]);
  const [monthTxTotal,   setMonthTxTotal]   = useState<number>(0);
  const [loadingTx,      setLoadingTx]      = useState(false);

  // Period selector for Ocupacion tab
  const [periodMonths, setPeriodMonths] = useState(6);

  // Month selector for Simulador / Empresas / Habitaciones
  const [selYear,  setSelYear]  = useState(today.getFullYear());
  const [selMonth, setSelMonth] = useState(today.getMonth()); // 0-based

  // Simulador prices (editable)
  const [simPrices, setSimPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(DEFAULT_PRICES).map(([k, v]) => [k, String(v)]))
  );

  // ── Fetch ───────────────────────────────────────────────────────────────────
  async function fetchAll() {
    setLoading(true);
    // Fetch a wide range: last 2 years
    const since = new Date(today);
    since.setFullYear(since.getFullYear() - 2);
    const { data } = await supabase
      .from('reservations')
      .select('id,room_id,room_subtype,guest_name,check_in,check_out,price_per_night,is_empresa,empresa_name')
      .gte('check_in', since.toISOString().slice(0, 10))
      .not('status', 'in', '("mantenimiento","habilitacion","limpieza")')
      .order('check_in', { ascending: false });

    const filtered = (data ?? []).filter((r: any) => {
      const name = r.guest_name ?? '';
      return !SYSTEM_NAMES.some(s => name.startsWith(s)) && r.price_per_night && r.price_per_night > 0;
    }) as Reservation[];

    setReservations(filtered);
    setLoading(false);
  }

  useEffect(() => { fetchAll(); }, []);

  useEffect(() => {
    async function fetchMonthTx() {
      setLoadingTx(true);
      const firstDay = `${selYear}-${String(selMonth + 1).padStart(2, '0')}-01`;
      const lastDay  = `${selYear}-${String(selMonth + 1).padStart(2, '0')}-${new Date(selYear, selMonth + 1, 0).getDate()}`;
      let total = 0, from = 0;
      // Paginate to avoid 1000-row limit
      while (true) {
        const { data } = await supabase
          .from('transactions')
          .select('amount, category, description')
          .eq('type', 'ingreso')
          .gte('date', firstDay)
          .lte('date', lastDay)
          .range(from, from + 999);
        const rows = (data ?? []) as { amount: number; category: string | null; description: string | null }[];
        for (const r of rows) {
          if (r.category === 'TRASPASO DE CAJA') continue;
          if (r.description === 'INICIO DE CAJA' || r.description === 'FINAL DE CAJA') continue;
          total += r.amount;
        }
        if (rows.length < 1000) break;
        from += 1000;
      }
      setMonthTxTotal(total);
      setLoadingTx(false);
    }
    fetchMonthTx();
  }, [selYear, selMonth]);

  // ── Derived: Ocupacion (last N months) ─────────────────────────────────────
  const ocupacionData = useMemo(() => {
    const since = new Date(today);
    since.setMonth(since.getMonth() - periodMonths);
    const sinceStr = since.toISOString().slice(0, 10);
    const nowStr   = today.toISOString().slice(0, 10);
    const periodDays = Math.ceil((today.getTime() - since.getTime()) / 86400000);

    const inPeriod = reservations.filter(r => r.check_in >= sinceStr && r.check_out <= nowStr);

    const subtypeMap = new Map<string, { subtype: string; roomCount: number; totalNights: number; maxNights: number; occupancy: number; revenue: number; avgNights: number; resCount: number; rooms: Set<string>; empresaCount: number }>();

    for (const sub of Object.keys(DEFAULT_PRICES)) {
      subtypeMap.set(sub, { subtype: sub, roomCount: 0, totalNights: 0, maxNights: 0, occupancy: 0, revenue: 0, avgNights: 0, resCount: 0, rooms: new Set(), empresaCount: 0 });
    }

    let totRev = 0, totRes = 0;
    for (const r of inPeriod) {
      const sub = (r.room_subtype ?? '').trim() || 'Sin tipo';
      if (!subtypeMap.has(sub)) subtypeMap.set(sub, { subtype: sub, roomCount: 0, totalNights: 0, maxNights: 0, occupancy: 0, revenue: 0, avgNights: 0, resCount: 0, rooms: new Set(), empresaCount: 0 });
      const nights = Math.max(1, Math.round((new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 86400000));
      const stat = subtypeMap.get(sub)!;
      stat.rooms.add(r.room_id);
      stat.totalNights += nights;
      stat.revenue     += nights * (r.price_per_night ?? 0);
      stat.resCount    += 1;
      if (r.is_empresa) stat.empresaCount++;
      totRev += nights * (r.price_per_night ?? 0);
      totRes++;
    }

    const result = [];
    for (const [, stat] of subtypeMap.entries()) {
      if (stat.resCount === 0) continue;
      stat.roomCount = stat.rooms.size || 1;
      stat.maxNights = stat.roomCount * periodDays;
      stat.occupancy = stat.maxNights > 0 ? Math.min(1, stat.totalNights / stat.maxNights) : 0;
      stat.avgNights = stat.resCount > 0 ? stat.totalNights / stat.resCount : 0;
      result.push(stat);
    }
    result.sort((a, b) => b.occupancy - a.occupancy);
    return { stats: result, totRev, totRes, sinceLabel: `${MONTHS[since.getMonth()]} ${since.getFullYear()}` };
  }, [reservations, periodMonths]);

  // ── Derived: Month reservations for Simulador / Empresas / Habitaciones ────
  const monthReservations = useMemo(() => {
    const y = selYear, m = selMonth;
    const start = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const end   = new Date(y, m + 1, 0);
    const endStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
    return reservations.filter(r => r.check_in >= start && r.check_in <= endStr);
  }, [reservations, selYear, selMonth]);

  // ── Simulador ───────────────────────────────────────────────────────────────
  const simuladorData = useMemo(() => {
    // Real total = all ingresos from transactions for this month (fetched separately)
    const realTotal = monthTxTotal;

    // Room revenue breakdown from reservations
    const bySubtype = new Map<string, { nights: number; realRev: number }>();
    let roomRealTotal = 0;
    for (const r of monthReservations) {
      const sub = (r.room_subtype ?? '').trim() || 'Sin tipo';
      const nights = Math.max(1, Math.round((new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 86400000));
      const existing = bySubtype.get(sub) ?? { nights: 0, realRev: 0 };
      existing.nights  += nights;
      existing.realRev += nights * (r.price_per_night ?? 0);
      bySubtype.set(sub, existing);
      roomRealTotal += nights * (r.price_per_night ?? 0);
    }

    // Non-room income (services, extras, etc.)
    const otherIncome = Math.max(0, realTotal - roomRealTotal);

    const rows: { subtype: string; nights: number; realRev: number; simRev: number; diff: number }[] = [];
    let simRoomTotal = 0;
    for (const [sub, { nights, realRev }] of bySubtype.entries()) {
      const simPrice = parseFloat(simPrices[sub] ?? '0') || (DEFAULT_PRICES[sub] ?? 0);
      const simRev   = nights * simPrice;
      const diff     = simRev - realRev;
      rows.push({ subtype: sub, nights, realRev, simRev, diff });
      simRoomTotal += simRev;
    }
    rows.sort((a, b) => b.realRev - a.realRev);

    const simTotal = simRoomTotal + otherIncome;
    return { rows, realTotal, simTotal, diff: simTotal - realTotal, otherIncome };
  }, [monthReservations, simPrices, monthTxTotal]);

  // ── Top Empresas ────────────────────────────────────────────────────────────
  const empresasData = useMemo(() => {
    const empRes = monthReservations.filter(r => r.is_empresa && r.empresa_name);
    const map = new Map<string, { name: string; count: number; revenue: number }>();
    for (const r of empRes) {
      const name = r.empresa_name!;
      const nights = Math.max(1, Math.round((new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 86400000));
      const existing = map.get(name) ?? { name, count: 0, revenue: 0 };
      existing.count++;
      existing.revenue += nights * (r.price_per_night ?? 0);
      map.set(name, existing);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [monthReservations]);

  // ── Top Habitaciones ────────────────────────────────────────────────────────
  const habitacionesData = useMemo(() => {
    const map = new Map<string, { roomId: string; count: number; nights: number; revenue: number }>();
    for (const r of monthReservations) {
      const nights = Math.max(1, Math.round((new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 86400000));
      const existing = map.get(r.room_id) ?? { roomId: r.room_id, count: 0, nights: 0, revenue: 0 };
      existing.count++;
      existing.nights  += nights;
      existing.revenue += nights * (r.price_per_night ?? 0);
      map.set(r.room_id, existing);
    }
    return [...map.values()].sort((a, b) => b.nights - a.nights);
  }, [monthReservations]);

  // ── Month selector UI ───────────────────────────────────────────────────────
  const years = Array.from({ length: 3 }, (_, i) => today.getFullYear() - i);

  const MonthSelector = () => (
    <div className="flex items-center gap-2">
      <select value={selMonth} onChange={e => setSelMonth(Number(e.target.value))}
        className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400">
        {MONTHS.map((m, i) => <option key={i} value={i}>{m}</option>)}
      </select>
      <select value={selYear} onChange={e => setSelYear(Number(e.target.value))}
        className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400">
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </select>
    </div>
  );

  // ── Tabs ────────────────────────────────────────────────────────────────────
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'ocupacion',    label: 'Ocupación',    icon: <BarChart2 size={15} /> },
    { id: 'simulador',   label: 'Simulador',    icon: <Sliders size={15} /> },
    { id: 'empresas',    label: 'Empresas',     icon: <Building2 size={15} /> },
    { id: 'habitaciones',label: 'Habitaciones', icon: <BedDouble size={15} /> },
    { id: 'escuela',     label: 'Escuela',      icon: <GraduationCap size={15} /> },
  ];

  return (
    <div className="max-w-4xl mx-auto pb-16">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3 mb-5">
        <div>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <TrendingUp size={22} className="text-amber-500" /> Análisis & Precios
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">Solo visible para administradores</p>
        </div>
        <button onClick={fetchAll} disabled={loading}
          className="p-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 transition-colors disabled:opacity-50">
          <RefreshCw size={16} className={loading ? 'animate-spin text-amber-500' : 'text-gray-500'} />
        </button>
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 bg-gray-100 rounded-xl p-1 mb-6">
        {tabs.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-all ${
              tab === t.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
            }`}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-gray-400 gap-2">
          <RefreshCw size={18} className="animate-spin" /> Cargando datos…
        </div>
      ) : (
        <>
          {/* ── TAB: OCUPACIÓN ─────────────────────────────────────────────── */}
          {tab === 'ocupacion' && (
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <p className="text-xs text-gray-500">
                  Período: <strong>{ocupacionData.sinceLabel} — {MONTHS[today.getMonth()]} {today.getFullYear()}</strong>
                  {' · '}{ocupacionData.totRes} reservas · {fmtBs(ocupacionData.totRev)} ingresos
                </p>
                <select value={periodMonths} onChange={e => setPeriodMonths(Number(e.target.value))}
                  className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400">
                  <option value={1}>Último mes</option>
                  <option value={3}>Últimos 3 meses</option>
                  <option value={6}>Últimos 6 meses</option>
                  <option value={12}>Último año</option>
                </select>
              </div>

              <div className="flex items-start gap-3 bg-orange-50 border border-orange-200 rounded-xl px-4 py-3">
                <AlertTriangle size={18} className="text-orange-500 mt-0.5 shrink-0" />
                <p className="text-xs text-orange-700 leading-relaxed">
                  <strong>Contexto Bolivia 2026:</strong> El precio del diesel subió ~60%, encareciendo desayuno, lavandería y proveedores.
                  Hoteles en Sucre han ajustado precios entre <strong>10–25%</strong>.
                </p>
              </div>

              {ocupacionData.stats.length === 0 ? (
                <div className="text-center py-12 text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                  No hay reservas en este período.
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {ocupacionData.stats.map((stat, idx) => {
                    const isTop = idx === 0;
                    const rec  = recommendation(stat.occupancy, isTop, true);
                    const current   = DEFAULT_PRICES[stat.subtype] ?? null;
                    const suggested = current ? Math.round(current * (1 + rec.pct / 100) / 10) * 10 : null;
                    return (
                      <div key={stat.subtype} className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${isTop ? 'border-amber-300 ring-2 ring-amber-100' : 'border-gray-100'}`}>
                        {isTop && <div className="bg-amber-500 text-white text-[11px] font-bold px-4 py-1 flex items-center gap-1"><Star size={11} /> MÁS SOLICITADA</div>}
                        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-50">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-amber-50 flex items-center justify-center text-lg">🛏</div>
                            <div>
                              <h3 className="font-bold text-gray-900">{stat.subtype}</h3>
                              <p className="text-xs text-gray-400">{stat.roomCount} hab. · {stat.resCount} estadías</p>
                            </div>
                          </div>
                          {current && (
                            <div className="text-right">
                              <div className="text-lg font-bold text-gray-900">Bs. {current}</div>
                              <div className="text-xs text-gray-400">precio actual</div>
                            </div>
                          )}
                        </div>
                        <div className="px-5 py-4 flex flex-col gap-4">
                          <div>
                            <div className="flex justify-between mb-1.5">
                              <span className="text-xs font-semibold text-gray-600">Ocupación</span>
                              <span className="text-sm font-bold text-gray-800">{fmtPct(stat.occupancy)}</span>
                            </div>
                            <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
                              <div className={`h-full rounded-full ${stat.occupancy >= 0.80 ? 'bg-green-500' : stat.occupancy >= 0.60 ? 'bg-blue-500' : stat.occupancy >= 0.40 ? 'bg-amber-400' : 'bg-red-400'}`}
                                style={{ width: `${Math.min(100, stat.occupancy * 100).toFixed(1)}%` }} />
                            </div>
                          </div>
                          <div className="grid grid-cols-3 gap-3">
                            <StatChip label="Noches vendidas" value={String(stat.totalNights)} />
                            <StatChip label="Estadía prom." value={`${stat.avgNights.toFixed(1)}n`} />
                            <StatChip label="Ingresos" value={fmtBs(stat.revenue)} />
                          </div>
                          <div className={`rounded-xl border px-4 py-3 ${rec.color}`}>
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-sm flex items-center gap-1"><Star size={13}/> {rec.label}</span>
                              {suggested && current && (
                                <div className="text-right">
                                  <div className="text-xl font-black">Bs. {suggested}</div>
                                  <div className="text-[11px] opacity-70">+{rec.pct}% · +Bs. {suggested - current}/noche</div>
                                </div>
                              )}
                            </div>
                            <p className="text-xs mt-1 opacity-90 leading-relaxed">{rec.reason}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── TAB: SIMULADOR ─────────────────────────────────────────────── */}
          {tab === 'simulador' && (
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <p className="text-sm text-gray-600">¿Cuánto hubiera ganado si los precios fueran diferentes?</p>
                <MonthSelector />
              </div>

              {monthReservations.length === 0 ? (
                <div className="text-center py-12 text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                  Sin reservas en {MONTHS[selMonth]} {selYear}.
                </div>
              ) : (
                <>
                  {/* Price inputs */}
                  <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                    <div className="px-5 py-3 border-b border-gray-50 flex items-center gap-2">
                      <Sliders size={15} className="text-amber-500" />
                      <span className="text-sm font-bold text-gray-800">Precios hipotéticos (Bs./noche)</span>
                      <button onClick={() => setSimPrices(Object.fromEntries(Object.entries(DEFAULT_PRICES).map(([k,v]) => [k, String(v)])))}
                        className="ml-auto text-xs text-gray-400 hover:text-gray-600 underline">
                        Restaurar
                      </button>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4">
                      {Object.keys(DEFAULT_PRICES).map(tipo => (
                        <div key={tipo}>
                          <label className="text-[11px] text-gray-500 block mb-1 truncate">{tipo}</label>
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-gray-400">Bs.</span>
                            <input
                              type="number"
                              value={simPrices[tipo] ?? DEFAULT_PRICES[tipo]}
                              onChange={e => setSimPrices(p => ({ ...p, [tipo]: e.target.value }))}
                              className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-amber-400"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Results comparison */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-4 py-3 text-center">
                      <p className="text-xs text-gray-400 mb-1">Ingreso real total</p>
                      {loadingTx
                        ? <div className="flex justify-center py-2"><RefreshCw size={18} className="animate-spin text-amber-400" /></div>
                        : <p className="text-2xl font-black text-gray-900">{fmtBs(simuladorData.realTotal)}</p>
                      }
                      <p className="text-[11px] text-gray-400">{MONTHS[selMonth]} {selYear}</p>
                    </div>
                    <div className={`rounded-2xl border shadow-sm px-4 py-3 text-center ${simuladorData.diff >= 0 ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
                      <p className="text-xs text-gray-500 mb-1">Con tus precios</p>
                      <p className={`text-2xl font-black ${simuladorData.diff >= 0 ? 'text-green-700' : 'text-red-700'}`}>{fmtBs(simuladorData.simTotal)}</p>
                      <p className={`text-[11px] font-semibold ${simuladorData.diff >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        {simuladorData.diff >= 0 ? '+' : ''}{fmtBs(simuladorData.diff)}
                      </p>
                    </div>
                    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-4 py-3 text-center">
                      <p className="text-xs text-gray-400 mb-1">Otros ingresos</p>
                      <p className="text-2xl font-black text-gray-900">{fmtBs(simuladorData.otherIncome)}</p>
                      <p className="text-[11px] text-gray-400">servicios / extras (fijo)</p>
                    </div>
                  </div>

                  {/* Per-subtype breakdown */}
                  <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                    <div className="px-5 py-3 border-b border-gray-50">
                      <span className="text-sm font-bold text-gray-800">Desglose por tipo de habitación</span>
                    </div>
                    <div className="divide-y divide-gray-50">
                      {simuladorData.rows.map(row => (
                        <div key={row.subtype} className="flex items-center justify-between px-5 py-3 hover:bg-gray-50/50">
                          <div>
                            <p className="text-sm font-medium text-gray-800">{row.subtype}</p>
                            <p className="text-[11px] text-gray-400">{row.nights} noches</p>
                          </div>
                          <div className="flex items-center gap-4 text-right">
                            <div>
                              <p className="text-[11px] text-gray-400">Real</p>
                              <p className="text-sm font-bold text-gray-700">{fmtBs(row.realRev)}</p>
                            </div>
                            <div>
                              <p className="text-[11px] text-gray-400">Simulado</p>
                              <p className={`text-sm font-bold ${row.diff >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmtBs(row.simRev)}</p>
                            </div>
                            <div className={`text-xs font-semibold px-2 py-0.5 rounded-full ${row.diff > 0 ? 'bg-green-50 text-green-700 border border-green-100' : row.diff < 0 ? 'bg-red-50 text-red-600 border border-red-100' : 'bg-gray-50 text-gray-400 border border-gray-100'}`}>
                              {row.diff >= 0 ? '+' : ''}{fmtBs(row.diff)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── TAB: EMPRESAS ──────────────────────────────────────────────── */}
          {tab === 'empresas' && (
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <p className="text-sm text-gray-600">
                  Empresas que reservaron en el mes · <strong>{empresasData.length}</strong> empresas · <strong>{monthReservations.filter(r => r.is_empresa).length}</strong> reservas corporativas
                </p>
                <MonthSelector />
              </div>

              {empresasData.length === 0 ? (
                <div className="text-center py-12 text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                  No hay reservas de empresas en {MONTHS[selMonth]} {selYear}.
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="divide-y divide-gray-50">
                    {empresasData.map((emp, idx) => (
                      <div key={emp.name} className="flex items-center gap-4 px-5 py-3 hover:bg-gray-50/50">
                        <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black flex-shrink-0 ${
                          idx === 0 ? 'bg-amber-400 text-white' : idx === 1 ? 'bg-gray-200 text-gray-700' : idx === 2 ? 'bg-orange-100 text-orange-700' : 'bg-gray-100 text-gray-500'
                        }`}>
                          {idx + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-gray-900 truncate">{emp.name}</p>
                          <p className="text-xs text-gray-400">{emp.count} estadía{emp.count !== 1 ? 's' : ''}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-bold text-gray-900">{fmtBs(emp.revenue)}</p>
                          <p className="text-[11px] text-gray-400">ingreso</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── TAB: HABITACIONES ──────────────────────────────────────────── */}
          {tab === 'habitaciones' && (
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <p className="text-sm text-gray-600">
                  Habitaciones más usadas en el mes · <strong>{habitacionesData.length}</strong> habitaciones activas
                </p>
                <MonthSelector />
              </div>

              {habitacionesData.length === 0 ? (
                <div className="text-center py-12 text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                  No hay estadías en {MONTHS[selMonth]} {selYear}.
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="divide-y divide-gray-50">
                    {habitacionesData.map((h, idx) => {
                      const max = habitacionesData[0].nights;
                      const pct = max > 0 ? h.nights / max : 0;
                      return (
                        <div key={h.roomId} className="px-5 py-3 hover:bg-gray-50/50">
                          <div className="flex items-center gap-4 mb-1.5">
                            <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black flex-shrink-0 ${
                              idx === 0 ? 'bg-amber-400 text-white' : idx === 1 ? 'bg-gray-200 text-gray-700' : idx === 2 ? 'bg-orange-100 text-orange-700' : 'bg-gray-100 text-gray-500'
                            }`}>
                              {idx + 1}
                            </div>
                            <div className="flex-1">
                              <div className="flex items-center justify-between">
                                <p className="text-sm font-bold text-gray-900">Hab. {h.roomId}</p>
                                <p className="text-sm font-bold text-gray-700">{fmtBs(h.revenue)}</p>
                              </div>
                              <div className="flex items-center justify-between">
                                <p className="text-xs text-gray-400">{h.count} estadía{h.count !== 1 ? 's' : ''} · {h.nights} noches</p>
                                <p className="text-xs text-gray-400">{(pct * 100).toFixed(0)}% vs top</p>
                              </div>
                            </div>
                          </div>
                          <div className="ml-11">
                            <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                              <div className={`h-full rounded-full ${idx === 0 ? 'bg-amber-400' : 'bg-blue-400'}`}
                                style={{ width: `${(pct * 100).toFixed(1)}%` }} />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
          {/* ── TAB: ESCUELA ───────────────────────────────────────────── */}
          {tab === 'escuela' && <EscuelaTab />}
        </>
      )}
    </div>
  );
}

// ── Spanish School simulator ──────────────────────────────────────────────────
interface Profesor { id: number; nombre: string; alumnos: number; }

function EscuelaTab() {
  const [horasDia,    setHorasDia]    = useState(4);
  const [diasSemana,  setDiasSemana]  = useState(5);
  const [semanasMes,  setSemanasMes]  = useState(4);
  const [precioIndiv, setPrecioIndiv] = useState(60);
  const [precioPaq,   setPrecioPaq]   = useState(50);
  const [profesores,  setProfesores]  = useState<Profesor[]>([
    { id: 1, nombre: 'Profesor 1', alumnos: 3 },
    { id: 2, nombre: 'Profesor 2', alumnos: 2 },
  ]);
  const [nextId, setNextId] = useState(3);

  const diasMes = diasSemana * semanasMes;

  function addProfesor() {
    setProfesores(prev => [...prev, { id: nextId, nombre: `Profesor ${nextId}`, alumnos: 1 }]);
    setNextId(n => n + 1);
  }
  function removeProfesor(id: number) {
    if (profesores.length <= 1) return;
    setProfesores(prev => prev.filter(p => p.id !== id));
  }
  function updateAlumnos(id: number, delta: number) {
    setProfesores(prev => prev.map(p => p.id === id ? { ...p, alumnos: Math.max(1, Math.min(20, p.alumnos + delta)) } : p));
  }
  function updateNombre(id: number, nombre: string) {
    setProfesores(prev => prev.map(p => p.id === id ? { ...p, nombre } : p));
  }

  // Per-professor calc
  const profData = profesores.map(p => {
    const horasMes    = horasDia * diasMes * p.alumnos;
    const ingresoIndiv = horasMes * precioIndiv;
    const ingresoPaq  = horasMes * precioPaq;
    return { ...p, horasMes, ingresoIndiv, ingresoPaq,
      profeIndiv: Math.round(ingresoIndiv * 0.4), profePaq: Math.round(ingresoPaq * 0.4),
      hotelIndiv: Math.round(ingresoIndiv * 0.6), hotelPaq: Math.round(ingresoPaq * 0.6) };
  });

  const totIngresoIndiv = profData.reduce((s, p) => s + p.ingresoIndiv, 0);
  const totIngresoPaq   = profData.reduce((s, p) => s + p.ingresoPaq,   0);
  const totHotelIndiv   = profData.reduce((s, p) => s + p.hotelIndiv,   0);
  const totHotelPaq     = profData.reduce((s, p) => s + p.hotelPaq,     0);
  const totHorasMes     = profData.reduce((s, p) => s + p.horasMes,     0);
  const totAlumnos      = profesores.reduce((s, p) => s + p.alumnos,    0);

  function NumBtn({ value, onChange, min = 1, max = 99, suffix = '' }: {
    value: number; onChange: (n: number) => void; min?: number; max?: number; suffix?: string;
  }) {
    return (
      <div className="flex items-center gap-2">
        <button onClick={() => onChange(Math.max(min, value - 1))}
          className="w-8 h-8 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 font-bold text-lg flex items-center justify-center">−</button>
        <span className="text-lg font-black text-gray-900 w-10 text-center">{value}</span>
        <button onClick={() => onChange(Math.min(max, value + 1))}
          className="w-8 h-8 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 font-bold text-lg flex items-center justify-center">+</button>
        {suffix && <span className="text-xs text-gray-400">{suffix}</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center">
          <GraduationCap size={20} className="text-green-600" />
        </div>
        <div>
          <h2 className="font-bold text-gray-900">Simulador — Spanish School</h2>
          <p className="text-xs text-gray-500">Proyección de ingresos mensuales por profesor</p>
        </div>
      </div>

      {/* Global schedule + prices */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-4">Horario (aplica a todos los profesores)</p>
        <div className="grid grid-cols-3 gap-5">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Horas por día</label>
            <NumBtn value={horasDia} onChange={setHorasDia} max={12} suffix="h/día" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Días por semana</label>
            <NumBtn value={diasSemana} onChange={setDiasSemana} max={7} suffix="días" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Semanas al mes</label>
            <NumBtn value={semanasMes} onChange={setSemanasMes} max={5} suffix="sem." />
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-gray-50">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Precios (Bs./hora)</p>
          <div className="grid grid-cols-2 gap-5">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Precio individual (walk-in)</label>
              <div className="flex items-center gap-1">
                <span className="text-xs text-gray-400">Bs.</span>
                <input type="number" value={precioIndiv} onChange={e => setPrecioIndiv(Number(e.target.value))}
                  className="w-24 border border-gray-200 rounded-lg px-3 py-1.5 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-green-300" />
                <span className="text-xs text-gray-400">/hora</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-1">= Bs. {precioIndiv * horasDia}/día · Bs. {precioIndiv * horasDia * diasSemana}/semana</p>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Precio paquete 10 días</label>
              <div className="flex items-center gap-1">
                <span className="text-xs text-gray-400">Bs.</span>
                <input type="number" value={precioPaq} onChange={e => setPrecioPaq(Number(e.target.value))}
                  className="w-24 border border-gray-200 rounded-lg px-3 py-1.5 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-green-300" />
                <span className="text-xs text-gray-400">/hora</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-1">= Bs. {precioPaq * horasDia * 10}/paquete (10 días × {horasDia}h)</p>
            </div>
          </div>
        </div>
      </div>

      {/* Professor scenarios */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-50 flex items-center justify-between">
          <span className="text-sm font-bold text-gray-800">👨‍🏫 Profesores y sus alumnos</span>
          <button onClick={addProfesor}
            className="text-xs font-semibold text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-1.5 hover:bg-green-100 transition-colors">
            + Agregar profesor
          </button>
        </div>
        <div className="divide-y divide-gray-50">
          {profData.map((p) => (
            <div key={p.id} className="px-5 py-4">
              {/* Header row: name + alumnos + delete */}
              <div className="flex items-center gap-3 mb-4">
                <input
                  value={p.nombre}
                  onChange={e => updateNombre(p.id, e.target.value)}
                  className="flex-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-green-300"
                />
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-gray-500">Alumnos:</span>
                  <button onClick={() => updateAlumnos(p.id, -1)}
                    className="w-7 h-7 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 font-bold text-base flex items-center justify-center">−</button>
                  <span className="text-base font-black text-gray-900 w-8 text-center">{p.alumnos}</span>
                  <button onClick={() => updateAlumnos(p.id, +1)}
                    className="w-7 h-7 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 font-bold text-base flex items-center justify-center">+</button>
                </div>
                {profesores.length > 1 && (
                  <button onClick={() => removeProfesor(p.id)}
                    className="text-xs text-red-400 hover:text-red-600 px-2 py-1 rounded hover:bg-red-50 transition-colors">✕</button>
                )}
              </div>

              {/* Pay cards — the main info */}
              <div className="grid grid-cols-2 gap-3">
                {/* Individual */}
                <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3">
                  <p className="text-[11px] font-semibold text-green-600 uppercase tracking-wide mb-1">Si cobra precio individual</p>
                  <p className="text-2xl font-black text-green-700">Bs. {p.profeIndiv.toLocaleString('es-BO')}</p>
                  <p className="text-xs text-green-600 mt-0.5">al mes · 40% de Bs. {p.ingresoIndiv.toLocaleString('es-BO')}</p>
                  <p className="text-[11px] text-green-400 mt-1">{p.alumnos} alum × {horasDia}h × {diasMes}d × Bs.{precioIndiv}/h</p>
                </div>
                {/* Paquete */}
                <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
                  <p className="text-[11px] font-semibold text-blue-600 uppercase tracking-wide mb-1">Si cobra precio paquete</p>
                  <p className="text-2xl font-black text-blue-700">Bs. {p.profePaq.toLocaleString('es-BO')}</p>
                  <p className="text-xs text-blue-600 mt-0.5">al mes · 40% de Bs. {p.ingresoPaq.toLocaleString('es-BO')}</p>
                  <p className="text-[11px] text-blue-400 mt-1">{p.alumnos} alum × {horasDia}h × {diasMes}d × Bs.{precioPaq}/h</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Total summary */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-50">
          <span className="text-sm font-bold text-gray-800">Resumen total — {profesores.length} profesor{profesores.length !== 1 ? 'es' : ''} · {totAlumnos} alumnos</span>
        </div>
        <div className="divide-y divide-gray-50">
          <div className="flex items-center justify-between px-5 py-3">
            <div>
              <p className="text-sm font-medium text-gray-700">Total horas/mes</p>
              <p className="text-xs text-gray-400">{totHorasMes}h en total</p>
            </div>
            <span className="text-base font-bold text-gray-800">{totHorasMes}h</span>
          </div>
          <div className="flex items-center justify-between px-5 py-3 bg-gray-50 font-bold">
            <span className="text-sm text-gray-800">Ingreso bruto total</span>
            <div className="flex items-center gap-6">
              <div className="text-right">
                <p className="text-[11px] text-gray-500">Individual</p>
                <span className="text-base text-green-700">Bs. {totIngresoIndiv.toLocaleString('es-BO')}</span>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-gray-500">Paquete</p>
                <span className="text-base text-blue-700">Bs. {totIngresoPaq.toLocaleString('es-BO')}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between px-5 py-3 bg-amber-50">
            <div>
              <span className="text-sm font-bold text-amber-800">👨‍🏫 Total pago a profesores (40%)</span>
              <p className="text-[11px] text-amber-600">Suma de lo que gana cada profesor</p>
            </div>
            <div className="flex items-center gap-6">
              <div className="text-right">
                <p className="text-[11px] text-amber-600">Indiv.</p>
                <span className="text-base font-bold text-amber-700">Bs. {profData.reduce((s,p)=>s+p.profeIndiv,0).toLocaleString('es-BO')}</span>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-amber-600">Paq.</p>
                <span className="text-base font-bold text-amber-700">Bs. {profData.reduce((s,p)=>s+p.profePaq,0).toLocaleString('es-BO')}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between px-5 py-3 bg-green-50">
            <div>
              <span className="text-sm font-bold text-green-800">🏨 Tu ganancia (60%)</span>
              <p className="text-[11px] text-green-600">Lo que queda para el hotel</p>
            </div>
            <div className="flex items-center gap-6">
              <div className="text-right">
                <p className="text-[11px] text-green-600">Indiv.</p>
                <span className="text-base font-bold text-green-700">Bs. {totHotelIndiv.toLocaleString('es-BO')}</span>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-green-600">Paq.</p>
                <span className="text-base font-bold text-green-700">Bs. {totHotelPaq.toLocaleString('es-BO')}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-gray-400 text-center">
        Diferencia individual vs. paquete en {diasMes} días:{' '}
        <strong className={totIngresoIndiv - totIngresoPaq >= 0 ? 'text-green-600' : 'text-red-600'}>
          {totIngresoIndiv >= totIngresoPaq ? '+' : ''}Bs. {(totIngresoIndiv - totIngresoPaq).toLocaleString('es-BO')}
        </strong>{' '}a favor del precio individual.
      </p>

      <div className="flex items-start gap-2 bg-amber-50 border border-amber-100 rounded-xl px-4 py-3">
        <span className="text-amber-500 text-base mt-0.5">ℹ️</span>
        <p className="text-xs text-amber-700">
          <strong>Nota sobre el reparto:</strong> Con 40% al profesor y 60% para el hotel, estás dentro del rango estándar de escuelas de español (típicamente retienen 60–70%).
          Es un reparto justo y sostenible.
        </p>
      </div>
    </div>
  );
}

function StatChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-gray-50 rounded-xl px-3 py-2 text-center border border-gray-100">
      <div className="text-[11px] text-gray-400 mb-0.5">{label}</div>
      <div className="text-sm font-bold text-gray-800">{value}</div>
    </div>
  );
}
