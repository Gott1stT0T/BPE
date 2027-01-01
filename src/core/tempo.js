// Beat helpers and the tempo map used by RPE-format charts.

const BEAT_DENOMINATOR = 19200;

export function beatValue(beat) {
  if (Array.isArray(beat)) {
    if (beat.length !== 3 || !beat.every(Number.isFinite) || beat[2] <= 0) throw new Error('Invalid beat value');
    return beat[0] + beat[1] / beat[2];
  }
  if (typeof beat === 'number' && Number.isFinite(beat)) return beat;
  throw new Error('Invalid beat value');
}

export function fromNumber(value, denominator = BEAT_DENOMINATOR) {
  if (!Number.isFinite(value)) throw new Error('Invalid beat value');
  const total = Math.round(value * denominator);
  const whole = Math.floor(total / denominator);
  const numerator = total - whole * denominator;
  let divisor = denominator;
  let remainder = numerator;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  return [whole, numerator / divisor, denominator / divisor];
}

export function parseBeat(text) {
  if (typeof text === 'number') return fromNumber(text);
  const value = String(text ?? '').trim();
  const fraction = /^(-?\d+)\s*:\s*(-?\d+)\s*\/\s*(\d+)$/.exec(value);
  if (fraction) {
    const beat = fraction.slice(1).map(Number);
    if (beat[2] <= 0) throw new Error('拍数分母必须大于 0');
    return beat;
  }
  if (!value) throw new Error('请输入拍数');
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(value)) throw new Error('拍数格式应为 12、1.5 或 12:1/2');
  return fromNumber(Number(value));
}

export function formatBeat(beat) {
  const array = Array.isArray(beat) ? beat : fromNumber(Number(beat) || 0);
  return `${array[0]}:${array[1]}/${array[2]}`;
}

export function formatBeatShort(beat, digits = 2) {
  const value = Number(beatValue(beat).toFixed(digits));
  return Number.isInteger(value) ? String(value) : value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

/** Convert beats to seconds, taking the line's bpmfactor into account. */
export class TempoMap {
  constructor(entries) {
    const list = Array.isArray(entries) && entries.length ? entries : [{ bpm: 120, startTime: [0, 0, 1] }];
    const points = list.map((entry, index) => {
      const bpm = Number(entry?.bpm);
      if (!Number.isFinite(bpm) || bpm <= 0) throw new Error(`BPMList[${index}].bpm must be positive`);
      return { beat: beatValue(entry.startTime ?? [0, 0, 1]), secondsPerBeat: 60 / bpm, seconds: 0, bpm };
    }).sort((a, b) => a.beat - b.beat);

    let previousBeat = 0;
    let previousSeconds = 0;
    let previousRate = points[0].secondsPerBeat;
    for (const point of points) {
      point.seconds = previousSeconds + (point.beat - previousBeat) * previousRate;
      previousBeat = point.beat;
      previousSeconds = point.seconds;
      previousRate = point.secondsPerBeat;
    }
    this.points = points;
  }

  get initialBpm() {
    return this.points[0]?.bpm ?? 120;
  }

  _checkFactor(factor) {
    if (!Number.isFinite(factor) || factor <= 0) throw new Error('bpmfactor must be positive');
  }

  seconds(beat, factor = 1) {
    this._checkFactor(factor);
    const value = Array.isArray(beat) ? beatValue(beat) : Number(beat);
    if (!Number.isFinite(value)) throw new Error('Invalid beat value');
    const point = this.points[Math.max(0, this._indexForBeat(value) - 1)];
    return (point.seconds + (value - point.beat) * point.secondsPerBeat) * factor;
  }

  beat(seconds, factor = 1) {
    this._checkFactor(factor);
    const value = Number(seconds) / factor;
    if (!Number.isFinite(value)) throw new Error('Invalid time value');
    const point = this.points[Math.max(0, this._indexForSeconds(value) - 1)];
    return point.beat + (value - point.seconds) / point.secondsPerBeat;
  }

  bpmAtBeat(beat) {
    const point = this.points[Math.max(0, this._indexForBeat(Number(beat)) - 1)];
    return point.bpm;
  }

  bpmAtSeconds(seconds) {
    const point = this.points[Math.max(0, this._indexForSeconds(Number(seconds)) - 1)];
    return point.bpm;
  }

  _indexForBeat(value) {
    let low = 0;
    let high = this.points.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.points[mid].beat <= value) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  _indexForSeconds(value) {
    let low = 0;
    let high = this.points.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.points[mid].seconds <= value) low = mid + 1;
      else high = mid;
    }
    return low;
  }
}

export { BEAT_DENOMINATOR };

export function formatBeatFraction(beat) {
  return formatBeat(Array.isArray(beat) ? beat : fromNumber(Number(beat) || 0));
}
