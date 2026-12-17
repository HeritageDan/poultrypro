import { supabase } from './supabase';
import { buildBatchReport, ReportInputs } from './finance';
import { today } from './format';
import { checkOnline, getFarmSnapshot, isNetworkError, loadOutbox, offlineViews } from './offline';
import type { Role } from './auth';

/** Fetch raw facts from the database (or local offline snapshot), then compute the report with the tested finance library. */
export async function generateReport(batchId: string, farmId?: string | null, role: Role | null = null) {
  const online = await checkOnline();
  const hasPending = farmId ? (await loadOutbox(farmId)).length > 0 : false;

  let d: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (online && !hasPending) {
    try {
      const { data, error } = await supabase.rpc('batch_report_inputs', { p_batch: batchId });
      if (error) throw new Error(error.message);
      d = data;
    } catch (e) {
      if (!farmId || !isNetworkError(e)) throw e;
      const snap = await getFarmSnapshot(farmId, role, { preferFresh: false });
      d = offlineViews.reportInputs(snap, batchId, today());
    }
  } else if (farmId) {
    const snap = await getFarmSnapshot(farmId, role, { preferFresh: false });
    d = offlineViews.reportInputs(snap, batchId, today());
  } else {
    throw new Error('Offline: unable to load report without farm context.');
  }

  const inputs: ReportInputs = {
    batch: { code: d.batch.code, name: d.batch.name, chicks: d.batch.chicks, startWeightG: d.batch.start_weight_g },
    deaths: Number(d.production.deaths),
    culls: Number(d.production.culls),
    netOther: Number(d.production.net_other),
    feedKg: Number(d.production.feed_kg),
    ledgerFeedKg: Number(d.ledger_feed_kg),
    latestWeightG: d.latest_weight_g === null ? null : Number(d.latest_weight_g),
    sold: Number(d.sales.sold),
    reserved: Number(d.reserved),
    soldWeightKg: Number(d.sales.weight_kg),
    weighedBirds: Number(d.sales.weighed_birds),
    directByCategory: Object.fromEntries(Object.entries(d.direct_by_category as Record<string, number>).map(([k, v]) => [k, Number(v)])),
    feedCost: Number(d.costs.feed),
    inventoryCost: Number(d.costs.inventory),
    overhead: Number(d.costs.overhead),
    depreciation: Number(d.costs.depreciation),
    recognizedRevenue: Number(d.sales.recognized),
    collected: Number(d.sales.collected),
  };
  return { inputs, report: buildBatchReport(inputs) };
}
