// zip.js — 极简 ZIP 读写（只依赖 node:zlib，无第三方包）
// 写：deflate（压不小就用 store），UTF-8 文件名（flag bit 11），不支持 zip64（单文件/总量 < 4GB）
// 读：按中央目录逐条解压，校验 CRC32；只支持 store(0) / deflate(8)
import zlib from 'node:zlib';

const SIG_LFH = 0x04034b50;
const SIG_CDH = 0x02014b50;
const SIG_EOCD = 0x06054b50;

const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

/**
 * 生成 zip 字节流
 * @param {{name:string, data:Buffer|string}[]} entries
 * @returns {Buffer}
 */
export function createZip(entries = []) {
  if (entries.length > 0xffff) throw new Error('zip 条目数超过 65535（不支持 zip64）');
  const stamp = new Date();
  const t = dosTime(stamp);
  const d = dosDate(stamp);
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = String(e.name).replace(/\\/g, '/');
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data ?? ''), 'utf8');
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const method = deflated.length < raw.length ? 8 : 0;
    const body = method === 8 ? deflated : raw;
    const crc = zlib.crc32(raw) >>> 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(SIG_LFH, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(t, 10);
    lfh.writeUInt16LE(d, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(body.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    chunks.push(lfh, nameBuf, body);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(SIG_CDH, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(t, 12);
    cdh.writeUInt16LE(d, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(body.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    central.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

/**
 * 解析 zip 字节流
 * @param {Buffer} buf
 * @param {number} [maxBytes=512*1024*1024] 解压后总字节上限（防 zip 炸弹，边解压边拒绝）
 * @returns {Map<string, Buffer>}
 */
export function readZip(buf, maxBytes = 512 * 1024 * 1024) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (b.length < 22) throw new Error('zip 文件过短');
  let eocd = -1;
  const minPos = Math.max(0, b.length - 65557);
  for (let i = b.length - 22; i >= minPos; i -= 1) {
    if (b.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('找不到 zip 结束标记（不是有效的 zip 文件）');
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  const out = new Map();
  let totalBytes = 0;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== SIG_CDH) throw new Error('zip 中央目录损坏');
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20);
    const usize = b.readUInt32LE(p + 24);
    if (csize === 0xffffffff || usize === 0xffffffff) throw new Error('不支持 zip64 数据包');
    const nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30);
    const commentLen = b.readUInt16LE(p + 32);
    const lho = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (out.has(name)) throw new Error(`zip 条目重复（后写不得覆盖前写）：${name}`);
    p += 46 + nameLen + extraLen + commentLen;
    // 边解压边拒绝：单条目 usize 超限直接报错
    if (usize > maxBytes) throw new Error(`zip 条目解压后过大（${usize} 字节 > 上限 ${maxBytes} 字节）：${name || '(unknown)'}`);
    if (lho + 30 > b.length || b.readUInt32LE(lho) !== SIG_LFH) throw new Error(`zip 本地文件头损坏：${name}`);
    const dataStart = lho + 30 + b.readUInt16LE(lho + 26) + b.readUInt16LE(lho + 28);
    if (dataStart + csize > b.length) throw new Error(`zip 条目被截断：${name}`);
    const raw = b.subarray(dataStart, dataStart + csize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: maxBytes - totalBytes });
    else throw new Error(`不支持的 zip 压缩方式（method=${method}）：${name}`);
    totalBytes += data.length;
    if (totalBytes > maxBytes) throw new Error(`zip 解压总量超限（${totalBytes} > ${maxBytes} 字节），已拒绝`);
    if (typeof zlib.crc32 === 'function' && (zlib.crc32(data) >>> 0) !== crc) throw new Error(`zip 条目 CRC 校验失败：${name}`);
    out.set(name, data);
  }
  return out;
}
