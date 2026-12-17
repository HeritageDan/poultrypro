export interface Movements { deaths: number; culls: number; additions: number; transfersOut: number; transfersIn: number }

export function closingPopulation(opening: number, m: Movements): number {
  const closing = opening - m.deaths - m.culls + m.additions - m.transfersOut + m.transfersIn;
  if (closing < 0) throw new Error('Closing population cannot be negative');
  return closing;
}
/** Cumulative mortality = deaths / ORIGINAL population (culls reported separately). */
export const cumulativeMortalityPct = (initial: number, totalDeaths: number) => initial > 0 ? (totalDeaths / initial) * 100 : 0;
/** Daily mortality = deaths that day / that day's opening population. */
export const dailyMortalityPct = (opening: number, deaths: number) => opening > 0 ? (deaths / opening) * 100 : 0;

export interface Fcr { value: number | null; kind: 'measured' | 'estimated' | 'unavailable' }
/** FCR = feed (kg) / live weight gain (kg). 'measured' only when real weigh-ins exist. */
export function fcr(feedKg: number, weightGainKg: number, hasWeighIns: boolean): Fcr {
  if (feedKg <= 0 || weightGainKg <= 0) return { value: null, kind: 'unavailable' };
  return { value: feedKg / weightGainKg, kind: hasWeighIns ? 'measured' : 'estimated' };
}
export const feedPerSurvivingBird = (feedKg: number, survivors: number) => survivors > 0 ? feedKg / survivors : 0;

/** Z-score warning against the batch's own recent history (needs >=5 points). */
export function unusualValue(history: number[], today: number, z = 2.5): boolean {
  if (history.length < 5) return false;
  const mean = history.reduce((a, b) => a + b, 0) / history.length;
  const sd = Math.sqrt(history.reduce((a, b) => a + (b - mean) ** 2, 0) / history.length);
  return sd === 0 ? today > mean : (today - mean) / sd > z;
}

/** Live weight gain (kg) = current live weight - initial weight. `complete` only when both a recent weigh-in and the day-old weight exist. */
export function weightGainKg(liveBirds: number, avgWeightG: number | null, chicks: number, startWeightG: number | null) {
  if (avgWeightG === null) return { gainKg: 0, complete: false };
  const gain = (liveBirds * avgWeightG - chicks * (startWeightG ?? 0)) / 1000;
  return { gainKg: Math.max(0, gain), complete: startWeightG !== null };
}
