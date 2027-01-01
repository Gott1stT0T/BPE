// Easing curves 1–29 follow the order used by Re:PhiEdit and Phigros charts.
// The formulas are the conventional Penner-family curves.

export const EASING_NAMES = [
  'Linear',
  'Sine Out', 'Sine In', 'Quad Out', 'Quad In', 'Sine InOut', 'Quad InOut',
  'Cubic Out', 'Cubic In', 'Quart Out', 'Quart In', 'Cubic InOut', 'Quart InOut',
  'Quint Out', 'Quint In', 'Expo Out', 'Expo In', 'Circ Out', 'Circ In',
  'Back Out', 'Back In', 'Circ InOut', 'Back InOut',
  'Elastic Out', 'Elastic In', 'Bounce Out', 'Bounce In', 'Bounce InOut', 'Elastic InOut',
];

const HALF_PI = Math.PI / 2;
const BACK = 1.70158;
const BACK_IN_OUT = BACK * 1.525;
const ELASTIC = (2 * Math.PI) / 3;
const ELASTIC_IN_OUT = (2 * Math.PI) / 4.5;

function bounceOut(t) {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t - 1.5 / 2.75) ** 2 + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t - 2.25 / 2.75) ** 2 + 0.9375;
  return 7.5625 * (t - 2.625 / 2.75) ** 2 + 0.984375;
}

const CURVES = [
  t => t,
  t => Math.sin(t * HALF_PI),
  t => 1 - Math.cos(t * HALF_PI),
  t => 1 - (1 - t) ** 2,
  t => t ** 2,
  t => (1 - Math.cos(Math.PI * t)) / 2,
  t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  t => 1 - (1 - t) ** 3,
  t => t ** 3,
  t => 1 - (1 - t) ** 4,
  t => t ** 4,
  t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  t => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2),
  t => 1 - (1 - t) ** 5,
  t => t ** 5,
  t => (t === 1 ? 1 : 1 - 2 ** (-10 * t)),
  t => (t === 0 ? 0 : 2 ** (10 * t - 10)),
  t => Math.sqrt(1 - (t - 1) ** 2),
  t => 1 - Math.sqrt(Math.abs(1 - t ** 2)),
  t => 1 + (BACK + 1) * (t - 1) ** 3 + BACK * (t - 1) ** 2,
  t => (BACK + 1) * t ** 3 - BACK * t ** 2,
  t => (t < 0.5 ? (1 - Math.sqrt(1 - (2 * t) ** 2)) / 2 : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2),
  t => (t < 0.5
    ? ((2 * t) ** 2 * ((BACK_IN_OUT + 1) * 2 * t - BACK_IN_OUT)) / 2
    : (((2 * t - 2) ** 2 * ((BACK_IN_OUT + 1) * (2 * t - 2) + BACK_IN_OUT)) + 2) / 2),
  t => (t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ELASTIC) + 1),
  t => (t === 0 || t === 1 ? t : -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * ELASTIC)),
  bounceOut,
  t => 1 - bounceOut(1 - t),
  t => (t < 0.5 ? (1 - bounceOut(1 - 2 * t)) / 2 : (1 + bounceOut(2 * t - 1)) / 2),
  t => (t === 0 || t === 1 ? t
    : t < 0.5
      ? -(2 ** (20 * t - 10) * Math.sin((20 * t - 11.125) * ELASTIC_IN_OUT)) / 2
      : (2 ** (-20 * t + 10) * Math.sin((20 * t - 11.125) * ELASTIC_IN_OUT)) / 2 + 1),
];

export const EASING_MIN = 1;
export const EASING_MAX = CURVES.length;

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

/** Evaluate a standard RPE easing type with the optional left/right window. */
export function easing(progress, type = 1, left = 0, right = 1) {
  const curve = CURVES[Math.max(0, Math.min(CURVES.length - 1, Math.round(type || 1) - 1))] ?? CURVES[0];
  const p = clamp01(progress);
  const l = Number.isFinite(Number(left)) ? Number(left) : 0;
  const r = Number.isFinite(Number(right)) ? Number(right) : 1;
  const base = curve(l);
  const span = curve(r) - base;
  if (Math.abs(span) < 1e-12) return p;
  return (curve(l + (r - l) * p) - base) / span;
}

/** Solve a CSS-style cubic Bézier (0,0)-(x1,y1)-(x2,y2)-(1,1). */
export function bezier(progress, points) {
  const p = clamp01(progress);
  if (!Array.isArray(points) || points.length !== 4 || !points.every(Number.isFinite)) return p;
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const [x1, y1, x2, y2] = points;
  const component = (t, a, b) => 3 * t * (1 - t) ** 2 * a + 3 * t ** 2 * (1 - t) * b + t ** 3;

  let t;
  if (x1 === 0 && x2 === 0) t = Math.cbrt(p);
  else if (x1 === 1 && x2 === 1) t = 1 - Math.cbrt(1 - p);
  else {
    let low = 0;
    let high = 1;
    for (let i = 0; i < 42; i++) {
      const mid = (low + high) / 2;
      if (component(mid, x1, x2) < p) low = mid;
      else high = mid;
    }
    t = (low + high) / 2;
  }
  return component(t, y1, y2);
}

export function eventEasing(event, progress) {
  // Custom animation curves are not part of the base editor surface. Charts
  // that contain them keep their data untouched; their standard easing values
  // are still usable for display and fall back gracefully.
  if (event?.bezier) return bezier(progress, event.bezierPoints ?? [0, 0, 1, 1]);
  return easing(progress, event?.easingType ?? 1, event?.easingLeft ?? 0, event?.easingRight ?? 1);
}

export function eventProgress(entry, seconds) {
  if (!entry) return 0;
  const span = entry.end - entry.start;
  if (!(span > 1e-12)) return seconds >= entry.start ? 1 : 0;
  return clamp01((seconds - entry.start) / span);
}

/**
 * Interpolate an event at a normalized progress. Used by both the runtime and
 * the graph editor so what is drawn is exactly what the preview evaluates.
 */
export function eventValueAt(event, progress) {
  const a = event?.start;
  const b = event?.end;
  if (typeof a === 'number' && typeof b === 'number') {
    if (a === b) return a;
    return a + (b - a) * eventEasing(event, progress);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.map((value, index) => value + ((b[index] ?? value) - value) * eventEasing(event, progress));
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (!a || !b) return progress >= 1 ? b : a;
    const length = Math.max(a.length, b.length);
    const cut = Math.round(length * eventEasing(event, progress));
    return (a + b).slice(0, cut);
  }
  return a;
}

export function isLinearEvent(event) {
  return !event?.bezier && Number(event?.easingType ?? 1) === 1 && event.start !== event.end;
}

export function eventHasCurve(event) {
  return Boolean(event?.bezier) || Number(event?.easingType ?? 1) !== 1;
}

/**
 * Create a sensible starting Bézier for an existing standard curve. This is a
 * tangent approximation, stable even for overshooting easings; the user can
 * then drag each handle freely in the graph editor.
 */
export function bezierFromStandard(type = 1) {
  const typeNumber = Math.max(1, Math.min(EASING_MAX, Math.round(type || 1)));
  if (typeNumber === 1) return [0, 0, 1, 1];
  const epsilon = 0.002;
  const startSlope = (easing(epsilon, typeNumber) - easing(0, typeNumber)) / epsilon;
  const endSlope = (easing(1, typeNumber) - easing(1 - epsilon, typeNumber)) / epsilon;
  const y1 = Math.max(-1.5, Math.min(2.5, startSlope * 0.4));
  const y2 = Math.max(-1.5, Math.min(2.5, 1 - endSlope * 0.4));
  return [0.4, y1, 0.6, y2];
}

/** Sample a value curve for drawing. */
export function sampleEventCurve(event, steps = 64) {
  const count = Math.max(2, Math.floor(steps));
  const values = [];
  for (let index = 0; index <= count; index++) {
    const p = index / count;
    values.push({ p, eased: eventEasing(event, p), value: eventValueAt(event, p) });
  }
  return values;
}

/** SVG path d for a small easing preview, normalised to a 64×32 box. */
export function easingPreviewPath(type, width = 64, height = 32, padding = 3) {
  const steps = 32;
  const points = [];
  for (let index = 0; index <= steps; index++) {
    const p = index / steps;
    const value = easing(p, type);
    points.push([
      padding + p * (width - padding * 2),
      height - padding - value * (height - padding * 2),
    ]);
  }
  return points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
}
