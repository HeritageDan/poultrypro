-- PoultryPro core schema. Money = integer FCFA. Every farm table carries farm_id for RLS.
create extension if not exists "pgcrypto";

create table farms (id uuid primary key default gen_random_uuid(), name text not null, currency text not null default 'XAF', locale text not null default 'en', created_at timestamptz default now());
create table profiles (id uuid primary key references auth.users on delete cascade, full_name text, phone text);
create table farm_members (farm_id uuid references farms on delete cascade, user_id uuid references auth.users on delete cascade, role text not null check (role in ('owner','manager','worker')), primary key (farm_id,user_id));

create or replace function is_farm_member(f uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists (select 1 from farm_members where farm_id=f and user_id=auth.uid()) $$;
create or replace function farm_role(f uuid) returns text language sql stable security definer set search_path=public as
$$ select role from farm_members where farm_id=f and user_id=auth.uid() $$;

create table batches (
  id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade,
  code text not null, name text not null, acquisition_date date not null,
  chicks_purchased int not null check (chicks_purchased>0), supplier text, breed text,
  cost_per_chick bigint not null check (cost_per_chick>=0), start_avg_weight_g numeric,
  housing_location text, planned_days int, target_weight_kg numeric, expected_sale_date date,
  status text not null default 'planned' check (status in ('planned','active','completed','archived')),
  completed_at timestamptz, created_at timestamptz default now(), unique (farm_id, code));

create table daily_production (
  id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade,
  batch_id uuid not null references batches on delete cascade, record_date date not null, shift text not null default 'day',
  opening_population int not null check (opening_population>=0),
  deaths int not null default 0 check (deaths>=0), culls int not null default 0 check (culls>=0),
  additions int not null default 0 check (additions>=0), transfers_out int not null default 0 check (transfers_out>=0), transfers_in int not null default 0 check (transfers_in>=0),
  closing_population int generated always as (opening_population-deaths-culls+additions-transfers_out+transfers_in) stored,
  feed_kg numeric not null default 0 check (feed_kg>=0), avg_weight_g numeric, water_l numeric, temperature_c numeric, health_notes text, notes text,
  created_at timestamptz default now(),
  check (opening_population-deaths-culls+additions-transfers_out+transfers_in >= 0),
  unique (batch_id, record_date, shift));

create table feed_types (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, name text not null, stage text check (stage in ('starter','grower','finisher','other')));
create table feed_purchases (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, feed_type_id uuid not null references feed_types, batch_id uuid references batches, purchase_date date not null, supplier text, quantity_kg numeric not null check (quantity_kg>0), total_price bigint not null check (total_price>=0));
create table feed_consumption (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, batch_id uuid not null references batches, feed_type_id uuid not null references feed_types, consumed_on date not null, quantity_kg numeric not null check (quantity_kg>=0), wasted_kg numeric not null default 0);

create table expenses (
  id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade,
  batch_id uuid references batches, expense_date date not null,
  category text not null, description text, quantity numeric, unit text, unit_price bigint,
  total_amount bigint not null check (total_amount>=0),
  cost_type text not null default 'direct' check (cost_type in ('direct','overhead','capital')),
  useful_life_days int, residual_value bigint default 0, -- capital items: depreciated, allocated by days in use
  supplier text, payment_status text not null default 'paid' check (payment_status in ('paid','partial','unpaid')),
  recurring_rule text, notes text, created_by uuid, created_at timestamptz default now(),
  check (cost_type<>'capital' or useful_life_days>0));

create table inventory_items (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, name text not null, category text not null, unit text not null, reorder_level numeric default 0);
create table inventory_movements (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, item_id uuid not null references inventory_items, batch_id uuid references batches, moved_on date not null, quantity numeric not null, reason text not null check (reason in ('purchase','consumption','adjustment','waste')), unit_cost bigint, notes text);
create view inventory_stock as select item_id, farm_id, sum(quantity) as stock from inventory_movements group by item_id, farm_id;

create table health_records (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, batch_id uuid not null references batches, record_date date not null, kind text not null check (kind in ('vaccination','medication','disease','vet_visit','biosecurity')), description text, product text, withdrawal_days int, cost bigint default 0, vet_name text, notes text);
create table vaccination_schedules (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, batch_id uuid not null references batches, vaccine text not null, due_day int not null, done_on date, notes text);

create table customers (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, name text not null, phone text, customer_type text, location text);
create table sales (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, customer_id uuid references customers, sale_date date not null,
  status text not null default 'active' check (status in ('reserved','active','cancelled')), sale_format text not null check (sale_format in ('live','dressed')),
  discount bigint not null default 0, extra_charges bigint not null default 0, payment_method text, cancelled_reason text, created_at timestamptz default now());
create table sale_items (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, sale_id uuid not null references sales on delete cascade, batch_id uuid not null references batches,
  birds int not null check (birds>0), avg_weight_kg numeric, unit_price bigint not null check (unit_price>=0));
create table payments (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, sale_id uuid not null references sales, paid_on date not null, amount bigint not null, method text, notes text); -- negative amount = refund

create table market_prices (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, observed_on date not null, source text, price_per_bird bigint not null, sale_format text not null default 'live');
create table demand_estimates (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, batch_id uuid not null references batches, price bigint not null, expected_birds int not null check (expected_birds>=0), created_at timestamptz default now());
create table pricing_scenarios (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, batch_id uuid not null references batches, name text, inputs jsonb not null, results jsonb not null, approved_price bigint, approved_by uuid, approved_at timestamptz, created_at timestamptz default now());
create table batch_reports (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, batch_id uuid not null references batches, snapshot jsonb not null, generated_at timestamptz default now());
create table audit_logs (id bigserial primary key, farm_id uuid, table_name text not null, row_id uuid, action text not null, old_data jsonb, new_data jsonb, user_id uuid default auth.uid(), at timestamptz default now());

create index on daily_production (batch_id, record_date);
create index on expenses (batch_id); create index on sale_items (batch_id); create index on sales (farm_id, sale_date);
create index on payments (sale_id); create index on inventory_movements (item_id);

-- Birds available for sale/reservation in a batch
create or replace function batch_available_birds(b uuid) returns int language sql stable as $$
  select (select chicks_purchased from batches where id=b)
   - coalesce((select sum(deaths+culls+transfers_out-additions-transfers_in) from daily_production where batch_id=b),0)
   - coalesce((select sum(si.birds) from sale_items si join sales s on s.id=si.sale_id where si.batch_id=b and s.status in ('active','reserved')),0) $$;

create or replace function trg_no_oversell() returns trigger language plpgsql as $$
begin
  if (select status from sales where id=new.sale_id) <> 'cancelled' then
    if batch_available_birds(new.batch_id) + (case when tg_op='UPDATE' then old.birds else 0 end) < new.birds then
      raise exception 'Cannot sell % birds: only % available', new.birds, batch_available_birds(new.batch_id); end if; end if;
  return new; end $$;
create trigger no_oversell before insert or update on sale_items for each row execute function trg_no_oversell();

create or replace function trg_audit() returns trigger language plpgsql security definer as $$
begin
  insert into audit_logs(farm_id, table_name, row_id, action, old_data, new_data)
  values (coalesce((to_jsonb(new)->>'farm_id'),(to_jsonb(old)->>'farm_id'))::uuid, tg_table_name, coalesce((to_jsonb(new)->>'id'),(to_jsonb(old)->>'id'))::uuid, tg_op,
          case when tg_op<>'INSERT' then to_jsonb(old) end, case when tg_op<>'DELETE' then to_jsonb(new) end);
  return coalesce(new, old); end $$;
do $$ declare t text; begin
  foreach t in array array['expenses','sales','sale_items','payments','batches','daily_production'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on %1$s for each row execute function trg_audit()', t); end loop; end $$;

-- RLS: members read/write their farm; audit logs read-only; farms/members managed by owner.
do $$ declare t text; begin
  foreach t in array array['batches','daily_production','feed_types','feed_purchases','feed_consumption','expenses','inventory_items','inventory_movements','health_records','vaccination_schedules','customers','sales','sale_items','payments','market_prices','demand_estimates','pricing_scenarios','batch_reports'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "%1$s_rw" on %1$I for all using (is_farm_member(farm_id)) with check (is_farm_member(farm_id))', t); end loop; end $$;
alter table audit_logs enable row level security;
create policy audit_read on audit_logs for select using (farm_id is not null and farm_role(farm_id) in ('owner','manager'));
alter table farms enable row level security; create policy farms_read on farms for select using (is_farm_member(id));
create policy farms_owner_update on farms for update using (farm_role(id)='owner');
alter table farm_members enable row level security; create policy members_read on farm_members for select using (is_farm_member(farm_id));
create policy members_owner on farm_members for all using (farm_role(farm_id)='owner') with check (farm_role(farm_id)='owner');
alter table profiles enable row level security; create policy profiles_self on profiles for all using (id=auth.uid()) with check (id=auth.uid());
-- Workers should not delete financial rows: tighten per-role policies in migration 002.
