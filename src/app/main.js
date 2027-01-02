// BPE application shell. It owns workspace state, history, playback, project
// persistence, import/export, menus and the modal workflows. Canvas editors are
// implemented in viewer.js, timeline.js and graph.js; form rendering is owned
// by inspector.js.

import { calculate } from '../core/expressions.js';
import { timeBounds, transformTime } from '../core/keyframe-time.js';
import { Viewer } from './viewer.js';
import { TimelineView } from './timeline.js';
import { GraphEditor } from './graph.js';
import { Inspector } from './inspector.js';
import { icon } from './icons.js';
import * as store from './project-store.js';
import { createDemoChart, DEMO_AUDIO_FILE, DEMO_COVER_FILE, DEMO_DURATION, DEMO_INITIAL_TIME, DEMO_TITLE } from '../demo/demo-chart.js';
import {
  BASE_EVENT_TYPES, EVENT_COLORS, EVENT_DEFAULTS, EVENT_LABELS, LABEL_COLORS, LABEL_NAMES,
  NOTE_COLORS, NOTE_LABELS, NOTE_TOOLS, TempoMap, beatValue, chartEndSeconds, chartStats,
  cleanForExport, cloneChart, createChart, createEvent, createLine, createNote, defaultEventLayer,
  duplicateEvent, duplicateNote, ensureEventTrack, ensureExtendedTrack, findEventById,
  findLineIndexById, findNoteById, formatBeat, formatBeatShort, fromNumber, getEventTrack, eventValueAtBeat,
  normalizeChart, overwriteEventRange, parseBeat, parseChartJson, serializeChart, splitEvent, uid,
} from '../core/model.js';
import { EASING_NAMES, bezierFromStandard, easingPreviewPath } from '../core/easing.js';
import { EFFECT_PRESETS, presetById } from '../core/presets.js';
import { diagnoseChart } from '../core/diagnostics.js';
import { readZip, writeZip } from '../core/zip.js';
import { SceneRuntime } from '../core/runtime.js';
import { parseNoteSkinArchive, imageMimeForName } from '../core/note-skin.js';
import { detectBpmFromAudioBuffer } from '../core/bpm-detect.js';
import { computeSpectrogram } from '../core/spectrum.js';

const PREFS_KEY = 'bpe.prefs.v1';
const LAST_PROJECT_KEY = 'bpe.last-project.v1';
const VIEW_PREFIX = 'bpe.view.v1.';
const MAX_UNDO = 80;
const DPR_CAP = 2.5;

const NOTE_TIMELINE_FIELDS = [
  { field: 'note-x', property: 'positionX', label: '位置 X', step: 1, digits: 1, sensitivity: 1, min: -2000, max: 2000 },
  { field: 'note-yoffset', property: 'yOffset', label: 'Y 偏移', step: 1, digits: 1, sensitivity: 1 },
  { field: 'note-rotation', property: 'rotation', label: '旋转', step: 1, digits: 1, sensitivity: 0.5 },
  { field: 'note-alpha', property: 'alpha', label: '不透明度', step: 1, digits: 0, sensitivity: 1, min: 0, max: 255, integer: true },
  { field: 'note-size', property: 'size', label: '大小', step: 0.05, digits: 2, sensitivity: 0.02, min: 0.05 },
  { field: 'note-speed', property: 'speed', label: '速度', step: 0.05, digits: 2, sensitivity: 0.02 },
  { field: 'note-visible-time', property: 'visibleTime', label: '可见时间', step: 10, digits: 1, sensitivity: 0.5, min: 0 },
];

const DEFAULT_PREFS = {
  theme: 'bae',
  showProject: true,
  showInspector: true,
  showTimeline: true,
  showBackground: true,
  showGrid: false,
  showLineNumbers: true,
  showGameUI: false,
  showHitEffects: true,
  autoSave: true,
  loop: false,
  viewerAspect: 1.5,
  projectWidth: 264,
  inspectorWidth: 342,
  timelineHeight: 370,
};

const THEMES = [
  { id: 'bae', name: 'BAE', colors: ['#1b1f2e', '#2fd2b8', '#ff8a3d', '#f4f1ea'] },
  { id: 'adobe', name: 'Adobe 暗色', colors: ['#1d1d1d', '#4096f3', '#2f6adf', '#d1d1d1'] },
  { id: 'vscode', name: 'VS Code 深色', colors: ['#252526', '#3794ff', '#0e639c', '#cccccc'] },
  { id: 'codex', name: 'Codex', colors: ['#181818', '#339cff', '#ffffff', '#d1d1d1'] },
  { id: 'claude', name: 'Claude Code', colors: ['#1f1e1d', '#d97757', '#e8e6dc', '#d3cec4'] },
  { id: 'one-dark', name: 'One Dark', colors: ['#21252b', '#61afef', '#e06c75', '#dce1ea'] },
  { id: 'dracula', name: 'Dracula', colors: ['#21222c', '#bd93f9', '#ff79c6', '#f8f8f2'] },
  { id: 'nord', name: 'Nord', colors: ['#2e3440', '#88c0d0', '#ebcb8b', '#eceff4'] },
  { id: 'endfield', name: '终末地 · Endfield', colors: ['#202020', '#ffef01', '#00d0fd', '#f5f5f2'] },
];

const SHORTCUT_GROUPS = [
  {
    title: '时间与播放',
    rows: [
      ['播放 / 暂停', 'Space'],
      ['回到开头 / 结尾', 'Home / End'],
      ['上一帧 / 下一帧', 'PageUp / PageDown'],
      ['前一 / 后一关键帧', 'J / K'],
      ['工作区起点 / 终点', 'B / N'],
      ['循环工作区', '循环按钮'],
      ['试玩模式', 'F5'],
      ['适合窗口', 'Shift + /'],
      ['时间轴上下滚动', '滚轮'],
      ['时间轴前后移动', 'Alt + 滚轮'],
      ['时间轴缩放', 'Ctrl + 滚轮 或 = / -'],
      ['切换顶部音轨 / 频谱', '音频栏模式按钮'],
      ['调整 Hold 时长', '拖动尾部手柄'],
    ],
  },
  {
    title: '工具与音符',
    rows: [
      ['选择 / 手形 / 缩放', 'V / H / Z'],
      ['放置 Tap / Drag / Flick / Hold', 'Q / W / E / R'],
      ['返回选择工具', 'Esc'],
      ['取消选择', 'F2'],
      ['方向键微调', '← → ↑ ↓'],
      ['选择模式中键平移查看器', '按住中键拖动'],
      ['进入判定线单独时间轴', '单击查看器判定线或图层行'],
      ['返回全部判定线时间轴', 'Esc 或 ← 全部判定线'],
      ['时间轴框选', '空白处拖动；Ctrl/⌘+拖动可从任意位置开始'],
    ],
  },
  {
    title: '关键帧与事件',
    rows: [
      ['在播放头新建关键帧', 'I'],
      ['图表编辑器', 'Shift + F3'],
      ['缓动 / 缓入 / 缓出', 'F9 / Shift+F9 / Ctrl+Shift+F9'],
      ['切分事件', '动画菜单'],
      ['线性 / Bézier', '图表面板'],
    ],
  },
  {
    title: '编辑与项目',
    rows: [
      ['撤销 / 重做', 'Ctrl+Z / Ctrl+Shift+Z'],
      ['剪切 / 复制 / 粘贴 / 复制一份', 'Ctrl+X / C / V / D'],
      ['删除所选物件', 'Delete / Backspace'],
      ['保存到项目库', 'Ctrl+S'],
      ['新建谱面', 'Ctrl+Alt+N'],
      ['打开项目库 / 导入文件', 'Ctrl+O / Ctrl+I'],
      ['合成设置', 'Ctrl+K'],
      ['首选项 / 快捷键', 'Ctrl+, / F1'],
    ],
  },
];

const EVENT_FALLBACK = type => EVENT_DEFAULTS[type] ?? 0;

function $id(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
}

function formatTimecode(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const secs = Math.floor(value % 60);
  const millis = Math.floor((value % 1) * 1000);
  return `${minutes}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

function formatShortTime(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const secs = Math.floor(value % 60);
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function formatDate(timestamp) {
  const date = new Date(Number(timestamp) || Date.now());
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function formatNumber(value, digits = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

function safeFileName(name, fallback = 'chart') {
  const cleaned = String(name ?? '').trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').replace(/[. ]+$/g, '');
  return cleaned || fallback;
}

function baseFileName(name) {
  return String(name ?? '').replace(/\\/g, '/').split('/').pop() || '';
}

function mimeForFile(name) {
  const extension = baseFileName(name).toLowerCase().split('.').pop();
  return {
    json: 'application/json', pez: 'application/zip', zip: 'application/zip',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp',
    wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4',
    aac: 'audio/aac', flac: 'audio/flac',
  }[extension] ?? 'application/octet-stream';
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function hexToRgb(hex) {
  const value = String(hex ?? '').replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(value)) return [255, 255, 255];
  return [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16));
}

function rgbToHex(value, fallback = '#54d7ff') {
  if (!Array.isArray(value)) return fallback;
  return `#${value.slice(0, 3).map(entry => clamp(Math.round(Number(entry) || 0), 0, 255).toString(16).padStart(2, '0')).join('')}`;
}

function snapDivision(value) {
  if (!value || value === 'off') return 0;
  if (value.includes('/')) {
    const [a, b] = value.split('/').map(Number);
    if (a > 0 && b > 0) return a / b;
  }
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function parseInfoText(text) {
  const info = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (match) info[match[1].toLowerCase()] = match[2];
  }
  return info;
}

function isEditableTarget(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function noteTypeFromTool(tool) {
  return { tap: 1, hold: 2, flick: 3, drag: 4 }[tool] ?? null;
}

function themeName(id) {
  return THEMES.find(theme => theme.id === id)?.name ?? id;
}

function bytesToText(bytes) {
  return new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');
}

export class App {
  constructor() {
    this.els = this.collectElements();
    this.prefs = this.loadPrefs();
    this.themeName = this.prefs.theme;

    this.chart = createChart('正在载入…');
    this.tempo = new TempoMap(this.chart.BPMList);
    this.scene = null;
    this.project = null;
    this.projects = [];
    this.projectId = null;
    this.baseDuration = 30;
    this.duration = 30;
    this.workArea = { start: 0, end: 30 };
    this.currentTime = 0;
    this.playing = false;
    this.rate = 1;
    this.tool = 'select';
    this.previewMode = false;
    this.loop = false;
    this.prefs.loop = false;

    this.selection = {
      kind: 'line', lineId: this.chart.judgeLineList[0]._id,
      noteIds: new Set(), eventIds: new Set(),
    };
    this.activeLineId = this.chart.judgeLineList[0]._id;
    this.activeProperty = 'moveXEvents';
    this.activeLayers = new Map([[this.chart.judgeLineList[0]._id, 0]]);
    this.expandedLines = new Set([this.chart.judgeLineList[0]._id]);
    this.timelineFocusLineId = null;

    this.view = {
      viewerZoom: 1, viewerPanX: 0, viewerPanY: 0,
      timelinePxPerSecond: 55, timelineScroll: 0, timelineSnap: '1/4', timelineAudioMode: 'waveform',
    };

    this.media = {
      audioBlob: null, audioName: '', audioBuffer: null, audioDuration: 0, audioPeaks: null, audioSpectrum: null,
      backgroundBlob: null, backgroundName: '', backgroundImage: null, backgroundUrl: null,
      backgroundWidth: 0, backgroundHeight: 0,
      noteSkinBlob: null, noteSkinName: '', noteSkin: null,
    };
    this.audioContext = null;
    this.audioSource = null;
    this.audioToken = 0;
    this.clock = null;

    this.history = { undo: [], redo: [], limit: MAX_UNDO };
    this.clipboard = { notes: [], events: [], anchorBeat: 0 };
    this.inspectorTab = 'properties';
    this.projectPanelTab = 'project';
    this.projectSearch = '';
    this.graphOpen = false;
    this.diagnostics = null;

    this.booting = true;
    this.ready = false;
    this.dirty = false;
    this.saveStatus = 'saved';
    this.revision = 0;
    this.mediaDirty = false;
    this.autosaveTimer = null;
    this.viewTimer = null;
    this.modal = null;
    this.menu = null;
    this.easingPopover = null;
    this.frameHandle = null;
    this.frameCount = 0;
    this.fpsAt = performance.now();
    this.lastTimeUi = '';
    this._minimized = null;
    this._resizeDrag = null;
    this._needs = { viewer: true, timeline: true, graph: true };
    this._suppressBootDraw = false;
    this._timelineHeightBeforeGraph = null;

    this.applyTheme(this.prefs.theme);
    this.hydrateIcons(document);
    this.buildToolbar();
    this.buildMenus();

    this.viewer = new Viewer(this.els.viewerCanvas, this);
    this.timeline = new TimelineView({
      canvas: this.els.trackCanvas, ruler: this.els.rulerCanvas,
      scrollContainer: this.els.trackScroll, scrollbar: this.els.timelineHScroll,
      thumb: this.els.timelineHThumb, audioCanvas: this.els.audioTrackCanvas, app: this,
    });
    this.graph = new GraphEditor(this.els.graphCanvas, this);
    this.graphCanvas = this.els.graphCanvas;

    this.bindUI();
    this.inspector = new Inspector(this.els.inspectorBody, this);
    this.applyLayout();
    this.applyViewSettings();

    this.runFrame = this.runFrame.bind(this);
    this.renderAll();
    this.updateTransportUI();
  }

  collectElements() {
    return {
      app: $id('app'),
      menuBar: $id('menuBar'),
      docTitle: $id('docTitle'),
      saveBadge: $id('saveBadge'),
      btnLibrary: $id('btnLibrary'),
      btnPrefs: $id('btnPrefs'),
      toolbar: $id('toolbar'),
      workspace: $id('workspace'),
      projectPanel: $id('projectPanel'),
      projectBody: $id('projectBody'),
      btnNewProject: $id('btnNewProject'),
      viewerPanel: $id('viewerPanel'),
      inspectorPanel: $id('inspectorPanel'),
      inspectorBody: $id('inspectorBody'),
      inspectorTabs: $id('inspectorPanel')?.querySelector('.inspector-tabs'),
      diagBadge: $id('diagBadge'),
      modeEditBtn: $id('modeEditBtn'),
      modePreviewBtn: $id('modePreviewBtn'),
      viewerTabName: $id('viewerTabName'),
      btnHome: $id('btnHome'),
      btnPrevFrame: $id('btnPrevFrame'),
      btnPlay: $id('btnPlay'),
      btnNextFrame: $id('btnNextFrame'),
      btnEnd: $id('btnEnd'),
      btnLoop: $id('btnLoop'),
      timecode: $id('timecode'),
      beatLabel: $id('beatLabel'),
      bpmLabel: $id('bpmLabel'),
      rateSelect: $id('rateSelect'),
      btnZoomOut: $id('btnZoomOut'),
      btnZoomFit: $id('btnZoomFit'),
      btnZoomIn: $id('btnZoomIn'),
      viewerWrap: $id('viewerWrap'),
      viewerCanvas: $id('viewerCanvas'),
      stageModeLabel: $id('stageModeLabel'),
      stageCorner: document.querySelector('.stage-corner-tl'),
      aspectLabel: $id('aspectLabel'),
      viewerHint: $id('viewerHint'),
      viewerSelection: $id('viewerSelection'),
      viewToggles: [...document.querySelectorAll('[data-view-toggle]')],
      timelinePanel: $id('timelinePanel'),
      timelineTabName: $id('timelineTabName'),
      btnAddKeyframe: $id('btnAddKeyframe'),
      btnSplitEvent: $id('btnSplitEvent'),
      btnGraphToggle: $id('btnGraphToggle'),
      snapSelect: $id('snapSelect'),
      btnTimelineZoomOut: $id('btnTimelineZoomOut'),
      btnTimelineFit: $id('btnTimelineFit'),
      btnTimelineZoomIn: $id('btnTimelineZoomIn'),
      btnCollapseAll: $id('btnCollapseAll'),
      trackListScroll: $id('trackListScroll'),
      trackList: $id('trackList'),
      rulerCanvas: $id('rulerCanvas'),
      trackScroll: $id('trackScroll'),
      trackCanvas: $id('trackCanvas'),
      timelineHScroll: $id('timelineHScroll'),
      timelineHThumb: $id('timelineHThumb'),
      audioTrackCanvas: $id('audioTrackCanvas'),
      audioTrackName: $id('audioTrackName'),
      audioModeButtons: [...document.querySelectorAll('[data-timeline-audio-mode]')],
      trackListHead: $id('trackListHead'),
      trackListHeadTitle: $id('trackListHeadTitle'),
      trackListHeadType: $id('trackListHeadType'),
      btnTimelineFocusBack: $id('btnTimelineFocusBack'),
      graphEditor: $id('graphEditor'),
      graphInfo: $id('graphInfo'),
      graphCanvas: $id('graphCanvas'),
      graphActions: [...document.querySelectorAll('[data-graph-action]')],
      saveState: $id('saveState'),
      statusSelection: $id('statusSelection'),
      statusHint: $id('statusHint'),
      statusAudio: $id('statusAudio'),
      statusFps: $id('statusFps'),
      statusVersion: $id('statusVersion'),
      resizeLeft: $id('resizeLeft'),
      resizeRight: $id('resizeRight'),
      resizeTimeline: $id('resizeTimeline'),
      toastRoot: $id('toastRoot'),
      modalRoot: $id('modalRoot'),
      easingRoot: $id('easingRoot'),
      loadingOverlay: $id('loadingOverlay'),
      loadingTitle: document.querySelector('.loading-title'),
      loadingSub: $id('loadingSub'),
      fileImport: $id('fileImport'),
      fileAudio: $id('fileAudio'),
      fileBackground: $id('fileBackground'),
      fileNoteSkin: $id('fileNoteSkin'),
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Boot and project lifecycle                                             */
  /* ---------------------------------------------------------------------- */

  async boot() {
    try {
      this.showBusy('正在启动 BPE', '读取项目库…');
      await store.openDatabase();
      this.projects = await store.listProjects();
      if (!this.projects.length) {
        this.showBusy('正在准备演示谱面', '生成音乐、曲绘与项目…');
        await this.seedDemo();
        this.projects = await store.listProjects();
      }
      if (!this.projects.length) throw new Error('项目库为空，无法创建演示谱面');
      const last = localStorage.getItem(LAST_PROJECT_KEY);
      const record = this.projects.find(entry => entry.id === last) ?? this.projects[0];
      await this.openProject(record.id, { initial: true, manageBusy: false });
      this.booting = false;
      this.ready = true;
      this.els.app.classList.remove('is-booting');
      this.hideBusy();
      this.startFrameLoop();
      this.toast('已打开谱面。空格播放，Q/W/E/R 放置 Tap/Drag/Flick/Hold。', 'info', 3600);
    } catch (error) {
      this.fatal(error);
    }
  }

  fatal(error) {
    console.error(error);
    this.showBusy('启动失败', error?.message ? String(error.message) : '请查看开发者工具中的错误信息');
    this.els.loadingTitle.textContent = 'BPE 启动失败';
    this.els.loadingSub.textContent = error?.message ? String(error.message) : '请查看开发者工具中的错误信息';
    this.els.app.classList.remove('is-booting');
    this.els.loadingOverlay.classList.remove('is-hidden');
    this.els.loadingOverlay.style.pointerEvents = 'auto';
  }

  showBusy(title = '请稍候', subtitle = '') {
    this.els.loadingOverlay.classList.remove('is-hidden');
    if (this.els.loadingTitle) this.els.loadingTitle.textContent = title;
    if (this.els.loadingSub) this.els.loadingSub.textContent = subtitle;
  }

  hideBusy() {
    this.els.loadingOverlay.classList.add('is-hidden');
  }

  async seedDemo() {
    const chart = normalizeChart(createDemoChart());
    const id = this.projects.some(project => project.id === 'demo-starlight') ? uid('prj') : 'demo-starlight';
    let audioBlob = null;
    let coverBlob = null;
    let thumbnail = null;
    try {
      const response = await fetch(`./assets/demo/${DEMO_AUDIO_FILE}`);
      if (response.ok) audioBlob = await response.blob();
    } catch (error) {
      console.warn('[bpe] demo audio fetch failed', error);
    }
    try {
      const response = await fetch(`./assets/demo/${DEMO_COVER_FILE}`);
      if (response.ok) {
        coverBlob = await response.blob();
        const image = await this.loadImageBlob(coverBlob);
        thumbnail = this.makeThumbnail(image);
      }
    } catch (error) {
      console.warn('[bpe] demo cover fetch failed', error);
    }
    const now = Date.now();
    const record = {
      id, name: chart.META.name, chart, createdAt: now, updatedAt: now,
      thumbnail, audioName: audioBlob ? DEMO_AUDIO_FILE : '', audioDuration: audioBlob ? DEMO_DURATION : 0,
      backgroundName: coverBlob ? DEMO_COVER_FILE : '', duration: DEMO_DURATION,
      lastTime: DEMO_INITIAL_TIME, workArea: { start: 0, end: DEMO_DURATION },
      stats: chartStats(chart),
    };
    try {
      await store.putProject(record);
      if (audioBlob || coverBlob) await store.putMedia({ id, audioBlob, backgroundBlob: coverBlob });
    } catch (error) {
      console.warn('[bpe] could not persist demo project', error);
    }
    if (!this.projects.some(project => project.id === id)) this.projects.push(record);
    localStorage.setItem('bpe.seeded.v1', '1');
    return id;
  }

  async openDemo() {
    const existing = this.projects.find(project => project.id === 'demo-starlight');
    if (existing) {
      await this.openProject(existing.id);
      return;
    }
    const id = await this.seedDemo();
    this.projects = await store.listProjects();
    await this.openProject(id);
  }

  async openProject(id, { initial = false, manageBusy = true } = {}) {
    if (!initial && this.projectId) {
      const saved = await this.saveCurrent({ auto: false, media: true, silent: true });
      if (!saved) {
        const proceed = await this.confirmDialog({
          title: '当前谱面尚未保存', message: '保存失败或尚未完成。仍要切换到另一个项目吗？',
          confirmLabel: '仍然打开',
        });
        if (!proceed) return;
      }
    }
    if (manageBusy) this.showBusy('正在载入项目', '读取谱面与素材…');
    this.pause();
    if (this.graphOpen) this.graphOpen = false;
    this.restoreGraphHeight();
    let loaded = false;
    try {
      const record = await store.getProject(id);
      if (!record) throw new Error('项目不存在或已被删除');
      this.stopAudioSource();
      const mediaRecord = await store.getMedia(id);
      this.project = record;
      this.projectId = id;
      this.chart = normalizeChart(record.chart);
      this.baseDuration = Number(record.duration) > 0 ? Number(record.duration) : 30;
      this.tempo = new TempoMap(this.chart.BPMList);
      this.scene = new SceneRuntime();
      this.scene.compile(this.chart, this.tempo, { force: true });

      this.media = {
        audioBlob: mediaRecord?.audioBlob ?? null, audioName: record.audioName || '',
        audioBuffer: null, audioDuration: Number(record.audioDuration) || 0, audioPeaks: null, audioSpectrum: null,
        backgroundBlob: mediaRecord?.backgroundBlob ?? null, backgroundName: record.backgroundName || '',
        backgroundImage: null, backgroundUrl: null, backgroundWidth: 0, backgroundHeight: 0,
        noteSkinBlob: mediaRecord?.noteSkinBlob ?? null, noteSkinName: record.noteSkinName || '', noteSkin: null,
      };

      this.selection = { kind: 'none', lineId: null, noteIds: new Set(), eventIds: new Set() };
      this.activeLineId = this.chart.judgeLineList[0]?._id ?? null;
      this.activeProperty = 'moveXEvents';
      this.activeLayers = new Map();
      this.expandedLines = new Set();
      this.timelineFocusLineId = null;
      if (this.activeLineId) {
        this.expandedLines.add(this.activeLineId);
        this.activeLayers.set(this.activeLineId, 0);
        this.selection = { kind: 'line', lineId: this.activeLineId, noteIds: new Set(), eventIds: new Set() };
      }
      this.history = { undo: [], redo: [], limit: MAX_UNDO };
      this.clipboard = { notes: [], events: [], anchorBeat: 0 };
      this.inspectorTab = 'properties';
      this.projectPanelTab = 'project';
      this.projectSearch = '';
      this.graphOpen = false;
      this.previewMode = false;
      this.tool = 'select';
      this.rate = 1;
      this.loop = Boolean(this.prefs.loop);
      this.workArea = { start: 0, end: 30 };
      this.currentTime = 0;
      this.diagnostics = null;
      this.dirty = false;
      this.saveStatus = 'saved';
      this.revision = 0;
      this.mediaDirty = false;

      const savedView = this.loadView(id);
      this.view = {
        viewerZoom: 1, viewerPanX: 0, viewerPanY: 0,
        timelinePxPerSecond: 55, timelineScroll: 0, timelineSnap: '1/4', timelineAudioMode: 'waveform',
        ...(savedView ?? {}),
      };
      if (String(this.view.timelineSnap) !== 'off' && !(snapDivision(this.view.timelineSnap) > 0)) this.view.timelineSnap = '1/4';
      if (!['waveform', 'spectrum'].includes(this.view.timelineAudioMode)) this.view.timelineAudioMode = 'waveform';
      this.view.viewerZoom = clamp(this.view.viewerZoom, 0.25, 8);
      this.view.timelinePxPerSecond = clamp(this.view.timelinePxPerSecond, 8, 500);

      if (this.media.backgroundBlob) {
        try {
          const loadedImage = await this.loadImageBlob(this.media.backgroundBlob);
          this.media.backgroundImage = loadedImage;
          this.media.backgroundWidth = loadedImage.naturalWidth;
          this.media.backgroundHeight = loadedImage.naturalHeight;
        } catch (error) {
          console.warn('[bpe] background decode failed', error);
          this.media.backgroundBlob = null;
        }
      }
      if (this.media.audioBlob) {
        try {
          const buffer = await this.decodeAudioBlob(this.media.audioBlob);
          this.media.audioBuffer = buffer;
          this.media.audioDuration = buffer.duration;
          this.media.audioPeaks = this.computePeaks(buffer);
          try {
            this.media.audioSpectrum = computeSpectrogram(buffer);
          } catch (error) {
            console.warn('[bpe] spectrogram generation failed', error);
            this.media.audioSpectrum = null;
          }
        } catch (error) {
          console.warn('[bpe] audio decode failed', error);
          this.toast('音乐解码失败，仍可编辑谱面，但播放时没有声音。', 'warn', 4200);
        }
      }
      if (this.media.noteSkinBlob) {
        try {
          this.media.noteSkin = await this.loadNoteSkinBlob(this.media.noteSkinBlob, this.media.noteSkinName);
          this.media.noteSkinName = this.media.noteSkin.meta.name;
        } catch (error) {
          console.warn('[bpe] note skin load failed', error);
          this.media.noteSkin = null;
        }
      }

      this.baseDuration = Number(record.duration) > 0 ? Number(record.duration) : 30;
      this.duration = this.computeDuration();
      const storedWork = savedView?.workArea ?? record.workArea;
      if (storedWork && Number.isFinite(storedWork.start) && Number.isFinite(storedWork.end) && storedWork.end > storedWork.start) {
        this.workArea = {
          start: clamp(storedWork.start, 0, Math.max(0, this.duration - 0.05)),
          end: clamp(storedWork.end, storedWork.start + 0.05, this.duration),
        };
      } else {
        this.workArea = { start: 0, end: this.duration };
      }
      const lastTime = Number(record.lastTime);
      this.currentTime = clamp(Number.isFinite(lastTime) ? lastTime : 0, 0, this.duration);

      localStorage.setItem(LAST_PROJECT_KEY, id);
      this.els.graphEditor.hidden = !this.graphOpen;
      this.els.graphEditor.classList.toggle('is-open', this.graphOpen);
      this.scene.compile(this.chart, this.tempo, { force: true });
      this.refreshPinnedFlags();
      this.refreshDiagnostics();
      this.renderAll();
      this.updateTransportUI();
      this.updateInspectorTabs();
      this.updateProjectTabs();
      this.startFrameLoop();
      loaded = true;
    } catch (error) {
      console.error(error);
      this.toast(`无法打开项目：${error.message}`, 'error', 5000);
    } finally {
      if (manageBusy) this.hideBusy();
    }
    if (loaded && !initial) {
      this.toast(`已打开「${this.chart.META.name}」`, 'success', 1700);
    }
    return loaded;
  }

  computeDuration() {
    let chartEnd = 0;
    try {
      chartEnd = chartEndSeconds(this.chart, this.tempo);
    } catch { chartEnd = 0; }
    const offset = Number(this.chart.META?.offset ?? 0) / 1000;
    const audioEnd = this.media.audioBuffer || this.media.audioDuration
      ? Math.max(0, this.media.audioDuration - offset)
      : 0;
    return Math.max(1, Number(this.baseDuration) || 30, chartEnd, audioEnd);
  }

  updateDuration() {
    const old = this.duration;
    const next = this.computeDuration();
    if (Math.abs(next - old) < 1e-7) {
      this.clampTimelineAfterChange();
      return next;
    }
    const followedWhole = Math.abs(this.workArea.end - old) < 0.12;
    this.duration = next;
    if (followedWhole) {
      this.workArea.end = next;
    } else {
      this.workArea.end = Math.min(this.workArea.end, next);
    }
    this.workArea.start = clamp(this.workArea.start, 0, Math.max(0, next - 0.05));
    this.workArea.end = clamp(this.workArea.end, this.workArea.start + 0.05, next);
    this.currentTime = clamp(this.currentTime, 0, next);
    this.clampTimelineAfterChange();
    return next;
  }

  clampTimelineAfterChange() {
    this.currentTime = clamp(this.currentTime, 0, this.duration);
    this.workArea.start = clamp(this.workArea.start, 0, Math.max(0, this.duration - 0.05));
    this.workArea.end = clamp(this.workArea.end, this.workArea.start + 0.05, this.duration);
    if (!this.view) return;
    const visible = Math.max(0.5, (this.els.trackCanvas?.parentElement?.clientWidth || 800) / Math.max(1, this.view.timelinePxPerSecond));
    this.view.timelineScroll = clamp(this.view.timelineScroll, 0, Math.max(0, this.duration - visible));
  }

  /* ---------------------------------------------------------------------- */
  /* Preferences, theme, layout                                             */
  /* ---------------------------------------------------------------------- */

  loadPrefs() {
    const prefs = { ...DEFAULT_PREFS };
    try {
      const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
      if (parsed && typeof parsed === 'object') {
        for (const key of Object.keys(DEFAULT_PREFS)) if (key in parsed) prefs[key] = parsed[key];
      }
    } catch { /* ignore malformed prefs */ }
    if (!THEMES.some(theme => theme.id === prefs.theme)) prefs.theme = 'bae';
    prefs.viewerAspect = [4 / 3, 1.5, 16 / 9].includes(Number(prefs.viewerAspect)) ? Number(prefs.viewerAspect) : 1.5;
    prefs.projectWidth = clamp(prefs.projectWidth, 200, 460);
    prefs.inspectorWidth = clamp(prefs.inspectorWidth, 260, 540);
    prefs.timelineHeight = clamp(prefs.timelineHeight, 220, 700);
    prefs.showProject = Boolean(prefs.showProject);
    prefs.showInspector = Boolean(prefs.showInspector);
    prefs.showTimeline = Boolean(prefs.showTimeline);
    return prefs;
  }

  savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch { /* storage may be unavailable */ }
  }

  setPref(key, value) {
    if (!(key in DEFAULT_PREFS)) return;
    if (key === 'viewerAspect') value = Number(value);
    if (key.endsWith('Width') || key.endsWith('Height')) value = Number(value);
    if (typeof DEFAULT_PREFS[key] === 'boolean') value = Boolean(value);
    this.prefs[key] = value;
    if (key === 'theme') this.applyTheme(value);
    if (key === 'autoSave' && value) this.scheduleAutosave(300);
    if (['showProject', 'showInspector', 'showTimeline', 'projectWidth', 'inspectorWidth', 'timelineHeight'].includes(key)) {
      this.applyLayout();
    }
    if (key === 'showBackground' || key === 'showGrid' || key === 'showLineNumbers' || key === 'showGameUI' || key === 'showHitEffects') {
      this.applyViewSettings();
    }
    if (key === 'viewerAspect') {
      this.els.viewerAspect = this.prefs.viewerAspect;
      this.applyViewSettings();
    }
    if (key === 'loop') {
      this.loop = Boolean(value);
      this.updateTransportUI();
    }
    this.savePrefs();
  }

  applyTheme(id) {
    const theme = THEMES.some(entry => entry.id === id) ? id : 'bae';
    this.prefs.theme = theme;
    this.themeName = theme;
    document.documentElement.dataset.theme = theme;
    this.savePrefs();
    this.invalidateAll();
  }

  applyViewSettings() {
    this.loop = Boolean(this.prefs.loop);
    this.els.rateSelect.value = String(this.rate);
    this.els.snapSelect.value = this.view?.timelineSnap ?? '1/4';
    this.els.viewToggles.forEach(button => {
      const key = {
        background: 'showBackground', grid: 'showGrid',
        lineNumbers: 'showLineNumbers', gameUI: 'showGameUI', hitEffects: 'showHitEffects',
      }[button.dataset.viewToggle];
      if (key) button.classList.toggle('is-on', Boolean(this.prefs[key]));
    });
    this.els.aspectLabel.textContent = this.prefs.viewerAspect === 16 / 9 ? '16:9 舞台'
      : this.prefs.viewerAspect === 4 / 3 ? '4:3 舞台' : '3:2 舞台';
    this.invalidateAll();
  }

  applyLayout() {
    const prefs = this.prefs;
    const projectWidth = prefs.showProject ? prefs.projectWidth : 0;
    const inspectorWidth = prefs.showInspector ? prefs.inspectorWidth : 0;
    const timelineHeight = prefs.showTimeline ? prefs.timelineHeight : 0;
    this.els.workspace.style.gridTemplateColumns = `${projectWidth}px minmax(0, 1fr) ${inspectorWidth}px`;
    this.els.workspace.style.gridTemplateRows = `minmax(0, 1fr) ${timelineHeight}px`;
    this.els.projectPanel.style.display = prefs.showProject ? '' : 'none';
    this.els.inspectorPanel.style.display = prefs.showInspector ? '' : 'none';
    this.els.timelinePanel.style.display = prefs.showTimeline ? '' : 'none';
    this.els.timelinePanel.style.gridColumn = prefs.showInspector ? '1 / 3' : '1 / 4';
    this.els.inspectorPanel.style.gridColumn = '3';
    this.els.inspectorPanel.style.gridRow = '1 / 3';
    this.els.viewerPanel.style.gridColumn = '2';
    this.els.viewerPanel.style.gridRow = '1';
    if (this.els.resizeLeft) this.els.resizeLeft.style.display = prefs.showProject ? '' : 'none';
    if (this.els.resizeRight) this.els.resizeRight.style.display = prefs.showInspector ? '' : 'none';
    if (this.els.resizeTimeline) this.els.resizeTimeline.style.display = prefs.showTimeline ? '' : 'none';
    requestAnimationFrame(() => this.positionResizers());
    this.invalidateAll();
  }

  positionResizers() {
    const workspace = this.els.workspace;
    if (!workspace) return;
    const rect = workspace.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const prefs = this.prefs;
    const padding = 3;
    const gap = 3;
    const timelineHeight = prefs.showTimeline ? prefs.timelineHeight : 0;
    const topRowHeight = rect.height - padding * 2 - (prefs.showTimeline ? timelineHeight + gap : 0);
    const projectWidth = prefs.showProject ? prefs.projectWidth : 0;
    const inspectorWidth = prefs.showInspector ? prefs.inspectorWidth : 0;
    if (this.els.resizeLeft) {
      this.els.resizeLeft.style.left = `${padding + projectWidth}px`;
      this.els.resizeLeft.style.top = `${padding}px`;
      this.els.resizeLeft.style.height = `${topRowHeight}px`;
    }
    if (this.els.resizeRight) {
      this.els.resizeRight.style.right = `${padding + inspectorWidth}px`;
      this.els.resizeRight.style.top = `${padding}px`;
      this.els.resizeRight.style.height = `${topRowHeight}px`;
    }
    if (this.els.resizeTimeline) {
      this.els.resizeTimeline.style.left = `${padding}px`;
      this.els.resizeTimeline.style.right = `${padding + (prefs.showInspector ? inspectorWidth + gap : 0)}px`;
      this.els.resizeTimeline.style.top = `${padding + topRowHeight + gap}px`;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Persistence                                                            */
  /* ---------------------------------------------------------------------- */

  buildProjectRecord() {
    const now = Date.now();
    return {
      id: this.projectId,
      name: this.chart.META.name || '未命名谱面',
      chart: cloneChart(this.chart),
      createdAt: this.project?.createdAt ?? now,
      updatedAt: now,
      thumbnail: this.project?.thumbnail ?? null,
      audioName: this.media.audioName || this.chart.META.song || '',
      audioDuration: this.media.audioDuration || 0,
      backgroundName: this.media.backgroundName || this.chart.META.background || this.chart.META.illustration || '',
      noteSkinName: this.media.noteSkin?.meta?.name || this.media.noteSkinName || '',
      duration: this.baseDuration,
      lastTime: this.currentTime,
      workArea: { start: this.workArea.start, end: this.workArea.end },
      stats: chartStats(this.chart),
    };
  }

  async saveCurrent({ auto = false, media = false, silent = false } = {}) {
    if (!this.projectId || !this.project) return false;
    const startRevision = this.revision;
    if (!auto) this.setSaveStatus('saving');
    try {
      if (media && this.mediaDirty) await this.saveMediaRecord();
      const record = this.buildProjectRecord();
      await store.putProject(record);
      this.project = record;
      const index = this.projects.findIndex(entry => entry.id === record.id);
      if (index >= 0) this.projects[index] = record;
      else this.projects.push(record);
      this.projects.sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));
      if (startRevision === this.revision) {
        this.dirty = false;
        this.setSaveStatus(auto ? 'autosaved' : 'saved');
        if (!silent) this.updateProjectPanel();
      } else {
        this.dirty = true;
        this.setSaveStatus('dirty');
      }
      if (!silent && !auto) this.toast('已保存到项目库', 'success', 1700);
      return true;
    } catch (error) {
      console.error(error);
      this.dirty = true;
      this.setSaveStatus('error');
      if (!silent) this.toast(`保存失败：${error.message}`, 'error', 4200);
      return false;
    }
  }

  async saveMediaRecord() {
    if (!this.projectId) return false;
    try {
      await store.putMedia({
        id: this.projectId,
        audioBlob: this.media.audioBlob,
        backgroundBlob: this.media.backgroundBlob,
        noteSkinBlob: this.media.noteSkinBlob,
      });
      this.mediaDirty = false;
      return true;
    } catch (error) {
      console.warn('[bpe] media save failed', error);
      this.toast(`素材保存失败：${error.message}`, 'error', 4200);
      return false;
    }
  }

  markDirty() {
    this.dirty = true;
    this.revision += 1;
    this.setSaveStatus('dirty');
    this.scheduleAutosave();
  }

  setSaveStatus(status) {
    this.saveStatus = status;
    this.updateSaveUI();
  }

  scheduleAutosave(delay = 1200) {
    if (!this.prefs.autoSave || !this.projectId) return;
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => {
      if (this.dirty) this.saveCurrent({ auto: true, media: false, silent: true });
    }, delay);
  }

  loadView(projectId) {
    try {
      const raw = localStorage.getItem(VIEW_PREFIX + projectId);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  saveViewSoon() {
    if (!this.projectId) return;
    clearTimeout(this.viewTimer);
    this.viewTimer = setTimeout(() => this.saveViewNow(), 220);
  }

  saveViewNow() {
    if (!this.projectId) return;
    try {
      localStorage.setItem(VIEW_PREFIX + this.projectId, JSON.stringify({
        ...this.view,
        workArea: { start: this.workArea.start, end: this.workArea.end },
      }));
    } catch { /* storage quota */ }
  }

  /* ---------------------------------------------------------------------- */
  /* Media helpers                                                          */
  /* ---------------------------------------------------------------------- */

  getAudioContext() {
    if (!this.audioContext) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) throw new Error('当前浏览器不支持 Web Audio，播放功能不可用');
      this.audioContext = new Context();
    }
    return this.audioContext;
  }

  async ensureAudioContext() {
    return this.getAudioContext();
  }

  async decodeAudioBlob(blob) {
    const context = await this.ensureAudioContext();
    const data = await blob.arrayBuffer();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const done = buffer => { if (!settled) { settled = true; resolve(buffer); } };
      const fail = error => { if (!settled) { settled = true; reject(error); } };
      try {
        const result = context.decodeAudioData(data, done, fail);
        if (result?.then) result.then(done, fail);
      } catch (error) { fail(error); }
    });
  }

  computePeaks(buffer) {
    const channels = Math.min(2, buffer.numberOfChannels);
    const block = 384;
    const count = Math.max(1, Math.ceil(buffer.length / block));
    const peaks = new Float32Array(count);
    for (let channelIndex = 0; channelIndex < channels; channelIndex++) {
      const data = buffer.getChannelData(channelIndex);
      for (let index = 0; index < count; index++) {
        const start = index * block;
        const end = Math.min(data.length, start + block);
        let peak = 0;
        for (let cursor = start; cursor < end; cursor++) {
          const magnitude = Math.abs(data[cursor]);
          if (magnitude > peak) peak = magnitude;
        }
        if (peak > peaks[index]) peaks[index] = peak;
      }
    }
    return peaks;
  }

  loadImageBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('图片解码失败'));
      };
      image.src = url;
    });
  }

  async loadNoteSkinBlob(blob, fileName = '') {
    const files = await readZip(await blob.arrayBuffer());
    const parsed = parseNoteSkinArchive(files, fileName);
    const images = {};
    const imageNames = {};
    for (const [key, entry] of Object.entries(parsed.images)) {
      const imageBlob = new Blob([entry.bytes], { type: imageMimeForName(entry.name) });
      images[key] = await this.loadImageBlob(imageBlob);
      imageNames[key] = entry.name;
    }
    const clampAtlas = (atlas, image) => {
      if (!image) return atlas;
      const height = image.naturalHeight || 0;
      const tail = Math.max(0, Math.min(height, Number(atlas?.[0] ?? 0)));
      const head = Math.max(0, Math.min(height - tail, Number(atlas?.[1] ?? 0)));
      return [tail, head];
    };
    const meta = {
      ...parsed.meta,
      holdAtlas: clampAtlas(parsed.meta.holdAtlas, images.hold),
      holdAtlasMH: clampAtlas(parsed.meta.holdAtlasMH, images.holdMh ?? images.hold),
    };
    return { ...parsed, meta, images, imageNames };
  }

  makeThumbnail(image) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 300;
      const context = canvas.getContext('2d');
      const iw = image.naturalWidth || 1;
      const ih = image.naturalHeight || 1;
      const scale = Math.max(canvas.width / iw, canvas.height / ih);
      const sw = canvas.width / scale;
      const sh = canvas.height / scale;
      context.drawImage(image, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.84);
    } catch (error) {
      console.warn('[bpe] thumbnail generation failed', error);
      return null;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Static shell: icons, toolbar, menus                                    */
  /* ---------------------------------------------------------------------- */

  hydrateIcons(root = document) {
    for (const node of root.querySelectorAll('[data-icon]')) {
      const name = node.getAttribute('data-icon');
      const size = Number(node.getAttribute('data-icon-size')) || 16;
      node.innerHTML = icon(name, size);
      node.removeAttribute('data-icon');
      node.removeAttribute('data-icon-size');
      node.classList.add('icon-host');
    }
  }

  buildToolbar() {
    const tools = [
      ['select', 'pointer', '选择', 'V'],
      ['hand', 'hand', '手形', 'H'],
      ['zoom', 'zoom', '缩放', 'Z'],
    ];
    const notes = [
      ['tap', 'tap', 'Tap', 'Q', 1],
      ['drag', 'drag', 'Drag', 'W', 4],
      ['flick', 'flick', 'Flick', 'E', 3],
      ['hold', 'hold', 'Hold', 'R', 2],
    ];
    this.els.toolbar.innerHTML = `
      <div class="tb-group" role="group" aria-label="选择工具">
        ${tools.map(([tool, iconName, label, key]) => `<button type="button" class="tb-btn" data-tool="${tool}" title="${label} (${key})">${icon(iconName, 16)}</button>`).join('')}
      </div>
      <div class="tb-divider"></div>
      <span class="tb-label">音符</span>
      <div class="tb-group" role="group" aria-label="音符工具">
        ${notes.map(([tool, iconName, label, key, type]) => `<button type="button" class="tb-btn tb-note" data-tool="${tool}" style="--note-color:${NOTE_COLORS[type]}" title="放置 ${label} (${key})">${icon(iconName, 16)}<span>${label}</span><span class="tb-shortcut">${key}</span></button>`).join('')}
      </div>
      <div class="tb-divider"></div>
      <button type="button" class="tb-btn" data-action="add-line" title="新建判定线">${icon('plus', 15)}<span>判定线</span></button>
      <button type="button" class="tb-btn" data-action="add-keyframe" title="在播放头新建关键帧 (I)">${icon('diamond', 14)}<span>关键帧</span></button>
      <div class="tb-divider"></div>
      <div class="tb-spacer"></div>
      <button type="button" class="tb-btn" data-action="toggle-preview" id="tbPreview" title="试玩预览 (F5)">${icon('play', 14)}<span>试玩</span></button>
      <button type="button" class="tb-btn" data-action="save" title="保存到项目库 (Ctrl+S)">${icon('save', 15)}<span>保存</span></button>
      <button type="button" class="tb-btn is-accent" data-action="export" title="导出谱面、PEZ 或当前帧">${icon('upload', 14)}<span>导出</span></button>
    `;
  }

  menuItems(kind) {
    const separator = { type: 'separator' };
    const line = this.activeLine();
    const lineCount = this.chart.judgeLineList?.length ?? 0;
    const selectedNotes = this.selection.kind === 'notes' ? this.selection.noteIds.size : 0;
    const selectedEvents = this.selection.kind === 'events' ? this.selection.eventIds.size : 0;
    const selectedLineLocked = Boolean(line?._locked);
    const hasSelection = selectedNotes > 0 || selectedEvents > 0 || (this.selection.kind === 'line' && Boolean(this.selection.lineId));
    switch (kind) {
      case 'file':
        return [
          { label: '新建谱面…', action: 'new-project', shortcut: 'Ctrl+Alt+N' },
          { label: '打开项目库…', action: 'open-library', shortcut: 'Ctrl+O' },
          separator,
          { label: '导入谱面 / PEZ / ZIP…', action: 'import', shortcut: 'Ctrl+I' },
          { label: '导入音乐…', action: 'import-audio' },
          { label: '导入曲绘…', action: 'import-background' },
          { label: '导入音符材质包…', action: 'import-note-skin' },
          { label: '音符材质信息…', action: 'open-note-skin' },
          separator,
          { label: '保存到项目库', action: 'save', shortcut: 'Ctrl+S', disabled: !this.projectId },
          { label: '保存命名版本…', action: 'save-version', shortcut: 'Ctrl+Shift+S', disabled: !this.projectId },
          { label: '版本历史…', action: 'versions', disabled: !this.projectId },
          separator,
          { label: '导出…', action: 'export' },
          separator,
          { label: '打开演示谱面', action: 'open-demo' },
        ];
      case 'edit':
        return [
          { label: '撤销', action: 'undo', shortcut: 'Ctrl+Z', disabled: !this.history.undo.length },
          { label: '重做', action: 'redo', shortcut: 'Ctrl+Shift+Z', disabled: !this.history.redo.length },
          separator,
          { label: '剪切', action: 'cut', shortcut: 'Ctrl+X', disabled: !hasSelection },
          { label: '复制', action: 'copy', shortcut: 'Ctrl+C', disabled: !hasSelection },
          { label: '粘贴', action: 'paste', shortcut: 'Ctrl+V', disabled: !this.clipboard.notes.length && !this.clipboard.events.length },
          { label: '复制一份', action: 'duplicate', shortcut: 'Ctrl+D', disabled: !hasSelection },
          { label: '删除所选物件', action: 'delete-selection', shortcut: 'Delete', disabled: !hasSelection },
          separator,
          { label: '选择当前线全部音符', action: 'select-all-notes' },
          { label: '选择当前层全部关键帧', action: 'select-all-events' },
          separator,
          { label: '首选项…', action: 'preferences', shortcut: 'Ctrl+,' },
        ];
      case 'composition':
        return [
          { label: '合成设置…', action: 'chart-settings', shortcut: 'Ctrl+K' },
          separator,
          { label: '新建判定线', action: 'add-line' },
          { label: '删除当前判定线', action: 'delete-line', disabled: !line || lineCount <= 1 },
          { label: '添加缩放轨道', action: 'add-scale-tracks', disabled: !line },
          separator,
          { label: '试玩预览', action: 'toggle-preview', shortcut: 'F5', checked: this.previewMode },
          { label: '循环工作区', action: 'toggle-loop', checked: this.loop },
          { label: '将播放头设为工作区起点', action: 'workarea-start', shortcut: 'B' },
          { label: '将播放头设为工作区终点', action: 'workarea-end', shortcut: 'N' },
          { label: '重置工作区为整段', action: 'reset-workarea' },
          separator,
          { label: '保存命名版本…', action: 'save-version', disabled: !this.projectId },
        ];
      case 'layer':
        return [
          { label: '新建判定线', action: 'add-line' },
          separator,
          { label: '进入 Tap 放置', action: 'tool-tap', shortcut: 'Q', checked: this.tool === 'tap' },
          { label: '进入 Drag 放置', action: 'tool-drag', shortcut: 'W', checked: this.tool === 'drag' },
          { label: '进入 Flick 放置', action: 'tool-flick', shortcut: 'E', checked: this.tool === 'flick' },
          { label: '进入 Hold 放置', action: 'tool-hold', shortcut: 'R', checked: this.tool === 'hold' },
          separator,
          { label: '在播放头新建关键帧', action: 'add-keyframe', shortcut: 'I', disabled: !line || selectedLineLocked },
          { label: '添加缩放轨道', action: 'add-scale-tracks', disabled: !line || selectedLineLocked },
          { label: '新建事件层', action: 'add-layer', disabled: !line || selectedLineLocked },
          separator,
          { label: line?._visible === false ? '显示当前判定线' : '隐藏当前判定线', action: 'toggle-line-visible', disabled: !line },
          { label: line?._locked ? '解锁当前判定线' : '锁定当前判定线', action: 'toggle-line-lock', disabled: !line },
          { label: line?._pinned ? '取消勾定当前判定线' : '勾定当前判定线（数值全段固定）', action: 'toggle-line-pin', checked: Boolean(line?._pinned), disabled: !line || selectedLineLocked },
          separator,
          { label: '删除当前判定线', action: 'delete-line', disabled: !line || lineCount <= 1 },
        ];
      case 'animation':
        return [
          { label: '在播放头新建关键帧', action: 'add-keyframe', shortcut: 'I', disabled: !line || selectedLineLocked },
          { label: '图表编辑器', action: 'toggle-graph', shortcut: 'Shift+F3', checked: this.graphOpen },
          separator,
          { label: '缓动', action: 'ease-easy', shortcut: 'F9', disabled: selectedEvents === 0 },
          { label: '缓入（慢起）', action: 'ease-in', shortcut: 'Shift+F9', disabled: selectedEvents === 0 },
          { label: '缓出（慢收）', action: 'ease-out', shortcut: 'Ctrl+Shift+F9', disabled: selectedEvents === 0 },
          { label: '转为线性', action: 'event-linear', disabled: selectedEvents === 0 },
          { label: '转为 Bézier', action: 'event-bezier', disabled: selectedEvents === 0 },
          { label: '打开缓动选择器', action: 'open-easing', disabled: selectedEvents !== 1 },
          separator,
          { label: '时间缩放…', action: 'event-scale', disabled: !selectedEvents },
          { label: '时间反转', action: 'event-reverse', disabled: !selectedEvents },
          { label: '在播放头切分事件', action: 'event-split', disabled: selectedEvents === 0 },
          { label: '复制所选关键帧', action: 'duplicate', shortcut: 'Ctrl+D', disabled: selectedEvents === 0 },
          { label: '删除所选关键帧', action: 'event-delete', disabled: selectedEvents === 0 },
        ];
      case 'view':
        return [
          { label: '适合窗口', action: 'fit-view', shortcut: 'Shift+/' },
          { label: '放大视口', action: 'viewer-zoom-in' },
          { label: '缩小视口', action: 'viewer-zoom-out' },
          separator,
          { label: '显示背景', action: 'toggle-background', checked: this.prefs.showBackground },
          { label: '显示网格', action: 'toggle-grid', checked: this.prefs.showGrid },
          { label: '显示判定线线号', action: 'toggle-line-numbers', checked: this.prefs.showLineNumbers },
          { label: '试玩时显示游戏 UI', action: 'toggle-game-ui', checked: this.prefs.showGameUI },
          { label: '显示打击特效', action: 'toggle-hit-effects', checked: this.prefs.showHitEffects },
          separator,
          { label: '试玩模式', action: 'toggle-preview', shortcut: 'F5', checked: this.previewMode },
          separator,
          { label: '时间轴放大', action: 'timeline-zoom-in', shortcut: '=' },
          { label: '时间轴缩小', action: 'timeline-zoom-out', shortcut: '-' },
          { label: '时间轴适应整段', action: 'timeline-fit' },
        ];
      case 'window':
        return [
          { label: '项目面板', action: 'toggle-project-panel', checked: this.prefs.showProject },
          { label: '属性面板', action: 'toggle-inspector', checked: this.prefs.showInspector },
          { label: '时间轴', action: 'toggle-timeline', checked: this.prefs.showTimeline },
          separator,
          { label: '图表编辑器', action: 'toggle-graph', shortcut: 'Shift+F3', checked: this.graphOpen },
          { label: '重置工作区', action: 'reset-layout' },
        ];
      case 'help':
        return [
          { label: '键盘快捷键…', action: 'shortcuts', shortcut: 'F1' },
          { label: '使用说明', action: 'docs' },
          { label: '关于 BPE…', action: 'about' },
        ];
      default:
        return [];
    }
  }

  buildMenus() {
    const defs = [
      ['file', '文件'], ['edit', '编辑'], ['composition', '合成'], ['layer', '图层'],
      ['animation', '动画'], ['view', '视图'], ['window', '窗口'], ['help', '帮助'],
    ];
    this.menuDefs = defs;
    this.els.menuBar.innerHTML = defs.map(([kind, label], index) => `<button type="button" class="menu-root" data-menu="${index}" data-menu-kind="${kind}">${label}</button>`).join('');
    this.els.menuBar.addEventListener('click', event => {
      const button = event.target.closest('.menu-root');
      if (!button) return;
      event.stopPropagation();
      const index = Number(button.dataset.menu);
      if (this.menu?.index === index) this.closeMenu();
      else this.openMenu(index, button);
    });
    this.els.menuBar.addEventListener('pointerenter', event => {
      const button = event.target.closest('.menu-root');
      if (!button || !this.menu) return;
      const index = Number(button.dataset.menu);
      if (this.menu.index !== index) this.openMenu(index, button);
    }, true);
  }

  openMenu(index, anchor) {
    this.closeMenu();
    const kind = this.menuDefs[index][0];
    const items = this.menuItems(kind);
    const popover = document.createElement('div');
    popover.className = 'menu-popover';
    popover.dataset.menu = String(index);
    popover.setAttribute('role', 'menu');
    popover.innerHTML = items.map(item => {
      if (item.type === 'separator') return '<div class="menu-separator" role="separator"></div>';
      const checked = item.checked ? '✓' : '';
      return `<button type="button" class="menu-item ${item.checked ? 'is-checked' : ''}" role="menuitem" data-action="${escapeHtml(item.action)}" ${item.disabled ? 'disabled' : ''}>
        <span class="menu-label"><span class="menu-check">${checked}</span>${escapeHtml(item.label)}</span>
        <span class="menu-shortcut">${escapeHtml(item.shortcut ?? '')}</span>
      </button>`;
    }).join('');
    document.body.append(popover);
    const rect = anchor.getBoundingClientRect();
    popover.style.left = `${Math.max(6, Math.min(window.innerWidth - 240, rect.left))}px`;
    popover.style.top = `${rect.bottom + 4}px`;
    popover.addEventListener('click', event => {
      const button = event.target.closest('.menu-item');
      if (!button || button.disabled) return;
      this.closeMenu();
      this.dispatchAction(button.dataset.action);
    });
    anchor.classList.add('is-open');
    this.menu = { index, popover, anchor };
  }

  closeMenu() {
    if (!this.menu) return;
    this.menu.popover.remove();
    this.menu.anchor.classList.remove('is-open');
    this.menu = null;
  }

  dispatchAction(action, data = {}) {
    Promise.resolve(this.runAction(action, data)).catch(error => this.reportError(error, action));
  }

  reportError(error, context = '') {
    console.error(`[bpe] ${context}`, error);
    this.toast(error?.message ? String(error.message) : '操作失败，请查看控制台', 'error', 3800);
  }

  /* ---------------------------------------------------------------------- */
  /* Event bindings                                                         */
  /* ---------------------------------------------------------------------- */

  bindUI() {
    for (const panel of [this.els.inspectorBody, this.els.trackList]) {
      panel.addEventListener('change', event => {
        const input = event.target;
        if (!input.matches('[data-expression]')) return;
        try {
          input.value = String(calculate(input.value, input.dataset.expression || input.defaultValue));
        } catch (error) {
          event.stopImmediatePropagation();
          input.value = input.defaultValue;
          this.toast(error.message, 'warn', 2500);
        }
      }, true);
      panel.addEventListener('keydown', event => {
        const input = event.target;
        if (!input.matches('[data-expression]') || event.isComposing) return;
        if (event.key === 'Escape') input.value = input.defaultValue;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          input.blur();
        } else if (['ArrowUp', 'ArrowDown'].includes(event.key) && Number.isFinite(Number(input.value))) {
          event.preventDefault();
          const step = Number(input.getAttribute('step') || 1);
          input.value = String(Number((Number(input.value) + (event.key === 'ArrowUp' ? step : -step)).toPrecision(14)));
        }
      });
    }
    const els = this.els;
    els.btnLibrary.addEventListener('click', () => this.dispatchAction('open-library'));
    els.btnPrefs.addEventListener('click', () => this.dispatchAction('preferences'));
    els.btnNewProject.addEventListener('click', () => this.dispatchAction('new-project'));
    els.toolbar.addEventListener('click', event => {
      const toolButton = event.target.closest('[data-tool]');
      if (toolButton) { this.setTool(toolButton.dataset.tool); return; }
      const action = event.target.closest('[data-action]');
      if (action) this.dispatchAction(action.dataset.action, action.dataset);
    });
    els.viewerTabName?.addEventListener('dblclick', () => this.dispatchAction('chart-settings'));

    els.projectPanel.querySelectorAll('[data-project-tab]').forEach(button => {
      button.addEventListener('click', () => {
        this.projectPanelTab = button.dataset.projectTab;
        this.updateProjectTabs();
        this.renderProjectPanel();
      });
    });
    els.projectBody.addEventListener('click', event => {
      const action = event.target.closest('[data-action]');
      if (action) { this.dispatchAction(action.dataset.action, action.dataset); return; }
      const row = event.target.closest('[data-tree-kind]');
      if (row) this.onProjectTreeClick(row);
      const project = event.target.closest('.mini-project[data-project-id]');
      if (project) this.dispatchAction('open-project', { projectId: project.dataset.projectId });
    });
    els.projectBody.addEventListener('dblclick', event => {
      const row = event.target.closest('[data-tree-kind]');
      if (row) this.onProjectTreeDoubleClick(row);
    });
    els.projectBody.addEventListener('input', event => {
      if (event.target.id === 'projectSearchInput') {
        this.projectSearch = event.target.value;
        this.applyProjectFilter();
      }
    });

    els.modeEditBtn.addEventListener('click', () => this.setPreviewMode(false));
    els.modePreviewBtn.addEventListener('click', () => this.setPreviewMode(true));
    els.btnHome.addEventListener('click', () => this.setCurrentTime(0));
    els.btnEnd.addEventListener('click', () => this.setCurrentTime(this.duration));
    els.btnPrevFrame.addEventListener('click', () => this.stepFrames(-1));
    els.btnNextFrame.addEventListener('click', () => this.stepFrames(1));
    els.btnPlay.addEventListener('click', () => this.dispatchAction('play-pause'));
    els.btnLoop.addEventListener('click', () => this.setPref('loop', !this.prefs.loop));
    els.rateSelect.addEventListener('change', () => this.setRate(Number(els.rateSelect.value)));
    els.btnZoomIn.addEventListener('click', () => this.zoomViewer(1.2));
    els.btnZoomOut.addEventListener('click', () => this.zoomViewer(1 / 1.2));
    els.btnZoomFit.addEventListener('click', () => this.fitViewer());
    els.viewToggles.forEach(button => button.addEventListener('click', () => {
      const key = {
        background: 'showBackground', grid: 'showGrid',
        lineNumbers: 'showLineNumbers', gameUI: 'showGameUI', hitEffects: 'showHitEffects',
      }[button.dataset.viewToggle];
      if (key) this.setPref(key, !this.prefs[key]);
    }));

    els.btnAddKeyframe.addEventListener('click', () => this.dispatchAction('add-keyframe'));
    els.btnSplitEvent?.addEventListener('click', () => this.dispatchAction('event-split'));
    els.btnGraphToggle.addEventListener('click', () => this.dispatchAction('toggle-graph'));
    els.snapSelect.addEventListener('change', () => {
      this.view.timelineSnap = els.snapSelect.value;
      this.saveViewSoon();
    });
    els.btnTimelineZoomIn.addEventListener('click', () => this.zoomTimeline(1.25));
    els.btnTimelineZoomOut.addEventListener('click', () => this.zoomTimeline(1 / 1.25));
    els.btnTimelineFit.addEventListener('click', () => this.fitTimeline());
    els.btnCollapseAll.addEventListener('click', () => this.collapseAllLines());
    els.btnTimelineFocusBack?.addEventListener('click', () => this.clearTimelineFocus());
    els.audioModeButtons.forEach(button => button.addEventListener('click', () => {
      this.setTimelineAudioMode(button.dataset.timelineAudioMode);
    }));
    els.graphActions.forEach(button => button.addEventListener('click', () => {
      const action = button.dataset.graphAction;
      this.dispatchAction(action === 'linear' ? 'event-linear' : action === 'ease' ? 'event-easy-ease' : 'event-bezier');
    }));

    els.trackList.addEventListener('click', event => this.onTrackListClick(event));
    els.trackList.addEventListener('change', event => {
      const input = event.target.closest?.('[data-note-field]');
      if (input) this.onTimelineNoteFieldChange(input.dataset.noteId, input.dataset.noteField, input.value);
    });
    const syncFromList = () => { if (els.trackScroll.scrollTop !== els.trackListScroll.scrollTop) els.trackScroll.scrollTop = els.trackListScroll.scrollTop; };
    const syncFromCanvas = () => { if (els.trackListScroll.scrollTop !== els.trackScroll.scrollTop) els.trackListScroll.scrollTop = els.trackScroll.scrollTop; };
    els.trackListScroll.addEventListener('scroll', syncFromList, { passive: true });
    els.trackScroll.addEventListener('scroll', syncFromCanvas, { passive: true });

    els.inspectorTabs.addEventListener('click', event => {
      const tab = event.target.closest('[data-inspector-tab]');
      if (!tab) return;
      this.inspectorTab = tab.dataset.inspectorTab;
      this.updateInspectorTabs();
      if (this.inspectorTab === 'diagnostics') this.refreshDiagnostics();
      this.inspector.render();
    });

    els.fileImport.addEventListener('change', async () => {
      const file = els.fileImport.files?.[0];
      els.fileImport.value = '';
      if (file) await this.handleImportFile(file);
    });
    els.fileAudio.addEventListener('change', async () => {
      const file = els.fileAudio.files?.[0];
      els.fileAudio.value = '';
      if (file) await this.importAudioFile(file);
    });
    els.fileBackground.addEventListener('change', async () => {
      const file = els.fileBackground.files?.[0];
      els.fileBackground.value = '';
      if (file) await this.importBackgroundFile(file);
    });
    els.fileNoteSkin.addEventListener('change', async () => {
      const file = els.fileNoteSkin.files?.[0];
      els.fileNoteSkin.value = '';
      if (file) await this.importNoteSkinFile(file);
    });

    window.addEventListener('keydown', event => this.onKeyDown(event));
    window.addEventListener('pointerdown', event => {
      if (this.menu && !event.target.closest('.menu-popover') && !event.target.closest('.menu-root')) this.closeMenu();
      if (this.easingPopover && !event.target.closest('.easing-popover') && !event.target.closest('[data-action="open-easing"]')) this.closeEasingPicker();
    }, true);
    window.addEventListener('resize', () => {
      this.positionResizers();
      this.invalidateAll();
    });
    window.addEventListener('beforeunload', () => {
      this.saveViewNow();
      this.stopAudioSource();
    });
    window.addEventListener('unhandledrejection', event => {
      console.error('[bpe] unhandled rejection', event.reason);
    });
    this.bindResizers();
  }

  bindResizers() {
    const bind = (element, kind) => {
      if (!element) return;
      element.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        this._resizeDrag = {
          kind, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
          startProjectWidth: this.prefs.projectWidth, startInspectorWidth: this.prefs.inspectorWidth,
          startTimelineHeight: this.prefs.timelineHeight,
        };
        element.classList.add('is-dragging');
        element.setPointerCapture?.(event.pointerId);
      });
      element.addEventListener('pointermove', event => {
        const drag = this._resizeDrag;
        if (!drag || drag.kind !== kind) return;
        const rect = this.els.workspace.getBoundingClientRect();
        if (kind === 'left') {
          const next = clamp(drag.startProjectWidth + (event.clientX - drag.startX), 200, Math.min(460, rect.width - this.prefs.inspectorWidth - 320));
          this.prefs.projectWidth = Math.max(200, next);
        } else if (kind === 'right') {
          const next = clamp(drag.startInspectorWidth - (event.clientX - drag.startX), 260, Math.min(540, rect.width - this.prefs.projectWidth - 320));
          this.prefs.inspectorWidth = Math.max(260, next);
        } else if (kind === 'timeline') {
          const next = clamp(drag.startTimelineHeight - (event.clientY - drag.startY), 220, Math.max(220, rect.height - 240));
          this.prefs.timelineHeight = next;
        }
        this.applyLayout();
      });
      const finish = () => {
        if (this._resizeDrag?.kind === kind) {
          this._resizeDrag = null;
          if (kind === 'timeline') this._timelineHeightBeforeGraph = null;
          element.classList.remove('is-dragging');
          this.savePrefs();
          this.saveViewSoon();
          this.invalidateAll();
        }
      };
      element.addEventListener('pointerup', finish);
      element.addEventListener('pointercancel', finish);
    };
    bind(this.els.resizeLeft, 'left');
    bind(this.els.resizeRight, 'right');
    bind(this.els.resizeTimeline, 'timeline');
  }

  /* ---------------------------------------------------------------------- */
  /* UI state                                                               */
  /* ---------------------------------------------------------------------- */

  invalidateViewer() { this._needs.viewer = true; }
  invalidateTimeline() { this._needs.timeline = true; }
  invalidateGraph() { this._needs.graph = true; }
  invalidateAll() {
    this._needs.viewer = true;
    this._needs.timeline = true;
    this._needs.graph = true;
  }

  updateAllUI() {
    this.updateSaveUI();
    this.updateTimeUI();
    this.updateTransportUI();
    this.updateSelectionUI();
    this.updateAudioUI();
    this.updateInspectorTabs();
    this.updateProjectTabs();
    this.updateViewerFooter();
    this.updateTimelineHeader();
  }

  updateSaveUI() {
    const labels = { saved: '已保存', dirty: '未保存', saving: '保存中…', autosaved: '已自动保存', error: '保存失败' };
    const label = labels[this.saveStatus] ?? '已保存';
    this.els.saveBadge.textContent = label;
    this.els.saveBadge.classList.toggle('is-dirty', this.saveStatus === 'dirty' || this.saveStatus === 'error');
    this.els.saveBadge.classList.toggle('is-saving', this.saveStatus === 'saving');
    this.els.saveState.classList.toggle('is-dirty', this.saveStatus === 'dirty' || this.saveStatus === 'error');
    this.els.saveState.innerHTML = `<span class="status-dot"></span><span>${escapeHtml(label)}</span>`;
    const name = this.chart?.META?.name || '未命名谱面';
    this.els.docTitle.textContent = name;
    document.title = `BPE — ${name}`;
    this.els.viewerTabName.textContent = name;
    this.els.timelineTabName.textContent = name;
  }

  updateTimeUI() {
    if (!this.els.timecode) return;
    const timecode = formatTimecode(this.currentTime);
    if (timecode !== this.lastTimeUi) {
      this.lastTimeUi = timecode;
      this.els.timecode.textContent = timecode;
    }
    try {
      this.els.beatLabel.textContent = `拍 ${formatBeatShort(this.tempo.beat(this.currentTime), 2)}`;
      this.els.bpmLabel.textContent = `${formatNumber(this.tempo.bpmAtSeconds(this.currentTime), 2)} BPM`;
    } catch { /* malformed tempo while importing */ }
    this.inspector?.updateLiveValues();
  }

  updateTransportUI() {
    const playIcon = this.playing ? 'pause' : 'play';
    if (this._playIconState !== playIcon) {
      this._playIconState = playIcon;
      this.els.btnPlay.innerHTML = icon(playIcon, 18);
      this.els.btnPlay.classList.toggle('is-playing', this.playing);
      this.els.btnPlay.setAttribute('title', this.playing ? '暂停 (空格)' : '播放 (空格)');
      this.els.btnPlay.setAttribute('aria-label', this.playing ? '暂停' : '播放');
    }
    this.els.btnLoop.classList.toggle('is-active', Boolean(this.loop));
    this.els.btnLoop.setAttribute('title', this.loop ? '循环工作区：开' : '循环工作区：关');
    this.els.rateSelect.value = String(this.rate);
    this.els.snapSelect.value = this.view.timelineSnap;
    this.els.btnZoomFit.textContent = `${Math.round((this.view.viewerZoom || 1) * 100)}%`;
    const preview = this.previewMode;
    this.els.modeEditBtn.classList.toggle('is-active', !preview);
    this.els.modePreviewBtn.classList.toggle('is-active', preview);
    this.els.stageModeLabel.textContent = preview ? '试玩模式' : this.tool === 'select' ? '编辑视口' : `${this.tool.toUpperCase()} 放置`;
    this.els.stageCorner?.classList.toggle('is-preview', preview);
    this.els.btnGraphToggle.classList.toggle('is-active', this.graphOpen);
    this.els.graphEditor.hidden = !this.graphOpen;
    this.els.btnGraphToggle.setAttribute('aria-pressed', String(this.graphOpen));
    this.els.aspectLabel.textContent = this.prefs.viewerAspect === 16 / 9 ? '16:9 舞台'
      : this.prefs.viewerAspect === 4 / 3 ? '4:3 舞台' : '3:2 舞台';
    this.els.viewToggles.forEach(button => {
      const key = {
        background: 'showBackground', grid: 'showGrid', lineNumbers: 'showLineNumbers',
        gameUI: 'showGameUI', hitEffects: 'showHitEffects',
      }[button.dataset.viewToggle];
      if (key) button.classList.toggle('is-on', Boolean(this.prefs[key]));
    });
    const previewButton = this.els.toolbar.querySelector('#tbPreview');
    if (previewButton) {
      previewButton.classList.toggle('is-active', preview);
      previewButton.innerHTML = `${icon(preview ? 'pointer' : 'play', 14)}<span>${preview ? '返回编辑' : '试玩'}</span>`;
    }
    this.els.graphActions.forEach(button => {
      button.disabled = this.selection.kind !== 'events' || this.selection.eventIds.size === 0;
    });
    this.updateToolUI();
  }

  updateToolUI() {
    if (!this.els.toolbar) return;
    this.els.toolbar.querySelectorAll('[data-tool]').forEach(button => {
      button.classList.toggle('is-active', button.dataset.tool === this.tool);
    });
    if (this.els.viewerCanvas) {
      this.els.viewerCanvas.style.cursor = this.tool === 'hand' ? 'grab'
        : this.tool === 'zoom' ? 'zoom-in'
          : ['tap', 'hold', 'flick', 'drag'].includes(this.tool) ? 'crosshair'
            : 'default';
    }
  }

  updateModeUI() {
    const preview = this.previewMode;
    this.els.modeEditBtn.classList.toggle('is-active', !preview);
    this.els.modePreviewBtn.classList.toggle('is-active', preview);
    this.els.stageModeLabel.textContent = preview ? '试玩模式' : this.tool === 'select' ? '编辑视口' : `${this.tool.toUpperCase()} 放置`;
    this.els.stageCorner?.classList.toggle('is-preview', preview);
    this.updateToolUI();
    this.updateTransportUI();
  }

  selectionLabel() {
    const selection = this.selection;
    if (selection.kind === 'notes' && selection.noteIds.size) return `已选择 ${selection.noteIds.size} 个音符`;
    if (selection.kind === 'events' && selection.eventIds.size) return `已选择 ${selection.eventIds.size} 个关键帧`;
    if (selection.kind === 'line' && selection.lineId) {
      const index = findLineIndexById(this.chart, selection.lineId);
      const line = index >= 0 ? this.chart.judgeLineList[index] : null;
      return line ? `判定线 ${index} · ${line.Name}` : '已选择判定线';
    }
    return '未选择对象';
  }

  updateSelectionUI() {
    const label = this.selectionLabel();
    this.els.statusSelection.textContent = label;
    this.els.viewerSelection.textContent = label;
  }

  updateAudioUI() {
    const duration = this.media.audioBuffer ? this.media.audioDuration : (this.media.audioBlob ? this.media.audioDuration : 0);
    this.els.statusAudio.innerHTML = `<span class="status-dot ${duration ? '' : 'is-quiet'}"></span><span>${duration ? `音频 ${formatNumber(duration, 2)}s` : '无音频'}</span>`;
    const available = Boolean(this.media.audioBuffer);
    const mode = this.view?.timelineAudioMode === 'spectrum' ? 'spectrum' : 'waveform';
    if (this.els.audioTrackName) {
      const label = available
        ? (this.media.audioName || '未命名音频')
        : (this.media.audioName ? `${this.media.audioName}（不可用）` : '未导入音乐');
      this.els.audioTrackName.textContent = label;
      this.els.audioTrackName.title = available
        ? `${label} · ${formatNumber(this.media.audioDuration, 2)} 秒`
        : '通过 文件 → 导入音乐 添加当前项目的音乐';
    }
    for (const button of this.els.audioModeButtons ?? []) {
      const active = button.dataset.timelineAudioMode === mode;
      button.disabled = !available;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  setTimelineAudioMode(mode) {
    if (!['waveform', 'spectrum'].includes(mode)) return;
    if (!this.media.audioBuffer || this.view.timelineAudioMode === mode) return;
    this.view.timelineAudioMode = mode;
    this.updateAudioUI();
    this.invalidateTimeline();
    this.saveViewSoon();
  }

  updateInspectorTabs() {
    if (!this.els.inspectorTabs) return;
    this.els.inspectorTabs.querySelectorAll('[data-inspector-tab]').forEach(button => {
      button.classList.toggle('is-active', button.dataset.inspectorTab === this.inspectorTab);
    });
    const count = this.diagnostics?.length ?? 0;
    this.els.diagBadge.hidden = count === 0;
    this.els.diagBadge.textContent = String(count);
  }

  updateProjectTabs() {
    this.els.projectPanel.querySelectorAll('[data-project-tab]').forEach(button => {
      button.classList.toggle('is-active', button.dataset.projectTab === this.projectPanelTab);
    });
  }

  updateViewerFooter() {
    if (this.els.btnZoomFit) this.els.btnZoomFit.textContent = `${Math.round((this.view.viewerZoom || 1) * 100)}%`;
    if (this.els.statusAudio) this.updateAudioUI();
    this.updateSelectionUI();
  }

  updateTimelineHeader() {
    if (this.els.btnGraphToggle) this.els.btnGraphToggle.classList.toggle('is-active', this.graphOpen);
    if (this.els.graphEditor) this.els.graphEditor.hidden = !this.graphOpen;
    if (this.els.btnSplitEvent) {
      const selectedEvents = this.selection.kind === 'events' ? this.selection.eventIds.size : 0;
      this.els.btnSplitEvent.disabled = selectedEvents === 0;
    }
    const focusIndex = this.timelineFocusLineId ? findLineIndexById(this.chart, this.timelineFocusLineId) : -1;
    const focusedLine = focusIndex >= 0 ? this.chart.judgeLineList[focusIndex] : null;
    if (this.els.btnTimelineFocusBack) {
      this.els.btnTimelineFocusBack.hidden = !focusedLine;
      this.els.btnTimelineFocusBack.title = focusedLine ? `退出「${focusedLine.Name}」的单线时间轴 (Esc)` : '退出单线时间轴';
    }
    if (this.els.trackListHead) this.els.trackListHead.classList.toggle('is-focused', Boolean(focusedLine));
    if (this.els.trackListHeadTitle) this.els.trackListHeadTitle.textContent = focusedLine ? focusedLine.Name : '名称';
    if (this.els.trackListHeadType) this.els.trackListHeadType.textContent = focusedLine ? '单线' : '类型';
    if (this.els.timelineTabName) {
      const baseName = this.chart?.META?.name || '未命名谱面';
      this.els.timelineTabName.textContent = focusedLine ? `${baseName} · ${focusedLine.Name}` : baseName;
    }
  }

  updatePlaybackButtons() {
    const playIcon = this.playing ? 'pause' : 'play';
    if (this._playIconState === playIcon) return;
    this._playIconState = playIcon;
    this.els.btnPlay.innerHTML = icon(playIcon, 18);
    this.els.btnPlay.classList.toggle('is-playing', this.playing);
  }

  /* ---------------------------------------------------------------------- */
  /* Rendering the shell                                                    */
  /* ---------------------------------------------------------------------- */

  renderAll() {
    this.ensureActiveLine();
    this.ensureTimelineFocus();
    this.pruneSelection();
    this.renderProjectPanel();
    this.renderTrackList();
    this.inspector?.render();
    this.refreshDiagnostics();
    this.updateAllUI();
    this.invalidateAll();
  }

  refreshDiagnostics() {
    try {
      this.diagnostics = diagnoseChart(this.chart, {
        tempo: this.tempo,
        audioDuration: this.media.audioDuration > 0 ? this.media.audioDuration : null,
      });
    } catch (error) {
      console.warn('[bpe] diagnostics failed', error);
      this.diagnostics = [];
    }
    this.updateInspectorTabs();
    if (this.inspectorTab === 'diagnostics') this.inspector?.render();
  }

  updateDiagnosticsPanel() {
    this.refreshDiagnostics();
    if (this.inspectorTab === 'diagnostics') this.inspector.render();
  }

  renderProjectPanel() {
    if (!this.els.projectBody) return;
    this.updateProjectTabs();
    this.updateProjectPanel();
  }

  updateProjectPanel() {
    if (!this.project || !this.chart) {
      this.els.projectBody.innerHTML = '<div class="project-empty">正在载入项目…</div>';
      return;
    }
    if (this.projectPanelTab === 'library') {
      this.renderProjectLibraryTab();
      return;
    }
    const stats = chartStats(this.chart);
    const meta = this.chart.META;
    const q = (this.projectSearch ?? '').trim().toLowerCase();
    const audio = this.media.audioBuffer || this.media.audioBlob || this.media.audioName;
    const cover = this.media.backgroundImage || this.media.backgroundName;
    const updated = this.project?.updatedAt ? formatDate(this.project.updatedAt) : '刚刚';
    const heroThumb = this.project?.thumbnail
      ? `<img src="${escapeHtml(this.project.thumbnail)}" alt="">`
      : '<span class="project-cover-mark">BPE</span>';
    const chartSearch = `${meta.name} ${meta.composer} ${meta.charter} ${meta.level} ${meta.song} ${meta.background}`.toLowerCase();
    const audioMeta = this.media.audioBuffer || this.media.audioBlob
      ? `${formatNumber(this.media.audioDuration, 2)} 秒 · 音频`
      : (this.media.audioName ? `音频 · ${this.media.audioName}` : '未导入');
    const backgroundMeta = this.media.backgroundImage
      ? `${this.media.backgroundImage.naturalWidth || this.media.backgroundWidth} × ${this.media.backgroundImage.naturalHeight || this.media.backgroundHeight}`
      : (this.media.backgroundName ? '曲绘' : '未导入');
    const audioSearch = `${this.media.audioName} ${meta.song}`.toLowerCase();
    const backgroundSearch = `${this.media.backgroundName} ${meta.background} ${meta.illustration}`.toLowerCase();
    const noteSkinName = this.media.noteSkin?.meta?.name || this.media.noteSkinName || '';
    const noteSkinSearch = `${noteSkinName} 音符材质 note skin`.toLowerCase();
    const rows = [
      `<div class="tree-group" data-tree-group>
        <div class="tree-group-title">${icon('project', 12)}<span>合成</span><span class="tree-count">${stats.lines} 线</span></div>
        <div class="tree-row is-active ${q && !chartSearch.includes(q) ? 'is-filtered' : ''}" data-tree-kind="chart" data-search="${escapeHtml(chartSearch)}">
          <span class="tree-icon">${icon('graph', 14)}</span><span class="tree-name">${escapeHtml(meta.name || '未命名谱面')}</span><span class="tree-type">谱面</span>
        </div>
      </div>`,
      `<div class="tree-group" data-tree-group>
        <div class="tree-group-title">${icon('folder', 12)}<span>素材</span><span class="tree-count">3</span></div>
        <div class="tree-row is-media ${q && !audioSearch.includes(q) ? 'is-filtered' : ''}" data-tree-kind="audio" data-search="${escapeHtml(audioSearch)}">
          <span class="tree-icon">${icon('music', 14)}</span><span class="tree-name">${escapeHtml(this.media.audioName || meta.song || '未导入音乐')}</span><span class="tree-meta">${escapeHtml(audioMeta)}</span>
        </div>
        <div class="tree-row is-media ${q && !backgroundSearch.includes(q) ? 'is-filtered' : ''}" data-tree-kind="background" data-search="${escapeHtml(backgroundSearch)}">
          <span class="tree-icon">${icon('image', 14)}</span><span class="tree-name">${escapeHtml(this.media.backgroundName || meta.background || meta.illustration || '未导入曲绘')}</span><span class="tree-meta">${escapeHtml(backgroundMeta)}</span>
        </div>
        <div class="tree-row is-media ${q && !noteSkinSearch.includes(q) ? 'is-filtered' : ''}" data-tree-kind="note-skin" data-search="${escapeHtml(noteSkinSearch)}" title="音符材质包">
          <span class="tree-icon">${icon('star', 14)}</span><span class="tree-name">音符材质</span>
          <span class="tree-row-tail"><span class="tree-meta">${escapeHtml(noteSkinName || '未导入')}</span><button type="button" class="tree-action" data-action="import-note-skin" title="导入 Phira / prpr 音符材质 ZIP">${icon('upload', 12)}</button></span>
        </div>
      </div>`,
    ].join('');
    this.els.projectBody.innerHTML = `
      <div class="project-hero">
        <div class="project-cover">${heroThumb}</div>
        <div class="project-hero-info">
          <div class="eyebrow">合成 / COMPOSITION</div>
          <h2 title="${escapeHtml(meta.name)}">${escapeHtml(meta.name || '未命名谱面')}</h2>
          <div class="project-byline">${escapeHtml(meta.composer || '未知曲师')} · ${escapeHtml(meta.charter || '未署名')}</div>
          <div class="project-time">${escapeHtml(updated)} 更新 · ${stats.notes} 音符</div>
        </div>
      </div>
      <div class="project-search">
        <label class="project-search-box">${icon('search', 13)}<input id="projectSearchInput" type="search" placeholder="搜索项目素材…" value="${escapeHtml(this.projectSearch ?? '')}" autocomplete="off"></label>
      </div>
      <div class="project-tree" id="projectTree">${rows}</div>
      <div class="project-footer">
        <button type="button" class="btn btn-quiet" data-action="import-audio" title="导入音乐">${icon('music', 13)} 音乐</button>
        <button type="button" class="btn btn-quiet" data-action="import-background" title="导入曲绘">${icon('image', 13)} 曲绘</button>
        <button type="button" class="btn btn-quiet" data-action="save" title="保存到项目库 (Ctrl+S)">${icon('save', 13)} 保存</button>
      </div>
    `;
    this.applyProjectFilter();
    this.projectSearch = this.projectSearch ?? '';
  }

  applyProjectFilter() {
    const tree = this.els.projectBody.querySelector('#projectTree');
    if (!tree) return;
    const query = (this.projectSearch ?? '').trim().toLowerCase();
    for (const group of tree.querySelectorAll('[data-tree-group]')) {
      let visible = 0;
      for (const row of group.querySelectorAll('.tree-row')) {
        const match = !query || (row.dataset.search || '').includes(query);
        row.style.display = match ? '' : 'none';
        if (match) visible += 1;
      }
      group.style.display = visible ? '' : 'none';
    }
    this.hydrateIcons(tree);
  }

  renderProjectLibraryTab() {
    const projects = [...this.projects].sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));
    const items = projects.map(project => {
      const stats = project.stats ?? chartStats(project.chart);
      const cover = project.thumbnail ? `<img class="mini-project-cover" src="${escapeHtml(project.thumbnail)}" alt="">` : `<span class="mini-project-cover" style="display:grid;place-items:center;background:linear-gradient(135deg,#182446,#35234f);color:rgba(255,255,255,.3);font-size:9px">BPE</span>`;
      return `<div class="mini-project ${project.id === this.projectId ? 'is-active' : ''}" data-project-id="${escapeHtml(project.id)}">
        ${cover}
        <span class="mini-project-text"><span class="mini-project-name">${escapeHtml(project.name || '未命名谱面')}</span><span class="mini-project-meta">${stats.notes} 音符 · ${formatDate(project.updatedAt)}</span></span>
      </div>`;
    }).join('');
    this.els.projectBody.innerHTML = `
      <div class="project-library-list">${items || '<div class="project-empty">项目库为空。新建一个谱面开始创作。</div>'}</div>
      <div class="project-footer">
        <button type="button" class="btn btn-quiet" data-action="new-project">${icon('plus', 13)} 新建</button>
        <button type="button" class="btn btn-quiet" data-action="open-library">${icon('library', 13)} 管理项目库</button>
      </div>
    `;
  }

  onProjectTreeClick(row) {
    const kind = row.dataset.treeKind;
    if (kind === 'chart') {
      this.selectLine(this.activeLineId);
      return;
    }
    if (kind === 'audio' && (this.media.audioBuffer || this.media.audioBlob)) {
      this.toast('双击音频从开头预览。', 'info', 1600);
    } else if (kind === 'background') {
      this.toast('双击曲绘切换背景显示。', 'info', 1600);
    } else if (kind === 'note-skin') {
      this.openNoteSkinModal();
    }
  }

  async onProjectTreeDoubleClick(row) {
    const kind = row.dataset.treeKind;
    if (kind === 'audio') {
      if (!this.media.audioBuffer) { this.dispatchAction('import-audio'); return; }
      this.setCurrentTime(0);
      if (!this.playing) await this.play();
    } else if (kind === 'background') {
      this.setPref('showBackground', !this.prefs.showBackground);
    } else {
      this.selectLine(this.activeLineId);
    }
  }

  async startFrameLoop() {
    if (this.running) return;
    this.running = true;
    this.frameHandle = requestAnimationFrame(this.runFrame);
  }

  runFrame(now) {
    if (!this.running) return;
    this.frameHandle = requestAnimationFrame(this.runFrame);
    if (!this.ready) return;
    if (this.playing) this.advancePlayback(now);
    try {
      if (this._needs.viewer || this.playing) {
        this.viewer.draw();
        this._needs.viewer = false;
      }
      if (this.prefs.showTimeline && (this._needs.timeline || this.playing)) {
        this.timeline.draw();
        this._needs.timeline = false;
      }
      if (this.graphOpen && (this._needs.graph || this.playing)) {
        this.graph.draw();
        this._needs.graph = false;
      }
    } catch (error) {
      console.error('[bpe] draw error', error);
    }
    if (this.playing) this.updateTimeUI();
    this.frameCount += 1;
    if (now - this.fpsAt > 520) {
      const fps = Math.round(this.frameCount * 1000 / (now - this.fpsAt));
      this.frameCount = 0;
      this.fpsAt = now;
      if (this.els.statusFps) this.els.statusFps.textContent = `${fps} fps`;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Selection and chart helpers                                            */
  /* ---------------------------------------------------------------------- */

  activeLine() {
    if (!this.chart) return null;
    const index = findLineIndexById(this.chart, this.activeLineId);
    return index >= 0 ? this.chart.judgeLineList[index] : null;
  }

  ensureActiveLine() {
    if (!this.chart) return;
    if (!Array.isArray(this.chart.judgeLineList) || this.chart.judgeLineList.length === 0) {
      this.activeLineId = null;
      this.activeLayers?.clear?.();
      return;
    }
    if (findLineIndexById(this.chart, this.activeLineId) < 0) this.activeLineId = this.chart.judgeLineList[0]._id;
    for (const line of this.chart.judgeLineList) {
      const layerCount = Math.max(1, line.eventLayers?.length ?? 1);
      const current = this.activeLayers.get(line._id) ?? 0;
      this.activeLayers.set(line._id, clamp(current, 0, layerCount - 1));
      if (this.expandedLines.has(line._id) && layerCount < 1) this.expandedLines.delete(line._id);
    }
    if (!this.expandedLines.has(this.activeLineId)) this.expandedLines.add(this.activeLineId);
    const validProperties = [...BASE_EVENT_TYPES, 'scaleXEvents', 'scaleYEvents'];
    if (!validProperties.includes(this.activeProperty)) this.activeProperty = 'moveXEvents';
  }

  pruneSelection() {
    if (!this.selection) return;
    if (this.selection.kind === 'notes') {
      const valid = new Set();
      for (const id of this.selection.noteIds) if (findNoteById(this.chart, id)) valid.add(id);
      this.selection.noteIds = valid;
      if (!valid.size) {
        this.selection.kind = this.activeLineId ? 'line' : 'none';
        this.selection.lineId = this.activeLineId;
      }
    } else if (this.selection.kind === 'events') {
      const valid = new Set();
      for (const id of this.selection.eventIds) if (findEventById(this.chart, id)) valid.add(id);
      this.selection.eventIds = valid;
      if (!valid.size) {
        this.selection.kind = this.activeLineId ? 'line' : 'none';
        this.selection.lineId = this.activeLineId;
      }
    } else if (this.selection.kind === 'line') {
      if (findLineIndexById(this.chart, this.selection.lineId) < 0) {
        if (this.activeLineId) this.selection.lineId = this.activeLineId;
        else { this.selection.kind = 'none'; this.selection.lineId = null; }
      }
    }
    if (this.selection.kind !== 'notes') this.selection.noteIds?.clear?.();
    if (this.selection.kind !== 'events') this.selection.eventIds?.clear?.();
  }

  selectedLine() {
    if (!this.selection || this.selection.kind !== 'line') return null;
    const lineIndex = findLineIndexById(this.chart, this.selection.lineId);
    if (lineIndex < 0) return null;
    const line = this.chart.judgeLineList[lineIndex];
    return { line, lineIndex, layerIndex: this.activeLayerForLine(line._id) };
  }

  selectedNotes() {
    if (this.selection.kind !== 'notes') return [];
    const refs = [];
    for (const id of this.selection.noteIds) {
      const found = findNoteById(this.chart, id);
      if (found) refs.push(found);
    }
    return refs;
  }

  selectedEvents() {
    if (this.selection.kind !== 'events') return [];
    const refs = [];
    for (const id of this.selection.eventIds) {
      const found = findEventById(this.chart, id);
      if (found) refs.push(found);
    }
    return refs;
  }

  selectedEvent() {
    return this.selectedEvents()[0] ?? null;
  }

  findNote(noteId) {
    return findNoteById(this.chart, noteId);
  }

  findEvent(eventId) {
    return findEventById(this.chart, eventId);
  }

  activeLayerForLine(lineId) {
    const index = findLineIndexById(this.chart, lineId);
    if (index < 0) return 0;
    const line = this.chart.judgeLineList[index];
    const count = Math.max(1, line.eventLayers?.length ?? 1);
    const value = clamp(this.activeLayers.get(lineId) ?? 0, 0, count - 1);
    this.activeLayers.set(lineId, value);
    return value;
  }

  setActiveLayer(lineId, layerIndex) {
    const index = findLineIndexById(this.chart, lineId);
    if (index < 0) return;
    const line = this.chart.judgeLineList[index];
    const count = Math.max(1, line.eventLayers?.length ?? 1);
    this.activeLayers.set(lineId, clamp(Number(layerIndex) || 0, 0, count - 1));
  }

  hasEventsForType(line, type, layerIndex) {
    if (!line) return false;
    if (type === 'scaleXEvents' || type === 'scaleYEvents') return (line.extended?.[type]?.length ?? 0) > 0;
    return (line.eventLayers?.[layerIndex]?.[type]?.length ?? 0) > 0;
  }

  linePreviewValues(lineId) {
    const index = findLineIndexById(this.chart, lineId);
    if (index < 0 || !this.scene?.lines?.[index]) return {};
    const runtime = this.scene.lines[index];
    try {
      const state = runtime.state(this.currentTime);
      return {
        moveXEvents: formatNumber(state.x, 1),
        moveYEvents: formatNumber(state.y, 1),
        rotateEvents: formatNumber(state.rotation, 1),
        alphaEvents: String(Math.round(state.alpha)),
        speedEvents: formatNumber(runtime.speedAt(this.currentTime), 1),
        scaleXEvents: formatNumber(state.scaleX, 2),
        scaleYEvents: formatNumber(state.scaleY, 2),
      };
    } catch {
      return {};
    }
  }

  lineBeatAtTime(line, time) {
    const factor = Number(line?.bpmfactor ?? 1) || 1;
    return this.tempo.beat(time / factor);
  }

  lineTimeAtBeat(line, beat) {
    const factor = Number(line?.bpmfactor ?? 1) || 1;
    return this.tempo.seconds(beat, factor);
  }

  snapDivision() {
    return snapDivision(this.view?.timelineSnap);
  }

  snapLocalBeat(line, beat) {
    const division = this.snapDivision();
    if (!division) return beat;
    return Math.round(beat / division) * division;
  }

  snapTime(time) {
    const division = this.snapDivision();
    if (!division) return time;
    try {
      return this.tempo.seconds(Math.round(this.tempo.beat(time) / division) * division);
    } catch {
      return time;
    }
  }

  assertEditableLine(lineId) {
    const index = findLineIndexById(this.chart, lineId);
    if (index < 0) { this.toast('找不到判定线', 'error', 2200); return null; }
    const line = this.chart.judgeLineList[index];
    if (line._locked) {
      this.toast('判定线已锁定，请先在时间轴或属性面板中解锁。', 'warn', 2600);
      return null;
    }
    return line;
  }

  ensureTimelineFocus() {
    if (!this.timelineFocusLineId) return;
    if (findLineIndexById(this.chart, this.timelineFocusLineId) < 0) {
      this.timelineFocusLineId = null;
      return;
    }
    // The focused timeline follows normal selection changes so the visible
    // rows never point at a different line than the active inspector.
    if (this.activeLineId && findLineIndexById(this.chart, this.activeLineId) >= 0) {
      this.timelineFocusLineId = this.activeLineId;
    }
    this.expandedLines.add(this.timelineFocusLineId);
  }

  focusLineTimeline(lineId) {
    if (findLineIndexById(this.chart, lineId) < 0) return;
    this.selectLine(lineId, { focusTimeline: true });
  }

  clearTimelineFocus() {
    if (!this.timelineFocusLineId) return;
    this.timelineFocusLineId = null;
    this.renderTrackList();
    this.updateTimelineHeader();
    this.invalidateAll();
  }

  selectLine(lineId, { preserveNotes = false, preserveEvents = false, focusTimeline = false } = {}) {
    const index = findLineIndexById(this.chart, lineId);
    if (index < 0) return;
    const focusChanged = focusTimeline && this.timelineFocusLineId !== lineId;
    if (focusTimeline) {
      this.timelineFocusLineId = lineId;
      this.expandedLines.add(lineId);
      if (focusChanged) {
        if (this.els.trackScroll) this.els.trackScroll.scrollTop = 0;
        if (this.els.trackListScroll) this.els.trackListScroll.scrollTop = 0;
      }
    }
    this.activeLineId = lineId;
    this.activeLayers.set(lineId, this.activeLayers.get(lineId) ?? 0);
    this.selection.kind = 'line';
    this.selection.lineId = lineId;
    if (!preserveNotes) this.selection.noteIds.clear();
    if (!preserveEvents) this.selection.eventIds.clear();
    this.afterSelectionChange();
  }

  selectNote(noteId, { toggle = false, lineId = null } = {}) {
    const found = findNoteById(this.chart, noteId);
    if (!found) return;
    const targetLine = found.line._id;
    this.activeLineId = lineId ?? targetLine;
    if (toggle && this.selection.kind === 'notes') {
      if (this.selection.noteIds.has(noteId)) this.selection.noteIds.delete(noteId);
      else this.selection.noteIds.add(noteId);
      if (!this.selection.noteIds.size) {
        this.selection.kind = 'line';
        this.selection.lineId = this.activeLineId;
      }
    } else {
      this.selection.kind = 'notes';
      this.selection.noteIds = new Set([noteId]);
      this.selection.eventIds.clear();
    }
    this.selection.lineId = this.activeLineId;
    if (this.selection.kind !== 'events') this.selection.eventIds.clear();
    this.afterSelectionChange();
  }

  selectNotes(ids, { additive = false } = {}) {
    const valid = new Set();
    for (const id of ids) {
      const found = findNoteById(this.chart, id);
      if (found) valid.add(id);
    }
    if (additive && this.selection.kind === 'notes') {
      for (const id of valid) this.selection.noteIds.add(id);
    } else {
      this.selection.noteIds = valid;
    }
    this.selection.kind = this.selection.noteIds.size ? 'notes' : (this.activeLineId ? 'line' : 'none');
    if (this.selection.kind === 'notes') {
      const first = this.selectedNotes()[0];
      if (first) this.activeLineId = first.line._id;
    }
    this.selection.lineId = this.activeLineId;
    this.selection.eventIds.clear();
    this.afterSelectionChange();
  }

  selectEvent(eventId, { toggle = false, lineId = null, type = null, layerIndex = null } = {}) {
    const found = findEventById(this.chart, eventId);
    if (!found) return;
    this.activeLineId = lineId ?? found.line._id;
    if (toggle && this.selection.kind === 'events') {
      if (this.selection.eventIds.has(eventId)) this.selection.eventIds.delete(eventId);
      else this.selection.eventIds.add(eventId);
      if (!this.selection.eventIds.size) {
        this.selection.kind = 'line';
        this.selection.lineId = this.activeLineId;
      }
    } else {
      this.selection.kind = 'events';
      this.selection.eventIds = new Set([eventId]);
    }
    if (type) this.activeProperty = type;
    else this.activeProperty = found.type;
    if (found.layerIndex >= 0) this.activeLayers.set(found.line._id, found.layerIndex);
    this.selection.lineId = this.activeLineId;
    this.selection.noteIds.clear();
    this.afterSelectionChange();
  }

  clearSelection({ keepActiveLine = true } = {}) {
    this.selection.kind = 'none';
    this.selection.lineId = keepActiveLine ? this.activeLineId : null;
    this.selection.noteIds.clear();
    this.selection.eventIds.clear();
    this.afterSelectionChange();
  }

  focusTrack(lineId, type, layerIndex) {
    if (findLineIndexById(this.chart, lineId) < 0) return;
    this.activeLineId = lineId;
    this.activeProperty = type;
    if (Number(layerIndex) >= 0) this.activeLayers.set(lineId, Number(layerIndex));
    this.selection.kind = 'line';
    this.selection.lineId = lineId;
    this.selection.noteIds.clear();
    this.selection.eventIds.clear();
    this.afterSelectionChange();
  }

  afterSelectionChange() {
    this.ensureActiveLine();
    this.ensureTimelineFocus();
    this.pruneSelection();
    this.renderTrackList();
    this.inspector?.render();
    this.updateSelectionUI();
    this.updateTransportUI();
    this.updateTimelineHeader();
    this.invalidateAll();
  }

  getTimelineRows() {
    const rows = [];
    if (!this.chart || !this.tempo) return rows;
    const focusValid = this.timelineFocusLineId && findLineIndexById(this.chart, this.timelineFocusLineId) >= 0;
    const timelineTypes = [...BASE_EVENT_TYPES, 'scaleXEvents', 'scaleYEvents'];
    for (const [lineIndex, line] of (this.chart.judgeLineList ?? []).entries()) {
      const lineId = line._id;
      if (focusValid && lineId !== this.timelineFocusLineId) continue;
      const layerIndex = this.activeLayerForLine(lineId);
      const expanded = focusValid && lineId === this.timelineFocusLineId ? true : this.expandedLines.has(lineId);
      const factor = Number(line.bpmfactor ?? 1) || 1;
      const secondsFor = event => {
        try {
          return this.tempo.seconds(event.startTime, factor);
        } catch { return 0; }
      };
      const endSecondsFor = event => {
        try {
          return this.tempo.seconds(event.endTime, factor);
        } catch { return 0; }
      };
      let summaryEvents = [];
      if (!expanded) {
        for (const type of timelineTypes) {
          const events = getEventTrack(line, type, layerIndex);
          for (const event of events) summaryEvents.push({ type, startSeconds: secondsFor(event), endSeconds: endSecondsFor(event) });
        }
        summaryEvents.sort((a, b) => a.startSeconds - b.startSeconds);
      }
      rows.push({ kind: 'line', line, lineIndex, lineId, expanded, layerIndex, summaryEvents });
      if (!expanded) continue;
      const noteEntries = (line.notes ?? []).map(note => {
        let startSeconds = 0;
        let endSeconds = 0;
        try {
          startSeconds = this.tempo.seconds(note.startTime, factor);
          endSeconds = this.tempo.seconds(note.endTime, factor);
        } catch { /* keep zeros */ }
        return { raw: note, startSeconds, endSeconds };
      }).sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds || Number(a.raw.positionX ?? 0) - Number(b.raw.positionX ?? 0));
      // Notes that sound together (or whose Hold bodies overlap) are laid out
      // on separate tracks. Sequential notes keep sharing the first track.
      const laneBounds = [];
      const lanes = [];
      for (const entry of noteEntries) {
        // A tap occupies its instant, so two taps at the same beat must not
        // share a lane. Holds may hand over to a following note at their end.
        const occupiedUntil = Math.max(entry.endSeconds, entry.startSeconds + 1e-6);
        let laneIndex = laneBounds.findIndex(end => end <= entry.startSeconds + 1e-9);
        if (laneIndex < 0) {
          laneIndex = laneBounds.length;
          laneBounds.push(occupiedUntil);
          lanes.push([]);
        } else {
          laneBounds[laneIndex] = occupiedUntil;
        }
        lanes[laneIndex].push(entry);
      }
      if (!lanes.length) lanes.push([]);
      const selectedNoteId = this.selection.kind === 'notes' && this.selection.noteIds.size === 1
        ? [...this.selection.noteIds][0]
        : null;
      for (const [laneIndex, laneNotes] of lanes.entries()) {
        rows.push({
          kind: 'notes', line, lineIndex, lineId, layerIndex, notes: laneNotes,
          laneIndex, laneCount: lanes.length,
        });
        const selectedEntry = selectedNoteId ? laneNotes.find(entry => entry.raw._id === selectedNoteId) : null;
        if (!selectedEntry) continue;
        for (const field of NOTE_TIMELINE_FIELDS) {
          rows.push({
            kind: 'noteProperty', line, lineIndex, lineId, layerIndex,
            note: selectedEntry, field, laneIndex, laneCount: lanes.length,
          });
        }
      }
      const types = [...BASE_EVENT_TYPES];
      for (const type of ['scaleXEvents', 'scaleYEvents']) {
        if ((line.extended?.[type]?.length ?? 0) > 0) types.push(type);
      }
      for (const type of types) {
        const extended = type === 'scaleXEvents' || type === 'scaleYEvents';
        const entries = getEventTrack(line, type, layerIndex).map(event => ({
          event, startSeconds: secondsFor(event), endSeconds: endSecondsFor(event),
        })).sort((a, b) => a.startSeconds - b.startSeconds);
        rows.push({
          kind: 'property', line, lineIndex, lineId, type, layerIndex: extended ? -1 : layerIndex,
          extended, events: entries,
        });
      }
    }
    return rows;
  }

  renderTrackList() {
    if (!this.els.trackList) return;
    const rows = this.getTimelineRows();
    const colors = EVENT_COLORS;
    this.els.trackList.innerHTML = rows.map(row => {
      if (row.kind === 'line') {
        const selected = this.activeLineId === row.lineId;
        const focused = this.timelineFocusLineId === row.lineId;
        const color = LABEL_COLORS[row.line._label] ?? '#5b8def';
        return `<div class="track-row is-line ${selected ? 'is-selected' : ''}" data-row-kind="line" data-line="${escapeHtml(row.lineId)}">
          <button type="button" class="row-disclosure" title="${focused ? '单线时间轴保持展开' : row.expanded ? '折叠层' : '展开层'}" data-action="toggle-expand" data-line="${escapeHtml(row.lineId)}" ${focused ? 'disabled' : ''}>${icon(row.expanded ? 'chevronDown' : 'chevronRight', 12)}</button>
          <span class="row-color" style="--row-color:${color}"></span>
          <span class="row-index">${row.lineIndex}</span>
          <span class="row-name" title="${escapeHtml(row.line.Name)}">${escapeHtml(row.line.Name)}</span>
          <span class="row-actions">
            <button type="button" class="row-action ${row.line._visible === false ? 'is-off' : 'is-on'}" title="${row.line._visible === false ? '显示判定线' : '隐藏判定线'}" data-action="toggle-line-visible" data-line="${escapeHtml(row.lineId)}">${icon(row.line._visible === false ? 'eyeOff' : 'eye', 13)}</button>
            <button type="button" class="row-action ${row.line._locked ? 'is-off' : 'is-on'}" title="${row.line._locked ? '解锁判定线' : '锁定判定线'}" data-action="toggle-line-lock" data-line="${escapeHtml(row.lineId)}">${icon(row.line._locked ? 'lock' : 'unlock', 13)}</button>
            <button type="button" class="row-action ${row.line._pinned ? 'is-on' : 'is-off'}" title="${row.line._pinned ? '取消勾定' : '勾定（位置/旋转/不透明度/缩放全段保持同一数值）'}" data-action="toggle-line-pin" data-line="${escapeHtml(row.lineId)}">${icon('pin', 13)}</button>
          </span>
        </div>`;
      }
      if (row.kind === 'notes') {
        const laneLabel = row.laneCount > 1 ? `音符 ${row.laneIndex + 1}` : '音符';
        return `<div class="track-row is-note" data-row-kind="notes" data-line="${escapeHtml(row.lineId)}">
          <span class="row-key-dot is-empty"></span>
          <span class="row-name">${icon('note', 12)} ${laneLabel}</span>
          <span class="row-type">${row.notes.length}</span>
        </div>`;
      }
      if (row.kind === 'noteProperty') {
        const note = row.note.raw;
        const value = Number(note[row.field.property] ?? 0);
        return `<div class="track-row is-note-prop" data-row-kind="noteProperty" data-line="${escapeHtml(row.lineId)}" data-note="${escapeHtml(note._id)}" data-field="${row.field.field}">
          <span class="row-key-dot is-empty"></span>
          <span class="row-name">${escapeHtml(row.field.label)}</span>
          <input class="row-value-input mono" type="text" data-expression="${Number.isFinite(value) ? value : 0}" title="支持算式和相对修改，例如 1350/4、+=50" data-note-field="${row.field.field}" data-note-id="${escapeHtml(note._id)}" value="${Number.isFinite(value) ? Number(value.toFixed(row.field.digits)) : 0}" step="${row.field.step}" ${row.field.min !== undefined ? `min="${row.field.min}"` : ''} ${row.field.max !== undefined ? `max="${row.field.max}"` : ''} ${row.line._locked ? 'disabled' : ''} aria-label="${escapeHtml(row.field.label)}">
        </div>`;
      }
      const active = this.activeLineId === row.lineId && this.activeProperty === row.type;
      const color = colors[row.type] ?? '#8fa3d9';
      const count = row.events.length;
      return `<div class="track-row is-property ${active ? 'is-active' : ''}" data-row-kind="property" data-line="${escapeHtml(row.lineId)}" data-type="${row.type}" data-layer="${row.layerIndex}">
        <span class="row-key-dot ${count ? '' : 'is-empty'}" style="${count ? `background:${color}` : ''}"></span>
        <span class="row-name">${escapeHtml(EVENT_LABELS[row.type] ?? row.type)}</span>
        <span class="row-type">${count} 事件</span>
        <button type="button" class="row-action" title="在播放头新建事件" data-action="add-event" data-line="${escapeHtml(row.lineId)}" data-type="${row.type}" data-layer="${row.layerIndex}">${icon('plus', 12)}</button>
      </div>`;
    }).join('');
  }

  onTrackListClick(event) {
    if (event.target.closest?.('input, select, textarea')) return;
    const action = event.target.closest('[data-action]');
    if (action) {
      const kind = action.dataset.action;
      if (kind === 'toggle-expand') {
        const lineId = action.dataset.line;
        if (this.expandedLines.has(lineId)) this.expandedLines.delete(lineId);
        else this.expandedLines.add(lineId);
        this.renderTrackList();
        this.invalidateAll();
        return;
      }
      if (kind === 'add-event') {
        this.addEventAtPlayhead(action.dataset.line, action.dataset.type, Number(action.dataset.layer));
        return;
      }
      this.dispatchAction(kind, action.dataset);
      return;
    }
    const row = event.target.closest('.track-row');
    if (!row) return;
    if (row.dataset.rowKind === 'property') {
      this.focusTrack(row.dataset.line, row.dataset.type, Number(row.dataset.layer));
    } else if (row.dataset.rowKind === 'noteProperty') {
      this.selectNote(row.dataset.note, { lineId: row.dataset.line });
    } else if (row.dataset.rowKind === 'notes') {
      this.selectLine(row.dataset.line);
    } else {
      this.selectLine(row.dataset.line, { focusTimeline: true });
    }
  }

  onTimelineNoteFieldChange(noteId, field, value) {
    const found = findNoteById(this.chart, noteId);
    if (!found) return;
    if (found.line._locked) {
      this.toast('判定线已锁定，无法在时间轴上编辑音符。', 'warn', 2400);
      this.renderTrackList();
      return;
    }
    if (this.selection.kind !== 'notes' || !this.selection.noteIds.has(noteId)) {
      this.selectNote(noteId, { lineId: found.line._id });
    }
    this.changeNoteField(field, value);
  }

  collapseAllLines() {
    this.expandedLines.clear();
    this.renderTrackList();
    this.invalidateAll();
  }

  /* ---------------------------------------------------------------------- */
  /* History and chart-change plumbing                                      */
  /* ---------------------------------------------------------------------- */

  pushUndo(snapshot, label) {
    this.history.undo.push({ label, chart: snapshot });
    if (this.history.undo.length > this.history.limit) this.history.undo.shift();
    this.history.redo.length = 0;
  }

  finishChartChange() {
    this.tempo = new TempoMap(this.chart.BPMList);
    this.scene = new SceneRuntime();
    this.scene.compile(this.chart, this.tempo, { force: true });
    this.updateDuration();
    this.ensureActiveLine();
    this.ensureTimelineFocus();
    this.pruneSelection();
    this.refreshPinnedFlags();
    this.clampTimelineAfterChange();
    this.refreshDiagnostics();
    this.renderProjectPanel();
    this.renderTrackList();
    this.inspector?.render();
    this.updateAllUI();
    this.invalidateAll();
  }

  commit(label, mutate) {
    const before = cloneChart(this.chart);
    const draft = cloneChart(this.chart);
    let result;
    try {
      result = mutate(draft);
    } catch (error) {
      console.warn('[bpe] mutation failed', error);
      this.toast(error?.message ? String(error.message) : '编辑失败', 'error', 3200);
      return { ok: false, error, changed: false };
    }
    const changed = JSON.stringify(before) !== JSON.stringify(draft);
    if (changed) {
      this.chart = draft;
      this.pushUndo(before, label);
      this.markDirty();
      this.history.lastLabel = label;
    }
    this.finishChartChange();
    if (!changed) this.updateSelectionUI();
    if (changed && label) this.setHint(`已应用：${label}`);
    return { ok: true, result, changed };
  }

  undo() {
    const entry = this.history.undo.pop();
    if (!entry) return;
    const current = cloneChart(this.chart);
    this.history.redo.push({ label: entry.label, chart: current });
    this.chart = entry.chart;
    this.markDirty();
    this.history.lastLabel = entry.label;
    this.finishChartChange();
    this.toast(`已撤销：${entry.label}`, 'info', 1600);
  }

  redo() {
    const entry = this.history.redo.pop();
    if (!entry) return;
    const current = cloneChart(this.chart);
    this.history.undo.push({ label: entry.label, chart: current });
    this.chart = entry.chart;
    this.markDirty();
    this.history.lastLabel = entry.label;
    this.finishChartChange();
    this.toast(`已重做：${entry.label}`, 'info', 1600);
  }

  beginChartDrag() {
    return cloneChart(this.chart);
  }

  liveChartChange(lineId) {
    this.tempo = new TempoMap(this.chart.BPMList);
    this.scene.compile(this.chart, this.tempo, { force: true });
    this.updateDuration();
    this.clampTimelineAfterChange();
    this.invalidateAll();
  }

  commitChartDrag(label, before, lineId) {
    const changed = JSON.stringify(before) !== JSON.stringify(this.chart);
    if (changed) {
      this.pushUndo(before, label);
      this.markDirty();
    }
    this.finishChartChange();
    this.history.lastLabel = label;
  }

  cancelChartDrag(before, lineId) {
    this.chart = before;
    this.finishChartChange();
  }

  reopenChartHistoryMeta(chart) {
    const meta = chart?.META;
    if (!meta) return;
    meta.song = this.media.audioName || this.chart.META.song || '';
    meta.background = this.media.backgroundName || this.chart.META.background || '';
    meta.illustration = this.chart.META.illustration || meta.background;
  }

  /* ---------------------------------------------------------------------- */
  /* Playback                                                               */
  /* ---------------------------------------------------------------------- */

  setHint(text) {
    if (!this.els.statusHint) return;
    this.els.statusHint.textContent = text;
    clearTimeout(this._hintTimer);
    this._hintTimer = setTimeout(() => {
      if (this.els.statusHint) this.els.statusHint.textContent = '空格播放 · Q/W/E/R 放置 Tap/Drag/Flick/Hold · Shift+F3 图表编辑器';
    }, 3200);
  }

  setCurrentTime(time, { preservePlayback = false } = {}) {
    const target = clamp(Number(time) || 0, 0, this.duration);
    if (this.playing && !preservePlayback) this.pause();
    this.currentTime = target;
    this._needs.viewer = true;
    this._needs.timeline = true;
    this._needs.graph = true;
    this.updateTimeUI();
    this.inspector?.updateLiveValues();
  }

  async togglePlayback() {
    if (this.playing) this.pause();
    else await this.play();
  }

  async play() {
    if (this.playing) return;
    let start = this.currentTime;
    if (start >= this.workArea.end - 0.005) start = this.workArea.start;
    this.playing = true;
    this.currentTime = clamp(start, 0, this.duration);
    this.startClock(this.currentTime);
    this.updateTransportUI();
    this.updateTimeUI();
    this.invalidateAll();
  }

  pause() {
    if (!this.playing) { this.stopAudioSource(); return; }
    if (this.clock) {
      const time = this.clockTime();
      this.currentTime = clamp(time, 0, this.duration);
    }
    this.playing = false;
    this.clock = null;
    this.stopAudioSource();
    this.updateTransportUI();
    this.updateTimeUI();
    this.invalidateAll();
    this.saveViewSoon();
  }

  clockTime() {
    const clock = this.clock;
    if (!clock) return this.currentTime;
    const elapsed = (performance.now() - clock.startPerf) / 1000;
    return clock.startChart + elapsed * clock.rate;
  }

  stopAudioSource() {
    this.audioToken = (this.audioToken ?? 0) + 1;
    if (!this.audioSource) return;
    const source = this.audioSource;
    this.audioSource = null;
    try { source.onended = null; source.stop(); source.disconnect(); } catch { /* already stopped */ }
  }

  startClock(chartTime) {
    this.stopAudioSource();
    const rate = Number(this.rate) || 1;
    this.clock = { startPerf: performance.now(), startChart: chartTime, rate };
    this.queueAudioStart(chartTime);
  }

  /**
   * Playback uses a performance clock so the transport starts immediately.
   * Audio joins at the matching chart position as soon as the browser allows
   * the AudioContext to resume; it never blocks the visual clock.
   */
  queueAudioStart(chartTime) {
    if (!this.media.audioBuffer) return;
    let context;
    try {
      context = this.getAudioContext();
    } catch (error) {
      console.warn('[bpe] audio context unavailable', error);
      return;
    }
    const token = ++this.audioToken;
    const begin = () => {
      if (token !== this.audioToken || !this.playing) return;
      const current = this.clock
        ? this.clock.startChart + ((performance.now() - this.clock.startPerf) / 1000) * this.clock.rate
        : chartTime;
      this.startAudioSourceAt(current, this.clock?.rate ?? this.rate, token);
    };
    if (context.state === 'running') {
      begin();
    } else {
      context.resume().then(begin).catch(error => {
        console.warn('[bpe] audio context resume failed', error);
        if (this.playing) this.toast('浏览器暂时阻止了音频播放，已使用编辑器时钟继续。', 'warn', 2600);
      });
    }
  }

  startAudioSourceAt(chartTime, rate, token) {
    const buffer = this.media.audioBuffer;
    if (!buffer || token !== this.audioToken || !this.playing) return;
    let context;
    try { context = this.getAudioContext(); } catch { return; }
    const offset = Number(this.chart.META.offset ?? 0) / 1000;
    const audioTime = chartTime + offset;
    if (audioTime >= buffer.duration) return;
    try {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      source.connect(context.destination);
      if (audioTime >= 0) source.start(context.currentTime, audioTime);
      else source.start(context.currentTime + (-audioTime) / rate, 0);
      source.onended = () => { if (this.audioSource === source) this.audioSource = null; };
      this.audioSource = source;
    } catch (error) {
      console.warn('[bpe] could not start audio source', error);
    }
  }

  advancePlayback(now) {
    const clock = this.clock;
    if (!clock) return;
    const elapsed = (now - clock.startPerf) / 1000;
    let time = clock.startChart + elapsed * clock.rate;
    if (time >= this.workArea.end - 1e-6) {
      if (this.loop) {
        this.currentTime = clamp(this.workArea.start, 0, this.duration);
        this.startClock(this.currentTime);
      } else {
        this.currentTime = this.workArea.end;
        this.playing = false;
        this.clock = null;
        this.stopAudioSource();
        this.updateTransportUI();
        this.updateTimeUI();
        this.invalidateAll();
        this.saveViewSoon();
        return;
      }
    } else {
      this.currentTime = clamp(time, 0, this.duration);
    }
    this.updateTimeUI();
  }

  setRate(rate) {
    const next = clamp(Number(rate) || 1, 0.125, 4);
    if (this.playing) {
      const time = clamp(this.clockTime(), 0, this.duration);
      this.rate = next;
      this.currentTime = time;
      this.startClock(time);
    } else {
      this.rate = next;
    }
    if (this.els.rateSelect) this.els.rateSelect.value = String(this.rate);
    this.updateTimeUI();
  }

  stepFrames(direction, { coarse = false } = {}) {
    const step = (coarse ? 10 : 1) / 60;
    this.setCurrentTime(this.currentTime + direction * step);
  }

  setPreviewMode(enabled) {
    const next = Boolean(enabled);
    if (this.previewMode === next) return;
    if (next && this.graphOpen) this.toggleGraph(false);
    this.previewMode = next;
    if (next) this.tool = 'select';
    this.updateModeUI();
    this.updateTransportUI();
    this.clearEasingPicker();
    this.invalidateAll();
  }

  setTool(tool) {
    if (!['select', 'hand', 'zoom', 'tap', 'hold', 'flick', 'drag'].includes(tool)) return;
    if (this.previewMode && tool !== 'select') this.setPreviewMode(false);
    this.tool = tool;
    this.updateToolUI();
    this.updateTransportUI();
  }

  setWorkAreaStart() {
    const value = this.snapTime(this.currentTime);
    this.workArea.start = clamp(value, 0, Math.max(0, this.workArea.end - 0.05));
    this.markDirty();
    this.saveViewSoon();
    this.updateTransportUI();
    this.invalidateTimeline();
  }

  setWorkAreaEnd() {
    const value = this.snapTime(this.currentTime);
    this.workArea.end = clamp(value, this.workArea.start + 0.05, this.duration);
    this.markDirty();
    this.saveViewSoon();
    this.updateTransportUI();
    this.invalidateTimeline();
  }

  resetWorkArea() {
    this.workArea = { start: 0, end: this.duration };
    this.markDirty();
    this.saveViewSoon();
    this.updateTransportUI();
    this.invalidateTimeline();
  }

  zoomViewer(factor) {
    const rect = this.els.viewerCanvas.getBoundingClientRect();
    this.viewer.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  fitViewer() {
    this.view.viewerZoom = 1;
    this.view.viewerPanX = 0;
    this.view.viewerPanY = 0;
    this.invalidateViewer();
    this.updateViewerFooter();
    this.saveViewSoon();
  }

  zoomTimeline(factor) {
    const width = this.els.trackCanvas.parentElement?.clientWidth || this.timeline.width || 800;
    const centerTime = this.view.timelineScroll + (width / 2) / this.view.timelinePxPerSecond;
    this.view.timelinePxPerSecond = clamp(this.view.timelinePxPerSecond * factor, 8, 500);
    this.view.timelineScroll = Math.max(0, centerTime - (width / 2) / this.view.timelinePxPerSecond);
    this.timeline.clampScroll();
    this.invalidateTimeline();
    this.saveViewSoon();
  }

  fitTimeline() {
    const width = this.els.trackCanvas.parentElement?.clientWidth || 800;
    this.view.timelinePxPerSecond = clamp((width - 16) / Math.max(1, this.duration), 8, 500);
    this.view.timelineScroll = 0;
    this.invalidateTimeline();
    this.saveViewSoon();
  }

  setTimelineScrollToPlayhead() {
    const width = this.els.trackCanvas.parentElement?.clientWidth || 800;
    const visible = width / Math.max(1, this.view.timelinePxPerSecond);
    this.view.timelineScroll = Math.max(0, this.currentTime - visible * 0.35);
    this.timeline.clampScroll();
    this.invalidateTimeline();
    this.saveViewSoon();
  }

  /* ---------------------------------------------------------------------- */
  /* Editing actions                                                        */
  /* ---------------------------------------------------------------------- */

  selectEventIds(ids, lineId = null) {
    const valid = [];
    for (const id of ids) if (findEventById(this.chart, id)) valid.push(id);
    if (!valid.length) { this.pruneSelection(); return; }
    const first = findEventById(this.chart, valid[0]);
    this.activeLineId = lineId ?? first.line._id;
    this.selection.kind = 'events';
    this.selection.eventIds = new Set(valid);
    this.selection.noteIds.clear();
    this.selection.lineId = this.activeLineId;
    this.activeProperty = first.type;
    if (first.layerIndex >= 0) this.activeLayers.set(first.line._id, first.layerIndex);
    this.expandedLines.add(this.activeLineId);
    this.afterSelectionChange();
  }

  selectTimelineEvents(ids, { additive = false } = {}) {
    const valid = new Set();
    for (const id of ids) if (findEventById(this.chart, id)) valid.add(id);
    if (additive && this.selection.kind === 'events') {
      for (const id of valid) this.selection.eventIds.add(id);
    } else if (additive && !valid.size) {
      return;
    } else {
      this.selection.eventIds = valid;
    }
    if (!this.selection.eventIds.size) {
      this.clearSelection({ keepActiveLine: true });
      return;
    }
    const first = findEventById(this.chart, this.selection.eventIds.values().next().value);
    if (!first) return;
    this.activeLineId = first.line._id;
    this.selection.kind = 'events';
    this.selection.noteIds.clear();
    this.selection.lineId = this.activeLineId;
    this.activeProperty = first.type;
    if (first.layerIndex >= 0) this.activeLayers.set(first.line._id, first.layerIndex);
    this.expandedLines.add(first.line._id);
    this.afterSelectionChange();
  }

  selectNoteIds(ids, lineId = null) {
    const valid = [];
    for (const id of ids) {
      const found = findNoteById(this.chart, id);
      if (found) { valid.push(id); if (!lineId) lineId = found.line._id; }
    }
    if (!valid.length) { this.pruneSelection(); return; }
    this.activeLineId = lineId ?? this.activeLineId;
    this.selection.kind = 'notes';
    this.selection.noteIds = new Set(valid);
    this.selection.eventIds.clear();
    this.selection.lineId = this.activeLineId;
    this.expandedLines.add(this.activeLineId);
    this.afterSelectionChange();
  }

  addLine() {
    let newId = null;
    const result = this.commit('新建判定线', chart => {
      const index = chart.judgeLineList.length;
      const line = createLine(`判定线 ${index + 1}`, LABEL_NAMES[index % LABEL_NAMES.length]);
      chart.judgeLineList.push(line);
      newId = line._id;
    });
    if (result.ok && newId) {
      this.activeLineId = newId;
      this.activeProperty = 'moveXEvents';
      this.activeLayers.set(newId, 0);
      this.expandedLines.add(newId);
      this.selectLine(newId);
    }
  }

  deleteLine(lineId = null) {
    const targetId = lineId ?? (this.selection.kind === 'line' ? this.selection.lineId : this.activeLineId);
    const index = findLineIndexById(this.chart, targetId);
    if (index < 0) { this.toast('先选择一条判定线。', 'info', 2000); return; }
    if (this.chart.judgeLineList.length <= 1) {
      this.toast('谱面至少需要保留一条判定线。', 'warn', 2400);
      return;
    }
    const line = this.chart.judgeLineList[index];
    if (line._locked) {
      this.toast('判定线已锁定，请先解锁。', 'warn', 2400);
      return;
    }
    this.commit('删除判定线', chart => {
      chart.judgeLineList.splice(index, 1);
      for (const entry of chart.judgeLineList) {
        if (entry.father === index) entry.father = -1;
        else if (entry.father > index) entry.father -= 1;
      }
    });
    this.expandedLines.delete(targetId);
    this.activeLayers.delete(targetId);
    if (this.activeLineId === targetId) this.activeLineId = this.chart.judgeLineList[0]?._id ?? null;
    if (this.selection.kind === 'line' && this.selection.lineId === targetId) {
      this.selection.lineId = this.activeLineId;
    }
    this.afterSelectionChange?.();
  }

  deleteSelected() {
    if (this.previewMode) return;
    if (this.selection.kind === 'line') {
      this.deleteLine();
      return;
    }
    if (this.selection.kind === 'notes' && this.selection.noteIds.size) {
      const refs = this.selectedNotes();
      if (!refs.length) return;
      if (refs.some(ref => ref.line._locked)) {
        this.toast('所选音符位于锁定的判定线上，无法删除。', 'warn', 2600);
        return;
      }
      const ids = new Set(refs.map(ref => ref.note._id));
      this.commit('删除音符', chart => {
        for (const line of chart.judgeLineList) {
          line.notes = line.notes.filter(note => !ids.has(note._id));
          line.numOfNotes = line.notes.length;
        }
      });
      this.selection.kind = this.activeLineId ? 'line' : 'none';
      this.selection.noteIds.clear();
      this.selection.eventIds.clear();
      this.selection.lineId = this.activeLineId;
      this.afterSelectionChange?.();
      return;
    }
    if (this.selection.kind === 'events' && this.selection.eventIds.size) {
      const refs = this.selectedEvents();
      if (!refs.length) return;
      if (refs.some(ref => ref.line._locked)) {
        this.toast('所选关键帧位于锁定的判定线上，无法删除。', 'warn', 2600);
        return;
      }
      const ids = new Set(refs.map(ref => ref.event._id));
      this.commit('删除关键帧', chart => {
        for (const line of chart.judgeLineList) {
          for (const layer of [...(line.eventLayers ?? []), line.extended ?? {}]) {
            if (!layer || typeof layer !== 'object') continue;
            for (const type of [...BASE_EVENT_TYPES, ...Object.keys(layer)]) {
              if (!Array.isArray(layer[type]) || !layer[type].some?.(event => ids.has(event._id))) continue;
              layer[type] = layer[type].filter(event => !ids.has(event._id));
            }
          }
        }
      });
      this.selection.kind = this.activeLineId ? 'line' : 'none';
      this.selection.eventIds.clear();
      this.selection.noteIds.clear();
      this.selection.lineId = this.activeLineId;
      this.afterSelectionChange?.();
      return;
    }
  }

  addLayer() {
    const line = this.assertEditableLine(this.activeLineId);
    if (!line) return;
    const lineId = line._id;
    let layerIndex = 0;
    this.commit('新建事件层', chart => {
      const target = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!target) return;
      target.eventLayers.push({});
      layerIndex = target.eventLayers.length - 1;
    });
    if (layerIndex >= 0) {
      this.activeLayers.set(lineId, layerIndex);
      this.afterSelectionChange?.();
      this.toast(`已新建第 ${layerIndex} 层。`, 'info', 2000);
    }
  }

  removeLayer() {
    const line = this.assertEditableLine(this.activeLineId);
    if (!line) return;
    if ((line.eventLayers?.length ?? 1) <= 1) {
      this.toast('第 0 层是基础事件层，不能删除。', 'warn', 2400);
      return;
    }
    const lineId = line._id;
    const layerIndex = this.activeLayerForLine(lineId);
    if (layerIndex === 0) {
      this.toast('第 0 层是基础事件层，不能删除。请先切换到其他事件层。', 'warn', 2600);
      return;
    }
    this.commit('删除事件层', chart => {
      const target = chart.judgeLineList.find(entry => entry._id === lineId);
      if (target) target.eventLayers.splice(layerIndex, 1);
    });
    this.activeLayers.set(lineId, Math.max(0, layerIndex - 1));
    this.afterSelectionChange?.();
  }

  addScaleTracks() {
    const line = this.assertEditableLine(this.activeLineId);
    if (!line) return;
    const lineId = line._id;
    const hasTrack = Boolean(line.extended?.scaleXEvents?.length) && Boolean(line.extended?.scaleYEvents?.length);
    if (hasTrack) {
      this.focusTrack(lineId, 'scaleXEvents', -1);
      this.toast('缩放轨道已经存在。', 'info', 1800);
      return;
    }
    this.commit('添加缩放轨道', chart => {
      const target = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!target) return;
      if (!Array.isArray(target.extended.scaleXEvents) || !target.extended.scaleXEvents.length) {
        target.extended.scaleXEvents = [createEvent(1, 1, 0, 1)];
      }
      if (!Array.isArray(target.extended.scaleYEvents) || !target.extended.scaleYEvents.length) {
        target.extended.scaleYEvents = [createEvent(1, 1, 0, 1)];
      }
    });
    this.focusTrack(lineId, 'scaleXEvents', -1);
    this.toast('已添加缩放 X/Y 轨道，可在时间轴上编辑。', 'success', 2200);
  }

  toggleLineVisible(lineId = null) {
    const targetId = lineId ?? (this.selection.kind === 'line' ? this.selection.lineId : this.activeLineId);
    const index = findLineIndexById(this.chart, targetId);
    if (index < 0) return;
    this.commit('切换判定线可见性', chart => {
      const line = chart.judgeLineList.find(entry => entry._id === targetId);
      if (line) line._visible = line._visible === false;
    });
  }

  toggleLineLock(lineId = null) {
    const targetId = lineId ?? (this.selection.kind === 'line' ? this.selection.lineId : this.activeLineId);
    const index = findLineIndexById(this.chart, targetId);
    if (index < 0) return;
    this.commit('切换判定线锁定', chart => {
      const line = chart.judgeLineList.find(entry => entry._id === targetId);
      if (line) line._locked = !line._locked;
    });
  }

  lineLocalEndBeat(line) {
    const factor = Number(line?.bpmfactor ?? 1) || 1;
    try {
      return Math.max(1, this.tempo.beat(Math.max(this.duration, this.currentTime + 0.1), factor) + 16);
    } catch {
      return 64;
    }
  }

  lineTransformsAreConstant(line) {
    const constantTrack = events => {
      if (!Array.isArray(events) || !events.length) return true;
      let reference = null;
      for (const event of events) {
        if (!Number.isFinite(Number(event.start)) || !Number.isFinite(Number(event.end))) return false;
        if (Math.abs(Number(event.start) - Number(event.end)) > 1e-7) return false;
        const value = Number(event.start);
        if (reference === null) reference = value;
        else if (Math.abs(reference - value) > 1e-7) return false;
      }
      return true;
    };
    for (const layer of line.eventLayers ?? []) {
      for (const type of ['moveXEvents', 'moveYEvents', 'rotateEvents', 'alphaEvents']) {
        if (!constantTrack(layer?.[type])) return false;
      }
    }
    for (const type of ['scaleXEvents', 'scaleYEvents']) {
      if (!constantTrack(line.extended?.[type])) return false;
    }
    return true;
  }

  refreshPinnedFlags() {
    for (const line of this.chart?.judgeLineList ?? []) {
      if (line._pinned && !this.lineTransformsAreConstant(line)) line._pinned = false;
    }
  }

  setLinePinned(lineId, enabled) {
    const index = findLineIndexById(this.chart, lineId);
    if (index < 0) return;
    const source = this.chart.judgeLineList[index];
    if (source._locked) {
      this.toast('判定线已锁定，先解锁再修改勾定。', 'warn', 2400);
      this.inspector?.render();
      return;
    }
    if (!enabled) {
      this.commit('取消勾定判定线', chart => {
        const line = chart.judgeLineList.find(entry => entry._id === lineId);
        if (line) line._pinned = false;
      });
      return;
    }
    const runtime = this.scene?.lines?.[index];
    const state = runtime ? runtime.state(this.currentTime) : null;
    if (!state) return;
    const endBeat = this.lineLocalEndBeat(source);
    const values = {
      x: Number(state.x) || 0,
      y: Number(state.y) || 0,
      rotation: Number(state.rotation) || 0,
      alpha: Number(state.alpha) || 0,
      scaleX: Number(state.scaleX) || 0,
      scaleY: Number(state.scaleY) || 0,
    };
    const result = this.commit('勾定判定线数值', chart => {
      const line = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!line) return;
      line.eventLayers = Array.isArray(line.eventLayers) && line.eventLayers.length ? line.eventLayers : [{}];
      const base = line.eventLayers[0];
      base.moveXEvents = [createEvent(values.x, values.x, 0, endBeat)];
      base.moveYEvents = [createEvent(values.y, values.y, 0, endBeat)];
      base.rotateEvents = [createEvent(values.rotation, values.rotation, 0, endBeat)];
      base.alphaEvents = [createEvent(values.alpha, values.alpha, 0, endBeat)];
      for (const layer of line.eventLayers.slice(1)) {
        layer.moveXEvents = [];
        layer.moveYEvents = [];
        layer.rotateEvents = [];
        layer.alphaEvents = [];
      }
      line.extended = line.extended && typeof line.extended === 'object' ? line.extended : {};
      line.extended.scaleXEvents = [createEvent(values.scaleX, values.scaleX, 0, endBeat)];
      line.extended.scaleYEvents = [createEvent(values.scaleY, values.scaleY, 0, endBeat)];
      line._pinned = true;
    });
    if (result.ok) this.toast('已勾定：位置、旋转、不透明度与缩放全段保持同一数值。', 'success', 2600);
  }

  /**
   * Move a line transform by a local-space delta while editing. A pinned line
   * updates its constant tracks; an unpinned line updates the event that is
   * active at the playhead in the current event layer.
   */
  adjustLineDragAxis(lineId, type, delta) {
    const numericDelta = Number(delta);
    if (!Number.isFinite(numericDelta) || Math.abs(numericDelta) < 1e-9) return;
    const line = this.chart.judgeLineList.find(entry => entry._id === lineId);
    if (!line) return;
    const endBeat = this.lineLocalEndBeat(line);
    let track;
    if (line._pinned) {
      track = ensureEventTrack(line, 0, type);
      if (!track.length) {
        track.push(createEvent(numericDelta, numericDelta, 0, endBeat));
      } else {
        for (const event of track) {
          event.start = Number(event.start) + numericDelta;
          event.end = Number(event.end) + numericDelta;
        }
      }
      return;
    }
    const layerIndex = this.activeLayerForLine(lineId);
    track = ensureEventTrack(line, layerIndex, type);
    const beat = this.lineBeatAtTime(line, this.currentTime);
    let governing = null;
    let governingStart = -Infinity;
    for (const event of track) {
      const start = beatValue(event.startTime);
      if (start <= beat + 1e-9 && start >= governingStart) {
        governing = event;
        governingStart = start;
      }
    }
    if (!governing) {
      track.push(createEvent(numericDelta, numericDelta, 0, endBeat));
    } else {
      governing.start = Number(governing.start) + numericDelta;
      governing.end = Number(governing.end) + numericDelta;
    }
  }

  trackValueAtBeat(line, type, layerIndex, beat) {
    const events = getEventTrack(line, type, layerIndex);
    if (!events.length) return EVENT_DEFAULTS[type] ?? 0;
    let current = events[0];
    let currentStart = -Infinity;
    for (const event of events) {
      const start = beatValue(event.startTime);
      if (start <= beat + 1e-9 && start >= currentStart) {
        current = event;
        currentStart = start;
      }
    }
    return eventValueAtBeat(current, beat, this.tempo, line.bpmfactor ?? 1);
  }

  addEventAt(lineId, type, layerIndex, beat, duration = 1) {
    const line = this.assertEditableLine(lineId);
    if (!line) return null;
    const safeLayer = type === 'scaleXEvents' || type === 'scaleYEvents' ? -1 : Math.max(0, Number(layerIndex) || 0);
    const startBeat = Number(beat);
    const endBeat = startBeat + Math.max(0.01, Number(duration) || 1);
    const fallback = EVENT_DEFAULTS[type] ?? 0;
    const value = this.trackValueAtBeat(line, type, safeLayer, startBeat);
    const numericValue = Number.isFinite(Number(value)) ? Number(value) : fallback;
    let createdId = null;
    const result = this.commit(`新建${EVENT_LABELS[type] ?? '事件'}`, chart => {
      const target = chart.judgeLineList.find(entry => entry._id === line._id);
      if (!target) return;
      const created = overwriteEventRange(target, safeLayer, type, startBeat, endBeat, numericValue, numericValue, { easingType: 1 });
      createdId = created._id;
    });
    if (result.ok && createdId) {
      this.activeLineId = lineId;
      this.activeProperty = type;
      if (safeLayer >= 0) this.activeLayers.set(lineId, safeLayer);
      this.expandedLines.add(lineId);
      this.selectEvent(createdId, { lineId, type, layerIndex: safeLayer });
    }
    return createdId;
  }

  addEventAtPlayhead(lineId = null, type = null, layerIndex = null) {
    const targetId = lineId ?? this.activeLineId;
    const lineIndex = findLineIndexById(this.chart, targetId);
    if (lineIndex < 0) { this.toast('先选择一条判定线。', 'info', 2000); return; }
    const line = this.chart.judgeLineList[lineIndex];
    const property = type ?? this.activeProperty;
    const layer = layerIndex === null ? (property === 'scaleXEvents' || property === 'scaleYEvents' ? -1 : this.activeLayerForLine(targetId)) : Number(layerIndex);
    const beat = this.snapLocalBeat(line, this.lineBeatAtTime(line, this.currentTime));
    return this.addEventAt(targetId, property, layer, beat, 1);
  }

  addNoteAt(lineId, type, beat, positionX, options = {}) {
    const line = this.assertEditableLine(lineId);
    if (!line) return null;
    const lineIndex = findLineIndexById(this.chart, lineId);
    if (lineIndex < 0) return null;
    let createdId = null;
    const noteType = Number(type) || 1;
    const startBeat = Number(beat) || 0;
    const endBeat = noteType === 2 ? startBeat + 1 : startBeat;
    const result = this.commit('新建音符', chart => {
      const target = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!target) return;
      const note = createNote(noteType, startBeat, Number(positionX) || 0, endBeat, options);
      target.notes.push(note);
      target.numOfNotes = target.notes.length;
      createdId = note._id;
    });
    if (result.ok && createdId) {
      this.expandedLines.add(lineId);
      this.activeLineId = lineId;
      this.selectNote(createdId, { lineId });
    }
    return createdId;
  }

  findBeatForFloor(lineIndex, targetFloor, fromTime) {
    const runtime = this.scene.lines[lineIndex];
    const line = this.chart.judgeLineList[lineIndex];
    if (!runtime || !line) return this.lineBeatAtTime(line, fromTime);
    if (runtime.floor(fromTime) >= targetFloor - 1e-6) return this.lineBeatAtTime(line, fromTime);
    let step = 0.5;
    let high = fromTime + step;
    for (let index = 0; index < 8 && runtime.floor(high) < targetFloor; index++) {
      step *= 2;
      high = fromTime + step;
    }
    if (runtime.floor(high) < targetFloor) return this.lineBeatAtTime(line, high);
    let low = fromTime;
    for (let index = 0; index < 38; index++) {
      const mid = (low + high) / 2;
      if (runtime.floor(mid) < targetFloor) low = mid;
      else high = mid;
    }
    return this.lineBeatAtTime(line, (low + high) / 2);
  }

  placeNoteFromViewer(clientX, clientY, type) {
    if (this.previewMode) return;
    const line = this.activeLine();
    if (!line) { this.toast('请先选择一条判定线。', 'info', 2000); return; }
    if (line._locked) { this.toast('判定线已锁定，无法放置音符。', 'warn', 2200); return; }
    const lineIndex = findLineIndexById(this.chart, line._id);
    const layout = this.viewer.getLayout();
    const point = this.viewer.screenToLogical(clientX, clientY);
    if (point.x < layout.left || point.x > layout.left + layout.stageWidth || point.y < layout.top || point.y > layout.top + layout.stageHeight) return;
    const local = this.viewer.lineLocalAt(clientX, clientY, lineIndex, layout);
    const runtime = this.scene.lines[lineIndex];
    if (!local || !runtime) return;
    const currentBeat = this.lineBeatAtTime(line, this.currentTime);
    let beat;
    let above;
    if (Math.abs(local.v) < 12 / layout.scale) {
      beat = this.snapLocalBeat(line, currentBeat);
      above = local.v >= 0 ? 1 : 2;
    } else {
      above = local.v >= 0 ? 1 : 2;
      const targetFloor = runtime.floor(this.currentTime) + Math.abs(local.v);
      beat = this.findBeatForFloor(lineIndex, targetFloor, this.currentTime);
      beat = Math.max(currentBeat, this.snapLocalBeat(line, beat));
    }
    this.addNoteAt(line._id, type, beat, local.h, { above });
  }

  applyPreset(presetId) {
    const preset = presetById(presetId);
    if (!preset) return;
    const line = this.assertEditableLine(this.activeLineId);
    if (!line) return;
    const lineId = line._id;
    const layerIndex = this.activeLayerForLine(lineId);
    const startBeat = this.snapLocalBeat(line, this.lineBeatAtTime(line, this.currentTime));
    const createdIds = [];
    const result = this.commit(`应用预设：${preset.name}`, chart => {
      const target = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!target) return;
      for (const segment of preset.segments) {
        const layer = segment.type === 'scaleXEvents' || segment.type === 'scaleYEvents' ? -1 : layerIndex;
        const created = overwriteEventRange(
          target, layer, segment.type,
          startBeat + segment.start, startBeat + segment.end,
          segment.startValue, segment.endValue, { easingType: segment.easingType ?? 1 },
        );
        createdIds.push(created._id);
      }
    });
    if (result.ok && createdIds.length) {
      this.expandedLines.add(lineId);
      this.activeProperty = preset.segments[0].type;
      this.activeLayers.set(lineId, layerIndex);
      this.selectEventIds(createdIds, lineId);
      this.toast(`已应用「${preset.name}」，${createdIds.length} 个事件，可在时间轴上继续调整。`, 'success', 2600);
    }
  }

  duplicateSelected() {
    if (this.selection.kind === 'notes' && this.selection.noteIds.size) {
      const refs = this.selectedNotes();
      if (refs.some(ref => ref.line._locked)) { this.toast('锁定的判定线不能编辑。', 'warn', 2200); return; }
      const ids = [];
      const result = this.commit('复制音符', chart => {
        for (const ref of refs) {
          const found = findNoteById(chart, ref.note._id);
          if (!found) continue;
          const copy = duplicateNote(found.note, 1);
          found.line.notes.push(copy);
          found.line.numOfNotes = found.line.notes.length;
          ids.push(copy._id);
        }
      });
      if (result.ok && ids.length) this.selectNoteIds(ids, refs[0].line._id);
      return;
    }
    if (this.selection.kind === 'events' && this.selection.eventIds.size) {
      const refs = this.selectedEvents();
      if (refs.some(ref => ref.line._locked)) { this.toast('锁定的判定线不能编辑。', 'warn', 2200); return; }
      const ids = [];
      const result = this.commit('复制关键帧', chart => {
        for (const ref of refs) {
          const found = findEventById(chart, ref.event._id);
          if (!found) continue;
          const copy = duplicateEvent(found.event, 1);
          const target = found.layerIndex < 0
            ? ensureExtendedTrack(found.line, found.type)
            : ensureEventTrack(found.line, found.layerIndex, found.type);
          target.push(copy);
          target.sort((a, b) => beatValue(a.startTime) - beatValue(b.startTime));
          ids.push(copy._id);
        }
      });
      if (result.ok && ids.length) this.selectEventIds(ids, refs[0].line._id);
      return;
    }
    if (this.selection.kind === 'line' && this.selection.lineId) {
      this.duplicateLine(this.selection.lineId);
      return;
    }
    this.toast('没有可复制的物件。', 'info', 1800);
  }

  renewLineIds(line) {
    line._id = uid('ln');
    line.notes = (line.notes ?? []).map(note => ({ ...note, _id: uid('nt') }));
    for (const layer of [...(line.eventLayers ?? []), line.extended ?? {}]) {
      if (!layer || typeof layer !== 'object') continue;
      for (const type of Object.keys(layer)) {
        if (!Array.isArray(layer[type])) continue;
        if (!layer[type].every?.(entry => entry && typeof entry === 'object')) continue;
        for (const event of layer[type]) if (event && typeof event === 'object') event._id = uid('ev');
      }
    }
    for (const event of line.extended?.scaleXEvents ?? []) event._id ||= uid('ev');
    for (const event of line.extended?.scaleYEvents ?? []) event._id ||= uid('ev');
    return line;
  }

  duplicateLine(lineId) {
    const index = findLineIndexById(this.chart, lineId);
    if (index < 0) return;
    const original = this.chart.judgeLineList[index];
    let copyId = null;
    this.commit('复制判定线', chart => {
      const source = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!source) return;
      const copy = structuredClone(source);
      copy.Name = `${source.Name} 副本`;
      copy.father = -1;
      copy._label = source._label;
      copy.eventLayers = copy.eventLayers?.length ? copy.eventLayers : [defaultEventLayer()];
      this.renewLineIds(copy);
      chart.judgeLineList.push(copy);
      copyId = copy._id;
    });
    if (copyId) {
      this.activeLayers.set(copyId, 0);
      this.expandedLines.add(copyId);
      this.selectLine(copyId);
      this.toast('已复制判定线到列表末尾。', 'success', 2100);
    }
      void original;
  }

  copySelection() {
    if (this.selection.kind === 'notes' && this.selection.noteIds.size) {
      const refs = this.selectedNotes();
      if (!refs.length) return;
      const anchorBeat = Math.min(...refs.map(ref => beatValue(ref.note.startTime)));
      this.clipboard = {
        notes: refs.map(ref => ({
          note: structuredClone(ref.note),
          relativeStart: beatValue(ref.note.startTime) - anchorBeat,
          relativeEnd: beatValue(ref.note.endTime) - anchorBeat,
        })),
        events: [],
        anchorBeat,
      };
      this.toast(`已复制 ${refs.length} 个音符到内部剪贴板。`, 'info', 1800);
      return;
    }
    if (this.selection.kind === 'events' && this.selection.eventIds.size) {
      const refs = this.selectedEvents();
      if (!refs.length) return;
      const anchorBeat = Math.min(...refs.map(ref => beatValue(ref.event.startTime)));
      this.clipboard = {
        notes: [],
        events: refs.map(ref => ({
          type: ref.type, layerIndex: ref.layerIndex, event: structuredClone(ref.event),
          relativeStart: beatValue(ref.event.startTime) - anchorBeat,
          relativeEnd: beatValue(ref.event.endTime) - anchorBeat,
        })),
        anchorBeat,
      };
      this.toast(`已复制 ${refs.length} 个关键帧到内部剪贴板。`, 'info', 1800);
      return;
    }
    this.toast('请选择音符或关键帧。', 'info', 1800);
  }

  pasteClipboard() {
    if (!this.clipboard.notes.length && !this.clipboard.events.length) {
      this.toast('剪贴板为空。', 'info', 1800);
      return;
    }
    const line = this.assertEditableLine(this.activeLineId);
    if (!line) return;
    const lineId = line._id;
    const layerIndex = this.activeLayerForLine(lineId);
    const startBeat = this.snapLocalBeat(line, this.lineBeatAtTime(line, this.currentTime));
    const ids = [];
    let firstType = null;
    if (this.clipboard.notes.length) {
      const result = this.commit('粘贴音符', chart => {
        const target = chart.judgeLineList.find(entry => entry._id === lineId);
        if (!target) return;
        for (const item of this.clipboard.notes) {
          const note = structuredClone(item.note);
          note._id = uid('nt');
          note.startTime = fromNumber(startBeat + item.relativeStart);
          note.endTime = fromNumber(startBeat + item.relativeEnd);
          target.notes.push(note);
          target.numOfNotes = target.notes.length;
          ids.push(note._id);
        }
      });
      if (result.ok && ids.length) this.selectNoteIds(ids, lineId);
      return;
    }
    const result = this.commit('粘贴关键帧', chart => {
      const target = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!target) return;
      for (const item of this.clipboard.events) {
        const event = structuredClone(item.event);
        event._id = uid('ev');
        event.startTime = fromNumber(startBeat + item.relativeStart);
        event.endTime = fromNumber(startBeat + item.relativeEnd);
        const track = item.type === 'scaleXEvents' || item.type === 'scaleYEvents'
          ? ensureExtendedTrack(target, item.type)
          : ensureEventTrack(target, layerIndex, item.type);
        track.push(event);
        track.sort((a, b) => beatValue(a.startTime) - beatValue(b.startTime));
        ids.push(event._id);
        if (!firstType) firstType = item.type;
      }
    });
    if (result.ok && ids.length) {
      this.expandedLines.add(lineId);
      this.selectEventIds(ids, lineId);
    }
    void firstType;
  }

  selectAllNotes() {
    const line = this.activeLine();
    if (!line) return;
    const ids = (line.notes ?? []).map(note => note._id);
    if (!ids.length) { this.toast('当前判定线没有音符。', 'info', 1800); return; }
    this.selectNoteIds(ids, line._id);
  }

  selectAllEvents() {
    const line = this.activeLine();
    if (!line) return;
    const layerIndex = this.activeLayerForLine(line._id);
    const ids = [];
    for (const type of BASE_EVENT_TYPES) {
      for (const event of line.eventLayers?.[layerIndex]?.[type] ?? []) ids.push(event._id);
    }
    if (!ids.length) { this.toast('当前事件层没有关键帧。', 'info', 1800); return; }
    this.selectEventIds(ids, line._id);
  }

  changeEventTime(scale, reverse = false) {
    const ids = new Set(this.selection.eventIds);
    if (this.selection.kind !== 'events' || !ids.size) return;
    return this.commit(reverse ? '时间反转' : '时间缩放', chart => {
      transformTime(chart, ids, this.tempo, scale, reverse);
    });
  }

  openTimeScale() {
    const refs = this.selectedEvents();
    if (!refs.length) return;
    let bounds;
    try { bounds = timeBounds(refs, this.tempo); }
    catch (error) { this.toast(error.message, 'warn'); return; }
    const duration = bounds.last - bounds.first;
    this.openModal({
      title: '时间缩放', subtitle: refs.length + ' 个关键帧', size: 'narrow',
      body: '<label class="field">时长比例 (%) <input class="input mono" aria-label="时长比例 (%)" value="100"></label>' +
        '<div class="hint-box mono" aria-live="polite"></div>' +
        '<p class="muted-note">固定选区起点，按秒等比调整。50% 为两倍速，200% 为半速。也可按住 Alt 拖动选区最右端。</p>',
      footer: '<button class="btn btn-quiet">取消</button><button class="btn btn-primary">应用</button>',
      onMount: ({ element, close }) => {
        const input = element.querySelector('input');
        const apply = element.querySelector('.btn-primary');
        const update = () => {
          const scale = Number(input.value) / 100;
          apply.disabled = !(scale > 0 && Number.isFinite(scale * duration));
          element.querySelector('.hint-box').textContent = apply.disabled ? '请输入大于零的百分比' :
            duration.toFixed(3) + ' s  →  ' + (duration * scale).toFixed(3) + ' s';
        };
        input.onfocus = () => input.select();
        input.oninput = update;
        input.onkeydown = e => { if (e.key === 'Enter') apply.click(); };
        element.querySelector('.btn-quiet').onclick = close;
        apply.onclick = () => {
          if (this.changeEventTime(Number(input.value) / 100)?.ok) close();
        };
        update();
      },
    });
  }

  splitSelectedEvents() {
    const refs = this.selectedEvents();
    if (!refs.length) { this.toast('请选择至少一个关键帧。', 'info', 2000); return; }
    if (refs.some(ref => ref.line._locked)) { this.toast('锁定的判定线不能编辑。', 'warn', 2200); return; }
    const rightIds = [];
    let splitCount = 0;
    const result = this.commit('切分事件', chart => {
      for (const ref of refs) {
        const found = findEventById(chart, ref.event._id);
        if (!found) continue;
        const line = found.line;
        const cutBeat = this.lineBeatAtTime(line, this.currentTime);
        const start = beatValue(found.event.startTime);
        const end = beatValue(found.event.endTime);
        if (!(cutBeat > start + 1e-6 && cutBeat < end - 1e-6)) continue;
        const parts = splitEvent(found.event, cutBeat);
        if (!parts) continue;
        const track = found.layerIndex < 0
          ? ensureExtendedTrack(line, found.type)
          : ensureEventTrack(line, found.layerIndex, found.type);
        const index = track.findIndex(event => event._id === found.event._id);
        if (index < 0) continue;
        parts[1]._blockStart = true;
        track.splice(index, 1, parts[0], parts[1]);
        rightIds.push(parts[1]._id);
        splitCount += 1;
      }
    });
    if (result.ok && rightIds.length) {
      this.selectEventIds(rightIds, refs[0].line._id);
      this.toast(`已切分 ${splitCount} 个事件。`, 'success', 2000);
    } else if (result.ok) {
      this.toast('播放头不在所选事件的时间范围内。', 'info', 2200);
    }
  }

  applyEasingToSelected(mode, standardType = null) {
    const refs = this.selectedEvents();
    if (!refs.length) { this.toast('请选择至少一个关键帧。', 'info', 2000); return; }
    const labels = { linear: '线性', easy: '缓动', 'ease-in': '缓入', 'ease-out': '缓出', bezier: '转为 Bézier', standard: '更改缓动' };
    const result = this.commit(`设置${labels[mode] ?? '缓动'}`, chart => {
      for (const ref of refs) {
        const found = findEventById(chart, ref.event._id);
        if (!found) continue;
        const event = found.event;
        if (mode === 'linear') {
          event.easingType = 1; event.bezier = 0; event.easingLeft = 0; event.easingRight = 1;
        } else if (mode === 'easy') {
          event.bezier = 1; event.bezierPoints = [0.33, 0, 0.67, 1]; event.easingType = 1; event.easingLeft = 0; event.easingRight = 1;
        } else if (mode === 'ease-in') {
          event.bezier = 1; event.bezierPoints = [0.42, 0, 1, 1]; event.easingType = 1; event.easingLeft = 0; event.easingRight = 1;
        } else if (mode === 'ease-out') {
          event.bezier = 1; event.bezierPoints = [0, 0, 0.58, 1]; event.easingType = 1; event.easingLeft = 0; event.easingRight = 1;
        } else if (mode === 'bezier') {
          if (!event.bezier || !Array.isArray(event.bezierPoints) || event.bezierPoints.every((value, index) => value === [0, 0, 1, 1][index])) {
            event.bezier = 1;
            event.bezierPoints = bezierFromStandard(event.easingType ?? 1);
          }
        } else if (mode === 'standard' && Number.isFinite(Number(standardType))) {
          event.easingType = clamp(Math.round(Number(standardType)), 1, EASING_NAMES.length);
          event.bezier = 0;
          event.easingLeft = 0;
          event.easingRight = 1;
        }
      }
    });
    if (result.ok) this.updateTransportUI();
  }

  nudgeSelection(dx, dy, coarse = false) {
    if (this.previewMode) return;
    const step = coarse ? 25 : 5;
    if (this.selection.kind === 'notes' && this.selection.noteIds.size) {
      const ids = new Set(this.selection.noteIds);
      this.commit('微调音符位置', chart => {
        for (const line of chart.judgeLineList) {
          for (const note of line.notes ?? []) {
            if (!ids.has(note._id)) continue;
            note.positionX = Number(note.positionX) + dx * step;
            note.yOffset = Number(note.yOffset ?? 0) + dy * step;
          }
        }
      });
      return;
    }
    if (this.selection.kind === 'events' && this.selection.eventIds.size) {
      const ids = new Set(this.selection.eventIds);
      const timeStep = coarse ? 0.25 : 0.05;
      const valueStep = coarse ? 10 : 1;
      this.commit('微调关键帧', chart => {
        for (const line of chart.judgeLineList) {
          for (const layer of [...(line.eventLayers ?? []), line.extended ?? {}]) {
            if (!layer || typeof layer !== 'object') continue;
            for (const type of Object.keys(layer)) {
              if (!Array.isArray(layer[type])) continue;
              for (const event of layer[type]) {
                if (!ids.has(event._id)) continue;
                if (dx) {
                  event.startTime = fromNumber(beatValue(event.startTime) + dx * timeStep);
                  event.endTime = fromNumber(beatValue(event.endTime) + dx * timeStep);
                }
                if (dy && typeof event.start === 'number' && typeof event.end === 'number') {
                  event.start += dy * valueStep;
                  event.end += dy * valueStep;
                }
              }
            }
          }
        }
      });
    }
  }

  setSelectedNoteType(type) {
    const refs = this.selectedNotes();
    if (!refs.length) return;
    if (refs.some(ref => ref.line._locked)) { this.toast('锁定的判定线不能编辑。', 'warn', 2200); return; }
    const nextType = clamp(Math.round(Number(type)) || 1, 1, 4);
    const ids = new Set(refs.map(ref => ref.note._id));
    this.commit('修改音符类型', chart => {
      for (const line of chart.judgeLineList) {
        for (const note of line.notes ?? []) {
          if (!ids.has(note._id)) continue;
          note.type = nextType;
          if (nextType === 2) {
            if (beatValue(note.endTime) <= beatValue(note.startTime)) note.endTime = fromNumber(beatValue(note.startTime) + 1);
          } else {
            note.endTime = fromNumber(beatValue(note.startTime));
          }
        }
      }
    });
  }

  noteToPlayhead() {
    const refs = this.selectedNotes();
    if (refs.length !== 1) return;
    const ref = refs[0];
    if (ref.line._locked) { this.toast('锁定的判定线不能编辑。', 'warn', 2200); return; }
    const lineId = ref.line._id;
    const beat = this.snapLocalBeat(ref.line, this.lineBeatAtTime(ref.line, this.currentTime));
    const duration = beatValue(ref.note.endTime) - beatValue(ref.note.startTime);
    const isHold = Number(ref.note.type) === 2;
    this.commit('将音符移到播放头', chart => {
      const found = findNoteById(chart, ref.note._id);
      if (!found) return;
      found.note.startTime = fromNumber(beat);
      found.note.endTime = fromNumber(isHold ? beat + Math.max(1e-4, duration) : beat);
    });
    void lineId;
  }

  jumpKeyframe(direction) {
    const line = this.activeLine();
    if (!line) return;
    const layerIndex = this.activeLayerForLine(line._id);
    const times = [];
    for (const type of BASE_EVENT_TYPES) {
      for (const event of line.eventLayers?.[layerIndex]?.[type] ?? []) {
        try { times.push(this.tempo.seconds(event.startTime, line.bpmfactor ?? 1)); } catch { /* ignore */ }
      }
    }
    if (!times.length) { this.toast('当前事件层没有关键帧。', 'info', 1800); return; }
    times.sort((a, b) => a - b);
    const current = this.currentTime;
    let target = null;
    if (direction > 0) target = times.find(time => time > current + 1e-3);
    else target = [...times].reverse().find(time => time < current - 1e-3);
    if (target === undefined || target === null) {
      this.toast(direction > 0 ? '后面没有关键帧了。' : '前面没有关键帧了。', 'info', 1600);
      return;
    }
    this.setCurrentTime(target);
  }

  toggleGraph(force = null) {
    const next = force === null ? !this.graphOpen : Boolean(force);
    if (next && !this.prefs.showTimeline) {
      this.prefs.showTimeline = true;
      this.savePrefs();
      this.applyLayout();
    }
    if (next && !this.graphOpen) {
      const wanted = window.innerHeight < 860 ? 420 : 460;
      if (this.prefs.timelineHeight < wanted) {
        this._timelineHeightBeforeGraph = this.prefs.timelineHeight;
        this.prefs.timelineHeight = wanted;
        this.savePrefs();
        this.applyLayout();
      }
    } else if (!next && this.graphOpen) {
      this.restoreGraphHeight();
    }
    this.graphOpen = next;
    this.els.graphEditor.hidden = !this.graphOpen;
    this.els.btnGraphToggle.classList.toggle('is-active', this.graphOpen);
    this.invalidateGraph();
    if (this.graphOpen) {
      requestAnimationFrame(() => {
        this.graph.resize();
        this.graph.draw();
        this._needs.graph = false;
      });
    }
  }

  restoreGraphHeight() {
    if (this._timelineHeightBeforeGraph === null || this._timelineHeightBeforeGraph === undefined) return;
    this.prefs.timelineHeight = this._timelineHeightBeforeGraph;
    this._timelineHeightBeforeGraph = null;
    this.savePrefs();
    this.applyLayout();
  }

  /* ---------------------------------------------------------------------- */
  /* Inspector field handling                                               */
  /* ---------------------------------------------------------------------- */

  cycleParent(lineIndex, parentIndex) {
    if (parentIndex < 0) return false;
    const seen = new Set([lineIndex]);
    let cursor = parentIndex;
    while (Number.isInteger(cursor) && cursor >= 0 && cursor < this.chart.judgeLineList.length) {
      if (seen.has(cursor)) return true;
      seen.add(cursor);
      cursor = Number(this.chart.judgeLineList[cursor].father ?? -1);
    }
    return false;
  }

  onInspectorChange(field, value, dataset = {}) {
    if (!field || this.booting) return;
    if (this.previewMode) { this.setPreviewMode(false); }
    if (field === 'line-pin') {
      const ref = this.selectedLine();
      if (ref) this.setLinePinned(ref.line._id, Boolean(value));
      return;
    }
    if (field === 'active-layer') {
      const ref = this.selectedLine();
      if (ref) {
        this.activeLayers.set(ref.line._id, clamp(Number(value) || 0, 0, Math.max(0, ref.line.eventLayers.length - 1)));
        this.afterSelectionChange?.();
      }
      return;
    }
    if (field.startsWith('line-')) {
      this.changeLineField(field, value);
      return;
    }
    if (field.startsWith('note-')) {
      this.changeNoteField(field, value);
      return;
    }
    if (field.startsWith('event-')) {
      this.changeEventField(field, value);
    }
  }

  changeLineField(field, value) {
    const ref = this.selectedLine();
    if (!ref) return;
    const line = ref.line;
    if (line._locked && !['line-locked', 'line-visible'].includes(field)) {
      this.toast('判定线已锁定，先解锁再修改属性。', 'warn', 2400);
      this.inspector.render();
      return;
    }
    const lineId = line._id;
    const lineIndex = ref.lineIndex;
    const booleanFields = ['line-visible', 'line-locked', 'line-rotate-with-father', 'line-cover'];
    const numericFields = ['line-zorder', 'line-bpmfactor', 'line-group', 'line-anchor-x', 'line-anchor-y', 'line-father'];
    let nextValue = value;
    if (booleanFields.includes(field)) nextValue = Boolean(value);
    else if (numericFields.includes(field)) {
      nextValue = Number(value);
      if (!Number.isFinite(nextValue)) { this.toast('请输入有效数字。', 'warn', 2000); this.inspector.render(); return; }
    }
    if (field === 'line-bpmfactor' && nextValue <= 0) {
      this.toast('BPM 倍率必须大于 0。', 'warn', 2200);
      this.inspector.render();
      return;
    }
    if (field === 'line-father') {
      nextValue = Math.round(nextValue);
      if (nextValue !== -1 && (nextValue < 0 || nextValue >= this.chart.judgeLineList.length || this.cycleParent(lineIndex, nextValue))) {
        this.toast('父线不能是自己或自己的子线。', 'warn', 2600);
        this.inspector.render();
        return;
      }
    }
    const labelMap = {
      'line-name': '修改判定线名称', 'line-label': '修改判定线标签', 'line-texture': '修改判定线贴图',
      'line-zorder': '修改判定线层级', 'line-bpmfactor': '修改 BPM 倍率', 'line-group': '修改判定线组',
      'line-anchor-x': '修改判定线锚点', 'line-anchor-y': '修改判定线锚点', 'line-father': '修改父级判定线',
      'line-rotate-with-father': '修改父级旋转', 'line-cover': '修改越线规则',
      'line-visible': '切换判定线可见性', 'line-locked': '切换判定线锁定',
    };
    this.commit(labelMap[field] ?? '修改判定线', chart => {
      const target = chart.judgeLineList.find(entry => entry._id === lineId);
      if (!target) return;
      switch (field) {
        case 'line-name': target.Name = String(nextValue).trim() || target.Name; break;
        case 'line-label': target._label = LABEL_COLORS[nextValue] ? nextValue : target._label; break;
        case 'line-texture': target.Texture = String(nextValue).trim() || 'line.png'; break;
        case 'line-zorder': target.zOrder = nextValue; break;
        case 'line-bpmfactor': target.bpmfactor = nextValue; break;
        case 'line-group': target.Group = Math.round(nextValue); break;
        case 'line-anchor-x': target.anchor = [nextValue, target.anchor?.[1] ?? 0.5]; break;
        case 'line-anchor-y': target.anchor = [target.anchor?.[0] ?? 0.5, nextValue]; break;
        case 'line-father': target.father = nextValue; break;
        case 'line-rotate-with-father': target.rotateWithFather = Boolean(nextValue); break;
        case 'line-cover': target.isCover = Boolean(nextValue) ? 1 : 0; break;
        case 'line-visible': target._visible = Boolean(nextValue); break;
        case 'line-locked': target._locked = Boolean(nextValue); break;
        default: break;
      }
    });
  }

  changeNoteField(field, value) {
    const refs = this.selectedNotes();
    if (refs.length !== 1) return;
    const ref = refs[0];
    if (ref.line._locked) {
      this.toast('判定线已锁定，无法编辑音符。', 'warn', 2400);
      this.inspector.render();
      return;
    }
    const noteId = ref.note._id;
    const booleanFields = ['note-above', 'note-fake'];
    const textBeatFields = ['note-start', 'note-end'];
    const numericFields = ['note-x', 'note-rotation', 'note-speed', 'note-size', 'note-yoffset', 'note-alpha', 'note-visible-time'];
    let next = value;
    if (booleanFields.includes(field)) next = Boolean(value);
    else if (textBeatFields.includes(field)) {
      try { next = parseBeat(value); } catch (error) {
        this.toast(error.message, 'warn', 2600);
        this.inspector.render();
        return;
      }
    } else if (numericFields.includes(field)) {
      next = Number(value);
      if (!Number.isFinite(next)) { this.toast('请输入有效数字。', 'warn', 2000); this.inspector.render(); return; }
    }
    const labelMap = {
      'note-type': '修改音符类型', 'note-start': '修改音符开始拍', 'note-end': '修改音符结束拍',
      'note-x': '修改音符 X', 'note-above': '切换音符上下侧', 'note-fake': '切换假音符',
      'note-rotation': '修改音符旋转', 'note-speed': '修改音符速度', 'note-size': '修改音符大小', 'note-yoffset': '修改音符 Y 偏移',
      'note-alpha': '修改音符不透明度', 'note-visible-time': '修改音符可见时间', 'note-tint': '修改音符颜色',
    };
    this.commit(labelMap[field] ?? '修改音符', chart => {
      const found = findNoteById(chart, noteId);
      if (!found) return;
      const note = found.note;
      switch (field) {
        case 'note-type': {
          const type = clamp(Math.round(Number(next)) || 1, 1, 4);
          note.type = type;
          if (type === 2) {
            if (beatValue(note.endTime) <= beatValue(note.startTime)) note.endTime = fromNumber(beatValue(note.startTime) + 1);
          } else {
            note.endTime = fromNumber(beatValue(note.startTime));
          }
          break;
        }
        case 'note-start': {
          const start = beatValue(next);
          const duration = Math.max(0, beatValue(note.endTime) - beatValue(note.startTime));
          note.startTime = fromNumber(start);
          note.endTime = fromNumber(Number(note.type) === 2 ? start + Math.max(1e-4, duration) : start);
          break;
        }
        case 'note-end': {
          const end = beatValue(next);
          if (Number(note.type) !== 2) break;
          if (end <= beatValue(note.startTime)) { throw new Error('结束拍必须晚于开始拍'); }
          note.endTime = fromNumber(end);
          break;
        }
        case 'note-x': note.positionX = next; break;
        case 'note-rotation': note.rotation = next; break;
        case 'note-above': note.above = Boolean(next) ? 1 : 2; break;
        case 'note-fake': note.isFake = Boolean(next) ? 1 : 0; break;
        case 'note-speed': note.speed = next; break;
        case 'note-size': note.size = next; break;
        case 'note-yoffset': note.yOffset = next; break;
        case 'note-alpha': note.alpha = clamp(Math.round(next), 0, 255); break;
        case 'note-visible-time': note.visibleTime = next; break;
        case 'note-tint': note.tint = hexToRgb(next); break;
        default: break;
      }
    });
  }

  changeEventField(field, value) {
    const refs = this.selectedEvents();
    if (refs.length !== 1) return;
    const ref = refs[0];
    if (ref.line._locked) {
      this.toast('判定线已锁定，无法编辑关键帧。', 'warn', 2400);
      this.inspector.render();
      return;
    }
    const eventId = ref.event._id;
    let next = value;
    try {
      if (field === 'event-start-beat' || field === 'event-end-beat') next = parseBeat(value);
      else if (field === 'event-bezier') next = Boolean(value);
      else if (field.startsWith('event-')) {
        next = Number(value);
        if (!Number.isFinite(next)) throw new Error('请输入有效数字');
      }
    } catch (error) {
      this.toast(error.message, 'warn', 2400);
      this.inspector.render();
      return;
    }
    this.commit('修改关键帧', chart => {
      const found = findEventById(chart, eventId);
      if (!found) return;
      const event = found.event;
      switch (field) {
        case 'event-start-beat': {
          const start = beatValue(next);
          if (start > beatValue(event.endTime) + 1e-9) throw new Error('开始拍不能晚于结束拍');
          event.startTime = fromNumber(start);
          break;
        }
        case 'event-end-beat': {
          const end = beatValue(next);
          if (end < beatValue(event.startTime) - 1e-9) throw new Error('结束拍不能早于开始拍');
          event.endTime = fromNumber(end);
          break;
        }
        case 'event-start': event.start = next; break;
        case 'event-end': event.end = next; break;
        case 'event-easing-left': event.easingLeft = clamp(next, -10, 10); break;
        case 'event-easing-right': event.easingRight = clamp(next, -10, 10); break;
        case 'event-bezier':
          event.bezier = next ? 1 : 0;
          if (next && (!Array.isArray(event.bezierPoints) || event.bezierPoints.length !== 4)) event.bezierPoints = [0.33, 0, 0.67, 1];
          break;
        case 'event-bx1': event.bezierPoints[0] = clamp(next, 0, 1); event.bezier = 1; break;
        case 'event-by1': event.bezierPoints[1] = next; event.bezier = 1; break;
        case 'event-bx2': event.bezierPoints[2] = clamp(next, 0, 1); event.bezier = 1; break;
        case 'event-by2': event.bezierPoints[3] = next; event.bezier = 1; break;
        default: break;
      }
    });
  }

  onInspectorLiveInput() {
    // Reserved for future direct numeric scrubbing. Values are committed on
    // change so the undo stack stays predictable.
  }

  async runAction(action, data = {}) {
    if (!action || this.booting) return;
    switch (action) {
      case 'new-project': return this.openNewProjectModal();
      case 'open-library': return this.openLibraryModal();
      case 'open-project': return this.openProject(data.projectId);
      case 'import': this.els.fileImport.click(); return;
      case 'import-audio': this.els.fileAudio.click(); return;
      case 'import-background': this.els.fileBackground.click(); return;
      case 'import-note-skin': this.els.fileNoteSkin.click(); return;
      case 'open-note-skin': this.openNoteSkinModal(); return;
      case 'save': await this.saveCurrent({ auto: false, media: true }); return;
      case 'save-version': return this.openSaveVersionModal();
      case 'versions': return this.openVersionHistoryModal();
      case 'export': return this.openExportModal(data.format || this.lastExportFormat || 'pez');
      case 'open-demo': return this.openDemo();
      case 'open-book': window.open('./README.md', '_blank', 'noopener'); return;
      case 'docs': window.open('./README.md', '_blank', 'noopener'); return;
      case 'about': return this.openPreferencesModal('about');
      case 'preferences': return this.openPreferencesModal('appearance');
      case 'shortcuts': return this.openShortcutsModal();
      case 'undo': this.undo(); return;
      case 'redo': this.redo(); return;
      case 'copy': this.copySelection(); return;
      case 'cut': this.copySelection(); this.deleteSelected(); return;
      case 'paste': this.pasteClipboard(); return;
      case 'duplicate': this.duplicateSelected(); return;
      case 'delete-selection': this.deleteSelected(); return;
      case 'select-all-notes': this.selectAllNotes(); return;
      case 'select-all-events': this.selectAllEvents(); return;
      case 'chart-settings': return this.openChartSettingsModal();
      case 'add-line': this.addLine(); return;
      case 'delete-line': this.deleteLine(); return;
      case 'add-keyframe': this.addEventAtPlayhead(); return;
      case 'add-scale-tracks': this.addScaleTracks(); return;
      case 'add-layer': this.addLayer(); return;
      case 'remove-layer': this.removeLayer(); return;
      case 'toggle-line-visible': this.toggleLineVisible(data.line); return;
      case 'toggle-line-lock': this.toggleLineLock(data.line); return;
      case 'toggle-line-pin': {
        const targetId = data.line ?? (this.selection.kind === 'line' ? this.selection.lineId : this.activeLineId);
        const index = findLineIndexById(this.chart, targetId);
        if (index >= 0) this.setLinePinned(targetId, !this.chart.judgeLineList[index]._pinned);
        return;
      }
      case 'toggle-preview': this.setPreviewMode(!this.previewMode); return;
      case 'toggle-loop': this.setPref('loop', !this.prefs.loop); return;
      case 'toggle-graph': this.toggleGraph(); return;
      case 'workarea-start': this.setWorkAreaStart(); return;
      case 'workarea-end': this.setWorkAreaEnd(); return;
      case 'reset-workarea': this.resetWorkArea(); return;
      case 'ease-easy': case 'event-easy-ease': case 'events-easy-ease': this.applyEasingToSelected('easy'); return;
      case 'ease-in': this.applyEasingToSelected('ease-in'); return;
      case 'ease-out': this.applyEasingToSelected('ease-out'); return;
      case 'event-linear': case 'events-linear': this.applyEasingToSelected('linear'); return;
      case 'event-bezier': case 'events-bezier': this.applyEasingToSelected('bezier'); return;
      case 'open-easing': this.openEasingPicker(); return;
      case 'event-scale': this.openTimeScale(); return;
      case 'event-reverse': this.changeEventTime(1, true); return;
      case 'event-split': this.splitSelectedEvents(); return;
      case 'event-duplicate': case 'events-duplicate': this.duplicateSelected(); return;
      case 'event-delete': case 'events-delete':
        if (this.selection.kind === 'events') this.deleteSelected();
        return;
      case 'note-to-playhead': this.noteToPlayhead(); return;
      case 'note-duplicate': case 'notes-duplicate': this.duplicateSelected(); return;
      case 'note-delete': case 'notes-delete':
        if (this.selection.kind === 'notes') this.deleteSelected();
        return;
      case 'notes-set-type': this.setSelectedNoteType(Number(data.type)); return;
      case 'place-note-hint': this.setTool('tap'); this.toast('Tap 放置已开启：点击判定线或上方空白放置，Esc / V 返回选择。', 'info', 2800); return;
      case 'tool-select': this.setTool('select'); return;
      case 'tool-hand': this.setTool('hand'); return;
      case 'tool-zoom': this.setTool('zoom'); return;
      case 'tool-tap': this.setTool('tap'); return;
      case 'tool-drag': this.setTool('drag'); return;
      case 'tool-flick': this.setTool('flick'); return;
      case 'tool-hold': this.setTool('hold'); return;
      case 'play-pause': await this.togglePlayback(); return;
      case 'fit-view': this.fitViewer(); return;
      case 'viewer-zoom-in': this.zoomViewer(1.2); return;
      case 'viewer-zoom-out': this.zoomViewer(1 / 1.2); return;
      case 'timeline-zoom-in': this.zoomTimeline(1.25); return;
      case 'timeline-zoom-out': this.zoomTimeline(1 / 1.25); return;
      case 'timeline-fit': this.fitTimeline(); return;
      case 'toggle-background': this.setPref('showBackground', !this.prefs.showBackground); return;
      case 'toggle-grid': this.setPref('showGrid', !this.prefs.showGrid); return;
      case 'toggle-line-numbers': this.setPref('showLineNumbers', !this.prefs.showLineNumbers); return;
      case 'toggle-game-ui': this.setPref('showGameUI', !this.prefs.showGameUI); return;
      case 'toggle-hit-effects': this.setPref('showHitEffects', !this.prefs.showHitEffects); return;
      case 'toggle-project-panel': this.setPref('showProject', !this.prefs.showProject); return;
      case 'toggle-inspector': this.setPref('showInspector', !this.prefs.showInspector); return;
      case 'toggle-timeline': this.setPref('showTimeline', !this.prefs.showTimeline); return;
      case 'reset-layout':
        this.prefs.projectWidth = DEFAULT_PREFS.projectWidth;
        this.prefs.inspectorWidth = DEFAULT_PREFS.inspectorWidth;
        this.prefs.timelineHeight = DEFAULT_PREFS.timelineHeight;
        this.prefs.showProject = true; this.prefs.showInspector = true; this.prefs.showTimeline = true;
        this.savePrefs(); this.applyLayout(); this.updateAllUI();
        return;
      case 'diagnose-refresh':
        this.refreshDiagnostics();
        this.inspector.render();
        return;
      case 'close-modal': this.closeModal(); return;
      default:
        console.warn('[bpe] unknown action', action);
    }
  }

  onKeyDown(event) {
    const key = event.key;
    const target = event.target;
    if (this.modal) {
      if (key === 'Escape') { event.preventDefault(); this.closeModal(); }
      return;
    }
    if (key === 'Escape') {
      if (this.menu) { this.closeMenu(); return; }
      if (this.easingPopover) { this.closeEasingPicker(); return; }
      if (this.previewMode) { this.setPreviewMode(false); return; }
      if (!isEditableTarget(target) && this.timelineFocusLineId) { this.clearTimelineFocus(); return; }
      if (!isEditableTarget(target)) this.setTool('select');
      return;
    }
    if (this.menu || this.easingPopover) return;
    if (isEditableTarget(target)) return;
    if (this.booting) return;
    if (event.repeat && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(key)) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const shift = event.shiftKey;
    if (ctrl) {
      const lower = key.toLowerCase();
      if (key === 'F9' && shift) { event.preventDefault(); this.applyEasingToSelected('ease-out'); return; }
      if (lower === 'z') { event.preventDefault(); if (shift) this.redo(); else this.undo(); return; }
      if (lower === 'y') { event.preventDefault(); this.redo(); return; }
      if (lower === 's') { event.preventDefault(); if (shift) this.openSaveVersionModal(); else this.saveCurrent({ auto: false, media: true }); return; }
      if (lower === 'o') { event.preventDefault(); this.openLibraryModal(); return; }
      if (lower === 'i') { event.preventDefault(); this.els.fileImport.click(); return; }
      if (lower === 'k') { event.preventDefault(); this.openChartSettingsModal(); return; }
      if (lower === ',') { event.preventDefault(); this.openPreferencesModal('appearance'); return; }
      if (lower === 'c') { event.preventDefault(); this.copySelection(); return; }
      if (lower === 'x') { event.preventDefault(); this.copySelection(); this.deleteSelected(); return; }
      if (lower === 'v') { event.preventDefault(); this.pasteClipboard(); return; }
      if (lower === 'd') { event.preventDefault(); this.duplicateSelected(); return; }
      if (lower === 'a') { event.preventDefault(); if (shift) this.selectAllEvents(); else this.selectAllNotes(); return; }
      if (lower === 'n' && event.altKey) { event.preventDefault(); this.openNewProjectModal(); return; }
      return;
    }
    if (key === 'F5') { event.preventDefault(); this.setPreviewMode(!this.previewMode); return; }
    if (key === 'F1') { event.preventDefault(); this.openShortcutsModal(); return; }
    if (key === 'F2') { event.preventDefault(); this.clearSelection(); return; }
    if (key === 'F9') { event.preventDefault(); this.applyEasingToSelected(shift ? 'ease-in' : 'easy'); return; }
    if (key === 'F3' && shift) { event.preventDefault(); this.toggleGraph(); return; }
    if (key === 'PageUp' || key === 'PageDown') {
      event.preventDefault();
      this.stepFrames(key === 'PageUp' ? -1 : 1, { coarse: shift });
      return;
    }
    if (key === 'Home') { event.preventDefault(); this.setCurrentTime(0); return; }
    if (key === 'End') { event.preventDefault(); this.setCurrentTime(this.duration); return; }
    if (key === 'Delete' || key === 'Backspace') { event.preventDefault(); this.deleteSelected(); return; }
    if (key.startsWith('Arrow')) {
      event.preventDefault();
      const dx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
      const dy = key === 'ArrowUp' ? 1 : key === 'ArrowDown' ? -1 : 0;
      this.nudgeSelection(dx, dy, shift);
      return;
    }
    if (event.code === 'Space') {
      if (target?.closest?.('button')) return;
      event.preventDefault();
      this.togglePlayback().catch(error => this.reportError(error, 'play'));
      return;
    }
    if (shift && key === '/') { event.preventDefault(); this.fitViewer(); return; }
    const lower = key.toLowerCase();
    if (lower === 'v') { this.setTool('select'); return; }
    if (lower === 'h') { this.setTool('hand'); return; }
    if (lower === 'z') { this.setTool('zoom'); return; }
    if (lower === 'q') { this.setTool('tap'); return; }
    if (lower === 'w') { this.setTool('drag'); return; }
    if (lower === 'e') { this.setTool('flick'); return; }
    if (lower === 'r') { this.setTool('hold'); return; }
    if (lower === 'i') { this.addEventAtPlayhead(); return; }
    if (lower === 'j') { this.jumpKeyframe(-1); return; }
    if (lower === 'k') { this.jumpKeyframe(1); return; }
    if (lower === 'b') { this.setWorkAreaStart(); return; }
    if (lower === 'n') { this.setWorkAreaEnd(); return; }
    if (key === '=' || key === '+') { event.preventDefault(); this.zoomTimeline(1.25); return; }
    if (key === '-' || key === '_') { event.preventDefault(); this.zoomTimeline(1 / 1.25); return; }
  }

  /* ---------------------------------------------------------------------- */
  /* Toasts and modals                                                      */
  /* ---------------------------------------------------------------------- */

  toast(message, type = 'info', duration = 3000) {
    if (!this.els.toastRoot) return;
    const node = document.createElement('div');
    node.className = `toast is-${type}`;
    const iconName = type === 'error' ? 'error' : type === 'warn' ? 'warning' : type === 'success' ? 'check' : 'info';
    node.innerHTML = `${icon(iconName, 14)}<span>${escapeHtml(message)}</span>`;
    this.els.toastRoot.append(node);
    while (this.els.toastRoot.children.length > 4) this.els.toastRoot.firstElementChild.remove();
    setTimeout(() => {
      node.classList.add('is-out');
      setTimeout(() => node.remove(), 220);
    }, Math.max(800, duration));
  }

  openModal({ title, subtitle = '', iconName = 'settings', body = '', footer = '', size = '', onMount = null, onClose = null }) {
    this.closeModal();
    const root = this.els.modalRoot;
    root.innerHTML = `
      <div class="modal ${size === 'narrow' ? 'is-narrow' : size === 'wide' ? 'is-wide' : ''}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}" tabindex="-1">
        <div class="modal-header">
          <span class="modal-icon">${icon(iconName, 15)}</span>
          <div class="modal-title">${escapeHtml(title)}${subtitle ? `<span class="modal-subtitle">${escapeHtml(subtitle)}</span>` : ''}</div>
          <button type="button" class="modal-close" title="关闭 (Esc)" aria-label="关闭">${icon('close', 16)}</button>
        </div>
        <div class="modal-body">${body}</div>
        ${footer ? `<div class="modal-footer">${footer}</div>` : ''}
      </div>
    `;
    root.classList.add('is-open');
    const element = root.querySelector('.modal');
    const modal = { element, close: () => this.closeModal(), app: this, onClose };
    this.modal = modal;
    element.querySelector('.modal-close').addEventListener('click', () => this.closeModal());
    root.onclick = event => { if (event.target === root) this.closeModal(); };
    if (typeof onMount === 'function') onMount(modal, this);
    const first = element.querySelector('input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])');
    if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch { /* ignore */ } }, 20);
    return modal;
  }

  closeModal() {
    const modal = this.modal;
    if (!modal) return;
    this.modal = null;
    this.els.modalRoot.classList.remove('is-open');
    this.els.modalRoot.innerHTML = '';
    if (typeof modal.onClose === 'function') modal.onClose();
  }

  confirmDialog({ title, message, confirmLabel = '确定', cancelLabel = '取消', danger = false }) {
    return new Promise(resolve => {
      let settled = false;
      this.openModal({
        title,
        iconName: danger ? 'warning' : 'info',
        size: 'narrow',
        body: `<p class="modal-tip" style="font-size:11px;line-height:1.7;color:var(--text)">${escapeHtml(message)}</p>`,
        footer: `<button type="button" class="btn btn-quiet" data-confirm-cancel>${escapeHtml(cancelLabel)}</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm-ok>${escapeHtml(confirmLabel)}</button>`,
        onClose: () => { if (!settled) resolve(false); },
        onMount: modal => {
          modal.element.querySelector('[data-confirm-ok]').addEventListener('click', () => {
            settled = true;
            this.closeModal();
            resolve(true);
          });
          modal.element.querySelector('[data-confirm-cancel]').addEventListener('click', () => {
            settled = true;
            this.closeModal();
            resolve(false);
          });
        },
      });
    });
  }

  openEasingPicker(anchor = null) {
    const ref = this.selectedEvent();
    if (!ref) { this.toast('先选择一个关键帧。', 'info', 2000); return; }
    this.closeEasingPicker();
    const currentType = Number(ref.event.easingType ?? 1);
    const options = EASING_NAMES.map((name, index) => {
      const type = index + 1;
      return `<button type="button" class="easing-option ${!ref.event.bezier && currentType === type ? 'is-selected' : ''}" data-easing-type="${type}">
        <svg width="48" height="30" viewBox="0 0 64 32" aria-hidden="true"><path d="${easingPreviewPath(type, 64, 32, 4)}"/></svg>
        <span class="easing-option-text"><span>${String(type).padStart(2, '0')}</span>${escapeHtml(name)}</span>
      </button>`;
    }).join('');
    const element = document.createElement('div');
    element.className = 'easing-popover';
    element.innerHTML = `
      <div class="easing-popover-head"><span class="easing-popover-title">标准缓动</span><span class="easing-popover-sub">${ref.event.bezier ? '当前：Bézier' : 'RPE 29 种缓动'}</span></div>
      <div class="easing-grid">${options}</div>
      <button type="button" class="easing-option ${ref.event.bezier ? 'is-selected' : ''}" data-easing-bezier style="width:100%;margin-top:6px;border-top:1px solid var(--border);border-radius:0;padding-top:8px">
        <svg width="48" height="30" viewBox="0 0 64 32" aria-hidden="true"><path d="${easingPreviewPath(7, 64, 32, 4)}"/></svg>
        <span class="easing-option-text"><span>自定义</span>转换为 Bézier（可在图表编辑器拖动控制点）</span>
      </button>
    `;
    this.els.easingRoot.append(element);
    this.els.easingRoot.classList.add('is-open');
    const popRect = element.getBoundingClientRect();
    const rect = anchor?.getBoundingClientRect?.();
    const width = popRect.width || 338;
    const height = popRect.height || 320;
    let left = rect ? rect.left - width * 0.55 : (window.innerWidth - width) / 2;
    let top = rect ? rect.bottom + 6 : (window.innerHeight - height) / 2;
    left = clamp(left, 8, Math.max(8, window.innerWidth - width - 8));
    if (top + height > window.innerHeight - 8) top = Math.max(8, (rect ? rect.top : window.innerHeight / 2) - height - 6);
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    element.addEventListener('click', event => {
      const option = event.target.closest('[data-easing-type],[data-easing-bezier]');
      if (!option) return;
      if (option.hasAttribute('data-easing-bezier')) this.applyEasingToSelected('bezier');
      else this.applyEasingToSelected('standard', Number(option.dataset.easingType));
      this.closeEasingPicker();
    });
    this.easingPopover = { element, anchor, eventId: ref.event._id };
  }

  closeEasingPicker() {
    if (!this.easingPopover) return;
    this.els.easingRoot?.classList.remove('is-open');
    this.easingPopover.element.remove();
    this.easingPopover = null;
    this.els.easingRoot?.classList.remove('is-open');
  }

  clearEasingPicker() {
    this.closeEasingPicker();
  }

  refreshEasingFromSelection() {
    // The picker is a transient popover; the inspector preview comes from the
    // current event and is re-rendered on every commit.
  }

  jumpToDiagnostic(index) {
    const issue = this.diagnostics?.[index];
    if (!issue) return;
    const target = issue.target ?? {};
    if (target.lineId && findLineIndexById(this.chart, target.lineId) >= 0) {
      this.activeLineId = target.lineId;
      this.expandedLines.add(target.lineId);
      if (Number.isInteger(target.layerIndex)) this.activeLayers.set(target.lineId, target.layerIndex);
    }
    if (target.noteId) {
      const found = findNoteById(this.chart, target.noteId);
      if (found) {
        const factor = Number(found.line.bpmfactor ?? 1) || 1;
        try { this.setCurrentTime(this.tempo.seconds(found.note.startTime, factor)); } catch { /* ignore */ }
        this.selectNote(found.note._id, { lineId: found.line._id });
        return;
      }
    }
    if (target.eventId) {
      const found = findEventById(this.chart, target.eventId);
      if (found) {
        const factor = Number(found.line.bpmfactor ?? 1) || 1;
        try { this.setCurrentTime(this.tempo.seconds(found.event.startTime, factor)); } catch { /* ignore */ }
        this.selectEvent(found.event._id, {
          lineId: found.line._id, type: found.type, layerIndex: found.layerIndex,
        });
        return;
      }
    }
    if (target.lineId) {
      this.selectLine(target.lineId);
      if (target.type) this.focusTrack(target.lineId, target.type, Number(target.layerIndex ?? this.activeLayerForLine(target.lineId)));
      this.toast(issue.message, 'info', 2400);
    }
  }

  replaceIconPlaceholders() {
    // Compatibility hook: current inspector markup contains real inline SVG.
  }

  /* ---------------------------------------------------------------------- */
  /* Project library, new project, settings                                 */
  /* ---------------------------------------------------------------------- */

  async openLibraryModal() {
    try {
      this.projects = await store.listProjects();
    } catch (error) {
      this.toast(`项目库读取失败：${error.message}`, 'error', 3600);
      return;
    }
    const cards = this.projects.map(project => {
      const stats = project.stats ?? chartStats(project.chart);
      const cover = project.thumbnail ? `<img src="${escapeHtml(project.thumbnail)}" alt="">` : '<span class="library-cover-mark">BPE</span>';
      const search = `${project.name} ${project.chart?.META?.composer ?? ''} ${project.audioName ?? ''}`.toLowerCase();
      return `<article class="library-card" data-project-id="${escapeHtml(project.id)}" data-search="${escapeHtml(search)}">
        <div class="library-cover">${cover}</div>
        <div class="library-card-body">
          <div class="library-card-name">${escapeHtml(project.name || '未命名谱面')}</div>
          <div class="library-card-meta">${escapeHtml(project.chart?.META?.composer || '未知曲师')} · ${escapeHtml(project.chart?.META?.level || '未设置难度')}</div>
          <div class="library-card-foot">
            <span>${project.id === this.projectId ? '当前 · ' : ''}${stats.lines} 线 · ${stats.notes} 音符 · ${formatDate(project.updatedAt)}</span>
            <span class="library-card-actions">
              <button type="button" class="mini-btn" data-card-action="open">打开</button>
              <button type="button" class="mini-btn" data-card-action="delete">删除</button>
            </span>
          </div>
        </div>
      </article>`;
    }).join('');
    this.openModal({
      title: '项目库', subtitle: `${this.projects.length} 个项目`, iconName: 'library', size: 'wide',
      body: `
        <div class="library-toolbar">
          <label class="project-search-box">${icon('search', 13)}<input id="librarySearch" type="search" placeholder="搜索项目、曲师或素材…" autocomplete="off"></label>
          <span class="modal-tip" style="margin:0">本地 IndexedDB · 离线可用</span>
        </div>
        <div class="library-grid" id="libraryGrid">
          ${cards || `<div class="library-empty"><strong>项目库还是空的</strong><br>新建一个谱面，或导入 RPE JSON / PEZ 开始。</div>`}
          <div class="library-empty" id="librarySearchEmpty" hidden>没有匹配的项目。</div>
        </div>
      `,
      footer: `
        <span class="modal-footer-left">BPE 项目保存在当前浏览器，导出 PEZ 可携带音乐和曲绘。</span>
        <button type="button" class="btn btn-quiet" data-library-action="demo">${icon('project', 13)} 打开演示</button>
        <button type="button" class="btn" data-library-action="import">${icon('upload', 13)} 导入</button>
        <button type="button" class="btn btn-primary" data-library-action="new">${icon('plus', 13)} 新建谱面</button>
      `,
      onMount: (modal, app) => {
        const grid = modal.element.querySelector('#libraryGrid');
        const search = modal.element.querySelector('#librarySearch');
        const empty = modal.element.querySelector('#librarySearchEmpty');
        const openProjectById = async id => {
          app.closeModal();
          await app.openProject(id);
        };
        const deleteProjectById = async id => {
          const project = app.projects.find(entry => entry.id === id);
          if (!project) return;
          app.closeModal();
          const confirmed = await app.confirmDialog({
            title: '删除项目？',
            message: `“${project.name}”及其音乐、曲绘、命名版本将从本机项目库移除。此操作不能撤销。`,
            confirmLabel: '删除项目', danger: true,
          });
          if (!confirmed) { await app.openLibraryModal(); return; }
          try {
            const deletingCurrent = id === app.projectId;
            await store.deleteProject(id);
            try { localStorage.removeItem(VIEW_PREFIX + id); } catch { /* ignore */ }
            app.projects = await store.listProjects();
            if (deletingCurrent) {
              app.pause();
              app.stopAudioSource();
              app.projectId = null;
              app.project = null;
              if (app.projects.length) await app.openProject(app.projects[0].id);
              else {
                const newId = await app.seedDemo();
                app.projects = await store.listProjects();
                await app.openProject(newId);
              }
            } else {
              await app.openLibraryModal();
            }
          } catch (error) {
            app.toast(`删除失败：${error.message}`, 'error', 3600);
            await app.openLibraryModal();
          }
        };
        const filter = () => {
          const query = search.value.trim().toLowerCase();
          let visible = 0;
          for (const card of grid.querySelectorAll('.library-card')) {
            const match = !query || card.dataset.search.includes(query);
            card.style.display = match ? '' : 'none';
            if (match) visible += 1;
          }
          empty.hidden = visible > 0 || !query;
        };
        search?.addEventListener('input', filter);
        grid?.addEventListener('click', event => {
          const action = event.target.closest('[data-card-action]');
          const card = event.target.closest('.library-card');
          if (!card) return;
          if (action?.dataset.cardAction === 'delete') {
            deleteProjectById(card.dataset.projectId);
            return;
          }
          openProjectById(card.dataset.projectId);
        });
        modal.element.querySelectorAll('[data-library-action]').forEach(button => {
          button.addEventListener('click', async () => {
            const action = button.dataset.libraryAction;
            if (action === 'new') { app.closeModal(); app.openNewProjectModal(); return; }
            if (action === 'import') { app.closeModal(); app.els.fileImport.click(); return; }
            if (action === 'demo') { app.closeModal(); await app.openDemo(); }
          });
        });
      },
    });
  }

  openNewProjectModal() {
    this.openModal({
      title: '新建谱面', subtitle: '空白工程', iconName: 'plus', size: 'narrow',
      body: `
        <div class="project-settings-grid">
          <label class="field field-span"><span class="field-label">谱面名称</span><span class="field-control"><input class="input" id="np-name" type="text" value="未命名谱面" maxlength="120"></span></label>
          <label class="field"><span class="field-label">初始 BPM</span><span class="field-control"><input class="input mono" id="np-bpm" type="number" value="120" min="20" max="600" step="0.01"></span></label>
          <label class="field"><span class="field-label">时间轴时长（秒）</span><span class="field-control"><input class="input mono" id="np-duration" type="number" value="60" min="5" max="3600" step="1"></span></label>
          <label class="field"><span class="field-label">判定线数量</span><span class="field-control"><input class="input mono" id="np-lines" type="number" value="1" min="1" max="12" step="1"></span></label>
          <label class="field"><span class="field-label">难度标签</span><span class="field-control"><input class="input" id="np-level" type="text" value="" placeholder="例如 IN Lv.13"></span></label>
        </div>
        <p class="modal-tip">创建后可在“合成 → 合成设置”里继续修改信息、BPM 列表和偏移。新的谱面会保存在当前浏览器项目库。</p>
      `,
      footer: `<button type="button" class="btn btn-quiet" data-np-cancel>取消</button><button type="button" class="btn btn-primary" data-np-create>${icon('plus', 13)} 创建谱面</button>`,
      onMount: (modal, app) => {
        const create = async () => {
          const name = modal.element.querySelector('#np-name').value.trim() || '未命名谱面';
          const bpm = Number(modal.element.querySelector('#np-bpm').value);
          const duration = Number(modal.element.querySelector('#np-duration').value);
          const lines = clamp(Math.round(Number(modal.element.querySelector('#np-lines').value) || 1), 1, 12);
          const level = modal.element.querySelector('#np-level').value.trim();
          if (!(bpm > 0)) { app.toast('BPM 必须大于 0。', 'warn', 2200); return; }
          if (!(duration > 0)) { app.toast('时长必须大于 0。', 'warn', 2200); return; }
          const id = uid('prj');
          const chart = createChart(name);
          chart.META.level = level;
          chart.BPMList = [{ bpm, startTime: [0, 0, 1] }];
          chart.judgeLineGroup = ['Default'];
          for (let index = 1; index < lines; index++) {
            chart.judgeLineList.push(createLine(`判定线 ${index + 1}`, LABEL_NAMES[index % LABEL_NAMES.length]));
          }
          const now = Date.now();
          const record = {
            id, name, chart, createdAt: now, updatedAt: now,
            thumbnail: null, audioName: '', audioDuration: 0, backgroundName: '',
            duration, lastTime: 0, workArea: { start: 0, end: duration }, stats: chartStats(chart),
          };
          try {
            await store.putProject(record);
            app.projects.push(record);
            app.closeModal();
            await app.openProject(id);
            app.toast(`已创建「${name}」。`, 'success', 1800);
          } catch (error) {
            app.toast(`创建失败：${error.message}`, 'error', 3600);
          }
        };
        modal.element.querySelector('[data-np-create]').addEventListener('click', create);
        modal.element.querySelector('[data-np-cancel]').addEventListener('click', () => app.closeModal());
        modal.element.querySelectorAll('input').forEach(input => input.addEventListener('keydown', event => {
          if (event.key === 'Enter') { event.preventDefault(); create(); }
        }));
      },
    });
  }

  openChartSettingsModal() {
    if (!this.project) return;
    const draft = cloneChart(this.chart);
    const rowHtml = (beat, bpm) => `<div class="bpm-row" data-bpm-row>
      <input class="input" data-bpm-beat value="${escapeHtml(formatBeat(beat))}" placeholder="拍，如 0 或 8:1/2">
      <input class="input mono" data-bpm-value type="number" value="${escapeHtml(bpm)}" step="0.01" min="0.01">
      <button type="button" class="icon-btn" data-remove-bpm title="删除这个速度标记">${icon('trash', 13)}</button>
    </div>`;
    this.openModal({
      title: '合成设置', subtitle: `${this.chart.META.name}`, iconName: 'settings',
      body: `
        <div class="project-settings-grid">
          <label class="field field-span"><span class="field-label">谱面名称</span><span class="field-control"><input class="input" id="cs-name" value="${escapeHtml(this.chart.META.name)}"></span></label>
          <label class="field"><span class="field-label">曲师</span><span class="field-control"><input class="input" id="cs-composer" value="${escapeHtml(this.chart.META.composer || '')}"></span></label>
          <label class="field"><span class="field-label">谱师</span><span class="field-control"><input class="input" id="cs-charter" value="${escapeHtml(this.chart.META.charter || '')}"></span></label>
          <label class="field"><span class="field-label">难度</span><span class="field-control"><input class="input" id="cs-level" value="${escapeHtml(this.chart.META.level || '')}"></span></label>
          <label class="field"><span class="field-label">音乐偏移（毫秒）</span><span class="field-control"><input class="input mono" id="cs-offset" type="number" step="1" value="${escapeHtml(this.chart.META.offset ?? 0)}"></span></label>
          <label class="field"><span class="field-label">音乐文件名</span><span class="field-control"><input class="input" id="cs-song" value="${escapeHtml(this.chart.META.song || '')}"></span></label>
          <label class="field"><span class="field-label">曲绘文件名</span><span class="field-control"><input class="input" id="cs-illustration" value="${escapeHtml(this.chart.META.illustration || '')}"></span></label>
          <label class="field"><span class="field-label">背景文件名</span><span class="field-control"><input class="input" id="cs-background" value="${escapeHtml(this.chart.META.background || '')}"></span></label>
        </div>
        <div class="prefs-section" style="margin-top:16px">
          <h3 style="margin-top:0">BPM 列表</h3>
          <p>拍数使用 <code>12:1/2</code> 或小数写法。修改 BPM 会改变谱面物件与音乐对齐的绝对时间。</p>
          <div id="cs-bpm-rows" style="margin-top:8px">${draft.BPMList.map(point => rowHtml(point.startTime, point.bpm)).join('')}</div>
          <div class="bpm-detect-row">
            <button type="button" class="btn btn-quiet" id="cs-add-bpm">${icon('plus', 13)} 添加速度标记</button>
            <button type="button" class="btn btn-quiet" id="cs-detect-bpm">${icon('audio', 13)} 检测音乐 BPM</button>
          </div>
          <p class="modal-tip">BPM 检测分析当前项目的音乐，结果不会自动写入谱面；确认数值后点击“应用设置”才会生效。</p>
          <div id="cs-bpm-detect-result" class="bpm-detect-result" hidden></div>
        </div>
        <p class="modal-tip">当前项目素材：${escapeHtml(this.media.audioName || '无音乐')} · ${escapeHtml(this.media.backgroundName || '无曲绘')}。替换素材请关闭此窗口后使用项目面板或“文件 → 导入”。</p>
      `,
      footer: `<button type="button" class="btn btn-quiet" data-cs-cancel>取消</button><button type="button" class="btn btn-primary" data-cs-apply>${icon('check', 13)} 应用设置</button>`,
      onMount: (modal, app) => {
        const rows = modal.element.querySelector('#cs-bpm-rows');
        const addRow = (beatText, bpm) => {
          const wrapper = document.createElement('div');
          wrapper.innerHTML = rowHtml(beatText, bpm);
          const node = wrapper.firstElementChild;
          rows.append(node);
          node.querySelector('[data-bpm-beat]')?.focus();
        };
        modal.element.querySelector('#cs-add-bpm').addEventListener('click', () => {
          const last = rows.lastElementChild;
          let nextBeat = 0;
          let lastBpm = 120;
          if (last) {
            try { nextBeat = beatValue(parseBeat(last.querySelector('[data-bpm-beat]').value)) + 4; } catch { nextBeat = 4; }
            lastBpm = Number(last.querySelector('[data-bpm-value]').value) || 120;
          }
          addRow(nextBeat, lastBpm);
        });
        const detectButton = modal.element.querySelector('#cs-detect-bpm');
        const detectResult = modal.element.querySelector('#cs-bpm-detect-result');
        const useDetectedBpm = (value, sourceLabel) => {
          const bpm = Math.max(0.01, Math.round(Number(value) * 100) / 100);
          if (!Number.isFinite(bpm)) return;
          let target = [...rows.querySelectorAll('[data-bpm-row]')].find(row => {
            try { return Math.abs(beatValue(parseBeat(row.querySelector('[data-bpm-beat]').value))) < 1e-7; }
            catch { return false; }
          });
          if (!target) {
            addRow(0, bpm);
            target = rows.lastElementChild;
          }
          target.querySelector('[data-bpm-value]').value = String(bpm);
          app.toast(`已填入 ${sourceLabel}：${bpm} BPM。点击“应用设置”后生效。`, 'info', 2600);
        };
        detectButton?.addEventListener('click', async () => {
          if (!app.media.audioBuffer) {
            app.toast('当前项目没有可分析的音乐，请先导入音乐。', 'warn', 2800);
            return;
          }
          const original = detectButton.innerHTML;
          detectButton.disabled = true;
          detectButton.innerHTML = '分析音乐中…';
          detectResult.hidden = true;
          await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
          try {
            const result = detectBpmFromAudioBuffer(app.media.audioBuffer);
            if (!modal.element.isConnected) return;
            const confidence = Math.round(result.confidence * 100);
            detectResult.innerHTML = `<div class="bpm-detect-main"><strong>${result.bpm.toFixed(2)} BPM</strong><span>置信度 ${confidence}% · 可在下方微调后应用</span></div>
              <div class="bpm-detect-actions">
                <button type="button" class="mini-btn" data-bpm-use="${result.bpm}">采用 ${result.bpm.toFixed(2)}</button>
                <button type="button" class="mini-btn" data-bpm-use="${(result.bpm * 2).toFixed(2)}">×2 → ${(result.bpm * 2).toFixed(2)}</button>
                <button type="button" class="mini-btn" data-bpm-use="${(result.bpm / 2).toFixed(2)}">÷2 → ${(result.bpm / 2).toFixed(2)}</button>
              </div>`;
            detectResult.hidden = false;
            app.toast(`检测到 ${result.bpm.toFixed(2)} BPM（置信度 ${confidence}%）。`, 'success', 2600);
          } catch (error) {
            console.error(error);
            if (modal.element.isConnected) {
              detectResult.innerHTML = `<div class="bpm-detect-main"><span>${escapeHtml(error.message || 'BPM 检测失败')}</span></div>`;
              detectResult.hidden = false;
            }
            app.toast(`BPM 检测失败：${error.message}`, 'error', 3600);
          } finally {
            if (detectButton.isConnected) {
              detectButton.disabled = false;
              detectButton.innerHTML = original;
            }
          }
        });
        detectResult.addEventListener('click', event => {
          const button = event.target.closest('[data-bpm-use]');
          if (!button) return;
          const value = Number(button.dataset.bpmUse);
          const label = button.textContent.trim();
          useDetectedBpm(value, label);
        });
        rows.addEventListener('click', event => {
          const remove = event.target.closest('[data-remove-bpm]');
          if (!remove) return;
          if (rows.children.length <= 1) { app.toast('至少保留一个速度标记。', 'warn', 2000); return; }
          remove.closest('[data-bpm-row]')?.remove();
        });
        modal.element.querySelector('[data-cs-cancel]').addEventListener('click', () => app.closeModal());
        modal.element.querySelector('[data-cs-apply]').addEventListener('click', () => {
          const value = id => modal.element.querySelector(`#${id}`)?.value ?? '';
          const bpmList = [];
          try {
            for (const row of rows.querySelectorAll('[data-bpm-row]')) {
              const startTime = parseBeat(row.querySelector('[data-bpm-beat]').value);
              const bpm = Number(row.querySelector('[data-bpm-value]').value);
              if (!(bpm > 0)) throw new Error('BPM 必须大于 0');
              bpmList.push({ bpm, startTime });
            }
          } catch (error) {
            app.toast(error.message, 'warn', 2600);
            return;
          }
          if (!bpmList.length) { app.toast('至少需要一个速度标记。', 'warn', 2200); return; }
          bpmList.sort((left, right) => beatValue(left.startTime) - beatValue(right.startTime));
          const offset = Number(value('cs-offset'));
          if (!Number.isFinite(offset)) { app.toast('音乐偏移必须是数字。', 'warn', 2200); return; }
          const result = app.commit('修改合成设置', chart => {
            chart.META.name = value('cs-name').trim() || '未命名谱面';
            chart.META.composer = value('cs-composer').trim();
            chart.META.charter = value('cs-charter').trim();
            chart.META.level = value('cs-level').trim();
            chart.META.offset = offset;
            chart.META.song = value('cs-song').trim();
            chart.META.illustration = value('cs-illustration').trim();
            chart.META.background = value('cs-background').trim();
            chart.BPMList = bpmList;
          });
          if (result.ok) {
            app.closeModal();
            app.toast('合成设置已更新。', 'success', 1800);
          }
        });
      },
    });
  }

  themeCardsHtml() {
    return THEMES.map(theme => `<button type="button" class="theme-card ${this.prefs.theme === theme.id ? 'is-active' : ''}" data-theme-card="${theme.id}">
      <span class="theme-swatches">${theme.colors.map(color => `<span style="background:${color}"></span>`).join('')}</span>
      <span class="theme-name">${escapeHtml(theme.name)}</span>
    </button>`).join('');
  }

  prefToggle(key, label, description) {
    return `<div class="prefs-row"><div class="prefs-row-label"><strong>${escapeHtml(label)}</strong><small>${escapeHtml(description)}</small></div><label class="check-field"><input type="checkbox" data-pref-key="${key}" ${this.prefs[key] ? 'checked' : ''}><span></span></label></div>`;
  }

  openPreferencesModal(initialSection = 'appearance') {
    let section = initialSection;
    const sections = [
      ['appearance', '外观', 'palette'],
      ['view', '视图与播放', 'eye'],
      ['workspace', '工作区与保存', 'panelLeft'],
      ['about', '关于 BPE', 'info'],
    ];
    const body = `
      <div class="prefs-layout">
        <nav class="prefs-nav" aria-label="首选项分类">
          ${sections.map(([id, label, iconName]) => `<button type="button" data-prefs-section="${id}" class="${id === section ? 'is-active' : ''}">${icon(iconName, 13)} ${escapeHtml(label)}</button>`).join('')}
        </nav>
        <div class="prefs-content">
          <section class="prefs-section" data-prefs-panel="appearance" ${section === 'appearance' ? '' : 'hidden'}>
            <h3>界面皮肤</h3>
            <p>皮肤只改变编辑器外观，不影响查看器里的谱面、音符和画布颜色。切换立即生效并保存在本机。</p>
            <div class="theme-grid" id="themeGrid">${this.themeCardsHtml()}</div>
            <p class="modal-tip">参考 BetterEffects 的 BAE / Adobe / VS Code / Codex / Claude / One Dark / Dracula / Nord 配色。BPE 为独立项目，与 Adobe 没有关联。</p>
          </section>
          <section class="prefs-section" data-prefs-panel="view" ${section === 'view' ? '' : 'hidden'}>
            <h3>视图与播放</h3>
            <p>这些选项同时影响编辑视口、合成舞台与播放预览。</p>
            ${this.prefToggle('showBackground', '显示背景', '在合成视口中绘制曲绘或内置舞台背景。')}
            ${this.prefToggle('showGrid', '显示网格', '在合成视口中叠加 150 单位参考网格。')}
            ${this.prefToggle('showLineNumbers', '显示判定线线号', '在编辑视口中显示线号与当前线名称。')}
            ${this.prefToggle('showGameUI', '显示游戏 UI', '在编辑视口中叠加分数、连击和进度条。试玩模式始终显示。')}
            ${this.prefToggle('showHitEffects', '显示打击特效', '在音符命中时显示光环与粒子。')}
            ${this.prefToggle('loop', '循环工作区', '播放到工作区终点后回到起点。也可用播放栏的循环按钮切换。')}
            <div class="prefs-row">
              <div class="prefs-row-label"><strong>舞台纵横比</strong><small>与 RPE 预览类似，1350×900 的基准舞台会按比例适配。</small></div>
              <select class="select" style="width:150px" data-pref-key="viewerAspect">
                <option value="${4 / 3}" ${this.prefs.viewerAspect === 4 / 3 ? 'selected' : ''}>4:3</option>
                <option value="1.5" ${this.prefs.viewerAspect === 1.5 ? 'selected' : ''}>3:2（RPE）</option>
                <option value="${16 / 9}" ${this.prefs.viewerAspect === 16 / 9 ? 'selected' : ''}>16:9</option>
              </select>
            </div>
          </section>
          <section class="prefs-section" data-prefs-panel="workspace" ${section === 'workspace' ? '' : 'hidden'}>
            <h3>工作区与保存</h3>
            ${this.prefToggle('showProject', '显示项目面板', '左侧项目与素材树。')}
            ${this.prefToggle('showInspector', '显示属性面板', '右侧属性、效果预设与检查。')}
            ${this.prefToggle('showTimeline', '显示时间轴', '底部时间轴与图表编辑器。')}
            ${this.prefToggle('autoSave', '自动保存', '停止编辑约 1.2 秒后自动写入项目库，失败时保留未保存标记。')}
            <div class="button-row">
              <button type="button" class="btn btn-quiet" data-prefs-reset-layout>${icon('refresh', 13)} 重置面板布局</button>
            </div>
          </section>
          <section class="prefs-section" data-prefs-panel="about" ${section === 'about' ? '' : 'hidden'}>
            <div class="about-card">
              <img class="about-mark" src="./assets/logo.svg" alt="">
              <div>
                <div class="eyebrow">TOOL FOR MAPPERS</div>
                <h2>Better Phigros Editor</h2>
                <p>BPE 0.2.0 — 用 BAE 式动效工作区制作 Phigros 谱面。判定线是图层，事件是关键帧，音符与判定线事件都在同一个合成里预览。</p>
              </div>
            </div>
            <p>功能实现参考了两个公开项目的思想与交互方式：</p>
            <div class="about-links">
              <a href="https://github.com/kclg-YSJ/rpe-next" target="_blank" rel="noopener">Re:PhiEdit Next · RPE 格式、29 种缓动、事件与预览原理</a>
              <a href="https://github.com/FELIXDAD/BetterEffects" target="_blank" rel="noopener">BetterEffects (BAE) · 项目库 / 查看器 / 属性 / 时间轴工作区、图表编辑器与皮肤</a>
            </div>
            <p class="modal-tip">BPE 是独立实现，使用原创代码、原创演示音频与曲绘；不包含两个参考项目的源码、图标或素材。Phigros 是 Pigeon Games 的产品；BPE 不是官方工具。</p>
            <div class="button-row"><button type="button" class="btn btn-quiet" data-prefs-shortcuts>${icon('keyboard', 13)} 查看快捷键</button></div>
          </section>
        </div>
      </div>
    `;
    this.openModal({
      title: '首选项', subtitle: '即时生效并保存在本机', iconName: 'settings', size: 'wide', body,
      footer: `<span class="modal-footer-left">设置只影响编辑器的显示与操作，不写入谱面数据。</span><button type="button" class="btn btn-primary" data-prefs-close>完成</button>`,
      onMount: (modal, app) => {
        const nav = modal.element.querySelector('.prefs-nav');
        const showSection = id => {
          section = id;
          nav.querySelectorAll('[data-prefs-section]').forEach(button => button.classList.toggle('is-active', button.dataset.prefsSection === id));
          modal.element.querySelectorAll('[data-prefs-panel]').forEach(panel => { panel.hidden = panel.dataset.prefsPanel !== id; });
        };
        nav.addEventListener('click', event => {
          const button = event.target.closest('[data-prefs-section]');
          if (button) showSection(button.dataset.prefsSection);
        });
        modal.element.querySelector('#themeGrid')?.addEventListener('click', event => {
          const card = event.target.closest('[data-theme-card]');
          if (!card) return;
          app.applyTheme(card.dataset.themeCard);
          modal.element.querySelectorAll('[data-theme-card]').forEach(entry => entry.classList.toggle('is-active', entry === card));
        });
        modal.element.addEventListener('change', event => {
          const input = event.target.closest('[data-pref-key]');
          if (!input) return;
          const key = input.dataset.prefKey;
          const value = input.type === 'checkbox' ? input.checked : input.value;
          app.setPref(key, value);
          if (key === 'theme') {
            modal.element.querySelectorAll('[data-theme-card]').forEach(entry => entry.classList.toggle('is-active', entry.dataset.themeCard === value));
          }
        });
        modal.element.querySelector('[data-prefs-reset-layout]')?.addEventListener('click', () => {
          app.prefs.projectWidth = DEFAULT_PREFS.projectWidth;
          app.prefs.inspectorWidth = DEFAULT_PREFS.inspectorWidth;
          app.prefs.timelineHeight = DEFAULT_PREFS.timelineHeight;
          app.prefs.showProject = true; app.prefs.showInspector = true; app.prefs.showTimeline = true;
          app.savePrefs();
          app.applyLayout();
          app.updateAllUI();
          modal.element.querySelectorAll('[data-pref-key]').forEach(input => {
            if (input.type === 'checkbox') input.checked = Boolean(app.prefs[input.dataset.prefKey]);
          });
        });
        modal.element.querySelector('[data-prefs-shortcuts]')?.addEventListener('click', () => {
          app.closeModal();
          app.openShortcutsModal();
        });
        modal.element.querySelector('[data-prefs-close]')?.addEventListener('click', () => app.closeModal());
        if (section === 'about') showSection('about');
      },
    });
  }

  openShortcutsModal() {
    const body = SHORTCUT_GROUPS.map(group => `
      <section class="shortcut-group">
        <h3>${escapeHtml(group.title)}</h3>
        <div class="shortcut-grid">
          ${group.rows.map(([label, keys]) => `<div class="shortcut-row"><span>${escapeHtml(label)}</span><kbd>${escapeHtml(keys)}</kbd></div>`).join('')}
        </div>
      </section>
    `).join('');
    this.openModal({
      title: '键盘快捷键', subtitle: 'RPE 音符键位 + BAE 时间轴操作', iconName: 'keyboard', size: 'wide',
      body,
      footer: `<button type="button" class="btn btn-primary" data-shortcuts-close>知道了</button>`,
      onMount: modal => modal.element.querySelector('[data-shortcuts-close]').addEventListener('click', () => this.closeModal()),
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Named versions                                                         */
  /* ---------------------------------------------------------------------- */

  openSaveVersionModal() {
    if (!this.projectId) return;
    const suggestion = `版本 ${formatDate(Date.now())}`;
    this.openModal({
      title: '保存命名版本', subtitle: this.chart.META.name, iconName: 'save', size: 'narrow',
      body: `
        <label class="field"><span class="field-label">版本名称</span><span class="field-control"><input class="input" id="sv-name" value="${escapeHtml(suggestion)}" maxlength="120"></span></label>
        <p class="modal-tip">命名版本保存当前谱面快照（音符、判定线、事件与 BPM）；音乐、曲绘等素材仍随项目保存，恢复版本不会替换素材。之后随时可在“文件 → 版本历史”恢复。</p>
      `,
      footer: `<button type="button" class="btn btn-quiet" data-sv-cancel>取消</button><button type="button" class="btn btn-primary" data-sv-save>${icon('save', 13)} 保存版本</button>`,
      onMount: (modal, app) => {
        const save = async () => {
          const name = modal.element.querySelector('#sv-name').value.trim() || suggestion;
          try {
            await store.putVersion({
              id: uid('ver'), projectId: app.projectId, name, createdAt: Date.now(), chart: cloneChart(app.chart),
            });
            app.closeModal();
            app.toast(`已保存版本「${name}」。`, 'success', 2200);
          } catch (error) {
            app.toast(`保存版本失败：${error.message}`, 'error', 3600);
          }
        };
        modal.element.querySelector('[data-sv-save]').addEventListener('click', save);
        modal.element.querySelector('[data-sv-cancel]').addEventListener('click', () => app.closeModal());
        modal.element.querySelector('#sv-name')?.addEventListener('keydown', event => {
          if (event.key === 'Enter') { event.preventDefault(); save(); }
        });
      },
    });
  }

  async openVersionHistoryModal() {
    if (!this.projectId) return;
    let versions = [];
    try {
      versions = await store.listVersions(this.projectId);
    } catch (error) {
      this.toast(`读取版本失败：${error.message}`, 'error', 3200);
      return;
    }
    const items = versions.map(version => {
      const stats = chartStats(version.chart);
      return `<div class="version-item" data-version-id="${escapeHtml(version.id)}">
        <div class="version-item-text">
          <span class="version-item-name">${escapeHtml(version.name)}</span>
          <span class="version-item-meta">${stats.lines} 线 · ${stats.notes} 音符 · ${formatDate(version.createdAt)}</span>
        </div>
        <button type="button" class="mini-btn" data-version-action="restore">恢复</button>
        <button type="button" class="mini-btn" data-version-action="delete">删除</button>
      </div>`;
    }).join('');
    this.openModal({
      title: '版本历史', subtitle: `${this.chart.META.name} · ${versions.length} 个版本`, iconName: 'refresh', size: 'wide',
      body: versions.length
        ? `<div class="version-history">${items}</div>`
        : `<div class="empty-state"><span class="empty-mark">${icon('refresh', 26)}</span><strong>还没有命名版本</strong><p>使用“保存命名版本”为当前谱面留一个可回退的快照。版本快照保存在本机项目库中。</p></div>`,
      footer: `<span class="modal-footer-left">恢复版本会替换当前谱面，可用撤销回到恢复前。</span><button type="button" class="btn btn-quiet" data-version-save>${icon('save', 13)} 保存当前版本</button><button type="button" class="btn btn-primary" data-version-close>关闭</button>`,
      onMount: (modal, app) => {
        modal.element.querySelector('[data-version-close]')?.addEventListener('click', () => app.closeModal());
        modal.element.querySelector('[data-version-save]')?.addEventListener('click', () => {
          app.closeModal();
          app.openSaveVersionModal();
        });
        modal.element.querySelector('.version-history')?.addEventListener('click', async event => {
          const button = event.target.closest('[data-version-action]');
          const item = event.target.closest('[data-version-id]');
          if (!button || !item) return;
          const version = versions.find(entry => entry.id === item.dataset.versionId);
          if (!version) return;
          if (button.dataset.versionAction === 'restore') {
            app.closeModal();
            await app.restoreVersion(version);
          } else {
            app.closeModal();
            const confirmed = await app.confirmDialog({
              title: '删除版本？', message: `“${version.name}”将从版本历史中移除。`, confirmLabel: '删除版本', danger: true,
            });
            if (!confirmed) { await app.openVersionHistoryModal(); return; }
            try {
              await store.deleteVersion(version.id);
              app.toast('版本已删除。', 'info', 1800);
            } catch (error) {
              app.toast(`删除版本失败：${error.message}`, 'error', 3200);
            }
            await app.openVersionHistoryModal();
          }
        });
      },
    });
  }

  async restoreVersion(version) {
    if (!version?.chart) return;
    try {
      const before = cloneChart(this.chart);
      const restored = normalizeChart(version.chart);
      this.chart = restored;
      this.pushUndo(before, `恢复版本：${version.name}`);
      this.markDirty();
      this.finishChartChange();
      this.toast(`已恢复版本「${version.name}」，可撤销。`, 'success', 2600);
    } catch (error) {
      this.toast(`恢复版本失败：${error.message}`, 'error', 3600);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Media import                                                           */
  /* ---------------------------------------------------------------------- */

  syncMediaMeta(fields) {
    const apply = chart => {
      if (!chart?.META) return;
      if ('song' in fields) chart.META.song = fields.song;
      if ('background' in fields) chart.META.background = fields.background;
      if ('illustration' in fields) chart.META.illustration = fields.illustration;
    };
    apply(this.chart);
    for (const entry of [...this.history.undo, ...this.history.redo]) apply(entry.chart);
  }

  async importAudioFile(file) {
    if (!this.projectId) return;
    try {
      this.showBusy('正在导入音乐', file.name);
      const blob = file.slice(0, file.size, file.type || mimeForFile(file.name));
      const buffer = await this.decodeAudioBlob(blob);
      const peaks = this.computePeaks(buffer);
      let spectrum = null;
      try {
        spectrum = computeSpectrogram(buffer);
      } catch (error) {
        console.warn('[bpe] spectrogram generation failed', error);
      }
      this.pause();
      this.media.audioBlob = blob;
      this.media.audioName = file.name;
      this.media.audioBuffer = buffer;
      this.media.audioDuration = buffer.duration;
      this.media.audioPeaks = peaks;
      this.media.audioSpectrum = spectrum;
      this.mediaDirty = true;
      this.syncMediaMeta({ song: file.name });
      this.markDirty();
      this.finishChartChange();
      await this.saveCurrent({ auto: false, media: true, silent: true });
      this.toast(`已导入音乐「${file.name}」，${formatNumber(buffer.duration, 2)} 秒。`, 'success', 2600);
    } catch (error) {
      console.error(error);
      this.toast(`音乐导入失败：${error.message}`, 'error', 4200);
    } finally {
      this.hideBusy();
    }
  }

  async importBackgroundFile(file) {
    if (!this.projectId) return;
    try {
      this.showBusy('正在导入曲绘', file.name);
      const blob = file.slice(0, file.size, file.type || mimeForFile(file.name));
      const image = await this.loadImageBlob(blob);
      const thumbnail = this.makeThumbnail(image);
      this.media.backgroundBlob = blob;
      this.media.backgroundName = file.name;
      this.media.backgroundImage = image;
      this.media.backgroundWidth = image.naturalWidth;
      this.media.backgroundHeight = image.naturalHeight;
      this.mediaDirty = true;
      if (thumbnail && this.project) this.project.thumbnail = thumbnail;
      this.syncMediaMeta({ background: file.name, illustration: file.name });
      this.markDirty();
      this.finishChartChange();
      await this.saveCurrent({ auto: false, media: true, silent: true });
      this.toast(`已导入曲绘「${file.name}」。`, 'success', 2400);
    } catch (error) {
      console.error(error);
      this.toast(`曲绘导入失败：${error.message}`, 'error', 4200);
    } finally {
      this.hideBusy();
    }
  }

  imagePreviewDataUrl(image, maxWidth = 220, maxHeight = 84) {
    if (!image) return '';
    try {
      const width = Math.max(1, image.naturalWidth || 1);
      const height = Math.max(1, image.naturalHeight || 1);
      const factor = Math.min(1, maxWidth / width, maxHeight / height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * factor));
      canvas.height = Math.max(1, Math.round(height * factor));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } catch {
      return '';
    }
  }

  async importNoteSkinFile(file) {
    if (!this.projectId || !file) return;
    try {
      this.showBusy('正在导入音符材质包', file.name);
      const blob = file.slice(0, file.size, file.type || 'application/zip');
      const skin = await this.loadNoteSkinBlob(blob, file.name);
      this.media.noteSkinBlob = blob;
      this.media.noteSkin = skin;
      this.media.noteSkinName = skin.meta.name;
      this.mediaDirty = true;
      this.markDirty();
      this.finishChartChange();
      await this.saveCurrent({ auto: false, media: true, silent: true });
      this.toast(`已导入音符材质「${skin.meta.name}」：${Object.keys(skin.images).length} 张图片。`, 'success', 2800);
    } catch (error) {
      console.error(error);
      this.toast(`音符材质包导入失败：${error.message}`, 'error', 5200);
    } finally {
      this.hideBusy();
    }
  }

  async clearNoteSkin() {
    if (!this.projectId) return;
    this.media.noteSkinBlob = null;
    this.media.noteSkin = null;
    this.media.noteSkinName = '';
    this.mediaDirty = true;
    this.markDirty();
    this.finishChartChange();
    await this.saveCurrent({ auto: false, media: true, silent: true });
    this.toast('已清除当前项目的音符材质。', 'info', 2200);
  }

  openNoteSkinModal() {
    const skin = this.media.noteSkin;
    const emptyBody = '<div class="hint-box compact"><p>还没有为当前项目导入音符材质。导入后，查看器会在 Tap / Drag / Flick / Hold 上使用材质包图片；缺少双押变体时会回退到普通图片。</p></div>';
    const imageCards = skin
      ? [['click', 'Tap'], ['clickMh', 'Tap 双押'], ['drag', 'Drag'], ['flick', 'Flick'], ['hold', 'Hold'], ['holdMh', 'Hold 双押'], ['hitFx', '打击特效']]
        .filter(([key]) => skin.images[key])
        .map(([key, label]) => {
          const preview = this.imagePreviewDataUrl(skin.images[key]);
          return `<div class="note-skin-card"><div class="note-skin-preview">${preview ? `<img src="${preview}" alt="">` : icon('image', 24)}</div><strong>${escapeHtml(label)}</strong><span>${escapeHtml(skin.imageNames?.[key] ?? skin.images[key].name ?? key)}</span></div>`;
        }).join('')
      : '';
    const body = skin ? `
      <div class="note-skin-info">
        <div class="eyebrow">音符材质 / NOTE RESOURCE PACK</div>
        <h2>${escapeHtml(skin.meta.name)}</h2>
        <p class="note-skin-byline">${escapeHtml(skin.meta.author || '未署名作者')}${skin.meta.description ? ` · ${escapeHtml(skin.meta.description)}` : ''}</p>
        <p class="modal-tip">格式：Phira / prpr ZIP · 文件：${escapeHtml(this.media.noteSkinName || skin.fileName || '')} · Hold 头部/尾部 atlas：${skin.meta.holdAtlas.map(value => Math.round(value)).join(' / ')} px</p>
        <div class="note-skin-grid">${imageCards}</div>
      </div>
    ` : emptyBody;
    this.openModal({
      title: '音符材质', subtitle: 'Phira / prpr ZIP 资源包', iconName: 'star', size: 'wide', body,
      footer: `<span class="modal-footer-left">材质包保存在当前项目中，不写入 RPE JSON；替换音乐/曲绘不会影响它。</span>
        <button type="button" class="btn btn-quiet" data-note-skin-close>关闭</button>
        ${skin ? '<button type="button" class="btn btn-danger" data-note-skin-clear>清除材质</button>' : ''}
        <button type="button" class="btn btn-primary" data-note-skin-import>${icon('upload', 13)} ${skin ? '替换材质包' : '导入材质包'}</button>`,
      onMount: (modal, app) => {
        modal.element.querySelector('[data-note-skin-close]')?.addEventListener('click', () => app.closeModal());
        modal.element.querySelector('[data-note-skin-import]')?.addEventListener('click', () => {
          app.closeModal();
          app.els.fileNoteSkin.click();
        });
        modal.element.querySelector('[data-note-skin-clear]')?.addEventListener('click', async () => {
          app.closeModal();
          await app.clearNoteSkin();
        });
      },
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Import / export                                                        */
  /* ---------------------------------------------------------------------- */

  resolveArchiveEntry(files, reference) {
    if (!reference) return null;
    const clean = String(reference).replace(/\\/g, '/').replace(/^\.\//, '');
    const lower = clean.toLowerCase();
    for (const name of files.keys()) {
      const candidate = name.replace(/\\/g, '/').replace(/^\.\//, '');
      if (candidate === clean || candidate.toLowerCase() === lower) return name;
    }
    const base = lower.split('/').pop();
    const matches = [...files.keys()].filter(name => name.toLowerCase().split('/').pop() === base);
    return matches.length === 1 ? matches[0] : null;
  }

  looksLikeChart(raw) {
    return Boolean(raw && typeof raw === 'object' && (
      (raw.META && typeof raw.META === 'object' && Array.isArray(raw.judgeLineList))
      || (raw.formatVersion === 3 && Array.isArray(raw.judgeLineList))
    ));
  }

  async createImportedProject({
    chart, audioBlob = null, audioName = '', audioDuration = 0,
    backgroundBlob = null, backgroundName = '', thumbnail = null,
  }) {
    const id = uid('prj');
    const now = Date.now();
    const name = chart.META.name || '导入的谱面';
    const record = {
      id, name, chart, createdAt: now, updatedAt: now, thumbnail,
      audioName: audioName || chart.META.song || '', audioDuration: Number(audioDuration) || 0,
      backgroundName: backgroundName || chart.META.background || chart.META.illustration || '',
      duration: audioDuration > 0 ? Math.max(10, audioDuration) : 30,
      lastTime: 0,
      workArea: { start: 0, end: audioDuration > 0 ? Math.max(10, audioDuration) : 30 },
      stats: chartStats(chart),
    };
    await store.putProject(record);
    if (audioBlob || backgroundBlob) await store.putMedia({ id, audioBlob, backgroundBlob });
    this.projects.push(record);
    this.projects.sort((left, right) => Number(right.updatedAt) - Number(left.updatedAt));
    return id;
  }

  async importJsonFile(file) {
    const text = await file.text();
    const parsed = parseChartJson(text);
    const chart = parsed.chart;
    const id = await this.createImportedProject({ chart });
    return { id, format: parsed.format };
  }

  async importArchiveFile(file) {
    const buffer = await file.arrayBuffer();
    const files = await readZip(buffer);
    const names = [...files.keys()];
    const infoEntry = names
      .filter(name => baseFileName(name).toLowerCase() === 'info.txt')
      .sort((left, right) => left.split('/').length - right.split('/').length)[0];
    const info = infoEntry ? parseInfoText(bytesToText(files.get(infoEntry))) : {};
    let chartName = this.resolveArchiveEntry(files, info.chart);
    if (!chartName) {
      const candidates = [];
      for (const name of names) {
        if (!name.toLowerCase().endsWith('.json')) continue;
        try {
          const raw = JSON.parse(bytesToText(files.get(name)));
          if (this.looksLikeChart(raw)) candidates.push(name);
        } catch { /* skip unrelated JSON */ }
      }
      candidates.sort((left, right) => {
        const leftPenalty = /(extra|autosave|backup|\.bak)/i.test(left) ? 1 : 0;
        const rightPenalty = /(extra|autosave|backup|\.bak)/i.test(right) ? 1 : 0;
        return leftPenalty - rightPenalty || left.split('/').length - right.split('/').length || left.length - right.length || left.localeCompare(right);
      });
      chartName = candidates[0];
    }
    if (!chartName) throw new Error('压缩包中没有找到可识别的 RPE / Phigros 谱面 JSON');
    const parsed = parseChartJson(bytesToText(files.get(chartName)));
    const chart = parsed.chart;
    const isAudio = name => /\.(wav|mp3|ogg|m4a|aac|flac)$/i.test(name);
    const isImage = name => /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(name);
    let audioName = this.resolveArchiveEntry(files, info.song)
      || this.resolveArchiveEntry(files, chart.META.song);
    if (!audioName || !isAudio(audioName)) audioName = names.find(isAudio) ?? null;
    let pictureName = this.resolveArchiveEntry(files, info.picture)
      || this.resolveArchiveEntry(files, chart.META.background)
      || this.resolveArchiveEntry(files, chart.META.illustration);
    if (!pictureName || !isImage(pictureName)) pictureName = names.find(isImage) ?? null;

    let audioBlob = null;
    let audioDuration = 0;
    if (audioName) {
      audioBlob = new Blob([files.get(audioName)], { type: mimeForFile(audioName) });
      try {
        const buffer = await this.decodeAudioBlob(audioBlob);
        audioDuration = buffer.duration;
      } catch (error) {
        console.warn('[bpe] archive audio decode failed', error);
        this.toast('压缩包中的音乐无法解码，已保留文件但暂无声音。', 'warn', 3200);
      }
    }
    let backgroundBlob = null;
    let thumbnail = null;
    if (pictureName) {
      backgroundBlob = new Blob([files.get(pictureName)], { type: mimeForFile(pictureName) });
      try {
        const image = await this.loadImageBlob(backgroundBlob);
        thumbnail = this.makeThumbnail(image);
      } catch (error) {
        console.warn('[bpe] archive image decode failed', error);
      }
    }
    if (audioName) chart.META.song = baseFileName(audioName);
    if (pictureName) {
      chart.META.background = baseFileName(pictureName);
      chart.META.illustration = baseFileName(pictureName);
    }
    const id = await this.createImportedProject({
      chart, audioBlob, audioName: audioName ? baseFileName(audioName) : '',
      audioDuration, backgroundBlob, backgroundName: pictureName ? baseFileName(pictureName) : '',
      thumbnail,
    });
    return { id, format: parsed.format, hasAudio: Boolean(audioBlob), hasPicture: Boolean(backgroundBlob) };
  }

  async handleImportFile(file) {
    if (!file) return;
    this.closeMenu();
    this.closeEasingPicker();
    this.closeModal();
    this.showBusy('正在导入谱面', file.name);
    try {
      const extension = baseFileName(file.name).toLowerCase().split('.').pop();
      let imported;
      if (extension === 'json') imported = await this.importJsonFile(file);
      else if (extension === 'zip' || extension === 'pez') imported = await this.importArchiveFile(file);
      else throw new Error('仅支持 .json、.pez 或 .zip 文件');
      await this.openProject(imported.id, { manageBusy: false });
      this.hideBusy();
      this.toast(`已导入「${this.chart.META.name}」${imported.hasAudio ? '（含音乐）' : ''}${imported.hasPicture ? '（含曲绘）' : ''}。`, 'success', 3000);
    } catch (error) {
      console.error(error);
      this.hideBusy();
      this.toast(`导入失败：${error.message}`, 'error', 4800);
    }
  }

  openExportModal(format = 'pez') {
    if (!this.project) return;
    const baseName = safeFileName(this.chart.META.name, 'chart');
    const stats = chartStats(this.chart);
    const playTime = formatTimecode(this.currentTime);
    const aspect = this.prefs.viewerAspect === 4 / 3 ? '4:3' : this.prefs.viewerAspect === 16 / 9 ? '16:9' : '3:2';
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pngSize = aspect === '4:3' ? [1200, 900] : aspect === '16:9' ? [1350, 759] : [1350, 900];
    const definitions = {
      json: {
        label: 'RPE JSON', iconName: 'file', extension: '.json', description: '仅导出谱面数据，适合 RPE / RPE Next 编辑器继续编辑。',
        info: [
          `谱面：${this.chart.META.name || '未命名谱面'}`,
          `${stats.lines} 条判定线 · ${stats.notes} 个音符 · ${stats.events} 个事件`,
          `不包含音频与曲绘；导出前会移除编辑器内部字段`,
          `格式：RPE JSON（由 RPE Next 谱面结构导出）`,
        ],
      },
      pez: {
        label: 'PEZ 工程包', iconName: 'upload', extension: '.pez', description: '将谱面、音乐与曲绘打包为一个可携带的工程包。',
        info: [
          `谱面：${this.chart.META.name || '未命名谱面'} · ${stats.lines} 线 / ${stats.notes} 音符 / ${stats.events} 事件`,
          `音乐：${this.media.audioName || '无（可不包含）'}`,
          `曲绘：${this.media.backgroundName || '无（可不包含）'}`,
          `打包内容：chart.json、info.txt、已选素材`,
        ],
      },
      png: {
        label: '当前帧 PNG', iconName: 'image', extension: '.png', description: '导出当前播放头位置的纯舞台画面，适合作为封面或预览图。',
        info: [
          `时间点：${playTime}（拍 ${formatNumber(this.tempo.beat(this.currentTime), 2)}）`,
          `舞台：${aspect} · 逻辑 ${pngSize[0]} × ${pngSize[1]} · 输出 ${Math.round(pngSize[0] * dpr)} × ${Math.round(pngSize[1] * dpr)}`,
          '仅舞台画面，不包含编辑器界面、选框和参考网格',
          '使用当前播放头所在帧',
        ],
      },
    };
    let active = definitions[format] ? format : 'pez';
    const card = (key, definition) => `<button type="button" class="export-format-card ${key === active ? 'is-active' : ''}" data-export-format="${key}">
      <span class="export-format-icon">${icon(definition.iconName, 18)}</span>
      <span><strong>${definition.label}</strong><small>${definition.description}</small></span>
      <span class="export-format-check">${key === active ? icon('check', 15) : ''}</span>
    </button>`;
    const body = `
      <div class="export-layout">
        <div class="export-formats" role="tablist" aria-label="导出格式">
          ${Object.entries(definitions).map(([key, definition]) => card(key, definition)).join('')}
          <p class="modal-tip">导出格式在确认前不会写入文件。RPE JSON 与本应用的谱面模型兼容；PEZ 额外携带音频与曲绘。</p>
        </div>
        <div class="export-detail">
          <div class="eyebrow">即将导出 / EXPORT PREVIEW</div>
          <h2 id="export-modal-title"></h2>
          <ul class="export-info-list" id="export-modal-info"></ul>
          <div class="export-options" id="export-modal-options">
            <label class="check-field"><input type="checkbox" data-export-option="audio" checked ${this.media.audioBlob ? '' : 'disabled'}><span>包含音乐${this.media.audioName ? `（${escapeHtml(this.media.audioName)}）` : '（当前无音乐）'}</span></label>
            <label class="check-field"><input type="checkbox" data-export-option="background" checked ${this.media.backgroundBlob ? '' : 'disabled'}><span>包含曲绘${this.media.backgroundName ? `（${escapeHtml(this.media.backgroundName)}）` : '（当前无曲绘）'}</span></label>
          </div>
          <label class="field export-file-field"><span class="field-label">文件名</span><span class="field-control"><input class="input mono" id="export-file-name" value="${escapeHtml(baseName)}.pez" autocomplete="off"></span></label>
          <p class="modal-tip" id="export-modal-note"></p>
        </div>
      </div>
    `;
    const footer = `<span class="modal-footer-left">请在确认弹窗中选择格式并核对内容。</span>
      <button type="button" class="btn btn-quiet" data-export-cancel>取消</button>
      <button type="button" class="btn btn-primary" data-export-confirm>${icon('upload', 13)} 确认导出</button>`;
    this.openModal({
      title: '导出', subtitle: this.chart.META.name || '未命名谱面', iconName: 'upload', size: 'wide', body, footer,
      onMount: (modal, app) => {
        const root = modal.element;
        const nameInput = root.querySelector('#export-file-name');
        const options = root.querySelector('#export-modal-options');
        const applyFormat = next => {
          active = definitions[next] ? next : 'pez';
          const definition = definitions[active];
          root.querySelectorAll('[data-export-format]').forEach(button => {
            const isActive = button.dataset.exportFormat === active;
            button.classList.toggle('is-active', isActive);
            const check = button.querySelector('.export-format-check');
            if (check) check.innerHTML = isActive ? icon('check', 15) : '';
          });
          root.querySelector('#export-modal-title').textContent = definition.label;
          root.querySelector('#export-modal-info').innerHTML = definition.info.map(line => `<li>${escapeHtml(line)}</li>`).join('');
          options.style.display = active === 'pez' ? '' : 'none';
          root.querySelector('[data-export-confirm]').innerHTML = `${icon('upload', 13)} 确认导出 ${definition.extension}`;
          const raw = String(nameInput.value || baseName).replace(/\.(json|pez|png)$/i, '');
          nameInput.value = `${raw || baseName}${definition.extension}`;
          root.querySelector('#export-modal-note').textContent = active === 'pez'
            ? '导出前可取消勾选素材；取消素材只影响本工程包，不会删除项目内的素材。'
            : active === 'json'
              ? 'RPE JSON 不携带音频和曲绘，请自行保存素材或在两个项目间传输 PEZ。'
              : 'PNG 使用当前舞台与播放头位置生成一张静态图片。';
        };
        root.querySelectorAll('[data-export-format]').forEach(button => button.addEventListener('click', () => applyFormat(button.dataset.exportFormat)));
        root.querySelector('[data-export-cancel]')?.addEventListener('click', () => app.closeModal());
        root.querySelector('[data-export-confirm]')?.addEventListener('click', async () => {
          let filename = String(nameInput.value || '').trim();
          const extension = definitions[active].extension;
          filename = (filename.replace(/\.(json|pez|png)$/i, '') || baseName) + extension;
          const optionsData = {
            fileName: filename,
            includeAudio: Boolean(root.querySelector('[data-export-option="audio"]')?.checked),
            includeBackground: Boolean(root.querySelector('[data-export-option="background"]')?.checked),
          };
          app.lastExportFormat = active;
          app.closeModal();
          if (active === 'json') app.exportJson(optionsData);
          else if (active === 'pez') await app.exportPez(optionsData);
          else await app.exportFrame(optionsData);
        });
        applyFormat(active);
      },
    });
  }

  exportJson(options = {}) {
    if (!this.project) return;
    try {
      const text = serializeChart(this.chart);
      const requested = options.fileName ? safeFileName(baseFileName(options.fileName), 'chart.json') : '';
      let filename = requested || `${safeFileName(this.chart.META.name)}.json`;
      if (!filename.toLowerCase().endsWith('.json')) filename += '.json';
      downloadBlob(new Blob([text], { type: 'application/json;charset=utf-8' }), filename);
      this.toast(`已导出 ${filename}`, 'success', 2200);
    } catch (error) {
      this.toast(`导出失败：${error.message}`, 'error', 3600);
    }
  }

  async exportPez(options = {}) {
    if (!this.project) return;
    try {
      this.showBusy('正在打包 PEZ', '写入谱面、音乐与曲绘…');
      const chart = cleanForExport(this.chart);
      const files = new Map();
      const reserved = new Set(['chart.json', 'info.txt']);
      let audioEntry = null;
      let pictureEntry = null;
      const includeAudio = options.includeAudio !== false;
      const includeBackground = options.includeBackground !== false;
      if (includeAudio && this.media.audioBlob) {
        let name = safeFileName(baseFileName(this.media.audioName || this.chart.META.song || 'song.wav'), 'song.wav');
        while (reserved.has(name.toLowerCase())) name = `audio-${name}`;
        reserved.add(name.toLowerCase());
        files.set(name, new Uint8Array(await this.media.audioBlob.arrayBuffer()));
        audioEntry = name;
      }
      if (includeBackground && this.media.backgroundBlob) {
        let name = safeFileName(baseFileName(this.media.backgroundName || this.chart.META.background || this.chart.META.illustration || 'cover.png'), 'cover.png');
        while (reserved.has(name.toLowerCase())) name = `image-${name}`;
        reserved.add(name.toLowerCase());
        files.set(name, new Uint8Array(await this.media.backgroundBlob.arrayBuffer()));
        pictureEntry = name;
      }
      if (audioEntry) chart.META.song = audioEntry;
      if (pictureEntry) {
        chart.META.background = pictureEntry;
        chart.META.illustration = pictureEntry;
      }
      files.set('chart.json', new TextEncoder().encode(`${JSON.stringify(chart, null, 2)}\n`));
      const infoLines = ['# BPE export', `Name: ${String(this.chart.META.name ?? '').replace(/\r?\n/g, ' ')}`, 'Chart: chart.json'];
      if (audioEntry) infoLines.push(`Song: ${audioEntry}`);
      if (pictureEntry) infoLines.push(`Picture: ${pictureEntry}`);
      if (this.chart.META.composer) infoLines.push(`Composer: ${String(this.chart.META.composer).replace(/\r?\n/g, ' ')}`);
      if (this.chart.META.charter) infoLines.push(`Charter: ${String(this.chart.META.charter).replace(/\r?\n/g, ' ')}`);
      files.set('info.txt', new TextEncoder().encode(`${infoLines.join('\n')}\n`));
      const blob = writeZip(files);
      const requested = options.fileName ? safeFileName(baseFileName(options.fileName), 'chart.pez') : '';
      let filename = requested || `${safeFileName(this.chart.META.name)}.pez`;
      if (!filename.toLowerCase().endsWith('.pez')) filename += '.pez';
      downloadBlob(blob, filename);
      this.hideBusy();
      this.toast(`已导出 ${filename}（${(blob.size / 1024 / 1024).toFixed(1)} MB）`, 'success', 2600);
    } catch (error) {
      console.error(error);
      this.hideBusy();
      this.toast(`导出失败：${error.message}`, 'error', 4200);
    }
  }

  async exportFrame(options = {}) {
    if (!this.project || !this.viewer) return;
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-20000px;top:0;width:1350px;height:900px;pointer-events:none;opacity:0;';
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    holder.append(canvas);
    document.body.append(holder);
    const previousView = this.view;
    let temporaryViewer = null;
    try {
      this.view = { ...previousView, viewerZoom: 1, viewerPanX: 0, viewerPanY: 0 };
      temporaryViewer = new Viewer(canvas, this);
      temporaryViewer.exportRender = true;
      temporaryViewer.draw();
      const layout = temporaryViewer.getLayout();
      const dpr = temporaryViewer.dpr;
      const sw = Math.max(1, Math.round(layout.stageWidth * dpr));
      const sh = Math.max(1, Math.round(layout.stageHeight * dpr));
      const sx = Math.max(0, Math.round(layout.left * dpr));
      const sy = Math.max(0, Math.round(layout.top * dpr));
      const output = document.createElement('canvas');
      output.width = sw;
      output.height = sh;
      const context = output.getContext('2d');
      context.drawImage(temporaryViewer.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      this.view = previousView;
      const blob = await new Promise(resolve => output.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('无法生成 PNG 图像');
      const requested = options.fileName ? safeFileName(baseFileName(options.fileName), 'frame.png') : '';
      let filename = requested || `${safeFileName(this.chart.META.name)}-${Math.round(this.currentTime * 1000)}ms.png`;
      if (!filename.toLowerCase().endsWith('.png')) filename += '.png';
      downloadBlob(blob, filename);
      this.toast(`已导出当前帧 ${filename}（${sw}×${sh}）`, 'success', 2400);
    } catch (error) {
      console.error(error);
      this.toast(`帧导出失败：${error.message}`, 'error', 3600);
    } finally {
      this.view = previousView;
      holder.remove();
      temporaryViewer = null;
      this.invalidateAll();
    }
  }

  // __MORE_METHODS__
}

const bpeApp = new App();
window.BPE = {
  app: bpeApp,
  get chart() { return bpeApp.chart; },
  get state() { return bpeApp; },
  actions: {
    save: () => bpeApp.saveCurrent({ auto: false, media: true }),
    openLibrary: () => bpeApp.openLibraryModal(),
    exportJson: () => bpeApp.exportJson(),
    exportPez: () => bpeApp.exportPez(),
    togglePlayback: () => bpeApp.togglePlayback(),
  },
};
window.__BPE__ = window.BPE;
queueMicrotask(() => bpeApp.boot());

export { THEMES, SHORTCUT_GROUPS, DEFAULT_PREFS };
