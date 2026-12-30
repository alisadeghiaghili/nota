import type { MeetingContextBias, RecognizedLang, TranscriptWord } from '@meeting-ast/shared-types';

export interface TinyAsrRawEvent {
  type: 'commit' | 'replace' | 'partial' | 'eou';
  words?: TranscriptWord[];
  open?: TranscriptWord[];
  tail?: TranscriptWord[];
  at?: number;
  p?: number;
}

interface TinyAsrWasmExports {
  memory: WebAssembly.Memory;
  tinyasr_version(): number;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_clock(): number;
  tinyasr_load(asrPtr: number, asrLen: number, vadPtr: number, vadLen: number, errPtr: number, errLen: number): number;
  tinyasr_set_para(m: number, paraPtr: number, paraLen: number, errPtr: number, errLen: number): number;
  tinyasr_free(m: number): void;
  tinyasr_chunk_ms(m: number): number;
  tinyasr_lang_count(m: number): number;
  tinyasr_lang(m: number, i: number): number;
  tinyasr_session_new(
    m: number,
    langPtr: number,
    clockPtr: number,
    beam: number,
    lowCpu: number,
    errPtr: number,
    errLen: number
  ): number;
  tinyasr_session_set_context(
    s: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number
  ): void;
  tinyasr_session_push(s: number, pcmPtr: number, n: number): number;
  tinyasr_session_finish(s: number): number;
  tinyasr_session_lang(s: number): number;
  tinyasr_session_free(s: number): void;

  tinyasr_file_new(m: number, langPtr: number, beam: number, errPtr: number, errLen: number): number;
  tinyasr_file_set_context(
    f: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number
  ): void;
  tinyasr_file_push(f: number, pcmPtr: number, n: number): void;
  tinyasr_file_finish(f: number): void;
  tinyasr_file_lang(f: number): number;
  tinyasr_file_next(f: number): number;
  tinyasr_file_progress(f: number): number;
  tinyasr_file_position(f: number): number;
  tinyasr_file_free(f: number): void;

  tinylid_alloc?(n: number): number;
  tinylid_dealloc?(p: number, n: number): void;
  tinylid_load?(modelPtr: number, len: number): number;
  tinylid_free?(m: number): void;
  tinylid_set_vad?(m: number, vadPtr: number, len: number): number;
  tinylid_num_languages?(m: number): number;
  tinylid_language?(m: number, i: number): number;
  tinylid_detect?(
    m: number,
    pcmPtr: number,
    n: number,
    candPtr: number,
    langOutPtr: number,
    langLen: number,
    pOutPtr: number
  ): number;
  tinylid_speech?(m: number, pcmPtr: number, n: number, outPtr: number): number | bigint;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Decompresses gzip bytes using the Web/Node standard DecompressionStream API.
 * If the buffer does not start with the gzip magic header (0x1f 0x8b), returns it as-is.
 */
export async function gunzipBytes(data: Uint8Array): Promise<Uint8Array> {
  if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    void writer.write(copy);
    void writer.close();
    const response = new Response(ds.readable);
    const buf = await response.arrayBuffer();
    return new Uint8Array(buf);
  }
  return data;
}

export class TinyAsrWasmEngine {
  private ex: TinyAsrWasmExports;
  private memObj: WebAssembly.Memory;
  private models = new Map<RecognizedLang, number>();
  private lidPtr = 0;
  private vadBytes: Uint8Array | null = null;
  private paraBytes: Uint8Array | null = null;

  private constructor(ex: TinyAsrWasmExports, memory: WebAssembly.Memory) {
    this.ex = ex;
    this.memObj = memory;
  }

  static async create(wasmBytes: Uint8Array): Promise<TinyAsrWasmEngine> {
    const now = () => (typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000);
    const wasmCopy = new Uint8Array(wasmBytes.byteLength);
    wasmCopy.set(wasmBytes);
    const mod = await WebAssembly.compile(wasmCopy);
    const inst = await WebAssembly.instantiate(mod, { env: { now } });
    const ex = inst.exports as unknown as TinyAsrWasmExports;
    return new TinyAsrWasmEngine(ex, ex.memory);
  }

  version(): number {
    return this.ex.tinyasr_version();
  }

  private u8(): Uint8Array {
    return new Uint8Array(this.memObj.buffer);
  }

  private f32(ptr: number, len: number): Float32Array {
    return new Float32Array(this.memObj.buffer, ptr, len);
  }

  private putBytes(bytes: Uint8Array): [number, number] {
    const ptr = this.ex.tinyasr_alloc(bytes.length);
    this.u8().set(bytes, ptr);
    return [ptr, bytes.length];
  }

  private putCString(str: string): [number, number] {
    const encoded = encoder.encode(`${str}\0`);
    return this.putBytes(encoded);
  }

  private freeBuf([ptr, len]: [number, number]): void {
    if (ptr !== 0) {
      this.ex.tinyasr_dealloc(ptr, len);
    }
  }

  private readCString(ptr: number): string {
    if (!ptr) return '';
    const mem = this.u8();
    let end = ptr;
    while (end < mem.length && mem[end] !== 0) end++;
    return decoder.decode(mem.subarray(ptr, end));
  }

  private withPcm<T>(pcm: Float32Array, fn: (ptr: number) => T): T {
    const byteLen = pcm.length * 4;
    const ptr = this.ex.tinyasr_alloc(byteLen);
    this.f32(ptr, pcm.length).set(pcm);
    try {
      return fn(ptr);
    } finally {
      this.ex.tinyasr_dealloc(ptr, byteLen);
    }
  }

  setVad(uncompressedVad: Uint8Array): void {
    this.vadBytes = uncompressedVad;
  }

  setPara(uncompressedPara: Uint8Array | null): void {
    this.paraBytes = uncompressedPara;
  }

  loadModel(lang: RecognizedLang, uncompressedAsr: Uint8Array): string[] {
    if (!this.vadBytes) {
      throw new Error('Silero VAD must be loaded via setVad() before loadModel().');
    }
    const existing = this.models.get(lang);
    if (existing) {
      this.ex.tinyasr_free(existing);
      this.models.delete(lang);
    }

    const asrBuf = this.putBytes(uncompressedAsr);
    const vadBuf = this.putBytes(this.vadBytes);
    const errPtr = this.ex.tinyasr_alloc(512);
    this.u8()[errPtr] = 0;

    let m = 0;
    try {
      m = this.ex.tinyasr_load(asrBuf[0], asrBuf[1], vadBuf[0], vadBuf[1], errPtr, 512);
      const errMsg = this.readCString(errPtr);
      if (!m) {
        throw new Error(`tinyasr_load(${lang}) failed: ${errMsg || 'unknown error'}`);
      }
    } finally {
      this.freeBuf(asrBuf);
      this.freeBuf(vadBuf);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }

    if (this.paraBytes) {
      const pBuf = this.putBytes(this.paraBytes);
      const pErr = this.ex.tinyasr_alloc(256);
      this.u8()[pErr] = 0;
      try {
        const ok = this.ex.tinyasr_set_para(m, pBuf[0], pBuf[1], pErr, 256);
        if (!ok) {
          console.warn(`tinyasr_set_para warning for ${lang}:`, this.readCString(pErr));
        }
      } finally {
        this.freeBuf(pBuf);
        this.ex.tinyasr_dealloc(pErr, 256);
      }
    }

    this.models.set(lang, m);

    const langs: string[] = [];
    const count = this.ex.tinyasr_lang_count(m);
    for (let i = 0; i < count; i++) {
      langs.push(this.readCString(this.ex.tinyasr_lang(m, i)));
    }
    return langs;
  }

  hasModel(lang: RecognizedLang): boolean {
    return this.models.has(lang);
  }

  getLoadedLangs(): RecognizedLang[] {
    return Array.from(this.models.keys());
  }

  loadLid(uncompressedLid: Uint8Array): boolean {
    if (!this.ex.tinylid_load || !this.ex.tinylid_alloc || !this.ex.tinylid_dealloc) {
      return false;
    }
    if (this.lidPtr && this.ex.tinylid_free) {
      this.ex.tinylid_free(this.lidPtr);
      this.lidPtr = 0;
    }

    const p = this.ex.tinylid_alloc(uncompressedLid.length);
    this.u8().set(uncompressedLid, p);
    const h = this.ex.tinylid_load(p, uncompressedLid.length);
    this.ex.tinylid_dealloc(p, uncompressedLid.length);
    if (!h) {
      throw new Error('tinylid_load failed: invalid tinylid.bin');
    }

    if (this.vadBytes && this.ex.tinylid_set_vad) {
      const vp = this.ex.tinylid_alloc(this.vadBytes.length);
      this.u8().set(this.vadBytes, vp);
      const rc = this.ex.tinylid_set_vad(h, vp, this.vadBytes.length);
      this.ex.tinylid_dealloc(vp, this.vadBytes.length);
      if (rc !== 0) {
        console.warn('tinylid_set_vad returned non-zero:', rc);
      }
    }

    this.lidPtr = h;
    return true;
  }

  hasLid(): boolean {
    return this.lidPtr !== 0;
  }

  /**
   * Detects the spoken language among `candidates` (default `"fa,en"`) using tinylid + Silero VAD.
   * Returns null if no speech is detected or tinylid is unavailable.
   */
  detectLanguage(
    pcm16k: Float32Array,
    candidates = 'fa,en'
  ): { lang: RecognizedLang; probability: number; speechSeconds: number } | null {
    if (!this.lidPtr || !this.ex.tinylid_detect || !this.ex.tinylid_alloc || !this.ex.tinylid_dealloc) {
      return null;
    }

    let speechSeconds = pcm16k.length / 16000;
    if (this.ex.tinylid_speech) {
      const inPtr = this.ex.tinylid_alloc(pcm16k.length * 4);
      const outPtr = this.ex.tinylid_alloc(pcm16k.length * 4);
      this.f32(inPtr, pcm16k.length).set(pcm16k);
      try {
        const written = Number(this.ex.tinylid_speech(this.lidPtr, inPtr, pcm16k.length, outPtr));
        if (written >= 0) {
          speechSeconds = written / 16000;
        }
      } finally {
        this.ex.tinylid_dealloc(inPtr, pcm16k.length * 4);
        this.ex.tinylid_dealloc(outPtr, pcm16k.length * 4);
      }
    }

    const pcmPtr = this.ex.tinylid_alloc(pcm16k.length * 4);
    this.f32(pcmPtr, pcm16k.length).set(pcm16k);
    const candEncoded = encoder.encode(`${candidates}\0`);
    const candPtr = this.ex.tinylid_alloc(candEncoded.length);
    this.u8().set(candEncoded, candPtr);
    const langOutPtr = this.ex.tinylid_alloc(32);
    const pOutPtr = this.ex.tinylid_alloc(4);
    this.u8()[langOutPtr] = 0;

    try {
      const rc = this.ex.tinylid_detect(
        this.lidPtr,
        pcmPtr,
        pcm16k.length,
        candPtr,
        langOutPtr,
        32,
        pOutPtr
      );
      if (rc !== 1) return null;
      const detected = this.readCString(langOutPtr).toLowerCase();
      const prob = new Float32Array(this.memObj.buffer, pOutPtr, 1)[0] ?? 0;
      if (detected === 'fa' || detected === 'en') {
        return { lang: detected, probability: prob, speechSeconds };
      }
      return null;
    } finally {
      this.ex.tinylid_dealloc(pcmPtr, pcm16k.length * 4);
      this.ex.tinylid_dealloc(candPtr, candEncoded.length);
      this.ex.tinylid_dealloc(langOutPtr, 32);
      this.ex.tinylid_dealloc(pOutPtr, 4);
    }
  }

  createSession(lang: RecognizedLang, beam = 1, context?: MeetingContextBias): TinyAsrSessionHandle {
    const m = this.models.get(lang);
    if (!m) {
      throw new Error(`Model for language "${lang}" is not loaded.`);
    }
    const langBuf = this.putCString(lang);
    const errPtr = this.ex.tinyasr_alloc(512);
    this.u8()[errPtr] = 0;
    let s = 0;
    try {
      s = this.ex.tinyasr_session_new(m, langBuf[0], this.ex.tinyasr_clock(), beam, 0, errPtr, 512);
      const errMsg = this.readCString(errPtr);
      if (!s) {
        throw new Error(`tinyasr_session_new(${lang}) failed: ${errMsg || 'unknown error'}`);
      }
    } finally {
      this.freeBuf(langBuf);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }

    const handle = new TinyAsrSessionHandle(this, s, lang);
    if (context) {
      handle.setContext(context);
    }
    return handle;
  }

  createFileTranscriber(lang: RecognizedLang, beam = 4, context?: MeetingContextBias): TinyAsrFileHandle {
    const m = this.models.get(lang);
    if (!m) {
      throw new Error(`Model for language "${lang}" is not loaded.`);
    }
    const langBuf = this.putCString(lang);
    const errPtr = this.ex.tinyasr_alloc(512);
    this.u8()[errPtr] = 0;
    let f = 0;
    try {
      f = this.ex.tinyasr_file_new(m, langBuf[0], beam, errPtr, 512);
      const errMsg = this.readCString(errPtr);
      if (!f) {
        throw new Error(`tinyasr_file_new(${lang}) failed: ${errMsg || 'unknown error'}`);
      }
    } finally {
      this.freeBuf(langBuf);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }

    const handle = new TinyAsrFileHandle(this, f, lang);
    if (context) {
      handle.setContext(context);
    }
    return handle;
  }

  /** @internal */
  _setSessionContext(s: number, ctx: MeetingContextBias): void {
    const t = ctx.title.trim() ? this.putCString(ctx.title.trim()) : ([0, 0] as [number, number]);
    const d = ctx.participants.trim() ? this.putCString(ctx.participants.trim()) : ([0, 0] as [number, number]);
    const c = ctx.vocabulary.trim() ? this.putCString(ctx.vocabulary.trim()) : ([0, 0] as [number, number]);
    try {
      this.ex.tinyasr_session_set_context(s, t[0], d[0], c[0], ctx.score ?? 1.5);
    } finally {
      this.freeBuf(t);
      this.freeBuf(d);
      this.freeBuf(c);
    }
  }

  /** @internal */
  _pushSession(s: number, pcm: Float32Array): TinyAsrRawEvent[] {
    if (pcm.length === 0) return [];
    const jsonPtr = this.withPcm(pcm, (p) => this.ex.tinyasr_session_push(s, p, pcm.length));
    const json = this.readCString(jsonPtr);
    if (!json) return [];
    return JSON.parse(json) as TinyAsrRawEvent[];
  }

  /** @internal */
  _finishSession(s: number): TinyAsrRawEvent[] {
    const jsonPtr = this.ex.tinyasr_session_finish(s);
    const json = this.readCString(jsonPtr);
    if (!json) return [];
    return JSON.parse(json) as TinyAsrRawEvent[];
  }

  /** @internal */
  _freeSession(s: number): void {
    this.ex.tinyasr_session_free(s);
  }

  /** @internal */
  _setFileContext(f: number, ctx: MeetingContextBias): void {
    const t = ctx.title.trim() ? this.putCString(ctx.title.trim()) : ([0, 0] as [number, number]);
    const d = ctx.participants.trim() ? this.putCString(ctx.participants.trim()) : ([0, 0] as [number, number]);
    const c = ctx.vocabulary.trim() ? this.putCString(ctx.vocabulary.trim()) : ([0, 0] as [number, number]);
    try {
      this.ex.tinyasr_file_set_context(f, t[0], d[0], c[0], ctx.score ?? 1.5);
    } finally {
      this.freeBuf(t);
      this.freeBuf(d);
      this.freeBuf(c);
    }
  }

  /** @internal */
  _pushFile(f: number, pcm: Float32Array): void {
    if (pcm.length === 0) return;
    this.withPcm(pcm, (p) => this.ex.tinyasr_file_push(f, p, pcm.length));
  }

  /** @internal */
  _finishFile(f: number): void {
    this.ex.tinyasr_file_finish(f);
  }

  /** @internal */
  _nextFilePiece(f: number): TranscriptWord[] | null {
    const ptr = this.ex.tinyasr_file_next(f);
    if (!ptr) return null;
    const json = this.readCString(ptr);
    if (!json) return null;
    return JSON.parse(json) as TranscriptWord[];
  }

  /** @internal */
  _filePosition(f: number): number {
    return this.ex.tinyasr_file_position(f);
  }

  /** @internal */
  _freeFile(f: number): void {
    this.ex.tinyasr_file_free(f);
  }

  dispose(): void {
    for (const m of this.models.values()) {
      this.ex.tinyasr_free(m);
    }
    this.models.clear();
    if (this.lidPtr && this.ex.tinylid_free) {
      this.ex.tinylid_free(this.lidPtr);
      this.lidPtr = 0;
    }
  }
}

export class TinyAsrSessionHandle {
  private freed = false;
  constructor(
    private engine: TinyAsrWasmEngine,
    private ptr: number,
    public readonly lang: RecognizedLang
  ) {}

  setContext(ctx: MeetingContextBias): void {
    if (this.freed) return;
    this.engine._setSessionContext(this.ptr, ctx);
  }

  push(pcm16k: Float32Array): TinyAsrRawEvent[] {
    if (this.freed) return [];
    return this.engine._pushSession(this.ptr, pcm16k);
  }

  finish(): TinyAsrRawEvent[] {
    if (this.freed) return [];
    return this.engine._finishSession(this.ptr);
  }

  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.engine._freeSession(this.ptr);
  }
}

export class TinyAsrFileHandle {
  private freed = false;
  constructor(
    private engine: TinyAsrWasmEngine,
    private ptr: number,
    public readonly lang: RecognizedLang
  ) {}

  setContext(ctx: MeetingContextBias): void {
    if (this.freed) return;
    this.engine._setFileContext(this.ptr, ctx);
  }

  push(pcm16k: Float32Array): void {
    if (this.freed) return;
    this.engine._pushFile(this.ptr, pcm16k);
  }

  finish(): void {
    if (this.freed) return;
    this.engine._finishFile(this.ptr);
  }

  drainPieces(): TranscriptWord[][] {
    if (this.freed) return [];
    const pieces: TranscriptWord[][] = [];
    for (let piece = this.engine._nextFilePiece(this.ptr); piece !== null; piece = this.engine._nextFilePiece(this.ptr)) {
      if (piece.length > 0) pieces.push(piece);
    }
    return pieces;
  }

  positionSeconds(): number {
    if (this.freed) return 0;
    return Math.max(0, this.engine._filePosition(this.ptr));
  }

  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.engine._freeFile(this.ptr);
  }
}

export function formatWordsToText(words: TranscriptWord[]): string {
  let out = '';
  for (const w of words) {
    if (!w.text) continue;
    if (w.text === '\n' || w.text === '\n\n') {
      out += w.text;
      continue;
    }
    if (out.length === 0 || out.endsWith('\n') || w.join) {
      out += w.text;
    } else {
      out += ` ${w.text}`;
    }
  }
  return out.trim();
}
