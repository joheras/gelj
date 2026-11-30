// Minimal ZIP reader (stored and deflated entries) for archives written by java.util.zip, such as the
// backups and experiment exports of desktop GelJ. Inflation uses the platform's DecompressionStream.

export interface ArchiveFile {
  /** Path inside the archive, with '/' separators (backslashes written by Windows are converted). */
  path: string;
  bytes: Uint8Array;
}

export class ZipError extends Error {}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new ZipError('This browser cannot decompress ZIP files.');
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function normalisePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.?\/+/, '');
}

/** Lists and extracts the files of a ZIP archive (directories are skipped). */
export async function readZip(buf: ArrayBuffer | Uint8Array): Promise<ArchiveFile[]> {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('Not a ZIP file.');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new ZipError('ZIP64 archives are not supported.');
  const utf8 = new TextDecoder('utf-8');
  const latin = new TextDecoder('windows-1252');
  const out: ArchiveFile[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CENTRAL) throw new ZipError('Damaged ZIP file (central directory).');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const rawName = bytes.subarray(p + 46, p + 46 + nameLen);
    const name = (flags & 0x800 ? utf8 : latin).decode(rawName);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.endsWith('\\')) continue;
    if (flags & 1) throw new ZipError(`${name} is encrypted.`);
    if (view.getUint32(local, true) !== LOCAL) throw new ZipError('Damaged ZIP file (local header).');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    let content: Uint8Array;
    if (method === 0) content = data.slice();
    else if (method === 8) content = await inflateRaw(data);
    else throw new ZipError(`${name} uses an unsupported compression method (${method}).`);
    out.push({ path: normalisePath(name), bytes: content });
  }
  return out;
}
