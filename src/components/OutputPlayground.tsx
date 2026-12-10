import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Coins,
  Copy,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Mic,
  Music,
  Play,
  ShieldCheck,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  CONDITIONING_MODE_LABELS,
  RegenSignalModal,
  TruthScratchpadPanel,
  type TruthActionRequest,
} from './TruthScratchpadPanel';
import type {
  DualScriptPair,
  KeyframePair,
  ProjectCredits,
  ProjectOutputs,
  StageCreditKey,
  TruthCandidate,
  VideoConditioningMode,
  VideoPromptItem,
} from '../types';

export type TabKey =
  | 'script'
  | 'plates'
  | 'keyframes'
  | 'video'
  | 'soundstage'
  | 'costs'
  | 'truth';


interface CreditBadgeInputProps {
  value: number;
  onChange: (next: number) => void;
  label?: string;
  compact?: boolean;
}

const CreditBadgeInput: React.FC<CreditBadgeInputProps> = ({
  value,
  onChange,
  label,
  compact = false,
}) => {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = Math.max(0, Math.round(Number(draft) || 0));
    setDraft(String(parsed));
    if (parsed !== value) {
      onChange(parsed);
    }
  };

  return (
    <label
      className={`inline-flex items-center gap-1 rounded-lg border border-[#E1D9EC] bg-white font-mono text-[#1E1E1E] shadow-sm ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
      }`}
      onClick={(e) => e.stopPropagation()}
      title="Edit credits used"
    >
      <Coins className={`${compact ? 'h-2.5 w-2.5' : 'h-3 w-3'} text-[#D4AF37]`} />
      {label && <span className="text-[#2D2D30]/70">{label}</span>}
      <input
        type="number"
        min={0}
        step={1}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
        className={`bg-transparent text-right font-semibold text-[#1E1E1E] focus:outline-none ${
          compact ? 'w-10 text-[10px]' : 'w-12 text-[11px]'
        }`}
      />
      <span className="text-[#2D2D30]/60">cr</span>
    </label>
  );
};

const STUDIO_MODELS = [
  'Veo 3.1 - Lite',
  'Veo 3.1 - Fast',
  'Veo 3.1 - Quality',
  'Omni 1.1 Flash',
  'Omni 1.1 Flash (360p)',
  'Nano Banana Pro',
  'Imagen 3',
  'Fish Audio s2.1-pro-free',
  'Kokoro / Gemini TTS',
  'LLM / Script',
];

function inferDefaultModelForKey(genKey: string): string {
  if (genKey.startsWith('plate:') || genKey.startsWith('kf:')) return 'Nano Banana Pro';
  if (genKey.startsWith('audio:')) return 'Fish Audio s2.1-pro-free';
  if (genKey.startsWith('script:')) return 'LLM / Script';
  return 'Omni 1.1 Flash';
}

interface GenerationCostControlProps {
  genKey: string;
  stageKey: StageCreditKey;
  prefix: string;
  defaultModel?: string;
  credits: ProjectCredits;
  onUpdateCredits?: (credits: ProjectCredits) => Promise<void> | void;
}

const GenerationCostControl: React.FC<GenerationCostControlProps> = ({
  genKey,
  stageKey,
  prefix,
  defaultModel,
  credits,
  onUpdateCredits,
}) => {
  const entry = credits.details?.[genKey] ?? {
    unitCost: credits.generations[genKey] ?? 0,
    regens: 0,
    model: defaultModel || inferDefaultModelForKey(genKey),
  };
  const currentModel = entry.model || defaultModel || inferDefaultModelForKey(genKey);
  const [unitDraft, setUnitDraft] = useState(String(entry.unitCost));

  useEffect(() => {
    setUnitDraft(String(entry.unitCost));
  }, [entry.unitCost]);

  const applyChange = (nextUnit: number, nextRegens: number, nextModel = currentModel) => {
    const cleanUnit = Math.max(0, Math.round(nextUnit));
    const cleanRegens = Math.max(0, Math.round(nextRegens));
    const totalForItem = cleanUnit * (1 + cleanRegens);

    const nextDetails = {
      ...(credits.details || {}),
      [genKey]: { unitCost: cleanUnit, regens: cleanRegens, model: nextModel },
    };
    const nextGenerations = {
      ...credits.generations,
      [genKey]: totalForItem,
    };
    const stageSum = Object.entries(nextGenerations)
      .filter(([k]) => k.startsWith(prefix))
      .reduce((acc, [, v]) => acc + v, 0);

    void onUpdateCredits?.({
      stages: { ...credits.stages, [stageKey]: stageSum },
      generations: nextGenerations,
      details: nextDetails,
    });
  };

  const commitUnit = () => {
    const parsed = Math.max(0, Math.round(Number(unitDraft) || 0));
    setUnitDraft(String(parsed));
    if (parsed !== entry.unitCost) {
      applyChange(parsed, entry.regens, currentModel);
    }
  };

  const totalCost = entry.unitCost * (1 + entry.regens);
  const wasteCost = entry.unitCost * entry.regens;
  const modelOptions = STUDIO_MODELS.includes(currentModel)
    ? STUDIO_MODELS
    : [currentModel, ...STUDIO_MODELS];

  return (
    <div
      className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[#E1D9EC] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#1E1E1E] shadow-sm"
      onClick={(e) => e.stopPropagation()}
    >
      <select
        value={currentModel}
        onChange={(e) => applyChange(entry.unitCost, entry.regens, e.target.value)}
        title="Model used for this generation"
        className="max-w-[125px] truncate rounded bg-[#F7F6FA] px-1 py-0.2 font-mono text-[9px] font-semibold text-[#2D2D30] focus:outline-none"
      >
        {modelOptions.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>

      <span className="text-[#E1D9EC]">|</span>

      <Coins className="h-2.5 w-2.5 text-[#D4AF37]" />
      <input
        type="number"
        min={0}
        step={1}
        value={unitDraft}
        onChange={(e) => setUnitDraft(e.target.value)}
        onBlur={commitUnit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitUnit();
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
        title="Unit cost per generation (credits)"
        className="w-8 bg-transparent text-right font-semibold text-[#1E1E1E] focus:outline-none"
      />
      <span className="text-[#2D2D30]/60">cr</span>

      <span className="mx-0.5 text-[#E1D9EC]">|</span>

      <button
        type="button"
        onClick={() => applyChange(entry.unitCost, Math.max(0, entry.regens - 1), currentModel)}
        disabled={entry.regens <= 0}
        className="rounded px-1 text-[#2D2D30] hover:bg-[#F7F6FA] disabled:opacity-30"
        title="Decrease regenerations"
      >
        -
      </button>
      <span
        className={`font-semibold ${entry.regens > 0 ? 'text-amber-700' : 'text-[#2D2D30]/75'}`}
        title="Number of re-generations (retries)"
      >
        {entry.regens}r
      </span>
      <button
        type="button"
        onClick={() => applyChange(entry.unitCost, entry.regens + 1, currentModel)}
        className="rounded px-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
        title="Record a re-generation"
      >
        +
      </button>

      {entry.regens > 0 && (
        <span
          className="rounded bg-amber-100 px-1 py-0.2 text-[9px] font-semibold text-amber-900"
          title={`Total: ${totalCost} cr (${wasteCost} cr waste)`}
        >
          ={totalCost}cr ({wasteCost}w)
        </span>
      )}
    </div>
  );
};

interface OutputPlaygroundProps {
  outputs: ProjectOutputs | null;
  loading: boolean;
  activeTab?: TabKey;
  onTabChange?: (tab: TabKey) => void;
  onUpdateCredits?: (credits: ProjectCredits) => Promise<void> | void;
  onTruthAction?: (action: TruthActionRequest) => Promise<void> | void;
}

interface LightboxItem {
  url: string;
  label: string;
}

function formatSpeakerHeader(speaker: string | undefined, fallback: string): string {
  if (!speaker) return fallback;
  const tagMatch = speaker.match(/@voice_[a-z0-9_]+/i);
  if (tagMatch) return `${fallback} (${tagMatch[0]})`;
  const cleaned = speaker.replace(/:$/, '').trim();
  return cleaned ? `${fallback} (${cleaned})` : fallback;
}

function renderInlineMd(text: string): React.ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((p, i) => {
    if (p.startsWith('`') && p.endsWith('`') && p.length >= 2) {
      return (
        <code key={i} className="rounded bg-white/10 px-1 py-0.5 font-mono text-[11px] text-[#FFD700]">
          {p.slice(1, -1)}
        </code>
      );
    }
    if (p.startsWith('**') && p.endsWith('**') && p.length >= 4) {
      return <strong key={i} className="font-semibold text-white">{p.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

const MarkdownScrollView: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre key={`code_${i}`} className="my-2 overflow-x-auto rounded-lg border border-white/10 bg-black/50 p-3 font-mono text-[11px] leading-relaxed text-emerald-200">
          {codeLines.join('\n')}
        </pre>
      );
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\s*\|[\s:-]+\|/.test(lines[i + 1])) {
      const headers = line.split('|').slice(1, -1).map((c) => c.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim()));
        i += 1;
      }
      blocks.push(
        <div key={`tbl_${i}`} className="my-2 overflow-x-auto rounded-lg border border-white/15">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-white/10 text-[#FFD700]">
              <tr>{headers.map((h, hi) => <th key={hi} className="px-2.5 py-1.5 font-semibold">{renderInlineMd(h)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, ci) => <td key={ci} className="px-2.5 py-1.5 text-white/85">{renderInlineMd(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    if (/^###\s+/.test(line)) {
      blocks.push(<h3 key={`h3_${i}`} className="mt-3 mb-1 text-xs font-bold text-[#FFD700]">{renderInlineMd(line.replace(/^###\s+/, ''))}</h3>);
    } else if (/^##\s+/.test(line)) {
      blocks.push(<h2 key={`h2_${i}`} className="mt-4 mb-1.5 border-b border-white/15 pb-1 text-sm font-bold text-white">{renderInlineMd(line.replace(/^##\s+/, ''))}</h2>);
    } else if (/^#\s+/.test(line)) {
      blocks.push(<h1 key={`h1_${i}`} className="mt-2 mb-2 text-base font-bold text-[#FFD700]">{renderInlineMd(line.replace(/^#\s+/, ''))}</h1>);
    } else if (/^---+$/.test(line.trim())) {
      blocks.push(<hr key={`hr_${i}`} className="my-3 border-white/15" />);
    } else if (/^>\s*/.test(line)) {
      blocks.push(<blockquote key={`bq_${i}`} className="my-1 border-l-2 border-[#FFD700]/70 pl-3 text-xs italic text-white/80">{renderInlineMd(line.replace(/^>\s*/, ''))}</blockquote>);
    } else if (/^\s*[-*]\s+/.test(line)) {
      blocks.push(<div key={`li_${i}`} className="ml-3 flex gap-1.5 text-xs leading-relaxed text-white/90"><span className="text-[#FFD700]">•</span><span>{renderInlineMd(line.replace(/^\s*[-*]\s+/, ''))}</span></div>);
    } else if (line.trim() === '') {
      blocks.push(<div key={`sp_${i}`} className="h-1.5" />);
    } else {
      blocks.push(<p key={`p_${i}`} className="text-xs leading-relaxed text-white/90">{renderInlineMd(line)}</p>);
    }
    i += 1;
  }

  return (
    <div className="max-h-96 overflow-y-auto pr-2 space-y-0.5">
      {blocks}
    </div>
  );
};

interface AudioRecordModalProps {
  open: boolean;
  project: string;
  shotId: string;
  initialLanguage: string;
  pairedScript?: DualScriptPair;
  dbPromptsByLang?: Record<string, string>;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

const AudioRecordModal: React.FC<AudioRecordModalProps> = ({
  open,
  project,
  shotId,
  initialLanguage,
  pairedScript,
  dbPromptsByLang,
  onClose,
  onSaved,
}) => {
  const [language, setLanguage] = useState(initialLanguage || 'en');
  const [customLang, setCustomLang] = useState('');
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [freshPairedScript, setFreshPairedScript] = useState<DualScriptPair | undefined>(pairedScript);
  const [freshByLang, setFreshByLang] = useState<Record<string, Record<string, { dialogue?: string; tone?: string; visual?: string }>> | undefined>(undefined);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const dbLanguages = Array.from(
    new Set(
      Object.keys(dbPromptsByLang || {})
        .map((l) => l.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  const availableLanguages =
    dbLanguages.length > 0 ? dbLanguages : [(initialLanguage || 'en').trim().toLowerCase()];

  useEffect(() => {
    const initLang = (initialLanguage || 'en').trim().toLowerCase();
    setLanguage(availableLanguages.includes(initLang) ? initLang : availableLanguages[0]);
    setAudioBlob(null);
    setPreviewUrl(null);
    setElapsedSec(0);
    setError(null);
    setFreshPairedScript(pairedScript);
    if (open && project && shotId) {
      fetch(`/api/project/outputs?project=${encodeURIComponent(project)}&fresh=1`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: ProjectOutputs | null) => {
          const found = data?.scripts?.pairedShots?.find((p) => p.shotId === shotId);
          if (found) setFreshPairedScript(found);
          if (data?.scripts?.byLang) setFreshByLang(data.scripts.byLang);
        })
        .catch(() => {});
    }
  }, [open, project, shotId, initialLanguage, pairedScript]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [previewUrl]);

  if (!open) return null;

  const activeLang = (language === 'custom' ? customLang : language).trim().toLowerCase() || 'en';
  const livePair = freshPairedScript || pairedScript;
  const langShot = freshByLang?.[activeLang]?.[shotId];
  const scriptObj = langShot || (activeLang.startsWith('ar') ? livePair?.ar : activeLang.startsWith('en') ? livePair?.en : undefined);
  const dbPrompt = dbPromptsByLang?.[activeLang] || (activeLang.startsWith('ar') ? dbPromptsByLang?.ar : dbPromptsByLang?.en);
  const displayScriptText = scriptObj?.dialogue || dbPrompt || '';
  const fallbackEn = livePair?.en?.dialogue || dbPromptsByLang?.en;
  const fallbackAr = livePair?.ar?.dialogue || dbPromptsByLang?.ar;

  const startRecording = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const mr = new MediaRecorder(stream);
      recorderRef.current = mr;
      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        setAudioBlob(blob);
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
      };
      mr.start(100);
      setRecording(true);
      setElapsedSec(0);
      const startedAt = Date.now();
      timerRef.current = setInterval(() => {
        setElapsedSec((Date.now() - startedAt) / 1000);
      }, 100);
    } catch (err) {
      setError(`Microphone access failed: ${(err as Error).message}`);
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const handleSave = async () => {
    if (!audioBlob) return;
    setSaving(true);
    setError(null);
    try {
      const buf = await audioBlob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const audioBase64 = btoa(binary);
      const res = await fetch(
        `/api/project/audio/record?project=${encodeURIComponent(project)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project,
            shotId,
            language: activeLang,
            audioBase64,
            mimeType: audioBlob.type || 'audio/webm',
            prompt: displayScriptText,
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to save recording');
      await onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={() => {
        if (!recording) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#E1D9EC] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between bg-[#2D2D30] px-5 py-3 text-white">
          <div className="flex items-center gap-2">
            <Mic className="h-4 w-4 text-[#FFD700]" />
            <h3 className="font-mono text-xs font-bold">
              Voice Recording Booth — {shotId}
            </h3>
            {pairedScript?.duration && (
              <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-[#FFD700]">
                Target: {pairedScript.duration}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={recording}
            onClick={onClose}
            className="text-white/60 hover:text-white disabled:opacity-30"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Language Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-semibold text-[#2D2D30]/70">
              Language:
            </span>
            {availableLanguages.map((lang) => (
              <button
                key={lang}
                type="button"
                disabled={recording}
                onClick={() => setLanguage(lang)}
                className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold uppercase transition ${
                  language === lang
                    ? 'bg-[#2D2D30] text-[#FFD700]'
                    : 'border border-[#E1D9EC] bg-[#F7F6FA] text-[#2D2D30] hover:bg-[#E1D9EC]/50'
                }`}
              >
                {lang}
              </button>
            ))}
          </div>

          {/* Teleprompter Script Board */}
          <div className="rounded-xl border border-[#2D2D30]/20 bg-[#1E1E1E] p-5 text-white">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-[#FFD700]">
              <span>Teleprompter Script Board ({activeLang.toUpperCase()})</span>
              {(scriptObj?.tone || pairedScript?.en?.tone) && (
                <span className="rounded bg-white/10 px-2 py-0.5 text-white/85">
                  Tone: {scriptObj?.tone || pairedScript?.en?.tone}
                </span>
              )}
            </div>

            {displayScriptText ? (
              <p
                dir={activeLang.startsWith('ar') ? 'rtl' : 'ltr'}
                className="text-lg font-medium leading-relaxed text-white"
              >
                {displayScriptText}
              </p>
            ) : (
              <div className="space-y-2">
                {fallbackEn && (
                  <p className="text-base font-medium leading-relaxed text-white">
                    <span className="mr-2 font-mono text-xs text-[#FFD700]">EN:</span>
                    {fallbackEn}
                  </p>
                )}
                {fallbackAr && (
                  <p dir="rtl" className="text-base font-medium leading-relaxed text-white/90">
                    <span className="ml-2 font-mono text-xs text-[#FFD700]">AR:</span>
                    {fallbackAr}
                  </p>
                )}
                {!fallbackEn && !fallbackAr && (
                  <p className="text-xs text-white/60">
                    No script or TTS prompt found in <code>movie_memory.db</code> for {shotId}. Record freely!
                  </p>
                )}
              </div>
            )}

            {(scriptObj?.visual || pairedScript?.en?.visual) && (
              <p className="mt-3 border-t border-white/10 pt-2 text-[11px] text-white/65">
                <strong>Visual:</strong> {scriptObj?.visual || pairedScript?.en?.visual}
              </p>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}

          {/* Mic Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-3">
            <div className="flex items-center gap-3">
              {!recording ? (
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700"
                >
                  <Mic className="h-4 w-4" />
                  {audioBlob ? 'Re-Record' : 'Start Recording'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#2D2D30] px-4 py-2 text-xs font-bold text-[#FFD700] hover:bg-[#1E1E1E]"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop ({elapsedSec.toFixed(1)}s)
                </button>
              )}

              {recording && (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-rose-600">
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-600" />
                  REC {elapsedSec.toFixed(1)}s
                </span>
              )}
            </div>

            {previewUrl && !recording && (
              <audio src={previewUrl} controls className="h-9 flex-1 min-w-[200px]" />
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={recording}
              onClick={onClose}
              className="rounded-lg border border-[#E1D9EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#2D2D30] hover:bg-[#F7F6FA] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!audioBlob || recording || saving}
              onClick={() => void handleSave()}
              className="rounded-lg bg-[#2D2D30] px-4 py-1.5 text-xs font-bold text-[#FFD700] hover:bg-[#1E1E1E] disabled:opacity-40"
            >
              {saving ? 'Saving & Locking...' : `Save & Lock (${activeLang.toUpperCase()})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const OutputPlayground: React.FC<OutputPlaygroundProps> = ({
  outputs,
  loading,
  activeTab: controlledTab,
  onTabChange,
  onUpdateCredits,
  onTruthAction,
}) => {
  const [internalTab, setInternalTab] = useState<TabKey>('script');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (tab: TabKey) => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };

  const [openDocName, setOpenDocName] = useState<string | null>(null);
  const [regenTarget, setRegenTarget] = useState<{ itemId: string; label: string } | null>(null);
  const [recordTarget, setRecordTarget] = useState<{ shotId: string; language: string } | null>(null);
  const [activeAudioLang, setActiveAudioLang] = useState<Record<string, string>>({});
  const [rawScriptMode, setRawScriptMode] = useState(false);
  const [expandedKfPrompts, setExpandedKfPrompts] = useState<Record<string, boolean>>({});
  const [activeKfTakeIdx, setActiveKfTakeIdx] = useState<Record<string, number>>({});
  const [docRenderMode, setDocRenderMode] = useState<'rendered' | 'raw'>('rendered');
  const [ledgerMediaFilter, setLedgerMediaFilter] = useState<'all' | 'Image' | 'Video' | 'Audio' | 'Script'>('all');
  const [selectedProvider, setSelectedProvider] = useState<string>('all');
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [videoVariantMode, setVideoVariantMode] = useState<Record<string, 'omni' | 'veo'>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxGallery, setLightboxGallery] = useState<LightboxItem[]>([]);

  const copyText = async (id: string, text: string) => {
    const syncFallbackCopy = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    };

    let copied = false;
    if (window.isSecureContext && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = syncFallbackCopy();
      }
    } else {
      copied = syncFallbackCopy();
    }
    if (copied) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    }
  };

  // Reset open drawers when project changes
  useEffect(() => {
    setOpenDocName(null);
    setLightboxIndex(null);
  }, [outputs?.project]);

  // Keyboard navigation for lightbox modal
  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight' && lightboxGallery.length > 1) {
        setLightboxIndex((idx) => (idx === null ? null : (idx + 1) % lightboxGallery.length));
      } else if (e.key === 'ArrowLeft' && lightboxGallery.length > 1) {
        setLightboxIndex((idx) =>
          idx === null ? null : (idx - 1 + lightboxGallery.length) % lightboxGallery.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIndex, lightboxGallery.length]);

  const plateGallery = useMemo<LightboxItem[]>(
    () => (outputs?.plates || []).map((p) => ({ url: p.url, label: `${p.name} (${p.relPath})` })),
    [outputs?.plates]
  );

  const keyframeGallery = useMemo<LightboxItem[]>(() => {
    const items: LightboxItem[] = [];
    for (const kf of outputs?.keyframes || []) {
      if (kf.frame0) items.push({ url: kf.frame0.url, label: `${kf.shotId} — Frame 0 (Start)` });
      if (kf.frameN) items.push({ url: kf.frameN.url, label: `${kf.shotId} — Frame N (End)` });
    }
    return items;
  }, [outputs?.keyframes]);

  const openLightbox = (gallery: LightboxItem[], targetUrl: string) => {
    const idx = gallery.findIndex((g) => g.url === targetUrl);
    setLightboxGallery(gallery);
    setLightboxIndex(idx >= 0 ? idx : 0);
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-[#E1D9EC] bg-white p-8 text-center text-sm text-[#2D2D30]/70">
        Loading project outputs...
      </div>
    );
  }

  if (!outputs) {
    return (
      <div className="rounded-2xl border border-[#E1D9EC] bg-white p-8 text-center text-sm text-[#2D2D30]/70">
        Select a project in the header to inspect its scripts, plates, keyframes, video prompts, and soundstage.
      </div>
    );
  }

  const artLocksDoc = outputs.promptFiles.find((p) => p.name.includes('01_art_director'));
  const docOptions: { name: string; content: string }[] = [
    ...(outputs.seriesBible ? [{ name: 'SERIES_BIBLE.md', content: outputs.seriesBible }] : []),
    ...outputs.promptFiles,
  ];
  const activeDoc = docOptions.find((d) => d.name === openDocName);

  const renderedKeyframeCount = outputs.keyframes.filter((k) => k.frame0 || k.frameN).length;

  const tabs: { key: TabKey; label: string; icon: React.ReactNode; badge?: string | number }[] = [
    {
      key: 'script',
      label: 'Script & Dual-Audio Sync',
      icon: <BookOpen className="h-4 w-4" />,
      badge: outputs.scripts.pairedShots.length,
    },
    {
      key: 'plates',
      label: 'Stage 2 Asset Plates',
      icon: <Layers className="h-4 w-4" />,
      badge: outputs.plates.length,
    },
    {
      key: 'keyframes',
      label: 'Stage 3 Keyframes',
      icon: <ImageIcon className="h-4 w-4" />,
      badge:
        renderedKeyframeCount > 0
          ? `${renderedKeyframeCount}/${outputs.keyframes.length}`
          : outputs.keyframes.length,
    },
    {
      key: 'video',
      label: 'Stage 4 Video Prompts',
      icon: <Film className="h-4 w-4" />,
      badge: outputs.videoPrompts.length,
    },
    {
      key: 'soundstage',
      label: 'Stage 5 Soundstage',
      icon: <Music className="h-4 w-4" />,
      badge: outputs.soundstage.cues.length,
    },
    {
      key: 'costs',
      label: 'Cost Breakdown',
      icon: <Coins className="h-4 w-4" />,
      badge: `${Object.values(outputs.credits?.stages || {}).reduce((a, b) => a + b, 0)} cr`,
    },
    {
      key: 'truth',
      label: 'Signals & Approvals',
      icon: <ShieldCheck className="h-4 w-4" />,
      badge:
        (outputs.truth?.pendingSignals || []).filter((s) => s.status === 'open').length > 0
          ? `${(outputs.truth?.pendingSignals || []).filter((s) => s.status === 'open').length} sig`
          : 'DB',
    },
  ];

  const toggleKfPrompt = (key: string) => {
    setExpandedKfPrompts((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const buildVideoFlowPayload = (vp: VideoPromptItem, activeCand?: TruthCandidate) =>
    JSON.stringify(
      {
        type: 'video',
        model: activeCand?.model || vp.model,
        duration: vp.flowDuration ?? 8,
        ...(vp.resolution ? { resolution: vp.resolution } : {}),
        ...(vp.firstFrame ? { first_frame: vp.firstFrame } : {}),
        ...(vp.lastFrame ? { last_frame: vp.lastFrame } : {}),
        ...(vp.referenceImages?.length ? { reference_images: vp.referenceImages } : {}),
        ...(vp.onScreenText !== undefined ? { on_screen_text: vp.onScreenText } : {}),
        prompt: activeCand?.prompt || vp.flowPrompt || vp.fullPrompt,
      },
      null,
      2
    );

  const buildKeyframeFlowPayload = (
    kf: KeyframePair,
    frame: '0' | 'N',
    activeCand?: TruthCandidate
  ) => {
    const prompt =
      activeCand?.prompt ||
      (frame === '0'
        ? kf.frame0FlowPrompt || kf.frame0Prompt || ''
        : kf.frameNFlowPrompt || kf.frameNPrompt || '');
    const refs = frame === '0' ? kf.frame0Refs : kf.frameNRefs;
    return JSON.stringify(
      {
        type: 'image',
        ...(refs?.length ? { reference_images: refs } : {}),
        prompt,
      },
      null,
      2
    );
  };

  const activeLightboxItem =
    lightboxIndex !== null ? lightboxGallery[lightboxIndex] || null : null;

  return (
    <div className="space-y-4">
      {/* Separate Card: Series Bible & Prompt Docs */}
      {docOptions.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-[#E1D9EC] bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F7F6FA] px-5 py-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#2D2D30]" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#1E1E1E]">
                Series Bible &amp; Prompt Docs
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {outputs.seriesBible && (
                <button
                  type="button"
                  onClick={() =>
                    setOpenDocName((curr) =>
                      curr === 'SERIES_BIBLE.md' ? null : 'SERIES_BIBLE.md'
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    openDocName === 'SERIES_BIBLE.md'
                      ? 'border-[#2D2D30] bg-[#2D2D30] text-[#FFD700]'
                      : 'border-[#E1D9EC] bg-white text-[#2D2D30] hover:bg-[#E1D9EC]/40'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  SERIES_BIBLE.md
                </button>
              )}
              {outputs.promptFiles.length > 0 && (
                <select
                  value={openDocName && openDocName !== 'SERIES_BIBLE.md' ? openDocName : ''}
                  onChange={(e) => setOpenDocName(e.target.value || null)}
                  aria-label="Inspect prompt markdown file"
                  className="rounded-xl border border-[#E1D9EC] bg-white px-2.5 py-2 font-mono text-[11px] font-semibold text-[#2D2D30] focus:border-[#2D2D30] focus:outline-none"
                >
                  <option value="">Prompt Docs ({outputs.promptFiles.length})...</option>
                  {outputs.promptFiles.map((pf) => (
                    <option key={pf.name} value={pf.name}>
                      prompts/{pf.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {activeDoc && (
            <div className="border-t border-[#E1D9EC] bg-[#1E1E1E] p-5 text-[#F7F6FA]">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-[#FFD700]">
                  {activeDoc.name}
                </span>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-white/15 bg-white/5 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDocRenderMode('rendered')}
                      className={`rounded px-2 py-0.5 font-semibold ${
                        docRenderMode === 'rendered'
                          ? 'bg-[#FFD700] text-[#1E1E1E]'
                          : 'text-white/75 hover:text-white'
                      }`}
                    >
                      Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocRenderMode('raw')}
                      className={`rounded px-2 py-0.5 font-semibold ${
                        docRenderMode === 'raw'
                          ? 'bg-[#FFD700] text-[#1E1E1E]'
                          : 'text-white/75 hover:text-white'
                      }`}
                    >
                      Raw
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(`doc_${activeDoc.name}`, activeDoc.content)}
                    className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] text-white hover:bg-white/20"
                  >
                    {copiedId === `doc_${activeDoc.name}` ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpenDocName(null)}
                    className="text-white/60 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {docRenderMode === 'rendered' ? (
                <MarkdownScrollView content={activeDoc.content} />
              ) : (
                <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-white/90">
                  {activeDoc.content}
                </pre>
              )}
            </div>
          )}
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-[#E1D9EC] bg-white shadow-sm">
        {/* Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E1D9EC] bg-[#F7F6FA] px-5 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                    active
                      ? 'bg-[#2D2D30] text-white shadow-sm'
                      : 'border border-[#E1D9EC] bg-white text-[#2D2D30]/75 hover:text-[#1E1E1E]'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                        active ? 'bg-[#FFD700] text-[#1E1E1E]' : 'bg-[#E1D9EC] text-[#2D2D30]'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

      {/* Tab Content */}
      <div className="p-5">
        {/* TAB 1: Script & Dual-Audio Sync */}
        {activeTab === 'script' && (
          <div className="space-y-3">
            {(outputs.scripts.englishRaw || outputs.scripts.arabicRaw) && (
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#2D2D30]/70">
                  {outputs.scripts.pairedShots.length} synchronized units
                </span>
                <button
                  type="button"
                  onClick={() => setRawScriptMode((m) => !m)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E1D9EC] bg-[#F7F6FA] px-2.5 py-1 text-xs font-medium text-[#2D2D30] hover:bg-[#E1D9EC]/40"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {rawScriptMode ? 'Structured Sync Cards' : 'View Raw Scripts'}
                </button>
              </div>
            )}

            {rawScriptMode ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4">
                  <div className="mb-2 font-mono text-xs font-semibold text-[#2D2D30]">
                    English Script
                  </div>
                  <pre className="max-h-[540px] overflow-y-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-[#1E1E1E]">
                    {outputs.scripts.englishRaw || 'No English script found.'}
                  </pre>
                </div>
                <div className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4" dir="rtl">
                  <div className="mb-2 font-mono text-xs font-semibold text-[#2D2D30]">
                    النسخة العربية
                  </div>
                  <pre className="max-h-[540px] overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[#1E1E1E]">
                    {outputs.scripts.arabicRaw || 'No Arabic script found.'}
                  </pre>
                </div>
              </div>
            ) : outputs.scripts.pairedShots.length === 0 ? (
              <p className="text-sm text-[#2D2D30]/70">No paired script shots found in scripts/.</p>
            ) : (
              outputs.scripts.pairedShots.map((pair) => (
                <div
                  key={pair.shotId}
                  className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4 transition hover:border-[#2D2D30]/40"
                >
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-[#2D2D30] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#FFD700]">
                        {pair.shotId}
                      </span>
                      <span className="text-xs font-semibold text-[#1E1E1E]">{pair.sceneTitle}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full border border-[#E1D9EC] bg-white px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#2D2D30]">
                        Duration: {pair.duration}
                      </span>
                      {outputs.credits && (
                        <GenerationCostControl
                          genKey={`script:${pair.shotId}`}
                          stageKey="stage1Script"
                          prefix="script:"
                          credits={outputs.credits}
                          onUpdateCredits={onUpdateCredits}
                        />
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {/* English */}
                    <div className="rounded-lg border border-[#E1D9EC] bg-white p-3">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#2D2D30]/70">
                        <span>{formatSpeakerHeader(pair.en?.speaker, 'ENGLISH')}</span>
                        <span className="font-mono">
                          Spoken: {pair.en?.spokenDuration || '—'}
                        </span>
                      </div>
                      {pair.en?.visual && (
                        <p className="mb-2 whitespace-pre-line text-xs text-[#2D2D30]/80">
                          {pair.en.visual}
                        </p>
                      )}
                      {pair.en?.tone && (
                        <p className="mb-1.5 font-mono text-[10px] text-[#2D2D30]/60">
                          {pair.en.tone}
                        </p>
                      )}
                      <p className="whitespace-pre-line rounded-md bg-[#F7F6FA] px-2.5 py-2 text-sm font-medium text-[#1E1E1E]">
                        {pair.en?.dialogue ? `“${pair.en.dialogue}”` : '—'}
                      </p>
                    </div>

                    {/* Arabic */}
                    <div className="rounded-lg border border-[#E1D9EC] bg-white p-3" dir="rtl">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#2D2D30]/70">
                        <span>{formatSpeakerHeader(pair.ar?.speaker, 'العربية')}</span>
                        <span className="font-mono" dir="ltr">
                          Spoken: {pair.ar?.spokenDuration || '—'}
                        </span>
                      </div>
                      {pair.ar?.visual && (
                        <p className="mb-2 whitespace-pre-line text-xs text-[#2D2D30]/80">
                          {pair.ar.visual}
                        </p>
                      )}
                      {pair.ar?.tone && (
                        <p className="mb-1.5 text-[10px] text-[#2D2D30]/60">{pair.ar.tone}</p>
                      )}
                      <p className="whitespace-pre-line rounded-md bg-[#F7F6FA] px-2.5 py-2 text-sm font-medium text-[#1E1E1E]">
                        {pair.ar?.dialogue ? `«${pair.ar.dialogue}»` : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: Stage 2 Asset Plates */}
        {activeTab === 'plates' && (
          <div className="space-y-4">
            {outputs.plates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E1D9EC] bg-[#F7F6FA] p-8 text-center text-xs text-[#2D2D30]/70">
                No Stage 2 asset plates rendered in <code className="font-mono">assets/</code> or{' '}
                <code className="font-mono">assets/plates/</code> yet.
                {artLocksDoc && ' Open prompts/01_art_director_asset_locks.md below to render them at 0 credits.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {(() => {
                  // Group multiple takes of the same plate/prop into ONE card defaulting to the winning take
                  const grouped = new Map<
                    string,
                    { itemId: string; primary: (typeof outputs.plates)[number]; takes: typeof outputs.plates }
                  >();
                  for (const plate of outputs.plates) {
                    const slug = plate.name
                      .replace(/\.[^.]+$/, '')
                      .replace(/(?:__|_)((?:take|opt|v)\d+)$/i, '')
                      .toLowerCase()
                      .replace(/[^a-z0-9_]+/g, '_');
                    const itemId = slug.startsWith('prop_') ? `prop:${slug}` : `asset:${slug}`;
                    const existing = grouped.get(itemId);
                    if (!existing) {
                      grouped.set(itemId, { itemId, primary: plate, takes: [plate] });
                    } else {
                      existing.takes.push(plate);
                    }
                  }

                  return Array.from(grouped.values()).map(({ itemId, primary, takes }) => {
                    const truthItem = outputs.truth?.items[itemId];
                    const cands = truthItem?.candidates || [];
                    const defaultLockedIdx = Math.max(
                      0,
                      cands.findIndex((c) => c.localUri === truthItem?.approvedUri) !== -1
                        ? cands.findIndex((c) => c.localUri === truthItem?.approvedUri)
                        : cands.length - 1
                    );
                    const activeIdx = Math.min(
                      cands.length > 0 ? cands.length - 1 : 0,
                      Math.max(0, activeKfTakeIdx[itemId] ?? defaultLockedIdx)
                    );
                    const activeCand = cands[activeIdx];
                    const displayUrl = activeCand?.mediaUrl || primary.url;
                    const displayName = activeCand
                      ? activeCand.localUri.split('/').pop() || primary.name
                      : primary.name;
                    const usedModel = activeCand?.model || 'nano-banana-pro';
                    const assetId = truthItem?.title || itemId.replace(/^(asset|prop):/, '');
                    const isLocked =
                      truthItem?.status === 'locked' &&
                      (!activeCand || truthItem.approvedUri === activeCand.localUri);
                    const isAccepted =
                      truthItem?.status === 'approved' || truthItem?.status === 'locked';

                    return (
                      <div
                        key={itemId}
                        className="group flex flex-col overflow-hidden rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] text-left transition hover:border-[#2D2D30] hover:shadow-md"
                      >
                        <div className="relative bg-white">
                          <button
                            type="button"
                            onClick={() => openLightbox(plateGallery, displayUrl)}
                            className="aspect-square w-full overflow-hidden bg-white"
                          >
                            <img
                              src={displayUrl}
                              alt={displayName}
                              className="h-full w-full object-contain p-2 transition group-hover:scale-105"
                            />
                          </button>
                          {cands.length > 1 && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveKfTakeIdx((prev) => ({
                                    ...prev,
                                    [itemId]: (activeIdx - 1 + cands.length) % cands.length,
                                  }))
                                }
                                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-1 text-white hover:bg-black/85"
                                title="Previous take"
                              >
                                <ChevronLeft className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveKfTakeIdx((prev) => ({
                                    ...prev,
                                    [itemId]: (activeIdx + 1) % cands.length,
                                  }))
                                }
                                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-1 text-white hover:bg-black/85"
                                title="Next take"
                              >
                                <ChevronRight className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </div>

                        <div className="space-y-2 border-t border-[#E1D9EC] px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate font-mono text-xs font-semibold text-[#1E1E1E]">
                                {displayName}
                              </p>
                              <p className="truncate text-[10px] text-[#2D2D30]/60">
                                {activeCand?.localUri || primary.relPath}
                              </p>
                            </div>
                            <span
                              className="shrink-0 rounded border border-[#E1D9EC] bg-white px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#2D2D30]/80"
                              title="Model used for this generation"
                            >
                              {usedModel}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px]">
                            <div className="flex items-center gap-2">
                              <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-semibold text-[#1E1E1E]">
                                <input
                                  type="checkbox"
                                  checked={isAccepted}
                                  onChange={(e) => {
                                    void onTruthAction?.({
                                      type: 'update_asset',
                                      itemId,
                                      assetId,
                                      status: e.target.checked ? 'approved' : 'rejected',
                                      mediaUri: activeCand?.localUri || primary.relPath,
                                    });
                                  }}
                                  className="h-3.5 w-3.5 rounded border-[#2D2D30]/30 accent-emerald-600"
                                />
                                <span>{isAccepted ? 'Approved' : 'Rejected'}</span>
                              </label>
                              <button
                                type="button"
                                onClick={() =>
                                  void onTruthAction?.({
                                    type: 'update_asset',
                                    itemId,
                                    assetId,
                                    status: 'locked',
                                    mediaUri: activeCand?.localUri || primary.relPath,
                                  })
                                }
                                className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                  isLocked
                                    ? 'bg-[#2D2D30] text-[#FFD700]'
                                    : 'border border-[#E1D9EC] bg-white text-[#2D2D30] hover:bg-[#E1D9EC]/50'
                                }`}
                                title="Lock this take in movie_memory.db"
                              >
                                {isLocked ? '🔒 Locked' : 'Lock'}
                              </button>
                              {onTruthAction && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRegenTarget({
                                      itemId,
                                      label: displayName,
                                    })
                                  }
                                  className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-900 hover:bg-amber-100"
                                  title="Queue regenerate signal in movie_memory.db signals table"
                                >
                                  ↻ Regen
                                </button>
                              )}
                            </div>

                            {cands.length > 1 && (
                              <div className="flex flex-wrap gap-1">
                                {cands.map((cand, idx) => (
                                  <button
                                    key={cand.id}
                                    type="button"
                                    onClick={() =>
                                      setActiveKfTakeIdx((prev) => ({
                                        ...prev,
                                        [itemId]: idx,
                                      }))
                                    }
                                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                      idx === activeIdx
                                        ? 'bg-[#2D2D30] text-white'
                                        : 'border border-[#E1D9EC] bg-white text-[#2D2D30]/75 hover:bg-[#E1D9EC]/40'
                                    }`}
                                  >
                                    {cand.label || `T${idx + 1}`}
                                  </button>
                                ))}
                              </div>
                            )}
                            {takes.length > 1 && cands.length <= 1 && (
                              <span className="font-mono text-[9px] text-[#2D2D30]/60">
                                {takes.length} takes
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}

            {artLocksDoc && (
              <div className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-[#1E1E1E]">
                    Art Director Locks ({artLocksDoc.name})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenDocName((curr) =>
                        curr === artLocksDoc.name ? null : artLocksDoc.name
                      )
                    }
                    className="rounded-lg border border-[#E1D9EC] bg-white px-2.5 py-1 text-xs font-semibold text-[#2D2D30] hover:bg-[#E1D9EC]/40"
                  >
                    {openDocName === artLocksDoc.name ? 'Hide in Drawer' : 'Open Full Spec'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Stage 3 Keyframes (Frame 0 -> Frame N) */}
        {activeTab === 'keyframes' && (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {(() => {
              const keyframeShots = outputs.keyframes.filter((kf) => {
                const vidTruth = outputs.truth?.items[`video:${kf.shotId}`];
                const condMode: VideoConditioningMode =
                  vidTruth?.conditioningMode ||
                  outputs.videoPrompts.find((v) => v.shotId === kf.shotId)?.conditioningMode ||
                  'start_end_frames';
                const f0Truth = outputs.truth?.items[`kf:${kf.shotId}:F0`];
                const fnTruth = outputs.truth?.items[`kf:${kf.shotId}:FN`];
                const hasF0 = Boolean(kf.frame0 || kf.frame0Prompt || kf.frame0FlowPrompt || (f0Truth?.candidates?.length ?? 0) > 0);
                const hasFN = Boolean(kf.frameN || kf.frameNPrompt || kf.frameNFlowPrompt || (fnTruth?.candidates?.length ?? 0) > 0);
                return condMode !== 'reference_images' && (hasF0 || hasFN);
              });
              if (keyframeShots.length === 0) {
                return (
                  <div className="col-span-full rounded-xl border border-dashed border-[#E1D9EC] bg-[#F7F6FA] p-8 text-center text-xs text-[#2D2D30]/70">
                    No keyframe images or prompts found for this project.
                  </div>
                );
              }
              return keyframeShots.map((kf) => {
                const sbKey = `${kf.shotId}_sb`;
                const vidTruth = outputs.truth?.items[`video:${kf.shotId}`];
                const condMode: VideoConditioningMode =
                  vidTruth?.conditioningMode ||
                  outputs.videoPrompts.find((v) => v.shotId === kf.shotId)?.conditioningMode ||
                  'start_end_frames';
                const f0Truth = outputs.truth?.items[`kf:${kf.shotId}:F0`];
                const fnTruth = outputs.truth?.items[`kf:${kf.shotId}:FN`];
                const slots = (
                  [
                    {
                      side: '0' as const,
                      label: 'Frame 0 (Start)',
                      media: kf.frame0,
                      flowPrompt: kf.frame0FlowPrompt,
                      fullPrompt: kf.frame0Prompt,
                      refs: kf.frame0Refs,
                      truth: f0Truth,
                    },
                    {
                      side: 'N' as const,
                      label: 'Frame N (End)',
                      media: kf.frameN,
                      flowPrompt: kf.frameNFlowPrompt,
                      fullPrompt: kf.frameNPrompt,
                      refs: kf.frameNRefs,
                      truth: fnTruth,
                    },
                  ] as const
                ).filter((slot) =>
                  Boolean(
                    slot.media ||
                      slot.flowPrompt ||
                      slot.fullPrompt ||
                      (slot.truth?.candidates?.length ?? 0) > 0
                  )
                );

                return (
                  <div
                    key={kf.shotId}
                    className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-[#2D2D30] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#FFD700]">
                          {kf.shotId}
                        </span>
                        {kf.duration && (
                          <span className="rounded-full border border-[#E1D9EC] bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-[#2D2D30]">
                            {kf.duration}
                          </span>
                        )}
                        <span className="rounded-full bg-[#E1D9EC]/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#2D2D30]">
                          {CONDITIONING_MODE_LABELS[condMode]}
                        </span>
                      </div>
                    </div>

                    <div className={`grid grid-cols-1 gap-3 ${slots.length > 1 ? 'sm:grid-cols-2' : ''}`}>
                      {slots.map((slot) => {
                        const expandKey = `${kf.shotId}_F${slot.side}`;
                        const isExpanded = Boolean(expandedKfPrompts[expandKey]);
                        const copyBtnId = `kf_copy_${expandKey}`;
                        const jsonBtnId = `kf_json_${expandKey}`;
                        const kfTruth = slot.truth;
                        const cands = kfTruth?.candidates || [];
                        const defaultLockedIdx = Math.max(
                          0,
                          cands.findIndex((c) => c.approvalStatus === 'locked') !== -1
                            ? cands.findIndex((c) => c.approvalStatus === 'locked')
                            : cands.length - 1
                        );
                        const activeIdx = Math.min(
                          cands.length > 0 ? cands.length - 1 : 0,
                          Math.max(0, activeKfTakeIdx[expandKey] ?? defaultLockedIdx)
                        );
                        const activeCand = cands[activeIdx];
                        const hasAnyPrompt = Boolean(
                          activeCand?.prompt || slot.flowPrompt || slot.fullPrompt
                        );
                        const copyTarget =
                          activeCand?.prompt || slot.flowPrompt || slot.fullPrompt || '';
                        const displayMediaUrl = activeCand?.mediaUrl || slot.media?.url;
                        const usedModel = activeCand?.model || 'nano-banana-pro';
                        const isActiveLocked =
                          Boolean(activeCand) &&
                          (activeCand.approvalStatus === 'locked' ||
                            (!cands.some((c) => c.approvalStatus === 'locked') &&
                              activeIdx === cands.length - 1 &&
                              activeCand.approvalStatus !== 'rejected'));
                        const isActiveAccepted =
                          Boolean(activeCand) &&
                          (activeCand.approvalStatus === 'approved' ||
                            activeCand.approvalStatus === 'locked' ||
                            isActiveLocked);

                        return (
                          <div
                            key={slot.side}
                            className="flex flex-col overflow-hidden rounded-lg border border-[#E1D9EC] bg-white"
                          >
                            <div className="flex items-center justify-between gap-1 bg-[#E1D9EC]/40 px-2.5 py-1.5 font-mono text-[10px] font-semibold text-[#2D2D30]">
                              <span>{slot.label}</span>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="rounded border border-[#E1D9EC] bg-white px-1.5 py-0.5 text-[9px] font-medium text-[#2D2D30]/80"
                                  title="Model used for this generation"
                                >
                                  {usedModel}
                                </span>
                                {onTruthAction && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRegenTarget({
                                        itemId: `kf:${kf.shotId}:F${slot.side}`,
                                        label: `${kf.shotId} ${slot.label}`,
                                      })
                                    }
                                    className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-900 hover:bg-amber-100"
                                    title="Queue regenerate signal with optional instructions"
                                  >
                                    ↻ Regen
                                  </button>
                                )}
                                {hasAnyPrompt && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void copyText(
                                        jsonBtnId,
                                        buildKeyframeFlowPayload(kf, slot.side, activeCand)
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded bg-white/80 px-1.5 py-0.5 text-[9px] text-[#2D2D30] hover:bg-white"
                                    title="Copy image prompt JSON"
                                  >
                                    {copiedId === jsonBtnId ? (
                                      <>
                                        <Check className="h-2.5 w-2.5 text-emerald-600" /> JSON
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-2.5 w-2.5" /> Prompt JSON
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>

                            {displayMediaUrl && (
                              <div className="relative bg-black/5">
                                <button
                                  type="button"
                                  onClick={() => openLightbox(keyframeGallery, displayMediaUrl)}
                                  className="block w-full"
                                >
                                  <img
                                    src={displayMediaUrl}
                                    alt={`${kf.shotId} ${slot.label} ${activeCand?.label || ''}`}
                                    className="aspect-video w-full object-cover transition hover:opacity-95"
                                  />
                                </button>
                                {cands.length > 1 && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActiveKfTakeIdx((prev) => ({
                                          ...prev,
                                          [expandKey]: (activeIdx - 1 + cands.length) % cands.length,
                                        }))
                                      }
                                      className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-1 text-white hover:bg-black/85"
                                      title="Previous take"
                                    >
                                      <ChevronLeft className="h-4 w-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActiveKfTakeIdx((prev) => ({
                                          ...prev,
                                          [expandKey]: (activeIdx + 1) % cands.length,
                                        }))
                                      }
                                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-1 text-white hover:bg-black/85"
                                      title="Next take"
                                    >
                                      <ChevronRight className="h-4 w-4" />
                                    </button>
                                  </>
                                )}
                              </div>
                            )}

                            {activeCand && (
                              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E1D9EC] bg-[#F7F6FA] px-2.5 py-1.5 text-[10px]">
                                <div className="flex items-center gap-2">
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-semibold text-[#1E1E1E]">
                                    <input
                                      type="checkbox"
                                      checked={isActiveAccepted}
                                      onChange={(e) => {
                                        if (activeCand.dbId) {
                                          void onTruthAction?.({
                                            type: 'update_image_shot',
                                            id: activeCand.dbId,
                                            status: e.target.checked ? 'approved' : 'rejected',
                                          });
                                        }
                                      }}
                                      className="h-3.5 w-3.5 rounded border-[#2D2D30]/30 accent-emerald-600"
                                    />
                                    <span>{isActiveAccepted ? 'Approved' : 'Rejected'}</span>
                                  </label>
                                  {activeCand.dbId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onTruthAction?.({
                                          type: 'update_image_shot',
                                          id: activeCand.dbId!,
                                          status: 'locked',
                                        })
                                      }
                                      className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                        isActiveLocked
                                          ? 'bg-[#2D2D30] text-[#FFD700]'
                                          : 'border border-[#E1D9EC] bg-white text-[#2D2D30] hover:bg-[#E1D9EC]/50'
                                      }`}
                                      title="Lock this take (only one take can be locked per frame)"
                                    >
                                      {isActiveLocked ? '🔒 Locked' : 'Lock'}
                                    </button>
                                  )}
                                </div>

                                {cands.length > 1 ? (
                                  <div className="flex items-center gap-1">
                                    {cands.map((cand, idx) => (
                                      <button
                                        key={cand.id}
                                        type="button"
                                        onClick={() =>
                                          setActiveKfTakeIdx((prev) => ({
                                            ...prev,
                                            [expandKey]: idx,
                                          }))
                                        }
                                        className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                          idx === activeIdx
                                            ? 'bg-[#2D2D30] text-white'
                                            : 'border border-[#E1D9EC] bg-white text-[#2D2D30]/75 hover:bg-[#E1D9EC]/40'
                                        }`}
                                      >
                                        {cand.approvalStatus === 'locked' ? '🔒 ' : ''}
                                        {cand.label || `T${idx + 1}`}
                                      </button>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="font-mono text-[9px] text-[#2D2D30]/60">
                                    {activeCand.label || 'Take 1'}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Keyframe Prompt Surface */}
                            {hasAnyPrompt && (
                              <div className="flex-1 space-y-2 border-t border-[#E1D9EC] p-2.5">
                                {slot.refs && slot.refs.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {slot.refs.map((r) => (
                                      <span
                                        key={r}
                                        className="rounded bg-[#E1D9EC]/60 px-1.5 py-0.5 font-mono text-[9px] text-[#2D2D30]"
                                      >
                                        {r}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {slot.flowPrompt ? (
                                  <p className="line-clamp-3 font-mono text-[10px] leading-relaxed text-[#1E1E1E]">
                                    {slot.flowPrompt}
                                  </p>
                                ) : (
                                  <p className="line-clamp-3 font-mono text-[10px] leading-relaxed text-[#2D2D30]/80">
                                    {slot.fullPrompt}
                                  </p>
                                )}

                                <div className="flex items-center justify-between gap-2 pt-0.5">
                                  {slot.fullPrompt && (
                                    <button
                                      type="button"
                                      onClick={() => toggleKfPrompt(expandKey)}
                                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#2D2D30]/75 hover:text-[#1E1E1E]"
                                    >
                                      {isExpanded ? (
                                        <>
                                          <ChevronUp className="h-3 w-3" /> Hide Full Spec
                                        </>
                                      ) : (
                                        <>
                                          <ChevronDown className="h-3 w-3" /> Full Prompt
                                        </>
                                      )}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void copyText(copyBtnId, copyTarget)}
                                    className="ml-auto inline-flex items-center gap-1 rounded border border-[#E1D9EC] px-1.5 py-0.5 text-[10px] font-medium text-[#2D2D30] hover:bg-[#F7F6FA]"
                                  >
                                    {copiedId === copyBtnId ? (
                                      <>
                                        <Check className="h-2.5 w-2.5 text-emerald-600" /> Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-2.5 w-2.5" /> Copy
                                      </>
                                    )}
                                  </button>
                                </div>

                                {isExpanded && (activeCand?.prompt || slot.fullPrompt) && (
                                  <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-[#1E1E1E] p-2.5 font-mono text-[10px] leading-relaxed text-[#F7F6FA]">
                                    {activeCand?.prompt || slot.fullPrompt}
                                  </pre>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {kf.storyboardPrompt && (
                      <div className="mt-3 rounded-lg border border-[#E1D9EC] bg-white p-2.5">
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => toggleKfPrompt(sbKey)}
                            className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-[#2D2D30]"
                          >
                            {expandedKfPrompts[sbKey] ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                            Quick-Batch Storyboard Still Prompt
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyText(sbKey, kf.storyboardPrompt!)}
                            className="inline-flex items-center gap-1 text-[10px] text-[#2D2D30]/70 hover:text-[#1E1E1E]"
                          >
                            {copiedId === sbKey ? (
                              <Check className="h-2.5 w-2.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-2.5 w-2.5" />
                            )}
                            Copy
                          </button>
                        </div>
                        {expandedKfPrompts[sbKey] && (
                          <p className="mt-2 font-mono text-[10px] leading-relaxed text-[#1E1E1E]">
                            {kf.storyboardPrompt}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        )}

        {/* TAB 4: Stage 4 Video Prompts */}
        {activeTab === 'video' && (
          <div className="space-y-4">
            {outputs.videoPrompts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E1D9EC] bg-[#F7F6FA] p-8 text-center text-xs text-[#2D2D30]/70">
                No video prompts parsed from <code className="font-mono">prompts/04_cinematographer_video_prompts.md</code>.
              </div>
            ) : (
              outputs.videoPrompts.map((vp) => {
                const variant = videoVariantMode[vp.shotId] || 'omni';
                const vidTruthId = `video:${vp.shotId}`;
                const vidTruth = outputs.truth?.items[vidTruthId];
                const cands = vidTruth?.candidates || [];
                const defaultLockedIdx = Math.max(
                  0,
                  cands.findIndex((c) => c.approvalStatus === 'locked') !== -1
                    ? cands.findIndex((c) => c.approvalStatus === 'locked')
                    : cands.length - 1
                );
                const activeIdx = Math.min(
                  cands.length > 0 ? cands.length - 1 : 0,
                  Math.max(0, activeKfTakeIdx[vidTruthId] ?? defaultLockedIdx)
                );
                const activeCand = cands[activeIdx];
                const flowPayload = buildVideoFlowPayload(vp, activeCand);
                const leftPromptText =
                  activeCand?.prompt ||
                  (variant === 'veo' && vp.veoPrompt ? vp.veoPrompt : vp.fullPrompt);

                return (
                  <div
                    key={vp.shotId}
                    className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4"
                  >
                    {(() => {
                      const usedModel = activeCand?.model || vp.model;
                      const isActiveLocked =
                        Boolean(activeCand) &&
                        (activeCand.approvalStatus === 'locked' ||
                          (!cands.some((c) => c.approvalStatus === 'locked') &&
                            activeIdx === cands.length - 1 &&
                            activeCand.approvalStatus !== 'rejected'));
                      const isActiveAccepted =
                        Boolean(activeCand) &&
                        (activeCand.approvalStatus === 'approved' ||
                          activeCand.approvalStatus === 'locked' ||
                          isActiveLocked);
                      const displayVideoUrl = activeCand?.mediaUrl || vp.renderedVideo?.url;

                      return (
                        <>
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-[#2D2D30] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#FFD700]">
                                {vp.shotId}
                              </span>
                              <span
                                className="rounded-full bg-[#E1D9EC] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#1E1E1E]"
                                title="Model used for this generation"
                              >
                                {usedModel}
                              </span>
                              {vp.resolution && (
                                <span className="rounded-full border border-[#E1D9EC] bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#2D2D30]">
                                  {vp.resolution}
                                </span>
                              )}
                              <span className="rounded-full border border-[#E1D9EC] bg-white px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#2D2D30]">
                                {CONDITIONING_MODE_LABELS[
                                  vidTruth?.conditioningMode ||
                                    vp.conditioningMode ||
                                    'start_end_frames'
                                ]}
                              </span>
                              <span className="text-xs text-[#2D2D30]/75">{vp.duration}</span>
                              {vp.joinType && (
                                <span className="text-xs text-[#2D2D30]/60">• {vp.joinType}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {onTruthAction && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRegenTarget({
                                      itemId: vidTruthId,
                                      label: vp.shotId,
                                    })
                                  }
                                  className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-mono text-xs font-semibold text-amber-900 hover:bg-amber-100"
                                  title="Queue regenerate signal in movie_memory.db signals table"
                                >
                                  ↻ Regen
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void copyText(vp.shotId, flowPayload)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E1D9EC] bg-white px-2.5 py-1 text-xs font-medium text-[#2D2D30] hover:bg-[#E1D9EC]/40"
                              >
                                {copiedId === vp.shotId ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    Copied Prompt JSON
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    Copy Prompt JSON
                                  </>
                                )}
                              </button>
                            </div>
                          </div>

                          {displayVideoUrl && (
                            <div className="mb-3 overflow-hidden rounded-lg border border-[#E1D9EC] bg-white">
                              <div className="relative bg-black">
                                <video src={displayVideoUrl} controls className="max-h-64 w-full" />
                                {cands.length > 1 && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActiveKfTakeIdx((prev) => ({
                                          ...prev,
                                          [vidTruthId]: (activeIdx - 1 + cands.length) % cands.length,
                                        }))
                                      }
                                      className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-1 text-white hover:bg-black/85"
                                      title="Previous take"
                                    >
                                      <ChevronLeft className="h-4 w-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActiveKfTakeIdx((prev) => ({
                                          ...prev,
                                          [vidTruthId]: (activeIdx + 1) % cands.length,
                                        }))
                                      }
                                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-1 text-white hover:bg-black/85"
                                      title="Next take"
                                    >
                                      <ChevronRight className="h-4 w-4" />
                                    </button>
                                  </>
                                )}
                              </div>

                              {activeCand && (
                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E1D9EC] bg-[#F7F6FA] px-3 py-1.5 text-[10px]">
                                  <div className="flex items-center gap-2">
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-semibold text-[#1E1E1E]">
                                      <input
                                        type="checkbox"
                                        checked={isActiveAccepted}
                                        onChange={(e) => {
                                          if (activeCand.dbId) {
                                            void onTruthAction?.({
                                              type: 'update_video_shot',
                                              id: activeCand.dbId,
                                              status: e.target.checked ? 'approved' : 'rejected',
                                            });
                                          }
                                        }}
                                        className="h-3.5 w-3.5 rounded border-[#2D2D30]/30 accent-emerald-600"
                                      />
                                      <span>{isActiveAccepted ? 'Approved' : 'Rejected'}</span>
                                    </label>
                                    {activeCand.dbId && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void onTruthAction?.({
                                            type: 'update_video_shot',
                                            id: activeCand.dbId!,
                                            status: 'locked',
                                          })
                                        }
                                        className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                          isActiveLocked
                                            ? 'bg-[#2D2D30] text-[#FFD700]'
                                            : 'border border-[#E1D9EC] bg-white text-[#2D2D30] hover:bg-[#E1D9EC]/50'
                                        }`}
                                        title="Lock this video take (only one take can be locked per shot)"
                                      >
                                        {isActiveLocked ? '🔒 Locked' : 'Lock'}
                                      </button>
                                    )}
                                  </div>

                                  {cands.length > 1 ? (
                                    <div className="flex flex-wrap items-center gap-1">
                                      {cands.map((cand, idx) => (
                                        <button
                                          key={cand.id}
                                          type="button"
                                          onClick={() =>
                                            setActiveKfTakeIdx((prev) => ({
                                              ...prev,
                                              [vidTruthId]: idx,
                                            }))
                                          }
                                          className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                            idx === activeIdx
                                              ? 'bg-[#2D2D30] text-white'
                                              : 'border border-[#E1D9EC] bg-white text-[#2D2D30]/75 hover:bg-[#E1D9EC]/40'
                                          }`}
                                        >
                                          {cand.approvalStatus === 'locked' ? '🔒 ' : ''}
                                          {cand.label || `T${idx + 1}`}
                                        </button>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="font-mono text-[9px] text-[#2D2D30]/60">
                                      {activeCand.label || 'Take 1'}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}

                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      <div
                        className={`rounded-lg border border-[#E1D9EC] bg-white p-3 ${
                          vp.flowPrompt ? '' : 'lg:col-span-2'
                        }`}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] font-semibold uppercase text-[#2D2D30]/60">
                              {vp.veoPrompt
                                ? variant === 'veo'
                                  ? 'Google Veo 3.1 Prompt'
                                  : 'Gemini Omni 1.1 Flash Prompt'
                                : 'Full Technical Prompt'}
                            </span>
                            {vp.veoPrompt && (
                              <div className="inline-flex rounded border border-[#E1D9EC] bg-[#F7F6FA] p-0.5 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVideoVariantMode((prev) => ({
                                      ...prev,
                                      [vp.shotId]: 'omni',
                                    }))
                                  }
                                  className={`rounded px-1.5 py-0.5 font-semibold ${
                                    variant === 'omni'
                                      ? 'bg-[#2D2D30] text-white'
                                      : 'text-[#2D2D30]/70'
                                  }`}
                                >
                                  Omni
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVideoVariantMode((prev) => ({
                                      ...prev,
                                      [vp.shotId]: 'veo',
                                    }))
                                  }
                                  className={`rounded px-1.5 py-0.5 font-semibold ${
                                    variant === 'veo'
                                      ? 'bg-[#2D2D30] text-[#FFD700]'
                                      : 'text-[#2D2D30]/70'
                                  }`}
                                >
                                  Veo 3.1
                                </button>
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void copyText(`${vp.shotId}_full`, leftPromptText)}
                            className="inline-flex items-center gap-1 text-[10px] text-[#2D2D30]/70 hover:text-[#1E1E1E]"
                          >
                            {copiedId === `${vp.shotId}_full` ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            Copy
                          </button>
                        </div>
                        <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[#1E1E1E]">
                          {leftPromptText}
                        </pre>
                      </div>

                      {vp.flowPrompt && (
                        <div className="rounded-lg border border-[#E1D9EC] bg-[#1E1E1E] p-3 text-white">
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] font-semibold uppercase text-[#FFD700]">
                            <span>[FLOW COMPOSER PROMPT]</span>
                            <button
                              type="button"
                              onClick={() => void copyText(`${vp.shotId}_flow`, vp.flowPrompt)}
                              className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white hover:bg-white/20"
                            >
                              {copiedId === `${vp.shotId}_flow` ? (
                                <Check className="h-2.5 w-2.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-2.5 w-2.5" />
                              )}
                              Copy
                            </button>
                          </div>
                          <p className="max-h-44 overflow-y-auto font-mono text-[11px] leading-relaxed text-white/90">
                            {vp.flowPrompt}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 5: Stage 5 Soundstage */}
        {activeTab === 'soundstage' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4">
              <div className="flex items-center gap-2.5">
                <Volume2 className="h-5 w-5 text-[#2D2D30]" />
                <div>
                  <h4 className="text-xs font-semibold text-[#1E1E1E]">
                    4-Stem Acoustic Soundstage (DX • AMB • SFX • MX)
                  </h4>
                  <p className="text-[11px] text-[#2D2D30]/70">
                    {outputs.soundstage.audioFiles.length} rendered audio stems •{' '}
                    {outputs.soundstage.cues.length} shot cue rows
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {outputs.soundstage.rawMarkdown && (
                  <button
                    type="button"
                    onClick={() =>
                      setOpenDocName((curr) =>
                        curr === '05_soundstage_and_audio_cues.md'
                          ? null
                          : '05_soundstage_and_audio_cues.md'
                      )
                    }
                    className="rounded-lg border border-[#E1D9EC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#2D2D30] hover:bg-[#E1D9EC]/40"
                  >
                    Full Soundstage Spec
                  </button>
                )}

                {outputs.soundstage.assemblePayloads &&
                outputs.soundstage.assemblePayloads.length > 0 ? (
                  outputs.soundstage.assemblePayloads.map((ap, i) => (
                    <button
                      key={`${ap.label}_${i}`}
                      type="button"
                      onClick={() => void copyText(`assemble_${ap.label}`, ap.json)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2D2D30] px-3 py-1.5 text-xs font-semibold text-[#FFD700] hover:bg-[#1E1E1E]"
                    >
                      {copiedId === `assemble_${ap.label}` ? (
                        <>
                          <Check className="h-3.5 w-3.5" /> Copied {ap.label}
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" /> Copy {ap.label} JSON
                        </>
                      )}
                    </button>
                  ))
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        'flow_assemble',
                        JSON.stringify(
                          {
                            project: outputs.project,
                            loudness: -14,
                            duck_music: true,
                            music_volume: 0.25,
                            cues: outputs.soundstage.cues.length,
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#2D2D30] px-3 py-1.5 text-xs font-semibold text-[#FFD700]"
                  >
                    {copiedId === 'flow_assemble' ? (
                      <>
                        <Check className="h-3.5 w-3.5" /> Copied Assemble JSON
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" /> Copy Assemble JSON
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {(() => {
              const truthAudioMap = new Map(
                Object.values(outputs.truth?.items || {})
                  .filter((it) => it.category === 'audio' && it.shotId)
                  .map((it) => [it.shotId!, it])
              );
              const shotIds = Array.from(
                new Set([
                  ...outputs.soundstage.cues.map((c) => c.shotId),
                  ...outputs.scripts.pairedShots.map((p) => p.shotId),
                  ...Array.from(truthAudioMap.keys()),
                ])
              ).filter(Boolean);

              if (shotIds.length === 0 && outputs.soundstage.audioFiles.length === 0) {
                return (
                  <div className="rounded-xl border border-dashed border-[#E1D9EC] bg-[#F7F6FA] p-4 text-center text-xs text-[#2D2D30]/65">
                    No shots or audio stems found yet.
                  </div>
                );
              }

              return (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {shotIds.map((shotId) => {
                    const audItem = truthAudioMap.get(shotId);
                    const allCands = audItem?.candidates || [];
                    const langs = Array.from(
                      new Set([
                        'en',
                        'ar',
                        ...allCands.map((c) => (c.language || 'en').toLowerCase()),
                      ])
                    );
                    const selectedLang = activeAudioLang[shotId] || langs[0] || 'en';
                    const cands = allCands.filter(
                      (c) =>
                        (c.language || 'en').toLowerCase() === selectedLang &&
                        c.hasAudio !== false &&
                        Boolean(c.mediaUrl)
                    );
                    const takeKey = `${shotId}__${selectedLang}`;
                    const defaultLockedIdx = Math.max(
                      0,
                      cands.findIndex((c) => c.approvalStatus === 'locked') !== -1
                        ? cands.findIndex((c) => c.approvalStatus === 'locked')
                        : cands.length - 1
                    );
                    const activeIdx = Math.min(
                      cands.length > 0 ? cands.length - 1 : 0,
                      Math.max(0, activeKfTakeIdx[takeKey] ?? defaultLockedIdx)
                    );
                    const activeCand = cands[activeIdx];
                    const usedModel = activeCand?.model || 'fish-s2.1-pro-free';
                    const isActiveLocked =
                      Boolean(activeCand) &&
                      (activeCand.approvalStatus === 'locked' ||
                        (!cands.some((c) => c.approvalStatus === 'locked') &&
                          activeIdx === cands.length - 1 &&
                          activeCand.approvalStatus !== 'rejected'));
                    const isActiveAccepted =
                      Boolean(activeCand) &&
                      (activeCand.approvalStatus === 'approved' ||
                        activeCand.approvalStatus === 'locked' ||
                        isActiveLocked);

                    return (
                      <div
                        key={shotId}
                        className="flex flex-col justify-between gap-2 rounded-xl border border-[#E1D9EC] bg-white p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="rounded bg-[#2D2D30] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#FFD700]">
                            {shotId}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {activeCand && (
                              <span
                                className="rounded border border-[#E1D9EC] bg-[#F7F6FA] px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#2D2D30]/80"
                                title="Model or source used for this take"
                              >
                                {usedModel}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setRecordTarget({ shotId, language: selectedLang })
                              }
                              className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-rose-800 hover:bg-rose-100"
                              title="Record voice with teleprompter script board"
                            >
                              <Mic className="h-2.5 w-2.5" /> Record
                            </button>
                            {onTruthAction && audItem && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRegenTarget({
                                    itemId: audItem.id,
                                    label: `${shotId} (${selectedLang.toUpperCase()})`,
                                  })
                                }
                                className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-900 hover:bg-amber-100"
                                title="Queue regenerate signal in movie_memory.db signals table"
                              >
                                ↻ Regen
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Per-Language Pills */}
                        <div className="flex flex-wrap items-center gap-1">
                          {langs.map((lang) => {
                            const langHasLock = allCands.some(
                              (c) =>
                                (c.language || 'en').toLowerCase() === lang &&
                                c.hasAudio !== false &&
                                Boolean(c.mediaUrl) &&
                                c.approvalStatus === 'locked'
                            );
                            const langCount = allCands.filter(
                              (c) =>
                                (c.language || 'en').toLowerCase() === lang &&
                                c.hasAudio !== false &&
                                Boolean(c.mediaUrl)
                            ).length;
                            return (
                              <button
                                key={lang}
                                type="button"
                                onClick={() =>
                                  setActiveAudioLang((prev) => ({
                                    ...prev,
                                    [shotId]: lang,
                                  }))
                                }
                                className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase transition ${
                                  selectedLang === lang
                                    ? 'bg-[#2D2D30] text-[#FFD700]'
                                    : 'border border-[#E1D9EC] bg-[#F7F6FA] text-[#2D2D30]/75 hover:bg-[#E1D9EC]/50'
                                }`}
                              >
                                {langHasLock ? '🔒 ' : ''}
                                {lang}
                                {langCount > 0 ? ` (${langCount})` : ''}
                              </button>
                            );
                          })}
                        </div>

                        {activeCand?.mediaUrl ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              {cands.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveKfTakeIdx((prev) => ({
                                      ...prev,
                                      [takeKey]: (activeIdx - 1 + cands.length) % cands.length,
                                    }))
                                  }
                                  className="rounded border border-[#E1D9EC] p-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
                                  title="Previous take"
                                >
                                  <ChevronLeft className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <audio src={activeCand.mediaUrl} controls className="h-8 w-full" />
                              {cands.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveKfTakeIdx((prev) => ({
                                      ...prev,
                                      [takeKey]: (activeIdx + 1) % cands.length,
                                    }))
                                  }
                                  className="rounded border border-[#E1D9EC] p-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
                                  title="Next take"
                                >
                                  <ChevronRight className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <p className="truncate font-mono text-[9px] text-[#2D2D30]/60">
                                {activeCand.localUri}
                              </p>
                              {activeCand.prompt && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyText(`aud_${shotId}_${activeCand.id}`, activeCand.prompt!)
                                  }
                                  className="inline-flex shrink-0 items-center gap-1 rounded border border-[#E1D9EC] px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#2D2D30] hover:bg-[#F7F6FA]"
                                  title="Copy prompt for selected take"
                                >
                                  {copiedId === `aud_${shotId}_${activeCand.id}` ? (
                                    <>
                                      <Check className="h-2.5 w-2.5 text-emerald-600" /> Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-2.5 w-2.5" /> Copy Prompt
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                            {activeCand.prompt && (
                              <p className="line-clamp-2 rounded bg-[#F7F6FA] px-2 py-1 font-mono text-[9px] text-[#2D2D30]/80">
                                {activeCand.prompt}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="rounded-lg border border-dashed border-[#E1D9EC] bg-[#F7F6FA] px-3 py-3 text-center text-[11px] text-[#2D2D30]/60">
                            No {selectedLang.toUpperCase()} takes yet — click <strong>Record</strong> above.
                          </div>
                        )}

                        {activeCand && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E1D9EC] pt-2 text-[10px]">
                            <div className="flex items-center gap-2">
                              <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-semibold text-[#1E1E1E]">
                                <input
                                  type="checkbox"
                                  checked={isActiveAccepted}
                                  onChange={(e) => {
                                    if (activeCand.dbId) {
                                      void onTruthAction?.({
                                        type: 'update_audio_shot',
                                        id: activeCand.dbId,
                                        status: e.target.checked ? 'approved' : 'rejected',
                                      });
                                    }
                                  }}
                                  className="h-3.5 w-3.5 rounded border-[#2D2D30]/30 accent-emerald-600"
                                />
                                <span>{isActiveAccepted ? 'Approved' : 'Rejected'}</span>
                              </label>
                              {activeCand.dbId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onTruthAction?.({
                                      type: 'update_audio_shot',
                                      id: activeCand.dbId!,
                                      status: 'locked',
                                    })
                                  }
                                  className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                    isActiveLocked
                                      ? 'bg-[#2D2D30] text-[#FFD700]'
                                      : 'border border-[#E1D9EC] bg-white text-[#2D2D30] hover:bg-[#E1D9EC]/50'
                                  }`}
                                  title="Lock this audio take (one locked take per language)"
                                >
                                  {isActiveLocked ? '🔒 Locked' : 'Lock'}
                                </button>
                              )}
                            </div>

                            {cands.length > 1 ? (
                              <div className="flex flex-wrap gap-1">
                                {cands.map((cand, idx) => (
                                  <button
                                    key={cand.id}
                                    type="button"
                                    onClick={() =>
                                      setActiveKfTakeIdx((prev) => ({
                                        ...prev,
                                        [takeKey]: idx,
                                      }))
                                    }
                                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                      idx === activeIdx
                                        ? 'bg-[#2D2D30] text-white'
                                        : 'border border-[#E1D9EC] bg-white text-[#2D2D30]/75 hover:bg-[#E1D9EC]/40'
                                    }`}
                                  >
                                    {cand.approvalStatus === 'locked' ? '🔒 ' : ''}
                                    {cand.label || `T${idx + 1}`}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <span className="font-mono text-[9px] text-[#2D2D30]/60">
                                {activeCand.label || 'Take 1'}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Sound Effects & Music Stems (SFX / MX / AMB from movie_memory.db) */}
            {(() => {
              const sfxItems = Object.values(outputs.truth?.items || {})
                .filter((it) => it.id.startsWith('sfx:'))
                .sort((a, b) => a.id.localeCompare(b.id));
              if (sfxItems.length === 0) return null;

              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-[#2D2D30]">
                      Sound Effects &amp; Music (SFX / MX) — {sfxItems.length} Cues
                    </h4>
                    <span className="font-mono text-[10px] text-[#2D2D30]/60">
                      Loaded from movie_memory.db
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {sfxItems.map((sfxItem) => {
                      const cands = sfxItem.candidates.filter(
                        (c) => c.hasAudio !== false && Boolean(c.mediaUrl)
                      );
                      const takeKey = sfxItem.id;
                      const defaultLockedIdx = Math.max(
                        0,
                        cands.findIndex((c) => c.approvalStatus === 'locked') !== -1
                          ? cands.findIndex((c) => c.approvalStatus === 'locked')
                          : cands.length - 1
                      );
                      const activeIdx = Math.min(
                        cands.length > 0 ? cands.length - 1 : 0,
                        Math.max(0, activeKfTakeIdx[takeKey] ?? defaultLockedIdx)
                      );
                      const activeCand = cands[activeIdx];
                      const stemLabel = activeCand?.stemType || 'SFX';
                      const cueName = activeCand?.flowHandle || sfxItem.title.split('•')[1]?.trim() || sfxItem.shotId;
                      const usedModel = activeCand?.model || 'elevenlabs-sound-effects';
                      const isActiveLocked =
                        Boolean(activeCand) &&
                        (activeCand.approvalStatus === 'locked' ||
                          (!cands.some((c) => c.approvalStatus === 'locked') &&
                            activeIdx === cands.length - 1 &&
                            activeCand.approvalStatus !== 'rejected'));
                      const isActiveAccepted =
                        Boolean(activeCand) &&
                        (activeCand.approvalStatus === 'approved' ||
                          activeCand.approvalStatus === 'locked' ||
                          isActiveLocked);

                      return (
                        <div
                          key={sfxItem.id}
                          className="flex flex-col justify-between gap-2 rounded-xl border border-[#E1D9EC] bg-white p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-[#2D2D30] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FFD700]">
                                {sfxItem.shotId}
                              </span>
                              <span className="rounded bg-[#E1D9EC]/60 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#2D2D30]">
                                {stemLabel}
                              </span>
                              <span className="font-mono text-[10px] font-semibold text-[#2D2D30]">
                                {cueName}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {activeCand && (
                                <span
                                  className="rounded border border-[#E1D9EC] bg-[#F7F6FA] px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#2D2D30]/80"
                                  title="Model used for this stem"
                                >
                                  {usedModel}
                                </span>
                              )}
                              {onTruthAction && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRegenTarget({
                                      itemId: sfxItem.id,
                                      label: `${sfxItem.shotId} (${cueName})`,
                                    })
                                  }
                                  className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-900 hover:bg-amber-100"
                                  title="Queue regenerate signal in movie_memory.db signals table"
                                >
                                  ↻ Regen
                                </button>
                              )}
                            </div>
                          </div>

                          {activeCand?.mediaUrl ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1">
                                {cands.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActiveKfTakeIdx((prev) => ({
                                        ...prev,
                                        [takeKey]: (activeIdx - 1 + cands.length) % cands.length,
                                      }))
                                    }
                                    className="rounded border border-[#E1D9EC] p-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
                                    title="Previous take"
                                  >
                                    <ChevronLeft className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <audio src={activeCand.mediaUrl} controls className="h-8 w-full" />
                                {cands.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActiveKfTakeIdx((prev) => ({
                                        ...prev,
                                        [takeKey]: (activeIdx + 1) % cands.length,
                                      }))
                                    }
                                    className="rounded border border-[#E1D9EC] p-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
                                    title="Next take"
                                  >
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <p className="truncate font-mono text-[9px] text-[#2D2D30]/60">
                                  {activeCand.localUri}
                                </p>
                                {activeCand.prompt && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void copyText(`sfx_${sfxItem.id}_${activeCand.id}`, activeCand.prompt!)
                                    }
                                    className="inline-flex shrink-0 items-center gap-1 rounded border border-[#E1D9EC] px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#2D2D30] hover:bg-[#F7F6FA]"
                                    title="Copy SFX prompt"
                                  >
                                    {copiedId === `sfx_${sfxItem.id}_${activeCand.id}` ? (
                                      <>
                                        <Check className="h-2.5 w-2.5 text-emerald-600" /> Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-2.5 w-2.5" /> Copy Prompt
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                              {activeCand.prompt && (
                                <p className="line-clamp-2 rounded bg-[#F7F6FA] px-2 py-1 font-mono text-[9px] text-[#2D2D30]/80">
                                  {activeCand.prompt}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="rounded-lg border border-dashed border-[#E1D9EC] bg-[#F7F6FA] px-3 py-3 text-center text-[11px] text-[#2D2D30]/60">
                              No rendered {stemLabel} audio yet.
                            </div>
                          )}

                          {activeCand && (
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E1D9EC] pt-2 text-[10px]">
                              <div className="flex items-center gap-2">
                                <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-semibold text-[#1E1E1E]">
                                  <input
                                    type="checkbox"
                                    checked={isActiveAccepted}
                                    onChange={(e) => {
                                      if (activeCand.dbId) {
                                        void onTruthAction?.({
                                          type: 'update_audio_shot',
                                          id: activeCand.dbId,
                                          status: e.target.checked ? 'approved' : 'rejected',
                                        });
                                      }
                                    }}
                                    className="h-3.5 w-3.5 rounded border-[#2D2D30]/30 accent-emerald-600"
                                  />
                                  <span>{isActiveAccepted ? 'Approved' : 'Rejected'}</span>
                                </label>
                                {activeCand.dbId && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void onTruthAction?.({
                                        type: 'update_audio_shot',
                                        id: activeCand.dbId!,
                                        status: 'locked',
                                      })
                                    }
                                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                      isActiveLocked
                                        ? 'bg-[#2D2D30] text-[#FFD700]'
                                        : 'border border-[#E1D9EC] bg-white text-[#2D2D30] hover:bg-[#E1D9EC]/50'
                                    }`}
                                    title="Lock this SFX/MX take"
                                  >
                                    {isActiveLocked ? '🔒 Locked' : 'Lock'}
                                  </button>
                                )}
                              </div>

                              {cands.length > 1 ? (
                                <div className="flex flex-wrap gap-1">
                                  {cands.map((cand, idx) => (
                                    <button
                                      key={cand.id}
                                      type="button"
                                      onClick={() =>
                                        setActiveKfTakeIdx((prev) => ({
                                          ...prev,
                                          [takeKey]: idx,
                                        }))
                                      }
                                      className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                                        idx === activeIdx
                                          ? 'bg-[#2D2D30] text-white'
                                          : 'border border-[#E1D9EC] bg-white text-[#2D2D30]/75 hover:bg-[#E1D9EC]/40'
                                      }`}
                                    >
                                      {cand.approvalStatus === 'locked' ? '🔒 ' : ''}
                                      {cand.label || `T${idx + 1}`}
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <span className="font-mono text-[9px] text-[#2D2D30]/60">
                                  {activeCand.label || 'Take 1'}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            <div className="overflow-x-auto rounded-xl border border-[#E1D9EC]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#2D2D30] text-white">
                  <tr>
                    <th className="px-3 py-2 font-mono">Shot ID</th>
                    <th className="px-3 py-2 font-mono">TC</th>
                    <th className="px-3 py-2">DX (V.O.)</th>
                    <th className="px-3 py-2">AMB</th>
                    <th className="px-3 py-2">SFX</th>
                    <th className="px-3 py-2">MX</th>
                    <th className="px-3 py-2">Inline Video Tags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1D9EC] bg-white">
                  {outputs.soundstage.cues.map((cue) => (
                    <tr key={cue.shotId} className="align-top hover:bg-[#F7F6FA]">
                      <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-[#1E1E1E]">
                        <span>{cue.shotId}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[#2D2D30]/70">
                        {cue.globalTc}
                      </td>
                      <td className="px-3 py-2 text-[11px]">{cue.dx}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">{cue.amb}</td>
                      <td className="px-3 py-2 text-[11px]">{cue.sfx}</td>
                      <td className="px-3 py-2 text-[11px]">{cue.mx}</td>
                      <td className="px-3 py-2 font-mono text-[10px] text-[#2D2D30]/80">
                        {cue.inlineTags}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 6: Cost & Waste Breakdown */}
        {activeTab === 'costs' && outputs.credits && (() => {
          const details = outputs.credits.details || {};
          const providersList = outputs.credits.byProvider || [];
          const activeProviders =
            selectedProvider === 'all'
              ? providersList
              : providersList.filter((p) => p.provider === selectedProvider);

          const hasProviderRollups = providersList.length > 0;
          const allProvidersTotal = hasProviderRollups
            ? providersList.reduce((a, p) => a + p.total, 0)
            : Object.values(outputs.credits.stages).reduce((a, b) => a + b, 0);

          let totalCost = 0;
          let totalWaste = 0;
          let totalRegens = 0;
          let effectiveCost = 0;
          if (hasProviderRollups) {
            for (const p of activeProviders) {
              totalCost += p.total;
              totalWaste += p.wasted ?? 0;
              totalRegens += p.regens ?? 0;
              effectiveCost += p.effective ?? Math.max(0, p.total - (p.wasted ?? 0));
            }
          } else {
            for (const entry of Object.values(details)) {
              const eWaste = entry.wastedCredits ?? entry.unitCost * entry.regens;
              const eTotal = entry.totalCredits ?? entry.unitCost * (1 + entry.regens);
              totalWaste += eWaste;
              totalRegens += entry.regens;
              totalCost += eTotal;
            }
            effectiveCost = Math.max(0, totalCost - totalWaste);
          }
          const efficiency = totalCost > 0 ? Math.round((effectiveCost / totalCost) * 100) : 100;

          const mediaTypeForKey = (k: string): 'Image' | 'Video' | 'Audio' | 'Script' => {
            if (k.startsWith('plate:') || k.startsWith('kf:')) return 'Image';
            if (k.startsWith('audio:')) return 'Audio';
            if (k.startsWith('script:')) return 'Script';
            return 'Video';
          };

          const providerLabelMap = new Map<string, string>(
            providersList.map((p) => [p.provider, p.label])
          );
          const providerLabelFor = (prov?: string): string => {
            if (!prov) return 'Google Flow';
            return providerLabelMap.get(prov) || prov.replace(/_/g, ' ');
          };

          const providerModelRows = activeProviders.flatMap((p) =>
            (p.models || []).map((m) => ({
              provider: p.provider,
              providerLabel: p.label,
              unit: p.unit,
              mediaType: m.mediaType,
              model: m.model,
              count: m.count,
              regens: m.regens ?? 0,
              waste: m.wasted ?? 0,
              total: m.total,
            }))
          );

          const ledgerEntries = Object.entries(details)
            .filter(([k, entry]) => {
              if (ledgerMediaFilter !== 'all' && mediaTypeForKey(k) !== ledgerMediaFilter) return false;
              if (selectedProvider !== 'all' && (entry.provider || 'google_flow') !== selectedProvider) return false;
              return true;
            })
            .sort(([a], [b]) => mediaTypeForKey(a).localeCompare(mediaTypeForKey(b)) || a.localeCompare(b));

          const activeProviderLabel =
            selectedProvider === 'all'
              ? 'All Providers'
              : providerLabelFor(selectedProvider);

          return (
            <div className="space-y-6">
              {/* Summary KPIs */}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-xl border border-[#E1D9EC] bg-[#2D2D30] p-4 text-white">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                    Total Credits ({activeProviderLabel})
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-[#FFD700]">
                    {totalCost} cr
                  </div>
                </div>
                <div className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#2D2D30]/70">
                    Effective (1st-Try)
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-[#1E1E1E]">
                    {effectiveCost} cr
                  </div>
                </div>
                <div
                  className={`rounded-xl border p-4 ${
                    totalWaste > 0
                      ? 'border-amber-300 bg-amber-50'
                      : 'border-emerald-200 bg-emerald-50'
                  }`}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#2D2D30]/70">
                    Re-gen Waste ({totalRegens} regens)
                  </div>
                  <div
                    className={`mt-1 font-mono text-2xl font-bold ${
                      totalWaste > 0 ? 'text-amber-900' : 'text-emerald-800'
                    }`}
                  >
                    {totalWaste} cr
                  </div>
                </div>
                <div className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#2D2D30]/70">
                    Credit Efficiency
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-[#1E1E1E]">
                    {efficiency}%
                  </div>
                </div>
              </div>

              {/* Breakdown by Provider (Click row to filter models & shots) */}
              {providersList.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-[#E1D9EC]">
                  <div className="flex items-center justify-between border-b border-[#E1D9EC] bg-[#F7F6FA] px-4 py-2.5">
                    <span className="text-xs font-semibold text-[#1E1E1E]">
                      Cost Breakdown by Provider (from movie_memory.db — click a provider to filter)
                    </span>
                    {selectedProvider !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setSelectedProvider('all')}
                        className="rounded border border-[#E1D9EC] bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#2D2D30] hover:bg-[#E1D9EC]/40"
                      >
                        Show All Providers
                      </button>
                    )}
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#2D2D30] text-white">
                      <tr>
                        <th className="px-3 py-2">Provider</th>
                        <th className="px-3 py-2 font-mono text-right">Gens</th>
                        <th className="px-3 py-2 font-mono text-right">Regens</th>
                        <th className="px-3 py-2 font-mono text-right">1st-Try</th>
                        <th className="px-3 py-2 font-mono text-right">Waste</th>
                        <th className="px-3 py-2 font-mono text-right">Total</th>
                        <th className="px-3 py-2 font-mono text-right">Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E1D9EC] bg-white">
                      {providersList.map((prov) => {
                        const pEff = prov.effective ?? Math.max(0, prov.total - (prov.wasted ?? 0));
                        const pWaste = prov.wasted ?? 0;
                        const pShare = allProvidersTotal > 0 ? Math.round((prov.total / allProvidersTotal) * 100) : 0;
                        const isSelected = selectedProvider === prov.provider;
                        return (
                          <tr
                            key={prov.provider}
                            onClick={() =>
                              setSelectedProvider((cur) => (cur === prov.provider ? 'all' : prov.provider))
                            }
                            className={`cursor-pointer transition ${
                              isSelected ? 'bg-[#E1D9EC]/50' : 'hover:bg-[#F7F6FA]'
                            }`}
                          >
                            <td className="px-3 py-2 font-semibold text-[#1E1E1E]">
                              {prov.label}
                            </td>
                            <td className="px-3 py-2 font-mono text-right">{prov.count}</td>
                            <td className="px-3 py-2 font-mono text-right">{prov.regens ?? 0}</td>
                            <td className="px-3 py-2 font-mono text-right">{pEff} {prov.unit}</td>
                            <td
                              className={`px-3 py-2 font-mono text-right font-semibold ${
                                pWaste > 0 ? 'text-amber-700' : 'text-[#2D2D30]/50'
                              }`}
                            >
                              {pWaste} {prov.unit}
                            </td>
                            <td className="px-3 py-2 font-mono text-right font-bold text-[#1E1E1E]">
                              {prov.total} {prov.unit}
                            </td>
                            <td className="px-3 py-2 font-mono text-right text-[#2D2D30]/70">
                              {pShare}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Breakdown by Provider & Model */}
              <div className="overflow-hidden rounded-xl border border-[#E1D9EC]">
                <div className="border-b border-[#E1D9EC] bg-[#F7F6FA] px-4 py-2.5 text-xs font-semibold text-[#1E1E1E]">
                  Cost Breakdown by Provider &amp; Model ({activeProviderLabel})
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#2D2D30] text-white">
                    <tr>
                      <th className="px-3 py-2">Provider</th>
                      <th className="px-3 py-2">Media</th>
                      <th className="px-3 py-2">Model</th>
                      <th className="px-3 py-2 font-mono text-right">Gens</th>
                      <th className="px-3 py-2 font-mono text-right">Regens</th>
                      <th className="px-3 py-2 font-mono text-right">Waste</th>
                      <th className="px-3 py-2 font-mono text-right">Total</th>
                      <th className="px-3 py-2 font-mono text-right">Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E1D9EC] bg-white">
                    {providerModelRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-3 py-4 text-center text-[#2D2D30]/60">
                          No model generations recorded yet.
                        </td>
                      </tr>
                    ) : (
                      providerModelRows.map((row) => {
                        const share = totalCost > 0 ? Math.round((row.total / totalCost) * 100) : 0;
                        return (
                          <tr key={`${row.provider}_${row.mediaType}_${row.model}`} className="hover:bg-[#F7F6FA]">
                            <td className="px-3 py-2 font-semibold text-[#1E1E1E]">
                              {row.providerLabel}
                            </td>
                            <td className="px-3 py-2">
                              <span className="rounded bg-[#E1D9EC]/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1E1E1E]">
                                {row.mediaType}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-[#1E1E1E]">
                              {row.model}
                            </td>
                            <td className="px-3 py-2 font-mono text-right">{row.count}</td>
                            <td className="px-3 py-2 font-mono text-right">{row.regens}</td>
                            <td
                              className={`px-3 py-2 font-mono text-right font-semibold ${
                                row.waste > 0 ? 'text-amber-700' : 'text-[#2D2D30]/50'
                              }`}
                            >
                              {row.waste} {row.unit}
                            </td>
                            <td className="px-3 py-2 font-mono text-right font-bold text-[#1E1E1E]">
                              {row.total} {row.unit}
                            </td>
                            <td className="px-3 py-2 font-mono text-right text-[#2D2D30]/70">
                              {share}%
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Per-Generation Read-Only Ledger (Collapsible Dropdown + Provider & Media Type Filter) */}
              <div className="overflow-hidden rounded-xl border border-[#E1D9EC]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E1D9EC] bg-[#F7F6FA] px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setLedgerOpen((o) => !o)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E1E1E]"
                  >
                    {ledgerOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    <span>Per-Shot Credit Ledger ({ledgerEntries.length} items — Read-Only)</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedProvider}
                      onChange={(e) => {
                        setSelectedProvider(e.target.value);
                        setLedgerOpen(true);
                      }}
                      className="rounded-lg border border-[#E1D9EC] bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-[#2D2D30]"
                      aria-label="Filter credit ledger by provider"
                    >
                      <option value="all">All Providers</option>
                      {providersList.map((p) => (
                        <option key={p.provider} value={p.provider}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={ledgerMediaFilter}
                      onChange={(e) => {
                        setLedgerMediaFilter(e.target.value as typeof ledgerMediaFilter);
                        setLedgerOpen(true);
                      }}
                      className="rounded-lg border border-[#E1D9EC] bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-[#2D2D30]"
                      aria-label="Filter credit ledger by media type"
                    >
                      <option value="all">All Media Types</option>
                      <option value="Image">Image</option>
                      <option value="Video">Video</option>
                      <option value="Audio">Audio</option>
                      <option value="Script">Script</option>
                    </select>
                  </div>
                </div>
                {ledgerOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#2D2D30] text-white">
                        <tr>
                          <th className="px-3 py-2">Provider</th>
                          <th className="px-3 py-2">Media</th>
                          <th className="px-3 py-2 font-mono">Generation ID</th>
                          <th className="px-3 py-2 font-mono">Model</th>
                          <th className="px-3 py-2 font-mono text-right">Regens</th>
                          <th className="px-3 py-2 font-mono text-right">1st-Try</th>
                          <th className="px-3 py-2 font-mono text-right">Waste</th>
                          <th className="px-3 py-2 font-mono text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E1D9EC] bg-white">
                        {ledgerEntries.map(([genKey, entry]) => {
                          const mType = mediaTypeForKey(genKey);
                          const mName = entry.model || inferDefaultModelForKey(genKey);
                          const waste = entry.wastedCredits ?? entry.unitCost * entry.regens;
                          const total = entry.totalCredits ?? entry.unitCost * (1 + entry.regens);
                          return (
                            <tr key={genKey} className="hover:bg-[#F7F6FA]">
                              <td className="px-3 py-2 font-semibold text-[#1E1E1E]">
                                {providerLabelFor(entry.provider)}
                              </td>
                              <td className="px-3 py-2">
                                <span className="rounded bg-[#E1D9EC]/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1E1E1E]">
                                  {mType}
                                </span>
                              </td>
                              <td className="px-3 py-2 font-mono font-semibold text-[#1E1E1E]">
                                {genKey}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-[#2D2D30]/80">
                                {mName}
                              </td>
                              <td className="px-3 py-2 font-mono text-right">{entry.regens}</td>
                              <td className="px-3 py-2 font-mono text-right">{entry.unitCost} cr</td>
                              <td
                                className={`px-3 py-2 font-mono text-right font-semibold ${
                                  waste > 0 ? 'text-amber-700' : 'text-[#2D2D30]/50'
                                }`}
                              >
                                {waste} cr
                              </td>
                              <td className="px-3 py-2 font-mono text-right font-bold text-[#1E1E1E]">
                                {total} cr
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* TAB 7: DB Signals & Approvals */}
        {activeTab === 'truth' && outputs.truth && (
          <TruthScratchpadPanel
            truth={outputs.truth}
            truthAssembleJson={outputs.truthAssembleJson}
            onTruthAction={onTruthAction}
            onOpenMedia={(url, label) => openLightbox([{ url, label }], url)}
          />
        )}
      </div>

      {/* Lightbox Modal */}
      {activeLightboxItem && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-6"
          onClick={() => setLightboxIndex(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxIndex(null)}
            className="absolute right-6 top-6 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
            aria-label="Close lightbox"
          >
            <X className="h-5 w-5" />
          </button>

          {lightboxGallery.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((idx) =>
                    idx === null ? 0 : (idx - 1 + lightboxGallery.length) % lightboxGallery.length
                  );
                }}
                className="absolute left-6 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25"
                aria-label="Previous image"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((idx) =>
                    idx === null ? 0 : (idx + 1) % lightboxGallery.length
                  );
                }}
                className="absolute right-6 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25"
                aria-label="Next image"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            </>
          )}

          <img
            src={activeLightboxItem.url}
            alt={activeLightboxItem.label}
            className="max-h-[82vh] max-w-[90vw] rounded-xl bg-white object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <div
            className="mt-3 rounded-full bg-white/10 px-4 py-1.5 font-mono text-xs text-white"
            onClick={(e) => e.stopPropagation()}
          >
            {activeLightboxItem.label}
            {lightboxGallery.length > 1 && ` (${lightboxIndex! + 1}/${lightboxGallery.length})`}
          </div>
        </div>
      )}

      <RegenSignalModal
        open={Boolean(regenTarget)}
        targetLabel={regenTarget?.label || ''}
        onClose={() => setRegenTarget(null)}
        onSubmit={async (instruction) => {
          if (!regenTarget) return;
          await onTruthAction?.({
            type: 'create_signal',
            targetItemId: regenTarget.itemId,
            action: 'regenerate',
            note: instruction || `Regenerate ${regenTarget.itemId}`,
            requestedCount: 2,
          });
        }}
      />

      <AudioRecordModal
        open={Boolean(recordTarget)}
        project={outputs.project}
        shotId={recordTarget?.shotId || ''}
        initialLanguage={recordTarget?.language || 'en'}
        pairedScript={outputs.scripts.pairedShots.find((p) => p.shotId === recordTarget?.shotId)}
        dbPromptsByLang={(() => {
          const item = recordTarget?.shotId ? outputs.truth?.items[`audio:${recordTarget.shotId}`] : undefined;
          const map: Record<string, string> = {};
          const unrecordedSet = new Set<string>();
          for (const c of item?.candidates || []) {
            if (c.language && c.prompt) {
              if (c.hasAudio === false) {
                map[c.language] = c.prompt;
                unrecordedSet.add(c.language);
              } else if (!unrecordedSet.has(c.language) && (c.approvalStatus === 'locked' || !map[c.language])) {
                map[c.language] = c.prompt;
              }
            }
          }
          return map;
        })()}
        onClose={() => setRecordTarget(null)}
        onSaved={async () => {
          await onTruthAction?.({
            type: 'resolve_signal',
            signalId: 'noop',
          });
        }}
      />
      </section>
    </div>
  );
};
