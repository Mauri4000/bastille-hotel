-- QR payments (BNB API Market - QR Simple)
-- Run in the Supabase SQL Editor. RLS + GRANT are in the same block on purpose.

create table if not exists public.qr_payments (
  id               uuid primary key default gen_random_uuid(),
  bnb_qr_id        bigint,                         -- id returned by BNB (or fake id in mock mode)
  reservation_id   uuid,
  room_id          text,
  amount           numeric(12,2) not null check (amount > 0),
  currency         text not null default 'BOB',
  gloss            text,
  status           text not null default 'pending'  -- pending | paid | expired | error | cancelled
                   check (status in ('pending','paid','expired','error','cancelled')),
  voucher_id       text,                            -- bancarization code returned by BNB when paid
  source_bank      text,
  origin_name      text,
  mock             boolean not null default false,  -- true when created in mock mode
  expires_at       timestamptz,
  paid_at          timestamptz,
  created_by       uuid,
  created_at       timestamptz not null default now()
);

create index if not exists qr_payments_reservation_idx on public.qr_payments (reservation_id);
create index if not exists qr_payments_bnb_qr_idx      on public.qr_payments (bnb_qr_id);

alter table public.qr_payments enable row level security;

drop policy if exists "qr_payments_select" on public.qr_payments;
drop policy if exists "qr_payments_insert" on public.qr_payments;
drop policy if exists "qr_payments_update" on public.qr_payments;

create policy "qr_payments_select"
  on public.qr_payments for select
  to authenticated using (true);

-- Rows are created/updated by the Edge Function (service role bypasses RLS),
-- but allow authenticated users to insert/update so the UI can also mark rows.
create policy "qr_payments_insert"
  on public.qr_payments for insert
  to authenticated with check (true);

create policy "qr_payments_update"
  on public.qr_payments for update
  to authenticated using (true) with check (true);

grant select, insert, update on public.qr_payments to authenticated;
