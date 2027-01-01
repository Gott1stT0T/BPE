// Lightweight music tempo estimation for local audio. The detector works on a
// mono downsampled copy, builds a spectral-flux onset curve with a radix-2 FFT,
// then picks the strongest harmonic comb in the 60–200 BPM range with a mild
// preference for common chart tempos. It is intentionally dependency-free so it
// can run on the main thread for typical songs and be unit tested in Node.

const TARGET_RATE = 11025;
const FRAME_SIZE = 512;
const HOP_SIZE = 128;

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let length = 2; length <= n; length <<= 1) {
    const angle = -2 * Math.PI / length;
    const wLengthRe = Math.cos(angle);
    const wLengthIm = Math.sin(angle);
    const half = length >> 1;
    for (let start = 0; start < n; start += length) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j += 1) {
        const even = start + j;
        const odd = even + half;
        const vRe = re[odd] * wRe - im[odd] * wIm;
        const vIm = re[odd] * wIm + im[odd] * wRe;
        re[odd] = re[even] - vRe;
        im[odd] = im[even] - vIm;
        re[even] += vRe;
        im[even] += vIm;
        const nextRe = wRe * wLengthRe - wIm * wLengthIm;
        wIm = wRe * wLengthIm + wIm * wLengthRe;
        wRe = nextRe;
      }
    }
  }
}

function downsample(samples, factor) {
  if (factor <= 1) return samples instanceof Float32Array ? samples : Float32Array.from(samples);
  const length = Math.floor(samples.length / factor);
  const result = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    const base = i * factor;
    for (let j = 0; j < factor; j += 1) sum += samples[base + j];
    result[i] = sum / factor;
  }
  return result;
}

function onsetEnvelope(samples, sampleRate) {
  const frameCount = Math.floor((samples.length - FRAME_SIZE) / HOP_SIZE) + 1;
  if (frameCount < 8) throw new Error('音乐太短，无法检测 BPM');
  const window = new Float32Array(FRAME_SIZE);
  for (let i = 0; i < FRAME_SIZE; i += 1) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1));
  }
  const re = new Float64Array(FRAME_SIZE);
  const im = new Float64Array(FRAME_SIZE);
  const previous = new Float64Array(FRAME_SIZE / 2 + 1);
  const current = new Float64Array(FRAME_SIZE / 2 + 1);
  const envelope = new Float32Array(frameCount);
  const binHz = sampleRate / FRAME_SIZE;
  const minBin = Math.max(1, Math.floor(35 / binHz));
  const maxBin = Math.min(FRAME_SIZE / 2, Math.ceil(5000 / binHz));
  for (let frame = 0; frame < frameCount; frame += 1) {
    const base = frame * HOP_SIZE;
    for (let i = 0; i < FRAME_SIZE; i += 1) {
      re[i] = samples[base + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    let flux = 0;
    for (let bin = 0; bin <= FRAME_SIZE / 2; bin += 1) {
      const magnitude = Math.hypot(re[bin], im[bin]);
      current[bin] = magnitude;
      if (bin >= minBin && bin <= maxBin && frame > 0) {
        const value = Math.log1p(magnitude * 80);
        const baseline = Math.log1p(previous[bin] * 80);
        if (value > baseline) {
          // Kick and snare energy should dominate; upper harmonics still help
          // distinguish onsets from sustained pads.
          const frequency = bin * binHz;
          const weight = frequency < 220 ? 1.5 : frequency < 1800 ? 1.0 : 0.65;
          flux += (value - baseline) * weight;
        }
      }
    }
    envelope[frame] = flux;
    previous.set(current);
  }
  return envelope;
}

function normalizeEnvelope(envelope, sampleRate) {
  const radius = Math.max(4, Math.round((sampleRate / HOP_SIZE) * 0.22));
  const prefix = new Float64Array(envelope.length + 1);
  for (let i = 0; i < envelope.length; i += 1) prefix[i + 1] = prefix[i] + envelope[i];
  const result = new Float32Array(envelope.length);
  let max = 0;
  for (let i = 0; i < envelope.length; i += 1) {
    const left = Math.max(0, i - radius);
    const right = Math.min(envelope.length, i + radius + 1);
    const localMean = (prefix[right] - prefix[left]) / Math.max(1, right - left);
    const value = Math.max(0, envelope[i] - localMean);
    result[i] = value;
    if (value > max) max = value;
  }
  if (max > 0) for (let i = 0; i < result.length; i += 1) result[i] /= max;
  return result;
}

function autocorrelation(envelope, maxLag) {
  let energy = 0;
  for (let i = 0; i < envelope.length; i += 1) energy += envelope[i] * envelope[i];
  if (!(energy > 1e-12)) throw new Error('音乐能量过低，无法检测 BPM');
  energy /= envelope.length;
  const acf = new Float64Array(maxLag + 1);
  acf[0] = 1;
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let total = 0;
    const count = envelope.length - lag;
    for (let i = 0; i < count; i += 1) total += envelope[i] * envelope[i + lag];
    acf[lag] = (total / Math.max(1, count)) / energy;
  }
  return acf;
}

function interpolate(values, position) {
  if (position <= 0) return values[0] ?? 0;
  if (position >= values.length - 1) return values[values.length - 1] ?? 0;
  const lower = Math.floor(position);
  const fraction = position - lower;
  return values[lower] * (1 - fraction) + values[lower + 1] * fraction;
}

/**
 * @param {Float32Array|number[]} samples mono PCM in [-1, 1]
 * @param {number} sampleRate
 * @returns {{bpm:number, confidence:number, candidates:{bpm:number, score:number}[]}}
 */
export function detectBpmFromSamples(samples, sampleRate, { minBpm = 60, maxBpm = 200, minConfidence = 0 } = {}) {
  if (!samples || !samples.length) throw new Error('没有可分析的音频');
  if (!(sampleRate > 0)) throw new Error('音频采样率无效');
  const factor = Math.max(1, Math.floor(sampleRate / TARGET_RATE));
  const downsampled = downsample(samples, factor);
  const workingRate = sampleRate / factor;
  const frameSeconds = HOP_SIZE / workingRate;
  const envelope = normalizeEnvelope(onsetEnvelope(downsampled, workingRate), workingRate);
  const maxLag = Math.min(envelope.length - 1, Math.ceil(4 / frameSeconds));
  const acf = autocorrelation(envelope, maxLag);
  const weights = [1, 0.55, 0.32, 0.2];
  const candidates = [];
  const harmonicWeight = weights.reduce((sum, value) => sum + value, 0);
  for (let bpm = minBpm; bpm <= maxBpm + 1e-9; bpm += 0.05) {
    const periodFrames = (60 / bpm) / frameSeconds;
    let harmonic = 0;
    let totalWeight = 0;
    for (let multiple = 1; multiple <= weights.length; multiple += 1) {
      const lag = periodFrames * multiple;
      if (lag > maxLag) break;
      harmonic += weights[multiple - 1] * interpolate(acf, lag);
      totalWeight += weights[multiple - 1];
    }
    if (!(totalWeight > 0)) continue;
    harmonic /= Math.min(harmonicWeight, totalWeight);
    // Mild prior: 120 BPM is the most common chart tempo. The weight is small
    // enough that a clear 90 or 160 BPM pulse still wins.
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.62, 2));
    const score = harmonic * (0.82 + 0.18 * prior);
    candidates.push({ bpm: Number(bpm.toFixed(2)), score });
  }
  candidates.sort((left, right) => right.score - left.score);
  const best = candidates[0];
  if (!best || best.score < minConfidence) throw new Error('未检测到稳定的节拍');
  const integer = Math.round(best.bpm);
  const bpm = Math.abs(best.bpm - integer) <= 0.35 ? integer : Number(best.bpm.toFixed(2));
  return {
    bpm,
    rawBpm: best.bpm,
    confidence: Math.max(0, Math.min(1, best.score)),
    candidates: candidates.slice(0, 5),
  };
}

export function mixAudioBufferToMono(audioBuffer) {
  const channels = audioBuffer.numberOfChannels ?? 1;
  const length = audioBuffer.length ?? 0;
  const mono = new Float32Array(length);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = audioBuffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) mono[i] += data[i] / channels;
  }
  return mono;
}

export function detectBpmFromAudioBuffer(audioBuffer) {
  return detectBpmFromSamples(mixAudioBufferToMono(audioBuffer), audioBuffer.sampleRate);
}
