-- Customers' agreed prices
create table customer_prices (id uuid primary key default gen_random_uuid(), farm_id uuid not null references farms on delete cascade, customer_id uuid not null references customers on delete cascade,
  sale_format text not null check (sale_format in ('live','dressed')), unit_price bigint not null check (unit_price>=0), unique (customer_id, sale_format));
alter table customer_prices enable row level security;
create policy customer_prices_rw on customer_prices for all using (is_farm_member(farm_id)) with check (is_farm_member(farm_id));

alter table sales add column if not exists receipt_no int;
create unique index if not exists sales_receipt_uq on sales (farm_id, receipt_no);

-- Per-farm receipt numbers
create or replace function trg_receipt_no() returns trigger language plpgsql security definer set search_path=public as $$
begin perform pg_advisory_xact_lock(hashtext(new.farm_id::text));
  select coalesce(max(receipt_no),0)+1 into new.receipt_no from sales where farm_id=new.farm_id; return new; end $$;
create trigger receipt_no before insert on sales for each row execute function trg_receipt_no();

-- Cross-farm reference guard: a child row may only point at parents of its own farm (RLS alone does not check this)
create or replace function trg_same_farm() returns trigger language plpgsql as $$
declare i int := 0; v uuid; pf uuid;
begin
  while i < tg_nargs loop
    v := (to_jsonb(new)->>tg_argv[i])::uuid;
    if v is not null then execute format('select farm_id from %I where id=$1', tg_argv[i+1]) into pf using v;
      if pf is distinct from new.farm_id then raise exception 'Invalid reference in %', tg_argv[i]; end if; end if;
    i := i + 2; end loop; return new; end $$;
do $$ declare r record; begin
  for r in select * from (values
    ('daily_production','batch_id','batches'),('daily_production','feed_type_id','feed_types'),('feed_purchases','feed_type_id','feed_types'),('feed_purchases','batch_id','batches'),
    ('feed_consumption','batch_id','batches'),('feed_consumption','feed_type_id','feed_types'),('feed_consumption','daily_id','daily_production'),('expenses','batch_id','batches'),
    ('inventory_movements','item_id','inventory_items'),('inventory_movements','batch_id','batches'),('health_records','batch_id','batches'),('vaccination_schedules','batch_id','batches'),
    ('sales','customer_id','customers'),('sale_items','sale_id','sales'),('sale_items','batch_id','batches'),('payments','sale_id','sales'),('demand_estimates','batch_id','batches'),
    ('pricing_scenarios','batch_id','batches'),('batch_reports','batch_id','batches'),('customer_prices','customer_id','customers')) as t(tbl,col,parent) loop
    execute format('create trigger %I before insert or update on %I for each row execute function trg_same_farm(%L,%L)', 'same_farm_'||r.col, r.tbl, r.col, r.parent); end loop; end $$;

create or replace view sale_balances with (security_invoker = true) as
  select s.id as sale_id, s.farm_id, s.customer_id, s.sale_date, s.status, s.sale_format, s.receipt_no, s.discount, s.extra_charges,
    coalesce(i.birds,0)::int as birds, coalesce(i.gross,0)::bigint as gross,
    (coalesce(i.gross,0) - s.discount + s.extra_charges)::bigint as total, coalesce(p.paid,0)::bigint as paid,
    (coalesce(i.gross,0) - s.discount + s.extra_charges - coalesce(p.paid,0))::bigint as outstanding
  from sales s
  left join lateral (select sum(birds) as birds, sum(birds*unit_price) as gross from sale_items where sale_id=s.id) i on true
  left join lateral (select sum(amount) as paid from payments where sale_id=s.id) p on true;

create or replace view batch_bird_balance with (security_invoker = true) as
  select x.*, x.chicks_purchased - x.deaths - x.culls + x.net_other - x.sold as alive_unsold,
         x.chicks_purchased - x.deaths - x.culls + x.net_other - x.sold - x.reserved as available from (
    select b.id as batch_id, b.farm_id, b.code, b.status, b.chicks_purchased,
      coalesce(d.deaths,0)::int as deaths, coalesce(d.culls,0)::int as culls, coalesce(d.net_other,0)::int as net_other,
      coalesce(s.sold,0)::int as sold, coalesce(s.reserved,0)::int as reserved
    from batches b
    left join lateral (select sum(deaths) as deaths, sum(culls) as culls, sum(additions+transfers_in-transfers_out) as net_other from daily_production where batch_id=b.id) d on true
    left join lateral (select sum(si.birds) filter (where sa.status='active') as sold, sum(si.birds) filter (where sa.status='reserved') as reserved
                       from sale_items si join sales sa on sa.id=si.sale_id where si.batch_id=b.id) s on true) x;

-- Sale + lines + first payment in one transaction
create or replace function create_sale(p jsonb) returns uuid language plpgsql as $$
declare s uuid; f uuid := (p->>'farm_id')::uuid; it jsonb; pay bigint := coalesce(nullif(p->>'paid',''),'0')::bigint; tot bigint;
begin
  if not is_farm_member(f) then raise exception 'Not a member of this farm'; end if;
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then raise exception 'Add at least one line'; end if;
  insert into sales(farm_id,customer_id,sale_date,status,sale_format,discount,extra_charges,payment_method)
  values (f, nullif(p->>'customer_id','')::uuid, (p->>'sale_date')::date, coalesce(nullif(p->>'status',''),'active'), p->>'sale_format',
          coalesce(nullif(p->>'discount',''),'0')::bigint, coalesce(nullif(p->>'extra_charges',''),'0')::bigint, nullif(p->>'payment_method','')) returning id into s;
  for it in select * from jsonb_array_elements(p->'items') loop
    insert into sale_items(farm_id,sale_id,batch_id,birds,avg_weight_kg,unit_price)
    values (f, s, (it->>'batch_id')::uuid, (it->>'birds')::int, nullif(it->>'avg_weight_kg','')::numeric, (it->>'unit_price')::bigint); end loop;
  select total into tot from sale_balances where sale_id=s;
  if tot < 0 then raise exception 'Discount is larger than the sale amount'; end if;
  if pay > 0 then insert into payments(farm_id,sale_id,paid_on,amount,method) values (f, s, (p->>'sale_date')::date, pay, nullif(p->>'payment_method','')); end if;
  return s; end $$;
grant execute on function create_sale(jsonb) to authenticated;

-- Payments: never exceed the balance, never on cancelled sales; negative rows only as refunds of a cancelled sale
create or replace function trg_payment_check() returns trigger language plpgsql as $$
declare st text; tot bigint; paid bigint;
begin
  select status into st from sales where id=new.sale_id for update;
  if new.amount = 0 then raise exception 'Payment amount cannot be zero'; end if;
  select b.total, b.paid into tot, paid from sale_balances b where b.sale_id=new.sale_id;
  if new.amount > 0 then
    if st = 'cancelled' then raise exception 'Cannot take a payment on a cancelled sale'; end if;
    if new.amount > tot - paid then raise exception 'Payment is larger than the outstanding balance (% FCFA)', tot - paid; end if;
  elsif st <> 'cancelled' or paid + new.amount < 0 then raise exception 'Refunds are only created when a sale is cancelled'; end if;
  return new; end $$;
create trigger payment_check before insert on payments for each row execute function trg_payment_check();

create or replace function trg_immutable() returns trigger language plpgsql as $$
begin raise exception '% records cannot be edited or deleted. Cancel the sale and record a new one.', tg_table_name; end $$;
create trigger payments_immutable before update or delete on payments for each row execute function trg_immutable();
create trigger sale_items_immutable before update or delete on sale_items for each row execute function trg_immutable();

create or replace function trg_sales_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Sales cannot be deleted. Cancel the sale instead.'; end if;
  if old.status = 'cancelled' then raise exception 'A cancelled sale cannot be changed.'; end if;
  if new.status = 'cancelled' and coalesce(current_setting('app.cancel_ok', true),'') <> 'on' then raise exception 'Use the cancel action to cancel a sale.'; end if;
  if new.status = 'reserved' and old.status <> 'reserved' then raise exception 'An active sale cannot go back to reserved.'; end if;
  if (new.discount,new.extra_charges,new.farm_id,new.customer_id,new.sale_date,new.sale_format) is distinct from (old.discount,old.extra_charges,old.farm_id,old.customer_id,old.sale_date,old.sale_format)
    then raise exception 'Sale amounts cannot be edited. Cancel the sale and record a new one.'; end if;
  return new; end $$;
create trigger sales_guard before update or delete on sales for each row execute function trg_sales_guard();

create or replace function cancel_sale(p_sale uuid, p_reason text) returns void language plpgsql as $$
declare s sales; paid bigint;
begin
  select * into s from sales where id=p_sale for update;
  if s.id is null then raise exception 'Sale not found'; end if;
  if farm_role(s.farm_id) not in ('owner','manager') then raise exception 'Only owners and managers can cancel sales'; end if;
  if s.status = 'cancelled' then raise exception 'This sale is already cancelled'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'A reason is required'; end if;
  select coalesce(sum(amount),0) into paid from payments where sale_id=p_sale;
  perform set_config('app.cancel_ok','on',true);
  update sales set status='cancelled', cancelled_reason=p_reason where id=p_sale;
  if paid <> 0 then insert into payments(farm_id,sale_id,paid_on,amount,method,notes) values (s.farm_id,p_sale,current_date,-paid,'refund','Refund on cancellation: '||p_reason); end if;
end $$;
grant execute on function cancel_sale(uuid, text) to authenticated;
