// Property inspector, animation presets and chart diagnostics. The inspector
// renders from the selection on each structural change and updates only the
// live transform numbers while playback advances.

import {
  EVENT_LABELS, EVENT_COLORS, NOTE_LABELS, NOTE_COLORS, LABEL_COLORS, LABEL_NAMES, BASE_EVENT_TYPES,
  beatValue, formatBeat, chartStats, chartEndSeconds, defaultEventValue,
} from '../core/model.js';
import { EASING_NAMES, easingPreviewPath, eventEasing } from '../core/easing.js';
import { EFFECT_PRESETS, presetDuration } from '../core/presets.js';
import { icon } from './icons.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ESC[character]);
}

function num(value, digits = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

function fmt(value, digits = 2) {
  return Number.isFinite(Number(value)) ? num(value, digits) : String(value ?? '');
}

function rgbToHex(value, fallback = '#54d7ff') {
  if (!Array.isArray(value)) return fallback;
  return `#${value.slice(0, 3).map(entry => Math.max(0, Math.min(255, Math.round(Number(entry) || 0))).toString(16).padStart(2, '0')).join('')}`;
}

function section(title, body, { open = true, meta = '' } = {}) {
  return `<details class="insp-section" ${open ? 'open' : ''}>
    <summary><span class="section-title">${esc(title)}</span>${meta ? `<span class="section-meta">${esc(meta)}</span>` : ''}</summary>
    <div class="section-body">${body}</div>
  </details>`;
}

function field(label, control, hint = '') {
  return `<label class="field"><span class="field-label">${esc(label)}</span><span class="field-control">${control}</span>${hint ? `<span class="field-hint">${esc(hint)}</span>` : ''}</label>`;
}

function textField(label, name, value, attrs = '') {
  return field(label, `<input class="input" type="text" data-field="${esc(name)}" value="${esc(value)}" ${attrs}>`);
}
function numberField(label, name, value, attrs = '', digits) {
  return field(label, `<input class="input mono" type="text" data-expression="${esc(value)}" title="支持算式和相对修改，例如 1350/4、+=50" data-field="${esc(name)}" value="${esc(digits === undefined ? value : fmt(value, digits))}" ${attrs}>`);
}
function colorField(label, name, value) {
  return field(label, `<input class="color-input" type="color" data-field="${esc(name)}" value="${esc(value)}">`);
}
function checkboxField(label, name, checked) {
  return `<label class="check-field"><input type="checkbox" data-field="${esc(name)}" ${checked ? 'checked' : ''}><span>${esc(label)}</span></label>`;
}
function selectField(label, name, value, options, attrs = '') {
  const html = options.map(([optionValue, optionLabel]) => `<option value="${esc(optionValue)}" ${String(optionValue) === String(value) ? 'selected' : ''}>${esc(optionLabel)}</option>`).join('');
  return field(label, `<select class="select" data-field="${esc(name)}" ${attrs}>${html}</select>`);
}

function button(label, action, attrs = '', className = 'btn btn-quiet') {
  return `<button type="button" class="${className}" data-action="${esc(action)}" ${attrs}>${label}</button>`;
}

function iconButton(iconName, title, action, attrs = '') {
  return `<button type="button" class="icon-btn" title="${esc(title)}" data-action="${esc(action)}" ${attrs}>${icon(iconName, 14)}</button>`;
}

function eventKind(type) {
  return EVENT_LABELS[type] ?? type;
}

function isNumericEvent(event) {
  return typeof event.start === 'number' && typeof event.end === 'number';
}

function eventCurveSvg(event, width = 86, height = 32) {
  if (!isNumericEvent(event)) return '';
  const padding = 4;
  let min = Math.min(event.start, event.end);
  let max = Math.max(event.start, event.end);
  for (let index = 0; index <= 32; index++) {
    const value = event.start + (event.end - event.start) * eventEasing(event, index / 32);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (max - min < 1e-8) { max += 1; min -= 1; }
  const points = [];
  for (let index = 0; index <= 36; index++) {
    const progress = index / 36;
    const value = event.start + (event.end - event.start) * eventEasing(event, progress);
    const x = padding + progress * (width - padding * 2);
    const y = height - padding - ((value - min) / (max - min)) * (height - padding * 2);
    points.push(`${index ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `<svg class="curve-preview" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true"><path d="${points.join(' ')}"/></svg>`;
}

function presetSvg(preset) {
  const segment = preset.segments[0];
  const width = 100;
  const height = 36;
  const path = easingPreviewPath(segment.easingType, width, height, 4);
  return `<svg class="curve-preview preset-curve" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true"><path d="${path}"/></svg>`;
}

export class Inspector {
  constructor(container, app) {
    this.container = container;
    this.app = app;
    this.container.addEventListener('click', event => this._click(event));
    this.container.addEventListener('change', event => this._change(event));
    this.container.addEventListener('input', event => this._input(event));
    this.render();
  }

  _click(event) {
    const target = event.target.closest?.('[data-action]');
    if (!target) {
      this.app.replaceIconPlaceholders?.(this.container);
      return;
    }
    const action = target.dataset.action;
    const data = target.dataset;
    if (action === 'open-easing') {
      this.app.openEasingPicker(target);
      return;
    }
    if (action === 'add-event') {
      this.app.addEventAtPlayhead?.(data.line, data.type, Number(data.layer ?? 0));
      return;
    }
    if (action === 'focus-track') {
      this.app.focusTrack?.(data.line, data.type, Number(data.layer ?? 0));
      return;
    }
    if (action === 'diagnostic-jump') {
      this.app.jumpToDiagnostic?.(Number(data.index));
      return;
    }
    if (action === 'apply-preset') {
      this.app.applyPreset?.(data.id);
      return;
    }
    this.app.runAction?.(action, data);
  }

  _change(event) {
    const target = event.target.closest?.('[data-field]');
    if (!target) return;
    this.app.onInspectorChange?.(target.dataset.field, target.type === 'checkbox' ? target.checked : target.value, target.dataset);
  }

  _input(event) {
    const target = event.target.closest?.('[data-live-field]');
    if (!target) return;
    this.app.onInspectorLiveInput?.(target.dataset.liveField, target.value, target.dataset);
  }

  render() {
    const app = this.app;
    if (!app || !this.container) return;
    const tab = app.inspectorTab ?? 'properties';
    if (tab === 'effects') this.container.innerHTML = this.renderEffects();
    else if (tab === 'diagnostics') this.container.innerHTML = this.renderDiagnostics();
    else this.renderProperties();
    this.app.replaceIconPlaceholders?.(this.container);
    this.updateLiveValues();
  }

  renderProperties() {
    const app = this.app;
    const selection = app.selection;
    if (selection.kind === 'notes' && selection.noteIds.size > 1) {
      this.container.innerHTML = this.renderMultipleNotes(app.selectedNotes());
      return;
    }
    if (selection.kind === 'notes' && selection.noteIds.size === 1) {
      const ref = app.selectedNotes()[0];
      if (ref) { this.container.innerHTML = this.renderNote(app, ref); return; }
    }
    if (selection.kind === 'events' && selection.eventIds.size > 1) {
      this.container.innerHTML = this.renderMultipleEvents(app.selectedEvents());
      return;
    }
    if (selection.kind === 'events' && selection.eventIds.size === 1) {
      const ref = app.selectedEvents()[0];
      if (ref) { this.container.innerHTML = this.renderEvent(app, ref); return; }
    }
    if (selection.kind === 'line') {
      const ref = app.selectedLine();
      if (ref) { this.container.innerHTML = this.renderLine(app, ref); return; }
    }
    this.container.innerHTML = this.renderChart(app);
  }

  header(iconName, title, subtitle, color = '#5b8def', actions = '') {
    return `<div class="insp-head">
      <span class="insp-glyph" style="--glyph-color:${color}">${icon(iconName, 18)}</span>
      <div class="insp-head-text"><div class="insp-title">${esc(title)}</div><div class="insp-subtitle">${esc(subtitle)}</div></div>
      <div class="insp-head-actions">${actions}</div>
    </div>`;
  }

  renderChart(app) {
    const chart = app.chart;
    const stats = chartStats(chart);
    const media = app.media;
    const thumbnail = app.project?.thumbnail;
    const bpm = app.tempo?.initialBpm ?? 120;
    const duration = app.duration ?? 0;
    const bpmList = (chart.BPMList ?? []).map(point => `<div class="info-row"><span class="mono">${num(beatValue(point.startTime), 2)} 拍</span><span class="mono">${num(point.bpm, 2)} BPM</span></div>`).join('');
    const body = `
      <div class="chart-card">
        <div class="chart-thumb">${thumbnail ? `<img src="${esc(thumbnail)}" alt="">` : `<span class="chart-thumb-mark">BPE</span>`}</div>
        <div class="chart-card-text">
          <div class="eyebrow">合成 / COMPOSITION</div>
          <h2>${esc(chart.META.name || '未命名谱面')}</h2>
          <p>${esc(chart.META.composer || '未知曲师')} · ${esc(chart.META.charter || '未署名')}</p>
          <div class="chip-row"><span class="chip">${esc(chart.META.level || '未设置难度')}</span><span class="chip">${num(bpm, 2)} BPM</span><span class="chip">${num(duration, 1)} s</span></div>
        </div>
      </div>
      <div class="stats-grid">
        <div class="stat"><strong>${stats.lines}</strong><span>判定线</span></div>
        <div class="stat"><strong>${stats.notes}</strong><span>音符</span></div>
        <div class="stat"><strong>${stats.events}</strong><span>事件</span></div>
        <div class="stat"><strong>${stats.holds}</strong><span>Hold</span></div>
      </div>
      <div class="action-grid">
        ${button(`${icon('settings', 14)} 合成设置`, 'chart-settings', '', 'btn btn-primary')}
        ${button(`${icon('music', 14)} 导入音乐`, 'import-audio')}
        ${button(`${icon('image', 14)} 导入曲绘`, 'import-background')}
        ${button(`${icon('download', 14)} 导出当前帧`, 'export-frame')}
        ${button(`${icon('upload', 14)} 导出 RPE JSON`, 'export-json')}
        ${button(`${icon('file', 14)} 导出 PEZ`, 'export-pez')}
      </div>
      ${section('音乐与素材', `
        <div class="asset-summary"><span class="asset-icon">${icon('music', 14)}</span><div><strong>${esc(media.audioName || chart.META.song || '未选择音乐')}</strong><span>${media.audioDuration ? `${num(media.audioDuration, 2)} 秒 · ${media.audioBuffer ? '已解码' : '未解码'}` : '可稍后导入'}</span></div></div>
        <div class="asset-summary"><span class="asset-icon">${icon('image', 14)}</span><div><strong>${esc(media.backgroundName || chart.META.background || chart.META.illustration || '未选择曲绘')}</strong><span>${media.backgroundImage ? `${media.backgroundImage.naturalWidth || media.backgroundImage.width} × ${media.backgroundImage.naturalHeight || media.backgroundImage.height}` : '使用内置舞台'}</span></div></div>
      `)}
      ${section('速度标记', `<div class="info-list">${bpmList || '<div class="empty-line">未设置 BPM</div>'}</div>${button('编辑 BPM…', 'chart-settings', '', 'btn btn-quiet')}`)}
      ${section('提示', `<div class="hint-box"><strong>从左侧空白处开始</strong><p>按 Q / W / E / R 放置 Tap / Drag / Flick / Hold；在时间轴双击属性行可添加关键帧；选中关键帧后按 Shift+F3 打开图表编辑器。</p></div>`, { open: false })}
    `;
    return this.header('project', chart.META.name || '未命名谱面', '合成 · 点击物件以编辑其属性', '#2fd2b8') + `<div class="insp-scroll">${body}</div>`;
  }

  renderLine(app, { line, lineIndex, layerIndex }) {
    const chart = app.chart;
    const activeLayer = app.activeLayerForLine(line._id);
    const labelColor = LABEL_COLORS[line._label] ?? '#5b8def';
    const fatherOptions = [['-1', '无父线']].concat(chart.judgeLineList.map((item, index) => [String(index), `${index} · ${item.Name}`]).filter(([value]) => Number(value) !== lineIndex));
    const layerOptions = (line.eventLayers ?? []).map((unused, index) => [String(index), `事件层 ${index}${index === 0 ? ' · 基础' : ''}`]);
    const scaleHasEvents = (line.extended?.scaleXEvents?.length ?? 0) + (line.extended?.scaleYEvents?.length ?? 0) > 0;
    const properties = [...BASE_EVENT_TYPES];
    if (scaleHasEvents) properties.push('scaleXEvents', 'scaleYEvents');
    const currentValues = app.linePreviewValues?.(line._id) ?? {};
    const propertyRows = properties.map(type => {
      const color = type === 'scaleXEvents' || type === 'scaleYEvents' ? '#f4bb8f' : undefined;
      const hasEvents = Boolean(app.hasEventsForType?.(line, type, activeLayer));
      return `<div class="property-row ${app.activeProperty === type ? 'is-active' : ''}" data-action="focus-track" data-line="${esc(line._id)}" data-type="${type}" data-layer="${activeLayer}">
        <span class="prop-watch ${hasEvents ? 'is-keyed' : ''}" style="${color ? `--watch-color:${color}` : ''}">◆</span>
        <span class="prop-name">${esc(eventKind(type))}</span>
        <span class="prop-live mono" data-live-prop="${type}" data-live-line="${esc(line._id)}">${esc(currentValues[type] ?? '—')}</span>
        <button type="button" class="prop-add" title="在播放头新建事件" data-action="add-event" data-line="${esc(line._id)}" data-type="${type}" data-layer="${activeLayer}">${icon('plus', 12)}</button>
      </div>`;
    }).join('');

    const body = `
      <div class="property-list" data-line-id="${esc(line._id)}">${propertyRows}</div>
      <div class="layer-toolbar">
        ${button(`${icon('plus', 12)} 缩放轨道`, 'add-scale-tracks', `data-line="${esc(line._id)}"`, 'btn btn-quiet')}
        ${button(`${icon('layers', 12)} 添加音符`, 'place-note-hint', `data-line="${esc(line._id)}"`, 'btn btn-quiet')}
      </div>
      ${section('判定线', `
        <div class="field-grid">
          ${textField('名称', 'line-name', line.Name)}
          ${selectField('标签颜色', 'line-label', line._label, LABEL_NAMES.map(name => [name, name]))}
          ${textField('贴图', 'line-texture', line.Texture || 'line.png')}
          ${numberField('层级 zOrder', 'line-zorder', line.zOrder ?? 0, 'step="1"')}
          ${numberField('BPM 倍率', 'line-bpmfactor', line.bpmfactor ?? 1, 'step="0.01" min="0.01"')}
          ${numberField('组', 'line-group', line.Group ?? 0, 'step="1"')}
          ${numberField('锚点 X', 'line-anchor-x', line.anchor?.[0] ?? 0.5, 'step="0.01"')}
          ${numberField('锚点 Y', 'line-anchor-y', line.anchor?.[1] ?? 0.5, 'step="0.01"')}
          ${selectField('父级线', 'line-father', line.father ?? -1, fatherOptions)}
          ${selectField('父级旋转', 'line-rotate-with-father', line.rotateWithFather === false ? 'false' : 'true', [['true', '跟随父级旋转'], ['false', '不跟随父级旋转']])}
        </div>
        <div class="check-row">
          ${checkboxField('显示（眼睛）', 'line-visible', line._visible !== false)}
          ${checkboxField('锁定（禁止编辑）', 'line-locked', Boolean(line._locked))}
          ${checkboxField('勾定（位置/旋转/不透明度/缩放全段固定）', 'line-pin', Boolean(line._pinned))}
          ${checkboxField('音符不越过判定线', 'line-cover', Number(line.isCover ?? 1) === 1)}
        </div>
        <p class="muted-note">勾定会写入全段固定的基础变换轨道（可撤销），之后拖动判定线只更新固定数值；取消勾定后可继续添加关键帧。未勾定时，拖动只改写当前时间所在的事件。</p>
      `)}
      ${section('事件层', `
        ${selectField('当前事件层', 'active-layer', activeLayer, layerOptions)}
        <div class="button-row">
          ${button(`${icon('plus', 12)} 新增事件层`, 'add-layer', `data-line="${esc(line._id)}"`)}
          ${button('删除当前层', 'remove-layer', `data-line="${esc(line._id)}"`)}
        </div>
        <p class="muted-note">事件层按加法合成。第 0 层通常是基础轨道；扩展轨道（缩放、颜色、文本）保存在线级 <code>extended</code> 中。</p>
      `, { open: false, meta: `${line.eventLayers?.length ?? 0} 层` })}
    `;
    const meta = `${chart.judgeLineList.length} 条线 · 第 ${lineIndex} 条 · 第 ${activeLayer} 层`;
    return this.header('line', line.Name || `判定线 ${lineIndex}`, meta, labelColor, iconButton('eye', line._visible === false ? '显示判定线' : '隐藏判定线', 'toggle-line-visible', `data-line="${esc(line._id)}"`) + iconButton('trash', '删除判定线', 'delete-line', `data-line="${esc(line._id)}"`))
      + `<div class="insp-scroll">${body}</div>`;
  }

  renderNote(app, { note, line, lineIndex, noteIndex }) {
    const color = Array.isArray(note.tint) ? note.tint : NOTE_COLORS[note.type] ?? '#54d7ff';
    const startBeat = beatValue(note.startTime);
    const endBeat = beatValue(note.endTime);
    const isHold = Number(note.type) === 2;
    const typeOptions = [[1, 'Tap'], [4, 'Drag'], [3, 'Flick'], [2, 'Hold']];
    const body = `
      ${section('时间与类型', `
        <div class="field-grid">
          ${selectField('类型', 'note-type', note.type, typeOptions)}
          ${textField('开始拍', 'note-start', formatBeat(note.startTime), 'inputmode="decimal"')}
          ${textField('结束拍', 'note-end', isHold ? formatBeat(note.endTime) : '—', isHold ? 'inputmode="decimal"' : 'disabled')}
        </div>
        <div class="check-row">
          ${checkboxField('位于判定线上方', 'note-above', Number(note.above ?? 1) === 1)}
          ${checkboxField('假音符', 'note-fake', Boolean(note.isFake))}
        </div>
      `)}
      ${section('位置与外观', `
        <div class="field-grid">
          ${numberField('位置 X', 'note-x', note.positionX, 'step="1" min="-2000" max="2000"', 1)}
          ${numberField('旋转', 'note-rotation', note.rotation ?? 0, 'step="1"', 1)}
          ${numberField('速度', 'note-speed', note.speed ?? 1, 'step="0.05"', 2)}
          ${numberField('大小', 'note-size', note.size ?? 1, 'step="0.05" min="0.05"', 2)}
          ${numberField('Y 偏移', 'note-yoffset', note.yOffset ?? 0, 'step="1"', 1)}
          ${numberField('不透明度', 'note-alpha', note.alpha ?? 255, 'step="1" min="0" max="255"', 0)}
          ${numberField('可见时间', 'note-visible-time', note.visibleTime ?? 999999, 'step="0.1"', 0)}
        </div>
        ${colorField('主题色', 'note-tint', rgbToHex(color))}
        <div class="hint-box compact"><p>快捷键：Q 放置 Tap，W 放置 Drag，E 放置 Flick，R 放置 Hold。在视口中直接拖动音符可同时调整 X 与时间；拖动时间轴音符标记可调整时间。</p></div>
      `)}
      ${section('快捷操作', `
        <div class="button-row">
          ${button('移到播放头', 'note-to-playhead', '', 'btn btn-quiet')}
          ${button('复制到下一拍', 'note-duplicate')}
          ${button('删除音符', 'note-delete', '', 'btn btn-danger')}
        </div>
      `, { open: false })}
    `;
    return this.header('note', `${NOTE_LABELS[note.type] ?? 'Note'} 音符`, `判定线 ${lineIndex} · 第 ${noteIndex + 1} 个`, rgbToHex(color), iconButton('copy', '复制', 'note-duplicate') + iconButton('trash', '删除', 'note-delete'))
      + `<div class="insp-scroll">${body}</div>`;
  }

  renderMultipleNotes(refs) {
    const counts = {};
    for (const ref of refs) counts[ref.note.type] = (counts[ref.note.type] ?? 0) + 1;
    const typeText = Object.entries(counts).map(([type, count]) => `${NOTE_LABELS[type] ?? type} × ${count}`).join(' · ');
    const list = refs.slice(0, 8).map(ref => `<div class="mini-row"><span class="mini-swatch" style="background:${NOTE_COLORS[ref.note.type]}"></span><span class="mono">${formatBeat(ref.note.startTime)}</span><span>${NOTE_LABELS[ref.note.type]}</span><span class="mono">X ${fmt(ref.note.positionX, 0)}</span></div>`).join('');
    const body = section('多选音符', `
      <p class="muted-note">已选择 ${refs.length} 个音符。${esc(typeText)}。</p>
      <div class="mini-list">${list}${refs.length > 8 ? `<div class="mini-more">还有 ${refs.length - 8} 个…</div>` : ''}</div>
      <div class="button-row">
        ${button(`${icon('copy', 12)} 复制`, 'notes-duplicate')}
        ${button(`${icon('trash', 12)} 删除`, 'notes-delete', '', 'btn btn-danger')}
      </div>
      <div class="button-row">
        ${button('全部设为 Tap', 'notes-set-type', 'data-type="1"')}
        ${button('全部设为 Drag', 'notes-set-type', 'data-type="4"')}
        ${button('全部设为 Flick', 'notes-set-type', 'data-type="3"')}
        ${button('全部设为 Hold', 'notes-set-type', 'data-type="2"')}
      </div>
    `);
    return this.header('note', `${refs.length} 个音符`, '多选编辑', '#54d7ff') + `<div class="insp-scroll">${body}</div>`;
  }

  renderEvent(app, { event, line, lineIndex, type, layerIndex, eventIndex }) {
    const numeric = isNumericEvent(event);
    const color = EVENT_COLORS[type] ?? '#8fa3d9';
    const easingName = event.bezier ? 'Bézier' : (EASING_NAMES[Math.max(0, Math.min(28, (event.easingType ?? 1) - 1))] ?? 'Linear');
    const isExtended = layerIndex < 0;
    const layerLabel = isExtended ? 'extended' : `eventLayers[${layerIndex}]`;
    let valueFields = '';
    if (numeric) {
      valueFields = `<div class="field-grid">
        ${numberField('开始值', 'event-start', event.start, 'step="0.01"', 3)}
        ${numberField('结束值', 'event-end', event.end, 'step="0.01"', 3)}
      </div>`;
    } else {
      valueFields = `<div class="hint-box compact"><p>这个事件使用${Array.isArray(event.start) ? '数组' : '字符串'}数值，可在时间轴上调整时间与缓动；数值暂不在面板内编辑。</p></div>`;
    }
    const bezierFields = event.bezier ? `<div class="field-grid bezier-grid">
      ${numberField('X1', 'event-bx1', event.bezierPoints?.[0] ?? 0, 'step="0.01"', 3)}
      ${numberField('Y1', 'event-by1', event.bezierPoints?.[1] ?? 0, 'step="0.01"', 3)}
      ${numberField('X2', 'event-bx2', event.bezierPoints?.[2] ?? 1, 'step="0.01"', 3)}
      ${numberField('Y2', 'event-by2', event.bezierPoints?.[3] ?? 1, 'step="0.01"', 3)}
    </div>` : '';
    const body = `
      <div class="event-summary" style="--event-color:${color}">
        <span class="event-summary-swatch"></span>
        <div><strong>${esc(eventKind(type))}</strong><span>${esc(line.Name)} · ${esc(layerLabel)}</span></div>
        ${eventCurveSvg(event)}
      </div>
      ${section('时间', `
        <div class="field-grid">
          ${textField('开始拍', 'event-start-beat', formatBeat(event.startTime), 'inputmode="decimal"')}
          ${textField('结束拍', 'event-end-beat', formatBeat(event.endTime), 'inputmode="decimal"')}
        </div>
        <div class="hint-box compact"><p>开始 ${num(app.tempo.seconds(event.startTime, line.bpmfactor ?? 1), 3)} 秒 · 结束 ${num(app.tempo.seconds(event.endTime, line.bpmfactor ?? 1), 3)} 秒</p></div>
      `)}
      ${section('数值', valueFields)}
      ${section('缓动', `
        <div class="easing-row">
          <button type="button" class="easing-button" data-action="open-easing">
            <span class="easing-mini">${eventCurveSvg(event, 56, 26)}</span>
            <span class="easing-button-text"><small>标准缓动</small><strong>${esc((event.easingType ?? 1) + ' · ' + easingName)}</strong></span>
            ${icon('chevronDown', 14)}
          </button>
        </div>
        <div class="field-grid">
          ${numberField('左边界', 'event-easing-left', event.easingLeft ?? 0, 'step="0.01"', 3)}
          ${numberField('右边界', 'event-easing-right', event.easingRight ?? 1, 'step="0.01"', 3)}
        </div>
        <div class="check-row">
          <label class="check-field"><input type="checkbox" data-field="event-bezier" ${event.bezier ? 'checked' : ''}><span>自定义 Bézier</span></label>
        </div>
        ${bezierFields}
        <div class="button-row">
          ${button('转为线性', 'event-linear')}
          ${button('缓动 F9', 'event-easy-ease')}
        </div>
      `, { open: true, meta: easingName })}
      ${section('操作', `
        <div class="button-row">
          ${button('时间缩放…', 'event-scale')}
          ${button('时间反转', 'event-reverse')}
          ${button('切分于播放头', 'event-split')}
          ${button('复制', 'event-duplicate')}
          ${button('删除', 'event-delete', '', 'btn btn-danger')}
        </div>
        <p class="muted-note">按住 Shift 点击可多选事件。图表编辑器（Shift+F3）中可拖动曲线控制点与端点。</p>
      `, { open: false })}
      ${section('来源', `<div class="info-list"><div class="info-row"><span>判定线</span><span class="mono">${lineIndex} · ${esc(line.Name)}</span></div><div class="info-row"><span>事件层</span><span class="mono">${esc(layerLayerLabel(layerIndex))}</span></div><div class="info-row"><span>事件索引</span><span class="mono">${eventIndex}</span></div></div>`, { open: false })}
    `;
    return this.header('graph', `${eventKind(type)}`, `${line.Name} · ${layerLabel}`, color, iconButton('copy', '复制事件', 'event-duplicate') + iconButton('trash', '删除事件', 'event-delete'))
      + `<div class="insp-scroll">${body}</div>`;
  }

  renderMultipleEvents(refs) {
    const counts = {};
    for (const ref of refs) counts[ref.type] = (counts[ref.type] ?? 0) + 1;
    const typeText = Object.entries(counts).map(([type, count]) => `${eventKind(type)} × ${count}`).join(' · ');
    const list = refs.slice(0, 8).map(ref => `<div class="mini-row"><span class="mini-swatch" style="background:${EVENT_COLORS[ref.type] ?? '#8fa3d9'}"></span><span>${esc(eventKind(ref.type))}</span><span class="mono">${formatBeat(ref.event.startTime)} → ${formatBeat(ref.event.endTime)}</span></div>`).join('');
    const body = section('多选事件', `
      <p class="muted-note">已选择 ${refs.length} 个关键帧。${esc(typeText)}。</p>
      <div class="mini-list">${list}${refs.length > 8 ? `<div class="mini-more">还有 ${refs.length - 8} 个…</div>` : ''}</div>
      <div class="button-row">
        ${button('时间缩放…', 'event-scale')}
        ${button('时间反转', 'event-reverse')}
        ${button('全部线性', 'events-linear')}
        ${button('全部缓动', 'events-easy-ease')}
        ${button('全部 Bézier', 'events-bezier')}
      </div>
      <div class="button-row">
        ${button(`${icon('copy', 12)} 复制`, 'events-duplicate')}
        ${button(`${icon('trash', 12)} 删除`, 'events-delete', '', 'btn btn-danger')}
      </div>
    `);
    return this.header('graph', `${refs.length} 个关键帧`, '多选编辑', '#aaa6f2') + `<div class="insp-scroll">${body}</div>`;
  }

  renderEffects() {
    const app = this.app;
    const line = app.activeLine?.();
    const lineName = line ? line.Name : '未选择判定线';
    const groups = [...new Set(EFFECT_PRESETS.map(preset => preset.group))];
    const cards = groups.map(group => `
      <div class="preset-group-title">${esc(group)}</div>
      <div class="preset-grid">
        ${EFFECT_PRESETS.filter(preset => preset.group === group).map(preset => `
          <button type="button" class="preset-card" data-action="apply-preset" data-id="${preset.id}">
            ${presetSvg(preset)}
            <span class="preset-name">${esc(preset.name)}</span>
            <span class="preset-desc">${esc(preset.description)}</span>
            <span class="preset-duration">${presetDuration(preset)} 拍</span>
          </button>
        `).join('')}
      </div>`).join('');
    const body = `
      <div class="effects-intro">
        <div class="eyebrow">动画预设 / PRESETS</div>
        <h2>${esc(lineName)}</h2>
        <p>预设会在当前播放头处写入普通的 RPE 事件，可继续在时间轴或图表编辑器中细调。</p>
      </div>
      ${cards}
    `;
    return this.header('magic', '效果', '动画预设 · 一键写入事件', '#ff8a3d') + `<div class="insp-scroll">${body}</div>`;
  }

  renderDiagnostics() {
    const app = this.app;
    if (!app.diagnostics) app.refreshDiagnostics?.();
    const issues = app.diagnostics ?? [];
    const summary = issues.reduce((result, issue) => {
      result[issue.severity] = (result[issue.severity] ?? 0) + 1;
      return result;
    }, { error: 0, warning: 0, info: 0 });
    const groups = [
      ['error', '错误', 'error'],
      ['warning', '警告', 'warning'],
      ['info', '提示', 'info'],
    ];
    const grouped = groups.map(([severity, title, iconName]) => {
      const list = issues.filter(issue => issue.severity === severity);
      if (!list.length) return '';
      return `<div class="diag-group">
        <div class="diag-group-title is-${severity}">${icon(iconName, 14)} ${title}<span>${list.length}</span></div>
        ${list.map(issue => {
          const index = issues.indexOf(issue);
          return `<button type="button" class="diag-item is-${severity}" data-action="diagnostic-jump" data-index="${index}">
            ${icon(iconName, 14)}
            <span class="diag-text"><strong>${esc(issue.category)}</strong>${esc(issue.message)}</span>
          </button>`;
        }).join('')}
      </div>`;
    }).join('');
    const body = `
      <div class="diag-header">
        <div class="eyebrow">谱面检查 / CHECK</div>
        <h2>${issues.length ? `${issues.length} 个提醒` : '谱面很整洁'}</h2>
        <p>检查第 0 拍垫底事件、Hold 重叠、时间越界、父子线循环与未渲染的高级特性。点击结果可跳转定位。</p>
        <div class="diag-chips"><span class="diag-chip error">错误 ${summary.error}</span><span class="diag-chip warning">警告 ${summary.warning}</span><span class="diag-chip info">提示 ${summary.info}</span></div>
        <div class="button-row">${button(icon('refresh', 13) + ' 重新检查', 'diagnose-refresh')}</div>
      </div>
      ${issues.length ? grouped : `<div class="empty-state"><span class="empty-mark">${icon('check', 30)}</span><strong>未发现问题</strong><p>当前版本的基础检查全部通过。高级特性（噪域、Shader、自定义曲线等）会在导入后保留数据并在这里提示。</p></div>`}
    `;
    return this.header('check', '检查', '实时基础检查', '#4cc38a') + `<div class="insp-scroll">${body}</div>`;
  }

  updateLiveValues() {
    const app = this.app;
    if (!app) return;
    const nodes = this.container.querySelectorAll('[data-live-prop]');
    for (const node of nodes) {
      const lineId = node.dataset.liveLine;
      const prop = node.dataset.liveProp;
      const value = app.linePreviewValues?.(lineId)?.[prop];
      if (value !== undefined) node.textContent = value;
    }
  }
}

function layerLayerLabel(index) {
  return index < 0 ? 'extended' : `eventLayers[${index}]`;
}

void chartEndSeconds;
void defaultEventValue;
