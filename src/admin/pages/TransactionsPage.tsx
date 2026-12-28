import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, X, TrendingUp, TrendingDown, DollarSign, Filter, Trash2, Pencil, CalendarDays, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Transaction, TransactionType, CajaType } from '../types';
import { INCOME_CATEGORIES, EXPENSE_CATEGORIES, MONTH_NAMES } from '../constants';
import CustomSelect from '../components/CustomSelect';
import DatePicker from '../components/DatePicker';
import TimePicker from '../components/TimePicker';
import { logActivity } from '../../lib/logActivity';
import VitrinaProductPicker from '../components/VitrinaProductPicker';

const CAJAS: CajaType[] = ['CAJA MAYOR', 'CAJA CHICA', 'CUENTA BNB', 'TARJETA'];
const CAJA_LABEL: Record<CajaType, string> = {
  'CAJA MAYOR': 'Efectivo',
  'CAJA CHICA': 'Caja Chica',
  'CUENTA BNB': 'QR',
  'TARJETA':    'Tarjeta',
};

type Tab = 'all' | 'mayor' | 'chica' | 'bnb' | 'bnb_eg' | 'bnb_personal';

// ── BNB Import ────────────────────────────────────────────────────────────────
interface BnbRow {
  fecha: string;       // DD/MM/YYYY
  hora: string;        // HH:MM:SS
  referencia: string;  // truncated 10-char BNB reference
  codigo: string;      // unique BNB transaction code (e.g. 4P40924038)
  monto: number;
  cuentaDestino: string;
  nombreDestino: string;
  category: string;    // inferred or ''
  manualCategory: string;
  needsReview: boolean;
  possibleDuplicate?: string; // description of matching manual entry
  learnedHint?: string;       // hint from historical categorization
  alreadyInSystem?: boolean;  // same amount+date already exists in system egresos
}

// Keyword → category map. Keywords are lowercase, matched against the referencia field.
// Keywords matched as whole words (or exact phrase) to avoid "pan" matching "panel"
const BNB_CAT_MAP: Array<{ kw: string[]; cat: string }> = [
  // Mantenimiento — BEFORE desayunos so "panel sol" wins over "pan"
  { kw: ['panel sol', 'fuga', 'soldador', 'chapa puer', 'plomero', 'electric', 'pintura', 'cemento', 'ladrillo', 'manten', 'reparac', 'instalac', 'carpinter', 'gasfiter', 'techado', 'grifo', 'tuberia', 'tubería', 'pintor', 'yeso', 'ceramica', 'cerámica', 'candado', 'chapa', 'llave'], cat: 'B09-MANTENIMIENTO DE HOTEL' },
  // Escuela Español
  { kw: ['escuela', 'español', 'juegos de', 'jazmine', 'jazmin'], cat: 'ESCUELA ESPAÑOL' },
  // Halloween
  { kw: ['halloween', 'disfraz', 'calavera', 'yurex'], cat: 'HALLOWEEN' },
  // Navidad
  { kw: ['navidad', 'arbol navid', 'adorno navid', 'villancico'], cat: 'NAVIDAD' },
  // Desayunos / alimentos — "pan" matched as word boundary to avoid "panel"
  { kw: ['pan molde', 'pan de', ' pan ', 'platano', 'plátano', 'naranja', 'queso', 'yogurt', 'frutilla', 'leche', 'huevo', 'hierba bue', 'cafe pab', 'café', 'verdura', 'fruta', 'tomate', 'cebolla', 'zanahoria', 'mantequi', 'mermelad', 'compra mer', 'mercado', 'canasta', 'avena', 'gelatina', 'azucar', 'azúcar', 'aceite', 'arroz', 'harina', 'papa', 'carne', 'pollo', 'durazno', 'manzana', 'piña', 'sandia', 'sandía', 'mango', 'uva'], cat: 'B01-DESAYUNOS DE HOTEL' },
  // Suministros hotel
  { kw: ['sabana', 'sábana', 'toalla', 'almohad', 'edredon', 'edredón', 'frazada', 'colchon', 'colchón', 'cortina', 'cojin', 'cojín', 'suministro', 'vajilla', 'plato', 'vaso', 'taza', 'cubierto'], cat: 'B02-SUMINISTROS DE HOTEL' },
  // Servicios básicos
  { kw: ['elapas', 'elfec', 'agua potabl', 'internet', 'entel', 'tigo', 'viva', 'telefono', 'teléfono', 'gas domici'], cat: 'B03-SERVICIOS BÁSICOS' },
  // Insumos limpieza
  { kw: ['shampoo', 'papel higi', 'ambientad', 'detergente', 'cloro', 'escoba', 'trapeador', 'desinfect', 'jabon', 'jabón', 'limpiador', 'bolsa basur', 'guante', 'esponja', 'virutilla'], cat: 'B04-INSUMOS DE LIMPIEZA' },
  // Sueldos
  { kw: ['camarera', 'adelanto', 'sueldo', 'salario', 'jornal', 'pago trabaj', 'brayan', 'romina'], cat: 'B05-SUELDOS Y SALARIOS' },
  // Publicidad
  { kw: ['publicidad', 'facebook', 'meta', 'google', 'instagram', 'marketing', 'anuncio'], cat: 'B07-PUBLICIDAD Y MARKETING' },
  // Gastos varios — 'varios' excluido: evita categorizar QR con descripción genérica
  { kw: ['gastos var', 'miscelaneo'], cat: 'B08-GASTOS VARIOS' },
  // Refrigerios personal
  { kw: ['refriger', 'snack person', 'almuerzo pers'], cat: 'B10-REFRIGERIOS AL PERSONAL' },
  // Suministros vitrinas
  { kw: ['venta al p', 'vitrina', 'memphis', 'menphis', 'distribuid', 'gaseosa', 'agua mineral', 'chocolat', 'dulce', 'caramelo', 'chicle', 'galeta', 'galleta'], cat: 'B11-SUMINISTROS DE VITRINAS' },
  // Servicios extra
  { kw: ['servicio ext', 'lavander', 'tintorer'], cat: 'B12-SERVICIOS EXTRA DE HOTEL' },
  // Gastos fiscales / Compra factura
  { kw: ['compra de fac', 'factura fiscal', 'impuesto', 'siat', 'nit', 'iva ret'], cat: 'B13-GASTOS FISCALES' },
  { kw: ['compra factur', 'factura'], cat: 'B16-COMPRA DE FACTURA' },
  // Gastos familiares
  { kw: ['familiar', 'familia', 'davalos', 'pobreza', 'compras la'], cat: 'GASTOS FAMILIARES' },
  // Retiros Doña Sonia
  { kw: ['retiro sonia', 'doña sonia', 'sonia'], cat: 'RETIROS DOÑA SONIA' },
];

function inferCategory(ref: string, nombreDestino: string): string {
  // Pad with spaces so word-boundary tricks work on short words like "pan"
  const haystack = (' ' + ref + ' ' + nombreDestino + ' ').toLowerCase();
  for (const { kw, cat } of BNB_CAT_MAP) {
    if (kw.some(k => haystack.includes(k))) return cat;
  }
  return '';
}

function parseBnbWorkbook(ab: ArrayBuffer): BnbRow[] {
  const wb = XLSX.read(ab, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 }) as string[][];

  // First pass: collect all debits with their raw amount (signed)
  type RawEntry = { idx: number; ref: string; codigo: string; monto: number; fecha: string; hora: string; adicional: string };
  const allDebits: RawEntry[] = [];
  for (let i = 2; i < raw.length; i++) {
    const r = raw[i];
    if (!r || r.length < 8) continue;
    const debitoRaw = String(r[7] ?? '').replace(/,/g, '').trim();
    const monto = parseFloat(debitoRaw);
    if (!debitoRaw || isNaN(monto)) continue;
    allDebits.push({ idx: i, ref: String(r[4] ?? '').trim(), codigo: String(r[5] ?? '').trim(), monto, fecha: String(r[0] ?? '').trim(), hora: String(r[1] ?? '').trim(), adicional: String(r[10] ?? '') });
  }

  // Detect reversals: same ref, same |amount|, one positive one negative → exclude both
  const reversedCodigos = new Set<string>();
  for (const a of allDebits) {
    if (a.monto < 0) {
      const pair = allDebits.find(b => b.monto === -a.monto && b.ref === a.ref && b.codigo !== a.codigo);
      if (pair) { reversedCodigos.add(a.codigo); reversedCodigos.add(pair.codigo); }
    }
  }

  const rows: BnbRow[] = [];
  for (const entry of allDebits) {
    if (entry.monto <= 0) continue;           // skip negative (reversal side)
    if (reversedCodigos.has(entry.codigo)) continue; // skip reversed pairs
    const { ref, codigo, monto, fecha: fechaRaw, hora: horaRaw, adicional } = entry;
    const nombreMatch = adicional.match(/Nombre[:\s]+([^.]+)/i);
    const nombreDestino = nombreMatch ? nombreMatch[1].trim() : '';
    const cuentaMatch = adicional.match(/Cuenta\s+Destino[:\s]+([0-9]+)/i) ?? adicional.match(/Cuenta[:\s]+([0-9]+)/i);
    const cuentaDestino = cuentaMatch ? cuentaMatch[1].trim() : '';
    // "Dato Adicional: FUGA DE AGUA" — full reference text the user typed
    const datoMatch = adicional.match(/Dato\s+Adicional[:\s]+([^.]+)/i);
    const datoAdicional = datoMatch ? datoMatch[1].trim() : '';
    // Use full text for display and category inference; fall back to truncated ref
    const refDisplay = datoAdicional || ref;
    const category = inferCategory(refDisplay, nombreDestino);
    const [d, m, y] = fechaRaw.split('/');
    const fecha = y && m && d ? `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}` : fechaRaw;
    const hora = horaRaw.length >= 5 ? horaRaw.slice(0, 5) : horaRaw;
    rows.push({ fecha, hora, referencia: refDisplay, codigo, monto, cuentaDestino, nombreDestino, category, manualCategory: '', needsReview: !category });
  }
  return rows;
}

const emptyForm = {
  date:        '',
  time:        '',
  description: '',
  amount:      '',
  type:        'ingreso' as TransactionType,
  category:    '',
  caja:        'CAJA MAYOR' as CajaType,
  room_id:     '',
  notes:       '',
};

/** Convierte un timestamp ISO (UTC) a 'YYYY-MM-DDTHH:MM' en HORA LOCAL, igual que date+time de las transacciones. */
function toLocalTs(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function TransactionsPage() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const today = new Date();

  const [year,  setYear]  = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [,             setBalances]      = useState<Record<CajaType, number>>({ 'CAJA MAYOR': 0, 'CAJA CHICA': 0, 'CUENTA BNB': 0, 'TARJETA': 0 });
  const [loading,      setLoading]      = useState(true);
  // room_id → siaat_number map (from reservations that have wants_invoice + siaat)
  const [siaatMap, setSiaatMap] = useState<Record<string, string>>({});

  const isAdmin = profile?.role === 'admin' || profile?.role === 'owner';
  const isOwner = profile?.role === 'owner';
  const canSeeAllTab = isOwner;
  const [activeTab, setActiveTab] = useState<Tab>('mayor');
  const tableBodyRef = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (canSeeAllTab) setActiveTab(t => t === 'mayor' ? 'all' : t);
  }, [canSeeAllTab]);

  // ── Manual "sticky" header (title/tabs/balance) via IntersectionObserver + fixed positioning.
  // CSS position:sticky was fighting with the admin layout's scroll container, so this pins the
  // block with JS instead: a 0-height sentinel just above it tells us when it has scrolled to the
  // top of the page, at which point we switch it to position:fixed with a matching spacer below.
  const sentinelRef = useRef<HTMLDivElement>(null);
  const stickyRef   = useRef<HTMLDivElement>(null);
  const [isStuck, setIsStuck] = useState(false);
  const [stickyRect, setStickyRect] = useState<{ left: number; width: number; height: number } | null>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const io = new IntersectionObserver(([entry]) => setIsStuck(!entry.isIntersecting), { threshold: 0 });
    io.observe(sentinel);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    function measure() {
      if (!stickyRef.current) return;
      const r = stickyRef.current.getBoundingClientRect();
      setStickyRect({ left: r.left, width: r.width, height: r.height });
    }
    measure();
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    if (stickyRef.current) ro.observe(stickyRef.current);
    return () => { window.removeEventListener('resize', measure); ro.disconnect(); };
  }, [activeTab, isAdmin]);

  // Scroll to today's row whenever tab or data changes
  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
  useEffect(() => {
    if (!tableBodyRef.current) return;
    // Find first row whose date matches today
    const rows = tableBodyRef.current.querySelectorAll('tr[data-date]');
    let target: Element | null = null;
    rows.forEach(row => {
      if (!target && row.getAttribute('data-date') === todayStr) target = row;
    });
    if (target) {
      (target as HTMLElement).scrollIntoView({ behavior: 'instant', block: 'center' });
    } else {
      // No today row — scroll to bottom (most recent)
      tableBodyRef.current.lastElementChild?.scrollIntoView({ behavior: 'instant', block: 'end' });
    }
  }, [activeTab, transactions]);

  // filters
  const [filterType,   setFilterType]  = useState<'all' | TransactionType>('all');
  const [filterCaja,   setFilterCaja]  = useState<'all' | CajaType>('all');
  const [filterCat,    setFilterCat]   = useState('all');
  const [filterB03Sub, setFilterB03Sub] = useState('');

  // modal
  const [modalOpen, setModalOpen] = useState(false);
  const [keepOpen,  setKeepOpen]  = useState(false);
  const [form,      setForm]      = useState({ ...emptyForm });
  const [saving,       setSaving]       = useState(false);
  const [formError,    setFormError]    = useState('');
  const [editingTxId,  setEditingTxId]  = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{ open: boolean; title: string; body: string; onConfirm: () => void }>({
    open: false, title: '', body: '', onConfirm: () => {},
  });

  // Hospedaje room picker
  const [occupiedRooms,  setOccupiedRooms]  = useState<any[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [paidSoFar,      setPaidSoFar]      = useState(0);

  // Vitrina product picker
  const [showVitrinaPicker,    setShowVitrinaPicker]    = useState(false);
  const [vitrinaSaleProductId, setVitrinaSaleProductId] = useState<string | null>(null);
  const [vitrinaSellQty,       setVitrinaSellQty]       = useState(1);

  // Traspaso de caja
  const TRASPASO_CAJAS = ['CAJA MAYOR', 'CAJA CHICA'] as const;
  type TraspasoType = 'CAJA MAYOR' | 'CAJA CHICA';
  const TRASPASO_AUTORIZA = ['Don Guido', 'Doña Sonia', 'Don Mauri'] as const;
  const [isTraspaso,      setIsTraspaso]      = useState(false);
  const [traspasoFrom,    setTraspasoFrom]    = useState<TraspasoType>('CAJA MAYOR');
  const [traspasoTo,      setTraspasoTo]      = useState<TraspasoType>('CAJA CHICA');
  const [traspasoAutoriza,setTraspasoAutoriza]= useState<string>('Don Guido');

  const fetchData = useCallback(async () => {
    setLoading(true);
    const firstDay = `${year}-${String(month + 1).padStart(2,'0')}-01`;
    const lastDay  = `${year}-${String(month + 1).padStart(2,'0')}-${new Date(year, month + 1, 0).getDate()}`;

    const [{ data }, { data: reservData }] = await Promise.all([
      supabase
        .from('transactions')
        .select('*, profiles(name)')
        .gte('date', firstDay)
        .lte('date', lastDay)
        .order('date', { ascending: true })
        .order('created_at', { ascending: true }),
      supabase
        .from('reservations')
        .select('id, siaat_number')
        .eq('wants_invoice', true)
        .not('siaat_number', 'is', null),
    ]);

    setTransactions(data ?? []);

    // Build reservation_id → siaat_number map
    const map: Record<string, string> = {};
    for (const r of reservData ?? []) {
      if (r.id && r.siaat_number) {
        map[r.id] = r.siaat_number;
      }
    }
    setSiaatMap(map);

    setLoading(false);
  }, [year, month]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Real-time sync — use ref so channel never needs to re-subscribe when month changes
  const fetchDataRef = useRef(fetchData);
  useEffect(() => { fetchDataRef.current = fetchData; }, [fetchData]);
  useEffect(() => {
    const channel = supabase
      .channel('transactions-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => { fetchDataRef.current(); })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []); // eslint-disable-line

  // Fetch occupied/reserved rooms when HOSPEDAJE is selected
  useEffect(() => {
    if (form.category !== 'H01-HOSPEDAJE') { setOccupiedRooms([]); setSelectedRoomId(''); return; }
    const todayStr = new Date().toISOString().split('T')[0];
    supabase.from('reservations')
      .select('id, room_id, guest_name, check_in, check_out, price_per_night, adelanto, num_guests, status')
      .in('status', ['ocupado', 'reserva'])
      .gte('check_out', todayStr)
      .order('check_in')
      .then(({ data }) => setOccupiedRooms(data ?? []));
  }, [form.category]);

  // All-time caja running balances (desde apertura del hotel)
  useEffect(() => {
    async function fetchBalances() {
      const { data } = await supabase
        .from('transactions')
        .select('type, amount, caja')
        .gte('date', '2024-01-01');
      if (!data) return;
      const totals: Record<CajaType, number> = { 'CAJA MAYOR': 0, 'CAJA CHICA': 0, 'CUENTA BNB': 0, 'TARJETA': 0 };
      for (const t of data) {
        if (!(t.caja in totals)) continue;
        totals[t.caja as CajaType] += t.type === 'ingreso' ? t.amount : -t.amount;
      }
      setBalances(totals);
    }
    fetchBalances();
  }, []);

  // ── computed ──
  const isShiftRef = (t: Transaction) =>
    t.description === 'INICIO DE CAJA' || t.description === 'FINAL DE CAJA';

  const { filtered, totalIncome, totalExpense, balance, monthBalances } = useMemo(() => {
    const filt = transactions.filter(t => {
      if (activeTab === 'all'   && isShiftRef(t))                                                   return false;
      if (activeTab === 'mayor' && t.caja === 'CAJA CHICA')                                        return false;
      if (activeTab === 'chica' && t.caja !== 'CAJA CHICA')                                        return false;
      if (activeTab === 'bnb'   && t.caja !== 'CUENTA BNB')                                        return false;
      if (activeTab === 'bnb_eg' && (t.caja !== 'CUENTA BNB' || t.type !== 'egreso' || t.category === 'B05-SUELDOS Y SALARIOS')) return false;
      if (activeTab === 'bnb_personal' && (t.caja !== 'CUENTA BNB' || t.type !== 'egreso' || t.category !== 'B05-SUELDOS Y SALARIOS')) return false;
      if (activeTab !== 'bnb' && activeTab !== 'bnb_eg' && t.caja === 'CUENTA BNB' && t.type === 'egreso') return false;
      if (!isAdmin && t.category === 'SALDO QR')                                                    return false;
      if (filterType !== 'all' && t.type !== filterType)                                            return false;
      if (activeTab === 'all' && filterCaja !== 'all' && t.caja !== filterCaja)      return false;
      if (filterCat  !== 'all' && t.category !== filterCat)                          return false;
      if (filterCat === 'B03-SERVICIOS BÁSICOS' && filterB03Sub && !t.description?.includes(filterB03Sub)) return false;
      return true;
    });

    const filtCash = (activeTab === 'mayor'
      ? filt.filter(t => t.caja === 'CAJA MAYOR')
      : filt
    ).filter(t => !isShiftRef(t));

    const excTraspaso = activeTab === 'all';
    const inc  = filtCash.filter(t => t.type === 'ingreso' && (!excTraspaso || t.category !== 'TRASPASO DE CAJA')).reduce((s, t) => s + t.amount, 0);
    const exp  = filtCash.filter(t => t.type === 'egreso'  && (!excTraspaso || t.category !== 'TRASPASO DE CAJA')).reduce((s, t) => s + t.amount, 0);

    const mb = CAJAS.reduce((acc, caja) => {
      const cajaTxs = transactions.filter(t => t.caja === caja && !isShiftRef(t));
      acc[caja] = cajaTxs.reduce((s, t) => s + (t.type === 'ingreso' ? t.amount : -t.amount), 0);
      return acc;
    }, {} as Record<CajaType, number>);

    return { filtered: filt, filteredCash: filtCash, totalIncome: inc, totalExpense: exp, balance: inc - exp, monthBalances: mb };
  }, [transactions, activeTab, isAdmin, filterType, filterCaja, filterCat, filterB03Sub]); // eslint-disable-line

  // ── Balance snapshots (cuadre) ──
  interface BalanceSnapshot { id: string; tab: string; amount: number; note: string | null; created_at: string; created_by: string | null; }
  const [tabSnapshot,    setTabSnapshot]    = useState<BalanceSnapshot | null>(null);
  const [savingSnapshot, setSavingSnapshot] = useState(false);

  // Fetch latest snapshot for current tab whenever tab changes
  useEffect(() => {
    supabase.from('balance_snapshots').select('*')
      .eq('tab', activeTab)
      .order('created_at', { ascending: false })
      .limit(1)
      .then(({ data }) => setTabSnapshot((data?.[0] as BalanceSnapshot) ?? null));
  }, [activeTab]);

  // Running balance map — memoized so it doesn't recompute on unrelated state changes
  const balanceMap = useMemo(() => {
    const sortedAsc = [...filtered].sort((a, b) => {
      const da = a.date + (a.time ?? '');
      const db = b.date + (b.time ?? '');
      return da < db ? -1 : da > db ? 1 : 0;
    });
    // Snapshot correction: when we reach the snapshot timestamp, force run = snapshot.amount
    const snapTs = tabSnapshot ? toLocalTs(tabSnapshot.created_at) : null; // 'YYYY-MM-DDTHH:MM' en hora local
    let run = 0;
    let snapApplied = !snapTs;
    const bm: Record<string, number> = {};
    for (const t of sortedAsc) {
      const tTs = t.date + 'T' + (t.time?.slice(0,5) ?? '00:00');
      if (!snapApplied && snapTs && tTs >= snapTs) {
        run = tabSnapshot!.amount;
        snapApplied = true;
      }
      if (!isShiftRef(t) && (activeTab === 'bnb' || activeTab === 'bnb_eg' || activeTab === 'bnb_personal' || (t.caja !== 'CUENTA BNB' && t.caja !== 'TARJETA'))) {
        run += t.type === 'ingreso' ? t.amount : -t.amount;
      }
      bm[t.id] = run;
    }
    return bm;
  }, [filtered, activeTab, tabSnapshot]); // eslint-disable-line

  async function saveSnapshot() {
    setSavingSnapshot(true);
    const vals = Object.values(balanceMap);
    let currentBal = vals.length ? vals[vals.length - 1] : 0;
    let createdAt: string | undefined;
    // Si se verificó contra un Excel del banco, el cuadre se fija al cierre del último día del Excel
    // (23:59:59), con el saldo de ese momento. Así lo posterior queda por verificar con el siguiente Excel.
    if (activeTab === 'bnb' && bnbLastDate) {
      const sortedAsc = [...filtered].sort((a, b) => {
        const da = a.date + (a.time ?? '');
        const db = b.date + (b.time ?? '');
        return da < db ? -1 : da > db ? 1 : 0;
      });
      let balAtCut: number | null = null;
      for (const t of sortedAsc) {
        if ((t.date ?? '').slice(0, 10) <= bnbLastDate && balanceMap[t.id] !== undefined) balAtCut = balanceMap[t.id];
      }
      if (balAtCut !== null) {
        currentBal = balAtCut;
        createdAt = new Date(`${bnbLastDate}T23:59:59`).toISOString();
      }
    }
    // Delete existing snapshot for this tab first (replace, not accumulate)
    if (tabSnapshot) await supabase.from('balance_snapshots').delete().eq('id', tabSnapshot.id);
    const { data, error } = await supabase.from('balance_snapshots').insert({
      tab: activeTab, amount: currentBal, created_by: profile?.name ?? null,
      ...(createdAt ? { created_at: createdAt } : {}),
    }).select().single();
    setSavingSnapshot(false);
    if (!error && data) {
      setTabSnapshot(data as BalanceSnapshot);
      // El Excel ya quedó absorbido por el cuadre: limpiar las barras de verificación (quedarían desfasadas)
      if (createdAt) {
        setBnbIngresosError(''); setBnbIngresosTotal(null); setBnbIngresosRows([]); setBnbShowDiff(false);
        setBnbEgresosError('');  setBnbEgresosTotal(null);  setBnbEgresosRows([]);  setBnbEgrAnalysis(null);
        setBnbIngAnalysis(null); setBnbLastDate(null);
      }
    }
  }

  async function deleteSnapshot(id: string) {
    await supabase.from('balance_snapshots').delete().eq('id', id);
    setTabSnapshot(null);
  }

  const categories = form.type === 'ingreso' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  // ── BNB import handlers ──
  async function handleBnbFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const ab = await file.arrayBuffer();
    try {
      const rows = parseBnbWorkbook(ab);
      if (!rows.length) { setBnbError('No se encontraron débitos en el archivo.'); return; }
      // Fetch existing BNB transactions to detect duplicates (by BNB codigo stored in notes)
      const { data: existing } = await supabase
        .from('transactions')
        .select('notes')
        .eq('caja', 'CUENTA BNB')
        .eq('type', 'egreso');
      const existingCodes = new Set((existing ?? []).map(t => t.notes ?? '').filter(Boolean));
      const filtered = rows.filter(r => !existingCodes.has(r.codigo));
      if (!filtered.length) { setBnbError('Todos los movimientos de este extracto ya están registrados.'); return; }

      // Detect possible manual duplicates: fetch all egreso transactions (any caja) for date range
      const dates = filtered.map(r => r.fecha).sort();
      const minDate = dates[0];
      const maxDate = dates[dates.length - 1];
      // Expand range by 1 day on each side
      const expand = (d: string, days: number) => {
        const dt = new Date(d); dt.setDate(dt.getDate() + days); return dt.toISOString().split('T')[0];
      };
      const { data: manualTxs } = await supabase
        .from('transactions')
        .select('date, amount, description, caja')
        .eq('type', 'egreso')
        .neq('caja', 'CUENTA BNB')
        .gte('date', expand(minDate, -1))
        .lte('date', expand(maxDate, 1));

      const manualList = manualTxs ?? [];
      const withFlags = filtered.map(r => {
        // Check dates ±1 day, amount within 1 Bs
        const match = manualList.find(m => {
          const dateDiff = Math.abs(new Date(m.date).getTime() - new Date(r.fecha).getTime()) / 86400000;
          const amountDiff = Math.abs(m.amount - r.monto);
          return dateDiff <= 1 && amountDiff <= 1;
        });
        return { ...r, possibleDuplicate: match ? `${match.description} (${match.caja} · Bs. ${match.amount})` : undefined };
      });

      // ── Learn from history: build nombreDestino → {category, lastDate} map ──
      const { data: historyTxs } = await supabase
        .from('transactions')
        .select('description, category, date')
        .eq('caja', 'CUENTA BNB')
        .eq('type', 'egreso')
        .not('category', 'is', null)
        .order('date', { ascending: false });

      // description format: "REFERENCIA — NOMBRE DESTINO"
      const learnedMap = new Map<string, { cat: string; date: string }>();
      for (const t of (historyTxs ?? [])) {
        const parts = (t.description ?? '').split(' — ');
        const nombre = parts.slice(1).join(' — ').trim().toLowerCase();
        if (nombre && t.category && !learnedMap.has(nombre)) {
          learnedMap.set(nombre, { cat: t.category, date: t.date });
        }
      }

      const withFlagsAndHints = withFlags.map(r => {
        const key = (r.nombreDestino ?? '').trim().toLowerCase();
        const learned = key ? learnedMap.get(key) : undefined;
        if (learned && !r.category) {
          // Auto-categorize from history
          return { ...r, category: learned.cat, needsReview: false, learnedHint: `Categorizado antes el ${learned.date}` };
        }
        if (learned && r.category !== learned.cat) {
          // Has keyword match but history says different — keep keyword but show hint
          return { ...r, learnedHint: `Antes: ${learned.cat} (${learned.date})` };
        }
        return r;
      });

      // Detect rows already manually entered in the system (same amount + same date)
      const withDupCheck = withFlagsAndHints.map(r => {
        const isoDate = toIsoDate(r.fecha);
        const amount  = Math.round(r.monto * 100) / 100;
        const dup = transactions.some(t =>
          t.type === 'egreso' &&
          t.caja === 'CUENTA BNB' &&
          Math.round(t.amount * 100) / 100 === amount &&
          (t.date ?? '').slice(0, 10) === isoDate
        );
        return dup ? { ...r, alreadyInSystem: true } : r;
      });

      setBnbRows(withDupCheck);
      setBnbError('');
      setBnbModalOpen(true);
    } catch {
      setBnbError('Error al leer el archivo. Asegúrate de subir el .xls del BNB.');
    }
  }

  async function handleBnbImport() {
    const cutoff = bnbFromDate ? `${bnbFromDate}T${bnbFromTime || '00:00'}` : null;
    const activeRows = cutoff
      ? bnbRows.filter(r => `${r.fecha}T${r.hora || '00:00'}` > cutoff)
      : bnbRows;
    // Skip rows without category instead of blocking — user can categorize later
    const toImport = activeRows.filter(r => r.manualCategory || (!r.needsReview && r.category));
    const skipped  = activeRows.length - toImport.length;
    if (toImport.length === 0) {
      setBnbError('No hay movimientos con categoría para importar. Asigna al menos una.');
      return;
    }
    setBnbImporting(true); setBnbError('');
    const payload = toImport.map(r => ({
      date:           r.fecha,
      time:           r.hora || null,
      description:    r.referencia + (r.nombreDestino ? ` — ${r.nombreDestino}` : ''),
      amount:         r.monto,
      type:           'egreso' as const,
      category:       r.manualCategory || r.category,
      caja:           'CUENTA BNB' as CajaType,
      notes:          r.codigo,
      responsible_id: profile?.id ?? null,
    }));
    const { error } = await supabase.from('transactions').insert(payload);
    setBnbImporting(false);
    if (error) { setBnbError('Error al importar: ' + error.message); return; }
    logActivity(profile?.id, profile?.name, 'Importación BNB', 'transaction', undefined, `${payload.length} egresos importados`);
    fetchData();
    if (skipped > 0) {
      // Stay open so user sees which ones were skipped; show warning
      setBnbError(`✅ ${payload.length} importados. ⚠️ ${skipped} sin categoría omitidos — ponles categoría y vuelve a importar.`);
      // Remove already-imported rows from the list
      setBnbRows(prev => prev.filter(r => !r.manualCategory && r.needsReview));
    } else {
      setBnbModalOpen(false);
      setBnbRows([]);
    }
  }

  // ── BNB import state ──
  const BNB_DRAFT_KEY = 'bnb_pending_rows';
  const [bnbRows,        setBnbRowsRaw]     = useState<BnbRow[]>(() => {
    try { const s = localStorage.getItem(BNB_DRAFT_KEY); return s ? JSON.parse(s) : []; } catch { return []; }
  });
  function setBnbRows(rows: BnbRow[] | ((prev: BnbRow[]) => BnbRow[])) {
    setBnbRowsRaw(prev => {
      const next = typeof rows === 'function' ? rows(prev) : rows;
      if (next.length > 0) localStorage.setItem(BNB_DRAFT_KEY, JSON.stringify(next));
      else localStorage.removeItem(BNB_DRAFT_KEY);
      return next;
    });
  }
  const [bnbModalOpen,   setBnbModalOpen]   = useState(() => {
    try { const s = localStorage.getItem(BNB_DRAFT_KEY); return s ? JSON.parse(s).length > 0 : false; } catch { return false; }
  });
  const [bnbImporting,   setBnbImporting]   = useState(false);
  const [bnbError,       setBnbError]       = useState(() => {
    try { const s = localStorage.getItem(BNB_DRAFT_KEY); return s && JSON.parse(s).length > 0 ? '⚠️ Tienes movimientos pendientes de sesiones anteriores.' : ''; } catch { return ''; }
  });
  const [bnbFromDate,    setBnbFromDate]    = useState('');   // YYYY-MM-DD
  const [bnbFromTime,    setBnbFromTime]    = useState('');   // HH:MM
  const bnbFileRef = useRef<HTMLInputElement>(null);

  // ── BNB ingresos verification ──
  interface BnbCreditRow { fecha: string; hora: string; detalle: string; monto: number; payer: string; extra: string; }

  // Normaliza horas tipo "9:05:00" o "09:05" a "HH:MM"
  function normHora(h: string): string {
    const m = (h ?? '').match(/(\d{1,2}):(\d{2})/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
  }
  // Timestamp local 'YYYY-MM-DDTHH:MM' de una fila del banco (sin hora => fin del día, para no excluirla)
  function bankRowTs(fecha: string, hora: string): string {
    return `${toIsoDate(fecha)}T${normHora(hora) || '23:59'}`;
  }

  const [bnbIngresosTotal,   setBnbIngresosTotal]   = useState<number | null>(null);
  const [bnbIngresosRows,    setBnbIngresosRows]    = useState<BnbCreditRow[]>([]);
  const [bnbIngresosError,   setBnbIngresosError]   = useState('');
  const [bnbSaldoInicial,    setBnbSaldoInicial]    = useState('');
  const [bnbSaldoManual,     setBnbSaldoManual]     = useState(false); // true when user has overridden auto-detected saldo
  const [bnbShowDiff,        setBnbShowDiff]        = useState(false);
  // ── Combined BNB verify (ingresos + egresos from same file) ──
  interface BnbDebitRow { fecha: string; hora: string; detalle: string; monto: number; }
  interface EgrAnalysisRow { fecha: string; hora: string; detalle: string; monto: number; status: 'ok' | 'date_diff' | 'missing'; sysDate: string; sysDesc: string; }
  interface EgrSurplusRow  { id: string; date: string; description: string; amount: number; isDuplicate: boolean; sibling?: { id: string; description: string; date: string }; }
  const [bnbEgresosTotal,     setBnbEgresosTotal]     = useState<number | null>(null);
  const [bnbEgresosRows,      setBnbEgresosRows]      = useState<BnbDebitRow[]>([]);
  const [bnbEgresosError,     setBnbEgresosError]     = useState('');
  const [bnbEgrModalOpen,     setBnbEgrModalOpen]     = useState(false);
  const [bnbEgrAnalysis,      setBnbEgrAnalysis]      = useState<{ rows: EgrAnalysisRow[]; surplus: EgrSurplusRow[] } | null>(null);
  const [bnbEgrDeleteIds,     setBnbEgrDeleteIds]     = useState<Set<string>>(new Set());
  const [bnbEgrDeleting,      setBnbEgrDeleting]      = useState(false);
  const bnbEgresosRef = useRef<HTMLInputElement>(null);
  // ── Detalle de ingresos (créditos del banco vs ingresos del sistema) ──
  interface IngAnalysisRow { fecha: string; hora: string; detalle: string; monto: number; payer: string; extra: string; status: 'ok' | 'date_diff' | 'combined' | 'missing'; sysDate: string; sysBy: string; hint: string; combo: string; }
  interface IngSurplusRow  { id: string; date: string; time: string; description: string; amount: number; by: string; }
  const [bnbIngModalOpen, setBnbIngModalOpen] = useState(false);
  const [bnbIngAnalysis,  setBnbIngAnalysis]  = useState<{ rows: IngAnalysisRow[]; surplus: IngSurplusRow[] } | null>(null);
  // Última fecha (YYYY-MM-DD) que trae el extracto del BNB: lo posterior en el sistema aún no puede estar en el banco
  const [bnbLastDate, setBnbLastDate] = useState<string | null>(null);
  // Adjustment ingreso to close the BNB ingresos difference
  // Ajuste rápido de diferencias menores (modal de confirmación)
  const [bnbQuickAdj, setBnbQuickAdj] = useState<{ amount: number; date: string; saving: boolean } | null>(null);
  const [bnbAdjForm, setBnbAdjForm] = useState<{ open: boolean; desc: string; cat: string; saving: boolean } | null>(null);

  // Auto-detect saldo inicial BNB from "SALDO DEL MES ANTERIOR" transaction
  useEffect(() => {
    if (bnbSaldoManual) return;
    const prevMonthName = new Date(year, month - 1, 1)
      .toLocaleString('es-ES', { month: 'long' })
      .toUpperCase();
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    const saldoTx = transactions.find(t =>
      t.caja === 'CUENTA BNB' &&
      t.type === 'ingreso' &&
      (t.date ?? '').startsWith(prefix) &&
      (
        (t.category ?? '').toUpperCase().includes('SALDO') ||
        (t.description ?? '').toUpperCase().includes('SALDO') ||
        (t.description ?? '').toUpperCase().includes(prevMonthName)
      )
    );
    if (saldoTx) setBnbSaldoInicial(String(saldoTx.amount));
  }, [transactions, year, month, bnbSaldoManual]);

  function toIsoDate(fecha: string): string {
    // Handles DD/MM/YYYY or D/M/YYYY (with or without leading zeros)
    const parts = (fecha ?? '').split('/');
    if (parts.length !== 3) return '';
    const day  = parts[0].padStart(2, '0');
    const mon  = parts[1].padStart(2, '0');
    const year = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
    return `${year}-${mon}-${day}`;
  }

  function computeEgrAnalysis() {
    // Always use all BNB egresos from transactions, regardless of active tab
    const snapLocal = tabSnapshot ? toLocalTs(tabSnapshot.created_at) : null;
    const sysPool = transactions
      .filter(t => t.type === 'egreso' && t.caja === 'CUENTA BNB')
      .filter(t => !snapLocal || `${t.date}T${(t.time ?? '').slice(0, 5) || '00:00'}` >= snapLocal)
      .filter(t => !bnbLastDate || (t.date ?? '').slice(0, 10) <= bnbLastDate)
      .map(t => ({ id: t.id, amount: Math.round(t.amount * 100) / 100, date: t.date ?? '', description: t.description ?? '', used: false }));

    // Two-pass: exact (amount + date) first, then amount-only for leftovers
    const pending = bnbEgresosRows.map(r => ({
      ...r,
      amount:  Math.round(r.monto * 100) / 100,
      isoDate: toIsoDate(r.fecha),
      status:  'missing' as 'ok' | 'date_diff' | 'missing',
      sysDate: '',
      sysDesc: '',
    }));

    // Pass 1 — exact match
    for (const row of pending) {
      if (row.status !== 'missing') continue;
      const idx = sysPool.findIndex(s => !s.used && s.amount === row.amount && s.date === row.isoDate);
      if (idx !== -1) { sysPool[idx].used = true; row.status = 'ok'; row.sysDate = sysPool[idx].date; row.sysDesc = sysPool[idx].description; }
    }
    // Pass 2 — amount-only for still-unmatched
    for (const row of pending) {
      if (row.status !== 'missing') continue;
      const idx = sysPool.findIndex(s => !s.used && s.amount === row.amount);
      if (idx !== -1) { sysPool[idx].used = true; row.status = 'date_diff'; row.sysDate = sysPool[idx].date; row.sysDesc = sysPool[idx].description; }
    }

    const rows: EgrAnalysisRow[]    = pending.map(({ amount: _a, isoDate: _i, ...rest }) => rest as EgrAnalysisRow);
    // A surplus entry is a "duplicate" if the Excel has at least one row with the same amount
    const excelAmounts = new Set(pending.map(p => p.amount));
    const usedPool     = sysPool.filter(s => s.used);
    const surplus: EgrSurplusRow[] = sysPool.filter(s => !s.used).map(s => {
      const isDuplicate = excelAmounts.has(s.amount);
      const sibling     = isDuplicate ? usedPool.find(u => u.amount === s.amount) : undefined;
      return {
        id: s.id, date: s.date, description: s.description, amount: s.amount, isDuplicate,
        sibling: sibling ? { id: sibling.id, description: sibling.description, date: sibling.date } : undefined,
      };
    });
    setBnbEgrAnalysis({ rows, surplus });
    setBnbEgrModalOpen(true);
  }

  async function computeIngAnalysis() {
    const snapLocal = tabSnapshot ? toLocalTs(tabSnapshot.created_at) : null;
    const tsOf = (t: { date: string; time?: string | null }) => `${(t.date ?? '').slice(0, 10)}T${(t.time ?? '').slice(0, 5) || '00:00'}`;
    const dayDiff = (a: string, b: string) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 86400000;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const STOP = new Set(['del', 'los', 'las', 'con', 'por', 'sas', 'srl', 'ltda']);
    const tokens = (str: string) => Array.from(new Set(
      (str ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !STOP.has(w))));
    const shared = (a: string[], b: string[]) => a.filter(x => b.includes(x)).length;

    const sysPool = transactions
      .filter(t => t.type === 'ingreso' && t.caja === 'CUENTA BNB' && !isShiftRef(t) && (!snapLocal || tsOf(t) >= snapLocal) && (!bnbLastDate || (t.date ?? '').slice(0, 10) <= bnbLastDate))
      .map(t => ({ id: t.id, amount: r2(t.amount), date: (t.date ?? '').slice(0, 10), time: (t.time ?? '').slice(0, 5), description: t.description ?? '', by: t.profiles?.name ?? '—', resId: t.reservation_id ?? '', room: t.room_id ?? '', used: false }));
    const otherPool = transactions
      .filter(t => t.type === 'ingreso' && t.caja !== 'CUENTA BNB' && !isShiftRef(t) && (!snapLocal || (t.date ?? '').slice(0, 10) >= snapLocal.slice(0, 10)))
      .map(t => ({ amount: r2(t.amount), date: (t.date ?? '').slice(0, 10), description: t.description ?? '', caja: t.caja, by: t.profiles?.name ?? '—', resId: t.reservation_id ?? '' }));

    const pending = bnbIngresosRows.map(r => ({
      ...r, amount: r2(r.monto), isoDate: toIsoDate(r.fecha),
      status: 'missing' as 'ok' | 'date_diff' | 'combined' | 'missing', sysDate: '', sysBy: '', hint: '', combo: '',
    }));

    // Huéspedes alojados en el rango de fechas de los créditos (para cruzar por nombre del pagador)
    type ResLite = { id: string; room_id: string; guest_id?: string | null; guest_name: string; check_in: string; check_out: string; additional_guests?: { name?: string }[] | null };
    let reservas: ResLite[] = [];
    if (pending.length) {
      const dates = pending.map(r => r.isoDate).filter(Boolean).sort();
      const minD = new Date(dates[0]); minD.setDate(minD.getDate() - 7);
      const maxD = new Date(dates[dates.length - 1]); maxD.setDate(maxD.getDate() + 4);
      const { data } = await supabase.from('reservations')
        .select('id, room_id, guest_id, guest_name, check_in, check_out, additional_guests')
        .lte('check_in', maxD.toISOString().slice(0, 10))
        .gte('check_out', minD.toISOString().slice(0, 10));
      reservas = (data ?? []) as ResLite[];
    }
    // Huésped registrado (y su empresa) por guest_id: la reserva puede estar a nombre de la empresa
    const guestNames = new Map<string, string>();
    const guestIds = Array.from(new Set(reservas.map(r => r.guest_id).filter((x): x is string => !!x)));
    if (guestIds.length) {
      const { data: gs } = await supabase.from('guests').select('id, first_name, last_name, company').in('id', guestIds);
      (gs ?? []).forEach((g: { id: string; first_name: string; last_name: string | null; company: string | null }) =>
        guestNames.set(g.id, [g.first_name, g.last_name ?? '', g.company ?? ''].join(' ')));
    }
    const resTokens = new Map<string, string[]>(reservas.map(r => [
      r.id, tokens([r.guest_name, guestNames.get(r.guest_id ?? '') ?? '', ...((r.additional_guests ?? []).map(g => g?.name ?? ''))].join(' ')),
    ]));
    // Reservas cuyo huésped coincide con el nombre del pagador y que estaban alojadas cerca de la fecha del pago
    const groupFor = (payer: string, isoDate: string) => {
      const pt = tokens(payer);
      if (pt.length < 2) return [];
      return reservas.filter(r => shared(pt, resTokens.get(r.id) ?? []) >= 2
        && dayDiff(isoDate, r.check_in) <= 7 + Math.max(0, (new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 86400000)
        && isoDate >= new Date(new Date(r.check_in).getTime() - 7 * 86400000).toISOString().slice(0, 10)
        && isoDate <= new Date(new Date(r.check_out).getTime() + 3 * 86400000).toISOString().slice(0, 10));
    };

    // Pasada 1: mismo monto y misma fecha
    for (const row of pending) {
      const idx = sysPool.findIndex(s => !s.used && s.amount === row.amount && s.date === row.isoDate);
      if (idx !== -1) { sysPool[idx].used = true; row.status = 'ok'; row.sysDate = sysPool[idx].date; row.sysBy = sysPool[idx].by; }
    }
    // Pasada 2: mismo monto, otra fecha
    for (const row of pending) {
      if (row.status !== 'missing') continue;
      const idx = sysPool.findIndex(s => !s.used && s.amount === row.amount);
      if (idx !== -1) { sysPool[idx].used = true; row.status = 'date_diff'; row.sysDate = sysPool[idx].date; row.sysBy = sysPool[idx].by; }
    }

    // Pasada 3: pago combinado (una transferencia que cubre varias habitaciones/registros)
    const findCombo = (cands: typeof sysPool, target: number) => {
      const c = cands.slice(0, 24);
      const n = c.length;
      for (let size = 2; size <= 5; size++) {
        const pick = (start: number, left: number, sum: number, acc: number[]): number[] | null => {
          if (left === 0) return Math.abs(sum - target) < 0.01 ? acc : null;
          for (let i = start; i <= n - left; i++) {
            if (sum + c[i].amount > target + 0.01) continue;
            const r = pick(i + 1, left - 1, sum + c[i].amount, [...acc, i]);
            if (r) return r;
          }
          return null;
        };
        const found = pick(0, size, 0, []);
        if (found) return found.map(i => c[i]);
      }
      return null;
    };
    for (const row of pending) {
      if (row.status !== 'missing') continue;
      const group = groupFor(row.payer, row.isoDate);
      const groupIds = new Set(group.map(g => g.id));
      const byGroup = sysPool.filter(s => !s.used && groupIds.has(s.resId));
      let combo = byGroup.length >= 2 ? findCombo(byGroup, row.amount) : null;
      let confident = !!combo;
      if (!combo) {
        const near = sysPool.filter(s => !s.used && dayDiff(s.date, row.isoDate) <= 2 && s.amount < row.amount);
        combo = near.length >= 2 ? findCombo(near, row.amount) : null;
      }
      if (combo) {
        combo.forEach(c => { c.used = true; });
        row.status = 'combined';
        row.sysBy = Array.from(new Set(combo.map(c => c.by))).join(', ');
        row.combo = `${confident ? 'Por nombre del pagador' : 'Por suma'}: ` + combo.map(c => `${c.room || '?'} Bs. ${fmt(c.amount)} (${c.by})`).join(' + ');
      }
    }

    // Pistas para los que siguen sin match
    for (const row of pending) {
      if (row.status !== 'missing') continue;
      const group = groupFor(row.payer, row.isoDate);
      const groupIds = new Set(group.map(g => g.id));
      const rooms = Array.from(new Set(group.map(g => g.room_id))).join(', ');
      const regBnb = sysPool.filter(s => !s.used && groupIds.has(s.resId));
      const regOther = otherPool.filter(o => groupIds.has(o.resId));
      if (group.length) {
        const sumB = regBnb.reduce((a, b) => a + b.amount, 0);
        const stays = group.map(g => `${g.room_id}: ${g.guest_name} (${g.check_in} → ${g.check_out})`).join('; ');
        row.hint = `El pagador coincide con el huésped de ${rooms}. Estadía: ${stays}.`
          + (regBnb.length ? ` Hay Bs. ${fmt(sumB)} sin enlazar en BNB para esas habitaciones (faltarían Bs. ${fmt(Math.max(0, row.amount - sumB))}).` : '')
          + (regOther.length ? ` Pagos de esas habitaciones en otra caja: ${regOther.map(o => `${o.caja} Bs. ${fmt(o.amount)}`).join(', ')}.` : '');
        continue;
      }
      const other = otherPool.find(o => Math.abs(o.amount - row.amount) <= 1 && dayDiff(o.date, row.isoDate) <= 2);
      if (other) { row.hint = `Registrado en ${other.caja}: "${other.description}" (Bs. ${fmt(other.amount)}, ${other.date}) por ${other.by}`; continue; }
      const partial = sysPool.find(s => !s.used && s.amount < row.amount && dayDiff(s.date, row.isoDate) <= 1);
      if (partial) row.hint = `¿Registro parcial? "${partial.description}" Bs. ${fmt(partial.amount)} por ${partial.by} (faltarían Bs. ${fmt(row.amount - partial.amount)})`;
    }

    const rows: IngAnalysisRow[] = pending.map(({ amount: _a, isoDate: _i, ...rest }) => rest as IngAnalysisRow);
    const surplus: IngSurplusRow[] = sysPool.filter(s => !s.used).map(s => ({
      id: s.id, date: s.date, time: s.time, description: s.description, amount: s.amount, by: s.by,
    }));
    setBnbIngAnalysis({ rows, surplus });
    setBnbIngModalOpen(true);
  }

  function handleBnbVerifyFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBnbIngresosError(''); setBnbIngresosTotal(null); setBnbIngresosRows([]); setBnbShowDiff(false);
    setBnbEgresosError('');  setBnbEgresosTotal(null);  setBnbEgresosRows([]);  setBnbEgrAnalysis(null);
    setBnbLastDate(null);
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const ab = ev.target!.result as ArrayBuffer;
        const wb = XLSX.read(ab, { type: 'array', cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, dateNF: 'DD/MM/YYYY' }) as unknown[][];
        let headerIdx = 0;
        for (let i = 0; i < Math.min(6, raw.length); i++) {
          if ((raw[i]?.filter(c => String(c ?? '').trim()).length ?? 0) > 3) { headerIdx = i; break; }
        }
        const headers    = (raw[headerIdx] ?? []).map(c => String(c ?? '').toLowerCase().trim());
        const creditoCol = headers.findIndex(h => h.includes('credito') || h.includes('crédito') || h.includes('abono'));
        const debitoCol  = headers.findIndex(h => h.includes('debito')  || h.includes('débito')  || h.includes('cargo'));
        const fechaCol   = headers.findIndex(h => h.includes('fecha'));
        const horaCol    = headers.findIndex(h => h.includes('hora'));
        const detalleCol = headers.findIndex(h => h.includes('detalle') || h.includes('descripcion') || h.includes('descripción') || h.includes('concepto'));
        const adicionalColFound = headers.findIndex(h => h.includes('adicional') || h.includes('dato') || h.includes('ordenante') || h.includes('origen') || h.includes('nombre'));
        const adicionalCol = adicionalColFound >= 0 ? adicionalColFound : 10;

        if (creditoCol < 0 && debitoCol < 0) { setBnbIngresosError('No se encontraron columnas de crédito/débito en el archivo.'); return; }

        let totalCred = 0;
        const credRows: BnbCreditRow[] = [];
        // Collect ALL debit entries including negatives (reversals)
        const rawDebits: BnbDebitRow[] = [];
        for (let i = headerIdx + 1; i < raw.length; i++) {
          const row = raw[i] as unknown[];
          if (!row) continue;
          const fecha   = fechaCol   >= 0 ? String(row[fechaCol]   ?? '') : '';
          const hora    = horaCol    >= 0 ? String(row[horaCol]    ?? '') : '';
          const detalle = detalleCol >= 0 ? String(row[detalleCol] ?? '') : '';
          if (creditoCol >= 0) {
            const val = parseFloat(String(row[creditoCol] ?? '').replace(/,/g, '').trim());
            if (!isNaN(val) && val > 0) {
              totalCred += val;
              // Texto adicional del banco (suele traer el nombre de quien pagó); si no, todo el texto de la fila
              const extraCell = String(row[adicionalCol] ?? '').trim();
              const extra = extraCell || row.map(c => String(c ?? '').trim()).filter(c => c && isNaN(Number(c.replace(/,/g, '')))).join(' | ');
              // Formato del BNB: "Cuenta Origen: 123. Nombre Originante: APELLIDO NOMBRE. Banco: X. Dato Adicional: Y"
              // Variantes: "Nombre Originante: X. Banco: …"  /  "Nombre: BARRIGA C.SERGIO" (móvil, sin más campos, con puntos dentro del nombre)
              const payerMatch = extra.match(/Nombre(?:\s+(?:Originante|Ordenante))?[:\s]+(.+?)(?:\.\s*(?:Banco|Dato|Cuenta|Glosa)\b|\s*\|\s*|$)/i)
                ?? extra.match(/(?:Ordenante|Remitente)[:\s]+(.+?)(?:\.\s*(?:Banco|Dato|Cuenta)\b|$)/i);
              credRows.push({ fecha, hora, detalle, monto: val, payer: payerMatch ? payerMatch[1].trim() : '', extra });
            }
          }
          if (debitoCol >= 0) {
            const val = parseFloat(String(row[debitoCol] ?? '').replace(/,/g, '').trim());
            if (!isNaN(val) && val !== 0) rawDebits.push({ fecha, hora, detalle, monto: val });
          }
        }

        // Net out reversals: for each negative entry (-X), cancel one matching positive (+X)
        const usedRaw = new Set<number>();
        for (let i = 0; i < rawDebits.length; i++) {
          if (usedRaw.has(i) || rawDebits[i].monto >= 0) continue;
          const revAmt = Math.round(-rawDebits[i].monto * 100) / 100;
          const posIdx = rawDebits.findIndex((r, j) =>
            !usedRaw.has(j) && j !== i && Math.round(r.monto * 100) / 100 === revAmt
          );
          if (posIdx !== -1) { usedRaw.add(i); usedRaw.add(posIdx); }
        }
        let debRows: BnbDebitRow[] = rawDebits.filter((_, i) => !usedRaw.has(i) && rawDebits[i].monto > 0);

        // Última fecha que trae el extracto (el BNB entrega hasta el día anterior)
        const allBankDates = [...credRows.map(r => toIsoDate(r.fecha)), ...rawDebits.map(r => toIsoDate(r.fecha))].filter(Boolean).sort();
        setBnbLastDate(allBankDates.length ? allBankDates[allBankDates.length - 1] : null);

        // Si hay cuadre fijado, ignorar todo lo anterior (ya está auditado)
        const snapLocal = tabSnapshot ? toLocalTs(tabSnapshot.created_at) : null;
        let credFinal = credRows;
        if (snapLocal) {
          credFinal = credRows.filter(r => bankRowTs(r.fecha, r.hora) >= snapLocal);
          debRows   = debRows.filter(r => bankRowTs(r.fecha, r.hora) >= snapLocal);
          totalCred = credFinal.reduce((s, r) => s + r.monto, 0);
        }
        const totalDeb = debRows.reduce((s, r) => s + r.monto, 0);

        if (creditoCol >= 0) { setBnbIngresosTotal(Math.round(totalCred * 100) / 100); setBnbIngresosRows(credFinal); }
        if (debitoCol  >= 0) { setBnbEgresosTotal(Math.round(totalDeb * 100) / 100);   setBnbEgresosRows(debRows); }
      } catch { setBnbIngresosError('No se pudo leer el archivo.'); }
    };
    reader.readAsArrayBuffer(file);
  }

  // ── Personal Excel analysis state ──
  interface PersonalRow { fecha: string; detalle: string; monto: number; }
  const [personalModalOpen,  setPersonalModalOpen]  = useState(false);
  const [personalRows,       setPersonalRows]       = useState<PersonalRow[]>([]);
  const [personalError,      setPersonalError]      = useState('');
  const [personalKeyword,    setPersonalKeyword]    = useState('mauri');
  const [personalLoading,    setPersonalLoading]    = useState(false);
  const [personalView,       setPersonalView]       = useState<'months' | 'detail'>('months');
  const [personalExcluded,   setPersonalExcluded]   = useState<Set<number>>(new Set());
  const personalFileRef = useRef<HTMLInputElement>(null);

  function parseOneExcel(ab: ArrayBuffer, keyword: string): PersonalRow[] {
    // cellDates:true converts Excel serial dates to JS Date objects
    const wb = XLSX.read(ab, { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    // raw:false → all cells as formatted strings; dateNF forces DD/MM/YYYY on date cells
    const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, dateNF: 'DD/MM/YYYY' }) as unknown[][];

    // Find header row: first row with >3 non-empty cells
    let headerIdx = 0;
    for (let i = 0; i < Math.min(6, raw.length); i++) {
      if ((raw[i]?.filter(c => String(c ?? '').trim()).length ?? 0) > 3) { headerIdx = i; break; }
    }
    const headers = (raw[headerIdx] ?? []).map(c => String(c ?? '').toLowerCase().trim());
    const debitoCol = headers.findIndex(h => h.includes('debito') || h.includes('débito') || h.includes('cargo'));
    const fechaCol  = headers.findIndex(h => h.includes('fecha'));
    const montoColIdx = debitoCol >= 0 ? debitoCol : 7;
    const fechaColIdx = fechaCol  >= 0 ? fechaCol  : 0;

    const results: PersonalRow[] = [];
    for (let i = headerIdx + 1; i < raw.length; i++) {
      const row = raw[i];
      if (!row || row.length < 2) continue;
      const allText = row.map(c => String(c ?? '')).join('|').toLowerCase();
      if (!allText.includes(keyword)) continue;

      const fecha = String(row[fechaColIdx] ?? '').trim();
      const detalle = row.map(c => String(c ?? '').trim()).filter(v => v.toLowerCase().includes(keyword)).join(' — ')
        || String(row[3] ?? row[2] ?? '').trim();
      const montoRaw = String(row[montoColIdx] ?? '').replace(/,/g, '').trim();
      const monto = parseFloat(montoRaw);
      if (!montoRaw || isNaN(monto) || monto <= 0) continue;
      results.push({ fecha, detalle, monto });
    }
    return results;
  }

  function handlePersonalFile(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    setPersonalError('');
    setPersonalLoading(true);

    const keyword = personalKeyword.trim().toLowerCase() || 'mauri';
    const allResults: PersonalRow[] = [];
    let pending = files.length;

    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = ev => {
        try {
          const rows = parseOneExcel(ev.target!.result as ArrayBuffer, keyword);
          allResults.push(...rows);
        } catch { /* skip bad file */ }
        pending--;
        if (pending === 0) {
          // Sort all rows by date
          allResults.sort((a, b) => a.fecha.localeCompare(b.fecha));
          if (allResults.length === 0) {
            setPersonalError(`No se encontraron filas con "${keyword}" en los archivos.`);
          }
          setPersonalRows(allResults);
          setPersonalExcluded(new Set());
          setPersonalView('months');
          setPersonalModalOpen(true);
          setPersonalLoading(false);
        }
      };
      reader.onerror = () => { pending--; if (pending === 0) setPersonalLoading(false); };
      reader.readAsArrayBuffer(file);
    });
  }

  // Group rows by YYYY-MM → label + total
  function groupByMonth(rows: PersonalRow[]) {
    const map = new Map<string, { label: string; total: number; count: number }>();
    const MONTHS_ES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
    function parseFechaKey(fecha: string): { key: string; label: string } {
      // DD/MM/YYYY  or  D/M/YYYY
      const slashDMY = fecha.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      // YYYY-MM-DD
      const isoYMD   = fecha.match(/^(\d{4})-(\d{2})-(\d{2})/);
      // MM/DD/YYYY (US format fallback)
      const slashMDY = fecha.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);

      let mm = '', yyyy = '';
      if (slashDMY) {
        // BNB Bolivia uses DD/MM/YYYY
        mm   = slashDMY[2].padStart(2,'0');
        yyyy = slashDMY[3];
      } else if (isoYMD) {
        yyyy = isoYMD[1];
        mm   = isoYMD[2];
      } else if (slashMDY) {
        mm   = slashMDY[1].padStart(2,'0');
        yyyy = slashMDY[3];
      } else {
        return { key: 'otros', label: 'Otros' };
      }
      const monthIdx = parseInt(mm, 10) - 1;
      if (monthIdx < 0 || monthIdx > 11) return { key: 'otros', label: 'Otros' };
      return { key: `${yyyy}-${mm}`, label: `${MONTHS_ES[monthIdx]} ${yyyy}` };
    }

    for (const r of rows) {
      const { key, label } = parseFechaKey(r.fecha);
      const prev = map.get(key) ?? { label, total: 0, count: 0 };
      map.set(key, { label, total: prev.total + r.monto, count: prev.count + 1 });
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ key: k, ...v }));
  }

  // ── close modal (always resets keepOpen) ──
  function closeModal() { setModalOpen(false); setKeepOpen(false); }

  // ── open modal (new) ──
  function openNew() {
    const now = new Date();
    setEditingTxId(null);
    setForm({
      ...emptyForm,
      date: now.toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' }),
      time: now.toLocaleTimeString('es-BO', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit', hour12: false }),
      category: '',
    });
    setFormError('');
    setSelectedRoomId('');
    setPaidSoFar(0);
    setOccupiedRooms([]);
    setVitrinaSaleProductId(null);
    setVitrinaSellQty(1);
    setIsTraspaso(false);
    setTraspasoFrom('CAJA MAYOR');
    setTraspasoTo('CAJA CHICA');
    setTraspasoAutoriza('Don Guido');
    setModalOpen(true);
  }

  // ── open modal (edit) ──
  function openEdit(t: Transaction) {
    setEditingTxId(t.id);
    setForm({
      date:        t.date,
      time:        t.time ? t.time.slice(0,5) : '',
      description: t.description || '',
      amount:      String(t.amount),
      type:        t.type,
      category:    t.category,
      caja:        t.caja as CajaType,
      room_id:     t.room_id || '',
      notes:       t.notes || '',
    });
    setFormError('');
    setSelectedRoomId(t.room_id || '');
    setPaidSoFar(0);
    setOccupiedRooms([]);
    setVitrinaSaleProductId(null);
    setVitrinaSellQty(1);
    setModalOpen(true);
  }

  // ── save ──
  async function handleSave() {
    // ── Traspaso de caja ──
    if (isTraspaso) {
      if (!form.amount || parseFloat(form.amount) <= 0) { setFormError('Ingresa un monto válido.'); return; }
      if (traspasoFrom === traspasoTo) { setFormError('Origen y destino no pueden ser iguales.'); return; }
      setSaving(true); setFormError('');
      const amt = parseFloat(form.amount);
      const dateVal = form.date || new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
      const autDesc = traspasoAutoriza ? ` Aut. ${traspasoAutoriza}` : '';
      const descFrom = form.description?.trim()
        ? `${form.description} - ${CAJA_LABEL[traspasoTo]}${autDesc}`
        : `Traspaso a ${CAJA_LABEL[traspasoTo]}${autDesc}`;
      const descTo = form.description?.trim()
        ? `${form.description} - desde ${CAJA_LABEL[traspasoFrom]}${autDesc}`
        : `Traspaso desde ${CAJA_LABEL[traspasoFrom]}${autDesc}`;
      const { error } = await supabase.from('transactions').insert([
        { date: dateVal, time: form.time||null, type: 'egreso',  amount: amt, category: 'TRASPASO DE CAJA', caja: traspasoFrom, description: descFrom, responsible_id: profile?.id ?? null },
        { date: dateVal, time: form.time||null, type: 'ingreso', amount: amt, category: 'TRASPASO DE CAJA', caja: traspasoTo,   description: descTo,   responsible_id: profile?.id ?? null },
      ]);
      setSaving(false);
      if (error) { setFormError('Error: ' + error.message); return; }
      await logActivity(profile?.id, profile?.name, 'Traspaso de caja', 'transaction', undefined, `Bs. ${amt} de ${CAJA_LABEL[traspasoFrom]} → ${CAJA_LABEL[traspasoTo]}`);
      if (keepOpen) {
        setForm(f => ({ ...emptyForm, date: f.date, time: f.time, caja: f.caja, type: f.type }));
        setFormError('');
      } else {
        closeModal();
      }
      fetchData();
      return;
    }

    if (!form.amount || parseFloat(form.amount) <= 0) { setFormError('Ingresa un monto válido.'); return; }
    if (!form.category) { setFormError('Selecciona una categoría.'); return; }

    setSaving(true);
    setFormError('');

    const payload = {
      date:        form.date || new Date().toISOString().split('T')[0],
      time:        form.time || null,
      description: form.description || null,
      amount:      parseFloat(form.amount),
      type:        form.type,
      category:    form.category,
      caja:        form.caja,
      room_id:     form.room_id || null,
      notes:       form.notes || null,
    };

    let error;
    if (editingTxId) {
      ({ error } = await supabase.from('transactions').update(payload).eq('id', editingTxId));
    } else {
      ({ error } = await supabase.from('transactions').insert({ ...payload, responsible_id: profile?.id ?? null }));
    }

    setSaving(false);
    if (error) { setFormError('Error: ' + error.message); return; }

    // If vitrina sale (new only), decrement product stock
    if (!editingTxId && form.category === 'H03-VENTA DE VITRINAS' && vitrinaSaleProductId) {
      const { data: prod } = await supabase
        .from('vitrina_products').select('quantity').eq('id', vitrinaSaleProductId).single();
      if (prod) {
        await supabase.from('vitrina_products')
          .update({ quantity: Math.max(0, prod.quantity - vitrinaSellQty), updated_at: new Date().toISOString() })
          .eq('id', vitrinaSaleProductId);
      }
      setVitrinaSaleProductId(null);
      setVitrinaSellQty(1);
    }

    const logAction = editingTxId
      ? (form.type === 'ingreso' ? 'Ingreso editado' : 'Egreso editado')
      : (form.type === 'ingreso' ? 'Ingreso registrado' : 'Egreso registrado');
    logActivity(profile?.id, profile?.name, logAction, 'transaction', editingTxId ?? undefined, `${form.category} — Bs. ${form.amount} (${form.caja})`);
    setEditingTxId(null);
    if (keepOpen && !editingTxId) {
      // Reset form but keep date, time, caja and type so the user can add another quickly
      setForm(f => ({ ...emptyForm, date: f.date, time: f.time, caja: f.caja, type: f.type }));
      setFormError('');
      setSelectedRoomId('');
      setPaidSoFar(0);
      setOccupiedRooms([]);
      setVitrinaSaleProductId(null);
      setVitrinaSellQty(1);
    } else {
      closeModal();
    }
    fetchData();
    // refresh running balances
    const { data: allTx } = await supabase.from('transactions').select('type, amount, caja');
    if (allTx) {
      const totals: Record<CajaType, number> = { 'CAJA MAYOR': 0, 'CAJA CHICA': 0, 'CUENTA BNB': 0, 'TARJETA': 0 };
      for (const t of allTx) {
        if (!(t.caja in totals)) continue;
        totals[t.caja as CajaType] += t.type === 'ingreso' ? t.amount : -t.amount;
      }
      setBalances(totals);
    }
  }

  // ── month nav ──
  function prevMonth() {
    if (month === 0) { setMonth(11); setYear(y => y - 1); }
    else setMonth(m => m - 1);
  }
  function nextMonth() {
    if (month === 11) { setMonth(0); setYear(y => y + 1); }
    else setMonth(m => m + 1);
  }

  /** 1.234,56 — miles con punto, decimales con coma */
  const fmt = (n: number): string => {
    const [int, dec] = Math.abs(n).toFixed(2).split('.');
    return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + dec;
  };
  const fmtAmount = (n: number) => `Bs. ${fmt(n)}`;
  // Saldo de la tarjeta: en BNB Mauri con cuadre fijado usa el saldo corrido desde el cuadre
  const cardBalance = (() => {
    if (activeTab === 'bnb' && tabSnapshot) {
      const vals = Object.values(balanceMap);
      if (vals.length) return vals[vals.length - 1];
    }
    return balance;
  })();

  return (
    <div className="space-y-5">
      {/* Sentinel: 0-height marker; when it scrolls above the viewport, the header block "sticks" */}
      <div ref={sentinelRef} />
      {/* Spacer to preserve layout height while the header block is position:fixed */}
      {isStuck && stickyRect && <div style={{ height: stickyRect.height }} />}

      {/* ── Header block: title/nav, tabs, balance — pinned via JS once scrolled to top ── */}
      <div
        ref={stickyRef}
        style={isStuck && stickyRect ? { position: 'fixed', top: 0, left: stickyRect.left, width: stickyRect.width, zIndex: 30 } : undefined}
        className="bg-gray-50 pb-3 space-y-3"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base sm:text-xl font-bold text-gray-900 shrink-0">Ingresos & Egresos</h1>
          <div className="flex items-center gap-1 sm:gap-2">
            <button data-testid="btn-prev-month" onClick={prevMonth} className="p-1.5 sm:p-2 rounded-lg border border-gray-200 hover:bg-gray-100 text-gray-600">‹</button>
            <span className="text-xs sm:text-sm font-semibold text-gray-700 w-24 sm:w-36 text-center">{MONTH_NAMES[month]} {year}</span>
            <button data-testid="btn-next-month" onClick={nextMonth} className="p-1.5 sm:p-2 rounded-lg border border-gray-200 hover:bg-gray-100 text-gray-600">›</button>
            <button
              data-testid="btn-add-transaction"
              onClick={openNew}
              className="flex items-center gap-1 ml-1 sm:ml-2 bg-amber-400 hover:bg-amber-300 text-gray-900 font-semibold px-2 sm:px-4 py-1.5 sm:py-2 rounded-lg text-xs sm:text-sm transition-colors"
            >
              <Plus size={14} />
              <span className="hidden sm:inline">Nuevo</span>
            </button>
          </div>
        </div>

        {/* ── Tabs ── */}
        <div className="flex items-center border-b-2 border-gray-200 overflow-x-auto scrollbar-none">
          {([
            ...(canSeeAllTab ? [{ id: 'all' as Tab, emoji: '📊', label: `${MONTH_NAMES[month]} ${year}` }] : []),
            { id: 'mayor' as Tab, emoji: '💵', label: 'Caja Mayor' },
            { id: 'chica' as Tab, emoji: '🪙', label: 'Caja Chica' },
            ...(isOwner ? [{ id: 'bnb_eg' as Tab, emoji: '💳', label: 'Egresos BNB' }] : []),
            ...(isOwner ? [
              { id: 'bnb' as Tab, emoji: '🏦', label: 'BNB Mauri' },
              { id: 'bnb_personal' as Tab, emoji: '👥', label: 'Personal BNB' },
            ] : []),
          ]).map(({ id, emoji, label }) => (
            <button
              key={id}
              onClick={() => { setActiveTab(id); setFilterCaja('all'); }}
              className={`flex items-center gap-1 sm:gap-1.5 px-3 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold border-b-2 -mb-0.5 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === id
                  ? 'border-amber-400 text-gray-900'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              {emoji} {label}
            </button>
          ))}
        </div>

        {/* Summary cards — only on "Todos" tab, owner only */}
        {activeTab === 'all' && isOwner && (
          <div className="grid grid-cols-3 gap-4">
            <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <TrendingUp size={16} className="text-green-500" />
                <span className="text-xs font-semibold uppercase text-gray-500 tracking-wider">Ingresos</span>
              </div>
              <p className="text-2xl font-bold text-green-600">{fmtAmount(totalIncome)}</p>
            </div>
            <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <TrendingDown size={16} className="text-red-500" />
                <span className="text-xs font-semibold uppercase text-gray-500 tracking-wider">Egresos</span>
              </div>
              <p className="text-2xl font-bold text-red-500">{fmtAmount(totalExpense)}</p>
            </div>
            <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <DollarSign size={16} className="text-amber-500" />
                <span className="text-xs font-semibold uppercase text-gray-500 tracking-wider">Balance</span>
              </div>
              <p className={`text-2xl font-bold ${balance >= 0 ? 'text-gray-900' : 'text-red-500'}`}>
                {fmtAmount(balance)}
              </p>
            </div>
          </div>
        )}

        {/* Per-caja monthly balances — only on "Todos" tab, owner only */}
        {activeTab === 'all' && isOwner && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {CAJAS.map(caja => {
              const bal = monthBalances[caja];
              const isPos = bal >= 0;
              const emoji = caja === 'CAJA MAYOR' ? '💵' : caja === 'CAJA CHICA' ? '🪙' : caja === 'CUENTA BNB' ? '📱' : '💳';
              return (
                <div key={caja} className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-base">{emoji}</span>
                    <span className="text-xs font-semibold uppercase text-gray-500 tracking-wider">{CAJA_LABEL[caja]}</span>
                  </div>
                  <p className={`text-xl font-bold ${isPos ? 'text-gray-900' : 'text-red-500'}`}>
                    {fmtAmount(bal)}
                  </p>
                  <p className="text-[11px] text-gray-400 mt-1">Balance del mes</p>
                </div>
              );
            })}
          </div>
        )}

        {/* BNB Import button — only on BNB Mauri tab */}
        {activeTab === 'bnb' && (
          <div className="flex justify-end items-center gap-3 flex-wrap">
            <input ref={bnbFileRef} type="file" accept=".xls,.xlsx" className="hidden" onChange={handleBnbFile} />
            <input ref={bnbEgresosRef} type="file" accept=".xls,.xlsx" className="hidden" onChange={handleBnbVerifyFile} />
            {bnbError && <p className="text-red-500 text-xs self-center">{bnbError}</p>}
            {/* Saldo inicial — auto-detectado o manual */}
            {(() => {
              const prevMonthName = new Date(year, month - 1, 1)
                .toLocaleString('es-ES', { month: 'long' });
              const prevLabel = prevMonthName.charAt(0).toUpperCase() + prevMonthName.slice(1);
              const isAuto = !bnbSaldoManual && bnbSaldoInicial !== '';
              return (
                <div className="flex items-center gap-1.5">
                  <label className="text-xs text-gray-500 font-semibold whitespace-nowrap">Saldo {prevLabel.toLowerCase()}:</label>
                  <div className="relative flex items-center">
                    <input type="number" min="0" step="0.01" value={bnbSaldoInicial}
                      onChange={e => { setBnbSaldoInicial(e.target.value); setBnbSaldoManual(true); }}
                      placeholder="0.00"
                      className={`w-28 border rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:border-emerald-400 ${isAuto ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-gray-200'}`} />
                    {isAuto && (
                      <span title="Auto-detectado del sistema" className="absolute -top-1.5 -right-1.5 bg-emerald-500 text-white text-[8px] font-bold rounded-full px-1 leading-tight">auto</span>
                    )}
                  </div>
                  {bnbSaldoManual && (
                    <button onClick={() => setBnbSaldoManual(false)} title="Restaurar valor del sistema" className="text-[10px] text-gray-400 hover:text-emerald-600">↺</button>
                  )}
                </div>
              );
            })()}
            {/* Ingresos verification result */}
            {bnbIngresosTotal !== null && (() => {
              // Con cuadre fijado: se compara solo lo posterior al cuadre, partiendo del saldo del cuadre
              const snapLocal  = tabSnapshot ? toLocalTs(tabSnapshot.created_at) : null;
              const afterSnap  = (t: { date: string; time?: string | null }) =>
                (!snapLocal || `${t.date}T${(t.time ?? '').slice(0, 5) || '00:00'}` >= snapLocal)
                && (!bnbLastDate || (t.date ?? '').slice(0, 10) <= bnbLastDate);
              const sysIngresosAfter = filtered.filter(t => t.type === 'ingreso' && afterSnap(t));
              const saldo     = snapLocal ? tabSnapshot!.amount : (parseFloat(bnbSaldoInicial) || 0);
              const bancoTotal = Math.round((bnbIngresosTotal + saldo) * 100) / 100;
              const sistTotal  = snapLocal
                ? Math.round((tabSnapshot!.amount + sysIngresosAfter.reduce((s, t) => s + t.amount, 0)) * 100) / 100
                : Math.round(totalIncome * 100) / 100;
              const diff       = Math.round((bancoTotal - sistTotal) * 100) / 100;
              const matches    = Math.abs(diff) < 0.01;

              // Cross-reference: for each Excel credit row, check if a system ingreso with same amount exists
              const systemAmounts = sysIngresosAfter
                .map(t => Math.round(t.amount * 100) / 100);
              const unmatched = bnbIngresosRows.filter(r => {
                const idx = systemAmounts.indexOf(Math.round(r.monto * 100) / 100);
                if (idx !== -1) { systemAmounts.splice(idx, 1); return false; }
                return true;
              });

              return (
                <div className="flex flex-col gap-2 w-full">
                  <div className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-xs border ${matches ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-300 text-amber-800'}`}>
                    {/* Bank side */}
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold opacity-70">🏦 Banco real{bnbLastDate ? ` (hasta ${bnbLastDate.slice(8, 10)}/${bnbLastDate.slice(5, 7)})` : ''}:</span>
                      {saldo > 0 && snapLocal && <><span className="text-[10px] opacity-60">cuadre {new Date(tabSnapshot!.created_at).toLocaleString('es-BO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} {fmt(saldo)} + créd {fmt(bnbIngresosTotal)}</span><span className="opacity-40">=</span></>}
                      {saldo > 0 && !snapLocal && <><span className="text-[10px] opacity-60">saldo {new Date(year, month - 1, 1).toLocaleString('es-ES', { month: 'short' })} {fmt(saldo)} + créd {fmt(bnbIngresosTotal)}</span><span className="opacity-40">=</span></>}
                      <span className={`text-sm font-bold ${matches ? 'text-emerald-800' : 'text-amber-900'}`}>Bs. {fmt(bancoTotal)}</span>
                    </div>
                    <span className="opacity-30">|</span>
                    {/* System side */}
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold opacity-70">📋 Sistema:</span>
                      <span className={`text-sm font-bold ${matches ? 'text-emerald-800' : 'text-amber-900'}`}>Bs. {fmt(sistTotal)}</span>
                    </div>
                    {/* Difference */}
                    {!matches && (
                      <>
                        <span className="opacity-30">|</span>
                        <span className="font-bold text-red-600">⚠️ Diferencia: Bs. {fmt(Math.abs(diff))} {diff > 0 ? '(banco +)' : '(sistema +)'}</span>
                        {unmatched.length > 0 && (
                          <button onClick={() => setBnbShowDiff(v => !v)} className="text-amber-700 underline text-[10px] hover:text-amber-900">
                            {bnbShowDiff ? 'ocultar' : `ver posibles causas (${unmatched.length})`}
                          </button>
                        )}
                        {diff > 0.01 && diff <= 100 && (
                          <button
                            onClick={() => setBnbQuickAdj({
                              amount: Math.round(diff * 100) / 100,
                              date: bnbLastDate ?? new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' }),
                              saving: false,
                            })}
                            className="bg-emerald-600 text-white rounded-lg px-2.5 py-1 text-[11px] font-semibold hover:bg-emerald-700 transition-colors whitespace-nowrap"
                          >⚡ Ajustar Bs. {fmt(diff)}</button>
                        )}
                      </>
                    )}
                    {matches && <span className="text-emerald-600 font-bold">✓ Cuadra</span>}
                    <button onClick={computeIngAnalysis} className="ml-2 text-[10px] underline text-blue-600 hover:text-blue-800 whitespace-nowrap">ver detalle</button>
                    <button onClick={() => { setBnbIngresosTotal(null); setBnbIngresosRows([]); setBnbShowDiff(false); }} className="ml-auto opacity-40 hover:opacity-70"><X size={13} /></button>
                  </div>
                  {/* Unmatched cross-reference panel */}
                  {bnbShowDiff && unmatched.length > 0 && (
                    <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-xs text-red-800">
                      <p className="font-semibold mb-1.5">Créditos del banco sin registro en el sistema:</p>
                      <div className="flex flex-col gap-1">
                        {unmatched.map((r, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <span className="text-red-400 font-mono">{r.fecha}</span>
                            <span className="flex-1 truncate">{r.detalle || '—'}</span>
                            <span className="font-bold text-red-700">Bs. {fmt(r.monto)}</span>
                          </div>
                        ))}
                      </div>

                      {/* Adjustment suggestion */}
                      {diff > 0.01 && !bnbAdjForm && (
                        <div className="mt-2.5 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                          <span className="flex-1 text-amber-800">La diferencia es <strong>Bs. {fmt(diff)}</strong>. Registrar un ingreso de ajuste por ese monto para cuadrar.</span>
                          <button
                            onClick={() => setBnbAdjForm({ open: true, desc: 'Ajuste BNB — no registrado por recepción', cat: INCOME_CATEGORIES[0] ?? '', saving: false })}
                            className="shrink-0 bg-emerald-600 text-white rounded-lg px-3 py-1 text-[11px] font-semibold hover:bg-emerald-700 transition-colors"
                          >Aceptar</button>
                        </div>
                      )}

                      {/* Inline adjustment form */}
                      {bnbAdjForm && (
                        <div className="mt-2 flex flex-col gap-1.5 bg-white border border-emerald-200 rounded-lg px-2.5 py-2">
                          <div className="flex items-center gap-1.5">
                            <label className="text-[10px] text-gray-500 w-16 shrink-0">Descripción</label>
                            <input
                              className="flex-1 border border-gray-200 rounded px-1.5 py-0.5 text-[11px] text-gray-800 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                              value={bnbAdjForm.desc}
                              onChange={e => setBnbAdjForm(f => f ? { ...f, desc: e.target.value } : f)}
                              disabled={bnbAdjForm.saving}
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <label className="text-[10px] text-gray-500 w-16 shrink-0">Categoría</label>
                            <select
                              className="flex-1 border border-gray-200 rounded px-1.5 py-0.5 text-[11px] text-gray-800 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                              value={bnbAdjForm.cat}
                              onChange={e => setBnbAdjForm(f => f ? { ...f, cat: e.target.value } : f)}
                              disabled={bnbAdjForm.saving}
                            >
                              {INCOME_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] text-gray-400">
                              Bs. {fmt(diff)} · {bnbLastDate ?? new Date(year, month + 1, 0).toISOString().split('T')[0]}
                            </span>
                            <div className="flex items-center gap-2">
                              <button onClick={() => setBnbAdjForm(null)} disabled={bnbAdjForm.saving} className="text-[10px] text-gray-400 hover:text-gray-600">Cancelar</button>
                              <button
                                disabled={bnbAdjForm.saving || !bnbAdjForm.cat}
                                onClick={async () => {
                                  setBnbAdjForm(f => f ? { ...f, saving: true } : f);
                                  // Last day of selected month
                                  const lastDay = bnbLastDate ?? new Date(year, month + 1, 0).toISOString().split('T')[0];
                                  const payload = {
                                    date:           lastDay,
                                    time:           null,
                                    type:           'ingreso' as const,
                                    amount:         Math.round(diff * 100) / 100,
                                    category:       bnbAdjForm.cat,
                                    caja:           'CUENTA BNB',
                                    description:    bnbAdjForm.desc.trim() || null,
                                    responsible_id: profile?.id ?? null,
                                    notes:          null,
                                    room_id:        null,
                                  };
                                  const { data, error } = await supabase
                                    .from('transactions').insert(payload).select().single();
                                  if (error) {
                                    alert('Error: ' + error.message);
                                    setBnbAdjForm(f => f ? { ...f, saving: false } : f);
                                    return;
                                  }
                                  if (data) setTransactions(prev => [data, ...prev]);
                                  setBnbAdjForm(null);
                                }}
                                className="bg-emerald-600 text-white rounded-lg px-3 py-1 text-[11px] font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                              >
                                {bnbAdjForm.saving ? 'Guardando…' : 'Guardar ingreso'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
            {(bnbIngresosError || bnbEgresosError) && <p className="text-red-500 text-xs self-center">{bnbIngresosError || bnbEgresosError}</p>}
            {bnbEgresosTotal !== null && (() => {
              const snapLocalE = tabSnapshot ? toLocalTs(tabSnapshot.created_at) : null;
              const sistTotal = snapLocalE
                ? Math.round(transactions
                    .filter(t => t.type === 'egreso' && t.caja === 'CUENTA BNB'
                      && `${t.date}T${(t.time ?? '').slice(0, 5) || '00:00'}` >= snapLocalE
                      && (!bnbLastDate || (t.date ?? '').slice(0, 10) <= bnbLastDate))
                    .reduce((s, t) => s + t.amount, 0) * 100) / 100
                : Math.round(totalExpense * 100) / 100;
              const diff      = Math.round((bnbEgresosTotal - sistTotal) * 100) / 100;
              const matches   = Math.abs(diff) < 0.01;
              return (
                <div className="flex flex-col gap-2 w-full">
                  <div className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-xs border ${matches ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-300 text-amber-800'}`}>
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold opacity-70">🏦 Banco (egresos):</span>
                      <span className={`text-sm font-bold ${matches ? 'text-emerald-800' : 'text-amber-900'}`}>Bs. {fmt(bnbEgresosTotal)}</span>
                    </div>
                    <span className="opacity-30">|</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold opacity-70">📋 Sistema:</span>
                      <span className={`text-sm font-bold ${matches ? 'text-emerald-800' : 'text-amber-900'}`}>Bs. {fmt(sistTotal)}</span>
                    </div>
                    {!matches && (
                      <>
                        <span className="opacity-30">|</span>
                        <span className="font-bold text-red-600">⚠️ Diferencia: Bs. {fmt(Math.abs(diff))} {diff > 0 ? '(banco +)' : '(sistema +)'}</span>
                      </>
                    )}
                    {matches && <span className="text-emerald-600 font-bold">✓ Cuadra</span>}
                    <button onClick={computeEgrAnalysis} className="ml-2 text-[10px] underline text-blue-600 hover:text-blue-800 whitespace-nowrap">ver detalle</button>
                    <button onClick={() => { setBnbEgresosTotal(null); setBnbEgresosRows([]); setBnbEgrAnalysis(null); }} className="ml-auto opacity-40 hover:opacity-70"><X size={13} /></button>
                  </div>
                </div>
              );
            })()}
            <button
              onClick={() => { setBnbIngresosError(''); setBnbEgresosError(''); setBnbIngresosTotal(null); setBnbEgresosTotal(null); bnbEgresosRef.current?.click(); }}
              className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl shadow transition-colors"
            >
              <Upload size={15} />
              🏦 Verificar banco
            </button>
            <button
              onClick={() => {
                setBnbError('');
                if (bnbRows.length > 0) {
                  // Pending rows from previous session — open modal directly
                  setBnbModalOpen(true);
                } else {
                  bnbFileRef.current?.click();
                }
              }}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white rounded-xl shadow transition-colors ${bnbRows.length > 0 ? 'bg-orange-500 hover:bg-orange-400' : 'bg-blue-600 hover:bg-blue-500'}`}
            >
              <Upload size={15} />
              {bnbRows.length > 0 ? `Pendientes (${bnbRows.length})` : 'Importar Excel QR'}
            </button>
          </div>
        )}

        {/* ── Cuadre / Snapshot (owner only, BNB Mauri tab only) ── */}
        {isOwner && activeTab === 'bnb' && (
          <div className="flex items-center gap-2 flex-wrap">
            {tabSnapshot ? (
              <>
                <div className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5">
                  <span className="text-emerald-600 text-sm">✓</span>
                  <span className="text-xs font-semibold text-emerald-700">Cuadre:</span>
                  <span className="text-xs font-bold text-emerald-800">
                    Bs. {fmt(tabSnapshot.amount)}
                  </span>
                  <span className="text-[10px] text-emerald-500">
                    {new Date(tabSnapshot.created_at).toLocaleString('es-BO', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })}
                  </span>
                  {tabSnapshot.created_by && (
                    <span className="text-[10px] text-emerald-400">· {tabSnapshot.created_by}</span>
                  )}
                </div>
                <button
                  onClick={() => deleteSnapshot(tabSnapshot.id)}
                  title="Eliminar cuadre"
                  className="text-xs text-gray-400 hover:text-red-500 transition-colors px-1"
                >✕</button>
                <button
                  onClick={saveSnapshot}
                  disabled={savingSnapshot}
                  className="text-xs text-emerald-700 hover:text-emerald-500 font-semibold border border-emerald-300 rounded-lg px-2 py-1 transition-colors"
                >
                  🔄 Actualizar cuadre
                </button>
              </>
            ) : (
              <button
                onClick={saveSnapshot}
                disabled={savingSnapshot}
                className="flex items-center gap-2 px-3 py-1.5 text-sm font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-xl transition-colors"
              >
                {savingSnapshot ? '...' : '🔒 Fijar cuadre'}
              </button>
            )}
          </div>
        )}

        {/* Personal Excel analysis — only on Personal BNB tab */}
        {activeTab === 'bnb_personal' && (
          <div className="flex justify-end items-center gap-3">
            <input ref={personalFileRef} type="file" accept=".xls,.xlsx" multiple className="hidden" onChange={handlePersonalFile} />
            {personalError && <p className="text-red-500 text-xs">{personalError}</p>}
            <button
              onClick={() => { setPersonalError(''); personalFileRef.current?.click(); }}
              disabled={personalLoading}
              className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white rounded-xl shadow transition-colors"
            >
              <Upload size={15} />
              {personalLoading ? 'Procesando...' : 'Analizar Excel personal'}
            </button>
          </div>
        )}

        {/* Balance card — owner sees all tabs; others only see their active caja */}
        {(isOwner || activeTab !== 'all') && (
          <div className="flex justify-center">
            <div className="bg-white rounded-2xl px-4 sm:px-12 py-4 sm:py-5 border border-gray-100 shadow-sm text-center w-full max-w-md">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400 mb-2">
                {activeTab === 'bnb' ? `BNB Mauri · ${MONTH_NAMES[month]} ${year}` : activeTab === 'bnb_eg' ? `Egresos BNB · ${MONTH_NAMES[month]} ${year}` : activeTab === 'bnb_personal' ? `Personal BNB · ${MONTH_NAMES[month]} ${year}` : `Balance ${MONTH_NAMES[month]} ${year}`}
              </p>
              <p className={`text-3xl sm:text-5xl font-bold tracking-tight ${cardBalance >= 0 ? 'text-gray-900' : 'text-red-500'}`}>
                {cardBalance < 0 && '−'}Bs. {fmt(Math.abs(cardBalance))}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Filters + Table — hidden on 'all' (resumen) tab */}
      {activeTab !== 'all' && <>
      <div className="flex flex-wrap gap-3 bg-white rounded-xl p-4 border border-gray-100 shadow-sm">
        <div className="flex items-center gap-2">
          <Filter size={14} className="text-gray-400" />
          <span className="text-sm text-gray-500 font-medium">Filtros:</span>
        </div>
        <CustomSelect size="sm" value={filterType} onChange={v => setFilterType(v as any)}
          options={[{ value:'all', label:'Todos' },{ value:'ingreso', label:'Ingresos' },{ value:'egreso', label:'Egresos' }]}
          placeholder="Todos" />
        <CustomSelect size="sm" value={filterCaja} onChange={v => setFilterCaja(v as any)}
          options={[{ value:'all', label:'Todas las cajas' }, ...CAJAS.map(c => ({ value: c, label: CAJA_LABEL[c] }))]}
          placeholder="Todas las cajas" />
        <CustomSelect size="sm" value={filterCat} onChange={v => { setFilterCat(v); setFilterB03Sub(''); }}
          options={[
            { value:'all', label:'Todas las categorías' },
            ...INCOME_CATEGORIES.map(c => ({ value: c, label: `↑ ${c}` })),
            ...EXPENSE_CATEGORIES.map(c => ({ value: c, label: `↓ ${c}` })),
          ]}
          placeholder="Todas las categorías" />
      </div>

      {/* B03 Subcategory filter */}
      {filterCat === 'B03-SERVICIOS BÁSICOS' && (
        <div className="flex flex-wrap gap-2 bg-white rounded-xl px-4 py-3 border border-blue-100 shadow-sm">
          <span className="text-xs font-semibold text-blue-500 uppercase tracking-wider self-center mr-1">Servicio:</span>
          {['Wifi salon','Wifi recepcion','Wifi Mauri','Gas','Agua Doméstica','Agua Comercial','Luz Domiciliar 1','Luz Domiciliar 2','Luz Domiciliar 3','Luz Comercial'].map(svc => {
            const count = filtered.filter(t => t.description?.includes(svc)).length;
            const total = filtered.filter(t => t.description?.includes(svc)).reduce((s,t) => s + t.amount, 0);
            const active = filterB03Sub === svc;
            return (
              <button key={svc} type="button"
                onClick={() => setFilterB03Sub(active ? '' : svc)}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-blue-600 border-blue-700 text-white'
                    : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300 hover:text-blue-600'
                }`}>
                {svc}
                {count > 0 && (
                  <span className={`text-[10px] font-bold rounded-full px-1 ${active ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-500'}`}>
                    {count} · Bs.{total}
                  </span>
                )}
              </button>
            );
          })}
          {filterB03Sub && (
            <button onClick={() => setFilterB03Sub('')}
              className="text-xs text-gray-400 hover:text-gray-600 underline self-center ml-1">
              Ver todo
            </button>
          )}
        </div>
      )}

      {/* Table */}
      {(() => {
        const thCls = 'px-3 py-3 text-xs font-semibold uppercase text-gray-500 tracking-wider whitespace-nowrap border-r border-gray-200 last:border-r-0';
        const tdCls = 'px-3 py-2.5 whitespace-nowrap border-r border-gray-200 last:border-r-0';

        return (
          <div className="bg-white rounded-xl border border-gray-300 shadow-sm overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center h-40">
                <div className="w-7 h-7 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-40 text-gray-400">
                <DollarSign size={32} className="mb-2 opacity-30" />
                <p className="text-sm">Sin movimientos para este período</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead className="bg-gray-50 border-b-2 border-gray-300">
                    <tr>
                      <th className={`${thCls} text-left`}>Fecha</th>
                      <th className={`${thCls} text-left`}>Responsable</th>
                      <th className={`${thCls} text-right`}>Ingreso</th>
                      <th className={`${thCls} text-right`}>Egreso</th>
                      <th className={`${thCls} text-right`}>Saldo</th>
                      {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && <th className={`${thCls} text-right`}>Ingreso QR/Tarjeta</th>}
                      {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && <th className={`${thCls} text-center`}>Tarj/QR</th>}
                      {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && <th className={`${thCls} text-left`}>Habitación</th>}
                      {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && <th className={`${thCls} text-left`}>N° Factura</th>}
                      <th className={`${thCls} text-left w-full`}>Descripción</th>
                      <th className="px-2 py-3 border-r-0" />
                    </tr>
                  </thead>
                  <tbody ref={tableBodyRef} className="divide-y divide-gray-200">
                    {(() => {
                      // Insert snapshot divider row at the right position (between before/after snapshot)
                      const snapTs = tabSnapshot ? toLocalTs(tabSnapshot.created_at) : null;
                      let snapInserted = !snapTs;
                      const rows: React.ReactNode[] = [];
                      for (const t of filtered) {
                        const tTs = t.date + 'T' + (t.time?.slice(0,5) ?? '00:00');
                        // filtered is descending (newest first); insert divider when we first drop BELOW the snapshot
                        if (!snapInserted && snapTs && tTs < snapTs) {
                          snapInserted = true;
                          rows.push(
                            <tr key="__snapshot_divider__" className="bg-emerald-50 border-y-2 border-emerald-300">
                              <td colSpan={99} className="px-4 py-1.5">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-emerald-600 font-bold text-xs">✓ CUADRE CONFIRMADO</span>
                                  <span className="text-emerald-700 font-bold text-sm">Bs. {fmt(tabSnapshot!.amount)}</span>
                                  <span className="text-emerald-500 text-[11px]">
                                    {new Date(tabSnapshot!.created_at).toLocaleString('es-BO', { weekday:'short', day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}
                                  </span>
                                  {tabSnapshot!.created_by && (
                                    <span className="text-emerald-400 text-[11px]">· {tabSnapshot!.created_by}</span>
                                  )}
                                  <span className="ml-auto text-[10px] text-emerald-400 italic">todo lo anterior está auditado</span>
                                </div>
                              </td>
                            </tr>
                          );
                        }
                        const saldo = balanceMap[t.id] ?? 0;
                        rows.push(
                          <tr key={t.id} data-date={t.date} className="hover:bg-amber-50/40 transition-colors group">
                          {/* Fecha */}
                          <td className={`${tdCls} text-gray-600 text-xs`}>
                            <div className="font-medium">{t.date}</div>
                            {t.time && <div className="text-gray-400">{t.time.slice(0,5)}</div>}
                          </td>
                          {/* Responsable */}
                          <td className={`${tdCls} text-gray-600 text-xs`}>
                            {(t.profiles as any)?.name ?? '—'}
                          </td>
                          {/* Ingreso */}
                          <td className={`${tdCls} text-right font-semibold ${activeTab === 'bnb' ? 'text-indigo-600' : 'text-green-600'}`}>
                            {!isShiftRef(t) && t.type === 'ingreso' && (activeTab === 'bnb' || activeTab === 'bnb_eg' || activeTab === 'bnb_personal' || (t.caja !== 'CUENTA BNB' && t.caja !== 'TARJETA'))
                              ? `Bs. ${fmt(t.amount)}`
                              : <span className="text-gray-300">—</span>
                            }
                          </td>
                          {/* Egreso */}
                          <td className={`${tdCls} text-right font-semibold text-red-500`}>
                            {!isShiftRef(t) && t.type === 'egreso' && (activeTab === 'bnb' || activeTab === 'bnb_eg' || activeTab === 'bnb_personal' || (t.caja !== 'CUENTA BNB' && t.caja !== 'TARJETA'))
                              ? `Bs. ${fmt(t.amount)}`
                              : <span className="text-gray-300">—</span>
                            }
                          </td>
                          {/* Saldo: owner sees running balance; others only see shift-ref amounts */}
                          {(
                            <td className={`${tdCls} text-right font-bold text-xs`}>
                              {isShiftRef(t)
                                ? <span className="text-red-400 italic">Bs. {fmt(t.amount)}</span>
                                : !isOwner
                                  ? <span className="text-gray-300">—</span>
                                  : (t.caja === 'CUENTA BNB' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal') || t.caja === 'TARJETA'
                                    ? <span className="text-gray-300">—</span>
                                    : <span className={saldo >= 0 ? 'text-gray-800' : 'text-red-600'}>{saldo >= 0 ? '' : '−'}Bs. {fmt(Math.abs(saldo))}</span>
                              }
                            </td>
                          )}
                          {/* Ingreso QR/Tarjeta (mayor + all tabs only) */}
                          {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && (
                            <td className={`${tdCls} text-right font-semibold text-indigo-600`}>
                              {(t.caja === 'CUENTA BNB' || t.caja === 'TARJETA') && t.type === 'ingreso'
                                ? `Bs. ${fmt(t.amount)}`
                                : <span className="text-gray-300">—</span>
                              }
                            </td>
                          )}
                          {/* Tarj/QR label (mayor + all tabs only) */}
                          {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && (
                            <td className={`${tdCls} text-center`}>
                              {t.caja === 'CUENTA BNB'
                                ? <span className="bg-blue-100 text-blue-700 text-[10px] font-bold px-1.5 py-0.5 rounded">QR</span>
                                : t.caja === 'TARJETA'
                                ? <span className="bg-purple-100 text-purple-700 text-[10px] font-bold px-1.5 py-0.5 rounded">Tarj</span>
                                : <span className="text-gray-300">—</span>
                              }
                            </td>
                          )}
                          {/* Habitación (mayor + all tabs only) */}
                          {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && (
                            <td className={`${tdCls}`}>
                              {t.room_id
                                ? <span className="font-semibold text-gray-800 bg-gray-100 px-2 py-0.5 rounded text-xs">{t.room_id}</span>
                                : <span className="text-gray-300 text-xs">—</span>
                              }
                            </td>
                          )}
                          {/* N° Factura (mayor + all tabs only) */}
                          {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && (
                            <td className={`${tdCls}`}>
                              {t.reservation_id && siaatMap[t.reservation_id]
                                ? <span className="font-mono text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">{siaatMap[t.reservation_id]}</span>
                                : <span className="text-gray-300 text-xs">—</span>
                              }
                            </td>
                          )}
                          {/* Descripción — wide */}
                          <td className="px-3 py-2.5 text-gray-700 text-xs min-w-[260px] max-w-xs border-r border-gray-200">
                            <div className="flex items-center gap-1.5 truncate">
                              <span className="truncate">{t.description || <span className="text-gray-300">—</span>}</span>
                              {t.date && t.room_id && (
                                <button
                                  onClick={() => {
                                    const [y, m] = t.date.split('-').map(Number);
                                    navigate('/admin/calendar', { state: { year: y, month: m - 1, roomId: t.room_id ?? undefined, date: t.date } });
                                  }}
                                  className="flex-shrink-0 opacity-0 group-hover:opacity-100 p-1 rounded text-amber-500 hover:text-amber-700 hover:bg-amber-50 transition-all"
                                  title={`Ver ${t.date} en calendario`}
                                >
                                  <CalendarDays size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                          {/* Actions */}
                          <td className="px-2 py-2.5 min-w-[72px]">
                            <div className="flex items-center gap-1">
                              {!isShiftRef(t) && <button
                                onClick={() => openEdit(t)}
                                className="p-1.5 rounded-lg text-gray-300 hover:text-blue-500 hover:bg-blue-50 transition-all opacity-0 group-hover:opacity-100"
                                title="Editar"
                              >
                                <Pencil size={13} />
                              </button>}
                              {/* Anyone can delete non-shift entries */}
                              {!isShiftRef(t) && (
                                <button
                                  onClick={() => setConfirmDialog({
                                    open: true,
                                    title: 'Eliminar movimiento',
                                    body: `¿Eliminar "${t.description || t.category}" de Bs. ${fmt(t.amount)}? Esta acción no se puede deshacer.`,
                                    onConfirm: async () => {
                                      const { error: delErr } = await supabase.from('transactions').delete().eq('id', t.id);
                                      if (delErr) {
                                        setConfirmDialog(d => ({ ...d, open: false }));
                                        alert('Error al eliminar: ' + delErr.message);
                                        return;
                                      }
                                      logActivity(profile?.id, profile?.name, t.type === 'ingreso' ? 'Ingreso eliminado' : 'Egreso eliminado', 'transaction', t.id, `${t.category} — Bs. ${t.amount} (${t.caja})`);
                                      setConfirmDialog(d => ({ ...d, open: false }));
                                      fetchData();
                                    },
                                  })}
                                  className="p-1.5 rounded-lg text-red-300 hover:text-red-600 hover:bg-red-50 transition-all"
                                  title="Eliminar"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        );
                      }
                      // If snapshot is after all displayed transactions, append divider at bottom
                      if (!snapInserted && snapTs) {
                        rows.push(
                          <tr key="__snapshot_divider__" className="bg-emerald-50 border-y-2 border-emerald-300">
                            <td colSpan={99} className="px-4 py-1.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-emerald-600 font-bold text-xs">✓ CUADRE CONFIRMADO</span>
                                <span className="text-emerald-700 font-bold text-sm">Bs. {fmt(tabSnapshot!.amount)}</span>
                                <span className="text-emerald-500 text-[11px]">
                                  {new Date(tabSnapshot!.created_at).toLocaleString('es-BO', { weekday:'short', day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      }
                      return rows;
                    })()}
                  </tbody>
                  {/* Footer totals */}
                  <tfoot className="bg-gray-50 border-t-2 border-gray-300">
                    <tr>
                      {isOwner ? (
                        <>
                          <td colSpan={2} className="px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wider border-r border-gray-200">
                            Total ({filtered.length})
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-green-600 text-sm border-r border-gray-200">
                            Bs. {fmt(totalIncome)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-red-500 text-sm border-r border-gray-200">
                            Bs. {fmt(totalExpense)}
                          </td>
                          <td className={`px-3 py-2.5 text-right font-bold text-sm border-r border-gray-200 ${balance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>
                            {balance >= 0 ? '' : '−'}Bs. {fmt(Math.abs(balance))}
                          </td>
                          {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && (
                            <td className="px-3 py-2.5 text-right font-bold text-indigo-600 text-sm border-r border-gray-200">
                              Bs. {fmt(filtered.filter(t => (t.caja === 'CUENTA BNB' || t.caja === 'TARJETA') && t.type === 'ingreso').reduce((s, t) => s + t.amount, 0))}
                            </td>
                          )}
                          {activeTab !== 'chica' && activeTab !== 'bnb' && activeTab !== 'bnb_eg' && activeTab !== 'bnb_personal' && <td className="border-r border-gray-200" />}
                          <td colSpan={activeTab === 'chica' || activeTab === 'bnb' || activeTab === 'bnb_eg' || activeTab === 'bnb_personal' ? 2 : 4} className="border-r border-gray-200" />
                        </>
                      ) : (
                        <>
                          <td colSpan={2} className="px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wider border-r border-gray-200">
                            Total ({filtered.length})
                          </td>
                          <td className="px-3 py-2.5 border-r border-gray-200" />
                          <td className="px-3 py-2.5 border-r border-gray-200" />
                          <td className={`px-3 py-2.5 text-right font-bold text-sm border-r border-gray-200 ${balance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>
                            {balance >= 0 ? '' : '−'}Bs. {fmt(Math.abs(balance))}
                          </td>
                          <td colSpan={99} className="border-r border-gray-200" />
                        </>
                      )}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        );
      })()}
      </>}

      {/* ── Modal ── */}
      {modalOpen && (
        <div data-testid="transaction-modal" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h3 className="font-bold text-gray-900">{editingTxId ? 'Editar Movimiento' : 'Nuevo Movimiento'}</h3>
              <button onClick={() => closeModal()} className="text-gray-400 hover:text-gray-600">
                <X size={20} />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              {/* Type toggle */}
              <div className="flex rounded-lg border border-gray-200 p-1 gap-1">
                {(['ingreso', 'egreso'] as TransactionType[]).map(t => (
                  <button
                    key={t}
                    onClick={() => { setIsTraspaso(false); setForm(f => ({ ...f, type: t, category: '' })); }}
                    className={`flex-1 py-2 rounded-md text-sm font-semibold transition-colors capitalize ${
                      !isTraspaso && form.type === t
                        ? t === 'ingreso'
                          ? 'bg-green-500 text-white'
                          : 'bg-red-500 text-white'
                        : 'text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    {t === 'ingreso' ? '↑ Ingreso' : '↓ Egreso'}
                  </button>
                ))}
                {!editingTxId && (
                  <button
                    onClick={() => setIsTraspaso(true)}
                    className={`flex-1 py-2 rounded-md text-sm font-semibold transition-colors ${
                      isTraspaso ? 'bg-blue-500 text-white' : 'text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    ⇄ Traspaso
                  </button>
                )}
              </div>

              {/* Traspaso form */}
              {isTraspaso && (
                <div className="space-y-3 bg-blue-50 rounded-xl p-4 border border-blue-100">
                  <p className="text-xs text-blue-700 font-medium">Mueve dinero entre cajas. Se crea un egreso en origen y un ingreso en destino automáticamente.</p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">De (origen)</label>
                      <select className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm"
                        value={traspasoFrom} onChange={e => setTraspasoFrom(e.target.value as TraspasoType)}>
                        {TRASPASO_CAJAS.map(c => <option key={c} value={c}>{CAJA_LABEL[c]}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">A (destino)</label>
                      <select className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm"
                        value={traspasoTo} onChange={e => setTraspasoTo(e.target.value as TraspasoType)}>
                        {TRASPASO_CAJAS.map(c => <option key={c} value={c}>{CAJA_LABEL[c]}</option>)}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Autorizó</label>
                    <div className="flex gap-2">
                      {TRASPASO_AUTORIZA.map(name => (
                        <button key={name} type="button"
                          onClick={() => setTraspasoAutoriza(name)}
                          className={`flex-1 py-1.5 rounded-lg text-sm font-semibold border transition-colors ${
                            traspasoAutoriza === name
                              ? 'bg-blue-500 border-blue-500 text-white'
                              : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                          }`}>
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Date + time */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Fecha *</label>
                  <DatePicker value={form.date} onChange={v => setForm(f => ({ ...f, date: v }))} placeholder="Seleccionar fecha" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Hora</label>
                  <TimePicker value={form.time} onChange={v => setForm(f => ({ ...f, time: v }))} />
                </div>
              </div>

              {/* Amount */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Monto (Bs.) *</label>
                <input data-testid="input-amount" type="number" min={0} step={0.01} value={form.amount}
                  onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  placeholder="0.00"
                />
              </div>

              {/* Category — hidden in traspaso mode */}
              {!isTraspaso && <div data-testid="section-category">
                <label className="block text-sm font-medium text-gray-700 mb-1">Categoría *</label>
                <CustomSelect value={form.category} onChange={v => setForm(f => ({ ...f, category: v }))}
                  options={categories.map(c => ({ value: c, label: c }))}
                  placeholder="— Seleccionar —" />
              </div>}

              {/* Servicios Básicos sub-selector */}
              {form.category === 'B03-SERVICIOS BÁSICOS' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Servicio *</label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      'Wifi salon','Wifi recepcion','Wifi Mauri',
                      'Gas','Agua Doméstica','Agua Comercial',
                      'Luz Domiciliar 1','Luz Domiciliar 2','Luz Domiciliar 3','Luz Comercial',
                    ].map(svc => (
                      <button key={svc} type="button"
                        onClick={() => setForm(f => ({ ...f, description: svc }))}
                        className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors ${
                          form.description === svc
                            ? 'bg-red-500 border-red-600 text-white'
                            : 'bg-white border-gray-200 text-gray-600 hover:border-red-300 hover:text-red-600'
                        }`}>
                        {svc}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Room picker for HOSPEDAJE */}
              {form.category === 'H01-HOSPEDAJE' && occupiedRooms.length > 0 && (() => {
                const sel = occupiedRooms.find(r => r.room_id === selectedRoomId);
                const nights = sel ? Math.max(1, Math.round(
                  (new Date(sel.check_out + 'T00:00:00').getTime() - new Date(sel.check_in + 'T00:00:00').getTime()) / 86400000
                )) : 0;
                const total = sel ? (sel.price_per_night ?? 0) * nights : 0;
                const saldo = Math.max(0, total - paidSoFar);
                return (
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-gray-700">
                      Habitación
                    </label>
                    <CustomSelect
                      value={selectedRoomId}
                      onChange={async v => {
                        setSelectedRoomId(v);
                        setPaidSoFar(0);
                        const r = occupiedRooms.find(x => x.room_id === v);
                        if (r) {
                          const { data: txs } = await supabase
                            .from('transactions')
                            .select('amount')
                            .eq('room_id', r.room_id)
                            .eq('type', 'ingreso')
                            .eq('category', 'H01-HOSPEDAJE');
                          const paid = (txs ?? []).reduce((s: number, t: any) => s + t.amount, 0);
                          setPaidSoFar(paid);
                          const n = Math.max(1, Math.round((new Date(r.check_out+'T00:00:00').getTime()-new Date(r.check_in+'T00:00:00').getTime())/86400000));
                          const t = (r.price_per_night ?? 0) * n;
                          const s = Math.max(0, t - paid);
                          setForm(f => ({ ...f, amount: s.toFixed(2), description: `${r.room_id} — ${r.guest_name}`, room_id: r.room_id }));
                        }
                      }}
                      options={occupiedRooms.map(r => ({
                        value: r.room_id,
                        label: `${r.room_id} — ${r.guest_name}${r.status === 'reserva' ? ' 📅' : ''}`,
                      }))}
                      placeholder="— Seleccionar habitación —"
                    />
                    {sel && (
                      <div className="border rounded-xl px-4 py-3 text-xs space-y-1 bg-blue-50 border-blue-100">
                        <div className="flex justify-between text-gray-600">
                          <span>📅 {sel.check_in} → {sel.check_out}</span>
                          <span className="font-semibold">{nights} noche{nights !== 1 ? 's' : ''}</span>
                        </div>
                        {sel.price_per_night > 0 && <>
                          <div className="flex justify-between text-gray-600">
                            <span>Precio / noche</span><span>Bs. {fmt(sel.price_per_night)}</span>
                          </div>
                          <div className="flex justify-between font-semibold text-gray-800 border-t border-blue-200 pt-1">
                            <span>Total</span><span>Bs. {fmt(total)}</span>
                          </div>
                          {paidSoFar > 0 && (
                            <div className="flex justify-between text-green-700">
                              <span>Ya pagado</span><span>− Bs. {fmt(paidSoFar)}</span>
                            </div>
                          )}
                          <div className="flex justify-between font-bold text-base border-t border-blue-200 pt-1 text-blue-700">
                            <span>Saldo pendiente</span><span>Bs. {fmt(saldo)}</span>
                          </div>
                        </>}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Vitrina product picker button */}
              {form.category === 'H03-VENTA DE VITRINAS' && form.type === 'ingreso' && (
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-gray-700">Producto vendido</label>
                  <button
                    type="button"
                    onClick={() => setShowVitrinaPicker(true)}
                    className="w-full flex items-center justify-center gap-2 border-2 border-dashed border-amber-300 rounded-xl py-3 text-amber-700 hover:bg-amber-50 font-semibold text-sm transition-colors"
                  >
                    🛒 Seleccionar producto de vitrina
                  </button>
                  {form.description && vitrinaSaleProductId && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-sm text-amber-800 flex items-center justify-between">
                      <span>✓ {form.description}</span>
                      <span className="font-bold">Bs. {form.amount}</span>
                    </div>
                  )}
                </div>
              )}


              {/* Caja — hidden in traspaso mode (from/to already chosen above) */}
              {!isTraspaso && <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Caja</label>
                <CustomSelect value={form.caja} onChange={v => setForm(f => ({ ...f, caja: v as CajaType }))}
                  options={CAJAS.map(c => ({ value: c, label: c }))}
                  placeholder="— Seleccionar —" />
                {isAdmin && form.type === 'egreso' && form.category === 'B05-SUELDOS Y SALARIOS' && (
                  <button
                    type="button"
                    onClick={() => setForm(f => ({ ...f, caja: 'CUENTA BNB' }))}
                    className={`mt-2 w-full text-sm py-1.5 rounded-lg border transition-colors ${
                      form.caja === 'CUENTA BNB'
                        ? 'bg-indigo-100 border-indigo-400 text-indigo-700 font-semibold'
                        : 'border-dashed border-indigo-300 text-indigo-500 hover:bg-indigo-50'
                    }`}
                  >
                    🏦 Enviar a Personal BNB
                  </button>
                )}
              </div>}

              {/* Description */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Descripción</label>
                <input data-testid="input-description" type="text" value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                  placeholder="Detalle del movimiento..."
                />
              </div>

              {formError && (
                <p className="text-red-500 text-sm bg-red-50 rounded-lg px-3 py-2">{formError}</p>
              )}
            </div>

            <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <div
                  onClick={() => setKeepOpen(v => !v)}
                  className={`relative w-9 h-5 rounded-full transition-colors ${keepOpen ? 'bg-amber-400' : 'bg-gray-200'}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${keepOpen ? 'translate-x-4' : 'translate-x-0'}`} />
                </div>
                <span className="text-xs text-gray-500 font-medium">Agregar otro</span>
              </label>
              <div className="flex gap-3">
                <button onClick={() => closeModal()}
                  className="px-4 py-2 text-sm font-medium text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors">
                  Cancelar
                </button>
                <button data-testid="btn-save-transaction" onClick={handleSave} disabled={saving}
                  className="px-5 py-2 text-sm font-semibold bg-amber-400 hover:bg-amber-300 text-gray-900 rounded-lg transition-colors disabled:opacity-50">
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Vitrina Product Picker */}
      {showVitrinaPicker && (
        <VitrinaProductPicker
          onClose={() => setShowVitrinaPicker(false)}
          onConfirm={(items) => {
            const first = items[0];
            if (!first) return;
            // Use the first selected product for stock-decrement tracking
            setVitrinaSaleProductId(first.product.id);
            setVitrinaSellQty(first.qty);
            const totalAmt = items.reduce((s, i) => s + i.total, 0);
            const desc = items.length === 1
              ? (first.qty > 1 ? `${first.product.name} x${first.qty}` : first.product.name)
              : items.map(i => i.qty > 1 ? `${i.product.name} x${i.qty}` : i.product.name).join(', ');
            setForm(f => ({ ...f, amount: totalAmt.toFixed(2), description: desc }));
            setShowVitrinaPicker(false);
          }}
        />
      )}

      {/* ── Confirm dialog ── */}
      {confirmDialog.open && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm">
            <div className="px-6 py-5">
              <h3 className="font-bold text-gray-900 text-base mb-2">{confirmDialog.title}</h3>
              <p className="text-sm text-gray-500">{confirmDialog.body}</p>
            </div>
            <div className="flex justify-end gap-3 px-6 py-4 border-t border-gray-100">
              <button
                onClick={() => setConfirmDialog(d => ({ ...d, open: false }))}
                className="px-4 py-2 text-sm font-medium text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50">
                Cancelar
              </button>
              <button
                data-testid="btn-confirm-delete"
                onClick={confirmDialog.onConfirm}
                className="px-5 py-2 text-sm font-semibold bg-red-500 hover:bg-red-400 text-white rounded-lg">
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ── BNB Ingresos Verification Modal ── */}
      {bnbQuickAdj && (
        <div className="fixed inset-0 z-[320] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px]" onClick={() => !bnbQuickAdj.saving && setBnbQuickAdj(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="px-6 pt-6 pb-4 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl">⚡</div>
              <h3 className="text-base font-bold text-gray-800">Ajustar diferencia del banco</h3>
              <p className="mt-1 text-xs text-gray-500">Se registrará un ingreso de ajuste en BNB para cuadrar.</p>
              <p className="mt-4 text-3xl font-bold tracking-tight text-emerald-600">Bs. {fmt(bnbQuickAdj.amount)}</p>
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-gray-50 px-3 py-1.5 text-[11px] text-gray-500">
                <span>📅</span><span>Fecha: <strong className="text-gray-700">{bnbQuickAdj.date.split('-').reverse().join('/')}</strong></span>
                <span className="opacity-40">·</span><span>Ajuste BNB — diferencia menor</span>
              </div>
            </div>
            <div className="flex gap-2 border-t border-gray-100 bg-gray-50 px-6 py-3">
              <button
                disabled={bnbQuickAdj.saving}
                onClick={() => setBnbQuickAdj(null)}
                className="flex-1 rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50"
              >Cancelar</button>
              <button
                disabled={bnbQuickAdj.saving}
                onClick={async () => {
                  setBnbQuickAdj(q => q ? { ...q, saving: true } : q);
                  const { data, error } = await supabase.from('transactions').insert({
                    date: bnbQuickAdj.date, time: null, type: 'ingreso', amount: bnbQuickAdj.amount,
                    category: INCOME_CATEGORIES[0] ?? '', caja: 'CUENTA BNB',
                    description: 'Ajuste BNB — diferencia menor', responsible_id: profile?.id ?? null, notes: null, room_id: null,
                  }).select().single();
                  if (error) { alert('Error: ' + error.message); setBnbQuickAdj(q => q ? { ...q, saving: false } : q); return; }
                  if (data) setTransactions(prev => [data, ...prev]);
                  setBnbQuickAdj(null);
                }}
                className="flex-1 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow transition-colors hover:bg-emerald-700 disabled:opacity-50"
              >{bnbQuickAdj.saving ? 'Guardando…' : 'Registrar ajuste'}</button>
            </div>
          </div>
        </div>
      )}

      {bnbIngModalOpen && bnbIngAnalysis && (
        <div className="fixed inset-0 z-[310] flex items-center justify-center p-4 bg-black/60">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
              <div>
                <h2 className="text-base font-bold text-gray-800">Verificación de ingresos</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {bnbIngAnalysis.rows.filter(r => r.status === 'ok').length} coinciden &nbsp;·&nbsp;
                  {bnbIngAnalysis.rows.filter(r => r.status === 'combined').length} pagos combinados &nbsp;·&nbsp;
                  {bnbIngAnalysis.rows.filter(r => r.status === 'date_diff').length} fecha distinta &nbsp;·&nbsp;
                  {bnbIngAnalysis.rows.filter(r => r.status === 'missing').length} faltan en sistema &nbsp;·&nbsp;
                  {bnbIngAnalysis.surplus.length} solo en sistema
                </p>
              </div>
              <button onClick={() => setBnbIngModalOpen(false)} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-3 space-y-4">
              <div>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Créditos del banco ({bnbIngAnalysis.rows.length})</p>
                <div className="divide-y divide-gray-100">
                  {[...bnbIngAnalysis.rows]
                    .sort((a, b) => (a.status === 'ok' ? 1 : 0) - (b.status === 'ok' ? 1 : 0))
                    .map((r, i) => (
                    <div key={i} className={`py-1.5 text-xs ${r.status === 'ok' ? 'text-gray-500' : r.status === 'combined' ? 'text-sky-700' : r.status === 'date_diff' ? 'text-amber-700' : 'text-red-700'}`}>
                      <div className="flex items-center gap-3">
                        <span className="text-base leading-none">{r.status === 'ok' ? '✅' : r.status === 'combined' ? '🔗' : r.status === 'date_diff' ? '🟡' : '👁️'}</span>
                        <span className="font-mono text-gray-400 w-28 shrink-0">{r.fecha} {r.hora && <span className="text-gray-300">{normHora(r.hora)}</span>}</span>
                        <span className="flex-1 truncate">{r.payer ? `👤 ${r.payer}` : (r.detalle || '—')}</span>
                        <span className="font-bold w-24 text-right">Bs. {fmt(r.monto)}</span>
                        <span className="text-[10px] w-28 text-right shrink-0 truncate">
                          {r.status === 'ok' && <span className="text-gray-300">{r.sysBy}</span>}
                          {r.status === 'combined' && <span className="text-sky-500">combinado</span>}
                          {r.status === 'date_diff' && <span className="text-amber-500">sis: {r.sysDate} · {r.sysBy}</span>}
                          {r.status === 'missing' && <span className="text-red-400">no registrado</span>}
                        </span>
                      </div>
                      {r.status !== 'ok' && !r.payer && r.extra && (
                        <p className="ml-9 mt-0.5 text-[10px] text-gray-400 truncate" title={r.extra}>Texto del banco: {r.extra}</p>
                      )}
                      {r.combo && <p className="ml-9 mt-0.5 text-[11px] text-sky-600">🔗 {r.combo}</p>}
                      {r.hint && <p className="ml-9 mt-0.5 text-[11px] text-purple-600">💡 {r.hint}</p>}
                    </div>
                  ))}
                </div>
              </div>
              {bnbIngAnalysis.surplus.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold text-purple-400 uppercase tracking-wider mb-2">
                    Registrados como BNB pero que no están en el banco ({bnbIngAnalysis.surplus.length})
                  </p>
                  <div className="divide-y divide-gray-100">
                    {bnbIngAnalysis.surplus.map(s => (
                      <div key={s.id} className="flex items-center gap-3 py-1.5 text-xs text-purple-700">
                        <span className="text-base leading-none">⚠️</span>
                        <span className="font-mono text-gray-400 w-28 shrink-0">{s.date} {s.time}</span>
                        <span className="flex-1 truncate">{s.description || '—'}</span>
                        <span className="font-bold w-24 text-right">Bs. {fmt(s.amount)}</span>
                        <span className="text-[10px] w-28 text-right shrink-0 truncate text-purple-400">{s.by}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-gray-100 text-[10px] text-gray-400">
              ✅ coincide · 🔗 un solo pago del banco = suma de varios registros · 🟡 monto ok, fecha distinta · 👁️ en el banco, no en el sistema · ⚠️ en el sistema como BNB, no en el banco · 👤 quién pagó según el banco · 💡 pista
            </div>
          </div>
        </div>
      )}
      {/* ── BNB Egresos Verification Modal ── */}
      {bnbEgrModalOpen && bnbEgrAnalysis && (
        <div className="fixed inset-0 z-[310] flex items-center justify-center p-4 bg-black/60">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
              <div>
                <h2 className="text-base font-bold text-gray-800">Verificación de egresos</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {bnbEgrAnalysis.rows.filter(r => r.status === 'ok').length} coinciden &nbsp;·&nbsp;
                  {bnbEgrAnalysis.rows.filter(r => r.status === 'date_diff').length} fecha distinta &nbsp;·&nbsp;
                  {bnbEgrAnalysis.rows.filter(r => r.status === 'missing').length} faltan en sistema &nbsp;·&nbsp;
                  {bnbEgrAnalysis.surplus.length} sobran en sistema
                </p>
              </div>
              <button onClick={() => setBnbEgrModalOpen(false)} className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
            </div>
            <div className="overflow-y-auto flex-1 px-5 py-3 space-y-4">
              {/* All Excel rows */}
              <div>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Débitos del banco ({bnbEgrAnalysis.rows.length})</p>
                <div className="divide-y divide-gray-100">
                  {bnbEgrAnalysis.rows.map((r, i) => (
                    <div key={i} className={`flex items-center gap-3 py-1.5 text-xs ${r.status === 'ok' ? 'text-gray-500' : r.status === 'date_diff' ? 'text-amber-700' : 'text-red-700'}`}>
                      <span className="text-base leading-none">
                        {r.status === 'ok' ? '✅' : r.status === 'date_diff' ? '🟡' : '👁️'}
                      </span>
                      <span className="font-mono text-gray-400 w-24 shrink-0">{r.fecha} {r.hora && <span className="text-gray-300">{r.hora.slice(0,5)}</span>}</span>
                      <span className="flex-1 truncate">{r.detalle || '—'}</span>
                      <span className="font-bold w-20 text-right">Bs. {fmt(r.monto)}</span>
                      {r.status === 'date_diff' && (
                        <span className="text-[10px] text-amber-500 w-24 text-right shrink-0">sis: {r.sysDate}</span>
                      )}
                      {r.status === 'ok' && <span className="w-24 shrink-0" />}
                      {r.status === 'missing' && <span className="text-[10px] text-red-400 w-24 text-right shrink-0">no registrado</span>}
                    </div>
                  ))}
                </div>
              </div>
              {/* System surplus */}
              {bnbEgrAnalysis.surplus.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold text-purple-400 uppercase tracking-wider mb-2">
                    Problemas detectados ({bnbEgrAnalysis.surplus.length})
                    {bnbEgrAnalysis.surplus.filter(r => r.isDuplicate).length > 0 && (
                      <span className="ml-2 text-red-500">{bnbEgrAnalysis.surplus.filter(r => r.isDuplicate).length} duplicados</span>
                    )}
                  </p>
                  <div className="flex flex-col gap-3">
                    {bnbEgrAnalysis.surplus.map((r, i) => {
                      const toggleId = (id: string) => setBnbEgrDeleteIds(prev => {
                        const next = new Set(prev);
                        if (next.has(id)) next.delete(id); else next.add(id);
                        return next;
                      });
                      return r.isDuplicate && r.sibling ? (
                        <div key={i} className="border border-red-200 rounded-xl overflow-hidden text-xs">
                          <div className="bg-red-100 px-3 py-1.5 text-red-700 font-semibold text-[10px]">
                            🔴 DUPLICADO — Bs. {fmt(r.amount)} · {r.date} · Marca cuál eliminar:
                          </div>
                          {[{ id: r.id, desc: r.description, date: r.date, label: 'A' }, { id: r.sibling.id, desc: r.sibling.description, date: r.sibling.date, label: 'B' }].map(entry => {
                            const marked = bnbEgrDeleteIds.has(entry.id);
                            return (
                              <div key={entry.id} className={`flex items-center gap-3 px-3 py-2 border-b border-red-50 cursor-pointer transition-colors ${marked ? 'bg-red-50' : 'bg-white hover:bg-gray-50'}`}
                                onClick={() => toggleId(entry.id)}>
                                <span className="text-[10px] text-gray-400 w-4 shrink-0">{entry.label}</span>
                                <span className={`flex-1 ${marked ? 'line-through text-red-400' : 'text-gray-700'}`}>{entry.desc || '—'}</span>
                                <span className="text-[10px] text-gray-400 shrink-0">{entry.date}</span>
                                <span className={`shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${marked ? 'border-red-500 bg-red-500 text-white' : 'border-gray-300'}`}>
                                  {marked && <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5l2.5 2.5L8 3" stroke="white" strokeWidth="1.5" fill="none" strokeLinecap="round"/></svg>}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div key={i} className="flex items-center gap-3 py-1.5 text-xs text-purple-700 border border-purple-100 rounded-xl px-3">
                          <span>⚠️</span>
                          <span className="font-mono text-gray-400 w-24 shrink-0">{r.date}</span>
                          <span className="flex-1 truncate">{r.description || '—'}</span>
                          <span className="font-bold">Bs. {fmt(r.amount)}</span>
                          <span className="text-[10px] text-purple-400 shrink-0">no en banco</span>
                        </div>
                      );
                    })}
                    {bnbEgrDeleteIds.size > 0 && (
                      <button
                        disabled={bnbEgrDeleting}
                        onClick={async () => {
                          setBnbEgrDeleting(true);
                          const ids = [...bnbEgrDeleteIds];
                          const { error } = await supabase.from('transactions').delete().in('id', ids);
                          if (error) { alert('Error: ' + error.message); setBnbEgrDeleting(false); return; }
                          setTransactions(prev => prev.filter(t => !ids.includes(t.id)));
                          setBnbEgrAnalysis(prev => prev ? { ...prev, surplus: prev.surplus.filter(s => !ids.includes(s.id) && !(s.sibling && ids.includes(s.sibling.id))) } : prev);
                          setBnbEgrDeleteIds(new Set());
                          setBnbEgrDeleting(false);
                        }}
                        className="w-full py-2.5 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors"
                      >
                        {bnbEgrDeleting ? 'Eliminando...' : `Eliminar ${bnbEgrDeleteIds.size} seleccionado${bnbEgrDeleteIds.size > 1 ? 's' : ''}`}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-gray-100 flex items-center gap-4 text-[10px] text-gray-400">
              <span>✅ coincide &nbsp;·&nbsp; 🟡 monto ok, fecha distinta &nbsp;·&nbsp; 👁️ no está en sistema &nbsp;·&nbsp; ⚠️ solo en sistema</span>
            </div>
          </div>
        </div>
      )}
      {/* ── BNB Import Preview Modal ── */}
      {bnbModalOpen && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/60">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <div>
                <h2 className="text-lg font-bold text-gray-900">📤 Importar egresos BNB</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  <span className="text-green-600 font-semibold">{bnbRows.filter(r => !r.needsReview).length} auto-categorizados</span>
                  {bnbRows.filter(r => r.needsReview).length > 0 && (
                    <> · <span className="text-red-500 font-semibold">{bnbRows.filter(r => r.needsReview).length} requieren categoría manual</span></>
                  )}
                  {bnbRows.filter(r => r.alreadyInSystem).length > 0 && (
                    <> · <span className="text-purple-600 font-semibold">⚠️ {bnbRows.filter(r => r.alreadyInSystem).length} ya registrados manualmente</span></>
                  )}
                </p>
              </div>
              <button onClick={() => { setBnbModalOpen(false); setBnbError(''); }} className="text-gray-400 hover:text-gray-600" title="Cerrar (los pendientes se guardan)"><X size={20} /></button>
            </div>

            {/* Date/time filter */}
            <div className="px-6 py-2.5 border-b border-gray-100 flex items-center gap-3 bg-amber-50/60">
              <div className="flex items-center gap-1.5 text-amber-600">
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                <span className="text-xs font-semibold text-amber-700 whitespace-nowrap">Importar desde:</span>
              </div>
              <div className="w-44">
                <DatePicker value={bnbFromDate} onChange={setBnbFromDate} placeholder="Fecha desde" useFixed />
              </div>
              <div className="w-36">
                <TimePicker value={bnbFromTime} onChange={setBnbFromTime} placeholder="Hora desde" />
              </div>
              {(bnbFromDate || bnbFromTime) && (
                <button
                  onClick={() => { setBnbFromDate(''); setBnbFromTime(''); }}
                  className="flex items-center gap-1 text-xs text-gray-400 hover:text-red-400 transition-colors bg-white border border-gray-200 rounded-full px-2.5 py-1"
                >
                  <X size={10} /> Limpiar
                </button>
              )}
              {bnbFromDate && (
                <div className="ml-auto flex items-center gap-1.5 bg-amber-100 text-amber-700 text-xs font-semibold px-3 py-1 rounded-full">
                  <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
                  {bnbRows.filter(r => {
                    const cutoff = `${bnbFromDate}T${bnbFromTime || '00:00'}`;
                    return `${r.fecha}T${r.hora || '00:00'}` > cutoff;
                  }).length} / {bnbRows.length} movimientos
                </div>
              )}
            </div>

            {/* Table */}
            <div className="overflow-auto flex-1 px-2 py-3">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-gray-50 text-gray-500 uppercase text-[10px] tracking-wider">
                    <th className="px-3 py-2 text-left">Fecha</th>
                    <th className="px-3 py-2 text-left">Referencia</th>
                    <th className="px-3 py-2 text-left">Cuenta destino</th>
                    <th className="px-3 py-2 text-right">Monto</th>
                    <th className="px-3 py-2 text-left min-w-[200px]">Categoría</th>
                    <th className="px-2 py-2 text-left text-orange-500" title="Posible duplicado manual">⚠</th>
                    <th className="px-2 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {bnbRows.filter(row => {
                    if (!bnbFromDate) return true;
                    const cutoff = `${bnbFromDate}T${bnbFromTime || '00:00'}`;
                    return `${row.fecha}T${row.hora || '00:00'}` > cutoff;
                  }).map((row, idx) => (
                    <tr key={idx} className={`border-b border-gray-100 ${row.alreadyInSystem ? 'bg-purple-50' : row.needsReview ? 'bg-red-50' : 'bg-white'}`}>
                      <td className="px-3 py-2 whitespace-nowrap text-gray-600">{row.fecha}<br /><span className="text-gray-400">{row.hora}</span></td>
                      <td className="px-3 py-2 text-gray-800 font-medium whitespace-normal break-words max-w-[130px]">
                        <input
                          type="text"
                          value={row.referencia}
                          onChange={e => setBnbRows(prev => prev.map((r, i) => i === idx ? { ...r, referencia: e.target.value } : r))}
                          className="w-full border border-gray-200 rounded px-1.5 py-0.5 text-xs text-gray-800 focus:outline-none focus:border-amber-400 bg-white"
                        />
                        <div className="text-gray-400 text-[10px] mt-0.5">{row.codigo}</div>
                      </td>
                      <td className="px-3 py-2 whitespace-normal break-words max-w-[160px] text-xs">
                        <span className="text-gray-700 font-medium">{row.nombreDestino || row.cuentaDestino}</span>
                        {row.alreadyInSystem && (
                          <div className="text-[10px] text-purple-600 font-semibold mt-0.5">⚠️ Ya registrado en sistema</div>
                        )}
                        {row.learnedHint && (
                          <div className="text-[10px] text-blue-500 mt-0.5">🧠 {row.learnedHint}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-red-600 whitespace-nowrap">Bs. {row.monto.toFixed(2)}</td>
                      <td className="px-3 py-2 min-w-[200px]">
                        <select
                          value={row.manualCategory || row.category}
                          onChange={e => setBnbRows(prev => prev.map((r, i) => i === idx ? { ...r, manualCategory: e.target.value, needsReview: !e.target.value } : r))}
                          className={`w-full border rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-300 ${row.needsReview && !row.manualCategory ? 'border-red-400 bg-red-50' : 'border-green-300 bg-green-50 text-green-800'}`}
                        >
                          {row.needsReview && !row.manualCategory && <option value="">— Seleccionar —</option>}
                          {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </td>
                      <td className="px-2 py-2 text-center">
                        {row.possibleDuplicate && (
                          <span
                            title={`Posible duplicado: ${row.possibleDuplicate}`}
                            className="inline-block text-orange-500 cursor-help text-sm"
                          >⚠️</span>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <button
                          onClick={() => setBnbRows(prev => prev.filter((_, i) => i !== idx))}
                          className="text-gray-300 hover:text-red-400 transition-colors"
                          title="Excluir este movimiento"
                        ><X size={14} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100">
              {bnbError && <p className="text-red-500 text-sm">{bnbError}</p>}
              {!bnbError && <p className="text-xs text-gray-400">Los duplicados ya registrados fueron omitidos automáticamente.</p>}
              <div className="flex gap-3 ml-auto">
                <button onClick={() => {
                  if (bnbRows.length > 0 && !window.confirm(`¿Descartar los ${bnbRows.length} movimientos pendientes?`)) return;
                  setBnbModalOpen(false); setBnbRows([]); setBnbError(''); setBnbFromDate(''); setBnbFromTime('');
                }}
                  className="px-4 py-2 text-sm font-medium text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors">
                  {bnbRows.length > 0 ? 'Descartar pendientes' : 'Cancelar'}
                </button>
                <button onClick={handleBnbImport} disabled={bnbImporting}
                  className="px-5 py-2 text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors disabled:opacity-50">
                  {bnbImporting ? 'Importando...' : `Importar ${bnbFromDate ? bnbRows.filter(r => `${r.fecha}T${r.hora || '00:00'}` > `${bnbFromDate}T${bnbFromTime || '00:00'}`).length : bnbRows.length} movimientos`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Personal Excel analysis modal ── */}
      {personalModalOpen && (() => {
        const activeRows = personalRows.filter((_, i) => !personalExcluded.has(i));
        const months = groupByMonth(activeRows);
        const grandTotal = activeRows.reduce((s, r) => s + r.monto, 0);
        const excludedTotal = personalRows.filter((_, i) => personalExcluded.has(i)).reduce((s, r) => s + r.monto, 0);

        function printReport() {
          const kw = personalKeyword || 'mauri';
          const now = new Date().toLocaleDateString('es-BO', { day: 'numeric', month: 'long', year: 'numeric' });
          const monthRows = months.map(m => `
            <tr>
              <td style="padding:10px 16px;font-weight:600;color:#1f2937">${m.label}</td>
              <td style="padding:10px 16px;text-align:center;color:#6b7280">${m.count}</td>
              <td style="padding:10px 16px;text-align:right;font-weight:700;color:#5b21b6;font-size:15px">Bs. ${fmt(m.total)}</td>
            </tr>`).join('');
          const detailRows = activeRows.map(r => `
            <tr>
              <td style="padding:7px 16px;color:#6b7280;white-space:nowrap">${r.fecha}</td>
              <td style="padding:7px 16px;color:#374151;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${r.detalle}</td>
              <td style="padding:7px 16px;text-align:right;font-weight:600;color:#1f2937">Bs. ${fmt(r.monto)}</td>
            </tr>`).join('');

          const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"/>
            <title>Reporte gastos personales</title>
            <style>
              body { font-family: -apple-system, Arial, sans-serif; color: #111; margin: 0; padding: 32px 40px; }
              h1 { font-size: 22px; font-weight: 800; color: #1f2937; margin: 0 0 4px; }
              .sub { font-size: 12px; color: #9ca3af; margin-bottom: 28px; }
              h2 { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: #6b7280; margin: 28px 0 8px; }
              table { width: 100%; border-collapse: collapse; }
              thead tr { background: #f3f4f6; }
              th { padding: 8px 16px; text-align: left; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #9ca3af; }
              th:last-child { text-align: right; }
              tbody tr { border-bottom: 1px solid #f3f4f6; }
              tbody tr:nth-child(even) { background: #fafafa; }
              .total-box { margin-top: 28px; text-align: right; border-top: 2px solid #e5e7eb; padding-top: 16px; }
              .total-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: #9ca3af; }
              .total-amount { font-size: 28px; font-weight: 800; color: #5b21b6; margin-top: 4px; }
              ${personalExcluded.size > 0 ? `.excl { font-size:11px; color:#9ca3af; margin-top:6px; }` : ''}
              @media print { body { padding: 20px 28px; } }
            </style></head><body>
            <h1>Reporte de gastos personales</h1>
            <p class="sub">Filtrado por "${kw}" · Generado el ${now}</p>

            <h2>Resumen por mes</h2>
            <table>
              <thead><tr><th>Mes</th><th style="text-align:center">Transacciones</th><th style="text-align:right">Total</th></tr></thead>
              <tbody>${monthRows}</tbody>
            </table>

            <h2>Detalle de transacciones (${activeRows.length})</h2>
            <table>
              <thead><tr><th>Fecha</th><th>Detalle</th><th style="text-align:right">Monto</th></tr></thead>
              <tbody>${detailRows}</tbody>
            </table>

            <div class="total-box">
              <div class="total-label">Total gastado</div>
              <div class="total-amount">Bs. ${fmt(grandTotal)}</div>
              ${personalExcluded.size > 0 ? `<p class="excl">${personalExcluded.size} transacciones excluidas (Bs. ${fmt(excludedTotal)}) no están incluidas en el total.</p>` : ''}
            </div>
            <script>window.onload=()=>{window.print();}<\/script>
            </body></html>`;

          const w = window.open('', '_blank');
          if (w) { w.document.write(html); w.document.close(); }
        }
        return (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col" style={{ maxHeight: '90vh' }}>

              {/* Header */}
              <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 flex-shrink-0">
                <div>
                  <h2 className="text-base font-bold text-gray-900">Gastos personales — Reporte</h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Filtrado por <span className="font-semibold text-violet-600">"{personalKeyword || 'mauri'}"</span>
                    {' · '}{activeRows.length} transacciones · {months.length} mes{months.length !== 1 ? 'es' : ''}
                    {personalExcluded.size > 0 && <span className="text-gray-300"> · {personalExcluded.size} excluidas</span>}
                  </p>
                </div>
                <button onClick={() => { setPersonalModalOpen(false); setPersonalRows([]); }} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
              </div>

              {/* Toolbar */}
              <div className="px-6 py-3 border-b border-gray-100 flex-shrink-0 flex items-center gap-3">
                <label className="text-xs font-semibold text-gray-500 whitespace-nowrap">Buscar por:</label>
                <input type="text" value={personalKeyword} onChange={e => setPersonalKeyword(e.target.value)}
                  placeholder="mauri"
                  className="w-32 border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-violet-400" />
                <div className="flex bg-gray-100 rounded-lg p-0.5 ml-2">
                  <button onClick={() => setPersonalView('months')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${personalView === 'months' ? 'bg-white shadow text-violet-700' : 'text-gray-500 hover:text-gray-700'}`}>
                    Por mes
                  </button>
                  <button onClick={() => setPersonalView('detail')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${personalView === 'detail' ? 'bg-white shadow text-violet-700' : 'text-gray-500 hover:text-gray-700'}`}>
                    Detalle
                  </button>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <button onClick={printReport}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 rounded-lg transition-colors whitespace-nowrap">
                    🖨️ Imprimir / PDF
                  </button>
                  <button onClick={() => personalFileRef.current?.click()}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-violet-100 text-violet-700 hover:bg-violet-200 rounded-lg transition-colors whitespace-nowrap">
                    <Upload size={12} /> Agregar archivos
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="overflow-y-auto flex-1 px-6 py-4">
                {personalRows.length === 0 ? (
                  <p className="text-center text-gray-400 py-8 text-sm">No se encontraron coincidencias.</p>
                ) : personalView === 'months' ? (
                  <div className="space-y-2">
                    {months.map(m => (
                      <div key={m.key} className="flex items-center justify-between bg-gray-50 rounded-xl px-4 py-3 hover:bg-violet-50 transition-colors cursor-pointer"
                        onClick={() => setPersonalView('detail')}>
                        <div>
                          <p className="text-sm font-bold text-gray-800">{m.label}</p>
                          <p className="text-xs text-gray-400">{m.count} transacción{m.count !== 1 ? 'es' : ''}</p>
                        </div>
                        <p className="text-lg font-bold text-violet-700">Bs. {fmt(m.total)}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-gray-400 border-b border-gray-100">
                        <th className="text-left py-1.5 pr-3 font-semibold">Fecha</th>
                        <th className="text-left py-1.5 pr-3 font-semibold">Detalle</th>
                        <th className="text-right py-1.5 pr-2 font-semibold">Monto (Bs.)</th>
                        <th className="w-6" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {personalRows.map((row, i) => {
                        const excluded = personalExcluded.has(i);
                        return (
                          <tr key={i} className={excluded ? 'opacity-35' : ''}>
                            <td className="py-1.5 pr-3 text-gray-500 whitespace-nowrap">{row.fecha}</td>
                            <td className={`py-1.5 pr-3 max-w-[280px] truncate ${excluded ? 'line-through text-gray-400' : 'text-gray-700'}`} title={row.detalle}>{row.detalle}</td>
                            <td className={`py-1.5 pr-2 text-right font-semibold ${excluded ? 'text-gray-400' : 'text-gray-900'}`}>{fmt(row.monto)}</td>
                            <td className="py-1.5">
                              <button
                                onClick={() => setPersonalExcluded(prev => { const n = new Set(prev); n.has(i) ? n.delete(i) : n.add(i); return n; })}
                                title={excluded ? 'Incluir' : 'Excluir del total'}
                                className={`transition-colors ${excluded ? 'text-violet-400 hover:text-violet-600' : 'text-gray-200 hover:text-red-400'}`}>
                                {excluded ? '↩' : '✕'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100 bg-gray-50 rounded-b-2xl flex-shrink-0">
                <div>
                  <p className="text-sm text-gray-500">{activeRows.length} transacciones · {months.length} meses</p>
                  {personalExcluded.size > 0 && (
                    <p className="text-xs text-gray-400 mt-0.5">
                      {personalExcluded.size} excluidas (Bs. {fmt(excludedTotal)})
                      <button onClick={() => setPersonalExcluded(new Set())} className="ml-2 text-violet-500 hover:text-violet-700 underline">restaurar</button>
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold mb-0.5">Total gastado</p>
                  <p className="text-2xl font-bold text-violet-700">Bs. {fmt(grandTotal)}</p>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
