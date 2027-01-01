// Phira / prpr note resource pack support. The importer intentionally accepts
// a conservative subset of the public format: the four note types, their
// multi-hit variants, the hold atlas metadata and an optional hit effect atlas.
// Sounds in the archive are listed but not required by the editor.

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
const REQUIRED_BASES = ['click', 'drag', 'flick', 'hold'];

export function imageMimeForName(name = '') {
  const lower = String(name).toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/png';
}

function normalizeName(name) {
  return String(name ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function baseName(name) {
  return normalizeName(name).split('/').pop() ?? '';
}

function dirName(name) {
  const value = normalizeName(name);
  const index = value.lastIndexOf('/');
  return index < 0 ? '' : value.slice(0, index + 1);
}

function stripQuotes(value) {
  const text = String(value ?? '').trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  return text;
}

function parseYamlScalar(raw) {
  const value = stripQuotes(raw);
  if (!value) return '';
  if (value.startsWith('[') && value.endsWith(']')) {
    return value.slice(1, -1).split(',').map(part => parseYamlScalar(part.trim()));
  }
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(value)) return Number(value);
  return value;
}

/** Parse the flat key/value YAML subset used by Phira resource packs. */
export function parseNoteSkinInfo(text) {
  const meta = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('- ')) continue;
    const colon = trimmed.indexOf(':');
    if (colon < 0) continue;
    const key = trimmed.slice(0, colon).trim();
    if (!key) continue;
    meta[key] = parseYamlScalar(trimmed.slice(colon + 1));
  }
  return meta;
}

function chooseRoot(names) {
  const info = names.filter(name => ['info.yml', 'info.yaml'].includes(baseName(name).toLowerCase()));
  if (info.length) {
    info.sort((left, right) => normalizeName(left).split('/').length - normalizeName(right).split('/').length);
    return dirName(info[0]);
  }
  const click = names.find(name => baseName(name).toLowerCase() === 'click.png');
  return click ? dirName(click) : '';
}

/**
 * @param {Map<string, Uint8Array>|Record<string, Uint8Array>} files
 * @param {string} fileName
 */
export function parseNoteSkinArchive(files, fileName = '') {
  const entries = files instanceof Map ? files : new Map(Object.entries(files ?? {}));
  const names = [...entries.keys()].map(normalizeName);
  const originalByName = new Map([...entries.keys()].map(name => [normalizeName(name), name]));
  const root = chooseRoot(names);
  const byLower = new Map(names.map(name => [name.toLowerCase(), name]));
  const relativeNames = names.filter(name => !root || name.toLowerCase().startsWith(root.toLowerCase()))
    .map(name => root ? name.slice(root.length) : name);

  const findRelative = relative => {
    const direct = byLower.get(`${root}${relative}`.toLowerCase());
    if (direct) return direct;
    const matches = names.filter(name => baseName(name).toLowerCase() === baseName(relative).toLowerCase());
    return matches.length === 1 ? matches[0] : null;
  };
  const readBytes = name => name ? entries.get(originalByName.get(name)) ?? entries.get(name) : null;

  const infoName = findRelative('info.yml') ?? findRelative('info.yaml');
  let meta = {};
  if (infoName) {
    const bytes = readBytes(infoName);
    if (bytes) meta = parseNoteSkinInfo(new TextDecoder().decode(bytes));
  }

  const findImage = bases => {
    for (const base of bases) {
      for (const extension of IMAGE_EXTENSIONS) {
        const found = findRelative(`${base}${extension}`);
        if (found) return found;
      }
    }
    return null;
  };
  const images = {};
  const addImage = (key, bases) => {
    const name = findImage(bases);
    if (!name) return false;
    const bytes = readBytes(name);
    if (!bytes) return false;
    images[key] = { name: baseName(name), bytes };
    return true;
  };
  const missing = [];
  const requiredAliases = {
    click: ['click', 'tap'],
    drag: ['drag'],
    flick: ['flick'],
    hold: ['hold'],
  };
  for (const base of REQUIRED_BASES) {
    if (!addImage(base, requiredAliases[base])) missing.push(`${base}.png`);
  }
  if (missing.length) {
    throw new Error(`音符材质包缺少必要图片：${missing.join('、')}。需要 Phira 资源包的 click.png / drag.png / flick.png / hold.png。`);
  }
  addImage('clickMh', ['click_mh', 'tap_mh']);
  addImage('dragMh', ['drag_mh']);
  addImage('flickMh', ['flick_mh']);
  addImage('holdMh', ['hold_mh']);
  addImage('hitFx', ['hit_fx']);
  if (!images.clickMh) images.clickMh = { ...images.click };
  if (!images.dragMh) images.dragMh = { ...images.drag };
  if (!images.flickMh) images.flickMh = { ...images.flick };
  if (!images.holdMh) images.holdMh = { ...images.hold };

  const audio = {};
  for (const base of ['click', 'drag', 'flick', 'ending']) {
    const found = findRelative(`${base}.ogg`);
    if (found) audio[base] = baseName(found);
  }

  const normalizeAtlas = value => {
    if (!Array.isArray(value) || value.length < 2) return null;
    const pair = value.slice(0, 2).map(entry => Number(entry));
    if (!pair.every(Number.isFinite) || pair.some(entry => entry < 0)) return null;
    return pair;
  };
  const holdAtlas = normalizeAtlas(meta.holdAtlas) ?? [50, 50];
  const holdAtlasMH = normalizeAtlas(meta.holdAtlasMH) ?? holdAtlas;
  const hitFx = Array.isArray(meta.hitFx) && meta.hitFx.length >= 2
    ? meta.hitFx.slice(0, 2).map(entry => Math.max(1, Math.round(Number(entry) || 1)))
    : null;

  return {
    format: 'phira',
    root,
    fileName: fileName || (infoName ? baseName(infoName) : 'note-skin.zip'),
    resourceNames: relativeNames,
    meta: {
      name: String(meta.name ?? '') || (fileName ? fileName.replace(/\.[^.]+$/, '') : '未命名音符材质'),
      author: meta.author === undefined ? '' : String(meta.author),
      description: meta.description === undefined ? '' : String(meta.description),
      holdAtlas,
      holdAtlasMH,
      holdRepeat: Boolean(meta.holdRepeat),
      holdKeepHead: Boolean(meta.holdKeepHead),
      holdCompact: Boolean(meta.holdCompact),
      hitFx,
      hitFxDuration: Number(meta.hitFxDuration) > 0 ? Number(meta.hitFxDuration) : 0.5,
      hitFxScale: Number(meta.hitFxScale) > 0 ? Number(meta.hitFxScale) : 1,
      hitFxRotate: Boolean(meta.hitFxRotate),
      hitFxTinted: meta.hitFxTinted === undefined ? true : Boolean(meta.hitFxTinted),
      hideParticles: Boolean(meta.hideParticles),
    },
    images,
    audio,
  };
}
