// Lightweight chart inspection for the "检查" panel. It mirrors the practical
// checks from RPE workflows without needing a worker thread.

import {
  BASE_EVENT_TYPES, EXTENDED_EVENT_TYPES, NOTE_LABELS, EVENT_LABELS,
  beatValue, chartEndSeconds, TempoMap,
} from './model.js';

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

function issue(code, severity, category, message, target = {}) {
  return { code, severity, category, message, target, id: `${code}:${target.lineId ?? ''}:${target.noteId ?? ''}:${target.eventId ?? ''}:${target.type ?? ''}` };
}

function hasBaseline(track) {
  return Array.isArray(track) && track.some(event => {
    try {
      return beatValue(event.startTime) <= 0 && beatValue(event.endTime) >= 0;
    } catch {
      return false;
    }
  });
}

export function diagnoseChart(chart, options = {}) {
  const issues = [];
  const tempo = options.tempo ?? new TempoMap(chart.BPMList);
  const lines = chart.judgeLineList ?? [];
  const audioDuration = Number.isFinite(options.audioDuration) ? options.audioDuration : null;
  const offsetSeconds = Number(chart.META?.offset ?? 0) / 1000;
  const audioEndChart = audioDuration !== null ? audioDuration - offsetSeconds : null;

  if (!lines.length) {
    issues.push(issue('noLines', 'error', '结构', '谱面中没有任何判定线。'));
  }
  if (!chart.META?.song) {
    issues.push(issue('noAudio', 'info', '素材', '尚未指定音乐。可以继续编辑，播放时使用编辑器时钟。'));
  }
  if ((chart.blockAreaList?.length ?? 0) > 0 || (chart.noiseAreaLayers?.length ?? 0) > 0) {
    issues.push(issue('noiseData', 'info', '结构', `包含 ${chart.blockAreaList?.length ?? 0} 个噪域；数据会完整保留，当前版本不渲染噪域。`));
  }
  if (chart.globalEvents && (Array.isArray(chart.globalEvents) ? chart.globalEvents.length : Object.keys(chart.globalEvents).length)) {
    issues.push(issue('globalEvents', 'info', '结构', '包含全局事件/模组数据；当前版本保留数据但不渲染。'));
  }
  if (chart.noiseAreaLayers?.length) {
    issues.push(issue('noiseLayers', 'info', '结构', '包含噪域层皮肤数据；当前版本保留数据但不渲染。'));
  }

  for (const [lineIndex, line] of lines.entries()) {
    const lineId = line._id;
    const factor = Number(line.bpmfactor ?? 1) || 1;
    const baseTarget = { lineIndex, lineId };

    if (Number.isInteger(Number(line.father)) && Number(line.father) >= 0) {
      if (Number(line.father) >= lines.length || Number(line.father) === lineIndex) {
        issues.push(issue('badParent', 'error', '结构', `判定线 ${lineIndex} 的父线索引无效。`, baseTarget));
      } else {
        const seen = new Set([lineIndex]);
        let cursor = Number(line.father);
        while (Number.isInteger(cursor) && cursor >= 0 && cursor < lines.length) {
          if (seen.has(cursor)) {
            issues.push(issue('parentCycle', 'error', '结构', `判定线 ${lineIndex} 的父子关系形成循环。`, baseTarget));
            break;
          }
          seen.add(cursor);
          cursor = Number(lines[cursor].father ?? -1);
        }
      }
    }

    const layer0 = line.eventLayers?.[0];
    for (const type of BASE_EVENT_TYPES) {
      if (!hasBaseline(layer0?.[type])) {
        issues.push(issue('missingBaseline', 'warning', '事件', `判定线 ${lineIndex} 的第 0 层「${EVENT_LABELS[type]}」缺少第 0 拍垫底事件。`, { ...baseTarget, type, layerIndex: 0 }));
      }
    }

    if (line.Texture && line.Texture !== 'line.png') {
      issues.push(issue('customTexture', 'info', '渲染', `判定线 ${lineIndex} 使用了自定义贴图「${line.Texture}」；当前版本以默认线条显示，导出时保留该字段。`, baseTarget));
    }
    if (line.attachUI) {
      issues.push(issue('attachUI', 'info', '渲染', `判定线 ${lineIndex} 绑定了界面元素「${line.attachUI}」；当前预览不绘制线系 UI。`, baseTarget));
    }
    if (line.extended?.textEvents?.some(event => event.start || event.end)) {
      issues.push(issue('lineText', 'info', '渲染', `判定线 ${lineIndex} 含文本事件；数据会保留，当前版本不以文本样式绘制。`, baseTarget));
    }

    const notes = line.notes ?? [];
    const holds = [];
    for (const [noteIndex, note] of notes.entries()) {
      const noteId = note._id;
      const label = NOTE_LABELS[note.type] ?? `类型 ${note.type}`;
      let startBeat = 0;
      let endBeat = 0;
      let startSeconds = 0;
      let endSeconds = 0;
      try {
        startBeat = beatValue(note.startTime);
        endBeat = beatValue(note.endTime);
        startSeconds = tempo.seconds(note.startTime, factor);
        endSeconds = tempo.seconds(note.endTime, factor);
      } catch {
        issues.push(issue('badNoteTime', 'error', '音符', `判定线 ${lineIndex} 的音符 ${noteIndex} 拍数无效。`, { ...baseTarget, noteId, noteIndex }));
        continue;
      }
      const target = { ...baseTarget, noteId, noteIndex };
      if (startBeat < 0) issues.push(issue('negativeNote', 'warning', '音符', `判定线 ${lineIndex} 的音符 ${noteIndex} 位于第 0 拍之前。`, target));
      if (note.type === 2 && endBeat <= startBeat) issues.push(issue('emptyHold', 'error', '音符', `判定线 ${lineIndex} 的 Hold 音符 ${noteIndex} 长度为零。`, target));
      if (!note.isFake && Math.abs(Number(note.positionX) || 0) > 700) {
        issues.push(issue('noteOffscreen', 'info', '音符', `判定线 ${lineIndex} 的音符 ${noteIndex} 横坐标超出 700。`, target));
      }
      if (!note.isFake && audioEndChart !== null && startSeconds > audioEndChart + 0.02) {
        issues.push(issue('noteAfterAudio', 'warning', '音符', `判定线 ${lineIndex} 的音符 ${noteIndex}（${NOTE_LABELS[note.type]}）晚于音乐结尾。`, target));
      }
      if (note.isFake) {
        // Fake notes are intentional; no issue, but collect for stats elsewhere.
      }
      if (note.type === 2) holds.push({ noteIndex, note, noteId, startBeat, endBeat, target });
      if (note.type !== 2 && note.endTime && endBeat !== startBeat) {
        // Non-hold end times are ignored by the game; RPE still stores them.
      }
    }

    holds.sort((left, right) => left.startBeat - right.startBeat);
    for (let index = 1; index < holds.length; index++) {
      const previous = holds[index - 1];
      const current = holds[index];
      if (current.startBeat < previous.endBeat - 1e-6) {
        issues.push(issue('holdOverlap', 'warning', '音符', `判定线 ${lineIndex} 的 Hold ${previous.noteIndex} 与 Hold ${current.noteIndex} 身体重叠。`, current.target));
      }
    }

    if (line.isGif) issues.push(issue('lineGif', 'info', '渲染', `判定线 ${lineIndex} 标记为 GIF；当前版本以静态判定线渲染。`, baseTarget));

    for (const [layerIndex, layer] of (line.eventLayers ?? []).entries()) {
      for (const type of [...BASE_EVENT_TYPES, ...EXTENDED_EVENT_TYPES]) {
        for (const [eventIndex, event] of (layer?.[type] ?? []).entries()) {
          const target = { ...baseTarget, layerIndex, type, eventId: event._id, eventIndex };
          let start = 0;
          let end = 0;
          try {
            start = beatValue(event.startTime);
            end = beatValue(event.endTime);
          } catch {
            issues.push(issue('badEventTime', 'error', '事件', `判定线 ${lineIndex} 的「${EVENT_LABELS[type] ?? type}」事件拍数无效。`, target));
            continue;
          }
          if (end < start) issues.push(issue('reversedEvent', 'error', '事件', `判定线 ${lineIndex} 的「${EVENT_LABELS[type] ?? type}」事件结束时间早于开始时间。`, target));
          if (type !== 'textEvents' && type !== 'colorEvents' && type !== 'paintEvents') {
            if (!Number.isFinite(Number(event.start)) || !Number.isFinite(Number(event.end))) {
              issues.push(issue('badEventValue', 'error', '事件', `判定线 ${lineIndex} 的「${EVENT_LABELS[type] ?? type}」事件数值无效。`, target));
            }
          }
          if (event.customEasing) issues.push(issue('customEasing', 'info', '渲染', `判定线 ${lineIndex} 的「${EVENT_LABELS[type] ?? type}」事件使用了自定义动画曲线；当前版本按标准缓动近似显示，数据保留。`, target));
          if (event.trajectory) issues.push(issue('trajectory', 'info', '渲染', `判定线 ${lineIndex} 的「${EVENT_LABELS[type] ?? type}」事件使用了整体轨迹；当前版本以端点数值显示，数据保留。`, target));
        }
      }
    }

  }

  if (options.audioDuration != null && Number(chart.META?.song)) {
    const end = chartEndSeconds(chart, tempo);
    if (end > audioDuration - offsetSeconds + 0.5) {
      issues.push(issue('chartAfterAudio', 'info', '素材', `部分物件超过音乐可用长度（${audioDuration.toFixed(2)} 秒）。可调整音乐或 META 偏移。`));
    }
  }

  issues.sort((left, right) => (SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity])
    || left.category.localeCompare(right.category)
    || left.message.localeCompare(right.message));
  return issues;
}

export function diagnosticSummary(issues) {
  return issues.reduce((summary, entry) => {
    summary.total += 1;
    summary[entry.severity] = (summary[entry.severity] ?? 0) + 1;
    return summary;
  }, { total: 0, error: 0, warning: 0, info: 0 });
}

export function filterDiagnostics(issues, severity) {
  return severity === 'all' ? issues : issues.filter(entry => entry.severity === severity);
}
