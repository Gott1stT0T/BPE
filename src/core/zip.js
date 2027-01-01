// Small ZIP reader/writer used for .pez project packages. It follows the
// standard central-directory layout and supports stored and deflated entries.

const encoder = new TextEncoder();
const utf8 = new TextDecoder();
const ZIP64_MARKER = 0xffffffff;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function validateEntryName(name) {
  if (!name || name.startsWith('/') || name.includes('\\') || name.includes('\0') || name.includes(':') || name.split('/').includes('..')) {
    throw new Error(`压缩包中包含不安全的路径：${name}`);
  }
}

function decodeFileName(bytes, flags) {
  if (flags & 0x800) return utf8.decode(bytes);
  try {
    return new TextDecoder('gb18030').decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

export function inspectZip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let trailer = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
      trailer = offset;
      break;
    }
  }
  if (trailer < 0) throw new Error('不是有效的 ZIP / PEZ 文件');
  const count = view.getUint16(trailer + 10, true);
  if (view.getUint16(trailer + 4, true) || view.getUint16(trailer + 6, true) || count === 0xffff
    || view.getUint32(trailer + 12, true) === ZIP64_MARKER || view.getUint32(trailer + 16, true) === ZIP64_MARKER) {
    throw new Error('暂不支持 ZIP64、分卷或加密压缩包');
  }
  const entries = [];
  const names = new Set();
  let offset = view.getUint32(trailer + 16, true);
  let declaredBytes = 0;
  let largestFile = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > trailer || view.getUint32(offset, true) !== 0x02014b50) throw new Error('压缩包目录损坏');
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const checksum = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameSize = view.getUint16(offset + 28, true);
    const extraSize = view.getUint16(offset + 30, true);
    const commentSize = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    declaredBytes += size;
    largestFile = Math.max(largestFile, size);
    if (flags & 1 || size === ZIP64_MARKER || compressedSize === ZIP64_MARKER || localOffset === ZIP64_MARKER) {
      throw new Error('暂不支持加密或 ZIP64 条目');
    }
    if (offset + 46 + nameSize + extraSize + commentSize > trailer) throw new Error('压缩包目录损坏');
    const name = decodeFileName(bytes.subarray(offset + 46, offset + 46 + nameSize), flags);
    validateEntryName(name);
    if (names.has(name)) throw new Error(`压缩包中存在重名文件：${name}`);
    names.add(name);
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('压缩包文件头损坏');
    const dataOffset = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    if (dataOffset + compressedSize > offset) throw new Error('压缩包数据越界');
    if (method === 0 && size !== compressedSize) throw new Error('压缩包存储条目大小不一致');
    entries.push({ name, method, checksum, size, compressedSize, dataOffset });
    offset += 46 + nameSize + extraSize + commentSize;
  }
  return { entries, count, declaredBytes, largestFile, compressedBytes: bytes.length };
}

export async function readZip(buffer, { maxFiles = 4000, maxBytes = 768 * 1024 * 1024, maxFileBytes = 512 * 1024 * 1024 } = {}) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const directory = inspectZip(buffer);
  if (directory.count > maxFiles) throw new Error('压缩包文件数量过多');
  if (directory.declaredBytes > maxBytes || directory.largestFile > maxFileBytes) throw new Error('压缩包解压后体积过大');
  const files = new Map();
  for (const { name, method, checksum, size, compressedSize, dataOffset } of directory.entries) {
    if (name.endsWith('/')) continue;
    let contents;
    if (method === 0) {
      contents = bytes.slice(dataOffset, dataOffset + compressedSize);
    } else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压 deflate 条目，请使用新版 Edge 或 Chrome');
      const stream = new Blob([bytes.subarray(dataOffset, dataOffset + compressedSize)]).stream()
        .pipeThrough(new DecompressionStream('deflate-raw'));
      const reader = stream.getReader();
      const chunks = [];
      let length = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > size) {
          await reader.cancel();
          throw new Error(`压缩条目超出声明大小：${name}`);
        }
        chunks.push(value);
      }
      contents = new Uint8Array(length);
      let cursor = 0;
      for (const chunk of chunks) {
        contents.set(chunk, cursor);
        cursor += chunk.length;
      }
    } else {
      throw new Error(`不支持的压缩方式 (${method})：${name}`);
    }
    if (contents.length !== size) throw new Error(`解压长度不一致：${name}`);
    if (crc32(contents) !== checksum) throw new Error(`CRC 校验失败：${name}`);
    files.set(name, contents);
  }
  return files;
}

export function writeZip(files) {
  const records = [];
  const directories = [];
  let offset = 0;
  let count = 0;
  for (const [name, contents] of files) {
    validateEntryName(name);
    if (!(contents instanceof Uint8Array)) throw new Error('writeZip 只接受 Uint8Array 内容');
    const nameBytes = encoder.encode(name);
    if (nameBytes.length > 65535) throw new Error('文件名过长');
    if (contents.length >= ZIP64_MARKER || offset + 30 + nameBytes.length + contents.length >= ZIP64_MARKER) {
      throw new Error('打包内容超过 4 GiB，暂不支持');
    }
    const record = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x800, true);
    view.setUint16(8, 0, true);
    view.setUint32(14, crc32(contents), true);
    view.setUint32(18, contents.length, true);
    view.setUint32(22, contents.length, true);
    view.setUint16(26, nameBytes.length, true);
    record.set(nameBytes, 30);

    const directory = new Uint8Array(46 + nameBytes.length);
    const central = new DataView(directory.buffer);
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x800, true);
    central.setUint32(16, crc32(contents), true);
    central.setUint32(20, contents.length, true);
    central.setUint32(24, contents.length, true);
    central.setUint16(28, nameBytes.length, true);
    central.setUint32(42, offset, true);
    directory.set(nameBytes, 46);

    records.push(record, contents);
    directories.push(directory);
    offset += record.length + contents.length;
    count += 1;
  }
  if (count >= 0xffff) throw new Error('文件数量超过 ZIP 限制');
  const directorySize = directories.reduce((total, entry) => total + entry.length, 0);
  if (directorySize >= ZIP64_MARKER) throw new Error('ZIP 目录过大');
  const trailer = new Uint8Array(22);
  const view = new DataView(trailer.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, directorySize, true);
  view.setUint32(16, offset, true);
  return new Blob([...records, ...directories, trailer], { type: 'application/zip' });
}

export function bytesToText(bytes) {
  return utf8.decode(bytes).replace(/^\uFEFF/, '');
}
