import { useEffect, useRef, useState } from 'react';
import { X, CheckCircle2, Loader2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';

export interface QrPaidResult {
  paymentId: string;
  voucherId: string | null;
  amount: number;
  mock: boolean;
}

interface Props {
  amount: number;
  gloss: string;
  reservationId?: string;
  roomId?: string;
  /** Called once when the bank confirms the payment. */
  onPaid: (r: QrPaidResult) => void;
  /** Called when the modal is closed (after paid or after cancelling). */
  onClose: () => void;
}

type Phase = 'creating' | 'waiting' | 'paid' | 'expired' | 'error';

const POLL_MS = 3000;

export default function QrPayModal({ amount, gloss, reservationId, roomId, onPaid, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>('creating');
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [mock, setMock] = useState(false);
  const [voucher, setVoucher] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const paymentIdRef = useRef<string | null>(null);
  const startedRef = useRef(false);
  const paidRef = useRef(false);

  // create the QR once
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    (async () => {
      const { data, error } = await supabase.functions.invoke('bnb-qr', {
        body: { action: 'create', amount, gloss, reservationId, roomId },
      });
      if (error || !data?.paymentId) {
        setErrMsg((data as { error?: string } | null)?.error ?? error?.message ?? 'No se pudo generar el QR');
        setPhase('error');
        return;
      }
      paymentIdRef.current = data.paymentId;
      setQrImage(data.qrImage);
      setMock(!!data.mock);
      setPhase('waiting');
    })();
  }, [amount, gloss, reservationId, roomId]);

  // poll the status while waiting
  useEffect(() => {
    if (phase !== 'waiting') return;
    const timer = setInterval(async () => {
      if (!paymentIdRef.current || paidRef.current) return;
      const { data } = await supabase.functions.invoke('bnb-qr', {
        body: { action: 'status', paymentId: paymentIdRef.current },
      });
      if (!data?.status) return;
      if (data.status === 'paid') handlePaid(data.voucherId ?? null);
      else if (data.status === 'expired') setPhase('expired');
      else if (data.status === 'error') { setErrMsg('El banco reportó un error con este QR'); setPhase('error'); }
    }, POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  function handlePaid(voucherId: string | null) {
    if (paidRef.current) return;
    paidRef.current = true;
    setVoucher(voucherId);
    setPhase('paid');
    onPaid({ paymentId: paymentIdRef.current!, voucherId, amount, mock });
  }

  async function cancelAndClose() {
    if (paymentIdRef.current && !paidRef.current && phase === 'waiting') {
      await supabase.functions.invoke('bnb-qr', { body: { action: 'cancel', paymentId: paymentIdRef.current } });
    }
    onClose();
  }

  async function simulatePay() {
    if (!paymentIdRef.current) return;
    const { data } = await supabase.functions.invoke('bnb-qr', {
      body: { action: 'mock_pay', paymentId: paymentIdRef.current },
    });
    if (data?.status === 'paid') handlePaid(data.voucherId ?? null);
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
          <div>
            <p className="font-bold text-gray-900">Pago con QR</p>
            <p className="text-xs text-gray-500 truncate max-w-[240px]">{gloss}</p>
          </div>
          <button onClick={cancelAndClose} className="p-1 rounded-lg hover:bg-gray-100 text-gray-500" aria-label="Cerrar">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 text-center space-y-3">
          <p className="text-2xl font-extrabold text-gray-900">Bs. {amount.toFixed(2)}</p>

          {phase === 'creating' && (
            <div className="h-64 flex flex-col items-center justify-center text-gray-500 gap-2">
              <Loader2 className="w-8 h-8 animate-spin" />
              <span className="text-sm">Generando QR...</span>
            </div>
          )}

          {(phase === 'waiting' || phase === 'expired') && qrImage && (
            <div className="relative inline-block">
              <img src={qrImage} alt="QR de pago" className={`w-64 h-64 mx-auto rounded-lg border border-gray-200 ${phase === 'expired' ? 'opacity-30' : ''}`} />
              {phase === 'expired' && (
                <span className="absolute inset-0 flex items-center justify-center font-bold text-red-600">QR expirado</span>
              )}
            </div>
          )}

          {phase === 'waiting' && (
            <p className="text-sm text-blue-600 font-semibold flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Esperando el pago...
            </p>
          )}

          {phase === 'paid' && (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-green-600">
              <CheckCircle2 className="w-20 h-20" />
              <p className="text-lg font-bold">Pago recibido</p>
              {voucher && <p className="text-xs text-gray-500">Voucher: {voucher}</p>}
              {mock && <p className="text-xs text-amber-600 font-semibold">(simulado, no hubo dinero real)</p>}
            </div>
          )}

          {phase === 'error' && (
            <div className="h-40 flex flex-col items-center justify-center gap-2 text-red-600">
              <p className="font-bold">No se pudo completar</p>
              <p className="text-xs text-gray-500">{errMsg}</p>
            </div>
          )}

          {mock && phase === 'waiting' && (
            <button onClick={simulatePay}
              className="w-full text-xs font-semibold py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100">
              Modo prueba: simular que el cliente pagó
            </button>
          )}
        </div>

        <div className="px-4 pb-4">
          {phase === 'paid' ? (
            <button onClick={onClose} className="w-full py-2.5 rounded-xl bg-green-500 hover:bg-green-400 text-white font-bold text-sm">
              Continuar
            </button>
          ) : (
            <button onClick={cancelAndClose} className="w-full py-2.5 rounded-xl border border-gray-200 text-gray-600 font-semibold text-sm hover:bg-gray-50">
              {phase === 'waiting' ? 'Cancelar QR' : 'Cerrar'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
