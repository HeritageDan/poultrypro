const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const fcfa = (n: number | null | undefined) => `${nf.format(Math.round(n ?? 0))} FCFA`;
export const int = (n: number | null | undefined) => nf.format(n ?? 0);
export const pct = (n: number) => `${n.toFixed(2)}%`;
export const num = (s: string | number | undefined) => { const v = Number(s); return Number.isFinite(v) ? v : 0; };
export const today = () => new Date().toISOString().slice(0, 10);
