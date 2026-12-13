import type { TruthCandidate, VideoConditioningMode } from './types';

export function keyframeRequirement(mode: VideoConditioningMode, side: '0' | 'N'): 'Required' | 'Not required' | 'Unrecorded' {
  if (mode === 'unknown') return 'Unrecorded';
  if (mode === 'start_end_frames' || (mode === 'start_frame_only' && side === '0')) return 'Required';
  return 'Not required';
}

export function defaultTakeIndex(candidates: TruthCandidate[]): number {
  const canonical = candidates.findIndex((c) => c.isCanonical);
  if (canonical !== -1) return canonical;
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (candidates[i].mediaUrl) return i;
  }
  return Math.max(0, candidates.length - 1);
}

export function isLockedTake(candidate?: TruthCandidate): boolean {
  return candidate?.approvalStatus === 'locked';
}

export function takeApprovalLabel(candidate?: TruthCandidate): string {
  switch (candidate?.approvalStatus) {
    case 'locked': return 'Locked';
    case 'approved': return 'Approved';
    case 'rejected': return 'Rejected';
    default: return 'Pending';
  }
}
