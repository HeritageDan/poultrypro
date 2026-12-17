import pgserver, glob, sys, subprocess, os, re
db = pgserver.get_server('/tmp/poultrypro_pg', cleanup_mode='delete')
uri = db.get_uri(); psql = os.path.join(os.path.dirname(pgserver.__file__), 'pginstall/bin/psql')
def sh(sql=None, f=None, quiet=False):
    args = [psql, uri, '-v', 'ON_ERROR_STOP=1', '-X', '-q'] + (['-f', f] if f else ['-c', sql])
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode != 0: print('SQL ERROR:', r.stderr[-1500:]); sys.exit(1)
    return r.stdout
stub = """create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email varchar);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create role authenticated; grant usage on schema public, auth to authenticated; alter default privileges in schema public grant all on tables to authenticated; alter default privileges in schema public grant all on functions to authenticated;"""
sh(stub)
for p in sorted(glob.glob('' + os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'migrations') + '/*.sql')):
    txt = re.sub(r'create extension[^\n]*\n', '', open(p).read()); open('/tmp/poultrypro_m.sql', 'w').write(txt); sh(f='/tmp/poultrypro_m.sql'); print('applied', os.path.basename(p))
print('URI', uri)
open('/tmp/poultrypro_uri.txt', 'w').write(uri)
import time; time.sleep(1)

# ---------------- behaviour tests ----------------
import json
def q(user, sql, expect_error=None):
    pre = f"select set_config('request.jwt.claim.sub','{user}',false); set role authenticated;" if user else ''
    r = subprocess.run([psql, uri, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-t', '-A', '-c', pre + sql], capture_output=True, text=True)
    out = r.stdout.strip().split('\n')[-1] if r.stdout.strip() else ''
    if expect_error is not None:
        assert r.returncode != 0 and expect_error.lower() in r.stderr.lower(), f'expected error "{expect_error}" got rc={r.returncode} err={r.stderr[-300:]} out={r.stdout[-200:]}'
        return r.stderr
    assert r.returncode == 0, f'SQL failed: {sql[:120]} -> {r.stderr[-400:]}'
    return out
ok = lambda m: print('PASS', m)
A = 'aaaaaaaa-0000-0000-0000-000000000001'; B = 'bbbbbbbb-0000-0000-0000-000000000002'; W = 'cccccccc-0000-0000-0000-000000000003'
sh(f"insert into auth.users(id,email) values ('{A}','a@x.com'),('{B}','b@x.com'),('{W}','w@x.com')")
FA = q(A, "select create_farm('Farm A')"); FB = q(B, "select create_farm('Farm B')"); ok('create farms')
def batch(farm, code, chicks=100, user=A):
    return q(user, f"""select create_batch('{{"farm_id":"{farm}","code":"{code}","name":"T","acquisition_date":"{'2026-11-01'}","chicks_purchased":{chicks},"cost_per_chick":600,"start_avg_weight_g":42,"status":"active"}}'::jsonb)""")
b1 = batch(FA, 'A1'); b2 = batch(FB, 'B1', user=B); ok('create_batch (+ chick expense)')
assert q(A, f"select count(*) from expenses where batch_id='{b1}' and category='Chick purchases' and total_amount=60000") == '1'
assert q(B, "select count(*) from batches") == '1' and q(A, "select count(*) from batches") == '1'; ok('RLS isolates farms')
assert q(B, f"select count(*) from batches where id='{b1}'") == '0'; ok('B cannot read A batch')
q(B, f"insert into daily_production(farm_id,batch_id,record_date,opening_population,feed_kg) values ('{FB}','{b1}','2026-11-02',100,1)", expect_error='Invalid reference'); ok('cross-farm reference blocked')
q(A, f"insert into daily_production(farm_id,batch_id,record_date,opening_population,deaths,feed_kg) values ('{FA}','{b1}','2026-11-02',100,2,5)"); q(A, f"insert into daily_production(farm_id,batch_id,record_date,opening_population,deaths,feed_kg) values ('{FA}','{b1}','2026-11-02',100,2,5)", expect_error='duplicate'); ok('duplicate daily record blocked')
q(A, f"insert into daily_production(farm_id,batch_id,record_date,opening_population,deaths) values ('{FA}','{b1}','2026-11-03',5,10)", expect_error='check'); ok('negative population blocked')
assert q(A, f"select closing_population from daily_production where batch_id='{b1}'") == '98'; ok('closing population computed')
# sales
def sale(user, farm, batch_id, birds, price, paid=0, status='active', discount=0, extra=0):
    return q(user, f"""select create_sale('{{"farm_id":"{farm}","sale_date":"2026-11-10","status":"{status}","sale_format":"live","discount":"{discount}","extra_charges":"{extra}","paid":"{paid}","payment_method":"Cash","items":[{{"batch_id":"{batch_id}","birds":{birds},"unit_price":{price}}}]}}'::jsonb)""")
q(A, f"select create_sale('{{\"farm_id\":\"{FA}\",\"sale_date\":\"2026-11-10\",\"sale_format\":\"live\",\"items\":[{{\"batch_id\":\"{b1}\",\"birds\":99,\"unit_price\":4000}}]}}'::jsonb)", expect_error='only 98 available'); ok('oversell blocked')
s1 = sale(A, FA, b1, 50, 4000, paid=100000, discount=5000, extra=2000)
row = q(A, f"select total||'/'||paid||'/'||outstanding||'/'||receipt_no from sale_balances where sale_id='{s1}'"); assert row == '197000/100000/97000/1', row; ok('sale totals and receipt number')
q(A, f"insert into payments(farm_id,sale_id,paid_on,amount,method) values ('{FA}','{s1}','2026-11-11',100000,'Cash')", expect_error='larger than the outstanding'); ok('overpayment blocked')
q(A, f"insert into payments(farm_id,sale_id,paid_on,amount,method) values ('{FA}','{s1}','2026-11-11',97000,'Cash')"); assert q(A, f"select outstanding from sale_balances where sale_id='{s1}'") == '0'; ok('partial then final payment')
q(A, f"update payments set amount=1 where sale_id='{s1}'", expect_error='cannot be edited'); q(A, f"update sale_items set birds=1 where sale_id='{s1}'", expect_error='cannot be edited'); q(A, f"delete from sales where id='{s1}'", expect_error='cannot be deleted'); ok('append-only money records')
q(A, f"update sales set discount=0 where id='{s1}'", expect_error='cannot be edited'); q(A, f"update sales set status='cancelled' where id='{s1}'", expect_error='cancel action'); ok('sale guards')
# worker role
sh(f"insert into farm_members(farm_id,user_id,role) values ('{FA}','{W}','worker')")
q(W, f"select cancel_sale('{s1}','mistake')", expect_error='Only owners and managers'); assert q(W, "select count(*) from batches") == '1'; ok('worker can read, cannot cancel')
assert q(W, f"with d as (delete from expenses where batch_id='{b1}' returning 1) select count(*) from d") == '0'; ok('worker cannot delete expenses')
q(W, f"insert into pricing_scenarios(farm_id,batch_id,inputs,results,approved_price) values ('{FA}','{b1}','{{}}','{{}}',4000)", expect_error='Only owners and managers can approve'); ok('worker cannot approve price')
q(A, f"insert into pricing_scenarios(farm_id,batch_id,inputs,results,approved_price) values ('{FA}','{b1}','{{}}','{{}}',4000)"); assert q(A, "select approved_by::text from pricing_scenarios") == A; ok('owner approval stamped by server')
q(A, f"select cancel_sale('{s1}','customer returned')"); assert q(A, f"select status||'/'||paid from sale_balances where sale_id='{s1}'") == 'cancelled/0'; assert q(A, f"select count(*) from payments where sale_id='{s1}' and amount<0") == '1'; ok('cancel creates refund; birds freed')
assert q(A, f"select batch_available_birds('{b1}')") == '98'; ok('availability restored after cancel')
q(A, f"insert into payments(farm_id,sale_id,paid_on,amount,method) values ('{FA}','{s1}','2026-11-12',10,'Cash')", expect_error='cancelled sale')
# report inputs and close
js = json.loads(q(A, f"select batch_report_inputs('{b1}')")); assert js['production']['deaths'] == 2 and js['batch']['chicks'] == 100; ok('batch_report_inputs')
q(A, f"select complete_batch('{b1}','{{\"version\":1}}'::jsonb)"); assert q(A, f"select status from batches where id='{b1}'") == 'completed'; q(A, f"select create_sale('{{\"farm_id\":\"{FA}\",\"sale_date\":\"2026-11-12\",\"sale_format\":\"live\",\"items\":[{{\"batch_id\":\"{b1}\",\"birds\":1,\"unit_price\":4000}}]}}'::jsonb)", expect_error='active batch'); ok('close batch, no sales afterwards')
# inventory view isolation
q(A, f"insert into inventory_items(farm_id,name,category,unit) values ('{FA}','Bedding','Bedding','bag')"); q(B, "select 1"); assert q(B, "select count(*) from inventory_stock") == '0'; ok('security_invoker views isolate farms')
# team
q(A, f"select add_member_by_email('{FA}','B@X.com','manager')"); assert q(A, f"select count(*) from list_members('{FA}')") == '3'; ok('add_member_by_email and list_members')
q(B, f"select add_member_by_email('{FA}','w@x.com','owner')", expect_error='Only the owner'); q(A, f"update farm_members set role='worker' where farm_id='{FA}' and user_id='{A}'", expect_error='at least one owner'); q(A, f"delete from farm_members where farm_id='{FA}' and user_id='{A}'", expect_error='at least one owner'); ok('last-owner protection')
# health
b3 = batch(FA, 'A3')
hid = q(A, f"""select add_health_record('{{"batch_id":"{b3}","record_date":"2026-11-05","kind":"medication","description":"Treatment","product":"X","withdrawal_days":"5","cost":"8000","as_expense":true}}'::jsonb)""")
assert q(A, f"select count(*) from expenses where batch_id='{b3}' and category='Medication' and total_amount=8000") == '1'; ok('health record adds expense')
q(A, f"insert into vaccination_schedules(farm_id,batch_id,vaccine,due_day) values ('{FA}','{b3}','V1',7)"); sid = q(A, f"select id from vaccination_schedules where batch_id='{b3}'")
q(A, f"select complete_vaccination('{sid}','2026-11-08',0,false)"); q(A, f"select complete_vaccination('{sid}','2026-11-08',0,false)", expect_error='already'); assert q(A, f"select count(*) from health_records where batch_id='{b3}' and kind='vaccination'") == '1'; ok('complete_vaccination once')
b4 = batch(FA, 'A4'); assert q(A, f"select copy_vaccination_schedule('{b3}','{b4}')") == '1'; ok('copy schedule')
# demo farm
FD = q(A, "select create_demo_farm()"); q(A, "select create_demo_farm()", expect_error='already have a demo'); ok('demo farm created once')
print(q(A, f"select string_agg(code||': survivors '||(chicks_purchased-deaths-culls+net_other)||', sold '||sold||', reserved '||reserved||', available '||available, ' | ') from batch_bird_balance where farm_id='{FD}'"))
print(q(A, f"select string_agg(code||': total_cost '||total_cost||' (feed '||feed_cost||', inv '||inventory_cost||', depr '||depreciation||')', ' | ') from batch_cost_summary where farm_id='{FD}'"))
print(q(A, f"select 'revenue '||sum(total) filter (where status='active')||', paid '||sum(paid) filter (where status='active')||', owed '||sum(outstanding) filter (where status='active') from sale_balances where farm_id='{FD}'"))
d1 = q(A, f"select id from batches where farm_id='{FD}' and code='DEMO-1'"); assert q(A, f"select available from batch_bird_balance where batch_id='{d1}'") == '0' and q(A, f"select status from batches where id='{d1}'") == 'completed'; ok('demo batch 1 fully sold and closed')
assert q(A, f"select count(*) from feed_consumption where farm_id='{FD}'") != '0'; assert q(A, f"select min(sum_stock)>=0 from (select sum(p.q)-coalesce(sum(c.q),0) sum_stock from (select feed_type_id, sum(quantity_kg) q from feed_purchases where farm_id='{FD}' group by 1) p left join (select feed_type_id, sum(quantity_kg) q from feed_consumption where farm_id='{FD}' group by 1) c using(feed_type_id) group by p.feed_type_id) z") == 't'; ok('demo feed stock never negative')
q(A, f"select delete_demo_farm('{FA}')", expect_error='not a demo farm')
q(A, f"select delete_demo_farm('{FD}')"); left = q(A, f"select (select count(*) from farms where id='{FD}')+(select count(*) from audit_logs where farm_id='{FD}')"); assert left == '0', left; ok('demo farm deleted completely')
assert q(A, "select count(*) from batches") == '3'; ok('real farm data untouched by demo purge')
print('ALL DB TESTS PASSED')
