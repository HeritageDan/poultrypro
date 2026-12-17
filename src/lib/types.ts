export interface Batch { id: string; farm_id: string; code: string; name: string; acquisition_date: string; chicks_purchased: number; supplier: string | null; breed: string | null;
  cost_per_chick: number; housing_location: string | null; planned_days: number | null; target_weight_kg: number | null; expected_sale_date: string | null;
  status: 'planned' | 'active' | 'completed' | 'archived' }
export interface DailyRow { id: string; batch_id: string; record_date: string; shift: string; opening_population: number; deaths: number; culls: number; additions: number;
  transfers_out: number; transfers_in: number; closing_population: number; feed_kg: number; avg_weight_g: number | null }
