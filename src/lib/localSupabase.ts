import type { Session, AuthChangeEvent } from '@supabase/supabase-js';
import type { Role } from './auth';
import { applyMutation, computeBatchReportInputs, emptySnapshot } from './offline/engine';
import { newUuid } from './offline/storage';
import type {
  BatchRecord,
  BatchReportRecord,
  CustomerPriceRecord,
  CustomerRecord,
  DailyProductionRecord,
  DemandEstimateRecord,
  ExpenseRecord,
  FarmSnapshot,
  FeedConsumptionRecord,
  FeedPurchaseRecord,
  FeedTypeRecord,
  HealthRecord,
  InventoryItemRecord,
  InventoryMovementRecord,
  MarketPriceRecord,
  OfflineOp,
  PaymentRecord,
  PricingScenarioRecord,
  SaleItemRecord,
  SaleRecord,
  VaccinationScheduleRecord,
} from './offline/types';

interface LocalUser {
  id: string;
  email: string;
  full_name: string | null;
}

interface FarmRow {
  id: string;
  name: string;
  is_demo: boolean;
  vaccination_reminder_days: number;
}

interface FarmMemberRow {
  farm_id: string;
  user_id: string;
  role: Role;
}

interface AuditLogRow {
  id: number;
  farm_id: string;
  table_name: string;
  row_id: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  at: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
}

interface LocalDbState {
  activeUserId: string | null;
  users: LocalUser[];
  farms: FarmRow[];
  farm_members: FarmMemberRow[];
  batches: BatchRecord[];
  daily_production: DailyProductionRecord[];
  feed_types: FeedTypeRecord[];
  feed_purchases: FeedPurchaseRecord[];
  feed_consumption: FeedConsumptionRecord[];
  expenses: ExpenseRecord[];
  inventory_items: InventoryItemRecord[];
  inventory_movements: InventoryMovementRecord[];
  health_records: HealthRecord[];
  vaccination_schedules: VaccinationScheduleRecord[];
  customers: CustomerRecord[];
  customer_prices: CustomerPriceRecord[];
  sales: SaleRecord[];
  sale_items: SaleItemRecord[];
  payments: PaymentRecord[];
  market_prices: MarketPriceRecord[];
  demand_estimates: DemandEstimateRecord[];
  pricing_scenarios: PricingScenarioRecord[];
  batch_reports: BatchReportRecord[];
  audit_logs: AuditLogRow[];
  nextAuditId: number;
}

const STORAGE_KEY = 'poultrypro_local_db_v1';
const DEMO_USER_ID = '11111111-1111-4111-8111-111111111111';
const DEMO_EMAIL = 'demo@poultrypro.local';

function isoDaysOffset(offsetDays: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function buildDemoFarmData(farmId: string, userId: string) {
  const b1 = newUuid();
  const b2 = newUuid();
  const fs = newUuid();
  const fg = newUuid();
  const ff = newUuid();
  const inv = newUuid();
  const c1 = newUuid();
  const c2 = newUuid();
  const c3 = newUuid();
  const c4 = newUuid();

  const farm: FarmRow = {
    id: farmId,
    name: 'PoultryPro Demo Farm (sample data)',
    is_demo: true,
    vaccination_reminder_days: 3,
  };
  const member: FarmMemberRow = { farm_id: farmId, user_id: userId, role: 'owner' };

  const batches: BatchRecord[] = [
    {
      id: b1,
      farm_id: farmId,
      code: 'DEMO-1',
      name: 'Sample batch 1 (finished)',
      acquisition_date: isoDaysOffset(-75),
      chicks_purchased: 500,
      supplier: 'Sample hatchery',
      breed: 'Cobb 500',
      cost_per_chick: 600,
      start_avg_weight_g: 42,
      housing_location: 'House A',
      planned_days: 42,
      target_weight_kg: 2.4,
      expected_sale_date: isoDaysOffset(-33),
      status: 'completed',
      completed_at: `${isoDaysOffset(-30)}T12:00:00.000Z`,
      created_at: `${isoDaysOffset(-75)}T08:00:00.000Z`,
    },
    {
      id: b2,
      farm_id: farmId,
      code: 'DEMO-2',
      name: 'Sample batch 2 (in progress)',
      acquisition_date: isoDaysOffset(-24),
      chicks_purchased: 400,
      supplier: 'Sample hatchery',
      breed: 'Cobb 500',
      cost_per_chick: 650,
      start_avg_weight_g: 42,
      housing_location: 'House B',
      planned_days: 42,
      target_weight_kg: 2.4,
      expected_sale_date: isoDaysOffset(18),
      status: 'active',
      completed_at: null,
      created_at: `${isoDaysOffset(-24)}T08:00:00.000Z`,
    },
  ];

  const feed_types: FeedTypeRecord[] = [
    { id: fs, farm_id: farmId, name: 'Starter feed (sample)', stage: 'starter', reorder_level_kg: 100 },
    { id: fg, farm_id: farmId, name: 'Grower feed (sample)', stage: 'grower', reorder_level_kg: 100 },
    { id: ff, farm_id: farmId, name: 'Finisher feed (sample)', stage: 'finisher', reorder_level_kg: 100 },
  ];

  const daily_production: DailyProductionRecord[] = [];
  const feed_consumption: FeedConsumptionRecord[] = [];

  const weights1: Record<number, number> = { 7: 180, 14: 450, 21: 850, 28: 1350, 35: 1900, 42: 2400 };
  let pop1 = 500;
  for (let d = 1; d <= 42; d++) {
    const deaths = d <= 7 ? 2 + ((d * 7) % 3) : d <= 21 ? d % 2 : d % 3 === 0 ? 1 : 0;
    const feed_kg = Math.round((pop1 * (12 + 4.1 * d)) / 100) / 10;
    const feed_type_id = d <= 14 ? fs : d <= 28 ? fg : ff;
    const record_date = isoDaysOffset(-75 + d);
    const id = newUuid();
    daily_production.push({
      id,
      farm_id: farmId,
      batch_id: b1,
      record_date,
      shift: 'day',
      opening_population: pop1,
      deaths,
      culls: 0,
      additions: 0,
      transfers_out: 0,
      transfers_in: 0,
      closing_population: pop1 - deaths,
      feed_kg,
      avg_weight_g: weights1[d] ?? null,
      water_l: null,
      temperature_c: null,
      feed_type_id,
      health_notes: null,
      notes: null,
      created_at: `${record_date}T17:00:00.000Z`,
    });
    feed_consumption.push({
      id: newUuid(),
      farm_id: farmId,
      batch_id: b1,
      feed_type_id,
      consumed_on: record_date,
      quantity_kg: feed_kg,
      wasted_kg: 0,
      daily_id: id,
    });
    pop1 -= deaths;
  }

  const weights2: Record<number, number> = { 7: 175, 14: 440, 21: 830 };
  let pop2 = 400;
  for (let d = 1; d <= 23; d++) {
    const deaths = d <= 7 ? 2 + ((d * 7) % 3) : d <= 21 ? d % 2 : d % 3 === 0 ? 1 : 0;
    const feed_kg = Math.round((pop2 * (12 + 4.1 * d)) / 100) / 10;
    const feed_type_id = d <= 14 ? fs : fg;
    const record_date = isoDaysOffset(-24 + d);
    const id = newUuid();
    daily_production.push({
      id,
      farm_id: farmId,
      batch_id: b2,
      record_date,
      shift: 'day',
      opening_population: pop2,
      deaths,
      culls: 0,
      additions: 0,
      transfers_out: 0,
      transfers_in: 0,
      closing_population: pop2 - deaths,
      feed_kg,
      avg_weight_g: weights2[d] ?? null,
      water_l: null,
      temperature_c: null,
      feed_type_id,
      health_notes: null,
      notes: null,
      created_at: `${record_date}T17:00:00.000Z`,
    });
    feed_consumption.push({
      id: newUuid(),
      farm_id: farmId,
      batch_id: b2,
      feed_type_id,
      consumed_on: record_date,
      quantity_kg: feed_kg,
      wasted_kg: 0,
      daily_id: id,
    });
    pop2 -= deaths;
  }

  const feedTotals = new Map<string, number>();
  for (const fc of feed_consumption) {
    feedTotals.set(fc.feed_type_id, (feedTotals.get(fc.feed_type_id) ?? 0) + fc.quantity_kg);
  }
  const feedUnitPrices: Record<string, number> = { [fs]: 480, [fg]: 450, [ff]: 430 };
  const feed_purchases: FeedPurchaseRecord[] = Array.from(feedTotals.entries()).map(([ftId, kg]) => {
    const qty = Math.ceil(kg / 50) * 50 + 100;
    return {
      id: newUuid(),
      farm_id: farmId,
      feed_type_id: ftId,
      batch_id: null,
      purchase_date: isoDaysOffset(-76),
      supplier: 'Sample feed supplier',
      quantity_kg: qty,
      total_price: qty * (feedUnitPrices[ftId] ?? 450),
    };
  });

  const makeExp = (
    batch_id: string | null,
    offset: number,
    category: string,
    description: string | null,
    total_amount: number,
    cost_type: 'direct' | 'overhead' | 'capital' = 'direct',
    extra: Partial<ExpenseRecord> = {},
  ): ExpenseRecord => ({
    id: newUuid(),
    farm_id: farmId,
    batch_id,
    expense_date: isoDaysOffset(offset),
    category,
    description,
    quantity: null,
    unit: null,
    unit_price: null,
    total_amount,
    cost_type,
    useful_life_days: null,
    residual_value: 0,
    supplier: null,
    payment_status: 'paid',
    recurring_rule: null,
    notes: null,
    ...extra,
  });

  const expenses: ExpenseRecord[] = [
    makeExp(b1, -75, 'Chick purchases', 'Initial chicks', 300000, 'direct', { quantity: 500, unit: 'chick', unit_price: 600 }),
    makeExp(b2, -24, 'Chick purchases', 'Initial chicks', 260000, 'direct', { quantity: 400, unit: 'chick', unit_price: 650 }),
    makeExp(b1, -45, 'Labour', 'Part-time worker', 60000),
    makeExp(b2, -10, 'Labour', 'Part-time worker', 45000),
    makeExp(b1, -60, 'Electricity', 'Brooding and lighting', 15000),
    makeExp(b2, -12, 'Electricity', 'Brooding and lighting', 12000),
    makeExp(b1, -70, 'Heating and brooding', 'Charcoal', 18000),
    makeExp(b1, -50, 'Water', null, 8000),
    makeExp(b1, -70, 'Vaccines', 'Sample vaccines', 12000),
    makeExp(b2, -17, 'Vaccines', 'Sample vaccines', 10000),
    makeExp(b1, -30, 'Transportation', 'Delivery to customers', 10000),
    makeExp(b1, -45, 'Other expenses', 'Farm licence share (overhead)', 20000, 'overhead'),
    makeExp(null, -80, 'Housing and equipment', 'Drinkers and feeders (sample)', 450000, 'capital', {
      useful_life_days: 1500,
      residual_value: 50000,
    }),
  ];

  const inventory_items: InventoryItemRecord[] = [
    { id: inv, farm_id: farmId, name: 'Bedding shavings (sample)', category: 'Bedding', unit: 'bag', reorder_level: 10 },
  ];
  const inventory_movements: InventoryMovementRecord[] = [
    { id: newUuid(), farm_id: farmId, item_id: inv, batch_id: null, moved_on: isoDaysOffset(-76), quantity: 40, reason: 'purchase', unit_cost: 1200, notes: null },
    { id: newUuid(), farm_id: farmId, item_id: inv, batch_id: b1, moved_on: isoDaysOffset(-75), quantity: -15, reason: 'consumption', unit_cost: null, notes: null },
    { id: newUuid(), farm_id: farmId, item_id: inv, batch_id: b2, moved_on: isoDaysOffset(-24), quantity: -12, reason: 'consumption', unit_cost: null, notes: null },
  ];

  const customers: CustomerRecord[] = [
    { id: c1, farm_id: farmId, name: 'Mama Rose (sample)', phone: '670000001', customer_type: 'Restaurant', location: 'Yaoundé' },
    { id: c2, farm_id: farmId, name: 'Boucherie Centrale (sample)', phone: '670000002', customer_type: 'Retailer', location: 'Yaoundé' },
    { id: c3, farm_id: farmId, name: 'Mr. Tchoumi (sample)', phone: '670000003', customer_type: 'Individual', location: 'Mfou' },
    { id: c4, farm_id: farmId, name: 'Market trader (sample)', phone: '670000004', customer_type: 'Market trader', location: 'Mokolo' },
  ];
  const customer_prices: CustomerPriceRecord[] = [
    { id: newUuid(), farm_id: farmId, customer_id: c1, sale_format: 'live', unit_price: 3600 },
  ];

  const s1 = newUuid(), s2 = newUuid(), s3 = newUuid(), s4 = newUuid(), s5 = newUuid();
  const sales: SaleRecord[] = [
    { id: s1, farm_id: farmId, customer_id: c1, sale_date: isoDaysOffset(-32), status: 'active', sale_format: 'live', discount: 0, extra_charges: 3000, payment_method: 'Cash', cancelled_reason: null, receipt_no: 1, created_at: `${isoDaysOffset(-32)}T10:00:00.000Z` },
    { id: s2, farm_id: farmId, customer_id: c2, sale_date: isoDaysOffset(-31), status: 'active', sale_format: 'live', discount: 5000, extra_charges: 0, payment_method: 'Mobile money', cancelled_reason: null, receipt_no: 2, created_at: `${isoDaysOffset(-31)}T10:00:00.000Z` },
    { id: s3, farm_id: farmId, customer_id: c3, sale_date: isoDaysOffset(-30), status: 'active', sale_format: 'live', discount: 0, extra_charges: 0, payment_method: 'Cash', cancelled_reason: null, receipt_no: 3, created_at: `${isoDaysOffset(-30)}T10:00:00.000Z` },
    { id: s4, farm_id: farmId, customer_id: c4, sale_date: isoDaysOffset(-29), status: 'active', sale_format: 'live', discount: 0, extra_charges: 0, payment_method: 'Cash', cancelled_reason: null, receipt_no: 4, created_at: `${isoDaysOffset(-29)}T10:00:00.000Z` },
    { id: s5, farm_id: farmId, customer_id: c1, sale_date: isoDaysOffset(-1), status: 'reserved', sale_format: 'live', discount: 0, extra_charges: 0, payment_method: 'Mobile money', cancelled_reason: null, receipt_no: 5, created_at: `${isoDaysOffset(-1)}T10:00:00.000Z` },
  ];
  const sale_items: SaleItemRecord[] = [
    { id: newUuid(), farm_id: farmId, sale_id: s1, batch_id: b1, birds: 120, avg_weight_kg: 2.4, unit_price: 3600 },
    { id: newUuid(), farm_id: farmId, sale_id: s2, batch_id: b1, birds: 150, avg_weight_kg: 2.3, unit_price: 3500 },
    { id: newUuid(), farm_id: farmId, sale_id: s3, batch_id: b1, birds: 100, avg_weight_kg: 2.4, unit_price: 3700 },
    { id: newUuid(), farm_id: farmId, sale_id: s4, batch_id: b1, birds: 95, avg_weight_kg: 2.35, unit_price: 3400 },
    { id: newUuid(), farm_id: farmId, sale_id: s5, batch_id: b2, birds: 100, avg_weight_kg: null, unit_price: 3900 },
  ];
  const payments: PaymentRecord[] = [
    { id: newUuid(), farm_id: farmId, sale_id: s1, paid_on: isoDaysOffset(-32), amount: 435000, method: 'Cash', notes: null },
    { id: newUuid(), farm_id: farmId, sale_id: s2, paid_on: isoDaysOffset(-31), amount: 400000, method: 'Mobile money', notes: null },
    { id: newUuid(), farm_id: farmId, sale_id: s2, paid_on: isoDaysOffset(-10), amount: 50000, method: 'Cash', notes: null },
    { id: newUuid(), farm_id: farmId, sale_id: s3, paid_on: isoDaysOffset(-30), amount: 370000, method: 'Cash', notes: null },
    { id: newUuid(), farm_id: farmId, sale_id: s4, paid_on: isoDaysOffset(-29), amount: 323000, method: 'Cash', notes: null },
    { id: newUuid(), farm_id: farmId, sale_id: s5, paid_on: isoDaysOffset(-1), amount: 100000, method: 'Mobile money', notes: null },
  ];

  const market_prices: MarketPriceRecord[] = [
    { id: newUuid(), farm_id: farmId, observed_on: isoDaysOffset(-9), source: 'Sample: market stall (example)', price_per_bird: 3700, sale_format: 'live' },
    { id: newUuid(), farm_id: farmId, observed_on: isoDaysOffset(-4), source: 'Sample: market stall (example)', price_per_bird: 3800, sale_format: 'live' },
    { id: newUuid(), farm_id: farmId, observed_on: isoDaysOffset(-1), source: 'Sample: roadside seller (example)', price_per_bird: 3900, sale_format: 'live' },
  ];
  const demand_estimates: DemandEstimateRecord[] = [
    { id: newUuid(), farm_id: farmId, batch_id: b2, price: 3500, expected_birds: 380 },
    { id: newUuid(), farm_id: farmId, batch_id: b2, price: 4000, expected_birds: 320 },
    { id: newUuid(), farm_id: farmId, batch_id: b2, price: 4500, expected_birds: 240 },
    { id: newUuid(), farm_id: farmId, batch_id: b2, price: 5000, expected_birds: 150 },
    { id: newUuid(), farm_id: farmId, batch_id: b2, price: 5500, expected_birds: 70 },
  ];

  const vaccination_schedules: VaccinationScheduleRecord[] = [
    { id: newUuid(), farm_id: farmId, batch_id: b2, vaccine: 'Vaccine 1 (example)', due_day: 7, done_on: isoDaysOffset(-17), notes: 'Example only. Set your own schedule with your veterinarian.' },
    { id: newUuid(), farm_id: farmId, batch_id: b2, vaccine: 'Vaccine 2 (example)', due_day: 14, done_on: isoDaysOffset(-10), notes: null },
    { id: newUuid(), farm_id: farmId, batch_id: b2, vaccine: 'Vaccine 3 (example)', due_day: 21, done_on: isoDaysOffset(-2), notes: null },
    { id: newUuid(), farm_id: farmId, batch_id: b2, vaccine: 'Vaccine 4 (example)', due_day: 26, done_on: null, notes: null },
  ];
  const health_records: HealthRecord[] = [
    { id: newUuid(), farm_id: farmId, batch_id: b2, record_date: isoDaysOffset(-17), kind: 'vaccination', description: 'Vaccine 1 (example)', product: 'Vaccine 1 (example)', withdrawal_days: null, cost: 0, vet_name: null, notes: null },
    { id: newUuid(), farm_id: farmId, batch_id: b2, record_date: isoDaysOffset(-10), kind: 'vaccination', description: 'Vaccine 2 (example)', product: 'Vaccine 2 (example)', withdrawal_days: null, cost: 0, vet_name: null, notes: null },
    { id: newUuid(), farm_id: farmId, batch_id: b2, record_date: isoDaysOffset(-2), kind: 'vaccination', description: 'Vaccine 3 (example)', product: 'Vaccine 3 (example)', withdrawal_days: null, cost: 0, vet_name: null, notes: null },
    { id: newUuid(), farm_id: farmId, batch_id: b2, record_date: isoDaysOffset(-6), kind: 'disease', description: 'Mild respiratory signs in a few birds (example)', product: null, withdrawal_days: null, cost: 0, vet_name: null, notes: 'Example record only.' },
    { id: newUuid(), farm_id: farmId, batch_id: b2, record_date: isoDaysOffset(-5), kind: 'vet_visit', description: 'Veterinary check (example)', product: null, withdrawal_days: null, cost: 0, vet_name: 'Sample vet', notes: 'Example record only.' },
    { id: newUuid(), farm_id: farmId, batch_id: b2, record_date: isoDaysOffset(-3), kind: 'medication', description: 'Treatment (example)', product: 'Treatment product (example)', withdrawal_days: 5, cost: 0, vet_name: 'Sample vet', notes: 'Example only. Always follow your veterinarian and the product label.' },
  ];

  return {
    farm,
    member,
    batches,
    daily_production,
    feed_types,
    feed_purchases,
    feed_consumption,
    expenses,
    inventory_items,
    inventory_movements,
    health_records,
    vaccination_schedules,
    customers,
    customer_prices,
    sales,
    sale_items,
    payments,
    market_prices,
    demand_estimates,
  };
}

function createInitialState(): LocalDbState {
  const demoFarmId = newUuid();
  const demo = buildDemoFarmData(demoFarmId, DEMO_USER_ID);
  return {
    activeUserId: DEMO_USER_ID,
    users: [{ id: DEMO_USER_ID, email: DEMO_EMAIL, full_name: 'Demo Farmer' }],
    farms: [demo.farm],
    farm_members: [demo.member],
    batches: demo.batches,
    daily_production: demo.daily_production,
    feed_types: demo.feed_types,
    feed_purchases: demo.feed_purchases,
    feed_consumption: demo.feed_consumption,
    expenses: demo.expenses,
    inventory_items: demo.inventory_items,
    inventory_movements: demo.inventory_movements,
    health_records: demo.health_records,
    vaccination_schedules: demo.vaccination_schedules,
    customers: demo.customers,
    customer_prices: demo.customer_prices,
    sales: demo.sales,
    sale_items: demo.sale_items,
    payments: demo.payments,
    market_prices: demo.market_prices,
    demand_estimates: demo.demand_estimates,
    pricing_scenarios: [],
    batch_reports: [],
    audit_logs: [],
    nextAuditId: 1,
  };
}

let memState: LocalDbState | null = null;

function loadState(): LocalDbState {
  if (memState) return memState;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        memState = JSON.parse(raw) as LocalDbState;
        return memState;
      }
    }
  } catch {
    // Ignore parse/storage errors and fall back to fresh seeded state
  }
  memState = createInitialState();
  saveState(memState);
  return memState;
}

function saveState(st: LocalDbState) {
  memState = st;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function getFarmSnapshotFromDb(st: LocalDbState, farmId: string): FarmSnapshot {
  const f = <T extends { farm_id: string }>(arr: T[]) => arr.filter(x => x.farm_id === farmId);
  return {
    ...emptySnapshot(farmId),
    lastSyncedAt: new Date().toISOString(),
    batches: f(st.batches),
    daily_production: f(st.daily_production),
    feed_types: f(st.feed_types),
    feed_purchases: f(st.feed_purchases),
    feed_consumption: f(st.feed_consumption),
    expenses: f(st.expenses),
    inventory_items: f(st.inventory_items),
    inventory_movements: f(st.inventory_movements),
    health_records: f(st.health_records),
    vaccination_schedules: f(st.vaccination_schedules),
    customers: f(st.customers),
    customer_prices: f(st.customer_prices),
    sales: f(st.sales),
    sale_items: f(st.sale_items),
    payments: f(st.payments),
    market_prices: f(st.market_prices),
    demand_estimates: f(st.demand_estimates),
    pricing_scenarios: f(st.pricing_scenarios),
    batch_reports: f(st.batch_reports),
  };
}

function writeFarmSnapshotToDb(st: LocalDbState, snap: FarmSnapshot) {
  const keep = <T extends { farm_id: string }>(arr: T[]) => arr.filter(x => x.farm_id !== snap.farmId);
  st.batches = [...keep(st.batches), ...snap.batches];
  st.daily_production = [...keep(st.daily_production), ...snap.daily_production];
  st.feed_types = [...keep(st.feed_types), ...snap.feed_types];
  st.feed_purchases = [...keep(st.feed_purchases), ...snap.feed_purchases];
  st.feed_consumption = [...keep(st.feed_consumption), ...snap.feed_consumption];
  st.expenses = [...keep(st.expenses), ...snap.expenses];
  st.inventory_items = [...keep(st.inventory_items), ...snap.inventory_items];
  st.inventory_movements = [...keep(st.inventory_movements), ...snap.inventory_movements];
  st.health_records = [...keep(st.health_records), ...snap.health_records];
  st.vaccination_schedules = [...keep(st.vaccination_schedules), ...snap.vaccination_schedules];
  st.customers = [...keep(st.customers), ...snap.customers];
  st.customer_prices = [...keep(st.customer_prices), ...snap.customer_prices];
  st.sales = [...keep(st.sales), ...snap.sales];
  st.sale_items = [...keep(st.sale_items), ...snap.sale_items];
  st.payments = [...keep(st.payments), ...snap.payments];
  st.market_prices = [...keep(st.market_prices), ...snap.market_prices];
  st.demand_estimates = [...keep(st.demand_estimates), ...snap.demand_estimates];
  st.pricing_scenarios = [...keep(st.pricing_scenarios), ...snap.pricing_scenarios];
  st.batch_reports = [...keep(st.batch_reports), ...snap.batch_reports];
}

function currentUserRole(st: LocalDbState, farmId: string): Role | null {
  if (!st.activeUserId) return null;
  return st.farm_members.find(m => m.farm_id === farmId && m.user_id === st.activeUserId)?.role ?? null;
}

function readPath(row: Record<string, unknown>, col: string): unknown {
  if (!col.includes('.')) return row[col];
  const parts = col.split('.');
  let cur: unknown = row;
  for (const p of parts) {
    if (cur && typeof cur === 'object') cur = (cur as Record<string, unknown>)[p];
    else return undefined;
  }
  return cur;
}

type QueryResult = { data: unknown; error: { message: string } | null };

class LocalQueryBuilder implements PromiseLike<QueryResult> {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private selectStr = '*';
  private filters: { col: string; val: unknown }[] = [];
  private orders: { col: string; ascending: boolean }[] = [];
  private limitN: number | null = null;
  private rangeBounds: [number, number] | null = null;
  private singleMode: 'none' | 'single' | 'maybeSingle' = 'none';
  private payload: unknown = null;
  private upsertOnConflict: string | null = null;
  private returnSelect = false;

  constructor(private table: string) {}

  select(cols = '*') {
    this.selectStr = cols;
    if (this.op !== 'select') this.returnSelect = true;
    return this;
  }
  insert(rows: unknown) {
    this.op = 'insert';
    this.payload = rows;
    return this;
  }
  update(patch: Record<string, unknown>) {
    this.op = 'update';
    this.payload = patch;
    return this;
  }
  upsert(rows: unknown, opts?: { onConflict?: string }) {
    this.op = 'upsert';
    this.payload = rows;
    this.upsertOnConflict = opts?.onConflict ?? null;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push({ col, val });
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, ascending: opts?.ascending ?? true });
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  range(from: number, to: number) {
    this.rangeBounds = [from, to];
    return this;
  }
  maybeSingle() {
    this.singleMode = 'maybeSingle';
    return this;
  }
  single() {
    this.singleMode = 'single';
    return this;
  }

  private run(): QueryResult {
    const st = loadState();
    const tableKey = this.table as keyof LocalDbState;

    const matchFilters = (row: Record<string, unknown>) =>
      this.filters.every(f => readPath(row, f.col) === f.val);

    if (this.table === 'profiles') {
      if (this.op === 'select') {
        const rows = st.users.filter(u => matchFilters(u as unknown as Record<string, unknown>));
        if (this.singleMode === 'maybeSingle') return { data: rows[0] ?? null, error: null };
        if (this.singleMode === 'single') return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'Row not found' } };
        return { data: rows, error: null };
      }
      if (this.op === 'upsert' || this.op === 'update' || this.op === 'insert') {
        const p = this.payload as { id?: string; full_name?: string | null };
        const uid = p.id ?? st.activeUserId;
        const u = st.users.find(x => x.id === uid);
        if (u) u.full_name = p.full_name ?? null;
        saveState(st);
        return { data: u ? [u] : [], error: null };
      }
    }

    const rawArr = st[tableKey];
    if (!Array.isArray(rawArr)) {
      return { data: null, error: { message: `Unknown table: ${this.table}` } };
    }
    const rows = rawArr as unknown as Record<string, unknown>[];

    if (this.op === 'select') {
      let out: Record<string, unknown>[] = rows.map(r => ({ ...r }));
      if (this.table === 'farm_members' && this.selectStr.includes('farms(')) {
        out = out.map(r => ({
          ...r,
          farms: st.farms.find(f => f.id === r.farm_id) ?? null,
        }));
      }
      if (this.table === 'sale_items' && this.selectStr.includes('sales!inner')) {
        out = out
          .map(r => ({
            ...r,
            sales: st.sales.find(s => s.id === r.sale_id) ?? null,
          }))
          .filter(r => r.sales !== null);
      }

      out = out.filter(matchFilters);

      if (this.orders.length) {
        out.sort((a, b) => {
          for (const o of this.orders) {
            const av = readPath(a, o.col);
            const bv = readPath(b, o.col);
            if (av === bv) continue;
            if (av === null || av === undefined) return o.ascending ? 1 : -1;
            if (bv === null || bv === undefined) return o.ascending ? -1 : 1;
            const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
            if (cmp !== 0) return o.ascending ? cmp : -cmp;
          }
          return 0;
        });
      }

      if (this.rangeBounds) {
        out = out.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
      }
      if (this.limitN !== null) {
        out = out.slice(0, this.limitN);
      }
      if (this.singleMode === 'maybeSingle') return { data: out[0] ?? null, error: null };
      if (this.singleMode === 'single') return out[0] ? { data: out[0], error: null } : { data: null, error: { message: 'Row not found' } };
      return { data: out, error: null };
    }

    if (this.op === 'insert') {
      const list = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Record<string, unknown>[];
      const nowIso = new Date().toISOString();
      const inserted = list.map(item => {
        const rec: Record<string, unknown> = { ...item };
        if (!rec.id) rec.id = newUuid();
        if (this.table === 'batch_reports' && !rec.generated_at) rec.generated_at = nowIso;
        if (this.table === 'pricing_scenarios') {
          if (!rec.created_at) rec.created_at = nowIso;
          if (rec.approved_price !== null && rec.approved_price !== undefined && !rec.approved_at) {
            rec.approved_at = nowIso;
          } else if (rec.approved_at === undefined) {
            rec.approved_at = null;
          }
        }
        if ((this.table === 'batches' || this.table === 'daily_production' || this.table === 'sales') && !rec.created_at) {
          rec.created_at = nowIso;
        }
        if (this.table === 'expenses' && typeof rec.farm_id === 'string') {
          st.audit_logs.push({
            id: st.nextAuditId++,
            farm_id: rec.farm_id,
            table_name: 'expenses',
            row_id: String(rec.id),
            action: 'INSERT',
            at: nowIso,
            old_data: null,
            new_data: { ...rec },
          });
        }
        return rec;
      });
      rows.push(...inserted);
      saveState(st);
      return { data: inserted, error: null };
    }

    if (this.op === 'update') {
      const patch = this.payload as Record<string, unknown>;
      const updated: Record<string, unknown>[] = [];
      const nowIso = new Date().toISOString();
      for (let i = 0; i < rows.length; i++) {
        if (!matchFilters(rows[i])) continue;
        const oldRow = { ...rows[i] };
        const nextRow = { ...rows[i], ...patch };
        rows[i] = nextRow;
        updated.push(nextRow);
        if (this.table === 'expenses' && typeof nextRow.farm_id === 'string') {
          st.audit_logs.push({
            id: st.nextAuditId++,
            farm_id: nextRow.farm_id,
            table_name: 'expenses',
            row_id: String(nextRow.id),
            action: 'UPDATE',
            at: nowIso,
            old_data: oldRow,
            new_data: { ...nextRow },
          });
        }
      }
      saveState(st);
      return { data: updated, error: null };
    }

    if (this.op === 'upsert') {
      const list = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Record<string, unknown>[];
      const keys = this.upsertOnConflict ? this.upsertOnConflict.split(',').map(s => s.trim()) : ['id'];
      for (const item of list) {
        const idx = rows.findIndex(r => keys.every(k => r[k] === item[k]));
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...item };
        } else {
          rows.push({ id: newUuid(), ...item });
        }
      }
      saveState(st);
      return { data: list, error: null };
    }

    if (this.op === 'delete') {
      const deleted: Record<string, unknown>[] = [];
      const kept: Record<string, unknown>[] = [];
      const nowIso = new Date().toISOString();
      for (const r of rows) {
        if (!matchFilters(r)) {
          kept.push(r);
          continue;
        }
        if (this.table === 'expenses' && typeof r.farm_id === 'string') {
          const role = currentUserRole(st, r.farm_id);
          if (role !== 'owner' && role !== 'manager') {
            kept.push(r);
            continue;
          }
          st.audit_logs.push({
            id: st.nextAuditId++,
            farm_id: r.farm_id,
            table_name: 'expenses',
            row_id: String(r.id),
            action: 'DELETE',
            at: nowIso,
            old_data: { ...r },
            new_data: null,
          });
        }
        deleted.push(r);
      }
      (st as unknown as Record<string, unknown>)[this.table] = kept;
      saveState(st);
      return { data: this.returnSelect ? deleted : null, error: null };
    }

    return { data: null, error: null };
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected);
  }
}

function makeSession(u: LocalUser | null): Session | null {
  if (!u) return null;
  return {
    access_token: 'local-demo-token',
    refresh_token: 'local-demo-refresh',
    expires_in: 3600,
    token_type: 'bearer',
    user: {
      id: u.id,
      email: u.email,
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: {},
      user_metadata: { full_name: u.full_name },
      created_at: new Date().toISOString(),
    },
  } as Session;
}

export function createLocalSupabase() {
  const authListeners = new Set<(event: AuthChangeEvent, session: Session | null) => void>();

  const notifyAuth = (event: AuthChangeEvent, session: Session | null) => {
    for (const cb of authListeners) cb(event, session);
  };

  return {
    auth: {
      async getSession() {
        const st = loadState();
        const user = st.users.find(u => u.id === st.activeUserId) ?? null;
        return { data: { session: makeSession(user) }, error: null };
      },
      onAuthStateChange(cb: (event: AuthChangeEvent, session: Session | null) => void) {
        authListeners.add(cb);
        return {
          data: {
            subscription: {
              unsubscribe: () => authListeners.delete(cb),
            },
          },
        };
      },
      async signInWithPassword({ email }: { email: string; password: string }) {
        const st = loadState();
        const norm = email.trim().toLowerCase();
        let user = st.users.find(u => u.email.toLowerCase() === norm);
        if (!user) {
          user = { id: newUuid(), email: norm, full_name: null };
          st.users.push(user);
        }
        st.activeUserId = user.id;
        saveState(st);
        const session = makeSession(user);
        notifyAuth('SIGNED_IN', session);
        return { data: { user: session?.user ?? null, session }, error: null };
      },
      async signUp({ email }: { email: string; password: string }) {
        const st = loadState();
        const norm = email.trim().toLowerCase();
        const existing = st.users.find(u => u.email.toLowerCase() === norm);
        if (existing) {
          return { data: { user: null, session: null }, error: { message: 'An account with this email already exists.' } };
        }
        const user: LocalUser = { id: newUuid(), email: norm, full_name: null };
        st.users.push(user);
        st.activeUserId = user.id;
        saveState(st);
        const session = makeSession(user);
        notifyAuth('SIGNED_IN', session);
        return { data: { user: session?.user ?? null, session }, error: null };
      },
      async signOut() {
        const st = loadState();
        st.activeUserId = null;
        saveState(st);
        notifyAuth('SIGNED_OUT', null);
        return { error: null };
      },
    },

    from(table: string) {
      return new LocalQueryBuilder(table);
    },

    async rpc(fn: string, params: Record<string, unknown> = {}): Promise<QueryResult> {
      const st = loadState();
      const uid = st.activeUserId;
      const todayStr = new Date().toISOString().slice(0, 10);

      try {
        switch (fn) {
          case 'create_farm': {
            if (!uid) return { data: null, error: { message: 'Not authenticated' } };
            const name = String(params.p_name ?? '').trim();
            if (!name) return { data: null, error: { message: 'Farm name is required' } };
            const id = newUuid();
            st.farms.push({ id, name, is_demo: false, vaccination_reminder_days: 3 });
            st.farm_members.push({ farm_id: id, user_id: uid, role: 'owner' });
            saveState(st);
            return { data: id, error: null };
          }

          case 'create_demo_farm': {
            if (!uid) return { data: null, error: { message: 'Not authenticated' } };
            const hasDemo = st.farm_members.some(m => m.user_id === uid && st.farms.find(f => f.id === m.farm_id)?.is_demo);
            if (hasDemo) return { data: null, error: { message: 'You already have a demo farm' } };
            const id = newUuid();
            const demo = buildDemoFarmData(id, uid);
            st.farms.push(demo.farm);
            st.farm_members.push(demo.member);
            st.batches.push(...demo.batches);
            st.daily_production.push(...demo.daily_production);
            st.feed_types.push(...demo.feed_types);
            st.feed_purchases.push(...demo.feed_purchases);
            st.feed_consumption.push(...demo.feed_consumption);
            st.expenses.push(...demo.expenses);
            st.inventory_items.push(...demo.inventory_items);
            st.inventory_movements.push(...demo.inventory_movements);
            st.health_records.push(...demo.health_records);
            st.vaccination_schedules.push(...demo.vaccination_schedules);
            st.customers.push(...demo.customers);
            st.customer_prices.push(...demo.customer_prices);
            st.sales.push(...demo.sales);
            st.sale_items.push(...demo.sale_items);
            st.payments.push(...demo.payments);
            st.market_prices.push(...demo.market_prices);
            st.demand_estimates.push(...demo.demand_estimates);
            saveState(st);
            return { data: id, error: null };
          }

          case 'delete_demo_farm': {
            const farmId = String(params.p_farm ?? '');
            const farm = st.farms.find(f => f.id === farmId && f.is_demo);
            if (!farm) return { data: null, error: { message: 'This is not a demo farm' } };
            if (currentUserRole(st, farmId) !== 'owner') {
              return { data: null, error: { message: 'Only the owner can delete the demo farm' } };
            }
            st.farms = st.farms.filter(f => f.id !== farmId);
            st.farm_members = st.farm_members.filter(m => m.farm_id !== farmId);
            st.audit_logs = st.audit_logs.filter(a => a.farm_id !== farmId);
            writeFarmSnapshotToDb(st, emptySnapshot(farmId));
            saveState(st);
            return { data: null, error: null };
          }

          case 'list_members': {
            const farmId = String(params.p_farm ?? '');
            const role = currentUserRole(st, farmId);
            if (role !== 'owner' && role !== 'manager') {
              return { data: null, error: { message: 'Only owners and managers can see the team' } };
            }
            const list = st.farm_members
              .filter(m => m.farm_id === farmId)
              .map(m => {
                const u = st.users.find(x => x.id === m.user_id);
                return { user_id: m.user_id, email: u?.email ?? '', full_name: u?.full_name ?? null, role: m.role };
              });
            return { data: list, error: null };
          }

          case 'add_member_by_email': {
            const farmId = String(params.p_farm ?? '');
            const email = String(params.p_email ?? '').trim().toLowerCase();
            const role = String(params.p_role ?? 'worker') as Role;
            if (currentUserRole(st, farmId) !== 'owner') {
              return { data: null, error: { message: 'Only the owner can add team members' } };
            }
            const u = st.users.find(x => x.email.toLowerCase() === email);
            if (!u) {
              return { data: null, error: { message: 'No account found for that email. Ask them to create an account first, then add them.' } };
            }
            const existing = st.farm_members.find(m => m.farm_id === farmId && m.user_id === u.id);
            if (existing) existing.role = role;
            else st.farm_members.push({ farm_id: farmId, user_id: u.id, role });
            saveState(st);
            return { data: null, error: null };
          }

          case 'batch_report_inputs': {
            const batchId = String(params.p_batch ?? '');
            const batch = st.batches.find(b => b.id === batchId);
            if (!batch) return { data: null, error: { message: 'Batch not found' } };
            const snap = getFarmSnapshotFromDb(st, batch.farm_id);
            return { data: computeBatchReportInputs(snap, batchId, todayStr), error: null };
          }

          case 'create_batch': {
            const p = params.p as Record<string, unknown>;
            const farmId = String(p.farm_id ?? '');
            const op: OfflineOp = { type: 'create_batch', tempId: newUuid(), payload: p };
            const res = applyMutation(getFarmSnapshotFromDb(st, farmId), op, currentUserRole(st, farmId), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: res.createdId ?? null, error: null };
          }

          case 'complete_batch': {
            const batchId = String(params.p_batch ?? '');
            const batch = st.batches.find(b => b.id === batchId);
            if (!batch) return { data: null, error: { message: 'Batch not found' } };
            const op: OfflineOp = {
              type: 'complete_batch',
              batchId,
              tempReportId: newUuid(),
              snapshot: (params.p_snapshot as Record<string, unknown>) ?? {},
            };
            const res = applyMutation(getFarmSnapshotFromDb(st, batch.farm_id), op, currentUserRole(st, batch.farm_id), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: res.createdId ?? null, error: null };
          }

          case 'complete_vaccination': {
            const id = String(params.p_id ?? '');
            const sch = st.vaccination_schedules.find(v => v.id === id);
            if (!sch) return { data: null, error: { message: 'Schedule item not found' } };
            const op: OfflineOp = {
              type: 'complete_vaccination',
              id,
              date: String(params.p_date ?? todayStr),
              cost: Number(params.p_cost ?? 0),
              asExpense: Boolean(params.p_as_expense),
              tempHealthId: newUuid(),
            };
            const res = applyMutation(getFarmSnapshotFromDb(st, sch.farm_id), op, currentUserRole(st, sch.farm_id), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: null, error: null };
          }

          case 'copy_vaccination_schedule': {
            const fromBatchId = String(params.p_from ?? '');
            const toBatchId = String(params.p_to ?? '');
            const target = st.batches.find(b => b.id === toBatchId);
            if (!target) return { data: null, error: { message: 'Batch not found' } };
            const count = st.vaccination_schedules.filter(v => v.batch_id === fromBatchId).length;
            const op: OfflineOp = {
              type: 'copy_vaccination_schedule',
              fromBatchId,
              toBatchId,
              tempIds: Array.from({ length: count }, () => newUuid()),
            };
            const res = applyMutation(getFarmSnapshotFromDb(st, target.farm_id), op, currentUserRole(st, target.farm_id), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: count, error: null };
          }

          case 'add_health_record': {
            const p = params.p as Record<string, unknown>;
            const batch = st.batches.find(b => b.id === String(p.batch_id ?? ''));
            if (!batch) return { data: null, error: { message: 'Batch not found' } };
            const op: OfflineOp = { type: 'add_health_record', tempId: newUuid(), payload: p };
            const res = applyMutation(getFarmSnapshotFromDb(st, batch.farm_id), op, currentUserRole(st, batch.farm_id), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: res.createdId ?? null, error: null };
          }

          case 'create_sale': {
            const p = params.p as Record<string, unknown>;
            const farmId = String(p.farm_id ?? '');
            const op: OfflineOp = { type: 'create_sale', tempId: newUuid(), payload: p };
            const res = applyMutation(getFarmSnapshotFromDb(st, farmId), op, currentUserRole(st, farmId), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: res.createdId ?? null, error: null };
          }

          case 'cancel_sale': {
            const saleId = String(params.p_sale ?? '');
            const sale = st.sales.find(s => s.id === saleId);
            if (!sale) return { data: null, error: { message: 'Sale not found' } };
            const op: OfflineOp = { type: 'cancel_sale', id: saleId, reason: String(params.p_reason ?? '') };
            const res = applyMutation(getFarmSnapshotFromDb(st, sale.farm_id), op, currentUserRole(st, sale.farm_id), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: null, error: null };
          }

          case 'save_demand_estimates': {
            const batchId = String(params.p_batch ?? '');
            const batch = st.batches.find(b => b.id === batchId);
            if (!batch) return { data: null, error: { message: 'Batch not found' } };
            const op: OfflineOp = {
              type: 'save_demand_estimates',
              batchId,
              rows: (params.p_rows as { price: number; birds: number }[]) ?? [],
            };
            const res = applyMutation(getFarmSnapshotFromDb(st, batch.farm_id), op, currentUserRole(st, batch.farm_id), todayStr, newUuid);
            writeFarmSnapshotToDb(st, res.snapshot);
            saveState(st);
            return { data: null, error: null };
          }

          default:
            return { data: null, error: { message: `Unknown RPC: ${fn}` } };
        }
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
    },
  };
}
