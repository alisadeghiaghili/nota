import { gunzipBytes } from './wasm-bridge.js';

export type ModelFileName =
  | 'fa.tzf.gz'
  | 'en-ru-uk.tzf.gz'
  | 'silero_vad.onnx.gz'
  | 'tinylid.bin.gz'
  | 'tinypar.tpar.gz';

export type WasmFileName =
  | 'tinyasr-relaxed.wasm'
  | 'tinyasr.wasm'
  | 'tinyasr-mt-relaxed.wasm'
  | 'tinyasr-mt.wasm';

export interface AssetLoadOptions {
  modelsBaseUrl?: string;
  wasmBaseUrl?: string;
  onProgress?: (name: string, loaded: number, total: number) => void;
}

async function getOpfsDir(subDir: string): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(subDir, { create: true });
  } catch {
    return null;
  }
}

async function readFromOpfs(subDir: string, name: string): Promise<Uint8Array | null> {
  const dir = await getOpfsDir(subDir);
  if (!dir) return null;
  try {
    const fh = await dir.getFileHandle(name);
    const file = await fh.getFile();
    if (file.size < 1024) return null;
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

async function writeToOpfs(subDir: string, name: string, data: Uint8Array): Promise<void> {
  const dir = await getOpfsDir(subDir);
  if (!dir) return;
  try {
    const fh = await dir.getFileHandle(name, { create: true });
    const writable = await fh.createWritable();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    await writable.write(copy);
    await writable.close();
  } catch (err) {
    console.warn(`OPFS cache write skipped for ${name}:`, err);
  }
}

async function fetchWithProgress(
  url: string,
  name: string,
  onProgress?: (name: string, loaded: number, total: number) => void
): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${name} (${res.status} ${res.statusText}) from ${url}`);
  }
  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || !onProgress) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(name, buf.byteLength, total || buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(name, loaded, total || loaded);
    }
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function loadCompressedModel(
  filename: ModelFileName,
  opts: AssetLoadOptions = {}
): Promise<Uint8Array> {
  // 1. Electron desktop direct disk access
  if (typeof window !== 'undefined' && window.meetingDesktop?.isElectron) {
    const gz = await window.meetingDesktop.readModelFile(filename);
    opts.onProgress?.(filename, gz.byteLength, gz.byteLength);
    return gunzipBytes(gz);
  }

  // 2. OPFS offline cache
  const cached = await readFromOpfs('tinyasr-models', filename);
  if (cached) {
    opts.onProgress?.(filename, cached.byteLength, cached.byteLength);
    return gunzipBytes(cached);
  }

  // 3. Network fetch + persist in OPFS
  const base = (opts.modelsBaseUrl ?? '/models').replace(/\/$/, '');
  const gz = await fetchWithProgress(`${base}/${filename}`, filename, opts.onProgress);
  await writeToOpfs('tinyasr-models', filename, gz);
  return gunzipBytes(gz);
}

export async function loadBestWasmBinary(opts: AssetLoadOptions = {}): Promise<{
  bytes: Uint8Array;
  variant: WasmFileName;
}> {
  const candidates: WasmFileName[] = ['tinyasr-relaxed.wasm', 'tinyasr.wasm'];
  const base = (opts.wasmBaseUrl ?? '/wasm').replace(/\/$/, '');

  for (const variant of candidates) {
    try {
      let bytes: Uint8Array;
      if (typeof window !== 'undefined' && window.meetingDesktop?.isElectron) {
        bytes = await window.meetingDesktop.readWasmFile(variant);
      } else {
        const cached = await readFromOpfs('tinyasr-wasm', variant);
        if (cached) {
          bytes = cached;
        } else {
          bytes = await fetchWithProgress(`${base}/${variant}`, variant, opts.onProgress);
          await writeToOpfs('tinyasr-wasm', variant, bytes);
        }
      }
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      if (WebAssembly.validate(copy)) {
        return { bytes: copy, variant };
      }
    } catch {
      // Try next variant
    }
  }
  throw new Error('Could not load any compatible tinyasr WebAssembly binary.');
}

export async function isModelCachedInOpfs(filename: ModelFileName): Promise<boolean> {
  if (typeof window !== 'undefined' && window.meetingDesktop?.isElectron) return true;
  const cached = await readFromOpfs('tinyasr-models', filename);
  return cached !== null;
}
