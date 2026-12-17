-- Farm creation (RLS blocks direct inserts into farms/farm_members)
create or replace function create_farm(p_name text) returns uuid language plpgsql security definer set search_path=public as $$
declare f uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  insert into farms(name) values (p_name) returning id into f;
  insert into farm_members(farm_id,user_id,role) values (f, auth.uid(), 'owner');
  return f; end $$;
grant execute on function create_farm(text) to authenticated;

-- Batch + its chick-purchase expense in ONE transaction (the expense is the single source of acquisition cost)
create or replace function create_batch(p jsonb) returns uuid language plpgsql as $$
declare b uuid; f uuid := (p->>'farm_id')::uuid; n int := (p->>'chicks_purchased')::int; c bigint := (p->>'cost_per_chick')::bigint;
begin
  if not is_farm_member(f) then raise exception 'Not a member of this farm'; end if;
  insert into batches(farm_id,code,name,acquisition_date,chicks_purchased,supplier,breed,cost_per_chick,housing_location,planned_days,target_weight_kg,expected_sale_date,status)
  values (f, p->>'code', p->>'name', (p->>'acquisition_date')::date, n, nullif(p->>'supplier',''), nullif(p->>'breed',''), c, nullif(p->>'housing_location',''),
          nullif(p->>'planned_days','')::int, nullif(p->>'target_weight_kg','')::numeric, nullif(p->>'expected_sale_date','')::date, coalesce(nullif(p->>'status',''),'planned'))
  returning id into b;
  insert into expenses(farm_id,batch_id,expense_date,category,description,quantity,unit,unit_price,total_amount,cost_type,supplier,payment_status)
  values (f,b,(p->>'acquisition_date')::date,'Chick purchases','Initial chicks',n,'chick',c,n*c,'direct',nullif(p->>'supplier',''),'paid');
  return b; end $$;
grant execute on function create_batch(jsonb) to authenticated;

-- Suggested opening population for a record on p_date:
-- chicks - movements recorded up to that date - birds sold before that date
create or replace function batch_opening_population(p_batch uuid, p_date date) returns int language sql stable as $$
  select (select chicks_purchased from batches where id=p_batch)
   - coalesce((select sum(deaths+culls+transfers_out-additions-transfers_in) from daily_production where batch_id=p_batch and record_date<=p_date),0)
   - coalesce((select sum(si.birds) from sale_items si join sales s on s.id=si.sale_id where si.batch_id=p_batch and s.status='active' and s.sale_date<p_date),0) $$;

-- Role tightening: workers can read/insert/update but not delete financial rows.
do $$ declare t text; begin
  foreach t in array array['batches','expenses','sales','sale_items','payments'] loop
    execute format('drop policy if exists "%s_rw" on %I', t, t);
    execute format('create policy "%1$s_sel" on %1$I for select using (is_farm_member(farm_id))', t);
    execute format('create policy "%1$s_ins" on %1$I for insert with check (is_farm_member(farm_id))', t);
    execute format('create policy "%1$s_upd" on %1$I for update using (is_farm_member(farm_id)) with check (is_farm_member(farm_id))', t);
    execute format('create policy "%1$s_del" on %1$I for delete using (farm_role(farm_id) in (''owner'',''manager''))', t); end loop; end $$;
