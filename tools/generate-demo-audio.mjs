#!/usr/bin/env node
// Generates the bundled, original demo track for BPE.
// 120 BPM, 64 beats, 44.1 kHz mono 16-bit WAV.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SAMPLE_RATE = 44100;
const BPM = 120;
const BEAT = 60 / BPM;
const BEATS = 64;
const DURATION = BEATS * BEAT;
const TOTAL = Math.round(DURATION * SAMPLE_RATE);
const mix = new Float32Array(TOTAL);

const TAU = Math.PI * 2;
const midi = number => 440 * 2 ** ((number - 69) / 12);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

let seed = 0x1234abcd;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return ((seed >>> 0) / 0xffffffff) * 2 - 1;
}

function sampleAt(seconds) {
  return Math.round(seconds * SAMPLE_RATE);
}

function addSample(index, value) {
  if (index >= 0 && index < TOTAL) mix[index] += value;
}

const CHORDS = [
  { root: 45, notes: [57, 60, 64], arp: [69, 72, 76, 81] }, // Am
  { root: 41, notes: [53, 57, 60], arp: [65, 69, 72, 77] }, // F
  { root: 48, notes: [48, 52, 55], arp: [60, 64, 67, 72] }, // C
  { root: 43, notes: [55, 59, 62], arp: [67, 71, 74, 79] }, // G
];

function chordAtBeat(beat) {
  return CHORDS[Math.floor(beat / 4) % CHORDS.length];
}

function addKick(beat, gain = 1) {
  const start = sampleAt(beat * BEAT);
  const length = Math.round(0.42 * SAMPLE_RATE);
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    const envelope = Math.exp(-t * 11.5) * Math.min(1, t / 0.002);
    const phase = TAU * (45 * t + (110 / 40) * (1 - Math.exp(-40 * t)));
    const body = Math.sin(phase) * envelope;
    const click = n < 180 ? random() * (1 - n / 180) * 0.15 * Math.exp(-t * 90) : 0;
    addSample(start + n, (body * 0.44 + click) * gain);
  }
}

function addSnare(beat, gain = 1) {
  const start = sampleAt(beat * BEAT);
  const length = Math.round(0.26 * SAMPLE_RATE);
  let previous = 0;
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    const noise = random();
    const bright = noise - previous * 0.55;
    previous = noise;
    const envelope = Math.exp(-t * 26);
    const tone = Math.sin(TAU * 185 * t) * Math.exp(-t * 36) * 0.22;
    const body = noise * 0.36 + bright * 0.10;
    addSample(start + n, Math.tanh((body + tone) * 1.5) * envelope * gain * 0.42);
  }
}

function addHat(beat, gain = 0.6, open = false) {
  const start = sampleAt(beat * BEAT);
  const length = Math.round((open ? 0.16 : 0.055) * SAMPLE_RATE);
  let previous = 0;
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    const noise = random();
    const high = noise - previous * 0.8;
    previous = noise;
    const envelope = Math.exp(-t * (open ? 20 : 95));
    addSample(start + n, high * envelope * gain * 0.11);
  }
}

function addCrash(beat, gain = 1) {
  const start = sampleAt(beat * BEAT);
  const length = Math.round(1.7 * SAMPLE_RATE);
  let previous = 0;
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    const noise = random();
    const bright = noise - previous * 0.86;
    previous = noise;
    const envelope = Math.exp(-t * 3.1) * (1 - Math.exp(-t * 60));
    addSample(start + n, bright * envelope * gain * 0.09);
  }
}

function addBass(beat, gain = 1) {
  const chord = chordAtBeat(beat);
  const start = sampleAt(beat * BEAT);
  const length = Math.round(BEAT * 1.05 * SAMPLE_RATE);
  const frequency = midi(chord.root);
  let phase = 0;
  let subPhase = 0;
  let low = 0;
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    phase = (phase + frequency / SAMPLE_RATE) % 1;
    subPhase = (subPhase + (frequency / 2) / SAMPLE_RATE) % 1;
    const saw = phase * 2 - 1;
    const sub = Math.sin(TAU * subPhase);
    const raw = saw * 0.55 + sub * 0.45;
    low += (raw - low) * 0.085;
    const attack = Math.min(1, t / 0.008);
    const release = Math.max(0, 1 - Math.max(0, t - BEAT * 0.72) / (BEAT * 0.3));
    const sidechain = 1 - 0.28 * Math.exp(-((beat * BEAT + t) % BEAT) * 8);
    addSample(start + n, low * attack * release * sidechain * 0.27 * gain);
  }
}

function addPad(beat, gain = 1) {
  const chord = chordAtBeat(beat);
  const start = sampleAt(beat * BEAT);
  const length = Math.round(BEAT * 4.15 * SAMPLE_RATE);
  for (const note of chord.notes) {
    const frequency = midi(note);
    let phaseA = 0.13;
    let phaseB = 0.4;
    const detune = 1.0025;
    for (let n = 0; n < length; n++) {
      const t = n / SAMPLE_RATE;
      phaseA = (phaseA + frequency / SAMPLE_RATE) % 1;
      phaseB = (phaseB + (frequency * detune) / SAMPLE_RATE) % 1;
      const attack = Math.min(1, t / 0.45);
      const tail = Math.max(0, 1 - Math.max(0, t - BEAT * 3.5) / (BEAT * 0.65));
      const lfo = 0.82 + 0.18 * Math.sin(TAU * 0.11 * t + note * 0.7);
      const wave = (phaseA * 2 - 1) * 0.35 + (phaseB * 2 - 1) * 0.22 + Math.sin(TAU * phaseA) * 0.25;
      addSample(start + n, wave * attack * tail * lfo * 0.054 * gain);
    }
  }
}

function addLead(beat, noteIndex, gain = 1) {
  const chord = chordAtBeat(beat);
  const frequency = midi(chord.arp[noteIndex % chord.arp.length]);
  const start = sampleAt(beat * BEAT);
  const length = Math.round(0.55 * SAMPLE_RATE);
  let phase = 0;
  let trianglePhase = 0;
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    phase = (phase + frequency / SAMPLE_RATE) % 1;
    trianglePhase = (trianglePhase + frequency / SAMPLE_RATE) % 1;
    const sine = Math.sin(TAU * phase);
    const triangle = 1 - 4 * Math.abs(trianglePhase - 0.5);
    const attack = Math.min(1, t / 0.005);
    const envelope = attack * Math.exp(-t * 7.5);
    const value = (sine * 0.55 + triangle * 0.45) * envelope * gain;
    addSample(start + n, value * 0.2);
    // Two feedback-free echoes give the melody some air.
    addSample(start + n + sampleAt(0.25), value * 0.075);
    addSample(start + n + sampleAt(0.5), value * 0.032);
    addSample(start + n + sampleAt(0.75), value * 0.014);
  }
}

function addRiser(startBeat, endBeat, gain = 1) {
  const start = sampleAt(startBeat * BEAT);
  const end = sampleAt(endBeat * BEAT);
  const length = end - start;
  let previous = 0;
  let filtered = 0;
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    const progress = n / length;
    const noise = random();
    const high = noise - previous * 0.6;
    previous = noise;
    const cutoff = 0.007 + progress * 0.20;
    filtered += (high - filtered) * cutoff;
    const envelope = progress ** 2.2;
    addSample(start + n, filtered * envelope * gain * 0.55);
  }
}

// Arrangement.
for (let beat = 0; beat < BEATS; beat++) {
  const inIntro = beat < 8;
  const inBuild = beat >= 24 && beat < 32;
  const inChorus = beat >= 32 && beat < 48;
  const inBreak = beat >= 48 && beat < 56;
  const inOutro = beat >= 56;
  const kickSection = (beat >= 4 && beat < 28) || (beat >= 32 && beat < 48) || inOutro;
  const snareSection = (beat >= 8 && beat < 24) || (beat >= 32 && beat < 44) || (beat >= 56 && beat < 60);
  const hatSection = beat >= 2 && !inBreak;
  const bassSection = beat >= 8;

  if (Number.isInteger(beat)) {
    if (kickSection) addKick(beat, beat < 8 ? 0.8 : 1);
    if (snareSection && beat % 4 === 1 || snareSection && beat % 4 === 3) addSnare(beat, 1);
    if (beat === 0 || beat === 32 || beat === 56) addCrash(beat, beat === 32 ? 1.1 : 0.8);
  }
  if (hatSection) {
    addHat(beat, 0.35, false);
    addHat(beat + 0.5, 0.65, beat % 4 === 3.5);
  }
  if (bassSection) addBass(beat, inIntro ? 0.6 : 1);

  if (Number.isInteger(beat) && beat % 4 === 0) addPad(beat, inBreak ? 1.15 : 0.9);

  if (beat >= 4 && beat < 60) {
    const halfTime = inBreak;
    if (!halfTime) {
      addLead(beat, [0, 1, 2, 1, 0, 2, 1, 3][beat % 8], inBuild ? 0.7 : inChorus ? 1.05 : 0.85);
      addLead(beat + 0.5, [2, 1, 3, 2, 1, 0, 2, 1][beat % 8], inBuild ? 0.55 : 0.72);
    } else if (beat % 2 === 0) {
      addLead(beat, [0, 2, 1, 3][(beat / 2) % 4], 0.6);
    }
  }
}

addRiser(28, 32, 0.9);
addRiser(52, 56, 0.55);

// Master: gentle saturation, fades and peak normalisation.
for (let n = 0; n < TOTAL; n++) {
  const time = n / SAMPLE_RATE;
  let fade = 1;
  if (time < 0.06) fade *= time / 0.06;
  if (time > DURATION - 1.4) fade *= Math.max(0, (DURATION - time) / 1.4);
  mix[n] = Math.tanh(mix[n] * 1.12) * fade;
}
let peak = 0;
let sum = 0;
for (let n = 0; n < TOTAL; n++) {
  peak = Math.max(peak, Math.abs(mix[n]));
  sum += mix[n] * mix[n];
}
const normalize = peak > 0.97 ? 0.97 / peak : 1;
for (let n = 0; n < TOTAL; n++) mix[n] *= normalize;

const outputDirectory = resolve(import.meta.dirname, '..', 'assets', 'demo');
mkdirSync(outputDirectory, { recursive: true });
const wav = Buffer.alloc(44 + TOTAL * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + TOTAL * 2, 4);
wav.write('WAVE', 8);
wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(SAMPLE_RATE, 24);
wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(TOTAL * 2, 40);
for (let n = 0; n < TOTAL; n++) {
  const sample = clamp(Math.round(mix[n] * 32767), -32768, 32767);
  wav.writeInt16LE(sample, 44 + n * 2);
}
const file = join(outputDirectory, 'starlight-circuit.wav');
writeFileSync(file, wav);
console.log(`Wrote ${file}`);
console.log(`${DURATION.toFixed(2)}s · ${SAMPLE_RATE}Hz · peak ${peak.toFixed(3)} · rms ${Math.sqrt(sum / TOTAL).toFixed(3)}`);
