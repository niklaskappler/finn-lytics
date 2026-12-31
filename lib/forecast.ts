// Small, dependency-free forecasting helpers (pure TS, strip-types compatible).
// Used by /forecasts (Agent C) and the car detail page (Agent B).

export type ForecastPoint = { mean: number; lo: number; hi: number };
export type HoltResult = {
  /** one-step-ahead fitted values aligned with the input (null where input had leading nulls) */
  fitted: (number | null)[];
  /** horizon steps after the last non-null input value */
  forecast: ForecastPoint[];
  alpha: number;
  beta: number;
  phi: number;
  /** root mean squared one-step error on the fitted part (0 for very short series) */
  rmse: number;
  /** number of points used for fitting */
  n: number;
};
export type HoltOptions = {
  /** fixed parameters (skip grid search for the given ones) */
  alpha?: number;
  beta?: number;
  /** damping factor 0<phi<=1; default: grid search over [0.8, 0.9, 0.98] */
  phi?: number;
  /** z for the prediction band, default 1.96 (95 %) */
  z?: number;
  /** clamp forecast (mean/lo/hi) to >= this, e.g. 0 for counts */
  min?: number;
};

/**
 * Bridges inner nulls (missing days) linearly – for model fitting only, the bridged values are never
 * returned as data (fitted values at those positions should be hidden by callers). Leading/trailing nulls
 * are dropped. Returns values + start offset.
 */
function prepare(values: (number | null | undefined)[]): { xs: number[]; start: number } {
  let start = 0;
  while (start < values.length && !isNum(values[start])) start++;
  let end = values.length - 1;
  while (end >= start && !isNum(values[end])) end--;
  const xs: number[] = [];
  let lastIdx = -1;
  for (let i = start; i <= end; i++) {
    const v = values[i];
    if (isNum(v)) {
      if (lastIdx >= 0 && i - lastIdx > 1) {
        const a = values[lastIdx] as number;
        const gap = i - lastIdx;
        for (let k = 1; k < gap; k++) xs.push(a + ((v - a) * k) / gap);
      }
      xs.push(v);
      lastIdx = i;
    }
  }
  return { xs, start };
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function sse(xs: number[], alpha: number, beta: number, phi: number, out?: number[]): number {
  let l = xs[0];
  let b = xs.length > 1 ? xs[1] - xs[0] : 0;
  let s = 0;
  if (out) out.push(xs[0]);
  for (let t = 1; t < xs.length; t++) {
    const pred = l + phi * b;
    if (out) out.push(pred);
    const e = xs[t] - pred;
    s += e * e;
    const lNew = alpha * xs[t] + (1 - alpha) * (l + phi * b);
    b = beta * (lNew - l) + (1 - beta) * phi * b;
    l = lNew;
  }
  return s;
}

function finalState(xs: number[], alpha: number, beta: number, phi: number): { l: number; b: number } {
  let l = xs[0];
  let b = xs.length > 1 ? xs[1] - xs[0] : 0;
  for (let t = 1; t < xs.length; t++) {
    const lNew = alpha * xs[t] + (1 - alpha) * (l + phi * b);
    b = beta * (lNew - l) + (1 - beta) * phi * b;
    l = lNew;
  }
  return { l, b };
}

/**
 * Holt's linear method with damped trend. Parameters by grid search minimizing one-step SSE.
 * Inner nulls (missing days) are bridged linearly for fitting only; leading/trailing nulls dropped.
 * Fewer than 5 points -> flat forecast from the last value (band from the sd of the points).
 */
export function holtForecast(values: (number | null)[], horizon: number, opts: HoltOptions = {}): HoltResult {
  const z = opts.z ?? 1.96;
  const clamp = (v: number) => (opts.min != null && v < opts.min ? opts.min : v);
  const { xs, start } = prepare(values);
  const fitted: (number | null)[] = values.map(() => null);
  const n = xs.length;
  if (n === 0) return { fitted, forecast: [], alpha: 0, beta: 0, phi: 1, rmse: 0, n: 0 };

  if (n < 5) {
    const last = xs[n - 1];
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    for (let i = 0; i < n && start + i < fitted.length; i++) fitted[start + i] = i === 0 ? xs[0] : xs[i - 1];
    const forecast = Array.from({ length: horizon }, (_, k) => ({
      mean: clamp(last),
      lo: clamp(last - z * sd * Math.sqrt(k + 1)),
      hi: clamp(last + z * sd * Math.sqrt(k + 1)),
    }));
    return { fitted, forecast, alpha: 1, beta: 0, phi: 1, rmse: sd, n };
  }

  const alphas = opts.alpha != null ? [opts.alpha] : [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.99];
  const betas = opts.beta != null ? [opts.beta] : [0.01, 0.05, 0.1, 0.2, 0.3, 0.5];
  const phis = opts.phi != null ? [opts.phi] : [0.8, 0.9, 0.98];
  let best = { s: Infinity, alpha: 0.5, beta: 0.1, phi: 0.9 };
  for (const a of alphas) for (const b of betas) for (const p of phis) {
    const s = sse(xs, a, b, p);
    if (s < best.s) best = { s, alpha: a, beta: b, phi: p };
  }
  const fit: number[] = [];
  sse(xs, best.alpha, best.beta, best.phi, fit);
  for (let i = 0; i < n && start + i < fitted.length; i++) fitted[start + i] = fit[i];
  const rmse = Math.sqrt(best.s / Math.max(1, n - 1));
  const { l, b } = finalState(xs, best.alpha, best.beta, best.phi);
  const forecast: ForecastPoint[] = [];
  let damp = 0;
  let pk = 1;
  for (let h = 1; h <= horizon; h++) {
    pk *= best.phi;
    damp += pk;
    const mean = l + damp * b;
    const w = z * rmse * Math.sqrt(h);
    forecast.push({ mean: clamp(mean), lo: clamp(mean - w), hi: clamp(mean + w) });
  }
  return { fitted, forecast, alpha: best.alpha, beta: best.beta, phi: best.phi, rmse, n };
}

/** Ordinary least squares on (index, value); nulls skipped. */
export function linearTrend(values: (number | null)[]): { slope: number; intercept: number; r2: number; n: number } {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  values.forEach((v, i) => {
    if (!isNum(v)) return;
    n++; sx += i; sy += v; sxx += i * i; sxy += i * v; syy += v * v;
  });
  if (n < 2) return { slope: 0, intercept: n ? sy / n : 0, r2: 0, n };
  const den = n * sxx - sx * sx;
  const slope = den === 0 ? 0 : (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  const ssTot = syy - (sy * sy) / n;
  let ssRes = 0;
  values.forEach((v, i) => {
    if (isNum(v)) ssRes += (v - (intercept + slope * i)) ** 2;
  });
  const r2 = ssTot <= 0 ? 0 : Math.max(0, 1 - ssRes / ssTot);
  return { slope, intercept, r2, n };
}

/**
 * Projected number of steps (days for daily series) until the series reaches `threshold`
 * (default 0), based on the linear slope of the last `window` points (default 14).
 * Null if the series isn't decreasing towards the threshold. 0 if already at/below it.
 */
export function daysUntil(values: (number | null)[], threshold = 0, window = 14): number | null {
  const tail = values.slice(-window);
  const last = [...tail].reverse().find(isNum);
  if (last == null) return null;
  if (last <= threshold) return 0;
  const { slope, n } = linearTrend(tail);
  if (n < 3 || slope >= 0) return null;
  return (last - threshold) / -slope;
}
