export const avgCostPerKg = (purchases: { kg: number; price: number }[]): number | null => {
  const kg = purchases.reduce((a, p) => a + p.kg, 0); return kg > 0 ? purchases.reduce((a, p) => a + p.price, 0) / kg : null;
};
export const stockKg = (purchased: number, consumed: number, wasted: number) => purchased - consumed - wasted;
export const isLowStock = (stock: number, reorderLevel: number) => stock <= reorderLevel;
/** Feed cost = (consumed + wasted kg) x weighted-average price per kg. Null price = cost unknown (no purchase recorded). */
export const feedCost = (consumedKg: number, wastedKg: number, perKg: number | null) => perKg === null ? null : Math.round((consumedKg + wastedKg) * perKg);
