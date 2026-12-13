import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadProjectCredits, resolveSafeChild, saveProjectCredits } from './parsers.js';
import type {
  AgentId,
  ProjectOutputs,
  ProjectTruth,
  StageCreditKey,
  TruthCandidate,
  TruthItem,
  TruthSignal,
  TruthStatus,
  VideoConditioningMode,
  VideoPromptItem,
} from './types.js';

export type TruthActionPayload =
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
      createdBy?: string;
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

const IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const VID_EXTS = new Set(['.mp4', '.mov', '.webm']);
const AUD_EXTS = new Set(['.wav', '.mp3', '.m4a', '.ogg']);

export function inferVideoConditioningMode(vp?: VideoPromptItem): VideoConditioningMode {
  if (!vp) return 'start_end_frames';
  if (vp.conditioningMode) return vp.conditioningMode;
  if (vp.firstFrame && vp.lastFrame) return 'start_end_frames';
  if (vp.firstFrame && !vp.lastFrame) return 'start_frame_only';
  if (vp.referenceImages && vp.referenceImages.length > 0) return 'reference_images';
  if (/continue|chain/i.test(vp.joinType || '')) return 'chain_continue';
  if (vp.veoPrompt) return 'start_end_frames';
  return 'text_only';
}

function toMediaUrl(projectName: string, localUri: string): string | undefined {
  const norm = localUri.replace(/^\/+/, '');
  if (!norm.startsWith('assets/')) return undefined;
  const relToAssets = norm.slice('assets/'.length);
  return `/api/media/${encodeURIComponent(projectName)}/${relToAssets
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
}

function stripTakeSuffix(stem: string): { baseStem: string; takeLabel?: string } {
  const m = stem.match(/^(.*?)(?:__|_)((?:take|opt|v)\d+)$/i);
  if (m) {
    return { baseStem: m[1], takeLabel: m[2].toUpperCase() };
  }
  return { baseStem: stem };
}

function listAllAssetFiles(assetsDir: string): string[] {
  if (!fs.existsSync(assetsDir)) return [];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(assetsDir);
  return out;
}

function plateItemIdFromName(fileName: string): { id: string; category: 'asset' | 'prop'; title: string } {
  const ext = path.extname(fileName);
  const rawStem = path.basename(fileName, ext);
  const { baseStem } = stripTakeSuffix(rawStem);
  const slug = baseStem.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  if (slug.startsWith('prop_')) {
    return { id: `prop:${slug}`, category: 'prop', title: `@${slug}` };
  }
  const tag = slug.startsWith('char_') || slug.startsWith('loc_') ? `@${slug}` : `${baseStem} (@char_tafeeda)`;
  return { id: `asset:${slug}`, category: 'asset', title: tag };
}

function computeStaleFlags(truth: ProjectTruth): void {
  for (const item of Object.values(truth.items)) {
    if (
      (item.status !== 'approved' && item.status !== 'locked') ||
      !item.approvedAt ||
      !item.dependsOn?.length
    ) {
      item.staleUpstream = false;
      continue;
    }
    const itemApprovedMs = Date.parse(item.approvedAt) || 0;
    let stale = false;
    for (const depId of item.dependsOn) {
      const dep = truth.items[depId];
      if (!dep) continue;
      const depChangedMs = Date.parse(dep.approvedAt || dep.updatedAt) || 0;
      if (depChangedMs > itemApprovedMs + 500) {
        stale = true;
        break;
      }
    }
    item.staleUpstream = stale;
  }
}

export function renderStudioTruthMarkdown(truth: ProjectTruth): string {
  const lines: string[] = [];
  lines.push(`# STUDIO TRUTH SCRATCHPAD — ${truth.project}`);
  lines.push(
    `> Version: \`v${truth.version}\` | Updated: \`${truth.updatedAt}\` | By: \`${truth.updatedBy}\``
  );
  lines.push('');

  // 1. Open Signals Inbox (at very top for 20-token agent reads)
  lines.push('## 🚨 OPEN HUMAN SIGNALS (Action Required)');
  const openSignals = truth.pendingSignals.filter((s) => s.status === 'open');
  if (openSignals.length === 0) {
    lines.push('_No open human signals. All items follow current locks below._');
  } else {
    for (const sig of openSignals) {
      const countNote = sig.requestedCount && sig.requestedCount > 1 ? ` (Generate ${sig.requestedCount} options)` : '';
      lines.push(
        `- **[${sig.id}]** → \`${sig.targetAgent}\` on \`${sig.targetItemId}\` | Action: **${sig.action.toUpperCase()}**${countNote} — "${sig.note}"`
      );
    }
  }
  lines.push('');

  // 2. Stale Upstream Warnings
  const staleItems = Object.values(truth.items).filter((i) => i.staleUpstream);
  if (staleItems.length > 0) {
    lines.push('## ⚠️ STALE UPSTREAM ITEMS (Upstream Plate/Keyframe Changed)');
    for (const st of staleItems) {
      lines.push(`- \`${st.id}\` (${st.title}) — depends on: ${st.dependsOn.map((d) => `\`${d}\``).join(', ')}`);
    }
    lines.push('');
  }

  // 3. Pending Review Multi-Option Items
  const reviewItems = Object.values(truth.items).filter((i) => i.status === 'pending_review');
  if (reviewItems.length > 0) {
    lines.push('## 👀 PENDING HUMAN SELECTION (`pending_review`)');
    for (const rv of reviewItems) {
      lines.push(
        `- \`${rv.id}\` (${rv.candidates.length} candidate${rv.candidates.length === 1 ? '' : 's'}): ${rv.candidates
          .map((c) => `\`${c.localUri}\`${c.flowHandle ? ` (${c.flowHandle})` : ''}`)
          .join(', ')}`
      );
    }
    lines.push('');
  }

  // 4. Master Approved & Locked Table
  lines.push('## ✅ CANONICAL SOURCE OF TRUTH');
  lines.push('| Item ID | Category | Status | Mode | Approved Local URI | Flow Handle | Note |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- |');

  const sortedItems = Object.values(truth.items).sort((a, b) => a.id.localeCompare(b.id));
  for (const item of sortedItems) {
    const statusLabel = item.staleUpstream ? `${item.status} ⚠️` : item.status;
    lines.push(
      `| \`${item.id}\` | ${item.category} | **${statusLabel}** | ${item.conditioningMode || '—'} | ${
        item.approvedUri ? `\`${item.approvedUri}\`` : '—'
      } | ${item.approvedFlowHandle ? `\`${item.approvedFlowHandle}\`` : '—'} | ${(item.humanNote || '').replace(/\|/g, '/')} |`
    );
  }
  lines.push('');
  return lines.join('\n');
}

export function buildTruthAssemblePayload(truth: ProjectTruth, language?: string): string {
  const videoItems = Object.values(truth.items)
    .filter((i) => i.category === 'video' && i.approvedUri)
    .sort((a, b) => a.id.localeCompare(b.id));

  const clips = videoItems.map((v) => {
    return v.approvedUri;
  });

  const dialogue = Object.values(truth.items)
    .filter((i) => i.category === 'audio' && !i.id.startsWith('sfx:') && i.approvedUri);
  const selectedLanguage = language?.trim().toLowerCase() || dialogue.find((i) => i.language)?.language;
  const audioItems = dialogue
    .filter((i) => !i.language || i.language === selectedLanguage)
    .sort((a, b) => a.id.localeCompare(b.id));

  const voiceLines = audioItems.map((a) => {
    return {
      shotId: a.shotId || a.id.replace(/^audio:/, ''),
      file: a.approvedUri,
    };
  });

  return JSON.stringify(
    {
      project: truth.project,
      source: truth.updatedBy === 'db:movie_memory' ? 'movie_memory.db' : 'legacy',
      version: truth.version,
      clips,
      ...(voiceLines.length > 0 ? { voice_lines: voiceLines } : {}),
      loudness: -14,
      duck_music: true,
      music_volume: 0.25,
    },
    null,
    2
  );
}

function resolveCliPath(workdir: string): string | null {
  const cliCandidates = [
    path.join(workdir, '.agents', 'plugins', 'openframe-animation-harness', 'tools', 'studio_toolkit', 'cli.py'),
    path.join(workdir, '.agents', 'plugins', 'antigravity-animation-studio', 'tools', 'studio_toolkit', 'cli.py'),
    path.join(workdir, '.agents', 'tools', 'studio_toolkit', 'cli.py'),
  ];
  return cliCandidates.find((p) => fs.existsSync(p)) || null;
}

const dbQueryCache = new Map<string, { mtimeMs: number; cliMtimeMs: number; data: unknown }>();

function runDbQueryCached(workdir: string, dbPath: string): unknown {
    const walPath = `${dbPath}-wal`;
    const mtimeMs = fs.statSync(dbPath).mtimeMs + (fs.existsSync(walPath) ? fs.statSync(walPath).mtimeMs : 0);
    const cliPath = resolveCliPath(workdir);
    const memDbPath = cliPath ? path.join(path.dirname(cliPath), 'memory_db.py') : '';
    const cliMtimeMs = memDbPath && fs.existsSync(memDbPath) ? fs.statSync(memDbPath).mtimeMs : 0;
    const hit = dbQueryCache.get(dbPath);
    if (hit && hit.mtimeMs === mtimeMs && hit.cliMtimeMs === cliMtimeMs) {
      return hit.data;
    }
    const data = runDbCli(workdir, ['db-query', '--db', dbPath], true);
    if (data) {
      dbQueryCache.set(dbPath, { mtimeMs, cliMtimeMs, data });
    }
    return data;
}

function runDbCli(workdir: string, args: string[], strict = false): unknown | null {
  const cliPath = resolveCliPath(workdir);
  if (!cliPath) {
    if (strict) throw new Error(`studio_toolkit/cli.py not found in ${workdir}`);
    return null;
  }
  try {
    const out = execFileSync('python3', [cliPath, ...args], { encoding: 'utf-8' });
    return JSON.parse(out);
  } catch (err) {
    if (strict) {
      const msg = (err as { stderr?: Buffer | string; message?: string })?.stderr?.toString() || (err as Error).message;
      throw new Error(`DB CLI failed (${args[0]}): ${msg}`);
    }
    return null;
  }
}

function inferShotIdFromTruthItemId(itemId: string): string | undefined {
  if (itemId.startsWith('kf:')) {
    const rest = itemId.slice(3).replace(/:F[0N]$/i, '');
    return rest || undefined;
  }
  if (itemId.startsWith('video:')) return itemId.slice(6) || undefined;
  if (itemId.startsWith('audio:')) return itemId.slice(6).split(':')[0] || undefined;
  if (itemId.startsWith('sfx:')) return itemId.slice(4).split(':')[0] || undefined;
  return itemId.match(/(SCENE_[A-Z0-9]+_SHOT_\d+)/i)?.[1];
}

function inferSceneIdFromShotId(shotId?: string): string {
  if (!shotId) return '';
  const shotMatch = shotId.match(/^(.*?)_SHOT_/i);
  if (shotMatch && shotMatch[1]) return shotMatch[1];
  const parts = shotId.split('_');
  return parts.length > 1 ? parts[0] : '';
}

function mapTruthItemToDbTarget(itemId: string, item?: TruthItem): { table: string; targetId: string; shotId?: string; sceneId?: string } {
  const sid = item?.shotId || inferShotIdFromTruthItemId(itemId);
  const sceneId = inferSceneIdFromShotId(sid);
  if (itemId.startsWith('asset:') || itemId.startsWith('prop:') || item?.category === 'asset' || item?.category === 'prop') {
    const candidateTarget =
      item?.dbAssetId ||
      (item?.approvedFlowHandle?.startsWith('@') ? item.approvedFlowHandle : undefined) ||
      item?.approvedUri ||
      item?.title ||
      itemId.replace(/^(asset|prop|plate):/, '');
    return { table: 'asset', targetId: candidateTarget, shotId: sid, sceneId };
  }
  if (item) {
    const activeId =
      item.candidates.find((c) => c.id === item.selectedCandidateId)?.dbId ||
      item.candidates.find((c) => c.approvalStatus === 'locked')?.dbId ||
      item.candidates.find((c) => c.approvalStatus === 'approved')?.dbId ||
      item.candidates[item.candidates.length - 1]?.dbId;
    if (activeId) {
      if (item.category === 'keyframe' || itemId.startsWith('kf:')) {
        return { table: 'image_shot', targetId: String(activeId), shotId: sid, sceneId };
      }
      if (item.category === 'video' || itemId.startsWith('video:')) {
        return { table: 'video_shot', targetId: String(activeId), shotId: sid, sceneId };
      }
      if (item.category === 'audio' || itemId.startsWith('audio:') || itemId.startsWith('sfx:')) {
        return { table: 'audio_shot', targetId: String(activeId), shotId: sid, sceneId };
      }
    }
  }
  if (sid) {
    return { table: 'shot', targetId: sid, shotId: sid, sceneId };
  }
  return { table: 'shot', targetId: itemId, shotId: sid, sceneId };
}

function mapTruthStatusToDb(status: TruthStatus): 'approved' | 'locked' | 'rejected' | 'pending' {
  if (status === 'locked') return 'locked';
  if (status === 'approved') return 'approved';
  if (status === 'needs_regen') return 'rejected';
  return 'pending';
}

function overlayDbSignals(
  workdir: string,
  projectDir: string,
  truth: ProjectTruth,
  credits?: Omit<ProjectOutputs, 'truth' | 'truthAssembleJson'>['credits'],
  outputs?: Omit<ProjectOutputs, 'truth' | 'truthAssembleJson'>
): void {
  const dbPath = path.join(projectDir, 'movie_memory.db');
  if (!fs.existsSync(dbPath)) return;
  const res = runDbQueryCached(workdir, dbPath) as {
    consistency?: ProjectOutputs['consistency'];
    assets?: Array<{ asset_id: string; asset_tag?: string; category?: string; name?: string; media_uri?: string; locking_prompt?: string; provider_handle?: string; approval_status?: string; review_note?: string; updated_at?: string }>;
    asset_takes?: Array<{ id: number; asset_id: string; take_number: number; model?: string; prompt?: string; media_uri?: string; provider_handle?: string; credits?: number; approval_status?: string; is_canonical?: boolean; created_at?: string }>;
    scenes?: Array<{ scene_id: string; narrative_title?: string }>;
    shots?: Array<{ shot_id: string; scene_id: string; duration_seconds?: number; approval_status?: string; review_note?: string }>;
    image_shots?: Array<{ id: number; shot_id: string; frame_role: string; take_number: number; model?: string; prompt?: string; provider_prompt?: string; image_path?: string; references?: Array<{ ref_image_path?: string; ref_asset_tag?: string }>; provider_handle?: string; credits?: number; approval_status?: string; is_canonical?: boolean; review_note?: string; created_at?: string }>;
    video_shots?: Array<{ id: number; shot_id: string; take_number: number; conditioning_mode?: VideoConditioningMode; first_image_shot_id?: number; last_image_shot_id?: number; first_frame_path?: string; last_frame_path?: string; references?: Array<{ input_role: string; ref_image_path?: string; ref_asset_tag?: string }>; model?: string; prompt?: string; provider_prompt?: string; video_path?: string; provider_handle?: string; credits?: number; approval_status?: string; is_canonical?: boolean; review_note?: string; created_at?: string }>;
    audio_shots?: Array<{ id: number; shot_id: string; slot_key: string; stem_type?: string; language?: string; cue_id?: string; take_number: number; model?: string; prompt?: string; audio_path?: string; has_audio?: number | boolean; provider_handle?: string; credits?: number; approval_status?: string; is_canonical?: boolean; review_note?: string; created_at?: string }>;
    credits_summary?: {
      total?: number;
      wasted?: number;
      regens?: number;
      stages?: Record<StageCreditKey, number>;
      generations?: Record<string, number>;
      details?: Record<string, { unitCost: number; regens: number; totalCredits?: number; wastedCredits?: number; provider?: string; model?: string }>;
      by_provider?: Array<{
        provider: string;
        total: number;
        effective?: number;
        wasted?: number;
        regens?: number;
        count: number;
        models: Array<{
          model: string;
          mediaType: 'Image' | 'Video' | 'Audio';
          count: number;
          regens?: number;
          effective?: number;
          wasted?: number;
          total: number;
        }>;
        shots?: Array<{
          genKey: string;
          mediaType: 'Image' | 'Video' | 'Audio';
          model: string;
          count: number;
          regens: number;
          effective: number;
          wasted: number;
          total: number;
        }>;
      }>;
    };
    signals?: Array<{
      id: number;
      scene_id?: string;
      shot_id?: string;
      target_table: string;
      target_id: string;
      signal_type: string;
      instruction?: string;
      created_at?: string;
      dependents?: Array<{ table: string; id: string; shot_id: string; label?: string; reason: string; approval_status: string }>;
    }>;
  } | null;
  if (!res) throw new Error(`Could not load ${dbPath}`);

  // DB projects must not inherit synthetic items or approvals from file scans.
  truth.items = {};

  const dbToTruthStatus = (st?: string): TruthStatus | undefined => {
    if (st === 'locked') return 'locked';
    if (st === 'approved') return 'approved';
    if (st === 'rejected') return 'needs_regen';
    return 'pending_review';
  };
  const selectDbCandidate = (item: TruthItem): void => {
    const canonical = item.candidates.find((c) => c.isCanonical);
    const preview = canonical || [...item.candidates].reverse().find((c) => c.mediaUrl) || item.candidates.at(-1);
    item.selectedCandidateId = preview?.id;
    item.approvedUri = canonical?.localUri;
    item.approvedFlowHandle = canonical?.flowHandle;
    item.approvedPrompt = canonical?.prompt;
    item.status = dbToTruthStatus(canonical?.approvalStatus || preview?.approvalStatus) || 'draft';
  };

  const projectName = path.relative(workdir, projectDir);
  const assetTakesByAsset = new Map<string, NonNullable<typeof res.asset_takes>>();
  for (const at of res.asset_takes || []) {
    const arr = assetTakesByAsset.get(at.asset_id) || [];
    arr.push(at);
    assetTakesByAsset.set(at.asset_id, arr);
  }

  for (const a of res.assets || []) {
    const mediaBase = a.media_uri ? path.basename(a.media_uri).toLowerCase() : '';
    let item =
      truth.items[`asset:${a.asset_id}`] ||
      truth.items[`prop:${a.asset_id}`] ||
      (a.asset_tag ? truth.items[`asset:${a.asset_tag.replace(/^@/, '')}`] || truth.items[`prop:${a.asset_tag.replace(/^@/, '')}`] : undefined) ||
      Object.values(truth.items).find(
        (it) =>
          (it.category === 'asset' || it.category === 'prop') &&
          (it.title === a.asset_id ||
            it.title === a.asset_tag ||
            (mediaBase && it.approvedUri && path.basename(it.approvedUri).toLowerCase() === mediaBase))
      );
    if (!item) {
      const cat = (a.category || '').toLowerCase() === 'prop' ? 'prop' : 'asset';
      const key = `${cat}:${a.asset_id}`;
      item = {
        id: key,
        category: cat,
        dbAssetId: a.asset_id,
        title: a.name || a.asset_id,
        ownerAgent: 'art_director',
        status: 'draft',
        dependsOn: [],
        approvedUri: a.media_uri || undefined,
        approvedFlowHandle: a.provider_handle || a.asset_tag || undefined,
        approvedPrompt: a.locking_prompt || undefined,
        candidates: [],
        updatedAt: a.updated_at || new Date().toISOString(),
      };
      truth.items[key] = item;
    }
    item.dbAssetId = a.asset_id;
    item.assetCategory = a.category;
    const mappedSt = dbToTruthStatus(a.approval_status);
    if (mappedSt) item.status = mappedSt;
    if (a.review_note) item.humanNote = a.review_note;
    if (a.provider_handle) item.approvedFlowHandle = a.provider_handle;

    const takes = assetTakesByAsset.get(a.asset_id);
    if (takes && takes.length > 0) {
      const sortedTakes = [...takes].sort((x, y) => (x.take_number - y.take_number) || (x.id - y.id));
      item.candidates = sortedTakes.map((t) => ({
        id: `db_ast_${t.id}`,
        dbId: t.id,
        localUri: t.media_uri || '',
        mediaUrl: t.media_uri ? toMediaUrl(projectName, t.media_uri) : undefined,
        flowHandle: t.provider_handle || undefined,
        label: `Take ${t.take_number}`,
        model: t.model || undefined,
        prompt: t.prompt || undefined,
        credits: t.credits || 0,
        approvalStatus: (t.approval_status as TruthCandidate['approvalStatus']) || 'pending',
        isCanonical: Boolean(t.is_canonical),
        createdAt: t.created_at || item.updatedAt,
      }));
      selectDbCandidate(item);
    }
  }

  const imageGroups = new Map<string, NonNullable<typeof res.image_shots>>();
  for (const im of res.image_shots || []) {
    const side = im.frame_role === 'frame_N' ? 'FN' : 'F0';
    const key = `kf:${im.shot_id}:${side}`;
    const arr = imageGroups.get(key) || [];
    arr.push(im);
    imageGroups.set(key, arr);
  }
  for (const [key, rows] of imageGroups.entries()) {
    const firstRow = rows[0];
    const sideLabel = firstRow.frame_role === 'frame_N' ? 'Frame N (End)' : 'Frame 0 (Start)';
    let item = truth.items[key];
    if (!item) {
      item = {
        id: key,
        category: 'keyframe',
        shotId: firstRow.shot_id,
        title: `${firstRow.shot_id} — ${sideLabel}`,
        ownerAgent: 'keyframe_artist',
        status: 'draft',
        dependsOn: firstRow.frame_role === 'frame_N' ? [`kf:${firstRow.shot_id}:F0`] : [],
        candidates: [],
        updatedAt: firstRow.created_at || new Date().toISOString(),
      };
      truth.items[key] = item;
    }
    const sorted = [...rows].sort((a, b) => (a.take_number - b.take_number) || (a.id - b.id));
    item.candidates = sorted.map((r) => ({
      id: `db_img_${r.id}`,
      dbId: r.id,
      localUri: r.image_path || '',
      mediaUrl: r.image_path ? toMediaUrl(projectName, r.image_path) : undefined,
      flowHandle: r.provider_handle || undefined,
      label: `Take ${r.take_number}`,
      model: r.model || undefined,
      prompt: r.prompt || r.provider_prompt || undefined,
      referenceImages: (r.references || []).map((ref) => ref.ref_image_path || ref.ref_asset_tag || '').filter(Boolean),
      credits: r.credits || 0,
      approvalStatus: (r.approval_status as TruthCandidate['approvalStatus']) || 'pending',
      isCanonical: Boolean(r.is_canonical),
      createdAt: r.created_at || item.updatedAt,
    }));
    selectDbCandidate(item);
  }

  const videoGroups = new Map<string, NonNullable<typeof res.video_shots>>();
  for (const v of res.video_shots || []) {
    const key = `video:${v.shot_id}`;
    const arr = videoGroups.get(key) || [];
    arr.push(v);
    videoGroups.set(key, arr);
  }
  for (const [key, rows] of videoGroups.entries()) {
    const firstRow = rows[0];
    let item = truth.items[key];
    if (!item) {
      item = {
        id: key,
        category: 'video',
        shotId: firstRow.shot_id,
        title: `${firstRow.shot_id} — Video${firstRow.model ? ` (${firstRow.model})` : ''}`,
        ownerAgent: 'cinematographer',
        status: 'draft',
        dependsOn: [],
        candidates: [],
        updatedAt: firstRow.created_at || new Date().toISOString(),
      };
      truth.items[key] = item;
    }
    const sorted = [...rows].sort((a, b) => (a.take_number - b.take_number) || (a.id - b.id));
    item.candidates = sorted.map((r) => ({
      id: `db_vid_${r.id}`,
      dbId: r.id,
      localUri: r.video_path || '',
      mediaUrl: r.video_path ? toMediaUrl(projectName, r.video_path) : undefined,
      flowHandle: r.provider_handle || undefined,
      label: `Take ${r.take_number}`,
      model: r.model || undefined,
      prompt: r.prompt || r.provider_prompt || undefined,
      firstFrame: r.first_frame_path || res.image_shots?.find((im) => im.id === r.first_image_shot_id)?.image_path || undefined,
      lastFrame: r.last_frame_path || res.image_shots?.find((im) => im.id === r.last_image_shot_id)?.image_path || undefined,
      referenceImages: (r.references || []).filter((ref) => !['first_frame', 'last_frame'].includes(ref.input_role))
        .map((ref) => ref.ref_image_path || ref.ref_asset_tag || '').filter(Boolean),
      credits: r.credits || 0,
      approvalStatus: (r.approval_status as TruthCandidate['approvalStatus']) || 'pending',
      isCanonical: Boolean(r.is_canonical),
      createdAt: r.created_at || item.updatedAt,
    }));
    selectDbCandidate(item);
    const selectedRow = rows.find((r) => r.is_canonical) || sorted.at(-1);
    item.conditioningMode = selectedRow?.conditioning_mode || 'unknown';
  }

  const audioGroups = new Map<string, NonNullable<typeof res.audio_shots>>();
  const sfxGroups = new Map<string, NonNullable<typeof res.audio_shots>>();
  for (const au of res.audio_shots || []) {
    const stem = (au.stem_type || 'DX').toUpperCase();
    if (stem === 'DX') {
      const key = `audio:${au.slot_key}`;
      const arr = audioGroups.get(key) || [];
      arr.push(au);
      audioGroups.set(key, arr);
    } else {
      const key = `sfx:${au.slot_key}`;
      const arr = sfxGroups.get(key) || [];
      arr.push(au);
      sfxGroups.set(key, arr);
    }
  }
  for (const [key, rows] of [...audioGroups.entries(), ...sfxGroups.entries()]) {
    const isSfx = key.startsWith('sfx:');
    const shotId = rows[0].shot_id;
    const cueLabel = isSfx ? (rows[0]?.cue_id || rows[0]?.provider_handle || rows[0]?.stem_type || 'SFX') : '';
    let item = truth.items[key];
    if (!item) {
      item = {
        id: key,
        category: 'audio',
        shotId,
        title: isSfx ? `${shotId} • ${cueLabel}` : `${shotId} Audio`,
        ownerAgent: isSfx ? 'sound_designer' : 'voice_director',
        status: 'pending_review',
        dependsOn: [],
        candidates: [],
        updatedAt: new Date().toISOString(),
      };
      truth.items[key] = item;
    }
    const rowHasAudio = (r: NonNullable<typeof res.audio_shots>[number]) =>
      r.has_audio === undefined ? Boolean(r.audio_path && r.audio_path.trim()) : Boolean(r.has_audio);
    item.slotKey = rows[0].slot_key;
    item.stemType = (rows[0].stem_type || 'DX').toUpperCase();
    item.language = (rows[0].language || '').toLowerCase();
    item.cueId = rows[0].cue_id || '';
    const sorted = [...rows].sort((a, b) => (a.take_number - b.take_number) || (a.id - b.id));
    item.candidates = sorted.map((r) => {
      const langKey = (r.language || '').toLowerCase();
      const stemType = (r.stem_type || 'DX').toUpperCase();
      const hasAudio = rowHasAudio(r);
      const prefix = isSfx ? stemType : (r.language ? r.language.toUpperCase() : stemType);
      return {
        id: `db_aud_${r.id}`,
        dbId: r.id,
        localUri: r.audio_path || '',
        mediaUrl: r.audio_path ? toMediaUrl(projectName, r.audio_path) : undefined,
        hasAudio,
        flowHandle: r.provider_handle || undefined,
        label: `${prefix} T${r.take_number}`,
        model: r.model || undefined,
        credits: r.credits || 0,
        language: langKey,
        stemType,
        cueId: r.cue_id || undefined,
        slotKey: r.slot_key,
        isCanonical: Boolean(r.is_canonical),
        prompt: r.prompt || undefined,
        approvalStatus: (r.approval_status as TruthCandidate['approvalStatus']) || 'pending',
        createdAt: r.created_at || item.updatedAt,
      };
    });
    selectDbCandidate(item);
  }

  if (outputs) {
    outputs.consistency = res.consistency;
    const mediaFile = (uri?: string) => {
      if (!uri) return undefined;
      const url = toMediaUrl(projectName, uri);
      if (!url) return undefined;
      return { name: path.basename(uri), relPath: uri.replace(/^assets\//, ''), url,
        ext: path.extname(uri), size: fs.existsSync(path.join(projectDir, uri)) ? fs.statSync(path.join(projectDir, uri)).size : 0 };
    };
    const shotIds = new Set((res.shots || []).map((s) => s.shot_id));
    const sceneTitles = new Map((res.scenes || []).map((s) => [s.scene_id, s.narrative_title || s.scene_id]));
    outputs.scripts.pairedShots = (res.shots || []).map((s) =>
      outputs.scripts.pairedShots.find((p) => p.shotId === s.shot_id) ||
      { shotId: s.shot_id, sceneTitle: sceneTitles.get(s.scene_id) || s.scene_id, duration: s.duration_seconds ? `${s.duration_seconds}s` : '' });
    for (const [lang, lines] of Object.entries(outputs.scripts.byLang || {})) {
      outputs.scripts.byLang![lang] = Object.fromEntries(Object.entries(lines).filter(([id]) => shotIds.has(id)));
    }
    outputs.keyframes = (res.shots || []).map((s) => ({
      ...outputs.keyframes.find((k) => k.shotId === s.shot_id),
      shotId: s.shot_id,
      frame0: mediaFile(truth.items[`kf:${s.shot_id}:F0`]?.approvedUri),
      frameN: mediaFile(truth.items[`kf:${s.shot_id}:FN`]?.approvedUri),
    }));
    outputs.videoPrompts = (res.shots || []).map((s) => {
      const plan = outputs.videoPrompts.find((v) => v.shotId === s.shot_id);
      const item = truth.items[`video:${s.shot_id}`];
      const row = (res.video_shots || []).find((v) => v.shot_id === s.shot_id && v.is_canonical);
      return { ...plan, shotId: s.shot_id, title: plan?.title || s.shot_id,
        model: row?.model || plan?.model || '', duration: s.duration_seconds ? `${s.duration_seconds}s` : plan?.duration || '',
        fullPrompt: row?.prompt || plan?.fullPrompt || '', flowPrompt: row?.provider_prompt || plan?.flowPrompt || '',
        conditioningMode: row?.conditioning_mode || (row ? 'unknown' as const : plan?.conditioningMode),
        renderedVideo: mediaFile(item?.approvedUri) };
    });
    outputs.plates = (res.assets || []).filter((a) => a.category !== 'voice')
      .map((a) => mediaFile(a.media_uri)).filter((m): m is NonNullable<typeof m> => Boolean(m));
    outputs.soundstage.audioFiles = (res.audio_shots || []).filter((a) => a.is_canonical)
      .map((a) => mediaFile(a.audio_path)).filter((m): m is NonNullable<typeof m> => Boolean(m));
  }

  if (res.signals) {
    truth.pendingSignals = res.signals.map((s) => {
      const targetPrefix = ({ image_shot: 'db_img_', image_shots: 'db_img_', video_shot: 'db_vid_', video_shots: 'db_vid_', audio_shot: 'db_aud_', audio_shots: 'db_aud_', asset_take: 'db_ast_', asset_takes: 'db_ast_' } as Record<string, string>)[s.target_table];
      const itemMatch =
        (targetPrefix ? Object.values(truth.items).find((it) => it.candidates.some((c) => c.id === `${targetPrefix}${s.target_id}`)) : undefined) ||
        Object.values(truth.items).find((it) => it.dbAssetId === s.target_id) ||
        Object.values(truth.items).find((it) => it.title === s.target_id || it.id === s.target_id);
      return {
        id: String(s.id),
        targetItemId: itemMatch?.id || (s.shot_id ? `video:${s.shot_id}` : `${s.target_table}:${s.target_id}`),
        targetAgent: itemMatch?.ownerAgent || 'production_supervisor',
        action: (s.signal_type === 'modify' ? 'revise_prompt' : s.signal_type === 'lock' ? 'lock' : 'regenerate') as TruthSignal['action'],
        note: s.instruction || `${s.target_table} #${s.target_id}${s.dependents?.length ? ` (${s.dependents.length} dependent(s))` : ''}`,
        status: 'open' as const,
        createdAt: s.created_at || new Date().toISOString(),
      };
    });
  }

  const providerMeta = (provider: string): { label: string; unit: string } => {
    switch (provider) {
      case 'google_flow':
        return { label: 'Google Flow', unit: 'cr' };
      case 'elevenlabs':
        return { label: 'ElevenLabs', unit: 'cr' };
      case 'fish_audio':
        return { label: 'Fish Audio', unit: 'cr' };
      case 'human_mic':
        return { label: 'Human Mic', unit: 'takes' };
      default:
        return { label: provider.replace(/_/g, ' '), unit: 'cr' };
    }
  };

  // Hydrate credits from movie_memory.db's credits_summary when available (sole source of truth)
  if (credits && res.credits_summary) {
    const cs = res.credits_summary;
    if (cs.stages) {
      credits.stages = {
        stage1Script: Number(cs.stages.stage1Script) || 0,
        stage2Plates: Number(cs.stages.stage2Plates) || 0,
        stage3Keyframes: Number(cs.stages.stage3Keyframes) || 0,
        stage4Video: Number(cs.stages.stage4Video) || 0,
        stage5Audio: Number(cs.stages.stage5Audio) || 0,
      };
    }
    credits.generations = { ...(cs.generations || {}) };
    credits.details = { ...(cs.details || {}) };
    if (cs.by_provider) {
      credits.byProvider = cs.by_provider.map((p) => {
        const meta = providerMeta(p.provider);
        return {
          provider: p.provider,
          label: meta.label,
          unit: meta.unit,
          total: p.total,
          effective: p.effective,
          wasted: p.wasted,
          regens: p.regens,
          count: p.count,
          models: p.models || [],
          shots: p.shots || [],
        };
      });
    }
  } else if (credits) {
    const mergeStage = (
      rows: Array<{ key: string; credits?: number; model?: string }>,
      stageKey: StageCreditKey,
      prefix: string,
      hasDbRows = false
    ) => {
      const byKey = new Map<string, Array<{ credits: number; model?: string }>>();
      for (const r of rows) {
        if ((r.credits || 0) <= 0) continue;
        const arr = byKey.get(r.key) || [];
        arr.push({ credits: r.credits || 0, model: r.model });
        byKey.set(r.key, arr);
      }
      if (byKey.size === 0 && !hasDbRows) return;
      if (hasDbRows) {
        for (const k of Object.keys(credits.generations)) {
          if (k.startsWith(prefix)) {
            delete credits.generations[k];
            if (credits.details) delete credits.details[k];
          }
        }
      }
      for (const [k, takes] of byKey.entries()) {
        const last = takes[takes.length - 1];
        const totalForKey = takes.reduce((s, t) => s + t.credits, 0);
        const unitCost = last.credits;
        const regens = Math.max(0, takes.length - 1);
        credits.generations[k] = totalForKey;
        if (!credits.details) credits.details = {};
        credits.details[k] = { unitCost, regens, ...(last.model ? { model: last.model } : {}) };
      }
      credits.stages[stageKey] = Object.entries(credits.generations)
        .filter(([k]) => k.startsWith(prefix))
        .reduce((a, [, b]) => a + b, 0);
    };

    mergeStage(
      (res.image_shots || []).map((im) => ({
        key: `kf:${im.shot_id}:${im.frame_role === 'frame_N' ? 'FN' : 'F0'}`,
        credits: im.credits,
        model: im.model,
      })),
      'stage3Keyframes',
      'kf:'
    );
    mergeStage(
      (res.video_shots || []).map((v) => ({
        key: `video:${v.shot_id}`,
        credits: v.credits,
        model: v.model,
      })),
      'stage4Video',
      'video:',
      (res.video_shots || []).length > 0
    );
    mergeStage(
      (res.audio_shots || [])
        .filter((au) => (au as { provider?: string }).provider === 'google_flow')
        .map((au) => ({
          key: `audio:${au.shot_id}`,
          credits: au.credits,
          model: au.model,
        })),
      'stage5Audio',
      'audio:',
      (res.audio_shots || []).length > 0
    );

    const normalizeProvider = (rawProvider?: string, model?: string): string => {
      const p = String(rawProvider || '').trim().toLowerCase();
      if (p) return p;
      if (model && /^(omni|veo|nano[\s-]*banana|imagen)/i.test(model.trim())) {
        return 'google_flow';
      }
      return 'google_flow';
    };

    type ProviderAcc = {
      provider: string;
      label: string;
      unit: string;
      total: number;
      count: number;
      modelsMap: Map<string, { model: string; mediaType: 'Image' | 'Video' | 'Audio'; count: number; total: number }>;
    };
    const providerMap = new Map<string, ProviderAcc>();
    const addProviderRow = (
      mediaType: 'Image' | 'Video' | 'Audio',
      rawProvider?: string,
      rawModel?: string,
      rawCredits?: number
    ) => {
      const provider = normalizeProvider(rawProvider, rawModel);
      const model = String(rawModel || '').trim() || 'Unspecified';
      const cost = Number(rawCredits) || 0;
      const meta = providerMeta(provider);
      let acc = providerMap.get(provider);
      if (!acc) {
        acc = {
          provider,
          label: meta.label,
          unit: meta.unit,
          total: 0,
          count: 0,
          modelsMap: new Map(),
        };
        providerMap.set(provider, acc);
      }
      acc.count += 1;
      acc.total += cost;
      const mKey = `${mediaType}::${model}`;
      const mAcc = acc.modelsMap.get(mKey) || { model, mediaType, count: 0, total: 0 };
      mAcc.count += 1;
      mAcc.total += cost;
      acc.modelsMap.set(mKey, mAcc);
    };

    if (res.credits_summary?.by_provider) {
      credits.byProvider = res.credits_summary.by_provider.map((p) => {
        const meta = providerMeta(p.provider);
        return {
          provider: p.provider,
          label: meta.label,
          unit: meta.unit,
          total: p.total,
          effective: p.effective,
          wasted: p.wasted,
          regens: p.regens,
          count: p.count,
          models: p.models || [],
          shots: p.shots || [],
        };
      });
    } else {
      for (const im of res.image_shots || []) {
        addProviderRow('Image', (im as { provider?: string }).provider, im.model, im.credits);
      }
      for (const v of res.video_shots || []) {
        addProviderRow('Video', (v as { provider?: string }).provider, v.model, v.credits);
      }
      for (const au of res.audio_shots || []) {
        addProviderRow('Audio', (au as { provider?: string }).provider, au.model, au.credits);
      }

      credits.byProvider = Array.from(providerMap.values())
        .map((acc) => ({
          provider: acc.provider,
          label: acc.label,
          unit: acc.unit,
          total: acc.total,
          count: acc.count,
          models: Array.from(acc.modelsMap.values()).sort((a, b) => b.total - a.total || b.count - a.count),
        }))
        .sort((a, b) => b.total - a.total || b.count - a.count);
    }
  }
}

function syncTruthWithCreditsAndMirror(workdir: string, projectDir: string, truth: ProjectTruth): void {
  // movie_memory.db is the sole source of truth; skip legacy credits.json writes when DB exists
  if (fs.existsSync(path.join(projectDir, 'movie_memory.db'))) {
    return;
  }
  // 1. Two-way sync extra candidate takes into credits.json (legacy projects without movie_memory.db)
  const videoMdPath = path.join(projectDir, 'prompts', '04_cinematographer_video_prompts.md');
  const videoMd = fs.existsSync(videoMdPath) ? fs.readFileSync(videoMdPath, 'utf-8') : '';
  const credits = loadProjectCredits(projectDir, videoMd);
  const details = { ...(credits.details || {}) };
  const generations = { ...credits.generations };
  let creditsChanged = false;

  const itemToCreditKey = (item: TruthItem): { genKey: string; stageKey: StageCreditKey; prefix: string } | null => {
    if (item.category === 'video' && item.shotId) {
      return { genKey: `video:${item.shotId}`, stageKey: 'stage4Video', prefix: 'video:' };
    }
    if (item.category === 'keyframe') {
      return { genKey: item.id, stageKey: 'stage3Keyframes', prefix: 'kf:' };
    }
    if (item.category === 'asset' || item.category === 'prop') {
      const rel = item.approvedUri?.replace(/^assets\//, '') || item.id.split(':')[1];
      return { genKey: `plate:${rel}`, stageKey: 'stage2Plates', prefix: 'plate:' };
    }
    if (item.category === 'audio' && item.shotId) {
      return { genKey: `audio:${item.shotId}`, stageKey: 'stage5Audio', prefix: 'audio:' };
    }
    return null;
  };

  const touchedStages = new Set<StageCreditKey>();
  for (const item of Object.values(truth.items)) {
    if (item.candidates.length === 0) continue;
    const mapped = itemToCreditKey(item);
    if (!mapped) continue;
    const existing = details[mapped.genKey];
    const candidateCredits = item.candidates.find((c) => c.credits !== undefined)?.credits;
    const unitCost = candidateCredits ?? existing?.unitCost ?? 0;
    const minRegens = Math.max(0, item.candidates.length - 1);
    const nextRegens = Math.max(existing?.regens ?? 0, minRegens);
    const nextModel = item.candidates[item.candidates.length - 1]?.model || existing?.model;

    if (!existing || existing.regens !== nextRegens || existing.unitCost !== unitCost) {
      details[mapped.genKey] = nextModel
        ? { unitCost, regens: nextRegens, model: nextModel }
        : { unitCost, regens: nextRegens };
      generations[mapped.genKey] = unitCost * (1 + nextRegens);
      touchedStages.add(mapped.stageKey);
      creditsChanged = true;
    }
  }

  if (creditsChanged) {
    const stages = { ...credits.stages };
    const prefixes: Record<StageCreditKey, string> = {
      stage1Script: 'script:',
      stage2Plates: 'plate:',
      stage3Keyframes: 'kf:',
      stage4Video: 'video:',
      stage5Audio: 'audio:',
    };
    for (const sk of touchedStages) {
      const pref = prefixes[sk];
      stages[sk] = Object.entries(generations)
        .filter(([k]) => k.startsWith(pref))
        .reduce((a, [, b]) => a + b, 0);
    }
    const relProject = path.relative(workdir, projectDir);
    saveProjectCredits(workdir, relProject, { stages, generations, details });
  }
}

export function loadProjectTruth(
  workdir: string,
  projectName: string,
  outputs: Omit<ProjectOutputs, 'truth' | 'truthAssembleJson'>
): ProjectTruth {
  const projectDir = resolveSafeChild(workdir, projectName);
  const hasDb = fs.existsSync(path.join(projectDir, 'movie_memory.db'));
  const truthPath = path.join(projectDir, 'STUDIO_TRUTH.json');
  const now = new Date().toISOString();

  let truth: ProjectTruth = {
    project: projectName,
    version: 1,
    updatedAt: now,
    updatedBy: hasDb ? 'db:movie_memory' : 'system:seed',
    items: {},
    pendingSignals: [],
  };

  if (!hasDb && fs.existsSync(truthPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(truthPath, 'utf-8')) as ProjectTruth;
      if (parsed && typeof parsed === 'object' && parsed.items) {
        truth = {
          project: projectName,
          version: Number(parsed.version) || 1,
          updatedAt: parsed.updatedAt || now,
          updatedBy: parsed.updatedBy || 'system',
          items: parsed.items || {},
          pendingSignals: Array.isArray(parsed.pendingSignals) ? parsed.pendingSignals : [],
        };
      }
    } catch {
      // fallback to clean seed if corrupted
    }
  }

  let autoMutated = !hasDb && !fs.existsSync(truthPath);

  const ensureCandidate = (
    item: TruthItem,
    localUri: string,
    opts?: { flowHandle?: string; label?: string; model?: string; credits?: number; autoApproveIfFirst?: boolean }
  ) => {
    const normUri = localUri.replace(/\\/g, '/').replace(/^\/+/, '');
    let cand = item.candidates.find((c) => c.localUri === normUri);
    if (!cand) {
      cand = {
        id: `cand_${item.candidates.length + 1}_${path.basename(normUri).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)}`,
        localUri: normUri,
        flowHandle: opts?.flowHandle,
        label: opts?.label || `Take ${item.candidates.length + 1}`,
        model: opts?.model,
        credits: opts?.credits,
        createdAt: now,
        createdBy: 'filesystem',
      };
      item.candidates.push(cand);
      item.updatedAt = now;
      autoMutated = true;

      if (item.candidates.length === 1 && opts?.autoApproveIfFirst) {
        item.selectedCandidateId = cand.id;
        item.approvedUri = cand.localUri;
        item.approvedFlowHandle = cand.flowHandle || item.approvedFlowHandle;
        if (item.status === 'draft') {
          item.status = 'approved';
          item.approvedAt = now;
        }
      } else if (item.candidates.length > 1 && item.status !== 'locked') {
        item.status = 'pending_review';
      }
    } else if (opts?.flowHandle && !cand.flowHandle) {
      cand.flowHandle = opts.flowHandle;
    }
    cand.mediaUrl = toMediaUrl(projectName, cand.localUri);
  };

  // 1. Seed / sync Stage 1 Scene beats
  for (const shot of outputs.scripts.pairedShots) {
    const id = `scene:${shot.shotId}`;
    if (!truth.items[id]) {
      truth.items[id] = {
        id,
        category: 'scene',
        shotId: shot.shotId,
        title: `${shot.shotId} — ${shot.sceneTitle || 'Script Beat'}`,
        ownerAgent: 'screenwriter',
        status: shot.en?.dialogue || shot.ar?.dialogue ? 'approved' : 'draft',
        dependsOn: [],
        approvedPrompt: shot.en?.dialogue || shot.ar?.dialogue || '',
        approvedAt: now,
        candidates: [],
        updatedAt: now,
      };
      autoMutated = true;
    }
  }

  // 2. Seed / sync Stage 2 Plates (plus multi-take discovery)
  const plateIds: string[] = [];
  for (const plate of outputs.plates) {
    const info = plateItemIdFromName(plate.name);
    if (!plateIds.includes(info.id)) plateIds.push(info.id);
    if (!truth.items[info.id]) {
      truth.items[info.id] = {
        id: info.id,
        category: info.category,
        title: info.title,
        ownerAgent: 'art_director',
        status: 'draft',
        dependsOn: [],
        candidates: [],
        updatedAt: now,
      };
      autoMutated = true;
    }
    const { takeLabel } = stripTakeSuffix(path.basename(plate.name, plate.ext));
    ensureCandidate(truth.items[info.id], `assets/${plate.relPath}`, {
      label: takeLabel || 'Master Plate',
      model: 'Nano Banana Pro',
      credits: 0,
      autoApproveIfFirst: true,
    });
  }

  // Build video lookup & conditioning modes
  const videoByShot = new Map<string, VideoPromptItem>();
  for (const vp of outputs.videoPrompts) {
    vp.conditioningMode = inferVideoConditioningMode(vp);
    videoByShot.set(vp.shotId, vp);
  }

  // 3. Seed / sync Stage 3 Keyframes (respecting conditioningMode!)
  for (const kf of outputs.keyframes) {
    const cleanShotId = kf.shotId.replace(/_frame_[0Nn](?:__take\d+)?$/i, '');
    const vp = videoByShot.get(cleanShotId);
    const savedVideoItem = truth.items[`video:${cleanShotId}`];
    const condMode = savedVideoItem?.conditioningMode || inferVideoConditioningMode(vp);

    const needsF0 =
      condMode === 'start_end_frames' ||
      condMode === 'start_frame_only' ||
      Boolean(kf.frame0 || kf.frame0Prompt || kf.frame0FlowPrompt);
    const needsFN =
      condMode === 'start_end_frames' ||
      Boolean(kf.frameN || kf.frameNPrompt || kf.frameNFlowPrompt);

    if (needsF0) {
      const f0Id = `kf:${cleanShotId}:F0`;
      if (!truth.items[f0Id] && !hasDb) {
        truth.items[f0Id] = {
          id: f0Id,
          category: 'keyframe',
          shotId: cleanShotId,
          title: `${cleanShotId} — Frame 0 (Start)`,
          ownerAgent: 'keyframe_artist',
          status: 'draft',
          dependsOn: [...plateIds.slice(0, 3)],
          approvedFlowHandle: vp?.firstFrame,
          approvedPrompt: kf.frame0FlowPrompt || kf.frame0Prompt,
          candidates: [],
          updatedAt: now,
        };
        autoMutated = true;
      }
      if (kf.frame0 && truth.items[f0Id]) {
        ensureCandidate(truth.items[f0Id], `assets/${kf.frame0.relPath}`, {
          flowHandle: vp?.firstFrame,
          label: 'Frame 0',
          model: 'Nano Banana Pro',
          credits: 0,
          autoApproveIfFirst: true,
        });
      }
    }

    if (needsFN) {
      const fnId = `kf:${cleanShotId}:FN`;
      if (!truth.items[fnId] && !hasDb) {
        truth.items[fnId] = {
          id: fnId,
          category: 'keyframe',
          shotId: cleanShotId,
          title: `${cleanShotId} — Frame N (End)`,
          ownerAgent: 'keyframe_artist',
          status: 'draft',
          dependsOn: [`kf:${cleanShotId}:F0`],
          approvedFlowHandle: vp?.lastFrame,
          approvedPrompt: kf.frameNFlowPrompt || kf.frameNPrompt,
          candidates: [],
          updatedAt: now,
        };
        autoMutated = true;
      }
      if (kf.frameN && truth.items[fnId]) {
        ensureCandidate(truth.items[fnId], `assets/${kf.frameN.relPath}`, {
          flowHandle: vp?.lastFrame,
          label: 'Frame N',
          model: 'Nano Banana Pro',
          credits: 0,
          autoApproveIfFirst: true,
        });
      }
    }
  }

  // 4. Seed / sync Stage 4 Videos
  for (const vp of outputs.videoPrompts) {
    const vidId = `video:${vp.shotId}`;
    const condMode = truth.items[vidId]?.conditioningMode || inferVideoConditioningMode(vp);
    vp.conditioningMode = condMode;

    const deps: string[] = [];
    if (condMode === 'start_end_frames') {
      deps.push(`kf:${vp.shotId}:F0`, `kf:${vp.shotId}:FN`);
    } else if (condMode === 'start_frame_only') {
      deps.push(`kf:${vp.shotId}:F0`);
    } else if (condMode === 'reference_images') {
      deps.push(...plateIds.slice(0, 3));
    }

    if (!truth.items[vidId]) {
      truth.items[vidId] = {
        id: vidId,
        category: 'video',
        shotId: vp.shotId,
        title: `${vp.shotId} — Video (${vp.model})`,
        ownerAgent: 'cinematographer',
        status: 'draft',
        conditioningMode: condMode,
        dependsOn: deps,
        approvedPrompt: vp.flowPrompt || vp.fullPrompt,
        candidates: [],
        updatedAt: now,
      };
      autoMutated = true;
    } else {
      truth.items[vidId].conditioningMode = condMode;
      truth.items[vidId].dependsOn = deps;
    }

    if (vp.renderedVideo) {
      const unitCr = outputs.credits.details?.[`video:${vp.shotId}`]?.unitCost ?? 10;
      ensureCandidate(truth.items[vidId], `assets/${vp.renderedVideo.relPath}`, {
        label: 'Render 1',
        model: vp.model,
        credits: unitCr,
        autoApproveIfFirst: true,
      });
    }
  }

  // 5. Seed / sync Stage 5 Audio cues
  for (const cue of outputs.soundstage.cues) {
    const audId = `audio:${cue.shotId}`;
    if (!truth.items[audId]) {
      truth.items[audId] = {
        id: audId,
        category: 'audio',
        shotId: cue.shotId,
        title: `${cue.shotId} — Dual Audio & SFX`,
        ownerAgent: 'voice_director',
        status: 'draft',
        dependsOn: [`scene:${cue.shotId}`],
        approvedPrompt: cue.dx,
        candidates: [],
        updatedAt: now,
      };
      autoMutated = true;
    }
  }

  // 6. Scan assets/ for any multi-take files ONLY in legacy projects without movie_memory.db
  if (!hasDb) {
  const assetsDir = path.join(projectDir, 'assets');
  for (const fullFile of listAllAssetFiles(assetsDir)) {
    const ext = path.extname(fullFile).toLowerCase();
    const relFromProj = path.relative(projectDir, fullFile).split(path.sep).join('/');
    const baseName = path.basename(fullFile, ext);
    const { baseStem, takeLabel } = stripTakeSuffix(baseName);
    if (!takeLabel) continue;

    if (IMG_EXTS.has(ext)) {
      const kfMatch = baseStem.match(/^(SCENE_\d+[A-Z]*_SHOT_\d+)_frame_(0|N)$/i);
      if (kfMatch) {
        const targetId = `kf:${kfMatch[1].toUpperCase()}:F${kfMatch[2].toUpperCase()}`;
        if (truth.items[targetId]) {
          ensureCandidate(truth.items[targetId], relFromProj, {
            label: takeLabel,
            model: 'Nano Banana Pro',
            credits: 0,
          });
        }
      }
    } else if (VID_EXTS.has(ext)) {
      const vidMatch = baseStem.match(/(SCENE_\d+[A-Z]*_SHOT_\d+)/i);
      if (vidMatch) {
        const shotId = vidMatch[1].toUpperCase();
        const targetId = `video:${shotId}`;
        if (truth.items[targetId]) {
          const unitCr = outputs.credits.details?.[`video:${shotId}`]?.unitCost ?? 10;
          ensureCandidate(truth.items[targetId], relFromProj, {
            label: takeLabel,
            model: truth.items[targetId].candidates[0]?.model || 'Omni 1.1 Flash',
            credits: unitCr,
          });
        }
      }
    } else if (AUD_EXTS.has(ext)) {
      const audMatch = baseStem.match(/(SCENE_\d+[A-Z]*_SHOT_\d+)/i);
      if (audMatch) {
        const targetId = `audio:${audMatch[1].toUpperCase()}`;
        if (truth.items[targetId]) {
          ensureCandidate(truth.items[targetId], relFromProj, {
            label: takeLabel,
            model: 'Fish Audio s2.1-pro-free',
            credits: 0,
          });
        }
      }
    }
  }
  }

  // Hydrate mediaUrl on all existing candidates
  for (const item of Object.values(truth.items)) {
    for (const c of item.candidates) {
      c.mediaUrl = toMediaUrl(projectName, c.localUri);
    }
  }

  computeStaleFlags(truth);
  overlayDbSignals(workdir, projectDir, truth, outputs.credits, outputs);

  if (autoMutated) {
    syncTruthWithCreditsAndMirror(workdir, projectDir, truth);
  }

  return truth;
}

export function applyTruthAction(
  workdir: string,
  projectName: string,
  outputs: Omit<ProjectOutputs, 'truth' | 'truthAssembleJson'>,
  payload: TruthActionPayload
): { truth: ProjectTruth; highlightAgent?: AgentId; summaryMessage: string } {
  const projectDir = resolveSafeChild(workdir, projectName);
  const truth = loadProjectTruth(workdir, projectName, outputs);
  const now = new Date().toISOString();
  let highlightAgent: AgentId | undefined;
  let summaryMessage = 'Updated STUDIO_TRUTH.json';

  if (payload.type === 'select_candidate') {
    const item = truth.items[payload.itemId];
    if (!item) throw new Error(`Unknown TruthItem: ${payload.itemId}`);
    const cand = item.candidates.find((c) => c.id === payload.candidateId);
    if (!cand) throw new Error(`Unknown candidate ${payload.candidateId} on ${payload.itemId}`);

    item.selectedCandidateId = cand.id;
    item.approvedUri = cand.localUri;
    if (payload.flowHandle !== undefined) {
      cand.flowHandle = payload.flowHandle;
    }
    item.approvedFlowHandle = cand.flowHandle || item.approvedFlowHandle;
    if (payload.humanNote !== undefined) item.humanNote = payload.humanNote;

    if (payload.lock) {
      item.status = 'locked';
      item.approvedAt = now;
    } else if (payload.approve !== false) {
      item.status = 'approved';
      item.approvedAt = now;
    }
    item.updatedAt = now;
    highlightAgent = item.ownerAgent;
    summaryMessage = `Selected ${cand.label || cand.id} for ${item.id} (${item.status})`;
  } else if (payload.type === 'set_status') {
    const item = truth.items[payload.itemId];
    if (!item) throw new Error(`Unknown TruthItem: ${payload.itemId}`);
    item.status = payload.status;
    if (payload.humanNote !== undefined) item.humanNote = payload.humanNote;
    if (payload.approvedFlowHandle !== undefined) item.approvedFlowHandle = payload.approvedFlowHandle;
    if (payload.status === 'approved' || payload.status === 'locked') {
      item.approvedAt = now;
      if (!item.approvedUri && item.candidates[0]) {
        item.selectedCandidateId = item.selectedCandidateId || item.candidates[0].id;
        const chosen = item.candidates.find((c) => c.id === item.selectedCandidateId) || item.candidates[0];
        item.approvedUri = chosen.localUri;
        item.approvedFlowHandle = chosen.flowHandle || item.approvedFlowHandle;
      }
    }
    item.updatedAt = now;
    highlightAgent = item.ownerAgent;
    summaryMessage = `Marked ${item.id} as ${payload.status}`;
  } else if (payload.type === 'create_signal') {
    const item = truth.items[payload.targetItemId];
    const targetAgent: AgentId = payload.targetAgent || item?.ownerAgent || 'production_supervisor';
    const sig: TruthSignal = {
      id: `sig_${Date.now().toString(36)}`,
      targetItemId: payload.targetItemId,
      targetAgent,
      action: payload.action,
      note: payload.note.trim(),
      requestedCount: payload.requestedCount,
      status: 'open',
      createdAt: now,
    };
    truth.pendingSignals.unshift(sig);
    if (item && (payload.action === 'regenerate' || payload.action === 'revise_prompt' || payload.action === 'review_options')) {
      item.status = 'needs_regen';
      item.humanNote = payload.note.trim();
      item.updatedAt = now;
    } else if (item && payload.action === 'lock') {
      item.status = 'locked';
      item.approvedAt = now;
      item.updatedAt = now;
    }
    highlightAgent = targetAgent;
    summaryMessage = `Signal → ${targetAgent}: ${payload.action} on ${payload.targetItemId}`;
  } else if (payload.type === 'resolve_signal') {
    const sig = truth.pendingSignals.find((s) => s.id === payload.signalId);
    if (!sig) throw new Error(`Signal not found: ${payload.signalId}`);
    sig.status = 'resolved';
    sig.resolvedAt = now;
    sig.resolutionSummary = payload.resolutionSummary;
    highlightAgent = sig.targetAgent;
    summaryMessage = `Resolved signal ${sig.id} (${sig.targetItemId})`;
  } else if (payload.type === 'update_conditioning') {
    const item = truth.items[payload.itemId];
    if (!item) throw new Error(`Unknown TruthItem: ${payload.itemId}`);
    item.conditioningMode = payload.conditioningMode;
    if (item.shotId) {
      if (payload.conditioningMode === 'start_end_frames') {
        item.dependsOn = [`kf:${item.shotId}:F0`, `kf:${item.shotId}:FN`];
      } else if (payload.conditioningMode === 'start_frame_only') {
        item.dependsOn = [`kf:${item.shotId}:F0`];
        // Clean up unused FN draft item if it has 0 rendered candidates
        const fnId = `kf:${item.shotId}:FN`;
        if (truth.items[fnId] && truth.items[fnId].candidates.length === 0) {
          delete truth.items[fnId];
        }
      } else {
        item.dependsOn = Object.keys(truth.items)
          .filter((k) => k.startsWith('asset:') || k.startsWith('prop:'))
          .slice(0, 3);
        for (const side of ['F0', 'FN']) {
          const kfId = `kf:${item.shotId}:${side}`;
          if (truth.items[kfId] && truth.items[kfId].candidates.length === 0) {
            delete truth.items[kfId];
          }
        }
      }
    }
    item.updatedAt = now;
    highlightAgent = 'cinematographer';
    summaryMessage = `Set ${item.id} conditioning to ${payload.conditioningMode}`;
  } else if (payload.type === 'add_candidate') {
    const item = truth.items[payload.itemId];
    if (!item) throw new Error(`Unknown TruthItem: ${payload.itemId}`);
    const normUri = payload.localUri.replace(/\\/g, '/').replace(/^\/+/, '');
    const cand: TruthCandidate = {
      id: `cand_${item.candidates.length + 1}_${Date.now().toString(36).slice(-4)}`,
      localUri: normUri,
      mediaUrl: toMediaUrl(projectName, normUri),
      flowHandle: payload.flowHandle,
      label: payload.label || `Take ${item.candidates.length + 1}`,
      model: payload.model,
      credits: payload.credits,
      createdAt: now,
      createdBy: payload.createdBy || 'human',
    };
    item.candidates.push(cand);
    if (item.status !== 'locked') {
      item.status = item.candidates.length > 1 ? 'pending_review' : 'approved';
      if (item.candidates.length === 1) {
        item.selectedCandidateId = cand.id;
        item.approvedUri = cand.localUri;
        item.approvedFlowHandle = cand.flowHandle;
        item.approvedAt = now;
      }
    }
    item.updatedAt = now;
    highlightAgent = item.ownerAgent;
    summaryMessage = `Added candidate ${cand.label} to ${item.id}`;
  } else if (payload.type === 'update_image_shot') {
    summaryMessage = `Updated image_shot #${payload.id} to ${payload.status}`;
  } else if (payload.type === 'update_asset') {
    const item = truth.items[payload.itemId];
    if (item) {
      item.status = payload.status === 'locked' ? 'locked' : payload.status === 'rejected' ? 'needs_regen' : payload.status === 'approved' ? 'approved' : 'draft';
      if (payload.mediaUri) item.approvedUri = payload.mediaUri;
      item.updatedAt = now;
    }
    summaryMessage = `Updated asset ${payload.assetId} to ${payload.status}`;
  } else if (payload.type === 'update_video_shot') {
    summaryMessage = `Updated video_shot #${payload.id} to ${payload.status}`;
  } else if (payload.type === 'update_audio_shot') {
    summaryMessage = `Updated audio_shot #${payload.id} to ${payload.status}`;
  }

  truth.version += 1;
  truth.updatedAt = now;
  truth.updatedBy = 'human:studio_ui';
  computeStaleFlags(truth);

  // Persist directly into movie_memory.db (sole source of truth) + signals table
  const dbPath = path.join(projectDir, 'movie_memory.db');
  if (fs.existsSync(dbPath)) {
    if (payload.type === 'set_status' || payload.type === 'select_candidate') {
      const targetItem = truth.items[payload.itemId];
      if (targetItem) {
        const mapped = mapTruthItemToDbTarget(targetItem.id, targetItem);
        const dbStatus = mapTruthStatusToDb(targetItem.status);
        const activeCand =
          targetItem.candidates.find((c) => c.id === targetItem.selectedCandidateId) ||
          targetItem.candidates[targetItem.candidates.length - 1];
        if (activeCand?.dbId && (targetItem.category === 'keyframe' || targetItem.category === 'video' || targetItem.category === 'audio')) {
          const takeTable =
            targetItem.category === 'keyframe'
              ? 'image_shot'
              : targetItem.category === 'video'
              ? 'video_shot'
              : 'audio_shot';
          const takeArgs = ['db-update', '--db', dbPath, '--type', takeTable, '--id', String(activeCand.dbId), '--status', dbStatus];
          if (targetItem.humanNote) takeArgs.push('--note', targetItem.humanNote);
          runDbCli(workdir, takeArgs);
        } else {
          const args = ['db-update', '--db', dbPath, '--type', mapped.table, '--id', mapped.targetId, '--status', dbStatus];
          if (targetItem.humanNote) args.push('--note', targetItem.humanNote);
          runDbCli(workdir, args);
        }
        if (payload.type === 'set_status' && payload.status === 'needs_regen') {
          const sigArgs = [
            'db-signal-add', '--db', dbPath,
            '--table', mapped.table, '--target-id', mapped.targetId,
            '--type', 'regenerate',
            '--instruction', targetItem.humanNote || `Regenerate ${targetItem.id}`,
          ];
          if (mapped.sceneId) sigArgs.push('--scene-id', mapped.sceneId);
          if (mapped.shotId) sigArgs.push('--shot-id', mapped.shotId);
          runDbCli(workdir, sigArgs, true);
        }
      }
    } else if (payload.type === 'create_signal') {
      const targetItem = truth.items[payload.targetItemId];
      const mapped = mapTruthItemToDbTarget(payload.targetItemId, targetItem);
      const sigType = payload.action === 'revise_prompt' ? 'modify' : payload.action === 'lock' ? 'lock' : 'regenerate';
      const sigArgs = [
        'db-signal-add', '--db', dbPath,
        '--table', mapped.table, '--target-id', mapped.targetId,
        '--type', sigType,
        '--instruction', payload.note.trim(),
      ];
      if (mapped.sceneId) sigArgs.push('--scene-id', mapped.sceneId);
      if (mapped.shotId) sigArgs.push('--shot-id', mapped.shotId);
      runDbCli(workdir, sigArgs, true);
      if (targetItem && (payload.action === 'regenerate' || payload.action === 'revise_prompt')) {
        runDbCli(workdir, ['db-update', '--db', dbPath, '--type', mapped.table, '--id', mapped.targetId, '--status', 'rejected', '--note', payload.note.trim()]);
      } else if (targetItem && payload.action === 'lock') {
        runDbCli(workdir, ['db-update', '--db', dbPath, '--type', mapped.table, '--id', mapped.targetId, '--status', 'locked']);
      }
    } else if (payload.type === 'resolve_signal') {
      if (/^\d+$/.test(payload.signalId)) {
        runDbCli(workdir, ['db-signal-done', '--db', dbPath, '--id', payload.signalId], true);
      }
    } else if (payload.type === 'update_image_shot') {
      runDbCli(workdir, ['db-update', '--db', dbPath, '--type', 'image_shot', '--id', String(payload.id), '--status', payload.status]);
    } else if (payload.type === 'update_asset') {
      const args = ['db-update', '--db', dbPath, '--type', 'asset', '--id', payload.assetId, '--status', payload.status];
      if (payload.mediaUri) args.push('--media-uri', payload.mediaUri);
      runDbCli(workdir, args);
    } else if (payload.type === 'update_video_shot') {
      runDbCli(workdir, ['db-update', '--db', dbPath, '--type', 'video_shot', '--id', String(payload.id), '--status', payload.status]);
    } else if (payload.type === 'update_audio_shot') {
      runDbCli(workdir, ['db-update', '--db', dbPath, '--type', 'audio_shot', '--id', String(payload.id), '--status', payload.status]);
    }
    dbQueryCache.delete(dbPath);
    overlayDbSignals(workdir, projectDir, truth);
  }

  syncTruthWithCreditsAndMirror(workdir, projectDir, truth);

  return { truth, highlightAgent, summaryMessage };
}
