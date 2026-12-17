-- SECURITY FIX: views run as owner by default and would bypass RLS. Make them respect the caller.
drop view if exists inventory_stock;
create view inventory_stock with (security_invoker = true) as
  select item_id, farm_id, sum(quantity) as stock from inventory_movements group by item_id, farm_id;

alter table batches add column if not exists start_avg_weight_g numeric; -- no-op if 001 already has it
alter table feed_types add column if not exists reorder_level_kg numeric not null default 0;
alter table feed_consumption add column if not exists daily_id uuid references daily_production on delete cascade;
alter table daily_production add column if not exists feed_type_id uuid references feed_types;
alter table inventory_movements drop constraint if exists mv_sign;
alter table inventory_movements add constraint mv_sign check ((reason='purchase' and quantity>0) or (reason in ('consumption','waste') and quantity<0) or reason='adjustment');

-- One entry in Daily Production feeds the feed stock/cost ledger (no double entry).
create or replace function trg_sync_feed() returns trigger language plpgsql as $$
begin
  delete from feed_consumption where daily_id = new.id;
  if new.feed_type_id is not null and new.feed_kg > 0 then
    insert into feed_consumption(farm_id,batch_id,feed_type_id,consumed_on,quantity_kg,daily_id) values (new.farm_id,new.batch_id,new.feed_type_id,new.record_date,new.feed_kg,new.id);
  end if; return new; end $$;
drop trigger if exists sync_feed on daily_production;
create trigger sync_feed after insert or update on daily_production for each row execute function trg_sync_feed();

create or replace function create_batch(p jsonb) returns uuid language plpgsql as $$
declare b uuid; f uuid := (p->>'farm_id')::uuid; n int := (p->>'chicks_purchased')::int; c bigint := (p->>'cost_per_chick')::bigint;
begin
  if not is_farm_member(f) then raise exception 'Not a member of this farm'; end if;
  insert into batches(farm_id,code,name,acquisition_date,chicks_purchased,supplier,breed,cost_per_chick,start_avg_weight_g,housing_location,planned_days,target_weight_kg,expected_sale_date,status)
  values (f, p->>'code', p->>'name', (p->>'acquisition_date')::date, n, nullif(p->>'supplier',''), nullif(p->>'breed',''), c, nullif(p->>'start_avg_weight_g','')::numeric, nullif(p->>'housing_location',''),
          nullif(p->>'planned_days','')::int, nullif(p->>'target_weight_kg','')::numeric, nullif(p->>'expected_sale_date','')::date, coalesce(nullif(p->>'status',''),'planned'))
  returning id into b;
  insert into expenses(farm_id,batch_id,expense_date,category,description,quantity,unit,unit_price,total_amount,cost_type,supplier,payment_status)
  values (f,b,(p->>'acquisition_date')::date,'Chick purchases','Initial chicks',n,'chick',c,n*c,'direct',nullif(p->>'supplier',''),'paid');
  return b; end $$;

-- COSTING RULES (no double counting):
--  * chicks: expense created with the batch
--  * feed: costed to the batch when CONSUMED (weighted-average price per kg of that feed type); feed purchases are not expenses
--  * inventory items (vaccines, bedding...): costed when consumed/wasted against a batch (weighted-average unit cost)
--  * other expenses: direct/overhead need a batch; capital items are depreciated straight-line over days of overlap with the batch
create or replace view batch_feed_cost with (security_invoker = true) as
  with a as (select feed_type_id, sum(total_price)::numeric/nullif(sum(quantity_kg),0) as per_kg from feed_purchases group by feed_type_id)
  select fc.batch_id, fc.farm_id, round(sum((fc.quantity_kg+fc.wasted_kg)*coalesce(a.per_kg,0)))::bigint as cost, sum(fc.quantity_kg) as consumed_kg, sum(fc.wasted_kg) as wasted_kg
  from feed_consumption fc left join a using (feed_type_id) group by fc.batch_id, fc.farm_id;

create or replace view batch_inventory_cost with (security_invoker = true) as
  with a as (select item_id, sum(quantity*unit_cost)::numeric/nullif(sum(quantity),0) as per_unit from inventory_movements where reason='purchase' and unit_cost is not null group by item_id)
  select m.batch_id, m.farm_id, round(sum(-m.quantity*coalesce(a.per_unit,0)))::bigint as cost
  from inventory_movements m left join a using (item_id) where m.reason in ('consumption','waste') and m.batch_id is not null group by m.batch_id, m.farm_id;

create or replace view batch_cost_summary with (security_invoker = true) as
  select s.*, s.direct_expenses + s.overhead + s.depreciation + s.feed_cost + s.inventory_cost as total_cost from (
    select b.id as batch_id, b.farm_id, b.code, b.chicks_purchased,
      coalesce((select sum(total_amount) from expenses e where e.batch_id=b.id and e.cost_type='direct'),0)::bigint as direct_expenses,
      coalesce((select sum(total_amount) from expenses e where e.batch_id=b.id and e.cost_type='overhead'),0)::bigint as overhead,
      coalesce((select round(sum((e.total_amount - coalesce(e.residual_value,0))::numeric / e.useful_life_days
          * greatest(0, least(coalesce(b.completed_at::date, current_date), e.expense_date + e.useful_life_days) - greatest(b.acquisition_date, e.expense_date) + 1)))
        from expenses e where e.cost_type='capital' and e.farm_id=b.farm_id and (e.batch_id is null or e.batch_id=b.id)),0)::bigint as depreciation,
      coalesce((select cost from batch_feed_cost f where f.batch_id=b.id),0)::bigint as feed_cost,
      coalesce((select cost from batch_inventory_cost i where i.batch_id=b.id),0)::bigint as inventory_cost
    from batches b) s;
