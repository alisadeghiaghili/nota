import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import {
  TinyAsrWasmEngine,
  gunzipBytes,
  DualChannelLiveCoordinator,
  transcribePcmFile,
} from '../dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const MODELS_DIR = path.join(ROOT, 'models');
const WASM_DIR = path.join(__dirname, '..', 'wasm');

async function readGz(name) {
  const full = path.join(MODELS_DIR, name);
  const gz = new Uint8Array(fs.readFileSync(full));
  return gunzipBytes(gz);
}

async function main() {
  console.log('--- tinyasr Core WASM Smoke Test ---');
  const relaxedPath = path.join(WASM_DIR, 'tinyasr-relaxed.wasm');
  const plainPath = path.join(WASM_DIR, 'tinyasr.wasm');
  const relaxedBytes = new Uint8Array(fs.readFileSync(relaxedPath));
  const wasmBytes = WebAssembly.validate(relaxedBytes)
    ? relaxedBytes
    : new Uint8Array(fs.readFileSync(plainPath));

  const engine = await TinyAsrWasmEngine.create(wasmBytes);
  const ver = engine.version();
  console.log(`[ok] tinyasr_version() = ${ver}`);
  assert.equal(ver, 10, 'Expected tinyasr API version 10');

  console.log('[load] decompressing silero_vad, tinypar, tinylid, fa, en-ru-uk...');
  const [vad, para, lid, faAsr, enAsr] = await Promise.all([
    readGz('silero_vad.onnx.gz'),
    readGz('tinypar.tpar.gz'),
    readGz('tinylid.bin.gz'),
    readGz('fa.tzf.gz'),
    readGz('en-ru-uk.tzf.gz'),
  ]);

  engine.setVad(vad);
  engine.setPara(para);

  const faLangs = engine.loadModel('fa', faAsr);
  console.log('[ok] loaded fa.tzf -> langs:', faLangs);
  assert.ok(faLangs.includes('fa'));

  const enLangs = engine.loadModel('en', enAsr);
  console.log('[ok] loaded en-ru-uk.tzf -> langs:', enLangs);
  assert.ok(enLangs.includes('en'));

  const lidOk = engine.loadLid(lid);
  console.log('[ok] loaded tinylid.bin with Silero VAD:', lidOk);
  assert.equal(lidOk, true);

  // Test dual-channel live coordinator with 1s synthetic low-level audio
  const pcm1s = new Float32Array(16000);
  for (let i = 0; i < pcm1s.length; i++) {
    pcm1s[i] = Math.sin((2 * Math.PI * 220 * i) / 16000) * 0.02;
  }

  const coordinator = new DualChannelLiveCoordinator(engine, 'smoke-meeting');
  coordinator.start({
    dualChannel: true,
    languageMode: 'auto',
    beam: 1,
    context: {
      title: 'جلسه طراحی API Gateway',
      participants: 'علی، سارا، John',
      vocabulary: 'Kubernetes, tinyasr, PostgreSQL, میکروسرویس',
    },
  });
  for (let off = 0; off < pcm1s.length; off += 1600) {
    coordinator.pushAudio('mic', pcm1s.subarray(off, off + 1600));
    coordinator.pushAudio('system', pcm1s.subarray(off, off + 1600));
  }
  coordinator.finish();
  console.log('[ok] DualChannelLiveCoordinator (Mic + System + Context Biasing) passed');

  // Test file transcriber on both FA and EN
  const faRes = transcribePcmFile(engine, pcm1s, {
    meetingId: 'smoke-file-fa',
    languageMode: 'fa',
    beam: 1,
  });
  console.log(`[ok] FileTranscriber(fa): duration=${faRes.durationSec}s, rtf=${faRes.rtf.toFixed(3)}`);

  const enRes = transcribePcmFile(engine, pcm1s, {
    meetingId: 'smoke-file-en',
    languageMode: 'en',
    beam: 1,
  });
  console.log(`[ok] FileTranscriber(en): duration=${enRes.durationSec}s, rtf=${enRes.rtf.toFixed(3)}`);

  engine.dispose();
  console.log('--- ALL SMOKE TESTS PASSED ---');
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
