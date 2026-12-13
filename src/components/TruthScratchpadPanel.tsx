import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AgentId,
  ProjectTruth,
  TruthItem,
  TruthSignal,
  TruthStatus,
  VideoConditioningMode,
} from '../types';

export type TruthActionRequest =
  | {
      type: 'select_candidate';
      itemId: string;
      candidateId: string;
      approve?: boolean;
      lock?: boolean;
      flowHandle?: string;
      humanNote?: string;
    }
  | {
      type: 'set_status';
      itemId: string;
      status: TruthStatus;
      humanNote?: string;
      approvedFlowHandle?: string;
    }
  | {
      type: 'create_signal';
      targetItemId: string;
      targetAgent?: AgentId;
      action: TruthSignal['action'];
      note: string;
      requestedCount?: number;
    }
  | {
      type: 'resolve_signal';
      signalId: string;
      resolutionSummary?: string;
    }
  | {
      type: 'update_conditioning';
      itemId: string;
      conditioningMode: VideoConditioningMode;
    }
  | {
      type: 'add_candidate';
      itemId: string;
      localUri: string;
      flowHandle?: string;
      label?: string;
      model?: string;
      credits?: number;
    }
  | {
      type: 'update_image_shot';
      id: number;
      status: 'approved' | 'locked' | 'rejected' | 'pending';
    }
  | {
      type: 'update_asset';
      itemId: string;
      assetId: string;
      status: 'approved' | 'locked' | 'rejected' | 'pending';
      mediaUri?: string;
    }
  | {
      type: 'update_video_shot';
      id: number;
      status: 'approved' | 'locked' | 'rejected' | 'pending';
    }
  | {
      type: 'update_audio_shot';
      id: number;
      status: 'approved' | 'locked' | 'rejected' | 'pending';
    };

export const CONDITIONING_MODE_LABELS: Record<VideoConditioningMode, string> = {
  unknown: 'Unknown (not recorded)',
  start_end_frames: 'Frame 0 + Frame N',
  start_frame_only: 'Frame 0 Only',
  reference_images: 'Reference Images',
  chain_continue: 'Chain / Flow Continue',
  text_only: 'Text-to-Video',
};

const STATUS_STYLE: Record<TruthStatus, { bg: string; label: string }> = {
  draft: { bg: 'bg-white text-[#2D2D30]/70 border border-[#E1D9EC]', label: 'Draft' },
  pending_review: {
    bg: 'bg-amber-100 text-amber-900 border border-amber-300',
    label: 'Pending Review',
  },
  approved: {
    bg: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
    label: 'Approved',
  },
  needs_regen: {
    bg: 'bg-rose-100 text-rose-900 border border-rose-300',
    label: 'Needs Regen',
  },
  locked: {
    bg: 'bg-[#2D2D30] text-[#FFD700] border border-[#2D2D30]',
    label: 'Locked 🔒',
  },
};

function getStatusStyle(status: string | undefined): { bg: string; label: string } {
  if (status && status in STATUS_STYLE) {
    return STATUS_STYLE[status as TruthStatus];
  }
  return {
    bg: 'bg-white text-[#2D2D30]/70 border border-[#E1D9EC]',
    label: status || 'Draft',
  };
}

interface TruthInlineControlProps {
  item?: TruthItem;
  onTruthAction?: (action: TruthActionRequest) => Promise<void> | void;
  onOpenScratchpad?: () => void;
}

interface RegenSignalModalProps {
  open: boolean;
  targetLabel: string;
  onClose: () => void;
  onSubmit: (instruction: string) => void | Promise<void>;
}

export const RegenSignalModal: React.FC<RegenSignalModalProps> = ({
  open,
  targetLabel,
  onClose,
  onSubmit,
}) => {
  const [instruction, setInstruction] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[#E1D9EC] bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-mono text-xs font-bold text-[#1E1E1E]">
            ↻ Queue Regenerate Signal — {targetLabel}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-1.5 py-0.5 text-xs text-[#2D2D30]/60 hover:bg-[#F7F6FA]"
          >
            ✕
          </button>
        </div>
        <p className="mt-1.5 text-[11px] text-[#2D2D30]/75">
          Optionally add instructions for the agent. This request will be queued for the next run and cleared once executed.
        </p>
        <textarea
          rows={3}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="Optional instruction (e.g. 'Move coffee mug to right side of keyboard', 'Warmer morning lighting')..."
          className="mt-3 w-full rounded-lg border border-[#E1D9EC] bg-[#F7F6FA] p-2.5 text-xs text-[#1E1E1E] focus:border-[#2D2D30] focus:outline-none"
          autoFocus
        />
        <div className="mt-3 rounded-lg border border-[#E1D9EC] bg-[#F7F6FA] p-2.5 text-[11px]">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#2D2D30]/70">
            Request Preview (Sent to Agent)
          </div>
          <div className="mt-1 space-y-0.5 font-mono text-[11px] text-[#1E1E1E]">
            <div>
              <span className="text-[#2D2D30]/60">Target:</span> {targetLabel}
            </div>
            <div>
              <span className="text-[#2D2D30]/60">Action:</span> REGENERATE
            </div>
            <div className="break-words">
              <span className="text-[#2D2D30]/60">Instruction:</span>{' '}
              {instruction.trim() || `Regenerate ${targetLabel}`}
            </div>
          </div>
          <div className="mt-1.5 text-[10px] text-[#2D2D30]/65">
            Any downstream dependents will be shown for your approval before cascading.
          </div>
        </div>
        {submitError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {submitError}
          </div>
        )}
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E1D9EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#2D2D30] hover:bg-[#F7F6FA]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={async () => {
              setSubmitting(true);
              setSubmitError(null);
              try {
                await onSubmit(instruction.trim());
                setInstruction('');
                onClose();
              } catch (err) {
                setSubmitError((err as Error).message || 'Failed to queue signal');
              } finally {
                setSubmitting(false);
              }
            }}
            className="rounded-lg bg-[#2D2D30] px-3 py-1.5 text-xs font-bold text-[#FFD700] hover:bg-[#1E1E1E] disabled:opacity-50"
          >
            {submitting ? 'Queuing...' : 'Send Regenerate Signal'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const TruthInlineControl: React.FC<TruthInlineControlProps> = ({
  item,
  onTruthAction,
  onOpenScratchpad,
}) => {
  const [regenOpen, setRegenOpen] = useState(false);
  if (!item) return null;
  const st = getStatusStyle(item.status);

  return (
    <div
      className="inline-flex flex-wrap items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={onOpenScratchpad}
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${st.bg}`}
        title={
          item.humanNote
            ? `Truth Status: ${st.label} — "${item.humanNote}"`
            : `Truth Status: ${st.label} (click to open in Truth Scratchpad)`
        }
      >
        {st.label}
        {item.candidates.length > 1 && <span>({item.candidates.length} opts)</span>}
      </button>

      {item.staleUpstream && (
        <span
          className="inline-flex items-center gap-0.5 rounded-full border border-amber-300 bg-amber-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-900"
          title={`Upstream dependency changed (${item.dependsOn.join(', ')})`}
        >
          <AlertTriangle className="h-2.5 w-2.5" />
          Stale
        </span>
      )}

      {onTruthAction && item.status !== 'approved' && item.status !== 'locked' && (
        <button
          type="button"
          onClick={() =>
            void onTruthAction({
              type: 'set_status',
              itemId: item.id,
              status: 'approved',
            })
          }
          className="rounded bg-emerald-600 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white hover:bg-emerald-700"
          title="Approve current take"
        >
          ✓ Approve
        </button>
      )}

      {onTruthAction && item.status !== 'locked' && (
        <button
          type="button"
          onClick={() =>
            void onTruthAction({
              type: 'set_status',
              itemId: item.id,
              status: 'locked',
            })
          }
          className="rounded border border-[#E1D9EC] bg-white px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#2D2D30] hover:bg-[#F7F6FA]"
          title="Lock item so agents never overwrite it"
        >
          🔒
        </button>
      )}

      {onTruthAction && item.status !== 'needs_regen' && (
        <>
          <button
            type="button"
            onClick={() => {
              const reason = window.prompt(`Optional rejection reason for ${item.id}:`, item.humanNote || '');
              if (reason === null) return;
              void onTruthAction({
                type: 'set_status',
                itemId: item.id,
                status: 'needs_regen',
                humanNote: reason.trim() || `Rejected ${item.id}`,
              });
            }}
            className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-rose-800 hover:bg-rose-100"
            title="Reject take (with optional reason)"
          >
            ✗ Reject
          </button>
          <button
            type="button"
            onClick={() => setRegenOpen(true)}
            className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-900 hover:bg-amber-100"
            title="Queue regeneration request"
          >
            ↻ Regen
          </button>
        </>
      )}
      <RegenSignalModal
        open={regenOpen}
        targetLabel={item.id}
        onClose={() => setRegenOpen(false)}
        onSubmit={async (instruction) => {
          await onTruthAction?.({
            type: 'create_signal',
            targetItemId: item.id,
            action: 'regenerate',
            note: instruction || `Regenerate ${item.id}`,
            requestedCount: 2,
          });
        }}
      />
    </div>
  );
};

interface TruthScratchpadPanelProps {
  truth: ProjectTruth;
  truthAssembleJson?: string;
  onTruthAction?: (action: TruthActionRequest) => Promise<void> | void;
  onOpenMedia?: (url: string, label: string) => void;
}

interface DbSignalRow {
  id: number;
  scene_id?: string;
  shot_id?: string;
  target_table: string;
  target_id: string;
  signal_type: string;
  instruction?: string;
  created_at?: string;
  dependents?: Array<{
    table: string;
    id: string;
    shot_id: string;
    label?: string;
    reason: string;
    approval_status: string;
  }>;
}

export const TruthScratchpadPanel: React.FC<TruthScratchpadPanelProps> = ({
  truth,
  onTruthAction,
}) => {
  const [signals, setSignals] = useState<DbSignalRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchSignals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/project/db?project=${encodeURIComponent(truth.project)}`
      );
      const data = (await res.json()) as { signals?: DbSignalRow[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to load signals');
      setSignals(data.signals || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [truth.project]);

  useEffect(() => {
    void fetchSignals();
  }, [fetchSignals, truth.version, truth.pendingSignals.length]);

  const handleDelete = async (id: number) => {
    setDeletingId(id);
    try {
      await onTruthAction?.({
        type: 'resolve_signal',
        signalId: String(id),
      });
      await fetchSignals();
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E1D9EC] bg-[#2D2D30] p-4 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FFD700] text-[#1E1E1E]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold">
              Agent Signals Queue
            </h3>
            <p className="font-mono text-[11px] text-white/70">
              {signals.length} pending signal{signals.length === 1 ? '' : 's'} shared with agents
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchSignals()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#FFD700] px-3 py-2 text-xs font-bold text-[#1E1E1E] hover:bg-[#f2cc00] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Signals List */}
      {signals.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E1D9EC] bg-[#F7F6FA] p-8 text-center text-xs text-[#2D2D30]/70">
          No pending signals. Click <strong>↻ Regen</strong> on any plate, keyframe, video, or audio item to queue a signal for the agent.
        </div>
      ) : (
        <div className="divide-y divide-[#E1D9EC] overflow-hidden rounded-xl border border-[#E1D9EC] bg-white">
          {signals.map((sig) => (
            <div
              key={sig.id}
              className="flex flex-wrap items-start justify-between gap-3 p-4 hover:bg-[#F7F6FA]"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span className="rounded bg-[#2D2D30] px-2 py-0.5 font-bold text-[#FFD700]">
                    #{sig.id}
                  </span>
                  <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-900">
                    {sig.signal_type}
                  </span>
                  {sig.scene_id && (
                    <span className="rounded bg-[#E1D9EC]/60 px-2 py-0.5 text-[10px] font-semibold text-[#1E1E1E]">
                      {sig.scene_id}
                    </span>
                  )}
                  {sig.shot_id && (
                    <span className="rounded bg-[#E1D9EC]/60 px-2 py-0.5 text-[10px] font-semibold text-[#1E1E1E]">
                      {sig.shot_id}
                    </span>
                  )}
                  <span className="text-[11px] font-semibold text-[#2D2D30]">
                    {sig.target_table}: {sig.target_id}
                  </span>
                </div>

                <div className="rounded-lg border border-[#E1D9EC] bg-[#F7F6FA] p-2.5 text-[11px]">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#2D2D30]/70">
                    Request Sent to Agent
                  </div>
                  <div className="mt-1 space-y-0.5 text-xs text-[#1E1E1E]">
                    <div>
                      <span className="font-mono text-[11px] text-[#2D2D30]/60">Target:</span>{' '}
                      <span className="font-mono font-semibold">{sig.target_table}: {sig.target_id}</span>
                    </div>
                    <div>
                      <span className="font-mono text-[11px] text-[#2D2D30]/60">Action:</span>{' '}
                      <span className="font-mono font-semibold uppercase">{sig.signal_type}</span>
                    </div>
                    <div className="break-words">
                      <span className="font-mono text-[11px] text-[#2D2D30]/60">Instruction:</span>{' '}
                      {sig.instruction || `Regenerate ${sig.target_id}`}
                    </div>
                  </div>
                </div>

                {sig.dependents && sig.dependents.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <span className="font-mono text-[10px] font-semibold text-[#2D2D30]/70">
                      Dependents ({sig.dependents.length}):
                    </span>
                    {sig.dependents.map((dep) => (
                      <span
                        key={`${dep.table}:${dep.id}`}
                        className="rounded border border-[#E1D9EC] bg-[#F7F6FA] px-1.5 py-0.5 font-mono text-[9px] text-[#2D2D30]"
                        title={dep.reason}
                      >
                        {dep.label || dep.shot_id} ({dep.approval_status})
                      </span>
                    ))}
                  </div>
                )}

                {sig.created_at && (
                  <div className="font-mono text-[10px] text-[#2D2D30]/50">
                    Created: {sig.created_at}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={deletingId === sig.id}
                onClick={() => void handleDelete(sig.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                title="Delete this signal before execution"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deletingId === sig.id ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
