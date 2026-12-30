# سند معماری و مشخصات فنی دستیار هوشمند جلسات (`meeting-ast`)

این سند به عنوان **مرجع مستقیم پیاده‌سازی (Implementation Blueprint)** طراحی شده است تا مدل مجری (**Neon**) بدون هیچ ابهامی تمام لایه‌های سیستم را از صفر تا صد پیاده‌سازی و تست کند.

---

## ۱. خلاصه اهداف و نیازمندی‌های محصول

1. **چندپلتفرمی کامل از یک کدبیس واحد (Monorepo):**
   - **وب‌اپلیکیشن و PWA آفلاین (`apps/web-pwa`):** قابل نصب روی مرورگر دسکتاپ و موبایل، کش کامل مدل‌ها در `OPFS` / `IndexedDB`، اجرای چندنخی WebAssembly با Service Worker (`COOP`/`COEP`)، ضبط میکروفون (`getUserMedia`) + صدای تب/سیستم جلسه (`getDisplayMedia`) + آپلود فایل‌های ضبط‌شده.
   - **اپلیکیشن دسکتاپ ویندوز (`apps/desktop` - Electron):** ضبط مستقیم صدای سیستم (WASAPI Loopback برای Zoom / Google Meet / Teams بدون نیاز به انتخاب تب در هر بار)، ضبط همزمان میکروفون، پنجره شناور کوچک (Mini Overlay) حین جلسه، خواندن مستقیم مدل‌ها از دیسک (`models/`) و ارتباط مستقیم بدون محدودیت CORS با `Ollama`.
   - **اپلیکیشن اندروید (`apps/android` - Capacitor + پلاگین بومی Kotlin):** بسته‌بندی PWA به همراه یک `ForegroundService` بومی اندروید (`MeetingAudioService`) برای ضبط پایدار میکروفون (`AudioRecord`) و صدای داخلی اپ‌های دیگر در اندروید ۱۰+ (`AudioPlaybackCaptureConfiguration`) حتی هنگام خاموش بودن صفحه.
   - **پردازش فایل‌های صوتی/تصویری ضبط‌شده (`File Transcription Studio`):** پشتیبانی از `.wav`, `.mp3`, `.m4a`, `.ogg`, `.webm`, `.mp4` با استفاده از حالت حافظه ثابت `tinyasr_file_*` (~۲.۵ مگابایت RAM حتی برای جلسات چندساعته).

2. **تشخیص گفتار دوزبانه (فارسی + انگلیسی) و Code-Switching:**
   - استفاده از مدل **`fa.tzf.gz`** (معماری `TZF7` Zapformer v2): این مدل به صورت بومی هم فارسی رسمی و محاوره‌ای (با حفظ نیم‌فاصله `ZWNJ`) و هم **عبارات و اصطلاحات انگلیسی داخل جملات فارسی (Inline English Code-Switching)** را با الفبای لاتین رونویسی می‌کند.
   - استفاده از مدل **`en-ru-uk.tzf.gz`** (با کد `"en"` و هد تشخیص پایان جمله `eou_head`): برای بخش‌ها یا سخنرانانی که کاملاً انگلیسی صحبت می‌کنند.
   - استفاده از **`tinylid.bin.gz`** + **`silero_vad.onnx.gz`**: برای تشخیص خودکار زبان غالب هر نوبت گفتار (`Auto FA/EN`) با بافر پیش‌ضبط (Pre-roll Replay) و هیسترزیس هوشمند تا گفتن چند کلمه انگلیسی وسط فارسی باعث پرش اشتباه مدل نشود.
   - استفاده از **`tinypar.tpar.gz`** (`TPAR4`): برای پاراگراف‌بندی و خط‌شکنی خودکار متون طولانی.
   - استفاده از **Context Biasing** (`tinyasr_session_set_context` / `tinyasr_file_set_context`): تقویت تشخیص اسامی شرکت‌کنندگان، عنوان جلسه و واژگان تخصصی فارسی/انگلیسی در دیکودر BPE.

3. **مدیریت چند گوینده و صحبت همزمان (Multi-Speaker & Overlapping Speech):**
   - **لایه اول — تفکیک فیزیکی کانال‌ها (Zero-Collision در جلسات آنلاین/ترکیبی):** صدای میکروفون کاربر (`Channel 0: Local Mic`) و صدای سیستم/شرکت‌کنندگان ریموت (`Channel 1: Remote Loopback`) **هرگز** قبل از ASR با هم میکس نمی‌شوند. دو نمونه مستقل `tinyasr_session` به صورت موازی روی این دو کانال اجرا می‌شوند (همراه با Crosstalk/Echo Gate برای حذف نشت صدای اسپیکر به میکروفون). در نتیجه صحبت همزمان کاربر و افراد آنلاین با دقت ۱۰۰٪ و بدون تداخل در دو خط زمانی مجزا ثبت می‌شود.
   - **لایه دوم — تفکیک گویندگان تک‌کانال (Diarization) و تشخیص هم‌پوشانی (`OverlapDetector`):** برای جلسات حضوری (یک میکروفون روی میز در اندروید/لپ‌تاپ) یا چند گوینده ریموت در کانال سیستم:
     - استخراج بردار ویژگی صدا (Speaker Embedding سبک ONNX یا خوشه‌بندی ویژگی‌های صوتی در Web Worker) روی هر قطعه گفتار و برچسب‌گذاری خودکار `گوینده ۱`، `گوینده ۲` و... با قابلیت تغییر نام در UI.
     - تشخیص لحظه‌ای صحبت همزمان چند نفر روی یک کانال تک‌میکروفونی (بر اساس پرش آنتروپی طیفی، دوگانگی فرکانس پایه $F_0$ و ناپایداری امبدینگ گوینده در زیرپنجره‌های ۵۰۰ میلی‌ثانیه‌ای) و درج تگ `⚠️ هم‌پوشانی صدا (Overlap)` به همراه دکمه پخش فوری همان برش صوتی (`Audio Snippet Replay`).
   - **لایه سوم — بازپردازش با دقت بالا پس از پایان جلسه (`Second-Pass Full-Context Beam=4`):** اجرای `tinyasr_file_new(..., beam=4)` روی فایل صوتی ذخیره‌شده جلسه برای اصلاح نهایی کلمات و پاراگراف‌بندی دقیق، به همراه رابط توسعه‌پذیر (`SpeechSeparationAdapter`) برای جداسازی منبع صوتی قطعات دارای هم‌پوشانی در دسکتاپ/سرور لوکال.

4. **مغز هوش مصنوعی (LLM) هیبریدی (آفلاین لوکال + ابری) برای صورت‌جلسه:**
   - لایه انتزاعی `LLMProvider` با پشتیبانی همزمان و قابل انتخاب در تنظیمات از:
     1. **آفلاین و لوکال (پیش‌فرض حریم خصوصی):** `Ollama` (`http://127.0.0.1:11434`) و هر سرور سازگار با OpenAI Local (`LM Studio` / `llama.cpp` / `vLLM`).
     2. **ابری:** `Gemini API` (با خروجی ساخت‌یافته JSON Schema).
   - پایپ‌لاین **Map-Reduce** برای جلسات طولانی: تقسیم متن زمان‌بندی‌شده جلسه به پنجره‌های معنایی، استخراج نکات هر بخش، و تولید خروجی نهایی شامل:
     - خلاصه مدیریتی جلسه (Executive Summary)
     - مصوبات و تصمیمات کلیدی (Decisions) با ارجاع به زمان (`[MM:SS]`)
     - جدول اقدامات و تسک‌ها (Action Items: شرح تسک، مسئول، مهلت پیشنهادی، اولویت، نقل‌قول مرجع)
     - موارد باز و اختلاف‌نظرها (Open Questions)
   - خروجی و اشتراک‌گذاری به فرمت‌های **Markdown (`.md`)** و **PDF استاندارد راست‌به‌چپ/دوزبانه (`.pdf`)**.

---

## ۲. وضعیت فعلی Workspace و دارایی‌های موردنیاز (`tinyasr`)

### فایل‌های موجود فعلی در پروژه
در حال حاضر پوشه `models/` در ریشه پروژه شامل دو مدل اصلی زیر است:
- `models/en-ru-uk.tzf.gz` (۳۳٬۴۰۰٬۹۳۵ بایت — مدل انگلیسی با کد `"en"` و `eou_head`)
- `models/fa.tzf.gz` (۳۵٬۸۱۵٬۷۰۰ بایت — مدل فارسی نسخه ۲ `TZF7` با کد `"fa"` و پشتیبانی بومی از حروف انگلیسی و نیم‌فاصله)

### فایل‌هایی که اسکریپت راه‌انداز (`scripts/fetch-tinyasr-assets.mjs`) باید دانلود کند
کتابخانه `tinyasr` برای بارگذاری مدل (`tinyasr_load`) **الزاماً** به فایل `silero_vad.onnx` نیاز دارد. همچنین باینری‌های ازپیش‌کامپایل‌شده WebAssembly در مخزن رسمی موجودند (نیازی به نصب کامپایلر Rust روی سیستم ویندوز کاربر نیست):

| فایل مقصد | آدرس دانلود مستقیم از مخزن رسمی `dkaraush/tinyasr` | کاربرد |
|---|---|---|
| `models/silero_vad.onnx.gz` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/silero_vad.onnx.gz` | تشخیص فعالیت گفتار (الزامی برای `tinyasr_load` و `tinylid_set_vad`) |
| `models/tinylid.bin.gz` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/tinylid.bin.gz` | تشخیص زبان گفتار بین `"fa"` و `"en"` (۳.۸ مگابایت) |
| `models/tinypar.tpar.gz` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/tinypar.tpar.gz` | مدل INT4 پاراگراف‌بندی و خط‌شکنی خودکار (۷۰۰ کیلوبایت) |
| `packages/core-asr/wasm/tinyasr.wasm` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr.wasm` | باینری WASM تک‌نخی پایه (SIMD128) |
| `packages/core-asr/wasm/tinyasr-relaxed.wasm` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr-relaxed.wasm` | باینری WASM تک‌نخی سریع (Relaxed SIMD) |
| `packages/core-asr/wasm/tinyasr-mt.wasm` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr-mt.wasm` | باینری WASM چندنخی (SharedArrayBuffer + Atomics) |
| `packages/core-asr/wasm/tinyasr-mt-relaxed.wasm` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr-mt-relaxed.wasm` | باینری WASM چندنخی سریع (اولویت اول در Chrome/Electron/Node 24) |

> **نکته بسیار مهم درباره فشرده‌سازی (`.gz`):** توابع `tinyasr_load`، `tinyasr_set_para` و `tinylid_load` بایت‌های **بازشده (Uncompressed)** دریافت می‌کنند. فایل‌ها روی دیسک و در کش `OPFS` به صورت `.gz` نگه داشته می‌شوند تا فضای ذخیره‌سازی نصف شود، و هنگام بارگذاری در حافظه با `DecompressionStream('gzip')` (در مرورگر/اندروید) یا `zlib.gunzipSync` (در Node/Electron) باز می‌شوند.

---

## ۳. ساختار Monorepo پیشنهادی

از `npm workspaces` (سازگار با Node.js v24 نصب‌شده روی سیستم کاربر بدون وابستگی اضافی) استفاده شود:

```text
meeting-ast/
├── DESIGN.md                         # همین سند معماری
├── package.json                      # تعریف workspaces و اسکریپت‌های سراسری
├── tsconfig.base.json
├── scripts/
│   └── fetch-tinyasr-assets.mjs      # دانلود خودکار silero_vad، tinylid، tinypar و فایل‌های wasm
├── models/                           # مدل‌های فشرده .gz (اشتراک‌گذاری‌شده با دسکتاپ و سرور توسعه)
│   ├── en-ru-uk.tzf.gz               # (موجود)
│   ├── fa.tzf.gz                     # (موجود)
│   ├── silero_vad.onnx.gz            # (دانلود توسط اسکریپت)
│   ├── tinylid.bin.gz                # (دانلود توسط اسکریپت)
│   └── tinypar.tpar.gz               # (دانلود توسط اسکریپت)
├── packages/
│   ├── shared-types/                 # مدل‌های داده، رویدادهای جلسه، اسکیمای صورت‌جلسه و تنظیمات
│   │   └── src/index.ts
│   ├── core-asr/                     # موتور WASM tinyasr + tinylid + مدیریت دو کانال + Diarization/Overlap
│   │   ├── wasm/                     # فایل‌های tinyasr*.wasm
│   │   └── src/
│   │       ├── wasm-bridge.ts        # اتصال سطح پایین به C-API اکسپورت‌شده در WASM
│   │       ├── model-store.ts        # مدیریت دانلود، کش OPFS/IndexedDB/FS و Gunzip
│   │       ├── audio-resampler.ts    # AudioWorklet تبدیل نرخ نمونه‌برداری به 16kHz Mono Float32 + Crosstalk Gate
│   │       ├── language-router.ts    # منطق تشخیص خودکار FA/EN با tinylid + هیسترزیس + Pre-roll Replay
│   │       ├── diarizer-overlap.ts   # خوشه‌بندی گویندگان تک‌کانال + تشخیص Overlap هم‌پوشانی صدا
│   │       ├── live-coordinator.ts   # ارکستراتور دو کاناله (Mic + System) برای جلسه زنده
│   │       └── file-transcriber.ts   # رونویسی فایل‌های ضبط‌شده با tinyasr_file_* و حافظه ثابت
│   ├── minutes-ai/                   # موتور تولید صورت‌جلسه، تصمیمات و Action Items
│   │   └── src/
│   │       ├── types.ts
│   │       ├── prompts.ts            # پرامپت‌های دوزبانه Map-Reduce و JSON Schema
│   │       ├── providers/
│   │       │   ├── ollama.ts         # اتصال آفلاین به Ollama و OpenAI-Compatible Local
│   │       │   └── gemini.ts         # اتصال به Gemini API (@google/genai یا REST)
│   │       ├── generator.ts          # پایپ‌لاین بخش‌بندی (Chunking) و استخراج ساختاریافته
│   │       └── exporters.ts          # خروجی Markdown استاندارد و قالب HTML/PDF راست‌به‌چپ/دوزبانه
│   └── ui/                           # کامپوننت‌های رابط کاربری مشترک (React + Tailwind CSS + Vazirmatn)
│       └── src/
│           ├── components/
│           │   ├── LiveRecorderBar.tsx
│           │   ├── DualWaveformMeter.tsx
│           │   ├── ContextBiasDrawer.tsx
│           │   ├── TranscriptTimeline.tsx
│           │   ├── SpeakerManagerModal.tsx
│           │   ├── MinutesPanel.tsx
│           │   ├── FileImportDropzone.tsx
│           │   └── SettingsModal.tsx
│           └── storage/
│               └── meeting-db.ts     # ذخیره‌سازی جلسات و قطعات صوتی در IndexedDB + OPFS
├── apps/
│   ├── web-pwa/                      # اپلیکیشن وب و PWA (Vite + React + Service Worker COOP/COEP)
│   │   ├── public/
│   │   │   ├── manifest.webmanifest
│   │   │   └── coep-sw.js            # تزریق هدرهای Cross-Origin-Opener-Policy و Embedder-Policy + کش آفلاین
│   │   ├── vite.config.ts
│   │   └── src/
│   ├── desktop/                      # اپلیکیشن دسکتاپ ویندوز (Electron)
│   │   ├── src/
│   │   │   ├── main.ts               # پنجره اصلی + پنجره شناور Mini-Overlay + دسترسی مستقیم به models/
│   │   │   ├── preload.ts            # پل امن IPC برای WASAPI System Audio Loopback و ذخیره فایل
│   │   │   └── loopback-capture.ts   # تنظیم desktopCapturer برای صدای سیستم ویندوز
│   │   └── electron-builder.json
│   └── android/                      # اپلیکیشن اندروید (Capacitor + Kotlin Foreground Audio Service)
│       ├── capacitor.config.ts
│       └── android-plugin/           # پلاگین بومی Kotlin برای ضبط میکروفون + صدای اپ‌ها در پس‌زمینه
│           └── MeetingAudioService.kt
```

---

## ۴. جزئیات فنی حیاتی رابط C/WASM کتابخانه `tinyasr`

باینری‌های `tinyasr*.wasm` دقیقاً توابع `include/tinyasr.h` و `include/tinylid.h` به علاوه توابع تخصیص حافظه `web/wasm/src/lib.rs` را اکسپورت می‌کنند. پیاده‌ساز (**Neon**) باید دقیقاً طبق امضاهای زیر در `wasm-bridge.ts` کدنویسی کند:

### ۴.۱. نمونه‌سازی ماژول WASM (تک‌نخی و چندنخی)
- انتخاب باینری:
  1. ابتدا اعتبارسنجی پشتیبانی Relaxed SIMD از طریق `WebAssembly.validate(relaxedBytes)`.
  2. اگر `crossOriginIsolated === true` و `typeof SharedArrayBuffer === 'function'` باشد، از `tinyasr-mt-relaxed.wasm` (یا `tinyasr-mt.wasm`) با `new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true })` (معادل ۶۴ مگابایت تا ۱ گیگابایت) و Pool کارگرهای کمکی (`parallel_for` + `tinyasr_web_task` + `__wasm_init_tls`) استفاده شود.
  3. در غیر این صورت، به صورت خودکار روی نسخه تک‌نخی `tinyasr-relaxed.wasm` یا `tinyasr.wasm` با ایمپورت `{ env: { now: () => performance.now() / 1000 } }` سوییچ شود.

### ۴.۲. مدیریت حافظه و فراخوانی‌های اصلی WASM
- تخصیص و آزادسازی بافر تراز شده ۱۶ بایتی:
  - `tinyasr_alloc(len: number): number`
  - `tinyasr_dealloc(ptr: number, len: number): void`
  - (برای `tinylid` در نمونه جداگانه: `tinylid_alloc` و `tinylid_dealloc`)
- بارگذاری مدل و پاراگراف‌بندی:
  - `tinyasr_load(asrPtr, asrLen, vadPtr, vadLen, errPtr, errLen) -> modelsPtr`
  - `tinyasr_set_para(modelsPtr, paraPtr, paraLen, errPtr, errLen) -> 1 | 0`
  - اگر حالت چندنخی فعال است: `tinyasr_set_parallel_for(modelsPtr, tinyasr_web_parallel_for(), 0, threadCount)`
- **قانون طلایی نسخه ۱۰ کتابخانه (`tinyasr_version() == 10`):**
  - توابع `tinyasr_session_new` و `tinyasr_file_new` **دقیقاً یک کد زبان** می‌گیرند (`"fa"` برای `fa.tzf`، و `"en"` برای `en-ru-uk.tzf`). ارسال رشته خالی یا `"en,fa"` خطا برمی‌گرداند!
- جلسه زنده (`Session`):
  - `tinyasr_session_new(modelsPtr, langCStrPtr, tinyasr_clock(), beam, lowCpu, errPtr, errLen) -> sessionPtr`
    - در WASM زنده: `beam = 1` (سرعت بسیار بالا برای استریم لحظه‌ای) یا `beam = 0` (پیش‌فرض ۴ روی دسکتاپ قوی).
  - `tinyasr_session_set_context(sessionPtr, titleCStr, descCStr, captionCStr, score)`
    - عنوان جلسه در `title`، نام شرکت‌کنندگان در `description` و واژگان تخصصی جلسه در `caption` با `score = 1.5` ست شوند.
  - `tinyasr_session_push(sessionPtr, pcmFloat32Ptr, numSamples) -> jsonCStrPtr`
    - ورودی صدا **باید** `Float32Array` مونو با نرخ `16000 Hz` در بازه `[-1.0, 1.0]` باشد (قطعات پیشنهادی: ۱۶۰۰ تا ۳۲۰۰ نمونه = ۱۰۰ تا ۲۰۰ میلی‌ثانیه).
    - خروجی آرایه JSON از رویدادهاست (متعلق به شیء جلسه است و باید بلافاصله قبل از فراخوانی بعدی `JSON.parse` شود):
      - `{"type": "partial", "open": [...], "tail": [...]}`: متن موقت در حال گفتن.
      - `{"type": "commit", "words": [{"text": "...", "start": 0.52, "end": 0.90, "join": false}]}`: کلمات نهایی‌شده جمله.
      - `{"type": "eou", "at": 3.1, "p": 0.93}`: احتمال پایان نوبت گوینده (End-of-Utterance).
      - `{"type": "replace", "words": [...]}`: هنگام `tinyasr_session_finish` در صورت فعال بودن `tinypar`، کل کلمات نهایی را با نسخه‌ی پاراگراف‌بندی‌شده (`\n` و `\n\n` با `join: true`) جایگزین می‌کند.
  - `tinyasr_session_finish(sessionPtr) -> jsonCStrPtr` و سپس `tinyasr_session_free(sessionPtr)`.
- رونویسی فایل ضبط‌شده (`File`):
  - `tinyasr_file_new(modelsPtr, langCStrPtr, beam, errPtr, errLen) -> filePtr`
  - `tinyasr_file_set_context(filePtr, titleCStr, descCStr, captionCStr, score)`
  - ارسال تکه‌ای صدا (مثلاً پنجره‌های ۵ ثانیه‌ای = ۸۰٬۰۰۰ نمونه): `tinyasr_file_push(filePtr, pcmPtr, n)` و تخلیه خروجی در حلقه با `tinyasr_file_next(filePtr)` تا زمانی که `0` (NULL) برگرداند، به همراه گزارش پیشرفت با `tinyasr_file_position(filePtr) / totalSeconds`. در انتها `tinyasr_file_finish(filePtr)`، تخلیه نهایی `tinyasr_file_next`، و `tinyasr_file_free(filePtr)`.

---

## ۵. الگوریتم دقیق مدیریت دوزبانه (فارسی/انگلیسی) و صحبت همزمان چند نفر

### ۵.۱. الگوریتم `LanguageRouter` (ترکیب کدسوییچینگ داخل جمله + تغییر زبان کامل گوینده)
از آنجا که مدل `fa.tzf` خودش الفبای انگلیسی (`a-zA-Z0-9`) را در واژگانش دارد:
1. **حالت پیش‌فرض هوشمند (`Smart Bilingual - پیش‌فرض`):**
   - جلسه روی مدل `fa.tzf` (زبان `"fa"`) آغاز می‌شود. اگر گوینده فارسی صحبت کند و وسط جمله عبارات انگلیسی بگوید (مثلاً *«توی Q3 باید سرویس billing و authentication رو refactor کنیم»*)، مدل `fa.tzf` بدون نیاز به تغییر مدل، هم فارسی و هم کلمات انگلیسی را دقیق می‌نویسد.
   - به صورت موازی، یک بافر حلقوی ۴ ثانیه‌ای (`PreRollRingBuffer`) از نمونه‌های ۱۶ کیلوهرتز نگه داشته می‌شود و کارگر `tinylid` (که با `tinylid_set_vad` پیکربندی شده) هر ۲ ثانیه یک‌بار روی صدای خالص استخراج‌شده (`tinylid_speech`) تابع `tinylid_detect(lid, pcm, n, "fa,en", ...)` را اجرا می‌کند.
   - **شرط سوییچ با هیسترزیس (جلوگیری از سوییچ کاذب روی ۱-۲ کلمه انگلیسی):**
     - تغییر از `"fa"` به `"en"` (`en-ru-uk.tzf`) **تنها زمانی** رخ می‌دهد که در ابتدای یک نوبت گفتار (یا پس از یک رویداد `eou` / مکث)، حداقل ۲.۲ ثانیه گفتار خالص وجود داشته باشد و احتمال `"en"` بالای **`0.85`** باشد (یعنی گوینده واقعاً در حال بیان یک جمله کامل انگلیسی است).
     - در لحظه سوییچ، اگر نوبت فعلی هنوز `commit` نشده باشد، بافر `PreRollRingBuffer` آن نوبت داخل جلسه جدید `"en"` بازپخش (`replay`) می‌شود تا ابتدای جمله انگلیسی از دست نرود.
     - بازگشت از `"en"` به `"fa"` پس از پایان جمله (`eou`) با آستانه احتمال `"fa" >= 0.65` انجام می‌شود.
2. **حالت‌های دستی در نوار ابزار جلسه:**
   - `فارسی + اصطلاحات انگلیسی (فقط fa.tzf)` — مصرف RAM کمتر (~۶۰ مگابایت).
   - `فقط انگلیسی (فقط en-ru-uk.tzf)` — مخصوص جلسات بین‌المللی تمام‌انگلیسی.
   - `تشخیص خودکار دوزبانه (fa.tzf + en-ru-uk.tzf + tinylid)` — هر دو مدل آماده در حافظه (~۱۲۰ مگابایت RAM).

### ۵.۲. معماری ۳ لایه تفکیک گویندگان و هم‌پوشانی صدا (Multi-Speaker & Overlap)

```text
[میکروفون کاربر] ──► Resample 16kHz ──► Crosstalk Gate ──► Worker ASR #1 (کانال محلی: "شما") ──┐
                         ▲                    │                                               ├──► ادغام زمانی (Timeline Merger)
[صدای سیستم/تب] ──► Resample 16kHz ───────────┴──────────► Worker ASR #2 (کانال سیستم/مهمان) ──┘
                                                                  │
                                                   [خوشه‌بندی گوینده + OverlapDetector]
```

1. **جداسازی کانال محلی و سیستم (حذف کامل تداخل در جلسات آنلاین):**
   - `AudioWorklet` دو ورودی مجزا قبول می‌کند: `micStream` و `systemStream`.
   - **Crosstalk / Echo Gate:** اگر کاربر هدفون نزده باشد، صدای اسپیکر (`systemStream`) ممکن است با تأخیر ۲۰ تا ۱۲۰ میلی‌ثانیه وارد `micStream` شود. یک تخمین‌گر همبستگی متقابل انرژی (Normalized Cross-Correlation Energy Gate روی فریم‌های ۲۰ میلی‌ثانیه‌ای) در `AudioWorklet` پیاده‌سازی شود: هرگاه انرژی `systemStream` فعال است و سیگنال `micStream` صرفاً نسخه‌ی تضعیف‌شده و همبسته با `systemStream` (نسبت انرژی زیر آستانه `-12 dB` و همبستگی بالا) باشد، فریم میکروفون صفر (Mute) شود؛ اما به محض صحبت واقعی کاربر روی میکروفون (جهش انرژی مستقل)، هر دو کانال باز می‌مانند و همزمان رونویسی می‌شوند!
2. **خوشه‌بندی گویندگان (Online Speaker Turn Clustering) روی هر کانال:**
   - برای هر قطعه گفتار نهایی‌شده (`commit` / نوبت بین دو مکث) در کانال سیستم یا در حالت جلسه حضوری تک‌میکروفونه:
     - یک بردار ویژگی صوتی سبک (ترکیب ۲۶ ضریب MFCC + میانگین و واریانس $\Delta$-MFCC + میانه فرکانس پایه $F_0$ با الگوریتم YIN + مرکز جرم طیفی روی فریم‌های صدادار، و قابلیت اتصال اختیاری مدل ONNX Speaker Embedding مثل `wespeaker_en_voxceleb_CAM++.onnx` در صورت وجود در `models/`) محاسبه شود.
     - خوشه‌بندی آنلاین کسینوسی (Cosine Similarity با آستانه تطبیق قابل تنظیم و میانگین متحرک نمایی مراکز خوشه) گویندگان را به صورت `گوینده ۱`، `گوینده ۲` و... برچسب می‌زند.
     - کاربر می‌تواند با کلیک روی نام هر گوینده، نام واقعی او (مثلاً «مهندس رضایی») را ثبت کند تا تمام قطعات قبلی و بعدی آن خوشه به‌روز شوند.
3. **تشخیص هم‌پوشانی تک‌کانال (`OverlapDetector`):**
   - روی هر پنجره ۵۰۰ میلی‌ثانیه‌ای از گفتار فعال تک‌کانال، سه شاخص محاسبه شود:
     1. پرش ناگهانی فاصله کسینوسی ویژگی صوتی بین نیمه اول و دوم پنجره بدون وجود مکث میانی.
     2. حضور همزمان دو قله فرکانس پایه ناهمساز (Dual-Pitch / Subharmonic Ratio غیرعادی).
     3. افزایش آنتروپی و پهنای باند طیفی نسبت به میانگین گوینده فعلی.
   - اگر هم‌پوشانی تشخیص داده شد:
     - قطعه مربوطه در Timeline با نشان `⚠️ هم‌پوشانی صدا` مشخص می‌شود.
     - مختصات زمانی دقیق آن قطعه (`startSec`, `endSec`) به برش صوتی ذخیره‌شده در `OPFS` لینک می‌شود تا دکمه `▶ پخش صدای اصلی این بخش` دقیقاً همان چند ثانیه را پخش کند.

---

## ۶. مدل داده و ذخیره‌سازی محلی (`packages/shared-types`)

```typescript
export type LanguageMode = 'auto' | 'fa' | 'en';
export type AudioChannelSource = 'mic' | 'system' | 'file';

export interface TranscriptWord {
  text: string;
  start: number; // ثانیه از شروع جلسه
  end: number;
  join?: boolean;
}

export interface TranscriptSegment {
  id: string;
  meetingId: string;
  channel: AudioChannelSource;
  speakerId: string;       // مثلاً "local-user" یا "spk-1"
  speakerLabel: string;    // مثلاً "شما" یا "گوینده ۱" یا نام ویرایش‌شده
  lang: 'fa' | 'en';
  text: string;
  words: TranscriptWord[];
  startTime: number;       // ثانیه از شروع جلسه
  endTime: number;
  isOverlap: boolean;      // آیا هم‌پوشانی چند گوینده روی یک کانال رخ داده؟
  isRefined?: boolean;     // آیا توسط پاس دوم beam=4 بازبینی شده؟
}

export interface ActionItem {
  id: string;
  task: string;
  assignee: string;        // مسئول انجام (یا "نامشخص")
  dueDate?: string;        // مهلت زمانی در صورت ذکر شدن
  priority: 'high' | 'medium' | 'low';
  sourceTimestamp: number; // ارجاع به ثانیه جلسه
  done: boolean;
}

export interface MeetingMinutes {
  generatedAt: string;
  provider: 'ollama' | 'gemini';
  modelName: string;
  language: 'fa' | 'en' | 'bilingual';
  executiveSummary: string;
  keyTopics: Array<{ title: string; summary: string; timestamp: number }>;
  decisions: Array<{ decision: string; timestamp: number }>;
  actionItems: ActionItem[];
  openQuestions: string[];
}

export interface MeetingRecord {
  id: string;
  title: string;
  participantsContext: string; // برای Context Biasing
  vocabularyContext: string;   // واژگان تخصصی برای Context Biasing
  createdAt: string;
  durationSec: number;
  languageMode: LanguageMode;
  audioOpfsPath?: string;      // مسیر فایل صوتی ضبط‌شده در OPFS یا دیسک
  segments: TranscriptSegment[];
  minutes?: MeetingMinutes;
}
```

---

## ۷. طراحی موتور هوش مصنوعی صورت‌جلسه (`packages/minutes-ai`)

### ۷.۱. پشتیبانی دوگانه LLM (گزینه‌های ۱ و ۳ درخواستی کاربر)
1. **`OllamaProvider` (پیش‌فرض آفلاین و لوکال):**
   - آدرس قابل تنظیم (پیش‌فرض `http://127.0.0.1:11434`).
   - متد `listModels()` با فراخوانی `GET /api/tags` تا لیست مدل‌های نصب‌شده روی سیستم کاربر (مثل `qwen2.5:7b`، `gemma3:12b`، `llama3.1:8b` و...) به صورت خودکار در دراپ‌داون تنظیمات نمایش داده شود.
   - استفاده از `POST /api/chat` با پارامتر `format: <JSON_SCHEMA>` (ویژگی Structured Outputs در Ollama) و پشتیبانی جایگزین از `/v1/chat/completions` برای سرورهای `LM Studio` / `llama.cpp`.
2. **`GeminiProvider` (اختیاری ابری):**
   - دریافت کلید API از تنظیمات کاربر (ذخیره صرفاً در `localStorage` / ذخیره امن Electron) یا متغیر محیطی `GEMINI_API_KEY`.
   - مدل پیش‌فرض قابل تغییر: `gemini-2.5-flash` با `responseMimeType: "application/json"` و `responseSchema`.

### ۷.۲. پایپ‌لاین Map-Reduce برای جلسات طولانی
- اگر متن جلسه زیر ۱۲٬۰۰۰ کاراکتر باشد: ارسال مستقیم در یک پاس (`Single-Pass Structured Extraction`) به همراه برچسب زمان و نام گوینده (`[04:12] [شما]: ...`).
- اگر متن جلسه طولانی‌تر باشد (جلسات ۱ تا ۳ ساعته):
  1. **مرحله Map:** تقسیم قطعات به پنجره‌های ۱۰ دقیقه‌ای با هم‌پوشانی ۳۰ ثانیه؛ استخراج خلاصه میانی، تصمیمات کاندید و تسک‌های کاندید با حفظ `timestamp`.
  2. **مرحله Reduce:** ادغام خروجی‌های میانی، حذف تکراری‌ها و تولید شیء نهایی `MeetingMinutes`.
- **زبان خروجی صورت‌جلسه:** قابل انتخاب توسط کاربر (`فارسی`، `انگلیسی`، یا `متناسب با زبان غالب جلسه` با حفظ اصطلاحات فنی انگلیسی).

### ۷.۳. خروجی Markdown و PDF
- **خروجی Markdown (`.md`):** قالب استاندارد شامل متادیتای جلسه، خلاصه مدیریتی، لیست مصوبات با تایم‌استمپ، چک‌لیست تسک‌ها (`- [ ] **مسئول**: شرح تسک (تا تاریخ ...) [08:45]`) و متن کامل رونویسی در بخش تاشو `<details>`.
- **خروجی PDF (`.pdf`):** تولید سند HTML چاپی تمیز با فونت `Vazirmatn`، جهت‌گیری صحیح `dir="rtl"` و `unicode-bidi: plaintext` برای متون ترکیبی فارسی-انگلیسی، جدول‌بندی شیک برای Action Items و فراخوانی موتور چاپ بومی (`webContents.printToPDF` در Electron برای ذخیره مستقیم فایل PDF، و پنجره چاپ اختصاصی بدون حاشیه `@media print` در PWA/اندروید).

---

## ۸. مشخصات پلتفرم‌ها (Web/PWA، Windows Electron، Android)

### ۸.۱. وب‌اپلیکیشن و PWA (`apps/web-pwa`)
- **Service Worker دوکاره (`coep-sw.js`):**
  1. تزریق هدرهای `Cross-Origin-Opener-Policy: same-origin` و `Cross-Origin-Embedder-Policy: require-corp` تا حتی روی هاست‌های استاتیک، `SharedArrayBuffer` و اجرای چندنخی `tinyasr-mt-relaxed.wasm` فعال شود.
  2. کش کامل Shell اپلیکیشن (HTML/JS/CSS/Fonts/WASM) برای اجرای ۱۰۰٪ آفلاین به عنوان PWA قابل نصب (`manifest.webmanifest` با آیکون‌ها و `display: standalone`).
- **کش مدل‌ها در `OPFS` (Origin Private File System):**
  - بار اول که کاربر وارد اپ می‌شود، وضعیت دانلود مدل‌های `fa.tzf.gz`، `en-ru-uk.tzf.gz`، `silero_vad.onnx.gz`، `tinylid.bin.gz` و `tinypar.tpar.gz` با نوار پیشرفت نمایش داده شده و در `OPFS` ذخیره دائمی می‌شوند تا در دفعات بعد (حتی بدون اینترنت) زیر ۱ ثانیه لود شوند.
- **ضبط صدای جلسه آنلاین در مرورگر:**
  - دکمه «ضبط جلسه آنلاین (میکروفون + صدای تب/سیستم)» که همزمان `navigator.mediaDevices.getUserMedia({ audio: true })` و `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })` را می‌گیرد (ترک ویدیو بلافاصله متوقف یا نادیده گرفته شده و فقط ترک صوتی سیستم به کانال ۲ داده می‌شود).
  - دکمه «ضبط جلسه حضوری (فقط میکروفون)» برای جلسات حضوری.

### ۸.۲. دسکتاپ ویندوز (`apps/desktop` - Electron)
- بارگذاری رابط کاربری `apps/web-pwa` به همراه قابلیت‌های بومی دسکتاپ:
  1. **خواندن مستقیم مدل‌ها از دیسک (`models/`):** بدون نیاز به دانلود مجدد در OPFS، فایل‌های `.gz` موجود در پوشه `models/` مستقیماً از طریق IPC خوانده می‌شوند.
  2. **ضبط مستقیم صدای سیستم ویندوز (WASAPI Loopback):** تنظیم `session.defaultSession.setDisplayMediaRequestHandler` در پروسه Main الکترون با `audio: 'loopback'` تا بدون باز شدن دیالوگ مزاحم انتخاب صفحه مرورگر، صدای خروجی ویندوز (Zoom / Teams / Meet / هر نرم‌افزار دیگر) به عنوان کانال سیستم ضبط شود!
  3. **پنجره شناور (Floating Mini-Overlay):** یک پنجره کوچک `alwaysOnTop` شفاف و جمع‌وجور که در گوشه تصویر روی Google Meet / Zoom قرار می‌گیرد و آخرین جمله رونویسی‌شده، وضعیت میکروفون/سیستم و دکمه علامت‌گذاری لحظه مهم (`Bookmark`) را نشان می‌دهد.
  4. **خروجی PDF مستقیم:** استفاده از `win.webContents.printToPDF()` برای ذخیره بی‌واسطه فایل `.pdf` صورت‌جلسه روی دیسک.

### ۸.۳. اپلیکیشن اندروید (`apps/android` - Capacitor)
- پیکربندی Capacitor روی خروجی بیلد `apps/web-pwa`.
- طراحی پلاگین بومی Kotlin به نام `MeetingAudioPlugin` + سرویس `MeetingAudioService`:
  - اعلان پایدار نوار وضعیت (`ForegroundService` از نوع `microphone` و `mediaProjection`) تا سیستم‌عامل اندروید هنگام قفل شدن صفحه یا رفتن کاربر به اپ Google Meet/Telegram، ضبط جلسه را متوقف نکند.
  - استریم قطعات ۱۶ کیلوهرتز PCM از میکروفون (`AudioRecord`) و در صورت اعطای مجوز `MediaProjection` در اندروید ۱۰ به بالا، استریم کانال دوم از `AudioPlaybackCaptureConfiguration` به لایه WebView/WASM.
  - اسکریپت‌های آماده `npm run build:android` و مستندات ساخت APK با Android Studio / Gradle.

---

## ۹. طراحی رابط کاربری و تجربه کاربری (UI/UX)

- **راست‌به‌چپ اصیل با پشتیبانی کامل دوزبانه (Bidi-Safe):**
  - چیدمان کلی اپلیکیشن `dir="rtl"` به زبان فارسی، اما هر حباب/خط متن رونویسی‌شده دارای `dir="auto"` و استایل `unicode-bidi: plaintext; text-align: start;` باشد تا جملات فارسی راست‌به‌چپ، جملات تمام‌انگلیسی چپ‌به‌راست، و جملات ترکیبی فارسی-انگلیسی کاملاً طبیعی و بدون به‌هم‌ریختگی علامت‌ها نمایش داده شوند.
- **طراحی بصری مدرن (Dark/Light Mode):**
  - هدر وضعیت جلسه: انتخابگر حالت صدا (`حضوری: میکروفون` | `آنلاین: میکروفون + صدای سیستم` | `آپلود فایل`)، انتخابگر زبان (`خودکار FA/EN` | `فارسی + اصطلاحات انگلیسی` | `انگلیسی`)، دکمه `واژگان و شرکت‌کنندگان جلسه (Context Bias)` و نشانگر وضعیت آفلاین/مدل‌ها.
  - دو ستون اصلی در دسکتاپ (و تب‌بندی روان در موبایل/اندروید):
    - **ستون راست (۶۰٪) — متن زنده و نوار زمان جلسه:** نمایش زنده کلمات در حال بیان به رنگ خاکستری ملایم (`partial`)، تبدیل نرم به بلوک‌های زمان‌بندی‌شده نهایی با بج رنگی گوینده (`شما` آبی، `گوینده ۱` سبز، `گوینده ۲` بنفش)، نشان `⚠️ هم‌پوشانی صدا` با دکمه پخش برش صوتی، قابلیت جستجوی زنده در متن جلسه و ویرایش نام گویندگان.
    - **ستون چپ (۴۰٪) — صورت‌جلسه هوشمند و Action Items:** دکمه «تولید / به‌روزرسانی صورت‌جلسه»، نمایش خلاصه مدیریتی، لیست مصوبات (با کلیک روی تایم‌استمپ برای پرش به همان نقطه از متن و صدا)، چک‌لیست تعاملی تسک‌ها و دکمه‌های `دانلود Markdown` و `دانلود PDF`.

---

## ۱۰. مراحل اجرایی گام‌به‌گام برای پیاده‌سازی توسط Neon

مدل پیاده‌ساز (**Neon**) باید پروژه را دقیقاً به ترتیب فازهای زیر بسازد و در پایان هر فاز صحت بیلد و تایپ‌ها را بررسی کند:

### فاز ۱: زیرساخت Monorepo و دریافت دارایی‌های `tinyasr`
1. ایجاد `package.json` ریشه با `workspaces: ["packages/*", "apps/*"]` و `tsconfig.base.json`.
2. نوشتن و اجرای `scripts/fetch-tinyasr-assets.mjs` برای دانلود `silero_vad.onnx.gz`، `tinylid.bin.gz`، `tinypar.tpar.gz` در `models/` و چهار فایل `tinyasr*.wasm` در `packages/core-asr/wasm/` (با بررسی وجود فایل‌های قبلی `fa.tzf.gz` و `en-ru-uk.tzf.gz` تا دوباره دانلود نشوند).
3. پیاده‌سازی `packages/shared-types` شامل تمام اینترفیس‌های جلسه، قطعات رونویسی، صورت‌جلسه و تنظیمات.

### فاز ۲: پیاده‌سازی هسته تشخیص گفتار (`packages/core-asr`)
1. پیاده‌سازی `wasm-bridge.ts`: لودر چندنخی و تک‌نخی WASM، مدیریت حافظه `tinyasr_alloc`/`tinyasr_dealloc`، رپر کامل `tinyasr_load`، `tinyasr_set_para`، `tinyasr_session_*` (شامل `set_context`)، `tinyasr_file_*` و `tinylid_*`.
2. پیاده‌سازی `model-store.ts`: باز کردن فایل‌های `.gz` در حافظه و کش در `OPFS` (مرورگر) یا خواندن از دیسک (Electron/Node).
3. پیاده‌سازی `audio-resampler.ts` (شامل `AudioWorklet` تبدیل به ۱۶ کیلوهرتز مونو + `CrosstalkGate` بین کانال سیستم و میکروفون).
4. پیاده‌سازی `language-router.ts` (منطق هیسترزیس `tinylid` + بافر `PreRollRingBuffer` برای Replay بدون حذف کلمات اول جمله).
5. پیاده‌سازی `diarizer-overlap.ts` (استخراج ویژگی گوینده، خوشه‌بندی آنلاین کسینوسی و تشخیص `isOverlap`).
6. پیاده‌سازی `live-coordinator.ts` و `file-transcriber.ts` + نوشتن تست دود (Smoke Test) در Node.js v24 که فایل‌های واقعی `fa.tzf.gz` و `en-ru-uk.tzf.gz` و `silero_vad.onnx.gz` را در WASM بارگذاری کرده و صحت `tinyasr_version() === 10` و ایجاد Session فارسی و انگلیسی را تأیید کند!

### فاز ۳: موتور هوش مصنوعی صورت‌جلسه (`packages/minutes-ai`)
1. پیاده‌سازی `OllamaProvider` (شامل کشف خودکار مدل‌های لوکال و خروجی JSON Schema) و `GeminiProvider`.
2. پیاده‌سازی پایپ‌لاین `Map-Reduce` برای استخراج خلاصه، تصمیمات، سوالات باز و Action Items با تایم‌استمپ دقیق.
3. پیاده‌سازی `exporters.ts` برای تولید فایل Markdown استاندارد و سند HTML/PDF دوزبانه راست‌به‌چپ.

### فاز ۴: رابط کاربری مشترک و اپلیکیشن وب/PWA (`packages/ui` + `apps/web-pwa`)
1. پیاده‌سازی لایه ذخیره‌سازی آفلاین جلسات و صدای ضبط‌شده در `IndexedDB` + `OPFS`.
2. ساخت تمام کامپوننت‌های رابط کاربری دوزبانه و راست‌به‌چپ (استودیو ضبط زنده دو کاناله، آپلود فایل صوتی/ویدیویی، تایم‌لاین تعاملی با پخش برش صوتی هم‌پوشانی، مدیریت نام گویندگان، پنل Context Biasing، پنل صورت‌جلسه و تنظیمات LLM).
3. پیکربندی Vite در `apps/web-pwa` به همراه `manifest.webmanifest`، آیکون‌های PWA، هدرهای سرور توسعه (`COOP`/`COEP`) و Service Worker آفلاین (`coep-sw.js`) و سرویس‌دهی فایل‌های `/models/*.gz` و `/wasm/*.wasm`.

### فاز ۵: اپلیکیشن دسکتاپ ویندوز (`apps/desktop`) و اپلیکیشن اندروید (`apps/android`)
1. پیاده‌سازی Electron در `apps/desktop`: ضبط WASAPI System Loopback بدون پاپ‌آپ مرورگر، خواندن مستقیم پوشه `models/`، پنجره شناور `Mini-Overlay` روی جلسات آنلاین، و خروجی مستقیم `printToPDF`.
2. پیاده‌سازی پروژه Capacitor و پلاگین Kotlin `MeetingAudioService` در `apps/android` برای ضبط پایدار پس‌زمینه (Foreground Service میکروفون + صدای داخلی اندروید ۱۰+).

### فاز ۶: راستی‌آزمایی نهایی (Verification Checklist)
- اجرای تست Node.js بارگذاری واقعی WASM + مدل‌های `fa.tzf.gz` و `en-ru-uk.tzf.gz` + رونویسی نمونه صوتی سنتزشده/تستی.
- اجرای بیلد کامل تمام پکیج‌ها (`npm run build`) بدون هیچ خطای TypeScript یا Vite.
- تست سرور PWA و تأیید فعال بودن `crossOriginIsolated`، بارگذاری مدل‌ها، رونویسی فایل و تولید خروجی Markdown/PDF.
