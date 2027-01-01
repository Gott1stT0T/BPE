// Small "effects" that write ordinary RPE events. Each segment is relative to
// the current local beat of the selected judge line.

export const EFFECT_PRESETS = [
  {
    id: 'slide-in', name: '滑入', group: '入场', icon: 'pointer',
    description: '位置 X 从画外滑入中心，Sine InOut。',
    segments: [{ type: 'moveXEvents', start: 0, end: 2, startValue: -620, endValue: 0, easingType: 6 }],
  },
  {
    id: 'fade-in', name: '淡入', group: '入场', icon: 'eye',
    description: '不透明度 0 → 255，Sine InOut。',
    segments: [{ type: 'alphaEvents', start: 0, end: 1.5, startValue: 0, endValue: 255, easingType: 6 }],
  },
  {
    id: 'rise-in', name: '上浮入场', group: '入场', icon: 'upload',
    description: '位置 Y 由低处上浮到原位，Back Out。',
    segments: [{ type: 'moveYEvents', start: 0, end: 1.75, startValue: -140, endValue: 0, easingType: 20 }],
  },
  {
    id: 'pulse', name: '脉冲', group: '节奏', icon: 'audio',
    description: '不透明度 255 → 110 → 255，适合强调拍点。',
    segments: [
      { type: 'alphaEvents', start: 0, end: 0.75, startValue: 255, endValue: 110, easingType: 6 },
      { type: 'alphaEvents', start: 0.75, end: 1.5, startValue: 110, endValue: 255, easingType: 6 },
    ],
  },
  {
    id: 'swing', name: '摇摆', group: '节奏', icon: 'refresh',
    description: '旋转 -10° → 10° → -10°，Sine InOut。',
    segments: [
      { type: 'rotateEvents', start: 0, end: 1, startValue: -10, endValue: 10, easingType: 6 },
      { type: 'rotateEvents', start: 1, end: 2, startValue: 10, endValue: -10, easingType: 6 },
    ],
  },
  {
    id: 'beat-speed', name: '流速律动', group: '节奏', icon: 'sliders',
    description: '流速 10 → 14 → 10，让音符随拍子靠近。',
    segments: [
      { type: 'speedEvents', start: 0, end: 1, startValue: 10, endValue: 14, easingType: 6 },
      { type: 'speedEvents', start: 1, end: 2, startValue: 14, endValue: 10, easingType: 6 },
    ],
  },
  {
    id: 'bounce', name: '弹跳', group: '运动', icon: 'flag',
    description: '位置 Y 0 → 90 → 0，Bounce Out / In。',
    segments: [
      { type: 'moveYEvents', start: 0, end: 1, startValue: 0, endValue: 90, easingType: 26 },
      { type: 'moveYEvents', start: 1, end: 2, startValue: 90, endValue: 0, easingType: 27 },
    ],
  },
  {
    id: 'spin', name: '旋转一周', group: '运动', icon: 'refresh',
    description: '旋转 0° → 360°，线性。',
    segments: [{ type: 'rotateEvents', start: 0, end: 4, startValue: 0, endValue: 360, easingType: 1 }],
  },
  {
    id: 'zoom', name: '缩放聚焦', group: '运动', icon: 'search',
    description: '判定线长度与粗细 1 → 1.2，Sine InOut。',
    segments: [
      { type: 'scaleXEvents', start: 0, end: 2, startValue: 1, endValue: 1.2, easingType: 6 },
      { type: 'scaleYEvents', start: 0, end: 2, startValue: 1, endValue: 1.2, easingType: 6 },
    ],
  },
  {
    id: 'jitter', name: '故障抖动', group: '运动', icon: 'magic',
    description: '位置 X 快速左右抖动 0 → -28 → 28 → 0。',
    segments: [
      { type: 'moveXEvents', start: 0, end: 0.25, startValue: 0, endValue: -28, easingType: 1 },
      { type: 'moveXEvents', start: 0.25, end: 0.5, startValue: -28, endValue: 28, easingType: 1 },
      { type: 'moveXEvents', start: 0.5, end: 0.75, startValue: 28, endValue: 0, easingType: 1 },
    ],
  },
];

export function presetDuration(preset) {
  return Math.max(...preset.segments.map(segment => segment.end));
}

export function presetById(id) {
  return EFFECT_PRESETS.find(preset => preset.id === id) ?? null;
}
