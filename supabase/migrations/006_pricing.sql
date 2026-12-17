-- Replace a batch's demand estimates in one transaction
create or replace function save_demand_estimates(p_batch uuid, p_rows jsonb) returns void language plpgsql as $$
declare f uuid; r jsonb;
begin
  select farm_id into f from batches where id = p_batch;
  if f is null then raise exception 'Batch not found'; end if;
  delete from demand_estimates where batch_id = p_batch;
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    insert into demand_estimates(farm_id, batch_id, price, expected_birds) values (f, p_batch, (r->>'price')::bigint, (r->>'birds')::int); end loop;
end $$;
grant execute on function save_demand_estimates(uuid, jsonb) to authenticated;

-- Only owners/managers can approve a selling price; approver and time are set by the server
create or replace function trg_pricing_approval() returns trigger language plpgsql as $$
begin
  if new.approved_price is not null then
    if farm_role(new.farm_id) not in ('owner','manager') then raise exception 'Only owners and managers can approve a selling price'; end if;
    if tg_op = 'INSERT' or old.approved_price is distinct from new.approved_price then new.approved_by := auth.uid(); new.approved_at := now(); end if;
  end if;
  return new; end $$;
create trigger pricing_approval before insert or update on pricing_scenarios for each row execute function trg_pricing_approval();
alter table market_prices add constraint market_price_positive check (price_per_bird > 0);
