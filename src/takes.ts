import type { TruthCandidate } from './types';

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
