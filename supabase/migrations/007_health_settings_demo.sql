alter table farms add column if not exists is_demo boolean not null default false;
alter table farms add column if not exists vaccination_reminder_days int not null default 3 check (vaccination_reminder_days between 0 and 30);
create trigger audit_health_records after insert or update or delete on health_records for each row execute function trg_audit();
create trigger audit_vaccination_schedules after insert or update or delete on vaccination_schedules for each row execute function trg_audit();

-- Health record + (optionally) its cost as a batch expense, in one transaction
create or replace function add_health_record(p jsonb) returns uuid language plpgsql as $$
declare f uuid; h uuid; k text := p->>'kind'; cost bigint := coalesce(nullif(p->>'cost',''),'0')::bigint; cat text; wd int := nullif(p->>'withdrawal_days','')::int;
begin
  select farm_id into f from batches where id = (p->>'batch_id')::uuid;
  if f is null then raise exception 'Batch not found'; end if;
  if cost < 0 or coalesce(wd,0) < 0 then raise exception 'Cost and withdrawal days cannot be negative'; end if;
  insert into health_records(farm_id,batch_id,record_date,kind,description,product,withdrawal_days,cost,vet_name,notes)
  values (f,(p->>'batch_id')::uuid,(p->>'record_date')::date,k,nullif(p->>'description',''),nullif(p->>'product',''),wd,cost,nullif(p->>'vet_name',''),nullif(p->>'notes','')) returning id into h;
  if cost > 0 and coalesce((p->>'as_expense')::boolean,false) then
    cat := case k when 'vaccination' then 'Vaccines' when 'medication' then 'Medication' when 'vet_visit' then 'Veterinary services' when 'biosecurity' then 'Cleaning and disinfection' else 'Other expenses' end;
    insert into expenses(farm_id,batch_id,expense_date,category,description,total_amount,cost_type,supplier,payment_status)
    values (f,(p->>'batch_id')::uuid,(p->>'record_date')::date,cat,coalesce(nullif(p->>'description',''),initcap(replace(k,'_',' '))),cost,'direct',nullif(p->>'vet_name',''),'paid');
  end if;
  return h; end $$;
grant execute on function add_health_record(jsonb) to authenticated;

create or replace function complete_vaccination(p_id uuid, p_date date, p_cost bigint, p_as_expense boolean) returns void language plpgsql as $$
declare s vaccination_schedules;
begin
  select * into s from vaccination_schedules where id = p_id for update;
  if s.id is null then raise exception 'Schedule item not found'; end if;
  if s.done_on is not null then raise exception 'This vaccination is already recorded as done'; end if;
  update vaccination_schedules set done_on = p_date where id = p_id;
  perform add_health_record(jsonb_build_object('batch_id', s.batch_id, 'record_date', p_date, 'kind', 'vaccination', 'description', s.vaccine, 'product', s.vaccine, 'cost', coalesce(p_cost,0), 'as_expense', p_as_expense));
end $$;
grant execute on function complete_vaccination(uuid, date, bigint, boolean) to authenticated;

create or replace function copy_vaccination_schedule(p_from uuid, p_to uuid) returns int language plpgsql as $$
declare f uuid; n int;
begin
  select farm_id into f from batches where id = p_to; if f is null then raise exception 'Batch not found'; end if;
  insert into vaccination_schedules(farm_id,batch_id,vaccine,due_day) select f, p_to, vaccine, due_day from vaccination_schedules where batch_id = p_from;
  get diagnostics n = row_count; return n; end $$;
grant execute on function copy_vaccination_schedule(uuid, uuid) to authenticated;

-- Team management
create or replace function list_members(p_farm uuid) returns table(user_id uuid, email text, full_name text, role text) language plpgsql security definer set search_path = public as $$
begin
  if farm_role(p_farm) not in ('owner','manager') then raise exception 'Only owners and managers can see the team'; end if;
  return query select m.user_id, u.email::text, pr.full_name, m.role from farm_members m join auth.users u on u.id = m.user_id left join profiles pr on pr.id = m.user_id where m.farm_id = p_farm order by m.role, u.email; end $$;
grant execute on function list_members(uuid) to authenticated;

create or replace function add_member_by_email(p_farm uuid, p_email text, p_role text) returns void language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if farm_role(p_farm) <> 'owner' then raise exception 'Only the owner can add team members'; end if;
  if p_role not in ('owner','manager','worker') then raise exception 'Invalid role'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'No account found for that email. Ask them to create an account first, then add them.'; end if;
  insert into farm_members(farm_id,user_id,role) values (p_farm, uid, p_role) on conflict (farm_id,user_id) do update set role = excluded.role; end $$;
grant execute on function add_member_by_email(uuid, text, text) to authenticated;

create or replace function trg_last_owner() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.demo_purge', true),'') = 'on' or not exists (select 1 from farms where id = old.farm_id) then return coalesce(new, old); end if;
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') and not exists (select 1 from farm_members where farm_id = old.farm_id and role = 'owner' and user_id <> old.user_id) then
    raise exception 'A farm must keep at least one owner'; end if;
  return coalesce(new, old); end $$;
create trigger last_owner before update or delete on farm_members for each row execute function trg_last_owner();

-- Demo purge may delete otherwise-protected rows (only through delete_demo_farm)
create or replace function trg_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('app.demo_purge', true),'') = 'on' then return old; end if;
  raise exception '% records cannot be edited or deleted. Cancel the sale and record a new one.', tg_table_name; end $$;
create or replace function trg_sales_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('app.demo_purge', true),'') = 'on' then return old; end if;
    raise exception 'Sales cannot be deleted. Cancel the sale instead.'; end if;
  if old.status = 'cancelled' then raise exception 'A cancelled sale cannot be changed.'; end if;
  if new.status = 'cancelled' and coalesce(current_setting('app.cancel_ok', true),'') <> 'on' then raise exception 'Use the cancel action to cancel a sale.'; end if;
  if new.status = 'reserved' and old.status <> 'reserved' then raise exception 'An active sale cannot go back to reserved.'; end if;
  if (new.discount,new.extra_charges,new.farm_id,new.customer_id,new.sale_date,new.sale_format) is distinct from (old.discount,old.extra_charges,old.farm_id,old.customer_id,old.sale_date,old.sale_format)
    then raise exception 'Sale amounts cannot be edited. Cancel the sale and record a new one.'; end if;
  return new; end $$;

-- DEMO FARM: a separate farm, so sample records never mix with real production records
create or replace function create_demo_farm() returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); f uuid; b1 uuid; b2 uuid; fs uuid; fg uuid; ff uuid; c1 uuid; c2 uuid; c3 uuid; c4 uuid; s uuid; inv uuid;
begin
  if u is null then raise exception 'Not authenticated'; end if;
  if exists (select 1 from farms fa join farm_members m on m.farm_id = fa.id where fa.is_demo and m.user_id = u) then raise exception 'You already have a demo farm'; end if;
  insert into farms(name, is_demo) values ('PoultryPro Demo Farm (sample data)', true) returning id into f;
  insert into farm_members(farm_id,user_id,role) values (f, u, 'owner');
  insert into batches(farm_id,code,name,acquisition_date,chicks_purchased,supplier,breed,cost_per_chick,start_avg_weight_g,housing_location,planned_days,target_weight_kg,status)
    values (f,'DEMO-1','Sample batch 1 (finished)',current_date-75,500,'Sample hatchery','Cobb 500',600,42,'House A',42,2.4,'active') returning id into b1;
  insert into batches(farm_id,code,name,acquisition_date,chicks_purchased,supplier,breed,cost_per_chick,start_avg_weight_g,housing_location,planned_days,target_weight_kg,status)
    values (f,'DEMO-2','Sample batch 2 (in progress)',current_date-24,400,'Sample hatchery','Cobb 500',650,42,'House B',42,2.4,'active') returning id into b2;
  insert into feed_types(farm_id,name,stage,reorder_level_kg) values (f,'Starter feed (sample)','starter',100) returning id into fs;
  insert into feed_types(farm_id,name,stage,reorder_level_kg) values (f,'Grower feed (sample)','grower',100) returning id into fg;
  insert into feed_types(farm_id,name,stage,reorder_level_kg) values (f,'Finisher feed (sample)','finisher',100) returning id into ff;

  insert into daily_production(farm_id,batch_id,record_date,shift,opening_population,deaths,culls,feed_kg,avg_weight_g,feed_type_id)
  select f,b1,current_date-75+d,'day', 500 - coalesce(sum(dd) over (order by d rows between unbounded preceding and 1 preceding),0), dd, 0,
    round(((500 - coalesce(sum(dd) over (order by d rows between unbounded preceding and 1 preceding),0)) * (12+4.1*d) / 1000.0)::numeric,1),
    case d when 7 then 180 when 14 then 450 when 21 then 850 when 28 then 1350 when 35 then 1900 when 42 then 2400 end, case when d<=14 then fs when d<=28 then fg else ff end
  from (select d, case when d<=7 then 2+((d*7)%3) when d<=21 then (d%2) else (case when d%3=0 then 1 else 0 end) end as dd from generate_series(1,42) d) x;
  insert into daily_production(farm_id,batch_id,record_date,shift,opening_population,deaths,culls,feed_kg,avg_weight_g,feed_type_id)
  select f,b2,current_date-24+d,'day', 400 - coalesce(sum(dd) over (order by d rows between unbounded preceding and 1 preceding),0), dd, 0,
    round(((400 - coalesce(sum(dd) over (order by d rows between unbounded preceding and 1 preceding),0)) * (12+4.1*d) / 1000.0)::numeric,1),
    case d when 7 then 175 when 14 then 440 when 21 then 830 end, case when d<=14 then fs when d<=23 then fg end
  from (select d, case when d<=7 then 2+((d*7)%3) when d<=21 then (d%2) else (case when d%3=0 then 1 else 0 end) end as dd from generate_series(1,23) d) x;

  insert into feed_purchases(farm_id,feed_type_id,purchase_date,supplier,quantity_kg,total_price)
  select f, fc.feed_type_id, current_date-76, 'Sample feed supplier', ceil(sum(fc.quantity_kg)/50.0)*50+100,
         (ceil(sum(fc.quantity_kg)/50.0)*50+100) * case when fc.feed_type_id = fs then 480 when fc.feed_type_id = fg then 450 else 430 end
  from feed_consumption fc where fc.farm_id = f group by fc.feed_type_id;

  insert into expenses(farm_id,batch_id,expense_date,category,description,quantity,unit,unit_price,total_amount,cost_type,useful_life_days,residual_value,payment_status) values
    (f,b1,current_date-75,'Chick purchases','Initial chicks',500,'chick',600,300000,'direct',null,0,'paid'), (f,b2,current_date-24,'Chick purchases','Initial chicks',400,'chick',650,260000,'direct',null,0,'paid'),
    (f,b1,current_date-45,'Labour','Part-time worker',null,null,null,60000,'direct',null,0,'paid'), (f,b2,current_date-10,'Labour','Part-time worker',null,null,null,45000,'direct',null,0,'paid'),
    (f,b1,current_date-60,'Electricity','Brooding and lighting',null,null,null,15000,'direct',null,0,'paid'), (f,b2,current_date-12,'Electricity','Brooding and lighting',null,null,null,12000,'direct',null,0,'paid'),
    (f,b1,current_date-70,'Heating and brooding','Charcoal',null,null,null,18000,'direct',null,0,'paid'), (f,b1,current_date-50,'Water',null,null,null,null,8000,'direct',null,0,'paid'),
    (f,b1,current_date-70,'Vaccines','Sample vaccines',null,null,null,12000,'direct',null,0,'paid'), (f,b2,current_date-17,'Vaccines','Sample vaccines',null,null,null,10000,'direct',null,0,'paid'),
    (f,b1,current_date-30,'Transportation','Delivery to customers',null,null,null,10000,'direct',null,0,'paid'), (f,b1,current_date-45,'Other expenses','Farm licence share (overhead)',null,null,null,20000,'overhead',null,0,'paid'),
    (f,null,current_date-80,'Housing and equipment','Drinkers and feeders (sample)',null,null,null,450000,'capital',1500,50000,'paid');

  insert into inventory_items(farm_id,name,category,unit,reorder_level) values (f,'Bedding shavings (sample)','Bedding','bag',10) returning id into inv;
  insert into inventory_movements(farm_id,item_id,batch_id,moved_on,quantity,reason,unit_cost) values (f,inv,null,current_date-76,40,'purchase',1200), (f,inv,b1,current_date-75,-15,'consumption',null), (f,inv,b2,current_date-24,-12,'consumption',null);

  insert into customers(farm_id,name,phone,customer_type,location) values (f,'Mama Rose (sample)','670000001','Restaurant','Yaoundé') returning id into c1;
  insert into customers(farm_id,name,phone,customer_type,location) values (f,'Boucherie Centrale (sample)','670000002','Retailer','Yaoundé') returning id into c2;
  insert into customers(farm_id,name,phone,customer_type,location) values (f,'Mr. Tchoumi (sample)','670000003','Individual','Mfou') returning id into c3;
  insert into customers(farm_id,name,phone,customer_type,location) values (f,'Market trader (sample)','670000004','Market trader','Mokolo') returning id into c4;
  insert into customer_prices(farm_id,customer_id,sale_format,unit_price) values (f,c1,'live',3600);

  insert into sales(farm_id,customer_id,sale_date,status,sale_format,discount,extra_charges,payment_method) values (f,c1,current_date-32,'active','live',0,3000,'Cash') returning id into s;
  insert into sale_items(farm_id,sale_id,batch_id,birds,avg_weight_kg,unit_price) values (f,s,b1,120,2.4,3600); insert into payments(farm_id,sale_id,paid_on,amount,method) values (f,s,current_date-32,435000,'Cash');
  insert into sales(farm_id,customer_id,sale_date,status,sale_format,discount,extra_charges,payment_method) values (f,c2,current_date-31,'active','live',5000,0,'Mobile money') returning id into s;
  insert into sale_items(farm_id,sale_id,batch_id,birds,avg_weight_kg,unit_price) values (f,s,b1,150,2.3,3500); insert into payments(farm_id,sale_id,paid_on,amount,method) values (f,s,current_date-31,400000,'Mobile money'), (f,s,current_date-10,50000,'Cash');
  insert into sales(farm_id,customer_id,sale_date,status,sale_format,discount,extra_charges,payment_method) values (f,c3,current_date-30,'active','live',0,0,'Cash') returning id into s;
  insert into sale_items(farm_id,sale_id,batch_id,birds,avg_weight_kg,unit_price) values (f,s,b1,100,2.4,3700); insert into payments(farm_id,sale_id,paid_on,amount,method) values (f,s,current_date-30,370000,'Cash');
  insert into sales(farm_id,customer_id,sale_date,status,sale_format,discount,extra_charges,payment_method) values (f,c4,current_date-29,'active','live',0,0,'Cash') returning id into s;
  insert into sale_items(farm_id,sale_id,batch_id,birds,avg_weight_kg,unit_price) values (f,s,b1,95,2.35,3400); insert into payments(farm_id,sale_id,paid_on,amount,method) values (f,s,current_date-29,323000,'Cash');
  update batches set status = 'completed', completed_at = (current_date-75+45)::timestamptz where id = b1;
  insert into sales(farm_id,customer_id,sale_date,status,sale_format,discount,extra_charges,payment_method) values (f,c1,current_date-1,'reserved','live',0,0,'Mobile money') returning id into s;
  insert into sale_items(farm_id,sale_id,batch_id,birds,unit_price) values (f,s,b2,100,3900); insert into payments(farm_id,sale_id,paid_on,amount,method) values (f,s,current_date-1,100000,'Mobile money');

  insert into market_prices(farm_id,observed_on,source,price_per_bird,sale_format) values (f,current_date-9,'Sample: market stall (example)',3700,'live'), (f,current_date-4,'Sample: market stall (example)',3800,'live'), (f,current_date-1,'Sample: roadside seller (example)',3900,'live');
  insert into demand_estimates(farm_id,batch_id,price,expected_birds) values (f,b2,3500,380), (f,b2,4000,320), (f,b2,4500,240), (f,b2,5000,150), (f,b2,5500,70);
  insert into vaccination_schedules(farm_id,batch_id,vaccine,due_day,done_on,notes) values
    (f,b2,'Vaccine 1 (example)',7,current_date-24+7,'Example only. Set your own schedule with your veterinarian.'), (f,b2,'Vaccine 2 (example)',14,current_date-24+14,null), (f,b2,'Vaccine 3 (example)',21,current_date-24+22,null), (f,b2,'Vaccine 4 (example)',26,null,null);
  insert into health_records(farm_id,batch_id,record_date,kind,description,product,withdrawal_days,cost,vet_name,notes) values
    (f,b2,current_date-24+7,'vaccination','Vaccine 1 (example)','Vaccine 1 (example)',null,0,null,null), (f,b2,current_date-24+14,'vaccination','Vaccine 2 (example)','Vaccine 2 (example)',null,0,null,null),
    (f,b2,current_date-24+22,'vaccination','Vaccine 3 (example)','Vaccine 3 (example)',null,0,null,null),
    (f,b2,current_date-6,'disease','Mild respiratory signs in a few birds (example)',null,null,0,null,'Example record only.'),
    (f,b2,current_date-5,'vet_visit','Veterinary check (example)',null,null,0,'Sample vet','Example record only.'),
    (f,b2,current_date-3,'medication','Treatment (example)','Treatment product (example)',5,0,'Sample vet','Example only. Always follow your veterinarian and the product label.');
  return f; end $$;
grant execute on function create_demo_farm() to authenticated;

create or replace function delete_demo_farm(p_farm uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from farms where id = p_farm and is_demo) then raise exception 'This is not a demo farm'; end if;
  if farm_role(p_farm) <> 'owner' then raise exception 'Only the owner can delete the demo farm'; end if;
  perform set_config('app.demo_purge','on',true);
  delete from payments where farm_id = p_farm; delete from sale_items where farm_id = p_farm; delete from sales where farm_id = p_farm;
  delete from farms where id = p_farm;
  delete from audit_logs where farm_id = p_farm; end $$;
grant execute on function delete_demo_farm(uuid) to authenticated;
