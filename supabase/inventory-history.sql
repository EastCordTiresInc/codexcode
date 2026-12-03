-- Inventory edits made from the admin inventory page.
-- The service role writes and reads these rows. Customers cannot.

create table if not exists public.inventory_history (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  staff_email text not null default '',
  website_id text not null default '',
  tire text not null default '',
  change text not null default '',
  written_to text not null default ''
);

create index if not exists inventory_history_created_at_idx
  on public.inventory_history (created_at desc);

alter table public.inventory_history enable row level security;
