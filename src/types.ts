export type AgentId =
  | 'production_supervisor'
  | 'showrunner'
  | 'screenwriter'
  | 'art_director'
  | 'voice_director'
  | 'cinematographer'
  | 'keyframe_artist'
  | 'sound_designer';

export interface McpServerUsage {
  server: string;
  displayName: string;
  tools: string[];
  instructions: string[];
}

export interface AgentNode {
  id: AgentId;
  name: string;
  role: string;
  mascotProp: string;
  description: string;
  model: string;
  primarySkills: string[];
  allSkills: string[];
  filePath: string;
  body: string;
  mcpServers: McpServerUsage[];
}

export interface SkillInfo {
  name: string;
  description: string;
  content: string;
  rawContent: string;
  filePath: string;
}

export interface DAGEdge {
  from: AgentId;
  to: AgentId;
  label: string;
  bidirectional?: boolean;
}

export interface StudioGraph {
  workdir: string;
  agentsRoot: string | null;
  skillsRoot: string | null;
  agents: AgentNode[];
  skills: SkillInfo[];
  edges: DAGEdge[];
}

export type TruthStatus = 'draft' | 'pending_review' | 'approved' | 'needs_regen' | 'locked';

export type VideoConditioningMode =
  | 'unknown'
  | 'start_end_frames'
  | 'start_frame_only'
  | 'reference_images'
  | 'chain_continue'
  | 'text_only';

export interface TruthCandidate {
  id: string;
  dbId?: number;
  localUri: string;
  mediaUrl?: string;
  hasAudio?: boolean;
  flowHandle?: string;
  label?: string;
  model?: string;
  credits?: number;
  language?: string;
  stemType?: string;
  cueId?: string;
  slotKey?: string;
  isCanonical?: boolean;
  firstFrame?: string;
  lastFrame?: string;
  referenceImages?: string[];
  prompt?: string;
  approvalStatus?: 'pending' | 'approved' | 'locked' | 'rejected';
  createdAt: string;
  createdBy?: string;
}

export interface TruthItem {
  id: string;
  category: 'scene' | 'asset' | 'prop' | 'keyframe' | 'video' | 'audio';
  shotId?: string;
  dbAssetId?: string;
  assetCategory?: string;
  slotKey?: string;
  stemType?: string;
  language?: string;
  cueId?: string;
  title: string;
  ownerAgent: AgentId;
  status: TruthStatus;
  conditioningMode?: VideoConditioningMode;
  dependsOn: string[];
  selectedCandidateId?: string;
  approvedUri?: string;
  approvedFlowHandle?: string;
  approvedPrompt?: string;
  approvedAt?: string;
  staleUpstream?: boolean;
  humanNote?: string;
  candidates: TruthCandidate[];
  updatedAt: string;
}

export interface TruthSignal {
  id: string;
  targetItemId: string;
  targetAgent: AgentId;
  action: 'regenerate' | 'revise_prompt' | 'review_options' | 'lock';
  note: string;
  requestedCount?: number;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt?: string;
  resolutionSummary?: string;
}

export interface ProjectTruth {
  project: string;
  version: number;
  updatedAt: string;
  updatedBy: string;
  items: Record<string, TruthItem>;
  pendingSignals: TruthSignal[];
}

export interface StageProgress {
  stage1Script: { done: boolean; label: string; count: number; total: number };
  stage2Plates: { done: boolean; label: string; count: number; total: number };
  stage3Keyframes: {
    done: boolean;
    label: string;
    frame0: number;
    frameN: number;
    totalShots: number;
    requiredF0?: number;
    requiredFN?: number;
  };
  stage4Video: { done: boolean; label: string; count: number; total: number };
  stage5Audio: { done: boolean; label: string; count: number; total: number };
}

export type StageCreditKey =
  | 'stage1Script'
  | 'stage2Plates'
  | 'stage3Keyframes'
  | 'stage4Video'
  | 'stage5Audio';

export interface GenerationCostEntry {
  unitCost: number;
  regens: number;
  totalCredits?: number;
  wastedCredits?: number;
  provider?: string;
  model?: string;
}

export interface ProviderModelBreakdown {
  model: string;
  mediaType: 'Image' | 'Video' | 'Audio';
  count: number;
  regens?: number;
  effective?: number;
  wasted?: number;
  total: number;
}

export interface ProviderShotBreakdown {
  genKey: string;
  mediaType: 'Image' | 'Video' | 'Audio';
  model: string;
  count: number;
  regens: number;
  effective: number;
  wasted: number;
  total: number;
}

export interface ProviderCreditSummary {
  provider: string;
  label: string;
  unit: string;
  total: number;
  effective?: number;
  wasted?: number;
  regens?: number;
  count: number;
  models: ProviderModelBreakdown[];
  shots?: ProviderShotBreakdown[];
}

export interface ProjectCredits {
  stages: Record<StageCreditKey, number>;
  generations: Record<string, number>;
  details?: Record<string, GenerationCostEntry>;
  byProvider?: ProviderCreditSummary[];
}

export interface ProjectSummary {
  name: string;
  path: string;
  hasSeriesBible: boolean;
  scriptsCount: number;
  promptsCount: number;
  stages: StageProgress;
  overallPercent: number;
  totalCredits: number;
  wasteCredits: number;
  totalRegens: number;
  stageCredits: Record<StageCreditKey, number>;
  openSignalsCount?: number;
}

export interface ScriptShot {
  shotId: string;
  sceneTitle: string;
  duration: string;
  spokenDuration: string;
  visual: string;
  speaker: string;
  tone: string;
  dialogue: string;
}

export interface DualScriptPair {
  shotId: string;
  sceneTitle: string;
  duration: string;
  en?: ScriptShot;
  ar?: ScriptShot;
}

export interface MediaFile {
  name: string;
  relPath: string;
  url: string;
  ext: string;
  size: number;
}

export interface KeyframePair {
  shotId: string;
  duration?: string;
  sceneIndex?: string;
  frame0?: MediaFile;
  frameN?: MediaFile;
  frame0Prompt?: string;
  frameNPrompt?: string;
  frame0FlowPrompt?: string;
  frameNFlowPrompt?: string;
  frame0Refs?: string[];
  frameNRefs?: string[];
  storyboardPrompt?: string;
}

export interface VideoPromptItem {
  shotId: string;
  title: string;
  model: string;
  duration: string;
  flowDuration?: number;
  resolution?: string;
  joinType?: string;
  fullPrompt: string;
  flowPrompt: string;
  veoPrompt?: string;
  firstFrame?: string;
  lastFrame?: string;
  referenceImages?: string[];
  onScreenText?: boolean;
  conditioningMode?: VideoConditioningMode;
  renderedVideo?: MediaFile;
}

export interface SoundCueItem {
  shotId: string;
  globalTc: string;
  duration: string;
  dx: string;
  amb: string;
  sfx: string;
  mx: string;
  inlineTags: string;
}

export interface AssemblePayloadItem {
  label: string;
  json: string;
}

export interface ProjectOutputs {
  consistency?: {
    errors: number;
    warnings: number;
    issues: { table: string; id: number; code: string; severity: string; message: string; slot_key: string }[];
  };
  project: string;
  seriesBible: string;
  scripts: {
    englishRaw: string;
    arabicRaw: string;
    pairedShots: DualScriptPair[];
    byLang?: Record<string, Record<string, ScriptShot>>;
    rawByLang?: Record<string, string>;
    files?: { name: string; lang?: string; content: string }[];
  };
  plates: MediaFile[];
  keyframes: KeyframePair[];
  videoPrompts: VideoPromptItem[];
  soundstage: {
    rawMarkdown: string;
    cues: SoundCueItem[];
    audioFiles: MediaFile[];
    assemblePayloads?: AssemblePayloadItem[];
  };
  promptFiles: { name: string; content: string }[];
  credits: ProjectCredits;
  truth?: ProjectTruth;
  truthAssembleJson?: string;
}

export interface StudioEvent {
  id: string;
  timestamp: string;
  type: 'agent_active' | 'handoff' | 'tool_call' | 'file_updated' | 'watcher_status';
  agent?: AgentId;
  targetAgent?: AgentId;
  tool?: string;
  message: string;
  source: 'antigravity' | 'filesystem' | 'system';
  filePath?: string;
}
