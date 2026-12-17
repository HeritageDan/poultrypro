import type { FarmInfo, Role } from '../auth';

export interface BatchRecord {
  id: string;
  farm_id: string;
  code: string;
  name: string;
  acquisition_date: string;
  chicks_purchased: number;
  supplier: string | null;
  breed: string | null;
  cost_per_chick: number;
  start_avg_weight_g: number | null;
  housing_location: string | null;
  planned_days: number | null;
  target_weight_kg: number | null;
  expected_sale_date: string | null;
  status: 'planned' | 'active' | 'completed' | 'archived';
  completed_at: string | null;
  created_at?: string;
}

export interface DailyProductionRecord {
  id: string;
  farm_id: string;
  batch_id: string;
  record_date: string;
  shift: string;
  opening_population: number;
  deaths: number;
  culls: number;
  additions: number;
  transfers_out: number;
  transfers_in: number;
  closing_population: number;
  feed_kg: number;
  avg_weight_g: number | null;
  water_l: number | null;
  temperature_c: number | null;
  feed_type_id: string | null;
  health_notes: string | null;
  notes: string | null;
  created_at?: string;
}

export interface FeedTypeRecord {
  id: string;
  farm_id: string;
  name: string;
  stage: string | null;
  reorder_level_kg: number;
}

export interface FeedPurchaseRecord {
  id: string;
  farm_id: string;
  feed_type_id: string;
  batch_id: string | null;
  purchase_date: string;
  supplier: string | null;
  quantity_kg: number;
  total_price: number;
}

export interface FeedConsumptionRecord {
  id: string;
  farm_id: string;
  batch_id: string;
  feed_type_id: string;
  consumed_on: string;
  quantity_kg: number;
  wasted_kg: number;
  daily_id: string | null;
}

export interface ExpenseRecord {
  id: string;
  farm_id: string;
  batch_id: string | null;
  expense_date: string;
  category: string;
  description: string | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  total_amount: number;
  cost_type: 'direct' | 'overhead' | 'capital';
  useful_life_days: number | null;
  residual_value: number | null;
  supplier: string | null;
  payment_status: string;
  recurring_rule: string | null;
  notes: string | null;
}

export interface InventoryItemRecord {
  id: string;
  farm_id: string;
  name: string;
  category: string;
  unit: string;
  reorder_level: number;
}

export interface InventoryMovementRecord {
  id: string;
  farm_id: string;
  item_id: string;
  batch_id: string | null;
  moved_on: string;
  quantity: number;
  reason: 'purchase' | 'consumption' | 'adjustment' | 'waste';
  unit_cost: number | null;
  notes: string | null;
}

export interface HealthRecord {
  id: string;
  farm_id: string;
  batch_id: string;
  record_date: string;
  kind: string;
  description: string | null;
  product: string | null;
  withdrawal_days: number | null;
  cost: number;
  vet_name: string | null;
  notes: string | null;
}

export interface VaccinationScheduleRecord {
  id: string;
  farm_id: string;
  batch_id: string;
  vaccine: string;
  due_day: number;
  done_on: string | null;
  notes: string | null;
}

export interface CustomerRecord {
  id: string;
  farm_id: string;
  name: string;
  phone: string | null;
  customer_type: string | null;
  location: string | null;
}

export interface CustomerPriceRecord {
  id: string;
  farm_id: string;
  customer_id: string;
  sale_format: 'live' | 'dressed';
  unit_price: number;
}

export interface SaleRecord {
  id: string;
  farm_id: string;
  customer_id: string | null;
  sale_date: string;
  status: 'reserved' | 'active' | 'cancelled';
  sale_format: 'live' | 'dressed';
  discount: number;
  extra_charges: number;
  payment_method: string | null;
  cancelled_reason: string | null;
  receipt_no: number;
  created_at?: string;
}

export interface SaleItemRecord {
  id: string;
  farm_id: string;
  sale_id: string;
  batch_id: string;
  birds: number;
  avg_weight_kg: number | null;
  unit_price: number;
}

export interface PaymentRecord {
  id: string;
  farm_id: string;
  sale_id: string;
  paid_on: string;
  amount: number;
  method: string | null;
  notes: string | null;
}

export interface MarketPriceRecord {
  id: string;
  farm_id: string;
  observed_on: string;
  source: string | null;
  price_per_bird: number;
  sale_format: string;
}

export interface DemandEstimateRecord {
  id: string;
  farm_id: string;
  batch_id: string;
  price: number;
  expected_birds: number;
  created_at?: string;
}

export interface PricingScenarioRecord {
  id: string;
  farm_id: string;
  batch_id: string;
  name: string | null;
  inputs: Record<string, unknown>;
  results: { recommended?: { price: number }; breakEven?: number; confidence?: string } | null;
  approved_price: number | null;
  approved_by?: string | null;
  approved_at: string | null;
  created_at: string;
}

export interface BatchReportRecord {
  id: string;
  farm_id: string;
  batch_id: string;
  snapshot: Record<string, unknown>;
  generated_at: string;
}

export interface FarmSnapshot {
  farmId: string;
  lastSyncedAt: string | null;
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
}

export interface CachedAuth {
  userId: string;
  email: string;
  farms: FarmInfo[];
  selectedFarmId: string | null;
  profileName: string | null;
}

export type OfflineOp =
  | { type: 'create_batch'; tempId: string; payload: Record<string, unknown> }
  | { type: 'update_batch'; id: string; patch: { status: BatchRecord['status']; completed_at?: string | null } }
  | { type: 'complete_batch'; batchId: string; tempReportId: string; snapshot: Record<string, unknown> }
  | { type: 'insert_daily'; row: Omit<DailyProductionRecord, 'closing_population'> }
  | { type: 'insert_feed_type'; row: FeedTypeRecord }
  | { type: 'insert_feed_purchase'; row: FeedPurchaseRecord }
  | { type: 'insert_feed_waste'; row: FeedConsumptionRecord }
  | { type: 'insert_expenses'; rows: ExpenseRecord[] }
  | { type: 'update_expense'; id: string; patch: Partial<ExpenseRecord> }
  | { type: 'delete_expense'; id: string }
  | { type: 'insert_inv_item'; row: InventoryItemRecord }
  | { type: 'insert_inv_move'; row: InventoryMovementRecord }
  | { type: 'insert_vaccine_schedule'; row: VaccinationScheduleRecord }
  | { type: 'delete_vaccine_schedule'; id: string }
  | { type: 'complete_vaccination'; id: string; date: string; cost: number; asExpense: boolean; tempHealthId: string }
  | { type: 'copy_vaccination_schedule'; fromBatchId: string; toBatchId: string; tempIds: string[] }
  | { type: 'add_health_record'; tempId: string; payload: Record<string, unknown> }
  | { type: 'delete_health_record'; id: string }
  | { type: 'insert_customer'; row: CustomerRecord }
  | { type: 'update_customer'; id: string; patch: Partial<CustomerRecord> }
  | { type: 'upsert_customer_prices'; rows: CustomerPriceRecord[] }
  | { type: 'create_sale'; tempId: string; payload: Record<string, unknown> }
  | { type: 'insert_payment'; row: PaymentRecord }
  | { type: 'confirm_sale'; id: string }
  | { type: 'cancel_sale'; id: string; reason: string }
  | { type: 'insert_market_price'; row: MarketPriceRecord }
  | { type: 'delete_market_price'; id: string }
  | { type: 'save_demand_estimates'; batchId: string; rows: { price: number; birds: number }[] }
  | { type: 'insert_pricing_scenario'; row: Omit<PricingScenarioRecord, 'approved_by' | 'approved_at'> }
  | { type: 'insert_batch_report'; row: BatchReportRecord }
  | { type: 'update_farm_settings'; farmId: string; name: string; vaccination_reminder_days: number }
  | { type: 'upsert_profile'; userId: string; full_name: string | null };

export interface OutboxItem {
  id: string;
  farmId: string;
  createdAt: string;
  label: string;
  op: OfflineOp;
  status: 'pending' | 'failed';
  error?: string;
}

export interface SyncStatus {
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  failedCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface OfflineActor {
  userId: string;
  role: Role | null;
}
