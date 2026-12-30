import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const BASE_RAW = 'https://raw.githubusercontent.com/dkaraush/tinyasr/main';

const ASSETS = [
  // Already downloaded by user, checked/skipped if present
  { url: `${BASE_RAW}/models/fa.tzf.gz`, dest: path.join(ROOT, 'models', 'fa.tzf.gz') },
  { url: `${BASE_RAW}/models/en-ru-uk.tzf.gz`, dest: path.join(ROOT, 'models', 'en-ru-uk.tzf.gz') },
  // Required supporting tinyasr models
  { url: `${BASE_RAW}/models/silero_vad.onnx.gz`, dest: path.join(ROOT, 'models', 'silero_vad.onnx.gz') },
  { url: `${BASE_RAW}/models/tinylid.bin.gz`, dest: path.join(ROOT, 'models', 'tinylid.bin.gz') },
  { url: `${BASE_RAW}/models/tinypar.tpar.gz`, dest: path.join(ROOT, 'models', 'tinypar.tpar.gz') },
  // Precompiled WASM binaries (single-threaded + multi-threaded, standard + relaxed SIMD)
  { url: `${BASE_RAW}/web/tinyasr.wasm`, dest: path.join(ROOT, 'packages', 'core-asr', 'wasm', 'tinyasr.wasm') },
  { url: `${BASE_RAW}/web/tinyasr-relaxed.wasm`, dest: path.join(ROOT, 'packages', 'core-asr', 'wasm', 'tinyasr-relaxed.wasm') },
  { url: `${BASE_RAW}/web/tinyasr-mt.wasm`, dest: path.join(ROOT, 'packages', 'core-asr', 'wasm', 'tinyasr-mt.wasm') },
  { url: `${BASE_RAW}/web/tinyasr-mt-relaxed.wasm`, dest: path.join(ROOT, 'packages', 'core-asr', 'wasm', 'tinyasr-mt-relaxed.wasm') },
];

async function downloadFile(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
    console.log(`[skip] ${path.relative(ROOT, dest)} (${fs.statSync(dest).size} bytes)`);
    return;
  }

  console.log(`[fetch] ${path.relative(ROOT, dest)} <- ${url}`);
  const tmpDest = `${dest}.tmp`;
  try {
    // Prefer curl.exe on Windows / curl on Unix for reliable proxy & resume handling
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    execFileSync(curlBin, ['-fSL', '--retry', '3', '--retry-delay', '2', url, '-o', tmpDest], {
      stdio: 'inherit',
    });
    fs.renameSync(tmpDest, dest);
    console.log(`[ok] ${path.relative(ROOT, dest)} (${fs.statSync(dest).size} bytes)`);
  } catch (err) {
    if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
    throw err;
  }
}

async function main() {
  for (const asset of ASSETS) {
    await downloadFile(asset.url, asset.dest);
  }
  console.log('\nAll tinyasr assets are ready.');
}

main().catch((err) => {
  console.error('Failed to fetch tinyasr assets:', err);
  process.exit(1);
});
