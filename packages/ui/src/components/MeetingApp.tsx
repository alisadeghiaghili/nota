import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Circle,
  Download,
  FileAudio,
  FileText,
  Globe,
  Headphones,
  Layers,
  Loader2,
  Mic,
  MicOff,
  Moon,
  Pencil,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type AsrEngineStatus,
  type CaptureMode,
  type LanguageMode,
  type MeetingRecord,
  type PartialTranscriptState,
  type RecognizedLang,
  type TranscriptSegment,
} from '@meeting-ast/shared-types';
import {
  createPcm16kWorkletBlobUrl,
  decodeAudioFileTo16kMono,
  DualChannelLiveCoordinator,
  formatWordsToText,
  loadBestWasmBinary,
  loadCompressedModel,
  TinyAsrWasmEngine,
  transcribePcmFile,
} from '@meeting-ast/core-asr';
import {
  exportMinutesToMarkdown,
  exportMinutesToPrintableHtml,
  formatTimestampSec,
  generateMeetingMinutes,
  listOllamaModels,
} from '@meeting-ast/minutes-ai';
import {
  deleteMeeting,
  encodePcm16kToWavBlob,
  listMeetings,
  loadAudioFromOpfs,
  loadSettings,
  saveAudioToOpfs,
  saveMeeting,
  saveSettings,
} from '../storage/meeting-db.js';

function createEmptyMeeting(defaultLang: LanguageMode): MeetingRecord {
  const now = new Date().toISOString();
  return {
    id: `mtg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: `جلسه ${new Date().toLocaleDateString('fa-IR')}`,
    titleLocked: false,
    participantsContext: '',
    vocabularyContext: '',
    createdAt: now,
    updatedAt: now,
    durationSec: 0,
    languageMode: defaultLang,
    captureMode: 'online-dual',
    speakers: [],
    segments: [],
  };
}

export interface MeetingAppProps {
  modelsBaseUrl?: string;
  wasmBaseUrl?: string;
}

export const MeetingApp: React.FC<MeetingAppProps> = ({
  modelsBaseUrl = '/models',
  wasmBaseUrl = '/wasm',
}) => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [engineStatus, setEngineStatus] = useState<AsrEngineStatus>({
    ready: false,
    loading: true,
    stage: 'در حال آماده‌سازی موتور tinyasr...',
    threads: 1,
    loadedLangs: [],
    hasLid: false,
    hasPara: false,
  });
  const [loadProgress, setLoadProgress] = useState<string>('');

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [sysLevel, setSysLevel] = useState(0);
  const [activeLang, setActiveLang] = useState<RecognizedLang>('fa');
  const [partials, setPartials] = useState<Record<string, PartialTranscriptState>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileTab, setMobileTab] = useState<'transcript' | 'minutes'>('transcript');

  const [showContextDrawer, setShowContextDrawer] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [speakerDraftName, setSpeakerDraftName] = useState('');
  const [editingMeetingId, setEditingMeetingId] = useState<string | null>(null);
  const [meetingDraftTitle, setMeetingDraftTitle] = useState('');
  const [initialTitleEdited, setInitialTitleEdited] = useState(false);

  const [fileBusy, setFileBusy] = useState(false);
  const [fileProgress, setFileProgress] = useState(0);
  const [fileStatusMsg, setFileStatusMsg] = useState('');

  const [minutesBusy, setMinutesBusy] = useState(false);
  const [minutesStatus, setMinutesStatus] = useState('');
  const [minutesError, setMinutesError] = useState('');

  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaProbeMsg, setOllamaProbeMsg] = useState('');

  const [audioPlaybackUrl, setAudioPlaybackUrl] = useState<string | null>(null);
  const [highlightedSegId, setHighlightedSegId] = useState<string | null>(null);

  const engineRef = useRef<TinyAsrWasmEngine | null>(null);
  const coordinatorRef = useRef<DualChannelLiveCoordinator | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const recordedChunksRef = useRef<Float32Array[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const activeMeetingRef = useRef<MeetingRecord | null>(null);

  const activeMeeting = useMemo(
    () => meetings.find((m) => m.id === activeId) ?? meetings[0] ?? null,
    [meetings, activeId]
  );

  useEffect(() => {
    activeMeetingRef.current = activeMeeting;
  }, [activeMeeting]);

  // Load persisted meetings & settings
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [savedSettings, savedMeetings] = await Promise.all([loadSettings(), listMeetings()]);
      if (!mounted) return;
      setSettings(savedSettings);
      if (savedMeetings.length > 0) {
        setMeetings(savedMeetings);
        setActiveId(savedMeetings[0].id);
      } else {
        const fresh = createEmptyMeeting(savedSettings.defaultLanguageMode);
        await saveMeeting(fresh);
        setMeetings([fresh]);
        setActiveId(fresh.id);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Load audio blob from OPFS when switching meetings
  useEffect(() => {
    let revokedUrl: string | null = null;
    (async () => {
      if (activeMeeting?.audioOpfsPath) {
        const url = await loadAudioFromOpfs(activeMeeting.audioOpfsPath);
        revokedUrl = url;
        setAudioPlaybackUrl(url);
      } else {
        setAudioPlaybackUrl(null);
      }
    })();
    return () => {
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [activeMeeting?.id, activeMeeting?.audioOpfsPath]);

  // Boot tinyasr WASM + models (fa, en, silero_vad, tinylid, tinypar)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const onProgress = (name: string, loaded: number, total: number) => {
          if (cancelled) return;
          const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
          setLoadProgress(`${name} (${pct}%)`);
        };

        setEngineStatus((s) => ({ ...s, loading: true, stage: 'بارگذاری هسته WebAssembly...' }));
        const { bytes: wasmBytes, variant } = await loadBestWasmBinary({ wasmBaseUrl, onProgress });
        const engine = await TinyAsrWasmEngine.create(wasmBytes);

        setEngineStatus((s) => ({ ...s, stage: 'بارگذاری Silero VAD، تشخیص زبان و پاراگراف‌بندی...' }));
        const [vad, lid, para] = await Promise.all([
          loadCompressedModel('silero_vad.onnx.gz', { modelsBaseUrl, onProgress }),
          loadCompressedModel('tinylid.bin.gz', { modelsBaseUrl, onProgress }).catch(() => null),
          loadCompressedModel('tinypar.tpar.gz', { modelsBaseUrl, onProgress }).catch(() => null),
        ]);
        engine.setVad(vad);
        if (para) engine.setPara(para);
        if (lid) engine.loadLid(lid);

        setEngineStatus((s) => ({ ...s, stage: 'بارگذاری مدل فارسی (fa.tzf)...' }));
        const faBytes = await loadCompressedModel('fa.tzf.gz', { modelsBaseUrl, onProgress });
        engine.loadModel('fa', faBytes);

        setEngineStatus((s) => ({ ...s, stage: 'بارگذاری مدل انگلیسی (en-ru-uk.tzf)...' }));
        const enBytes = await loadCompressedModel('en-ru-uk.tzf.gz', { modelsBaseUrl, onProgress });
        engine.loadModel('en', enBytes);

        if (cancelled) {
          engine.dispose();
          return;
        }
        engineRef.current = engine;
        setLoadProgress('');
        setEngineStatus({
          ready: true,
          loading: false,
          stage: `آماده (${variant} · API v${engine.version()})`,
          threads: 1,
          loadedLangs: engine.getLoadedLangs(),
          hasLid: engine.hasLid(),
          hasPara: Boolean(para),
        });
      } catch (err) {
        if (cancelled) return;
        setEngineStatus((s) => ({
          ...s,
          ready: false,
          loading: false,
          stage: 'خطا در بارگذاری موتور ASR',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    })();

    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [modelsBaseUrl, wasmBaseUrl]);

  // Listen to Electron Mini-Overlay actions
  useEffect(() => {
    if (!window.meetingDesktop?.onOverlayAction) return;
    return window.meetingDesktop.onOverlayAction((action) => {
      if (action === 'toggle-record') {
        if (isRecording) void stopRecording();
        else void startRecording();
      } else if (action === 'bookmark') {
        bookmarkLastSegment();
      }
    });
  });

  const updateMeeting = (updater: (m: MeetingRecord) => MeetingRecord) => {
    setMeetings((prev) =>
      prev.map((m) => {
        if (m.id !== activeId) return m;
        const next = updater({ ...m, updatedAt: new Date().toISOString() });
        void saveMeeting(next);
        return next;
      })
    );
  };

  const handleNewMeeting = async () => {
    if (isRecording) await stopRecording();
    const fresh = createEmptyMeeting(settings.defaultLanguageMode);
    await saveMeeting(fresh);
    setMeetings((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    setInitialTitleEdited(false);
    setPartials({});
    setElapsedSec(0);
  };

  const handleDeleteMeeting = async (id: string) => {
    await deleteMeeting(id);
    setMeetings((prev) => {
      const filtered = prev.filter((m) => m.id !== id);
      if (filtered.length === 0) {
        const fresh = createEmptyMeeting(settings.defaultLanguageMode);
        void saveMeeting(fresh);
        setActiveId(fresh.id);
        return [fresh];
      }
      if (id === activeId) setActiveId(filtered[0].id);
      return filtered;
    });
  };

  const commitMeetingRename = (id: string) => {
    const clean = meetingDraftTitle.trim();
    if (!clean) {
      setEditingMeetingId(null);
      return;
    }
    setMeetings((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m;
        const next = { ...m, title: clean, titleLocked: true, updatedAt: new Date().toISOString() };
        void saveMeeting(next);
        return next;
      })
    );
    if (id === activeId && activeMeetingRef.current) {
      coordinatorRef.current?.setContext({
        title: clean,
        participants: activeMeetingRef.current.participantsContext,
        vocabulary: activeMeetingRef.current.vocabularyContext,
      });
    }
    setEditingMeetingId(null);
  };

  const startRecording = async () => {
    if (!engineRef.current || !activeMeeting || isRecording) return;
    const isDual = activeMeeting.captureMode === 'online-dual';

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const activeStreams: MediaStream[] = [micStream];

      let sysStream: MediaStream | null = null;
      if (isDual) {
        try {
          sysStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: true,
          });
          // Drop video tracks immediately; we only need system/tab audio
          for (const vt of sysStream.getVideoTracks()) vt.stop();
          if (sysStream.getAudioTracks().length === 0) {
            sysStream = null;
          } else {
            activeStreams.push(sysStream);
          }
        } catch (err) {
          console.warn('System audio capture declined or unavailable; falling back to Mic-only:', err);
        }
      }

      streamsRef.current = activeStreams;
      recordedChunksRef.current = [];

      const coordinator = new DualChannelLiveCoordinator(engineRef.current, activeMeeting.id, {
        onPartial: (p) => {
          setPartials((prev) => ({ ...prev, [p.channel]: p }));
          const preview = formatWordsToText([...p.open, ...p.tail]);
          window.meetingDesktop?.sendOverlayState({
            recording: true,
            durationSec: elapsedSec,
            lastText: preview,
            lang: p.lang,
            micLevel,
            sysLevel,
          });
        },
        onSegment: (seg) => {
          setPartials((prev) => {
            const copy = { ...prev };
            delete copy[seg.channel];
            return copy;
          });
          updateMeeting((m) => {
            const updatedPrev = m.segments.map((prevSeg) => {
              if (prevSeg.channel !== seg.channel && !prevSeg.isOverlap) {
                const overlapDur =
                  Math.min(seg.endTime, prevSeg.endTime) - Math.max(seg.startTime, prevSeg.startTime);
                if (overlapDur >= 0.25) {
                  return { ...prevSeg, isOverlap: true };
                }
              }
              return prevSeg;
            });
            return {
              ...m,
              segments: [...updatedPrev, seg],
            };
          });
          window.meetingDesktop?.sendOverlayState({
            recording: true,
            durationSec: seg.endTime,
            lastText: `${seg.speakerLabel}: ${seg.text}`,
            lang: seg.lang,
            micLevel,
            sysLevel,
          });
        },
        onReplaceChannel: (channel, replaced) => {
          updateMeeting((m) => ({
            ...m,
            segments: [...m.segments.filter((s) => s.channel !== channel), ...replaced].sort(
              (a, b) => a.startTime - b.startTime
            ),
          }));
        },
        onLanguageSwitch: (_ch, lang) => {
          setActiveLang(lang);
        },
        onSpeakersChange: (speakers) => {
          updateMeeting((m) => ({ ...m, speakers }));
        },
      });

      coordinator.start({
        dualChannel: Boolean(sysStream),
        languageMode: activeMeeting.languageMode,
        beam: settings.asrBeamWidth,
        enableCrosstalkGate: settings.enableCrosstalkGate,
        enableOverlapDetection: settings.enableOverlapDetection,
        context: {
          title: activeMeeting.title,
          participants: activeMeeting.participantsContext,
          vocabulary: activeMeeting.vocabularyContext,
          score: 1.5,
        },
      });
      coordinatorRef.current = coordinator;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const workletUrl = createPcm16kWorkletBlobUrl();
      await audioCtx.audioWorklet.addModule(workletUrl);
      URL.revokeObjectURL(workletUrl);

      const attachStream = (stream: MediaStream, channel: 'mic' | 'system') => {
        const src = audioCtx.createMediaStreamSource(stream);
        const node = new AudioWorkletNode(audioCtx, 'pcm16k-capture-processor');
        node.port.onmessage = (ev: MessageEvent<{ pcm: Float32Array; rms: number }>) => {
          const { pcm, rms } = ev.data;
          if (channel === 'mic') {
            setMicLevel(Math.min(1, rms * 6));
            recordedChunksRef.current.push(pcm.slice());
          } else {
            setSysLevel(Math.min(1, rms * 6));
            // Mix into archive copy for snippet playback if mic is silent
            if (recordedChunksRef.current.length > 0) {
              const last = recordedChunksRef.current[recordedChunksRef.current.length - 1];
              const minLen = Math.min(last.length, pcm.length);
              for (let i = 0; i < minLen; i++) {
                last[i] = Math.max(-1, Math.min(1, (last[i] + pcm[i]) * 0.7));
              }
            } else {
              recordedChunksRef.current.push(pcm.slice());
            }
          }
          coordinatorRef.current?.pushAudio(channel, pcm);
        };
        src.connect(node);
      };

      attachStream(micStream, 'mic');
      if (sysStream) attachStream(sysStream, 'system');

      setIsRecording(true);
      setElapsedSec(0);
      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        setElapsedSec(sec);
      }, 500);
    } catch (err) {
      alert(`خطا در دسترسی به میکروفون/صدا: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const stopRecording = async () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    for (const s of streamsRef.current) {
      for (const t of s.getTracks()) t.stop();
    }
    streamsRef.current = [];

    if (audioCtxRef.current) {
      await audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    coordinatorRef.current?.finish();
    coordinatorRef.current = null;
    setIsRecording(false);
    setMicLevel(0);
    setSysLevel(0);
    setPartials({});

    // Persist recorded WAV to OPFS for inline overlap snippet playback
    const chunks = recordedChunksRef.current;
    recordedChunksRef.current = [];
    if (chunks.length > 0 && activeMeetingRef.current) {
      let total = 0;
      for (const c of chunks) total += c.length;
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      const wavBlob = encodePcm16kToWavBlob(merged, 16000);
      const opfsName = await saveAudioToOpfs(activeMeetingRef.current.id, wavBlob);
      const durationSec = total / 16000;
      updateMeeting((m) => ({
        ...m,
        durationSec: Math.max(m.durationSec, durationSec),
        audioOpfsPath: opfsName ?? m.audioOpfsPath,
      }));
    }

    window.meetingDesktop?.sendOverlayState({
      recording: false,
      durationSec: elapsedSec,
      lastText: 'ضبط متوقف شد',
      lang: activeLang,
      micLevel: 0,
      sysLevel: 0,
    });
  };

  const handleFileUpload = async (file: File) => {
    if (!engineRef.current || !activeMeeting) return;
    setFileBusy(true);
    setFileProgress(0);
    setFileStatusMsg(`در حال رمزگشایی فایل صوتی ${file.name}...`);

    try {
      const { pcm, durationSec } = await decodeAudioFileTo16kMono(file);
      const wavBlob = encodePcm16kToWavBlob(pcm, 16000);
      const opfsName = await saveAudioToOpfs(activeMeeting.id, wavBlob);

      setFileStatusMsg('در حال رونویسی تمام‌متن (Full-Context Beam)...');
      // Yield to paint UI before heavy synchronous WASM loop
      await new Promise((r) => setTimeout(r, 40));

      const result = transcribePcmFile(engineRef.current, pcm, {
        meetingId: activeMeeting.id,
        languageMode: activeMeeting.languageMode,
        beam: Math.max(1, settings.asrBeamWidth),
        enableOverlapDetection: settings.enableOverlapDetection,
        context: {
          title: activeMeeting.title,
          participants: activeMeeting.participantsContext,
          vocabulary: activeMeeting.vocabularyContext,
          score: 1.5,
        },
        onProgress: (p, decoded, total) => {
          setFileProgress(p);
          setFileStatusMsg(
            `رونویسی: ${Math.round(p * 100)}% (${formatTimestampSec(decoded)} / ${formatTimestampSec(total)})`
          );
        },
      });

      setActiveLang(result.lang);
      updateMeeting((m) => ({
        ...m,
        title: m.segments.length === 0 ? file.name.replace(/\.[^.]+$/, '') : m.title,
        durationSec,
        audioOpfsPath: opfsName ?? m.audioOpfsPath,
        speakers: result.speakers,
        segments: result.segments,
      }));
      setFileStatusMsg(
        `انجام شد! (${result.segments.length} بخش · سرعت ${(1 / Math.max(0.001, result.rtf)).toFixed(1)}× بلادرنگ)`
      );
    } catch (err) {
      setFileStatusMsg(`خطا: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setFileBusy(false);
    }
  };

  const handleGenerateMinutes = async () => {
    if (!activeMeeting || activeMeeting.segments.length === 0) return;
    setMinutesBusy(true);
    setMinutesError('');
    setMinutesStatus('در حال اتصال به مدل هوش مصنوعی...');
    try {
      const minutes = await generateMeetingMinutes(activeMeeting, settings, (msg) => setMinutesStatus(msg));
      updateMeeting((m) => ({ ...m, minutes }));
      setMinutesStatus('');
    } catch (err) {
      setMinutesError(err instanceof Error ? err.message : String(err));
    } finally {
      setMinutesBusy(false);
    }
  };

  const handleExportMarkdown = async () => {
    if (!activeMeeting) return;
    const md = exportMinutesToMarkdown(activeMeeting);
    const filename = `${(activeMeeting.title || 'meeting-minutes').replace(/[\\/:*?"<>|]/g, '_')}.md`;
    if (window.meetingDesktop?.saveMarkdown) {
      await window.meetingDesktop.saveMarkdown(md, filename);
      return;
    }
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPdf = async () => {
    if (!activeMeeting) return;
    const html = exportMinutesToPrintableHtml(activeMeeting);
    const filename = `${(activeMeeting.title || 'meeting-minutes').replace(/[\\/:*?"<>|]/g, '_')}.pdf`;
    if (window.meetingDesktop?.exportPdf) {
      await window.meetingDesktop.exportPdf(html, filename);
      return;
    }
    const w = window.open('', '_blank', 'width=900,height=1000');
    if (!w) {
      alert('لطفاً باز شدن پنجره Pop-up را برای چاپ PDF مجاز کنید.');
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 400);
  };

  const playSegmentAudio = (startTime: number) => {
    if (!audioElRef.current || !audioPlaybackUrl) return;
    audioElRef.current.currentTime = Math.max(0, startTime - 0.3);
    void audioElRef.current.play();
  };

  const jumpToTimestamp = (sec: number) => {
    if (!activeMeeting) return;
    const nearest = activeMeeting.segments.reduce<TranscriptSegment | null>((best, seg) => {
      if (!best) return seg;
      return Math.abs(seg.startTime - sec) < Math.abs(best.startTime - sec) ? seg : best;
    }, null);
    if (nearest) {
      setHighlightedSegId(nearest.id);
      setMobileTab('transcript');
      document.getElementById(`seg-${nearest.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => setHighlightedSegId(null), 3000);
    }
    playSegmentAudio(sec);
  };

  const bookmarkLastSegment = () => {
    updateMeeting((m) => {
      if (m.segments.length === 0) return m;
      const copy = [...m.segments];
      const last = copy[copy.length - 1];
      copy[copy.length - 1] = { ...last, isBookmarked: !last.isBookmarked };
      return { ...m, segments: copy };
    });
  };

  const commitSpeakerRename = (speakerId: string) => {
    const clean = speakerDraftName.trim();
    if (!clean) {
      setEditingSpeakerId(null);
      return;
    }
    coordinatorRef.current?.renameSpeaker(speakerId, clean);
    updateMeeting((m) => ({
      ...m,
      speakers: m.speakers.map((sp) => (sp.id === speakerId ? { ...sp, label: clean } : sp)),
      segments: m.segments.map((seg) => (seg.speakerId === speakerId ? { ...seg, speakerLabel: clean } : seg)),
    }));
    setEditingSpeakerId(null);
  };

  const probeOllama = async () => {
    setOllamaProbeMsg('در حال بررسی اتصال...');
    try {
      const list = await listOllamaModels(settings.ollamaBaseUrl, settings.ollamaApiStyle);
      setOllamaModels(list);
      setOllamaProbeMsg(list.length > 0 ? `${list.length} مدل یافت شد` : 'متصل شد ولی مدلی نصب نیست');
      if (list.length > 0 && !list.includes(settings.ollamaModel)) {
        const next = { ...settings, ollamaModel: list[0] };
        setSettings(next);
        void saveSettings(next);
      }
    } catch (err) {
      setOllamaProbeMsg(`خطا در اتصال: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const updateSettings = (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    void saveSettings(next);
  };

  const filteredSegments = useMemo(() => {
    if (!activeMeeting) return [];
    const sorted = [...activeMeeting.segments].sort((a, b) => a.startTime - b.startTime);
    if (!searchQuery.trim()) return sorted;
    const q = searchQuery.trim().toLowerCase();
    return sorted.filter(
      (s) => s.text.toLowerCase().includes(q) || s.speakerLabel.toLowerCase().includes(q)
    );
  }, [activeMeeting, searchQuery]);

  const isDark = settings.theme === 'dark';

  return (
    <div
      dir="rtl"
      className={`min-h-screen flex flex-col transition-colors ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
      }`}
    >
      {/* Hidden audio player for snippet replay */}
      {audioPlaybackUrl && <audio ref={audioElRef} src={audioPlaybackUrl} className="hidden" />}

      {/* Top Navigation Bar */}
      <header
        className={`sticky top-0 z-20 border-b px-4 py-3 flex flex-wrap items-center justify-between gap-3 backdrop-blur ${
          isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-white/90 border-slate-200'
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white shadow-md">
            <Mic className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold text-sm leading-tight">نُتا | Nota</div>
            <div className="text-[11px] opacity-70 flex items-center gap-2">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  engineStatus.ready
                    ? 'bg-emerald-400'
                    : engineStatus.error
                      ? 'bg-rose-500'
                      : 'bg-amber-400 animate-pulse'
                }`}
              />
              <span>{engineStatus.stage}</span>
              {loadProgress && <span className="font-mono text-[10px] text-blue-400">{loadProgress}</span>}
            </div>
          </div>
        </div>

        {/* Top Meeting Title: editable only on first-time setup, then read-only (rename from sidebar like ChatGPT) */}
        {activeMeeting &&
          (!activeMeeting.titleLocked && activeMeeting.segments.length === 0 ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateMeeting((m) => ({
                  ...m,
                  title: m.title.trim() || `جلسه ${new Date().toLocaleDateString('fa-IR')}`,
                  titleLocked: true,
                }));
                setInitialTitleEdited(false);
              }}
              className="relative flex-1 min-w-[200px] max-w-md"
            >
              <Pencil className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 opacity-40 pointer-events-none" />
              <input
                value={activeMeeting.title}
                onChange={(e) => {
                  setInitialTitleEdited(true);
                  updateMeeting((m) => ({ ...m, title: e.target.value }));
                }}
                onBlur={() => {
                  if (initialTitleEdited) {
                    updateMeeting((m) => ({
                      ...m,
                      title: m.title.trim() || `جلسه ${new Date().toLocaleDateString('fa-IR')}`,
                      titleLocked: true,
                    }));
                    setInitialTitleEdited(false);
                  }
                }}
                placeholder="نام اولیه جلسه را وارد کنید و Enter بزنید..."
                title="نام‌گذاری اولیه جلسه"
                className={`w-full pr-3 pl-8 py-1.5 rounded-lg border text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 ${
                  isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-300'
                }`}
              />
            </form>
          ) : (
            <div
              className="flex-1 min-w-[160px] max-w-md px-2 py-1.5 text-sm font-bold truncate"
              title="برای تغییر نام از لیست جلسات در سایدبار استفاده کنید"
            >
              {activeMeeting.title || 'بدون عنوان'}
            </div>
          ))}

        <div className="flex items-center gap-2">
          {window.meetingDesktop?.isElectron && (
            <button
              onClick={() => void window.meetingDesktop?.toggleOverlay()}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/15 text-indigo-400 hover:bg-indigo-500/25 flex items-center gap-1.5"
              title="پنجره شناور روی Zoom/Meet"
            >
              <Layers className="w-4 h-4" />
              <span className="hidden sm:inline">پنجره شناور</span>
            </button>
          )}
          <button
            onClick={() => setShowContextDrawer((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border ${
              showContextDrawer
                ? 'bg-blue-600 text-white border-blue-500'
                : isDark
                  ? 'bg-slate-800 border-slate-700 hover:bg-slate-700'
                  : 'bg-white border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Sliders className="w-4 h-4" />
            <span className="hidden sm:inline">واژگان و شرکت‌کنندگان</span>
          </button>
          <button
            onClick={() => setShowSettingsModal(true)}
            className={`p-2 rounded-lg border ${
              isDark ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-300 hover:bg-slate-100'
            }`}
            title="تنظیمات هوش مصنوعی و ASR"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            onClick={() => updateSettings({ theme: isDark ? 'light' : 'dark' })}
            className={`p-2 rounded-lg border ${
              isDark ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-300 hover:bg-slate-100'
            }`}
            title="تغییر پوسته"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Engine Load Error Banner */}
      {engineStatus.error && (
        <div className="bg-rose-500/15 border-b border-rose-500/30 px-4 py-2 text-xs text-rose-400 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{engineStatus.error}</span>
        </div>
      )}

      {/* Context Biasing Drawer */}
      {showContextDrawer && activeMeeting && (
        <div
          className={`border-b px-4 py-3 grid grid-cols-1 md:grid-cols-2 gap-3 ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-blue-50/50 border-slate-200'
          }`}
        >
          <div>
            <label className="block text-xs font-semibold mb-1 opacity-80">
              اسامی شرکت‌کنندگان (تقویت تشخیص نام‌ها در tinyasr)
            </label>
            <input
              value={activeMeeting.participantsContext}
              onChange={(e) => {
                const v = e.target.value;
                updateMeeting((m) => ({ ...m, participantsContext: v }));
                coordinatorRef.current?.setContext({
                  title: activeMeeting.title,
                  participants: v,
                  vocabulary: activeMeeting.vocabularyContext,
                });
              }}
              placeholder="مثلاً: علی رضایی، سارا، John Smith..."
              className={`w-full px-3 py-1.5 rounded-lg border text-xs outline-none ${
                isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
              }`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1 opacity-80">
              واژگان و اصطلاحات تخصصی جلسه (فارسی / انگلیسی)
            </label>
            <input
              value={activeMeeting.vocabularyContext}
              onChange={(e) => {
                const v = e.target.value;
                updateMeeting((m) => ({ ...m, vocabularyContext: v }));
                coordinatorRef.current?.setContext({
                  title: activeMeeting.title,
                  participants: activeMeeting.participantsContext,
                  vocabulary: v,
                });
              }}
              placeholder="مثلاً: Kubernetes, GraphQL, سرویس احراز هویت, OKR..."
              className={`w-full px-3 py-1.5 rounded-lg border text-xs outline-none ${
                isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
              }`}
            />
          </div>
        </div>
      )}

      {/* Main Shell: Sidebar + Content */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Meetings Archive Sidebar */}
        <aside
          className={`w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-l p-3 flex flex-col gap-2 ${
            isDark ? 'bg-slate-900/50 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <button
            onClick={() => void handleNewMeeting()}
            className="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm"
          >
            <Plus className="w-4 h-4" />
            جلسه جدید
          </button>

          <div className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-y-auto max-h-32 lg:max-h-[calc(100vh-140px)] py-1">
            {meetings.map((m) => {
              const selected = m.id === activeMeeting?.id;
              const isEditingThis = editingMeetingId === m.id;
              return (
                <div
                  key={m.id}
                  onClick={() => setActiveId(m.id)}
                  onDoubleClick={() => {
                    setEditingMeetingId(m.id);
                    setMeetingDraftTitle(m.title);
                  }}
                  className={`group min-w-[180px] lg:min-w-0 p-2.5 rounded-xl cursor-pointer border transition-all flex items-start justify-between gap-2 ${
                    selected
                      ? isDark
                        ? 'bg-blue-500/15 border-blue-500/40'
                        : 'bg-blue-50 border-blue-300'
                      : isDark
                        ? 'bg-slate-900/40 border-transparent hover:border-slate-700'
                        : 'bg-slate-50 border-transparent hover:border-slate-200'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    {isEditingThis ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitMeetingRename(m.id);
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          autoFocus
                          value={meetingDraftTitle}
                          onChange={(e) => setMeetingDraftTitle(e.target.value)}
                          onBlur={() => commitMeetingRename(m.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingMeetingId(null);
                          }}
                          className={`w-full px-2 py-0.5 rounded border border-blue-500 text-xs outline-none ${
                            isDark ? 'bg-slate-950 text-white' : 'bg-white text-slate-900'
                          }`}
                        />
                      </form>
                    ) : (
                      <div className="text-xs font-semibold truncate">{m.title || 'بدون عنوان'}</div>
                    )}
                    <div className="text-[10px] opacity-60 mt-0.5 flex items-center gap-2">
                      <span>{new Date(m.createdAt).toLocaleDateString('fa-IR')}</span>
                      <span>· {m.segments.length} بخش</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingMeetingId(m.id);
                        setMeetingDraftTitle(m.title);
                      }}
                      className="opacity-60 lg:opacity-0 group-hover:opacity-80 hover:!opacity-100 text-blue-400 p-1"
                      title="تغییر نام جلسه"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteMeeting(m.id);
                      }}
                      className="opacity-60 lg:opacity-0 group-hover:opacity-80 hover:!opacity-100 text-rose-400 p-1"
                      title="حذف جلسه"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Active Meeting Studio */}
        {activeMeeting && (
          <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {/* Capture & Language Toolbar */}
            <div
              className={`px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3 ${
                isDark ? 'bg-slate-900/30 border-slate-800' : 'bg-white border-slate-200'
              }`}
            >
              {/* Mode & Language Selectors */}
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className={`inline-flex rounded-xl p-1 text-xs border ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-slate-100 border-slate-200'
                  }`}
                >
                  {(
                    [
                      { id: 'online-dual', label: 'آنلاین (میکروفون + سیستم)', icon: Headphones },
                      { id: 'in-person', label: 'حضوری (میکروفون)', icon: Mic },
                      { id: 'file', label: 'فایل ضبط‌شده', icon: FileAudio },
                    ] as Array<{ id: CaptureMode; label: string; icon: React.FC<{ className?: string }> }>
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = activeMeeting.captureMode === item.id;
                    return (
                      <button
                        key={item.id}
                        disabled={isRecording}
                        onClick={() => updateMeeting((m) => ({ ...m, captureMode: item.id }))}
                        className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors ${
                          active
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'opacity-70 hover:opacity-100'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Language Selector */}
                <div className="flex items-center gap-1.5">
                  <Globe className="w-4 h-4 opacity-60" />
                  <select
                    value={activeMeeting.languageMode}
                    onChange={(e) => {
                      const mode = e.target.value as LanguageMode;
                      updateMeeting((m) => ({ ...m, languageMode: mode }));
                      coordinatorRef.current?.setLanguageMode(mode);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs outline-none ${
                      isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'
                    }`}
                  >
                    <option value="auto">خودکار دوزبانه (FA + EN)</option>
                    <option value="fa">فارسی + اصطلاحات انگلیسی</option>
                    <option value="en">فقط انگلیسی (EN)</option>
                  </select>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-400">
                    {activeLang.toUpperCase()}
                  </span>
                </div>
              </div>

              {/* Record / Upload Controls + Dual VU Meter */}
              <div className="flex items-center gap-3">
                {activeMeeting.captureMode === 'file' ? (
                  <label className="cursor-pointer px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 shadow-sm">
                    {fileBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    <span>{fileBusy ? 'در حال رونویسی...' : 'انتخاب فایل صوتی / ویدیویی'}</span>
                    <input
                      type="file"
                      accept="audio/*,video/*"
                      disabled={fileBusy || !engineStatus.ready}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleFileUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                ) : (
                  <>
                    {/* Live Waveform Meters */}
                    {isRecording && (
                      <div className="flex items-center gap-3 text-[11px]">
                        <div className="flex items-center gap-1.5">
                          <span className="opacity-70">میکروفون</span>
                          <div className="w-16 h-2 rounded-full bg-slate-700/40 overflow-hidden">
                            <div
                              className="h-full bg-blue-500 transition-all duration-75"
                              style={{ width: `${Math.round(micLevel * 100)}%` }}
                            />
                          </div>
                        </div>
                        {activeMeeting.captureMode === 'online-dual' && (
                          <div className="flex items-center gap-1.5">
                            <span className="opacity-70">سیستم</span>
                            <div className="w-16 h-2 rounded-full bg-slate-700/40 overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 transition-all duration-75"
                                style={{ width: `${Math.round(sysLevel * 100)}%` }}
                              />
                            </div>
                          </div>
                        )}
                        <span className="font-mono font-bold text-rose-400">
                          {formatTimestampSec(elapsedSec)}
                        </span>
                      </div>
                    )}

                    {isRecording && (
                      <button
                        onClick={bookmarkLastSegment}
                        className="p-2 rounded-xl bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
                        title="نشانه‌گذاری لحظه مهم"
                      >
                        <Bookmark className="w-4 h-4" />
                      </button>
                    )}

                    <button
                      disabled={!engineStatus.ready}
                      onClick={() => (isRecording ? void stopRecording() : void startRecording())}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-sm transition-all disabled:opacity-40 ${
                        isRecording
                          ? 'bg-rose-600 hover:bg-rose-500 text-white'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {isRecording ? (
                        <>
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>توقف ضبط</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-4 h-4" />
                          <span>شروع ضبط جلسه</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* File Progress Bar */}
            {(fileBusy || fileStatusMsg) && activeMeeting.captureMode === 'file' && (
              <div className="px-4 py-2 border-b border-slate-800/40 text-xs flex items-center gap-3">
                <div className="flex-1 h-2 rounded-full bg-slate-700/40 overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all"
                    style={{ width: `${Math.round(fileProgress * 100)}%` }}
                  />
                </div>
                <span className="opacity-80">{fileStatusMsg}</span>
              </div>
            )}

            {/* Mobile Tabs */}
            <div className="flex xl:hidden border-b border-slate-800/40 text-xs font-semibold">
              <button
                onClick={() => setMobileTab('transcript')}
                className={`flex-1 py-2.5 text-center border-b-2 ${
                  mobileTab === 'transcript' ? 'border-blue-500 text-blue-400' : 'border-transparent opacity-60'
                }`}
              >
                متن زنده جلسه ({activeMeeting.segments.length})
              </button>
              <button
                onClick={() => setMobileTab('minutes')}
                className={`flex-1 py-2.5 text-center border-b-2 ${
                  mobileTab === 'minutes' ? 'border-blue-500 text-blue-400' : 'border-transparent opacity-60'
                }`}
              >
                صورت‌جلسه و تسک‌ها
              </button>
            </div>

            {/* Split Workspace: Transcript (60%) + Minutes (40%) */}
            <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 min-h-0 overflow-hidden">
              {/* Transcript Column */}
              <section
                className={`xl:col-span-7 flex flex-col min-h-0 border-l ${
                  isDark ? 'border-slate-800' : 'border-slate-200'
                } ${mobileTab === 'minutes' ? 'hidden xl:flex' : 'flex'}`}
              >
                {/* Search & Speakers Bar */}
                <div className="p-3 border-b border-slate-800/40 flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 absolute right-3 top-1/2 -translate-y-1/2 opacity-50" />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="جستجو در متن جلسه یا نام گوینده..."
                      className={`w-full pr-8 pl-3 py-1.5 rounded-lg border text-xs outline-none ${
                        isDark ? 'bg-slate-900 border-slate-800' : 'bg-slate-100 border-slate-200'
                      }`}
                    />
                  </div>
                  {activeMeeting.speakers.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                      <Users className="w-3.5 h-3.5 opacity-60" />
                      {activeMeeting.speakers.map((sp) => (
                        <button
                          key={sp.id}
                          onClick={() => {
                            setEditingSpeakerId(sp.id);
                            setSpeakerDraftName(sp.label);
                          }}
                          className="px-2 py-0.5 rounded-full border border-slate-700/60 hover:border-blue-400 flex items-center gap-1"
                          title="کلیک برای تغییر نام گوینده"
                        >
                          <span className="w-2 h-2 rounded-full" style={{ background: sp.color }} />
                          <span>{sp.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Transcript Timeline List */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {filteredSegments.length === 0 && Object.keys(partials).length === 0 && (
                    <div className="h-full flex flex-col items-center justify-center text-center opacity-50 py-16">
                      <MicOff className="w-10 h-10 mb-3" />
                      <div className="text-sm font-medium">هنوز متنی ثبت نشده است</div>
                      <div className="text-xs mt-1 max-w-sm">
                        دکمه «شروع ضبط جلسه» را بزنید یا یک فایل صوتی/ویدیویی آپلود کنید. مدل فارسی به صورت بومی از عبارات انگلیسی وسط جمله پشتیبانی می‌کند.
                      </div>
                    </div>
                  )}

                  {filteredSegments.map((seg) => {
                    const speakerColor =
                      activeMeeting.speakers.find((s) => s.id === seg.speakerId)?.color ??
                      (seg.channel === 'mic' ? '#3b82f6' : '#10b981');

                    return (
                      <div
                        id={`seg-${seg.id}`}
                        key={seg.id}
                        className={`p-3 rounded-xl border transition-all ${
                          highlightedSegId === seg.id
                            ? 'ring-2 ring-blue-500 border-blue-500'
                            : seg.isOverlap
                              ? 'border-amber-500/50 bg-amber-500/5'
                              : isDark
                                ? 'bg-slate-900/60 border-slate-800/80'
                                : 'bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 text-[11px]">
                          <div className="flex items-center gap-2">
                            {editingSpeakerId === seg.speakerId ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  commitSpeakerRename(seg.speakerId);
                                }}
                                className="inline-flex items-center gap-1"
                              >
                                <input
                                  autoFocus
                                  value={speakerDraftName}
                                  onChange={(e) => setSpeakerDraftName(e.target.value)}
                                  onBlur={() => commitSpeakerRename(seg.speakerId)}
                                  className="px-2 py-0.5 rounded bg-slate-800 border border-blue-500 text-xs w-28"
                                />
                              </form>
                            ) : (
                              <button
                                onClick={() => {
                                  setEditingSpeakerId(seg.speakerId);
                                  setSpeakerDraftName(seg.speakerLabel);
                                }}
                                className="font-bold flex items-center gap-1.5 hover:underline"
                                title="تغییر نام گوینده"
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full"
                                  style={{ background: speakerColor }}
                                />
                                <span>{seg.speakerLabel}</span>
                              </button>
                            )}

                            <span className="font-mono opacity-60">
                              {formatTimestampSec(seg.startTime)}
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-slate-500/15 text-[10px] font-mono">
                              {seg.lang.toUpperCase()}
                            </span>
                            {seg.channel === 'system' && (
                              <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 text-[10px]">
                                سیستم
                              </span>
                            )}
                            {seg.isOverlap && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 text-[10px] font-semibold flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                هم‌پوشانی صدا
                              </span>
                            )}
                            {seg.isBookmarked && (
                              <Bookmark className="w-3.5 h-3.5 text-amber-400 fill-current" />
                            )}
                          </div>

                          {audioPlaybackUrl && (
                            <button
                              onClick={() => playSegmentAudio(seg.startTime)}
                              className="px-2 py-0.5 rounded-lg bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 flex items-center gap-1 text-[10px]"
                              title="پخش صدای اصلی این بخش"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              پخش
                            </button>
                          )}
                        </div>

                        <p
                          dir="auto"
                          style={{ unicodeBidi: 'plaintext', textAlign: 'start' }}
                          className="text-sm leading-relaxed whitespace-pre-wrap"
                        >
                          {seg.text}
                        </p>
                      </div>
                    );
                  })}

                  {/* Live Streaming Partials */}
                  {Object.values(partials).map((p) => {
                    const txt = formatWordsToText([...p.open, ...p.tail]);
                    if (!txt) return null;
                    return (
                      <div
                        key={p.channel}
                        className={`p-3 rounded-xl border border-dashed animate-pulse ${
                          isDark ? 'border-blue-500/40 bg-blue-500/5' : 'border-blue-300 bg-blue-50/50'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-blue-400 mb-1 flex items-center gap-2">
                          <span>{p.channel === 'mic' ? 'شما (در حال صحبت...)' : 'شرکت‌کنندگان (در حال صحبت...)'}</span>
                          <span className="font-mono text-[10px]">{p.lang.toUpperCase()}</span>
                        </div>
                        <p
                          dir="auto"
                          style={{ unicodeBidi: 'plaintext', textAlign: 'start' }}
                          className="text-sm opacity-80 leading-relaxed"
                        >
                          {txt}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Smart Minutes & Action Items Column */}
              <section
                className={`xl:col-span-5 flex flex-col min-h-0 ${
                  mobileTab === 'transcript' ? 'hidden xl:flex' : 'flex'
                }`}
              >
                <div className="p-3 border-b border-slate-800/40 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    <span className="text-xs font-bold">صورت‌جلسه هوشمند و مصوبات</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-500/15 opacity-80">
                      {settings.llmProvider === 'ollama' ? `آفلاین (${settings.ollamaModel})` : settings.geminiModel}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      disabled={minutesBusy || activeMeeting.segments.length === 0}
                      onClick={() => void handleGenerateMinutes()}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      {minutesBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      <span>{activeMeeting.minutes ? 'به‌روزرسانی' : 'تولید صورت‌جلسه'}</span>
                    </button>

                    <button
                      disabled={activeMeeting.segments.length === 0}
                      onClick={() => void handleExportMarkdown()}
                      className={`p-1.5 rounded-lg border disabled:opacity-40 ${
                        isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-300 hover:bg-slate-100'
                      }`}
                      title="دانلود Markdown"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    <button
                      disabled={activeMeeting.segments.length === 0}
                      onClick={() => void handleExportPdf()}
                      className={`p-1.5 rounded-lg border disabled:opacity-40 ${
                        isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-300 hover:bg-slate-100'
                      }`}
                      title="خروجی PDF"
                    >
                      <Printer className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {minutesStatus && (
                    <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-xs text-indigo-300 flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{minutesStatus}</span>
                    </div>
                  )}

                  {minutesError && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
                      {minutesError}
                    </div>
                  )}

                  {!activeMeeting.minutes ? (
                    <div className="h-full flex flex-col items-center justify-center text-center opacity-50 py-16">
                      <FileText className="w-10 h-10 mb-3" />
                      <div className="text-sm font-medium">صورت‌جلسه هنوز تولید نشده</div>
                      <div className="text-xs mt-1 max-w-xs">
                        پس از ضبط یا آپلود جلسه، دکمه «تولید صورت‌جلسه» را بزنید تا خلاصه، مصوبات و Action Itemها با Ollama آفلاین یا Gemini استخراج شوند.
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Executive Summary */}
                      <div
                        className={`p-3.5 rounded-xl border ${
                          isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200'
                        }`}
                      >
                        <h3 className="text-xs font-bold text-blue-400 mb-2">خلاصه مدیریتی</h3>
                        <p
                          dir="auto"
                          style={{ unicodeBidi: 'plaintext', textAlign: 'start' }}
                          className="text-xs leading-relaxed"
                        >
                          {activeMeeting.minutes.executiveSummary}
                        </p>
                      </div>

                      {/* Decisions */}
                      {activeMeeting.minutes.decisions.length > 0 && (
                        <div
                          className={`p-3.5 rounded-xl border ${
                            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200'
                          }`}
                        >
                          <h3 className="text-xs font-bold text-emerald-400 mb-2">مصوبات و تصمیمات</h3>
                          <ul className="space-y-2">
                            {activeMeeting.minutes.decisions.map((d, i) => (
                              <li key={i} className="text-xs flex items-start gap-2">
                                <button
                                  onClick={() => jumpToTimestamp(d.timestamp)}
                                  className="shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 hover:bg-blue-500/30"
                                >
                                  {formatTimestampSec(d.timestamp)}
                                </button>
                                <span dir="auto" style={{ unicodeBidi: 'plaintext' }}>
                                  {d.decision}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Action Items */}
                      {activeMeeting.minutes.actionItems.length > 0 && (
                        <div
                          className={`p-3.5 rounded-xl border ${
                            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200'
                          }`}
                        >
                          <h3 className="text-xs font-bold text-amber-400 mb-2">اقدامات و تسک‌ها (Action Items)</h3>
                          <div className="space-y-2">
                            {activeMeeting.minutes.actionItems.map((a) => (
                              <div
                                key={a.id}
                                className={`p-2.5 rounded-lg border flex items-start gap-2.5 ${
                                  isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                                }`}
                              >
                                <button
                                  onClick={() => {
                                    updateMeeting((m) => ({
                                      ...m,
                                      minutes: m.minutes
                                        ? {
                                            ...m.minutes,
                                            actionItems: m.minutes.actionItems.map((item) =>
                                              item.id === a.id ? { ...item, done: !item.done } : item
                                            ),
                                          }
                                        : undefined,
                                    }));
                                  }}
                                  className="mt-0.5 text-blue-400"
                                >
                                  {a.done ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Circle className="w-4 h-4" />}
                                </button>
                                <div className="flex-1 min-w-0">
                                  <div
                                    dir="auto"
                                    style={{ unicodeBidi: 'plaintext' }}
                                    className={`text-xs font-medium ${a.done ? 'line-through opacity-50' : ''}`}
                                  >
                                    {a.task}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] opacity-75">
                                    <span className="font-semibold text-indigo-400">مسئول: {a.assignee}</span>
                                    {a.dueDate && <span>مهلت: {a.dueDate}</span>}
                                    <button
                                      onClick={() => jumpToTimestamp(a.sourceTimestamp)}
                                      className="font-mono text-blue-400 hover:underline"
                                    >
                                      [{formatTimestampSec(a.sourceTimestamp)}]
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Key Topics */}
                      {activeMeeting.minutes.keyTopics.length > 0 && (
                        <div
                          className={`p-3.5 rounded-xl border ${
                            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200'
                          }`}
                        >
                          <h3 className="text-xs font-bold text-violet-400 mb-2">محورهای کلیدی</h3>
                          <div className="space-y-2.5">
                            {activeMeeting.minutes.keyTopics.map((t, idx) => (
                              <div key={idx} className="text-xs">
                                <div className="flex items-center gap-2 font-semibold">
                                  <button
                                    onClick={() => jumpToTimestamp(t.timestamp)}
                                    className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400"
                                  >
                                    {formatTimestampSec(t.timestamp)}
                                  </button>
                                  <span dir="auto">{t.title}</span>
                                </div>
                                <p dir="auto" className="opacity-75 mt-0.5 leading-relaxed">
                                  {t.summary}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Open Questions */}
                      {activeMeeting.minutes.openQuestions.length > 0 && (
                        <div
                          className={`p-3.5 rounded-xl border ${
                            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-white border-slate-200'
                          }`}
                        >
                          <h3 className="text-xs font-bold text-rose-400 mb-2">موارد باز و نیازمند پیگیری</h3>
                          <ul className="list-disc pr-4 space-y-1 text-xs">
                            {activeMeeting.minutes.openQuestions.map((q, i) => (
                              <li key={i} dir="auto">
                                {q}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>
            </div>
          </main>
        )}
      </div>

      {/* Settings Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
            }`}
          >
            <div className="px-5 py-3.5 border-b border-slate-800/50 flex items-center justify-between">
              <div className="font-bold text-sm">تنظیمات هوش مصنوعی و تشخیص گفتار</div>
              <button onClick={() => setShowSettingsModal(false)} className="p-1 opacity-70 hover:opacity-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
              {/* LLM Provider Toggle */}
              <div>
                <label className="block font-semibold mb-1.5">موتور هوش مصنوعی صورت‌جلسه</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => updateSettings({ llmProvider: 'ollama' })}
                    className={`p-2.5 rounded-xl border text-center font-semibold ${
                      settings.llmProvider === 'ollama'
                        ? 'border-blue-500 bg-blue-500/15 text-blue-400'
                        : 'border-slate-700/50 opacity-70'
                    }`}
                  >
                    Ollama / لوکال (۱۰۰٪ آفلاین)
                  </button>
                  <button
                    onClick={() => updateSettings({ llmProvider: 'gemini' })}
                    className={`p-2.5 rounded-xl border text-center font-semibold ${
                      settings.llmProvider === 'gemini'
                        ? 'border-blue-500 bg-blue-500/15 text-blue-400'
                        : 'border-slate-700/50 opacity-70'
                    }`}
                  >
                    Gemini API (ابری)
                  </button>
                </div>
              </div>

              {settings.llmProvider === 'ollama' ? (
                <div className="space-y-3 p-3 rounded-xl bg-slate-500/10">
                  <div>
                    <label className="block mb-1 opacity-80">آدرس سرور لوکال (Ollama / LM Studio)</label>
                    <div className="flex gap-2">
                      <input
                        dir="ltr"
                        value={settings.ollamaBaseUrl}
                        onChange={(e) => updateSettings({ ollamaBaseUrl: e.target.value })}
                        className={`flex-1 px-3 py-1.5 rounded-lg border outline-none ${
                          isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                        }`}
                      />
                      <button
                        onClick={() => void probeOllama()}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 text-white flex items-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        بررسی
                      </button>
                    </div>
                    {ollamaProbeMsg && <div className="text-[11px] mt-1 text-blue-400">{ollamaProbeMsg}</div>}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block mb-1 opacity-80">نوع API</label>
                      <select
                        value={settings.ollamaApiStyle}
                        onChange={(e) =>
                          updateSettings({ ollamaApiStyle: e.target.value as 'ollama' | 'openai' })
                        }
                        className={`w-full px-2.5 py-1.5 rounded-lg border ${
                          isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                        }`}
                      >
                        <option value="ollama">Ollama Native (/api/chat)</option>
                        <option value="openai">OpenAI Compatible (/v1)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block mb-1 opacity-80">نام مدل</label>
                      {ollamaModels.length > 0 ? (
                        <select
                          value={settings.ollamaModel}
                          onChange={(e) => updateSettings({ ollamaModel: e.target.value })}
                          className={`w-full px-2.5 py-1.5 rounded-lg border ${
                            isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                          }`}
                        >
                          {ollamaModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          dir="ltr"
                          value={settings.ollamaModel}
                          onChange={(e) => updateSettings({ ollamaModel: e.target.value })}
                          className={`w-full px-2.5 py-1.5 rounded-lg border ${
                            isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                          }`}
                        />
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 p-3 rounded-xl bg-slate-500/10">
                  <div>
                    <label className="block mb-1 opacity-80">کلید Gemini API</label>
                    <input
                      dir="ltr"
                      type="password"
                      value={settings.geminiApiKey}
                      onChange={(e) => updateSettings({ geminiApiKey: e.target.value })}
                      placeholder="AIza..."
                      className={`w-full px-3 py-1.5 rounded-lg border outline-none ${
                        isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block mb-1 opacity-80">مدل Gemini</label>
                    <select
                      value={settings.geminiModel}
                      onChange={(e) => updateSettings({ geminiModel: e.target.value })}
                      className={`w-full px-2.5 py-1.5 rounded-lg border ${
                        isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                      }`}
                    >
                      <option value="gemini-2.5-flash">gemini-2.5-flash (سریع و اقتصادی)</option>
                      <option value="gemini-2.5-pro">gemini-2.5-pro (تحلیل عمیق)</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Minutes output language */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-semibold">زبان خروجی صورت‌جلسه</label>
                  <select
                    value={settings.minutesOutputLang}
                    onChange={(e) =>
                      updateSettings({ minutesOutputLang: e.target.value as AppSettings['minutesOutputLang'] })
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg border ${
                      isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                    }`}
                  >
                    <option value="fa">فارسی (با حفظ اصطلاحات انگلیسی)</option>
                    <option value="en">انگلیسی</option>
                    <option value="auto">مطابق زبان غالب جلسه</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-semibold">دقت دیکودر ASR (Beam)</label>
                  <select
                    value={settings.asrBeamWidth}
                    onChange={(e) => updateSettings({ asrBeamWidth: Number(e.target.value) })}
                    className={`w-full px-2.5 py-1.5 rounded-lg border ${
                      isDark ? 'bg-slate-950 border-slate-700' : 'bg-white border-slate-300'
                    }`}
                  >
                    <option value={1}>Beam = 1 (بسیار سریع - پیشنهادی WASM)</option>
                    <option value={4}>Beam = 4 (دقت حداکثری)</option>
                  </select>
                </div>
              </div>

              {/* Acoustic toggles */}
              <div className="space-y-2 pt-2 border-t border-slate-800/40">
                <label className="flex items-center justify-between cursor-pointer">
                  <span>فیلتر حذف نشت صدای اسپیکر به میکروفون (Crosstalk Gate)</span>
                  <input
                    type="checkbox"
                    checked={settings.enableCrosstalkGate}
                    onChange={(e) => updateSettings({ enableCrosstalkGate: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>تشخیص خودکار هم‌پوشانی چند گوینده تک‌کانال (Overlap Warning)</span>
                  <input
                    type="checkbox"
                    checked={settings.enableOverlapDetection}
                    onChange={(e) => updateSettings({ enableOverlapDetection: e.target.checked })}
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
