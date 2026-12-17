import type { Raw } from '../analytics';
import type { Role } from '../auth';
import type {
  BatchRecord,
  BatchReportRecord,
  CustomerPriceRecord,
  DailyProductionRecord,
  ExpenseRecord,
  FarmSnapshot,
  FeedConsumptionRecord,
  HealthRecord,
  InventoryMovementRecord,
  OfflineOp,
  PaymentRecord,
  PricingScenarioRecord,
  SaleItemRecord,
  SaleRecord,
  VaccinationScheduleRecord,
} from './types';

export function emptySnapshot(farmId: string): FarmSnapshot {
  return {
    farmId,
    lastSyncedAt: null,
    batches: [],
    daily_production: [],
    feed_types: [],
    feed_purchases: [],
    feed_consumption: [],
    expenses: [],
    inventory_items: [],
    inventory_movements: [],
    health_records: [],
    vaccination_schedules: [],
    customers: [],
    customer_prices: [],
    sales: [],
    sale_items: [],
    payments: [],
    market_prices: [],
    demand_estimates: [],
    pricing_scenarios: [],
    batch_reports: [],
  };
}

const isoDate = (s: string) => s.slice(0, 10);
const parseDayMs = (d: string) => Date.parse(`${isoDate(d)}T00:00:00Z`);
const addDaysIso = (d: string, n: number) => {
  const x = new Date(parseDayMs(d));
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const diffDays = (later: string, earlier: string) => Math.round((parseDayMs(later) - parseDayMs(earlier)) / 86_400_000);
const strOrNull = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s : null;
};
const numOrNull = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));

export interface BatchBirdBalanceRow {
  batch_id: string;
  farm_id: string;
  code: string;
  status: string;
  chicks_purchased: number;
  deaths: number;
  culls: number;
  net_other: number;
  sold: number;
  reserved: number;
  alive_unsold: number;
  available: number;
}

export interface BatchCostSummaryRow {
  batch_id: string;
  farm_id: string;
  code: string;
  chicks_purchased: number;
  direct_expenses: number;
  overhead: number;
  depreciation: number;
  feed_cost: number;
  inventory_cost: number;
  total_cost: number;
}

export interface SaleBalanceRow {
  sale_id: string;
  farm_id: string;
  customer_id: string | null;
  sale_date: string;
  status: 'reserved' | 'active' | 'cancelled';
  sale_format: 'live' | 'dressed';
  receipt_no: number;
  discount: number;
  extra_charges: number;
  birds: number;
  gross: number;
  total: number;
  paid: number;
  outstanding: number;
}

export function computeBatchAvailableBirds(snap: FarmSnapshot, batchId: string): number {
  const b = snap.batches.find(x => x.id === batchId);
  if (!b) return 0;
  const prodDelta = snap.daily_production
    .filter(d => d.batch_id === batchId)
    .reduce((a, d) => a + d.deaths + d.culls + d.transfers_out - d.additions - d.transfers_in, 0);
  const activeOrReserved = new Set(snap.sales.filter(s => s.status === 'active' || s.status === 'reserved').map(s => s.id));
  const committed = snap.sale_items
    .filter(si => si.batch_id === batchId && activeOrReserved.has(si.sale_id))
    .reduce((a, si) => a + si.birds, 0);
  return b.chicks_purchased - prodDelta - committed;
}

export function computeBatchOpeningPopulation(snap: FarmSnapshot, batchId: string, date: string): number {
  const b = snap.batches.find(x => x.id === batchId);
  if (!b) return 0;
  const prodDelta = snap.daily_production
    .filter(d => d.batch_id === batchId && d.record_date <= date)
    .reduce((a, d) => a + d.deaths + d.culls + d.transfers_out - d.additions - d.transfers_in, 0);
  const priorActiveSales = new Set(snap.sales.filter(s => s.status === 'active' && s.sale_date < date).map(s => s.id));
  const soldBefore = snap.sale_items
    .filter(si => si.batch_id === batchId && priorActiveSales.has(si.sale_id))
    .reduce((a, si) => a + si.birds, 0);
  return b.chicks_purchased - prodDelta - soldBefore;
}

export function computeBatchBirdBalance(snap: FarmSnapshot): BatchBirdBalanceRow[] {
  const saleMap = new Map(snap.sales.map(s => [s.id, s]));
  return snap.batches.map(b => {
    const daily = snap.daily_production.filter(d => d.batch_id === b.id);
    const deaths = daily.reduce((a, d) => a + d.deaths, 0);
    const culls = daily.reduce((a, d) => a + d.culls, 0);
    const net_other = daily.reduce((a, d) => a + d.additions + d.transfers_in - d.transfers_out, 0);
    let sold = 0;
    let reserved = 0;
    for (const si of snap.sale_items) {
      if (si.batch_id !== b.id) continue;
      const st = saleMap.get(si.sale_id)?.status;
      if (st === 'active') sold += si.birds;
      else if (st === 'reserved') reserved += si.birds;
    }
    const alive_unsold = b.chicks_purchased - deaths - culls + net_other - sold;
    return {
      batch_id: b.id,
      farm_id: b.farm_id,
      code: b.code,
      status: b.status,
      chicks_purchased: b.chicks_purchased,
      deaths,
      culls,
      net_other,
      sold,
      reserved,
      alive_unsold,
      available: alive_unsold - reserved,
    };
  });
}

export function computeBatchCostSummary(snap: FarmSnapshot, todayDate: string): BatchCostSummaryRow[] {
  const feedAgg = new Map<string, { kg: number; price: number }>();
  for (const p of snap.feed_purchases) {
    const cur = feedAgg.get(p.feed_type_id) ?? { kg: 0, price: 0 };
    cur.kg += Number(p.quantity_kg);
    cur.price += Number(p.total_price);
    feedAgg.set(p.feed_type_id, cur);
  }
  const feedPerKg = new Map<string, number>();
  for (const [id, v] of feedAgg) if (v.kg > 0) feedPerKg.set(id, v.price / v.kg);

  const invAgg = new Map<string, { qty: number; val: number }>();
  for (const m of snap.inventory_movements) {
    if (m.reason === 'purchase' && m.unit_cost !== null) {
      const cur = invAgg.get(m.item_id) ?? { qty: 0, val: 0 };
      cur.qty += Number(m.quantity);
      cur.val += Number(m.quantity) * Number(m.unit_cost);
      invAgg.set(m.item_id, cur);
    }
  }
  const invPerUnit = new Map<string, number>();
  for (const [id, v] of invAgg) if (v.qty > 0) invPerUnit.set(id, v.val / v.qty);

  return snap.batches.map(b => {
    const direct_expenses = snap.expenses
      .filter(e => e.batch_id === b.id && e.cost_type === 'direct')
      .reduce((a, e) => a + Number(e.total_amount), 0);
    const overhead = snap.expenses
      .filter(e => e.batch_id === b.id && e.cost_type === 'overhead')
      .reduce((a, e) => a + Number(e.total_amount), 0);

    const endBatch = b.completed_at ? isoDate(b.completed_at) : todayDate;
    let depreciation = 0;
    for (const e of snap.expenses) {
      if (e.cost_type !== 'capital' || !e.useful_life_days) continue;
      if (e.batch_id !== null && e.batch_id !== b.id) continue;
      const capEnd = addDaysIso(e.expense_date, e.useful_life_days);
      const overlapEnd = endBatch < capEnd ? endBatch : capEnd;
      const overlapStart = b.acquisition_date > e.expense_date ? b.acquisition_date : e.expense_date;
      const days = Math.max(0, diffDays(overlapEnd, overlapStart) + 1);
      depreciation += ((Number(e.total_amount) - Number(e.residual_value ?? 0)) / e.useful_life_days) * days;
    }
    depreciation = Math.round(depreciation);

    const feed_cost = Math.round(
      snap.feed_consumption
        .filter(fc => fc.batch_id === b.id)
        .reduce((a, fc) => a + (Number(fc.quantity_kg) + Number(fc.wasted_kg)) * (feedPerKg.get(fc.feed_type_id) ?? 0), 0),
    );
    const inventory_cost = Math.round(
      snap.inventory_movements
        .filter(m => m.batch_id === b.id && (m.reason === 'consumption' || m.reason === 'waste'))
        .reduce((a, m) => a + -Number(m.quantity) * (invPerUnit.get(m.item_id) ?? 0), 0),
    );

    return {
      batch_id: b.id,
      farm_id: b.farm_id,
      code: b.code,
      chicks_purchased: b.chicks_purchased,
      direct_expenses,
      overhead,
      depreciation,
      feed_cost,
      inventory_cost,
      total_cost: direct_expenses + overhead + depreciation + feed_cost + inventory_cost,
    };
  });
}

export function computeSaleBalances(snap: FarmSnapshot): SaleBalanceRow[] {
  return snap.sales.map(s => {
    const items = snap.sale_items.filter(si => si.sale_id === s.id);
    const birds = items.reduce((a, it) => a + Number(it.birds), 0);
    const gross = items.reduce((a, it) => a + Number(it.birds) * Number(it.unit_price), 0);
    const total = gross - Number(s.discount) + Number(s.extra_charges);
    const paid = snap.payments.filter(p => p.sale_id === s.id).reduce((a, p) => a + Number(p.amount), 0);
    return {
      sale_id: s.id,
      farm_id: s.farm_id,
      customer_id: s.customer_id,
      sale_date: s.sale_date,
      status: s.status,
      sale_format: s.sale_format,
      receipt_no: s.receipt_no,
      discount: Number(s.discount),
      extra_charges: Number(s.extra_charges),
      birds,
      gross,
      total,
      paid,
      outstanding: total - paid,
    };
  });
}

export function computeBatchReportInputs(snap: FarmSnapshot, batchId: string, todayDate: string) {
  const b = snap.batches.find(x => x.id === batchId);
  if (!b) throw new Error('Batch not found');
  const sbMap = new Map(computeSaleBalances(snap).map(s => [s.sale_id, s]));
  const perSale = new Map<string, { birds: number; bg: number; wkg: number; wb: number }>();
  let reserved = 0;

  for (const si of snap.sale_items) {
    if (si.batch_id !== batchId) continue;
    const sb = sbMap.get(si.sale_id);
    if (!sb) continue;
    if (sb.status === 'reserved') reserved += si.birds;
    if (sb.status !== 'active') continue;
    const e = perSale.get(si.sale_id) ?? { birds: 0, bg: 0, wkg: 0, wb: 0 };
    e.birds += si.birds;
    e.bg += si.birds * si.unit_price;
    if (si.avg_weight_kg !== null) {
      e.wkg += si.birds * si.avg_weight_kg;
      e.wb += si.birds;
    }
    perSale.set(si.sale_id, e);
  }

  let sold = 0;
  let recognized = 0;
  let collected = 0;
  let weight_kg = 0;
  let weighed_birds = 0;
  for (const [sid, e] of perSale) {
    const sb = sbMap.get(sid)!;
    const share = sb.gross > 0 ? e.bg / sb.gross : 0;
    sold += e.birds;
    recognized += sb.total * share;
    collected += sb.paid * share;
    weight_kg += e.wkg;
    weighed_birds += e.wb;
  }

  const daily = snap.daily_production.filter(d => d.batch_id === batchId);
  const latestW = daily
    .filter(d => d.avg_weight_g !== null)
    .sort((x, y) => (x.record_date + (x.created_at ?? '')).localeCompare(y.record_date + (y.created_at ?? '')))
    .pop();
  const cost = computeBatchCostSummary(snap, todayDate).find(c => c.batch_id === batchId);
  const direct_by_category: Record<string, number> = {};
  for (const e of snap.expenses) {
    if (e.batch_id === batchId && e.cost_type === 'direct') {
      direct_by_category[e.category] = (direct_by_category[e.category] ?? 0) + Number(e.total_amount);
    }
  }

  return {
    batch: {
      code: b.code,
      name: b.name,
      chicks: b.chicks_purchased,
      cost_per_chick: b.cost_per_chick,
      start_weight_g: b.start_avg_weight_g,
      acquisition_date: b.acquisition_date,
      status: b.status,
      planned_days: b.planned_days,
      target_weight_kg: b.target_weight_kg,
    },
    production: {
      deaths: daily.reduce((a, d) => a + d.deaths, 0),
      culls: daily.reduce((a, d) => a + d.culls, 0),
      net_other: daily.reduce((a, d) => a + d.additions + d.transfers_in - d.transfers_out, 0),
      feed_kg: daily.reduce((a, d) => a + d.feed_kg, 0),
    },
    latest_weight_g: latestW?.avg_weight_g ?? null,
    ledger_feed_kg: snap.feed_consumption.filter(fc => fc.batch_id === batchId).reduce((a, fc) => a + fc.quantity_kg, 0),
    costs: {
      feed: cost?.feed_cost ?? 0,
      inventory: cost?.inventory_cost ?? 0,
      overhead: cost?.overhead ?? 0,
      depreciation: cost?.depreciation ?? 0,
    },
    direct_by_category,
    sales: {
      sold,
      recognized: Math.round(recognized),
      collected: Math.round(collected),
      weight_kg,
      weighed_birds,
    },
    reserved,
  };
}

export function snapshotToRaw(snap: FarmSnapshot, todayDate: string): Raw {
  return {
    batches: snap.batches.map(b => ({
      id: b.id,
      code: b.code,
      name: b.name,
      status: b.status,
      acquisition_date: b.acquisition_date,
      chicks_purchased: b.chicks_purchased,
      start_avg_weight_g: b.start_avg_weight_g,
    })),
    cost: computeBatchCostSummary(snap, todayDate),
    balance: computeBatchBirdBalance(snap),
    daily: snap.daily_production,
    expenses: snap.expenses,
    feedPurchases: snap.feed_purchases,
    feedCons: snap.feed_consumption,
    invMoves: snap.inventory_movements,
    saleItems: snap.sale_items,
    sales: computeSaleBalances(snap),
    payments: snap.payments,
    customers: snap.customers,
    scenarios: snap.pricing_scenarios,
  };
}

function healthExpenseCategory(kind: string): string {
  switch (kind) {
    case 'vaccination':
      return 'Vaccines';
    case 'medication':
      return 'Medication';
    case 'vet_visit':
      return 'Veterinary services';
    case 'biosecurity':
      return 'Cleaning and disinfection';
    default:
      return 'Other expenses';
  }
}

export function applyMutation(
  src: FarmSnapshot,
  op: OfflineOp,
  role: Role | null,
  todayDate: string,
  makeId: () => string,
): { snapshot: FarmSnapshot; createdId?: string } {
  const s = structuredClone(src);
  const nowIso = new Date().toISOString();

  switch (op.type) {
    case 'create_batch': {
      const p = op.payload;
      const code = String(p.code ?? '').trim();
      if (s.batches.some(b => b.code === code)) throw new Error('A batch with this code already exists.');
      const chicks = Number(p.chicks_purchased);
      const costPerChick = Number(p.cost_per_chick);
      const acq = String(p.acquisition_date);
      const batch: BatchRecord = {
        id: op.tempId,
        farm_id: s.farmId,
        code,
        name: String(p.name ?? ''),
        acquisition_date: acq,
        chicks_purchased: chicks,
        supplier: strOrNull(p.supplier),
        breed: strOrNull(p.breed),
        cost_per_chick: costPerChick,
        start_avg_weight_g: numOrNull(p.start_avg_weight_g),
        housing_location: strOrNull(p.housing_location),
        planned_days: numOrNull(p.planned_days),
        target_weight_kg: numOrNull(p.target_weight_kg),
        expected_sale_date: strOrNull(p.expected_sale_date),
        status: (strOrNull(p.status) as BatchRecord['status']) ?? 'planned',
        completed_at: null,
        created_at: nowIso,
      };
      s.batches.unshift(batch);
      s.expenses.unshift({
        id: makeId(),
        farm_id: s.farmId,
        batch_id: op.tempId,
        expense_date: acq,
        category: 'Chick purchases',
        description: 'Initial chicks',
        quantity: chicks,
        unit: 'chick',
        unit_price: costPerChick,
        total_amount: chicks * costPerChick,
        cost_type: 'direct',
        useful_life_days: null,
        residual_value: 0,
        supplier: strOrNull(p.supplier),
        payment_status: 'paid',
        recurring_rule: null,
        notes: null,
      });
      return { snapshot: s, createdId: op.tempId };
    }

    case 'update_batch': {
      const b = s.batches.find(x => x.id === op.id);
      if (!b) throw new Error('Batch not found');
      b.status = op.patch.status;
      if (op.patch.completed_at !== undefined) b.completed_at = op.patch.completed_at;
      return { snapshot: s };
    }

    case 'complete_batch': {
      const b = s.batches.find(x => x.id === op.batchId);
      if (!b) throw new Error('Batch not found');
      if (b.status !== 'active') throw new Error('Only an active batch can be closed');
      b.status = 'completed';
      b.completed_at = nowIso;
      const rep: BatchReportRecord = {
        id: op.tempReportId,
        farm_id: s.farmId,
        batch_id: op.batchId,
        snapshot: op.snapshot,
        generated_at: nowIso,
      };
      s.batch_reports.unshift(rep);
      return { snapshot: s, createdId: op.tempReportId };
    }

    case 'insert_daily': {
      const r = op.row;
      if (s.daily_production.some(d => d.batch_id === r.batch_id && d.record_date === r.record_date && d.shift === r.shift)) {
        throw new Error('A record for this batch, date and shift already exists. Choose another shift or date.');
      }
      const closing = r.opening_population - r.deaths - r.culls + r.additions - r.transfers_out + r.transfers_in;
      if (closing < 0) throw new Error('Closing population cannot be negative');
      const full: DailyProductionRecord = { ...r, closing_population: closing, created_at: nowIso };
      s.daily_production.unshift(full);
      if (r.feed_type_id && r.feed_kg > 0) {
        s.feed_consumption.push({
          id: makeId(),
          farm_id: s.farmId,
          batch_id: r.batch_id,
          feed_type_id: r.feed_type_id,
          consumed_on: r.record_date,
          quantity_kg: r.feed_kg,
          wasted_kg: 0,
          daily_id: r.id,
        });
      }
      return { snapshot: s, createdId: r.id };
    }

    case 'insert_feed_type':
      s.feed_types.push(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'insert_feed_purchase':
      s.feed_purchases.unshift(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'insert_feed_waste':
      s.feed_consumption.push(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'insert_expenses':
      s.expenses.unshift(...op.rows);
      return { snapshot: s };

    case 'update_expense': {
      const idx = s.expenses.findIndex(e => e.id === op.id);
      if (idx === -1) throw new Error('Expense not found');
      s.expenses[idx] = { ...s.expenses[idx], ...op.patch };
      return { snapshot: s };
    }

    case 'delete_expense': {
      if (role !== 'owner' && role !== 'manager') throw new Error('Only owners and managers can delete expenses.');
      s.expenses = s.expenses.filter(e => e.id !== op.id);
      return { snapshot: s };
    }

    case 'insert_inv_item':
      s.inventory_items.push(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'insert_inv_move': {
      const m = op.row;
      const cur = s.inventory_movements.filter(x => x.item_id === m.item_id).reduce((a, x) => a + x.quantity, 0);
      if (cur + m.quantity < 0) throw new Error('Not enough stock available.');
      s.inventory_movements.unshift(m);
      return { snapshot: s, createdId: m.id };
    }

    case 'insert_vaccine_schedule':
      s.vaccination_schedules.push(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'delete_vaccine_schedule':
      s.vaccination_schedules = s.vaccination_schedules.filter(v => v.id !== op.id);
      return { snapshot: s };

    case 'complete_vaccination': {
      const sch = s.vaccination_schedules.find(v => v.id === op.id);
      if (!sch) throw new Error('Schedule item not found');
      if (sch.done_on) throw new Error('This vaccination is already recorded as done');
      sch.done_on = op.date;
      const h: HealthRecord = {
        id: op.tempHealthId,
        farm_id: s.farmId,
        batch_id: sch.batch_id,
        record_date: op.date,
        kind: 'vaccination',
        description: sch.vaccine,
        product: sch.vaccine,
        withdrawal_days: null,
        cost: op.cost,
        vet_name: null,
        notes: null,
      };
      s.health_records.unshift(h);
      if (op.cost > 0 && op.asExpense) {
        s.expenses.unshift({
          id: makeId(),
          farm_id: s.farmId,
          batch_id: sch.batch_id,
          expense_date: op.date,
          category: 'Vaccines',
          description: sch.vaccine,
          quantity: null,
          unit: null,
          unit_price: null,
          total_amount: op.cost,
          cost_type: 'direct',
          useful_life_days: null,
          residual_value: 0,
          supplier: null,
          payment_status: 'paid',
          recurring_rule: null,
          notes: null,
        });
      }
      return { snapshot: s, createdId: op.tempHealthId };
    }

    case 'copy_vaccination_schedule': {
      const srcRows = s.vaccination_schedules.filter(v => v.batch_id === op.fromBatchId);
      srcRows.forEach((v, i) => {
        const copy: VaccinationScheduleRecord = {
          id: op.tempIds[i] ?? makeId(),
          farm_id: s.farmId,
          batch_id: op.toBatchId,
          vaccine: v.vaccine,
          due_day: v.due_day,
          done_on: null,
          notes: null,
        };
        s.vaccination_schedules.push(copy);
      });
      return { snapshot: s };
    }

    case 'add_health_record': {
      const p = op.payload;
      const cost = Number(p.cost || 0);
      const wd = numOrNull(p.withdrawal_days);
      if (cost < 0 || (wd ?? 0) < 0) throw new Error('Cost and withdrawal days cannot be negative');
      const kind = String(p.kind);
      const batchId = String(p.batch_id);
      const recDate = String(p.record_date);
      const desc = strOrNull(p.description);
      const hr: HealthRecord = {
        id: op.tempId,
        farm_id: s.farmId,
        batch_id: batchId,
        record_date: recDate,
        kind,
        description: desc,
        product: strOrNull(p.product),
        withdrawal_days: wd,
        cost,
        vet_name: strOrNull(p.vet_name),
        notes: strOrNull(p.notes),
      };
      s.health_records.unshift(hr);
      if (cost > 0 && Boolean(p.as_expense)) {
        s.expenses.unshift({
          id: makeId(),
          farm_id: s.farmId,
          batch_id: batchId,
          expense_date: recDate,
          category: healthExpenseCategory(kind),
          description: desc ?? kind.replace('_', ' '),
          quantity: null,
          unit: null,
          unit_price: null,
          total_amount: cost,
          cost_type: 'direct',
          useful_life_days: null,
          residual_value: 0,
          supplier: strOrNull(p.vet_name),
          payment_status: 'paid',
          recurring_rule: null,
          notes: null,
        });
      }
      return { snapshot: s, createdId: op.tempId };
    }

    case 'delete_health_record':
      s.health_records = s.health_records.filter(h => h.id !== op.id);
      return { snapshot: s };

    case 'insert_customer':
      s.customers.push(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'update_customer': {
      const idx = s.customers.findIndex(c => c.id === op.id);
      if (idx === -1) throw new Error('Customer not found');
      s.customers[idx] = { ...s.customers[idx], ...op.patch };
      return { snapshot: s };
    }

    case 'upsert_customer_prices': {
      for (const row of op.rows) {
        const idx = s.customer_prices.findIndex(x => x.customer_id === row.customer_id && x.sale_format === row.sale_format);
        if (idx >= 0) s.customer_prices[idx] = row;
        else s.customer_prices.push(row);
      }
      return { snapshot: s };
    }

    case 'create_sale': {
      const p = op.payload;
      const items = (p.items as { batch_id: string; birds: number; avg_weight_kg?: string | number | null; unit_price: number }[]) ?? [];
      if (!items.length) throw new Error('Add at least one line');
      const status = (strOrNull(p.status) as SaleRecord['status']) ?? 'active';
      const perBatch = new Map<string, number>();
      for (const it of items) {
        const b = s.batches.find(x => x.id === it.batch_id);
        if (!b || b.status !== 'active') throw new Error('Birds can only be sold from an active batch');
        perBatch.set(it.batch_id, (perBatch.get(it.batch_id) ?? 0) + Number(it.birds));
      }
      if (status !== 'cancelled') {
        for (const [bid, reqBirds] of perBatch) {
          const avail = computeBatchAvailableBirds(s, bid);
          if (avail < reqBirds) throw new Error(`Cannot sell ${reqBirds} birds: only ${avail} available`);
        }
      }
      const gross = items.reduce((a, it) => a + Number(it.birds) * Number(it.unit_price), 0);
      const discount = Number(p.discount || 0);
      const extra = Number(p.extra_charges || 0);
      const total = gross - discount + extra;
      if (total < 0) throw new Error('Discount is larger than the sale amount');
      const paid = Number(p.paid || 0);
      if (paid > total) throw new Error('The amount paid is larger than the sale total.');
      const nextReceipt = s.sales.reduce((m, x) => Math.max(m, x.receipt_no || 0), 0) + 1;
      const sale: SaleRecord = {
        id: op.tempId,
        farm_id: s.farmId,
        customer_id: strOrNull(p.customer_id),
        sale_date: String(p.sale_date),
        status,
        sale_format: (p.sale_format as SaleRecord['sale_format']) ?? 'live',
        discount,
        extra_charges: extra,
        payment_method: strOrNull(p.payment_method),
        cancelled_reason: null,
        receipt_no: nextReceipt,
        created_at: nowIso,
      };
      s.sales.unshift(sale);
      for (const it of items) {
        const row: SaleItemRecord = {
          id: makeId(),
          farm_id: s.farmId,
          sale_id: op.tempId,
          batch_id: it.batch_id,
          birds: Number(it.birds),
          avg_weight_kg: numOrNull(it.avg_weight_kg),
          unit_price: Number(it.unit_price),
        };
        s.sale_items.push(row);
      }
      if (paid > 0) {
        const pay: PaymentRecord = {
          id: makeId(),
          farm_id: s.farmId,
          sale_id: op.tempId,
          paid_on: String(p.sale_date),
          amount: paid,
          method: strOrNull(p.payment_method),
          notes: null,
        };
        s.payments.push(pay);
      }
      return { snapshot: s, createdId: op.tempId };
    }

    case 'insert_payment': {
      const p = op.row;
      if (p.amount === 0) throw new Error('Payment amount cannot be zero');
      const sb = computeSaleBalances(s).find(x => x.sale_id === p.sale_id);
      if (!sb) throw new Error('Sale not found');
      if (sb.status === 'cancelled') throw new Error('Cannot take a payment on a cancelled sale');
      if (p.amount > sb.outstanding) throw new Error(`Payment is larger than the outstanding balance (${sb.outstanding} FCFA)`);
      s.payments.push(p);
      return { snapshot: s, createdId: p.id };
    }

    case 'confirm_sale': {
      const sale = s.sales.find(x => x.id === op.id);
      if (!sale) throw new Error('Sale not found');
      if (sale.status === 'cancelled') throw new Error('A cancelled sale cannot be changed.');
      sale.status = 'active';
      return { snapshot: s };
    }

    case 'cancel_sale': {
      if (role !== 'owner' && role !== 'manager') throw new Error('Only owners and managers can cancel sales');
      const sale = s.sales.find(x => x.id === op.id);
      if (!sale) throw new Error('Sale not found');
      if (sale.status === 'cancelled') throw new Error('This sale is already cancelled');
      if (!op.reason.trim()) throw new Error('A reason is required');
      const paid = s.payments.filter(p => p.sale_id === op.id).reduce((a, p) => a + p.amount, 0);
      sale.status = 'cancelled';
      sale.cancelled_reason = op.reason;
      if (paid !== 0) {
        s.payments.push({
          id: makeId(),
          farm_id: s.farmId,
          sale_id: op.id,
          paid_on: todayDate,
          amount: -paid,
          method: 'refund',
          notes: `Refund on cancellation: ${op.reason}`,
        });
      }
      return { snapshot: s };
    }

    case 'insert_market_price':
      s.market_prices.unshift(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'delete_market_price':
      s.market_prices = s.market_prices.filter(m => m.id !== op.id);
      return { snapshot: s };

    case 'save_demand_estimates': {
      s.demand_estimates = s.demand_estimates.filter(d => d.batch_id !== op.batchId);
      for (const r of op.rows) {
        s.demand_estimates.push({
          id: makeId(),
          farm_id: s.farmId,
          batch_id: op.batchId,
          price: r.price,
          expected_birds: r.birds,
          created_at: nowIso,
        });
      }
      return { snapshot: s };
    }

    case 'insert_pricing_scenario': {
      if (op.row.approved_price !== null && role !== 'owner' && role !== 'manager') {
        throw new Error('Only owners and managers can approve a selling price');
      }
      const rec: PricingScenarioRecord = {
        ...op.row,
        approved_by: op.row.approved_price !== null ? 'offline' : null,
        approved_at: op.row.approved_price !== null ? nowIso : null,
      };
      s.pricing_scenarios.unshift(rec);
      return { snapshot: s, createdId: rec.id };
    }

    case 'insert_batch_report':
      s.batch_reports.unshift(op.row);
      return { snapshot: s, createdId: op.row.id };

    case 'update_farm_settings':
    case 'upsert_profile':
      return { snapshot: s };
  }
}

export function remapValue<T>(val: T, idMap: Record<string, string>): T {
  if (typeof val === 'string') return (idMap[val] ?? val) as T;
  if (Array.isArray(val)) return val.map(x => remapValue(x, idMap)) as T;
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) out[k] = remapValue(v, idMap);
    return out as T;
  }
  return val;
}
