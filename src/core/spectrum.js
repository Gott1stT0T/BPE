// Timeline spectrogram data for locally decoded audio. Each column is a
// windowed FFT centred on a point in time; logarithmic frequency bands keep
// bass detail visible without making the upper bands too thin to draw.

import { fft } from './fft.js';

const DEFAULT_BANDS = 64;
const DEFAULT_FFT_SIZE = 1024;
const DYNAMIC_RANGE_DB = 72;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function monoChannel(audioBuffer) {
  const channels = Math.max(1, Math.min(2, audioBuffer.numberOfChannels || 1));
  const length = audioBuffer.length;
  if (channels === 1) return audioBuffer.getChannelData(0);
  const mono = new Float32Array(length);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = audioBuffer.getChannelData(channel);
    for (let index = 0; index < length; index += 1) mono[index] += data[index] / channels;
  }
  return mono;
}

/**
 * Build a compact time/frequency grid from an AudioBuffer-compatible object.
 * Data is row-major by column and then band, with band 0 at the lowest
 * frequency. Values are 0..255 normalized over the loudest local peak.
 *
 * @param {{sampleRate:number,length:number,numberOfChannels:number,getChannelData:Function}} audioBuffer
 * @returns {{columns:number,bands:number,duration:number,sampleRate:number,fftSize:number,minHz:number,maxHz:number,bandEdges:Float32Array,data:Uint8Array}}
 */
export function computeSpectrogram(audioBuffer, options = {}) {
  if (!audioBuffer) throw new Error('没有可分析的音频');
  const sampleRate = Number(audioBuffer.sampleRate);
  const length = Number(audioBuffer.length);
  if (!(sampleRate > 0) || !(length > 0)) throw new Error('音频数据为空');

  const duration = length / sampleRate;
  const requestedColumns = Number(options.columns);
  const columns = clamp(
    Number.isFinite(requestedColumns) && requestedColumns > 0
      ? Math.round(requestedColumns)
      : Math.round(duration * 24),
    64,
    2400,
  );
  const bands = clamp(Math.round(Number(options.bands) || DEFAULT_BANDS), 8, 128);
  const requestedSize = Number(options.fftSize) || DEFAULT_FFT_SIZE;
  let fftSize = 256;
  while (fftSize < requestedSize && fftSize < 2048) fftSize <<= 1;
  fftSize = clamp(fftSize, 256, 2048);
  const nyquist = sampleRate / 2;
  const minHz = clamp(Number(options.minHz) || 30, 1, nyquist * 0.5);
  const maxHz = clamp(Number(options.maxHz) || 16000, minHz * 1.01, nyquist);

  const mono = monoChannel(audioBuffer);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const window = new Float32Array(fftSize);
  // Hann window. The denominator keeps the ends finite for any FFT size.
  for (let index = 0; index < fftSize; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / Math.max(1, fftSize - 1));
  }

  const ratio = Math.pow(maxHz / minHz, 1 / bands);
  const bandEdges = new Float32Array(bands + 1);
  for (let band = 0; band <= bands; band += 1) bandEdges[band] = minHz * Math.pow(ratio, band);
  bandEdges[bands] = maxHz;

  const magnitudes = new Float32Array(columns * bands);
  const binHz = sampleRate / fftSize;
  let maximum = 0;
  for (let column = 0; column < columns; column += 1) {
    const center = Math.floor(((column + 0.5) / columns) * length);
    const start = center - fftSize / 2;
    for (let index = 0; index < fftSize; index += 1) {
      const source = start + index;
      re[index] = source >= 0 && source < length ? mono[source] * window[index] : 0;
      im[index] = 0;
    }
    fft(re, im);
    for (let band = 0; band < bands; band += 1) {
      // Select bins by centre frequency and always keep one bin for narrow low
      // bands that are smaller than the FFT resolution.
      const lowBin = clamp(Math.ceil(bandEdges[band] / binHz), 0, fftSize / 2);
      const highBin = clamp(Math.floor(bandEdges[band + 1] / binHz), lowBin, fftSize / 2);
      let peak = 0;
      for (let bin = lowBin; bin <= highBin; bin += 1) {
        const magnitude = Math.hypot(re[bin], im[bin]);
        if (magnitude > peak) peak = magnitude;
      }
      magnitudes[column * bands + band] = peak;
      if (peak > maximum) maximum = peak;
    }
  }

  const data = new Uint8Array(columns * bands);
  if (maximum > 0) {
    const maximumDb = 20 * Math.log10(maximum);
    const floorDb = maximumDb - DYNAMIC_RANGE_DB;
    for (let index = 0; index < magnitudes.length; index += 1) {
      const value = magnitudes[index];
      if (!(value > 0)) continue;
      const db = 20 * Math.log10(value);
      data[index] = Math.round(clamp((db - floorDb) / DYNAMIC_RANGE_DB, 0, 1) * 255);
    }
  }

  return {
    columns, bands, duration, sampleRate, fftSize, minHz, maxHz, bandEdges, data,
  };
}
