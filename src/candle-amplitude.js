export const AMPLITUDE_WINDOW = 100;
export const DEFAULT_AMPLITUDE_THRESHOLDS = Object.freeze([30, 50, 100]);

export function validAmplitudeThresholds(values) {
  return Array.isArray(values) && values.length === 3 && values.every(Number.isFinite) &&
    values[0] >= 0 && values[0] < values[1] && values[1] < values[2];
}

function amplitudeOf(bar) {
  if (!Number.isFinite(bar?.low) || !Number.isFinite(bar.high) || bar.low <= 0 || bar.high < bar.low)
    return null;
  const amplitude = (bar.high - bar.low) / bar.low * 100;
  return Number.isFinite(amplitude) ? amplitude : null;
}

function amplitudeTier(amplitude, mean, thresholds) {
  if (!(amplitude > 0 && mean > 0)) return 0;
  // Account for the precision of subtracting the two quoted prices and
  // summing the baseline. Keep the allowance small even for tiny ranges.
  const tolerance = Math.min(mean * 1e-9, 8 * Number.EPSILON * Math.max(100, amplitude, mean));
  for (let i = thresholds.length - 1; i >= 0; i--) {
    if (amplitude + tolerance >= mean * (1 + thresholds[i] / 100)) return i + 1;
  }
  return 0;
}

// Update the supplied array in place. Each trailing window spans at most
// two fixed-size blocks. Adding their subtotals avoids subtracting a large,
// expired spike from small remaining ranges and gives identical tail/full results.
export function updateCandleAmplitudes(bars, stats = [], from = 0, thresholds = DEFAULT_AMPLITUDE_THRESHOLDS) {
  const start = Math.max(0, Math.min(Number.isSafeInteger(from) ? from : 0, stats.length, bars.length));
  stats.length = bars.length;
  if (start === bars.length) return stats;
  for (let block = start - start % AMPLITUDE_WINDOW; block < bars.length; block += AMPLITUDE_WINDOW) {
    const first = Math.max(start, block);
    const end = Math.min(block + AMPLITUDE_WINDOW, bars.length);
    const suffix = [0];
    for (let i = block - 1; i >= Math.max(0, first - AMPLITUDE_WINDOW); i--)
      suffix.push(suffix[suffix.length - 1] + (stats[i].amplitude ?? NaN));
    let prefix = 0;
    for (let i = block; i < first; i++) prefix += stats[i].amplitude ?? NaN;
    for (let i = first; i < end; i++) {
      const sum = suffix[AMPLITUDE_WINDOW - (i - block)] + prefix;
      const mean = Number.isFinite(sum) ? sum / AMPLITUDE_WINDOW : null;
      const amplitude = amplitudeOf(bars[i]);
      stats[i] = { amplitude, mean, tier: amplitudeTier(amplitude, mean, thresholds) };
      prefix += amplitude ?? NaN;
    }
  }
  return stats;
}
