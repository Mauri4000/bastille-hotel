// Supabase Edge Function: bnb-qr
// Integrates BNB "API Market - QR Simple" (create QR, check status, cancel).
//
// Secrets (set them yourself in Supabase, never in the repo or the frontend):
//   BNB_ACCOUNT_ID          accountId given by BNB
//   BNB_AUTHORIZATION_ID    authorizationId (already changed via UpdateCredentials)
//   BNB_AUTH_BASE_URL       e.g. https://<host>/ClientAuthentication.API/api/v1/auth
//   BNB_QR_BASE_URL         e.g. https://<host>/QRSimple.API/api/v1/main
//   BNB_DESTINATION_ACCOUNT 1 = BOB account (default), 2 = USD account
//   BNB_MOCK                "true" to force mock mode (also used automatically when credentials are missing)
//
// Actions (POST JSON):
//   { action: 'create', amount, gloss, reservationId?, roomId? }  -> { paymentId, qrImage, mock, expiresAt }
//   { action: 'status', paymentId }                               -> { status, voucherId? }
//   { action: 'cancel', paymentId }                               -> { status }
//   { action: 'mock_pay', paymentId }                             -> only in mock mode, marks it as paid

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

const env = (k: string) => Deno.env.get(k) ?? '';

const ACCOUNT_ID    = env('BNB_ACCOUNT_ID');
const AUTH_ID       = env('BNB_AUTHORIZATION_ID');
const AUTH_BASE     = env('BNB_AUTH_BASE_URL').replace(/\/$/, '');
const QR_BASE       = env('BNB_QR_BASE_URL').replace(/\/$/, '');
const DEST_ACCOUNT  = env('BNB_DESTINATION_ACCOUNT') || '1';
const MOCK = env('BNB_MOCK') === 'true' || !ACCOUNT_ID || !AUTH_ID || !AUTH_BASE || !QR_BASE;

// ── BNB token (cached in memory while the instance is warm) ──
let cachedToken: { value: string; exp: number } | null = null;

function jwtExp(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : 0;
  } catch { return 0; }
}

async function getToken(): Promise<string> {
  if (cachedToken && cachedToken.exp - 60_000 > Date.now()) return cachedToken.value;
  const r = await fetch(`${AUTH_BASE}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ACCOUNT_ID, password: AUTH_ID }),
  });
  const data = await r.json();
  if (!data?.success || !data?.message) throw new Error('BNB token: ' + (data?.message ?? r.status));
  cachedToken = { value: data.message, exp: jwtExp(data.message) || Date.now() + 10 * 60_000 };
  return cachedToken.value;
}

async function bnb(path: string, body: unknown) {
  const token = await getToken();
  const r = await fetch(`${QR_BASE}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return await r.json();
}

// Date (YYYY-MM-DD) in La Paz time, +days
function laPazDate(plusDays = 0): string {
  const d = new Date(Date.now() + plusDays * 86400000);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' });
}

function mockImage(amount: number, gloss: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="260" viewBox="0 0 260 260">
<rect width="260" height="260" fill="#fff"/><rect x="10" y="10" width="240" height="240" fill="none" stroke="#111" stroke-width="6" stroke-dasharray="14 8"/>
<text x="130" y="105" font-family="Arial" font-size="20" font-weight="700" text-anchor="middle" fill="#111">QR DE PRUEBA</text>
<text x="130" y="140" font-family="Arial" font-size="16" text-anchor="middle" fill="#444">Bs. ${amount.toFixed(2)}</text>
<text x="130" y="170" font-family="Arial" font-size="11" text-anchor="middle" fill="#888">${gloss.replace(/[<>&]/g, '').slice(0, 34)}</text>
<text x="130" y="205" font-family="Arial" font-size="11" text-anchor="middle" fill="#c00">sin conexion al BNB</text></svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // ── only signed-in users of the app ──
  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData } = await userClient.auth.getUser();
  if (!userData?.user) return json({ error: 'Unauthorized' }, 401);

  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }

  try {
    // ─────────── create ───────────
    if (body.action === 'create') {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) return json({ error: 'Invalid amount' }, 400);
      const gloss = String(body.gloss ?? '').slice(0, 100) || 'Pago hospedaje';
      const expDate = laPazDate(1); // BNB expiration works by date
      let bnbQrId: number | null = null;
      let qrImage: string;

      if (MOCK) {
        bnbQrId = Math.floor(Date.now() / 1000);
        qrImage = mockImage(amount, gloss);
      } else {
        const res = await bnb('getQRWithImageAsync', {
          currency: 'BOB',
          gloss,
          amount,
          singleUse: true,
          expirationDate: expDate,
          additionalData: String(body.reservationId ?? ''),
          destinationAccountId: DEST_ACCOUNT,
        });
        if (!res?.success) return json({ error: res?.message ?? 'BNB error' }, 502);
        bnbQrId = Number(res.id);
        qrImage = `data:image/png;base64,${res.qr}`;
      }

      const { data: row, error } = await admin.from('qr_payments').insert({
        bnb_qr_id: bnbQrId,
        reservation_id: body.reservationId ?? null,
        room_id: body.roomId ?? null,
        amount, currency: 'BOB', gloss,
        status: 'pending',
        mock: MOCK,
        expires_at: `${expDate}T23:59:59-04:00`,
        created_by: userData.user.id,
      }).select('id, expires_at').single();
      if (error) throw error;
      return json({ paymentId: row.id, qrImage, mock: MOCK, expiresAt: row.expires_at });
    }

    // the remaining actions need an existing payment row
    const { data: pay, error: payErr } = await admin.from('qr_payments').select('*').eq('id', body.paymentId).single();
    if (payErr || !pay) return json({ error: 'Payment not found' }, 404);

    // ─────────── status ───────────
    if (body.action === 'status') {
      if (pay.status !== 'pending') return json({ status: pay.status, voucherId: pay.voucher_id });
      if (pay.mock) return json({ status: 'pending' });

      const res = await bnb('getQRStatusAsync', { qrId: pay.bnb_qr_id });
      if (!res?.success) return json({ error: res?.message ?? 'BNB error' }, 502);
      const map: Record<number, string> = { 1: 'pending', 2: 'paid', 3: 'expired', 4: 'error' };
      const status = map[res.statusId] ?? 'pending';
      if (status !== 'pending') {
        await admin.from('qr_payments').update({
          status,
          voucher_id: res.voucherId && res.voucherId !== '0' ? res.voucherId : null,
          paid_at: status === 'paid' ? new Date().toISOString() : null,
        }).eq('id', pay.id);
      }
      return json({ status, voucherId: res.voucherId ?? null });
    }

    // ─────────── cancel ───────────
    if (body.action === 'cancel') {
      if (pay.status !== 'pending') return json({ status: pay.status });
      if (!pay.mock) {
        const res = await bnb('CancelQRByIdAsync', { qrId: pay.bnb_qr_id });
        if (!res?.success) return json({ error: res?.message ?? 'BNB error' }, 502);
      }
      await admin.from('qr_payments').update({ status: 'cancelled' }).eq('id', pay.id);
      return json({ status: 'cancelled' });
    }

    // ─────────── mock_pay (testing only) ───────────
    if (body.action === 'mock_pay') {
      if (!pay.mock) return json({ error: 'Not allowed' }, 403);
      await admin.from('qr_payments').update({
        status: 'paid', paid_at: new Date().toISOString(), voucher_id: 'MOCK-' + String(pay.bnb_qr_id),
      }).eq('id', pay.id);
      return json({ status: 'paid', voucherId: 'MOCK-' + String(pay.bnb_qr_id) });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
