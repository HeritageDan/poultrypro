-- Raw, server-side facts for a batch report (derived metrics are computed and unit-tested in TypeScript)
create or replace function batch_report_inputs(p_batch uuid) returns jsonb language plpgsql stable as $$
declare b batches; sales jsonb; res int;
begin
  select * into b from batches where id = p_batch;
  if b.id is null then raise exception 'Batch not found'; end if;
  select jsonb_build_object('sold', coalesce(sum(g.birds),0),
      'recognized', round(coalesce(sum(sb.total * g.bg::numeric / nullif(sb.gross,0)),0)),
      'collected', round(coalesce(sum(sb.paid * g.bg::numeric / nullif(sb.gross,0)),0)),
      'weight_kg', coalesce(sum(g.wkg),0), 'weighed_birds', coalesce(sum(g.wb),0)) into sales
  from (select si.sale_id, sum(si.birds) as birds, sum(si.birds*si.unit_price) as bg, sum(si.birds*si.avg_weight_kg) as wkg,
               sum(si.birds) filter (where si.avg_weight_kg is not null) as wb from sale_items si where si.batch_id = p_batch group by si.sale_id) g
  join sale_balances sb on sb.sale_id = g.sale_id and sb.status = 'active';
  select coalesce(sum(si.birds),0) into res from sale_items si join sales s on s.id = si.sale_id where si.batch_id = p_batch and s.status = 'reserved';
  return jsonb_build_object(
    'batch', jsonb_build_object('code',b.code,'name',b.name,'chicks',b.chicks_purchased,'cost_per_chick',b.cost_per_chick,'start_weight_g',b.start_avg_weight_g,
        'acquisition_date',b.acquisition_date,'status',b.status,'planned_days',b.planned_days,'target_weight_kg',b.target_weight_kg),
    'production', (select jsonb_build_object('deaths',coalesce(sum(deaths),0),'culls',coalesce(sum(culls),0),'net_other',coalesce(sum(additions+transfers_in-transfers_out),0),'feed_kg',coalesce(sum(feed_kg),0))
                   from daily_production where batch_id = p_batch),
    'latest_weight_g', (select avg_weight_g from daily_production where batch_id = p_batch and avg_weight_g is not null order by record_date desc, created_at desc limit 1),
    'ledger_feed_kg', (select coalesce(sum(quantity_kg),0) from feed_consumption where batch_id = p_batch),
    'costs', (select jsonb_build_object('feed',feed_cost,'inventory',inventory_cost,'overhead',overhead,'depreciation',depreciation) from batch_cost_summary where batch_id = p_batch),
    'direct_by_category', coalesce((select jsonb_object_agg(category, amt) from (select category, sum(total_amount) as amt from expenses where batch_id = p_batch and cost_type = 'direct' group by category) c), '{}'::jsonb),
    'sales', sales, 'reserved', res);
end $$;
grant execute on function batch_report_inputs(uuid) to authenticated;

-- Close a batch and save its report in one transaction
create or replace function complete_batch(p_batch uuid, p_snapshot jsonb) returns uuid language plpgsql as $$
declare b batches; rid uuid;
begin
  select * into b from batches where id = p_batch for update;
  if b.id is null then raise exception 'Batch not found'; end if;
  if b.status <> 'active' then raise exception 'Only an active batch can be closed'; end if;
  update batches set status = 'completed', completed_at = now() where id = p_batch;
  insert into batch_reports(farm_id, batch_id, snapshot) values (b.farm_id, p_batch, p_snapshot) returning id into rid;
  return rid; end $$;
grant execute on function complete_batch(uuid, jsonb) to authenticated;

-- Birds can only be sold from active batches
create or replace function trg_no_oversell() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' and (select status from batches where id = new.batch_id) <> 'active' then raise exception 'Birds can only be sold from an active batch'; end if;
  if (select status from sales where id = new.sale_id) <> 'cancelled' then
    if batch_available_birds(new.batch_id) + (case when tg_op = 'UPDATE' then old.birds else 0 end) < new.birds then
      raise exception 'Cannot sell % birds: only % available', new.birds, batch_available_birds(new.batch_id); end if; end if;
  return new; end $$;
