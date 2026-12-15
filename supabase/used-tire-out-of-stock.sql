-- Out-of-stock used tires.
-- Paste this into the Supabase SQL editor and run it once.
--
-- A tire leaves usedtireinventory or usedtireinventory_dev when its quantity
-- reaches 0. The same tire returns to that inventory table when a later
-- insert or update gives it a quantity above 0.

create table if not exists public.usedtireinventory_out_of_stock (
  id bigint primary key,
  brand text,
  tire_size text,
  current_stock integer not null default 0,
  row_data jsonb not null,
  out_of_stock_at timestamptz not null default now()
);

create table if not exists public.usedtireinventory_dev_out_of_stock (
  id text primary key,
  brand text,
  tire_size text,
  current_stock integer not null default 0,
  row_data jsonb not null,
  out_of_stock_at timestamptz not null default now()
);

create index if not exists usedtireinventory_out_of_stock_at_idx
  on public.usedtireinventory_out_of_stock (out_of_stock_at desc);

create index if not exists usedtireinventory_dev_out_of_stock_at_idx
  on public.usedtireinventory_dev_out_of_stock (out_of_stock_at desc);

alter table public.usedtireinventory_out_of_stock enable row level security;
alter table public.usedtireinventory_dev_out_of_stock enable row level security;

create or replace function public.used_tire_stock_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  parked text;
begin
  parked := TG_TABLE_NAME || '_out_of_stock';

  if coalesce(NEW.current_stock, 0) <= 0 then
    execute format(
      'insert into public.%I (id, brand, tire_size, current_stock, row_data, out_of_stock_at)
       values ($1, $2, $3, 0, $4, now())
       on conflict (id) do update
         set brand = excluded.brand,
             tire_size = excluded.tire_size,
             current_stock = 0,
             row_data = excluded.row_data,
             out_of_stock_at = now()',
      parked
    )
    using NEW.id, NEW.brand, NEW.tire_size, to_jsonb(NEW);

    execute format('delete from public.%I where id = $1', TG_TABLE_NAME)
    using NEW.id;
  else
    execute format('delete from public.%I where id = $1', parked)
    using NEW.id;
  end if;

  return null;
end;
$$;

drop trigger if exists usedtireinventory_stock_lifecycle on public.usedtireinventory;
create trigger usedtireinventory_stock_lifecycle
after insert or update of current_stock on public.usedtireinventory
for each row
execute function public.used_tire_stock_lifecycle();

do $$
begin
  if to_regclass('public.usedtireinventory_dev') is null then
    return;
  end if;

  execute 'drop trigger if exists usedtireinventory_dev_stock_lifecycle on public.usedtireinventory_dev';
  execute '
    create trigger usedtireinventory_dev_stock_lifecycle
    after insert or update of current_stock on public.usedtireinventory_dev
    for each row
    execute function public.used_tire_stock_lifecycle()
  ';
end;
$$;

create or replace function public.restore_out_of_stock_used_tire(
  source_table text,
  tire_id text,
  next_stock integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  parked text;
  payload jsonb;
  restored jsonb;
begin
  if source_table not in ('usedtireinventory', 'usedtireinventory_dev') then
    raise exception 'Unknown inventory table';
  end if;
  if coalesce(next_stock, 0) <= 0 then
    raise exception 'Restored stock must be greater than zero';
  end if;

  parked := source_table || '_out_of_stock';
  execute format('select row_data from public.%I where id::text = $1', parked)
    into payload
    using tire_id;

  if payload is null then
    return null;
  end if;

  payload := payload || jsonb_build_object(
    'current_stock', next_stock,
    'updated_at', now()
  );

  execute format(
    'insert into public.%1$I
     select (jsonb_populate_record(null::public.%1$I, $1)).*
     returning to_jsonb(%1$I)',
    source_table
  )
  into restored
  using payload;

  return restored;
end;
$$;

revoke all on function public.used_tire_stock_lifecycle() from public, anon, authenticated;
revoke all on function public.restore_out_of_stock_used_tire(text, text, integer) from public, anon, authenticated;
grant execute on function public.restore_out_of_stock_used_tire(text, text, integer) to service_role;

-- Move tires that are already at zero into the out-of-stock tables.
update public.usedtireinventory
set current_stock = current_stock
where coalesce(current_stock, 0) <= 0;

do $$
begin
  if to_regclass('public.usedtireinventory_dev') is null then
    return;
  end if;

  update public.usedtireinventory_dev
  set current_stock = current_stock
  where coalesce(current_stock, 0) <= 0;
end;
$$;
