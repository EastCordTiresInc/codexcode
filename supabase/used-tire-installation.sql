-- Used tire orders that include shop or mobile installation.
-- Run once in the Supabase SQL editor. Safe to run again. Do not drop tables.

alter table public.appointment_bookings
  add column if not exists used_tire_order_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'appointment_bookings_used_tire_order_id_fkey'
  ) then
    alter table public.appointment_bookings
      add constraint appointment_bookings_used_tire_order_id_fkey
      foreign key (used_tire_order_id) references public.used_tire_orders(id);
  end if;
end $$;

create index if not exists appointment_bookings_used_tire_order_id_idx
  on public.appointment_bookings (used_tire_order_id);

create table if not exists public.used_tire_installations (
  id uuid primary key default gen_random_uuid(),
  used_tire_order_id uuid not null unique references public.used_tire_orders(id) on delete cascade,
  appointment_id uuid references public.appointment_bookings(id) on delete set null,
  install_location text not null check (install_location in ('shop', 'mobile')),
  vehicle_plate_number text not null,
  preferred_date date not null,
  preferred_time_window text not null,
  full_service_address text not null,
  city text not null,
  postal_code text,
  service_subtotal numeric(10,2) not null,
  hst_amount numeric(10,2) not null,
  total_with_hst numeric(10,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.used_tire_installations enable row level security;

drop policy if exists "Customers can read own used tire installations" on public.used_tire_installations;
create policy "Customers can read own used tire installations"
on public.used_tire_installations for select
using (
  exists (
    select 1
    from public.used_tire_orders orders
    where orders.id = used_tire_installations.used_tire_order_id
      and orders.customer_id = auth.uid()
  )
);

create index if not exists used_tire_installations_appointment_id_idx
  on public.used_tire_installations (appointment_id);
