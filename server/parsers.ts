import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import matter from 'gray-matter';
import {
  buildTruthAssemblePayload,
  inferVideoConditioningMode,
  loadProjectTruth,
} from './truth.js';
import type {
  AgentId,
  AgentNode,
  AssemblePayloadItem,
  DAGEdge,
  DualScriptPair,
  KeyframePair,
  McpServerUsage,
  MediaFile,
  ProjectCredits,
  ProjectOutputs,
  ProjectSummary,
  ScriptShot,
  SkillInfo,
  SoundCueItem,
  StageCreditKey,
  StudioGraph,
  VideoPromptItem,
} from './types.js';

export const AGENT_ORDER: AgentId[] = [
  'production_supervisor',
  'showrunner',
  'screenwriter',
  'art_director',
  'voice_director',
  'cinematographer',
  'keyframe_artist',
  'sound_designer',
];

const AGENT_META: Record<AgentId, { role: string; mascotProp: string }> = {
  production_supervisor: { role: 'Supervisor & Co-Director', mascotProp: 'Clapperboard' },
  showrunner: { role: 'Narrative Architect', mascotProp: 'Storybook' },
  screenwriter: { role: 'Dialogue Screenwriter', mascotProp: 'Typewriter' },
  art_director: { role: 'Visual & Asset Locks', mascotProp: 'Palette' },
  voice_director: { role: 'Voice & TTS Director', mascotProp: 'Studio Mic' },
  cinematographer: { role: 'Director of Photography', mascotProp: 'Cinema Camera' },
  keyframe_artist: { role: 'Keyframe Artist', mascotProp: 'Paintbrush' },
  sound_designer: { role: 'Soundstage Editor', mascotProp: 'Headphones' },
};

export const STUDIO_EDGES: DAGEdge[] = [
  { from: 'production_supervisor', to: 'showrunner', label: 'Beats & Twists', bidirectional: true },
  { from: 'production_supervisor', to: 'screenwriter', label: 'Script & Dialogue', bidirectional: true },
  { from: 'production_supervisor', to: 'art_director', label: 'Asset Locks', bidirectional: true },
  { from: 'production_supervisor', to: 'voice_director', label: 'Voice & TTS', bidirectional: true },
  { from: 'production_supervisor', to: 'cinematographer', label: 'Shots & Video', bidirectional: true },
  { from: 'production_supervisor', to: 'keyframe_artist', label: 'Frame 0 / Frame N', bidirectional: true },
  { from: 'production_supervisor', to: 'sound_designer', label: '4-Stem Audio', bidirectional: true },
  { from: 'cinematographer', to: 'keyframe_artist', label: 'Shot Framing', bidirectional: true },
];

const IMG_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];
const VID_EXTS = ['.mp4', '.mov', '.webm'];
const AUD_EXTS = ['.wav', '.mp3', '.m4a', '.ogg'];

export function resolveSafeChild(root: string, rel: string): string {
  const base = path.resolve(root);
  const target = path.resolve(base, rel);
  if (!target.startsWith(base + path.sep)) {
    throw new Error(`Invalid path outside root: ${rel}`);
  }
  return target;
}

export function getPluginCandidates(workdir: string): string[] {
  const home = os.homedir();
  const envPlugin = process.env.OPENFRAME_PLUGIN_DIR?.trim();
  const raw = [
    ...(envPlugin ? [path.resolve(envPlugin)] : []),
    path.join(workdir, '.agents', 'plugins', 'openframe-animation-harness'),
    path.join(workdir, '.agents', 'plugins', 'antigravity-animation-studio'),
    path.join(workdir, '.agents'),
    path.join(home, '.gemini', 'config', 'plugins', 'openframe-animation-harness'),
    path.join(home, '.gemini', 'config', 'plugins', 'antigravity-animation-studio'),
    path.join(home, '.gemini', 'antigravity-cli', 'plugins', 'openframe-animation-harness'),
    path.join(home, '.agents', 'plugins', 'openframe-animation-harness'),
  ];
  return Array.from(new Set(raw));
}

export function resolveCliPath(workdir: string): string | null {
  for (const base of getPluginCandidates(workdir)) {
    const cli = path.join(base, 'tools', 'studio_toolkit', 'cli.py');
    if (fs.existsSync(cli)) return cli;
  }
  return null;
}

export function resolveAgentsAndSkillsRoots(workdir: string): {
  agentsRoot: string | null;
  skillsRoot: string | null;
} {
  const candidates = [...getPluginCandidates(workdir), workdir];

  let agentsRoot: string | null = null;
  let skillsRoot: string | null = null;

  for (const base of candidates) {
    const aDir = path.join(base, 'agents');
    if (!agentsRoot && fs.existsSync(aDir) && fs.statSync(aDir).isDirectory()) {
      agentsRoot = aDir;
    }
    const sDir = path.join(base, 'skills');
    if (!skillsRoot && fs.existsSync(sDir) && fs.statSync(sDir).isDirectory()) {
      skillsRoot = sDir;
    }
  }
  return { agentsRoot, skillsRoot };
}

function parsePrimarySkillsFromBody(body: string): string[] {
  const match = body.match(/##\s+Primary Skills\s*\r?\n([\s\S]*?)(?=\r?\n##\s+|$)/i);
  if (!match) return [];
  const lines = match[1].split(/\r?\n/);
  const skills: string[] = [];
  for (const line of lines) {
    const m = line.match(/^\s*[-*]\s+`?([a-z0-9_-]+)`?/i);
    if (m) skills.push(m[1]);
  }
  return skills;
}

const FLOW_TOOLS_BY_AGENT: Partial<Record<AgentId, string[]>> = {
  production_supervisor: [
    'flow_status',
    'flow_new_project',
    'flow_assets',
    'flow_character',
    'flow_generate',
    'flow_wait',
    'flow_download',
    'flow_continue',
    'flow_edit',
    'flow_narrate',
    'flow_assemble',
    'flow_transcribe',
    'flow_captions',
  ],
  art_director: ['flow_generate', 'flow_character', 'flow_character_edit', 'flow_assets'],
  keyframe_artist: ['flow_generate', 'flow_assets'],
  cinematographer: ['flow_generate', 'flow_continue', 'flow_edit', 'flow_techniques', 'flow_wait'],
  voice_director: ['flow_voices', 'flow_narrate', 'flow_transcribe'],
  sound_designer: ['flow_assemble', 'flow_captions'],
};

function isFlowMcpConnected(skills: SkillInfo[]): boolean {
  const mcpDir = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'mcp', 'flow');
  return (
    fs.existsSync(mcpDir) ||
    skills.some((s) => s.name === 'exec-google-flow' || s.name === 'google-flow-execution')
  );
}

function extractMcpServers(
  agentId: AgentId,
  body: string,
  primarySkills: string[],
  skills: SkillInfo[]
): McpServerUsage[] {
  const servers: McpServerUsage[] = [];
  const lines = body.split(/\r?\n/);

  // 1. Google Flow MCP (flow)
  const bodyFlowTools = Array.from(new Set(body.match(/\bflow_[a-z_]+\b/g) || [])).sort();
  const mappedFlowTools = FLOW_TOOLS_BY_AGENT[agentId] || [];
  const flowConnected = isFlowMcpConnected(skills);
  const usesFlow =
    bodyFlowTools.length > 0 ||
    primarySkills.includes('google-flow-execution') ||
    primarySkills.includes('exec-google-flow') ||
    (flowConnected && mappedFlowTools.length > 0);

  if (usesFlow) {
    const flowInstructions: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (
        trimmed &&
        (/\bflow_[a-z_]+\b/.test(trimmed) ||
          /Google Flow MCP/i.test(trimmed) ||
          /FLOW COMPOSER/i.test(trimmed) ||
          /exec-google-flow/i.test(trimmed))
      ) {
        flowInstructions.push(trimmed.replace(/^[-*]\s+/, ''));
      }
    }
    if (flowInstructions.length === 0 && flowConnected) {
      flowInstructions.push(
        agentId === 'production_supervisor'
          ? 'Connected to Google Flow MCP (`flow`) — Coordinator dispatches all `flow_*` tool calls.'
          : 'Routed via Coordinator to connected Google Flow MCP (`flow`) using `exec-google-flow`.'
      );
    }
    const mergedTools = Array.from(new Set([...bodyFlowTools, ...mappedFlowTools])).sort();
    servers.push({
      server: 'flow',
      displayName: 'Google Flow MCP (flow)',
      tools: mergedTools,
      instructions: Array.from(new Set(flowInstructions)),
    });
  }

  // 2. Fish Audio MCP / API (fish-audio)
  if (
    /\bfish[-_ ]audio\b|\btext_to_speech\b|\bs2\.1-pro-free\b|\bexec-fish-audio\b/i.test(body) ||
    primarySkills.includes('fish-audio-api') ||
    primarySkills.includes('exec-fish-audio') ||
    agentId === 'voice_director'
  ) {
    const fishTools = Array.from(new Set(body.match(/\b(?:text_to_speech)\b/g) || []));
    const fishInstructions: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (
        trimmed &&
        (/fish[-_ ]audio/i.test(trimmed) ||
          /text_to_speech/i.test(trimmed) ||
          /s2\.1-pro-free/i.test(trimmed) ||
          /MCP Tool Call/i.test(trimmed))
      ) {
        fishInstructions.push(trimmed.replace(/^[-*]\s+/, ''));
      }
    }
    servers.push({
      server: 'fish-audio',
      displayName: 'Fish Audio MCP & Neural TTS',
      tools: fishTools.length > 0 ? fishTools : ['text_to_speech'],
      instructions: Array.from(new Set(fishInstructions)),
    });
  }

  // 3. ElevenLabs MCP / SFX (elevenlabs)
  if (
    /\bexec-elevenlabs\b|\belevenlabs\b/i.test(body) ||
    primarySkills.includes('exec-elevenlabs')
  ) {
    const elInstructions: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && /elevenlabs/i.test(trimmed)) {
        elInstructions.push(trimmed.replace(/^[-*]\s+/, ''));
      }
    }
    servers.push({
      server: 'elevenlabs',
      displayName: 'ElevenLabs MCP (SFX & Voice)',
      tools: ['sound_generation', 'text_to_speech'],
      instructions: Array.from(new Set(elInstructions)),
    });
  }

  return servers;
}

export function loadStudioGraph(workdir: string): StudioGraph {
  const { agentsRoot, skillsRoot } = resolveAgentsAndSkillsRoots(workdir);

  const skills: SkillInfo[] = [];
  if (skillsRoot) {
    const entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(skillsRoot, entry.name, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const raw = fs.readFileSync(skillFile, 'utf-8');
      const parsed = matter(raw);
      skills.push({
        name: String(parsed.data.name || entry.name),
        description: String(parsed.data.description || ''),
        content: parsed.content.trim(),
        rawContent: raw,
        filePath: skillFile,
      });
    }
    skills.sort((a, b) => a.name.localeCompare(b.name));
  }

  const allSkillNames = skills.map((s) => s.name);
  const agentsMap = new Map<AgentId, AgentNode>();

  if (agentsRoot) {
    const files = fs.readdirSync(agentsRoot).filter((f) => f.endsWith('.md'));
    for (const file of files) {
      const fullPath = path.join(agentsRoot, file);
      const raw = fs.readFileSync(fullPath, 'utf-8');
      const parsed = matter(raw);
      const id = String(parsed.data.name || path.basename(file, '.md')) as AgentId;
      if (!AGENT_ORDER.includes(id)) continue;
      const meta = AGENT_META[id];
      const primarySkills = parsePrimarySkillsFromBody(parsed.content);
      const trimmedBody = parsed.content.trim();
      agentsMap.set(id, {
        id,
        name: id,
        role: meta.role,
        mascotProp: meta.mascotProp,
        description: String(parsed.data.description || ''),
        model: String(parsed.data.model || 'inherit'),
        primarySkills,
        allSkills: allSkillNames,
        filePath: fullPath,
        body: trimmedBody,
        mcpServers: extractMcpServers(id, trimmedBody, primarySkills, skills),
      });
    }
  }

  // Ensure all 8 agents are present even if a workdir has partial .agents
  const agents: AgentNode[] = AGENT_ORDER.map((id) => {
    const existing = agentsMap.get(id);
    if (existing) return existing;
    const meta = AGENT_META[id];
    return {
      id,
      name: id,
      role: meta.role,
      mascotProp: meta.mascotProp,
      description: `${meta.role} agent`,
      model: 'inherit',
      primarySkills: [],
      allSkills: allSkillNames,
      filePath: agentsRoot ? path.join(agentsRoot, `${id}.md`) : '',
      body: '',
      mcpServers: [],
    };
  });

  return {
    workdir,
    agentsRoot,
    skillsRoot,
    agents,
    skills,
    edges: STUDIO_EDGES,
  };
}

export function updateAgentSkillsOnDisk(
  workdir: string,
  agentName: string,
  primarySkills: string[],
  model?: string
): AgentNode {
  if (!AGENT_ORDER.includes(agentName as AgentId)) {
    throw new Error(`Unknown agent: ${agentName}`);
  }
  const { agentsRoot } = resolveAgentsAndSkillsRoots(workdir);
  if (!agentsRoot) {
    throw new Error(`No agents directory found in workdir: ${workdir}`);
  }
  const filePath = resolveSafeChild(agentsRoot, `${agentName}.md`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Agent file not found: ${filePath}`);
  }

  const raw = fs.readFileSync(filePath, 'utf-8');
  const parsed = matter(raw);
  if (model) {
    parsed.data.model = model;
  }

  const cleanSkills = Array.from(new Set(primarySkills.map((s) => s.trim()).filter(Boolean)));
  const skillBullets = cleanSkills.map((s) => `- \`${s}\``).join('\n');
  let body = parsed.content;

  if (/##\s+Primary Skills\s*\r?\n[\s\S]*?(?=\r?\n##\s+|$)/i.test(body)) {
    body = body.replace(
      /(##\s+Primary Skills\s*\r?\n)[\s\S]*?(?=\r?\n##\s+|$)/i,
      `$1${skillBullets}${skillBullets ? '\n' : ''}`
    );
  } else {
    body = `${body.trimEnd()}\n\n## Primary Skills\n${skillBullets}\n`;
  }

  const updated = matter.stringify(body.trimStart(), parsed.data);
  fs.writeFileSync(filePath, updated, 'utf-8');

  const graph = loadStudioGraph(workdir);
  const found = graph.agents.find((a) => a.id === agentName);
  if (!found) throw new Error(`Failed to reload agent ${agentName}`);
  return found;
}

export function updateSkillOnDisk(workdir: string, skillName: string, newRawContent: string): SkillInfo {
  if (!skillName || /[\\/]|\.\./.test(skillName)) {
    throw new Error(`Invalid skill name: ${skillName}`);
  }
  const { skillsRoot } = resolveAgentsAndSkillsRoots(workdir);
  if (!skillsRoot) {
    throw new Error(`No skills directory found in workdir: ${workdir}`);
  }
  const skillFile = resolveSafeChild(skillsRoot, path.join(skillName, 'SKILL.md'));
  if (!fs.existsSync(skillFile)) {
    throw new Error(`Skill file not found: ${skillFile}`);
  }
  fs.writeFileSync(skillFile, newRawContent, 'utf-8');
  const parsed = matter(newRawContent);
  return {
    name: String(parsed.data.name || skillName),
    description: String(parsed.data.description || ''),
    content: parsed.content.trim(),
    rawContent: newRawContent,
    filePath: skillFile,
  };
}

function listFilesRecursive(dir: string, exts?: string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, exts));
    } else if (!exts || exts.includes(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results.sort();
}

function toMediaFile(projectName: string, assetsRoot: string, fullPath: string): MediaFile {
  const relToAssets = path.relative(assetsRoot, fullPath).split(path.sep).join('/');
  const stat = fs.statSync(fullPath);
  return {
    name: path.basename(fullPath),
    relPath: relToAssets,
    url: `/api/media/${encodeURIComponent(projectName)}/${relToAssets.split('/').map(encodeURIComponent).join('/')}`,
    ext: path.extname(fullPath).toLowerCase(),
    size: stat.size,
  };
}

function isStudioProjectDir(dir: string): boolean {
  return (
    fs.existsSync(path.join(dir, 'movie_memory.db')) ||
    fs.existsSync(path.join(dir, 'SERIES_BIBLE.md')) ||
    fs.existsSync(path.join(dir, 'prompts'))
  );
}

export function resolveProjectDir(workdir: string, projectName: string): string {
  if (isStudioProjectDir(workdir) && projectName === path.basename(workdir)) {
    return workdir;
  }
  return resolveSafeChild(workdir, projectName);
}

export function discoverProjectDirs(workdir: string): string[] {
  if (!fs.existsSync(workdir)) return [];
  if (isStudioProjectDir(workdir)) return [workdir];
  const dirs: string[] = [];
  for (const entry of fs.readdirSync(workdir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'target') {
      continue;
    }
    const pDir = path.join(workdir, entry.name);
    if (isStudioProjectDir(pDir)) {
      dirs.push(pDir);
      continue;
    }
    try {
      for (const sub of fs.readdirSync(pDir, { withFileTypes: true })) {
        if (!sub.isDirectory() || sub.name.startsWith('.') || sub.name === 'node_modules' || sub.name === 'target') continue;
        const subDir = path.join(pDir, sub.name);
        if (isStudioProjectDir(subDir)) dirs.push(subDir);
      }
    } catch {
      // ignore unreadable subdirs
    }
  }
  return dirs;
}

function estimateTotalShots(pDir: string, scripts: string[], prompts: string[], frame0Count: number): number {
  const scriptsDir = path.join(pDir, 'scripts');
  const promptsDir = path.join(pDir, 'prompts');

  // 1. Prefer English or any script file with explicit SCENE_XX_SHOT_XX markers
  const prioritizedScripts = [...scripts].sort((a, b) => {
    const aEn = /en|english/i.test(a) ? 0 : 1;
    const bEn = /en|english/i.test(b) ? 0 : 1;
    return aEn - bEn || a.localeCompare(b);
  });
  for (const sFile of prioritizedScripts) {
    const full = path.join(scriptsDir, sFile);
    if (!fs.statSync(full).isFile()) continue;
    const matches = fs.readFileSync(full, 'utf-8').match(/(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+/gi);
    if (matches && matches.length > 0) {
      return new Set(matches).size;
    }
  }

  // 2. Fallback to keyframe or video prompt markdowns
  for (const pName of ['03_keyframe_and_storyboard_prompts.md', '04_cinematographer_video_prompts.md']) {
    const pMatch = prompts.find((p) => p.includes(pName.replace(/\.md$/, '')) || path.basename(p) === pName);
    if (pMatch) {
      const matches = fs.readFileSync(path.join(promptsDir, pMatch), 'utf-8').match(/(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+/gi);
      if (matches && matches.length > 0) {
        return new Set(matches).size;
      }
    }
  }

  return Math.max(frame0Count, 14);
}

const discoverCache = new Map<string, { ts: number; data: ProjectSummary[] }>();
const outputsCache = new Map<string, { ts: number; data: ProjectOutputs }>();
const CACHE_TTL_MS = 2000;

export function invalidateProjectCache(projectName?: string): void {
  discoverCache.clear();
  if (projectName) {
    for (const k of outputsCache.keys()) {
      if (k.endsWith(`::${projectName}`)) outputsCache.delete(k);
    }
  } else {
    outputsCache.clear();
  }
}

export function discoverProjects(workdir: string): ProjectSummary[] {
  const cached = discoverCache.get(workdir);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }
  if (!fs.existsSync(workdir)) return [];
  const entries = fs.readdirSync(workdir, { withFileTypes: true });
  const candidates: { name: string; dir: string }[] = [];

  if (isStudioProjectDir(workdir)) {
    candidates.push({ name: path.basename(workdir), dir: workdir });
  } else {
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'target') {
        continue;
      }
      const pDir = path.join(workdir, entry.name);
      if (isStudioProjectDir(pDir)) {
        candidates.push({ name: entry.name, dir: pDir });
        continue;
      }
      // Discover 1-level-nested versioned project folders (e.g. DayInTheLifeArchive/v1)
      const subEntries = fs.readdirSync(pDir, { withFileTypes: true });
      for (const sub of subEntries) {
        if (!sub.isDirectory() || sub.name.startsWith('.')) continue;
        const subDir = path.join(pDir, sub.name);
        if (isStudioProjectDir(subDir)) {
          candidates.push({ name: `${entry.name}/${sub.name}`, dir: subDir });
        }
      }
    }
  }

  const projects: ProjectSummary[] = [];

  for (const { name, dir: pDir } of candidates) {
    const hasBible = fs.existsSync(path.join(pDir, 'SERIES_BIBLE.md'));
    const scriptsDir = path.join(pDir, 'scripts');
    const promptsDir = path.join(pDir, 'prompts');
    const assetsDir = path.join(pDir, 'assets');

    const scripts = fs.existsSync(scriptsDir)
      ? listFilesRecursive(scriptsDir, ['.txt', '.md'])
          .map((f) => path.relative(scriptsDir, f))
          .filter((rel) => !path.basename(rel).startsWith('.'))
      : [];
    const prompts = fs.existsSync(promptsDir)
      ? listFilesRecursive(promptsDir, ['.md']).map((f) => path.relative(promptsDir, f))
      : [];

    const rootImgs = fs.existsSync(assetsDir)
      ? fs
          .readdirSync(assetsDir, { withFileTypes: true })
          .filter((e) => e.isFile() && IMG_EXTS.includes(path.extname(e.name).toLowerCase()))
      : [];
    const plateFiles = listFilesRecursive(path.join(assetsDir, 'plates'), IMG_EXTS);
    const keyframeFiles = listFilesRecursive(path.join(assetsDir, 'keyframes'), IMG_EXTS);
    const frame0Set = new Set(
      keyframeFiles
        .map((f) =>
          path
            .basename(f)
            .match(/^((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)_frame_0(?:(?:__|_|-)[^.]+)?\./i)?.[1]
            ?.toUpperCase()
        )
        .filter((x): x is string => Boolean(x))
    );
    const frameNSet = new Set(
      keyframeFiles
        .map((f) =>
          path
            .basename(f)
            .match(/^((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)_frame_N(?:(?:__|_|-)[^.]+)?\./i)?.[1]
            ?.toUpperCase()
        )
        .filter((x): x is string => Boolean(x))
    );
    const frame0Count = frame0Set.size;
    const frameNCount = frameNSet.size;
    const videoFiles = [
      ...listFilesRecursive(path.join(assetsDir, 'videos'), VID_EXTS),
      ...listFilesRecursive(path.join(assetsDir, 'renders'), VID_EXTS),
    ];
    const audioFiles = listFilesRecursive(path.join(assetsDir, 'audio'), AUD_EXTS);

    const totalShots = estimateTotalShots(pDir, scripts, prompts, frame0Count);
    const platesCount = rootImgs.length + plateFiles.length;

    // Inspect STUDIO_TRUTH.json if present for openSignalsCount & conditioningMode-aware Stage 3 requirements
    let requiredF0 = totalShots;
    let requiredFN = totalShots;
    let openSignalsCount = 0;
    const truthFile = path.join(pDir, 'STUDIO_TRUTH.json');
    if (!fs.existsSync(path.join(pDir, 'movie_memory.db')) && fs.existsSync(truthFile)) {
      try {
        const rawTruth = JSON.parse(fs.readFileSync(truthFile, 'utf-8')) as {
          items?: Record<string, { category?: string; conditioningMode?: string }>;
          pendingSignals?: { status?: string }[];
        };
        openSignalsCount = (rawTruth.pendingSignals || []).filter((s) => s.status === 'open').length;
        const vidItems = Object.values(rawTruth.items || {}).filter((i) => i.category === 'video');
        if (vidItems.length > 0) {
          requiredF0 = vidItems.filter(
            (v) => !v.conditioningMode || v.conditioningMode === 'start_end_frames' || v.conditioningMode === 'start_frame_only'
          ).length;
          requiredFN = vidItems.filter(
            (v) => !v.conditioningMode || v.conditioningMode === 'start_end_frames'
          ).length;
        }
      } catch {
        // ignore
      }
    }

    const totalRequiredKf = requiredF0 + requiredFN;
    const stage1Done = hasBible && scripts.length > 0;
    const stage2Done = platesCount > 0;
    const stage3Done =
      totalShots > 0 &&
      frame0Count >= requiredF0 &&
      frameNCount >= requiredFN;
    const stage4Done = totalShots > 0 && videoFiles.length >= totalShots;
    const stage5Done = totalShots > 0 && audioFiles.length >= totalShots;

    const stageScores = [
      stage1Done ? 1 : hasBible || scripts.length > 0 ? 0.5 : 0,
      stage2Done ? 1 : 0,
      totalRequiredKf > 0
        ? Math.min(1, (Math.min(frame0Count, requiredF0) + Math.min(frameNCount, requiredFN)) / totalRequiredKf)
        : 1,
      totalShots > 0 ? Math.min(1, videoFiles.length / totalShots) : 0,
      totalShots > 0 ? Math.min(1, audioFiles.length / (totalShots * 2)) : 0,
    ];
    const overallPercent = Math.round((stageScores.reduce((a, b) => a + b, 0) / 5) * 100);

    const videoMdPath = path.join(promptsDir, '04_cinematographer_video_prompts.md');
    const videoMd = fs.existsSync(videoMdPath) ? fs.readFileSync(videoMdPath, 'utf-8') : '';
    const credits = loadProjectCredits(pDir, videoMd);
    const totalCredits =
      credits.stages.stage1Script +
      credits.stages.stage2Plates +
      credits.stages.stage3Keyframes +
      credits.stages.stage4Video +
      credits.stages.stage5Audio;
    let wasteCredits = 0;
    let totalRegens = 0;
    for (const entry of Object.values(credits.details || {})) {
      if (entry.model === 'human_mic') continue;
      wasteCredits += entry.wastedCredits ?? entry.unitCost * entry.regens;
      totalRegens += entry.regens;
    }

    projects.push({
      name,
      path: pDir,
      hasSeriesBible: hasBible,
      scriptsCount: scripts.length,
      promptsCount: prompts.length,
      overallPercent,
      totalCredits,
      wasteCredits,
      totalRegens,
      stageCredits: credits.stages,
      openSignalsCount,
      stages: {
        stage1Script: {
          done: stage1Done,
          label: 'Script & Bible',
          count: scripts.length + (hasBible ? 1 : 0),
          total: Math.max(3, scripts.length + 1),
        },
        stage2Plates: {
          done: stage2Done,
          label: 'Asset Plates',
          count: platesCount,
          total: Math.max(platesCount, 8),
        },
        stage3Keyframes: {
          done: stage3Done,
          label: 'Keyframes (F0/FN)',
          frame0: frame0Count,
          frameN: frameNCount,
          totalShots,
          requiredF0,
          requiredFN,
        },
        stage4Video: {
          done: stage4Done,
          label: 'Video Clips',
          count: videoFiles.length,
          total: totalShots,
        },
        stage5Audio: {
          done: stage5Done,
          label: 'Dual Audio',
          count: audioFiles.length,
          total: totalShots * 2,
        },
      },
    });
    if (fs.existsSync(path.join(pDir, 'movie_memory.db'))) {
      const outputs = loadProjectOutputs(workdir, name);
      const summary = projects[projects.length - 1];
      const truth = outputs.truth;
      if (!truth) throw new Error(`Missing database snapshot for ${name}`);
      const items = Object.values(truth.items);
      const canonical = (item: typeof items[number]) => item.candidates.some((c) => c.isCanonical && c.mediaUrl);
      const videos = items.filter((it) => it.category === 'video');
      const imageRequired = (side: 'F0' | 'FN') => outputs.videoPrompts.filter((v) =>
        side === 'F0'
          ? v.conditioningMode === 'start_end_frames' || v.conditioningMode === 'start_frame_only'
          : v.conditioningMode === 'start_end_frames'
      );
      const completeFrames = (side: 'F0' | 'FN') => imageRequired(side).filter((v) =>
        truth.items[`kf:${v.shotId}:${side}`]?.candidates.some((c) => c.isCanonical && c.mediaUrl)
      ).length;
      const plates = items.filter((it) => it.dbAssetId && it.assetCategory !== 'voice');
      const voices = items.filter((it) => it.category === 'audio' && !it.id.startsWith('sfx:'));
      const unknownModes = outputs.videoPrompts.filter((v) => v.conditioningMode === 'unknown').length;
      summary.stages.stage2Plates = { done: plates.length > 0 && plates.every(canonical), label: 'Asset Plates', count: plates.filter(canonical).length, total: plates.length };
      summary.stages.stage3Keyframes = {
        done: !unknownModes && completeFrames('F0') === imageRequired('F0').length && completeFrames('FN') === imageRequired('FN').length,
        label: unknownModes ? `Keyframes (${unknownModes} unknown modes)` : 'Keyframes (F0/FN)', frame0: completeFrames('F0'), frameN: completeFrames('FN'),
        totalShots: outputs.keyframes.length, requiredF0: imageRequired('F0').length, requiredFN: imageRequired('FN').length,
      };
      summary.stages.stage4Video = { done: videos.length > 0 && videos.filter(canonical).length === outputs.videoPrompts.length, label: 'Video Clips', count: videos.filter(canonical).length, total: outputs.videoPrompts.length };
      summary.stages.stage5Audio = { done: voices.length > 0 && voices.every(canonical), label: 'Dialogue Slots', count: voices.filter(canonical).length, total: voices.length };
      summary.stageCredits = outputs.credits.stages;
      summary.totalCredits = Object.values(outputs.credits.stages).reduce((a, b) => a + b, 0);
      summary.wasteCredits = Object.values(outputs.credits.details || {}).reduce((a, b) => a + (b.wastedCredits || 0), 0);
      summary.totalRegens = Object.values(outputs.credits.details || {}).reduce((a, b) => a + b.regens, 0);
      summary.openSignalsCount = truth.pendingSignals.filter((s) => s.status === 'open').length;
      const kf = summary.stages.stage3Keyframes;
      const kfTotal = (kf.requiredF0 || 0) + (kf.requiredFN || 0);
      const ratio = (count: number, total: number) => total ? count / total : 0;
      summary.overallPercent = Math.round(100 / 5 * (
        Number(summary.stages.stage1Script.done) +
        ratio(summary.stages.stage2Plates.count, summary.stages.stage2Plates.total) +
        (unknownModes ? 0 : kfTotal ? (kf.frame0 + kf.frameN) / kfTotal : 1) +
        ratio(summary.stages.stage4Video.count, summary.stages.stage4Video.total) +
        ratio(summary.stages.stage5Audio.count, summary.stages.stage5Audio.total)
      ));
    }
  }

  const sorted = projects.sort((a, b) => b.overallPercent - a.overallPercent || a.name.localeCompare(b.name));
  discoverCache.set(workdir, { ts: Date.now(), data: sorted });
  return sorted;
}

function isSpeakerLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.endsWith(':')) return false;
  if (/^(?:Visual|كادر|Format|Tone|Sync Lock|Visual Style|Color Palette|Character Design|Expression Locks|Key Props|Audio Tone|الستايل البصري|باليت الألوان|تصميم الشخصية|الريأكشنات المعتمدة|الإكسسوارات|نبرة الصوت|Prompts sent|API cost|Lines written by hand|Status):/i.test(trimmed)) {
    return false;
  }
  return (
    /^(?:Protagonist|Narrator|صوت\s+\S+|[A-Z][A-Za-z0-9 _'-]{1,25}\s*\([^)]*\))\s*:$/i.test(trimmed) ||
    /^(?:Protagonist|صوت\s+البطل[ة]?)\s*(?:\([^)]*\))?:$/i.test(trimmed)
  );
}

function parseProseSceneScript(raw: string): ScriptShot[] {
  const lines = raw.split(/\r?\n/);
  const scenes: ScriptShot[] = [];
  let current: ScriptShot | null = null;
  let sceneIndex = 0;
  let inDialogueBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const sceneMatch = trimmed.match(/^(Scene\s+\d+[A-Z]*\s*:.*|المشهد\s+[^\s:]+\s*:.*)$/i);
    if (sceneMatch) {
      if (current) scenes.push(current);
      sceneIndex += 1;
      current = {
        shotId: `SCENE_${String(sceneIndex).padStart(2, '0')}`,
        sceneTitle: sceneMatch[1].trim(),
        duration: 'Scene Beat',
        spokenDuration: '—',
        visual: '',
        speaker: '',
        tone: '',
        dialogue: '',
      };
      inDialogueBlock = false;
      continue;
    }

    if (!current || !trimmed) {
      if (!trimmed) inDialogueBlock = false;
      continue;
    }

    if (/^\(?(?:Visual|كادر):/i.test(trimmed)) {
      inDialogueBlock = false;
      const cleaned = trimmed.replace(/^\(?(?:Visual|كادر):\s*/i, '').replace(/\)$/, '').trim();
      current.visual = current.visual ? `${current.visual}\n${cleaned}` : cleaned;
    } else if (isSpeakerLine(trimmed)) {
      inDialogueBlock = true;
      if (!current.speaker) current.speaker = trimmed;
    } else if (inDialogueBlock) {
      if (trimmed.startsWith('(') && trimmed.endsWith(')') && !trimmed.includes('V.O.')) {
        const cleaned = trimmed.slice(1, -1).trim();
        current.visual = current.visual ? `${current.visual}\n${cleaned}` : cleaned;
        inDialogueBlock = false;
      } else {
        current.dialogue = current.dialogue ? `${current.dialogue}\n${trimmed}` : trimmed;
      }
    } else if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
      const cleaned = trimmed.slice(1, -1).trim();
      current.visual = current.visual ? `${current.visual}\n${cleaned}` : cleaned;
    } else if (current.visual) {
      current.visual = `${current.visual}\n${trimmed}`;
    }
  }

  if (current) scenes.push(current);
  return scenes;
}

function parseScriptFile(raw: string): ScriptShot[] {
  if (!raw.trim()) return [];
  if (!/\[SCENE_\d+[A-Z]*_SHOT_\d+/i.test(raw)) {
    return parseProseSceneScript(raw);
  }

  const lines = raw.split(/\r?\n/);
  let currentScene = '';
  const shots: ScriptShot[] = [];
  let current: ScriptShot | null = null;
  let mode: 'none' | 'visual' | 'dialogue' = 'none';

  for (const line of lines) {
    const trimmed = line.trim();
    const sceneMatch = trimmed.match(/^(Scene\s+\d+[A-Z]*:.+|المشهد\s+.+)$/i);
    if (sceneMatch) {
      currentScene = sceneMatch[1].trim();
      mode = 'none';
      continue;
    }

    const shotMatch = trimmed.match(
      /^\[(SCENE_\d+[A-Z]*_SHOT_\d+)\s*\|\s*(?:Duration|Target):\s*([^|]+?)(?:\|\s*(?:Spoken:\s*)?(.*))?\]$/i
    );
    if (shotMatch) {
      if (current) shots.push(current);
      current = {
        shotId: shotMatch[1].trim().toUpperCase(),
        sceneTitle: currentScene,
        duration: shotMatch[2].trim(),
        spokenDuration: shotMatch[3]?.trim() || '',
        visual: '',
        speaker: '',
        tone: '',
        dialogue: '',
      };
      mode = 'none';
      continue;
    }

    if (!current) continue;

    if (/^(Visual:|كادر:)/i.test(trimmed)) {
      mode = 'visual';
      current.visual = trimmed.replace(/^(Visual:|كادر:)\s*/i, '').trim();
    } else if (isSpeakerLine(trimmed)) {
      mode = 'dialogue';
      current.speaker = trimmed;
    } else if (mode === 'dialogue' && trimmed.startsWith('(') && trimmed.endsWith(')') && !current.tone) {
      current.tone = trimmed;
    } else if (mode === 'dialogue' && trimmed) {
      current.dialogue = current.dialogue ? `${current.dialogue} ${trimmed}` : trimmed;
    } else if (mode === 'visual' && trimmed) {
      current.visual = `${current.visual}\n${trimmed}`;
    }
  }

  if (current) shots.push(current);
  return shots;
}

function parseFlowExecutionBlock(flowBlock: string): {
  model?: string;
  flowDuration?: number;
  resolution?: string;
  firstFrame?: string;
  lastFrame?: string;
  referenceImages?: string[];
  onScreenText?: boolean;
  flowPrompt: string;
} {
  const model = flowBlock.match(/model:\s*"([^"]+)"/i)?.[1];
  const durRaw = flowBlock.match(/duration:\s*(\d+)/i)?.[1];
  const flowDuration = durRaw ? Number.parseInt(durRaw, 10) : undefined;
  const resolution = flowBlock.match(/resolution:\s*"([^"]+)"/i)?.[1];
  const firstFrame = flowBlock.match(/first_frame:\s*"([^"]+)"/i)?.[1];
  const lastFrame = flowBlock.match(/last_frame:\s*"([^"]+)"/i)?.[1];
  const onScreenRaw = flowBlock.match(/on_screen_text:\s*(true|false)/i)?.[1];
  const onScreenText = onScreenRaw ? onScreenRaw.toLowerCase() === 'true' : undefined;

  let referenceImages: string[] | undefined;
  const refsRaw = flowBlock.match(/reference_images:\s*(\[[^\]]*\])/i)?.[1];
  if (refsRaw) {
    try {
      const parsed = JSON.parse(refsRaw);
      if (Array.isArray(parsed)) {
        referenceImages = parsed.map(String);
      }
    } catch {
      const quoted = Array.from(refsRaw.matchAll(/"([^"]+)"/g)).map((m) => m[1]);
      if (quoted.length > 0) referenceImages = quoted;
    }
  }

  const flowPrompt =
    flowBlock.match(/\[FLOW COMPOSER PROMPT\]:\s*([\s\S]*)$/i)?.[1]?.trim() || '';

  return {
    model,
    flowDuration,
    resolution,
    firstFrame,
    lastFrame,
    referenceImages,
    onScreenText,
    flowPrompt,
  };
}

function extractTaskAndFlowFromKeyframeSubSection(sub: string): {
  prompt: string;
  flowPrompt?: string;
  refs?: string[];
} {
  let flowPrompt: string | undefined;
  let refs: string[] | undefined;
  let taskRegion = sub;

  const flowMatch = sub.match(/```(?:text)?\r?\n(\[FLOW COMPOSER EXECUTION\]:[\s\S]*?)\r?\n```/);
  if (flowMatch) {
    const parsedFlow = parseFlowExecutionBlock(flowMatch[1]);
    flowPrompt = parsedFlow.flowPrompt || undefined;
    refs = parsedFlow.referenceImages;
    taskRegion = sub.slice(0, flowMatch.index);
  }

  // Use first ```text opening up to the last closing ``` in taskRegion
  // so nested ``` snippets (like DayInTheLifeArchive Shot 14's terminal card) stay intact.
  const openMatch = taskRegion.match(/```(?:text)?\r?\n/);
  let prompt = '';
  if (openMatch && openMatch.index !== undefined) {
    const startIdx = openMatch.index + openMatch[0].length;
    const lastCloseIdx = taskRegion.lastIndexOf('```');
    if (lastCloseIdx > startIdx) {
      prompt = taskRegion.slice(startIdx, lastCloseIdx).trim();
    } else {
      prompt = taskRegion.slice(startIdx).trim();
    }
  }

  return { prompt, flowPrompt, refs };
}

export function parseKeyframesMarkdown(raw: string): Map<string, Partial<KeyframePair>> {
  const result = new Map<string, Partial<KeyframePair>>();
  if (!raw.trim()) return result;

  // 1. Parse Quick-Batch 14-Shot Storyboard Prompts if present (e.g. DayInTheLifeArchive/v1)
  const storyboardMatches = raw.matchAll(
    /^\d+\.\s+\*\*`((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)`[^*]*\*\*\s*(.+)$/gm
  );
  for (const m of storyboardMatches) {
    const shotId = m[1].toUpperCase();
    const existing = result.get(shotId) || { shotId };
    existing.storyboardPrompt = m[2].trim();
    result.set(shotId, existing);
  }

  // 2. Parse per-shot Frame 0 / Frame N sections (v2 `### 1. ...`, v1 `#### Shot 1: ...`, episodic `### Shot 1 — ...`)
  const sections = raw.split(
    /\r?\n(?=(?:###\s+(?:\d+\.|Shot\s+\d+\s*[—:-])|####\s+Shot\s+\d+:)\s+`(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+`)/
  );
  for (const sec of sections) {
    const headerMatch = sec.match(
      /^(?:###\s+(?:\d+\.|Shot\s+\d+\s*[—:-])|####\s+Shot\s+\d+:)\s+`((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)`(?:\s*\(([^)]+)\))?/
    );
    if (!headerMatch) continue;
    const shotId = headerMatch[1].toUpperCase();
    const metaStr = headerMatch[2] || '';
    const duration = metaStr.match(/Duration:\s*`?([^|`)]+)`?/i)?.[1]?.trim();
    const sceneIndex = metaStr.match(/Scene Index:\s*`?(\d+)`?/i)?.[1]?.trim();

    const frame0SplitIdx = sec.search(
      /\r?\n#{4,5}\s+(?:Pass 3A\b|`(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+(?:_frame_0`|`\s*—\s*Start Frame))/i
    );
    const frameNSplitIdx = sec.search(
      /\r?\n#{4,5}\s+(?:Pass 3B\b|`(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+(?:_frame_N`|`\s*—\s*End Frame))/i
    );

    let frame0Sub = '';
    let frameNSub = '';
    if (frame0SplitIdx !== -1 && frameNSplitIdx !== -1 && frameNSplitIdx > frame0SplitIdx) {
      frame0Sub = sec.slice(frame0SplitIdx, frameNSplitIdx);
      frameNSub = sec.slice(frameNSplitIdx);
    } else if (frame0SplitIdx !== -1) {
      frame0Sub = sec.slice(frame0SplitIdx);
    } else if (frameNSplitIdx !== -1) {
      frameNSub = sec.slice(frameNSplitIdx);
    }

    const existing = result.get(shotId) || { shotId };
    if (duration) existing.duration = duration;
    if (sceneIndex) existing.sceneIndex = sceneIndex;

    if (frame0Sub) {
      const f0 = extractTaskAndFlowFromKeyframeSubSection(frame0Sub);
      if (f0.prompt) existing.frame0Prompt = f0.prompt;
      if (f0.flowPrompt) existing.frame0FlowPrompt = f0.flowPrompt;
      if (f0.refs) existing.frame0Refs = f0.refs;
    }
    if (frameNSub) {
      const fN = extractTaskAndFlowFromKeyframeSubSection(frameNSub);
      if (fN.prompt) existing.frameNPrompt = fN.prompt;
      if (fN.flowPrompt) existing.frameNFlowPrompt = fN.flowPrompt;
      if (fN.refs) existing.frameNRefs = fN.refs;
    }

    result.set(shotId, existing);
  }

  return result;
}

function parseVideoPromptsMarkdown(raw: string, videos: MediaFile[]): VideoPromptItem[] {
  if (!raw.trim()) return [];
  const items: VideoPromptItem[] = [];
  const sections = raw.split(/\r?\n(?=###\s+(?:\d+\.\s+|Shot\s+\d+\s*[—:-]\s*)?`(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+`)/);

  for (const sec of sections) {
    // Format A (v2): ### 1. `SCENE_01_SHOT_01` (`Veo 3.1 - Lite` | Flow: `8s`, Trim to `6.5s` | Join: ...)
    const v2Header = sec.match(/^###\s+(?:\d+\.\s+|Shot\s+\d+\s*[—:-]\s*)`((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)`\s*\(([^)]+)\)/);
    // Format B (v1): ### `SCENE_01_SHOT_01` — Title (`9:00 AM`)
    const v1Header = sec.match(/^###\s+`((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)`\s*(?:—|-)\s*([^\r\n]+)/);

    if (!v2Header && !v1Header) continue;

    const shotId = (v2Header?.[1] || v1Header?.[1] || '').toUpperCase();
    const renderedVideo = videos.find((v) =>
      new RegExp(`(^|[^A-Z0-9])${shotId}([^A-Z0-9]|$)`, 'i').test(v.name)
    );

    if (v2Header) {
      const metaStr = v2Header[2];
      const metaParts = metaStr.split('|').map((s) => s.trim());
      const headerModel = metaParts[0]?.replace(/`/g, '') || 'Omni 1.1 Flash';
      const durationPart = (metaParts.find((p) => /Flow:|Trim|\d+s/i.test(p)) || '').replace(/`/g, '');
      const joinPart = metaParts.find((p) => /Join:/i.test(p))?.replace(/Join:\s*/i, '').replace(/`/g, '') || '';

      const fullMatch = sec.match(/\*\*(?:Full Technical Video Prompt[^:]*|\[FLOW COMPOSER PROMPT\]):\*\*\s*\r?\n\s*```text\r?\n([\s\S]*?)```/);
      const flowExecMatch = sec.match(/`\[FLOW COMPOSER EXECUTION\]`:\*\*\s*\r?\n\s*```text\r?\n([\s\S]*?)```/);
      const flowBlock = flowExecMatch ? flowExecMatch[1] : '';
      const parsedFlow = parseFlowExecutionBlock(flowBlock);

      const bulletModel = sec.match(/model:\s*"([^"]+)"/i)?.[1]?.trim();
      const bulletDur = sec.match(/duration:\s*(\d+)/i)?.[1];
      const condMatch = sec.match(/\*\*Conditioning\s*\(`?(start_end_frames|start_frame_only|reference_images|chain_continue|text_only)`?\):/i)?.[1] as
        | VideoPromptItem['conditioningMode']
        | undefined;
      const bulletFirstFrame = sec.match(/first_frame:\s*"([^"]+)"/i)?.[1]?.trim();
      const bulletLastFrame = sec.match(/last_frame:\s*"([^"]+)"/i)?.[1]?.trim();

      const resolvedModel = parsedFlow.model || bulletModel || headerModel;
      const flowDurFromHeader = durationPart.match(/Flow:\s*(\d+)s/i)?.[1];
      const flowDuration =
        parsedFlow.flowDuration ??
        (flowDurFromHeader ? Number.parseInt(flowDurFromHeader, 10) : bulletDur ? Number.parseInt(bulletDur, 10) : 8);

      items.push({
        shotId,
        title: `${shotId} (${resolvedModel})`,
        model: resolvedModel,
        duration: durationPart || `${flowDuration}s`,
        flowDuration,
        resolution: parsedFlow.resolution,
        joinType: joinPart,
        conditioningMode: condMatch,
        fullPrompt: fullMatch ? fullMatch[1].trim() : '',
        flowPrompt: parsedFlow.flowPrompt,
        firstFrame: parsedFlow.firstFrame || bulletFirstFrame,
        lastFrame: parsedFlow.lastFrame || bulletLastFrame,
        referenceImages: parsedFlow.referenceImages,
        onScreenText: parsedFlow.onScreenText,
        renderedVideo,
      });
    } else if (v1Header) {
      const subtitle = v1Header[2].replace(/`/g, '').trim();
      const trimMatch = sec.match(/\*\*Master Trim Duration:\*\*\s*`?([^`\n]+)/i)?.[1]?.trim() || '8s';
      const joinPart = sec.match(/\*\*Transition Out:\*\*\s*([^\n]+)/i)?.[1]?.replace(/\*\*/g, '').trim() || '';
      const onScreenRaw = sec.match(/\*\*`on_screen_text`:\*\*\s*`?(true|false)`?/i)?.[1];

      const omniMatch = sec.match(
        /####\s+A\.\s+Gemini Omni[^\n]*\r?\n\s*```text\r?\n([\s\S]*?)```/i
      );
      const veoMatch = sec.match(
        /####\s+B\.\s+Google Veo[^\n]*\r?\n\s*```text\r?\n([\s\S]*?)```/i
      );

      const omniPrompt = omniMatch ? omniMatch[1].trim() : '';
      const veoPrompt = veoMatch ? veoMatch[1].trim() : '';
      const flowDuration =
        Number.parseInt(trimMatch.match(/Omni duration:\s*(\d+)/i)?.[1] || '', 10) ||
        Math.min(8, Math.max(4, Math.ceil(Number.parseFloat(trimMatch) || 8)));

      items.push({
        shotId,
        title: `${shotId} — ${subtitle}`,
        model: 'Omni 1.1 Flash / Veo 3.1',
        duration: trimMatch.replace(/`/g, ''),
        flowDuration,
        joinType: joinPart,
        fullPrompt: omniPrompt || veoPrompt,
        flowPrompt: veoPrompt ? '' : omniPrompt,
        veoPrompt: veoPrompt || undefined,
        onScreenText: onScreenRaw ? onScreenRaw.toLowerCase() === 'true' : undefined,
        renderedVideo,
      });
    }
  }

  return items;
}

function parseSoundstageCues(raw: string): SoundCueItem[] {
  if (!raw.trim()) return [];
  const cues: SoundCueItem[] = [];
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    if (!line.startsWith('| `SCENE_')) continue;
    const cols = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim().replace(/`/g, '').replace(/<br\s*\/?>/gi, ' | '));

    if (cols.length >= 8) {
      cues.push({
        shotId: cols[0],
        globalTc: cols[1],
        duration: cols[2],
        dx: cols[3],
        amb: cols[4],
        sfx: cols[5],
        mx: cols[6],
        inlineTags: cols[7],
      });
    } else if (cols.length === 2) {
      // Support DayInTheLifeArchive/v1 2-column Inline Audio Tags table
      cues.push({
        shotId: cols[0],
        globalTc: '—',
        duration: '—',
        dx: 'Dual V.O. (EN / AR)',
        amb: 'Stage 1–3 Room Tone',
        sfx: cols[1],
        mx: 'Deadpan Lo-Fi Pluck',
        inlineTags: cols[1],
      });
    }
  }
  return cues;
}

function parseSoundstageAssemblePayloads(raw: string): AssemblePayloadItem[] {
  if (!raw.trim()) return [];
  const payloads: AssemblePayloadItem[] = [];
  const regex = /(?:(###+\s+[^\n]*?flow_assemble[^\n]*)\r?\n[\s\S]{0,160}?)?```json\r?\n([\s\S]*?)```/gi;
  let idx = 0;

  for (const match of raw.matchAll(regex)) {
    const heading = (match[1] || '').trim();
    const jsonText = match[2].trim();
    if (!jsonText.includes('"clips"') && !jsonText.includes('"output_name"')) continue;
    idx += 1;
    let label = `Master ${idx}`;
    let outputName = '';
    try {
      const parsed = JSON.parse(jsonText) as { output_name?: string };
      if (parsed.output_name) outputName = parsed.output_name;
    } catch {
      // Keep fallback
    }
    const combined = `${heading} ${outputName} ${jsonText.slice(0, 600)}`.toLowerCase();
    if (/egyptian arabic|arabic|_ar\b|\.ar\.|_ar_/.test(combined)) {
      label = outputName ? `Arabic (${outputName})` : 'Arabic Master';
    } else if (/english|_en\b|\.en\.|_en_/.test(combined)) {
      label = outputName ? `English (${outputName})` : 'English Master';
    } else if (outputName) {
      label = outputName;
    }
    payloads.push({ label, json: jsonText });
  }
  return payloads;
}

function shotSortKey(shotId: string): [number, number, string] {
  const m = shotId.match(/(?:EP(\d+)_)?SCENE_(\d+)(?:_SHOT_(\d+))?/i);
  if (!m) return [999, 999, shotId];
  const epOffset = m[1] ? Number.parseInt(m[1], 10) * 1000 : 0;
  return [epOffset + Number.parseInt(m[2], 10), Number.parseInt(m[3] || '0', 10), shotId];
}

export function loadProjectOutputs(workdir: string, projectName: string): ProjectOutputs {
  const cacheKey = `${workdir}::${projectName}`;
  const cached = outputsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }
  const projectDir = resolveProjectDir(workdir, projectName);
  if (!fs.existsSync(projectDir) || !fs.statSync(projectDir).isDirectory()) {
    throw new Error(`Project not found: ${projectName}`);
  }

  const readIfExists = (p: string) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : '');
  const seriesBible = readIfExists(path.join(projectDir, 'SERIES_BIBLE.md'));

  const scriptsDir = path.join(projectDir, 'scripts');
  const scriptFiles: { name: string; lang?: string; content: string }[] = [];
  const rawByLang: Record<string, string> = {};
  const byLang: Record<string, Record<string, ScriptShot>> = {};

  const detectScriptLang = (relPath: string, content: string): string => {
    const base = path.basename(relPath).replace(/\.(txt|md)$/i, '').replace(/-v\d+$/i, '').toLowerCase();
    if (/beat[-_]?sheet/i.test(base)) return 'beat_sheet';
    const suffixMatch = base.match(/(?:^|[-_])(en|ar|fr|es|de|ja|zh|ko|it|pt|ru|tr|hi)$/);
    if (suffixMatch) return suffixMatch[1];
    if (/^(en|english)(?:[-_]|$)/.test(base)) return 'en';
    if (/^(ar|arabic)(?:[-_]|$)/.test(base)) return 'ar';
    if (/^(fr|french)(?:[-_]|$)/.test(base)) return 'fr';
    if (/^(es|spanish)(?:[-_]|$)/.test(base)) return 'es';
    if (/^(de|german)(?:[-_]|$)/.test(base)) return 'de';
    if (/[\u0600-\u06FF]/.test(content)) return 'ar';
    return 'en';
  };

  if (fs.existsSync(scriptsDir)) {
    const allFiles = listFilesRecursive(scriptsDir, ['.txt', '.md']);
    const grouped = new Map<string, { rel: string; full: string; content: string }[]>();

    for (const full of allFiles) {
      const rel = path.relative(scriptsDir, full).split(path.sep).join('/');
      const content = readIfExists(full);
      const lang = detectScriptLang(rel, content);
      scriptFiles.push({ name: rel, lang, content });
      if (lang !== 'beat_sheet') {
        const arr = grouped.get(lang) || [];
        arr.push({ rel, full, content });
        grouped.set(lang, arr);
      }
    }

    for (const [lang, items] of grouped.entries()) {
      items.sort((a, b) => {
        const aTxt = a.rel.endsWith('.txt') ? 0 : 1;
        const bTxt = b.rel.endsWith('.txt') ? 0 : 1;
        const va = Number(a.rel.match(/-v(\d+)/i)?.[1] || 0);
        const vb = Number(b.rel.match(/-v(\d+)/i)?.[1] || 0);
        if (vb !== va) return vb - va;
        if (aTxt !== bTxt) return aTxt - bTxt;
        return fs.statSync(b.full).mtimeMs - fs.statSync(a.full).mtimeMs;
      });
      rawByLang[lang] = items[0].content;
      const mergedShots: Record<string, ScriptShot> = {};
      for (const it of items) {
        for (const s of parseScriptFile(it.content)) {
          if (!mergedShots[s.shotId]) mergedShots[s.shotId] = s;
        }
      }
      byLang[lang] = mergedShots;
    }
  }

  const englishRaw = rawByLang.en || '';
  const arabicRaw = rawByLang.ar || '';

  const enShots = parseScriptFile(englishRaw);
  const arShots = parseScriptFile(arabicRaw);
  const scriptShotIds = Array.from(new Set([...enShots.map((s) => s.shotId), ...arShots.map((s) => s.shotId)]));
  const pairedShots: DualScriptPair[] = scriptShotIds.map((id) => {
    const en = enShots.find((s) => s.shotId === id);
    const ar = arShots.find((s) => s.shotId === id);
    return {
      shotId: id,
      sceneTitle: en?.sceneTitle || ar?.sceneTitle || '',
      duration: en?.duration || ar?.duration || '',
      en,
      ar,
    };
  });

  const assetsDir = path.join(projectDir, 'assets');
  const rootPlates = fs.existsSync(assetsDir)
    ? fs
        .readdirSync(assetsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && IMG_EXTS.includes(path.extname(e.name).toLowerCase()))
        .map((e) => toMediaFile(projectName, assetsDir, path.join(assetsDir, e.name)))
    : [];
  const subPlates = listFilesRecursive(path.join(assetsDir, 'plates'), IMG_EXTS).map((f) =>
    toMediaFile(projectName, assetsDir, f)
  );
  const plates = [...rootPlates, ...subPlates];

  const keyframeFiles = listFilesRecursive(path.join(assetsDir, 'keyframes'), IMG_EXTS).map((f) =>
    toMediaFile(projectName, assetsDir, f)
  );
  const videos = [
    ...listFilesRecursive(path.join(assetsDir, 'videos'), VID_EXTS),
    ...listFilesRecursive(path.join(assetsDir, 'renders'), VID_EXTS),
  ].map((f) => toMediaFile(projectName, assetsDir, f));
  const audioFiles = listFilesRecursive(path.join(assetsDir, 'audio'), AUD_EXTS).map((f) =>
    toMediaFile(projectName, assetsDir, f)
  );

  const promptsDir = path.join(projectDir, 'prompts');
  const promptFiles: { name: string; content: string }[] = [];
  if (fs.existsSync(promptsDir)) {
    for (const full of listFilesRecursive(promptsDir, ['.md']).sort()) {
      promptFiles.push({
        name: path.relative(promptsDir, full),
        content: fs.readFileSync(full, 'utf-8'),
      });
    }
  }

  const keyframeMd = promptFiles.find((p) => p.name.includes('03_keyframe'))?.content || '';
  const videoMd = promptFiles.find((p) => p.name.includes('04_cinematographer'))?.content || '';
  const soundMd = promptFiles.find((p) => p.name.includes('05_soundstage'))?.content || '';

  const parsedKeyframePrompts = parseKeyframesMarkdown(keyframeMd);
  const videoPrompts = parseVideoPromptsMarkdown(videoMd, videos);

  // Build KeyframePair map from scripts (shot-level), keyframe markdown, video prompts, and rendered files
  const kfMap = new Map<string, KeyframePair>();
  for (const id of scriptShotIds) {
    if (/^(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+$/i.test(id)) {
      kfMap.set(id, { shotId: id });
    }
  }
  for (const [shotId, promptData] of parsedKeyframePrompts.entries()) {
    kfMap.set(shotId, { ...(kfMap.get(shotId) || { shotId }), ...promptData });
  }
  for (const vp of videoPrompts) {
    if (!kfMap.has(vp.shotId)) {
      kfMap.set(vp.shotId, { shotId: vp.shotId });
    }
  }
  for (const kf of keyframeFiles) {
    const m = kf.name.match(/^((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)_frame_(0|N)(?:(?:__|_|-)[^.]+)?\./i);
    const fallbackShot = kf.name.match(/((?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+)/i)?.[1]?.toUpperCase();
    const shotId = m ? m[1].toUpperCase() : fallbackShot || kf.name.replace(/\.[^.]+$/, '');
    const pair = kfMap.get(shotId) || { shotId };
    if (m && m[2].toUpperCase() === 'N') {
      if (!pair.frameN) pair.frameN = kf;
    } else {
      if (!pair.frame0) pair.frame0 = kf;
    }
    kfMap.set(shotId, pair);
  }

  const keyframes = Array.from(kfMap.values()).sort((a, b) => {
    const [sa, sha, ra] = shotSortKey(a.shotId);
    const [sb, shb, rb] = shotSortKey(b.shotId);
    return sa - sb || sha - shb || ra.localeCompare(rb);
  });

  const credits = loadProjectCredits(projectDir, videoMd, videoPrompts);
  for (const vp of videoPrompts) {
    vp.conditioningMode = inferVideoConditioningMode(vp);
  }

  const baseOutputs = {
    project: projectName,
    seriesBible,
    scripts: {
      englishRaw,
      arabicRaw,
      pairedShots,
      byLang,
      rawByLang,
      files: scriptFiles,
    },
    plates,
    keyframes,
    videoPrompts,
    soundstage: {
      rawMarkdown: soundMd,
      cues: parseSoundstageCues(soundMd),
      audioFiles,
      assemblePayloads: parseSoundstageAssemblePayloads(soundMd),
    },
    promptFiles,
    credits,
  };

  const truth = loadProjectTruth(workdir, projectName, baseOutputs);
  for (const vp of baseOutputs.videoPrompts) {
    const savedMode = truth.items[`video:${vp.shotId}`]?.conditioningMode;
    if (savedMode) vp.conditioningMode = savedMode;
  }

  const result: ProjectOutputs = {
    ...baseOutputs,
    truth,
    truthAssembleJson: buildTruthAssemblePayload(truth),
  };
  outputsCache.set(cacheKey, { ts: Date.now(), data: result });
  return result;
}

function inferDefaultVideoCredits(videoMd: string, videoPrompts?: VideoPromptItem[]): Record<string, number> {
  const generations: Record<string, number> = {};
  if (videoMd) {
    // Parse "## Credit Cost Summary" markdown table rows if present
    for (const line of videoMd.split(/\r?\n/)) {
      if (!line.startsWith('|')) continue;
      const cols = line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      if (cols.length < 5) continue;
      const shotsCol = cols[1];
      const costMatch = cols[4].match(/(\d+)\s*credits?/i);
      if (!costMatch) continue;
      const cost = Number(costMatch[1]);
      const shotMatches = shotsCol.match(/(?:EP\d+_)?SCENE_\d+[A-Z]*_SHOT_\d+/gi);
      if (shotMatches) {
        for (const s of shotMatches) {
          generations[`video:${s.toUpperCase()}`] = cost;
        }
      }
    }
  }
  if (videoPrompts) {
    for (const vp of videoPrompts) {
      const key = `video:${vp.shotId}`;
      if (generations[key] === undefined) {
        if (/veo/i.test(vp.model)) generations[key] = 10;
        else if (vp.flowDuration && vp.flowDuration <= 6) generations[key] = 10;
        else generations[key] = 12;
      }
    }
  }
  return generations;
}

export function loadProjectCredits(
  projectDir: string,
  videoMd = '',
  videoPrompts?: VideoPromptItem[]
): ProjectCredits {
  const defaultGenerations = inferDefaultVideoCredits(videoMd, videoPrompts);
  const videoModelByShot = new Map<string, string>();
  if (videoPrompts) {
    for (const vp of videoPrompts) {
      videoModelByShot.set(`video:${vp.shotId}`, vp.model);
    }
  } else if (videoMd) {
    for (const sec of videoMd.split(/\r?\n(?=###\s+(?:\d+\.\s+)?`SCENE_\d+[A-Z]*_SHOT_\d+`)/)) {
      const m = sec.match(/^###\s+(?:\d+\.\s+)?`(SCENE_\d+[A-Z]*_SHOT_\d+)`/i);
      if (!m) continue;
      const flowModel = sec.match(/-\s*model:\s*"([^"]+)"/i)?.[1];
      const headerModel = sec.match(/`((?:Veo|Omni)[^`]+)`/i)?.[1];
      if (flowModel || headerModel) {
        videoModelByShot.set(`video:${m[1].toUpperCase()}`, (flowModel || headerModel)!.trim());
      }
    }
  }

  const defaultDetails: Record<string, { unitCost: number; regens: number; model?: string }> = {};
  for (const [k, cost] of Object.entries(defaultGenerations)) {
    defaultDetails[k] = {
      unitCost: cost,
      regens: 0,
      model: videoModelByShot.get(k),
    };
  }

  const defaults: ProjectCredits = {
    stages: {
      stage1Script: 0,
      stage2Plates: 0,
      stage3Keyframes: 0,
      stage4Video: 0,
      stage5Audio: 0,
    },
    generations: defaultGenerations,
    details: defaultDetails,
  };

  const defaultVideoSum = Object.entries(defaults.generations)
    .filter(([k]) => k.startsWith('video:'))
    .reduce((acc, [, v]) => acc + v, 0);
  defaults.stages.stage4Video = defaultVideoSum;

  const creditsPath = path.join(projectDir, 'credits.json');
  if (!fs.existsSync(creditsPath)) {
    return defaults;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(creditsPath, 'utf-8')) as Partial<ProjectCredits>;
    const stages: Record<StageCreditKey, number> = {
      stage1Script: Number(raw.stages?.stage1Script ?? defaults.stages.stage1Script) || 0,
      stage2Plates: Number(raw.stages?.stage2Plates ?? defaults.stages.stage2Plates) || 0,
      stage3Keyframes: Number(raw.stages?.stage3Keyframes ?? defaults.stages.stage3Keyframes) || 0,
      stage4Video: Number(raw.stages?.stage4Video ?? defaults.stages.stage4Video) || 0,
      stage5Audio: Number(raw.stages?.stage5Audio ?? defaults.stages.stage5Audio) || 0,
    };
    const generations: Record<string, number> = { ...defaults.generations };
    const details: Record<string, { unitCost: number; regens: number; model?: string }> = {
      ...defaultDetails,
    };

    if (raw.generations && typeof raw.generations === 'object') {
      for (const [k, v] of Object.entries(raw.generations)) {
        const num = Number(v);
        if (Number.isFinite(num) && num >= 0) {
          generations[k] = num;
          if (!raw.details?.[k]) {
            details[k] = {
              unitCost: num,
              regens: 0,
              model: videoModelByShot.get(k),
            };
          }
        }
      }
    }
    if (raw.details && typeof raw.details === 'object') {
      for (const [k, entry] of Object.entries(raw.details)) {
        if (!entry || typeof entry !== 'object') continue;
        const unitCost = Math.max(0, Number(entry.unitCost) || 0);
        const regens = Math.max(0, Math.round(Number(entry.regens) || 0));
        const model = entry.model ? String(entry.model).trim() : videoModelByShot.get(k);
        details[k] = model ? { unitCost, regens, model } : { unitCost, regens };
        generations[k] = unitCost * (1 + regens);
      }
    }
    const stagePrefixes: Record<StageCreditKey, string> = {
      stage1Script: 'script:',
      stage2Plates: 'plate:',
      stage3Keyframes: 'kf:',
      stage4Video: 'video:',
      stage5Audio: 'audio:',
    };
    for (const [sk, pref] of Object.entries(stagePrefixes) as [StageCreditKey, string][]) {
      if (stages[sk] === 0) {
        const sum = Object.entries(generations)
          .filter(([k]) => k.startsWith(pref))
          .reduce((a, [, b]) => a + b, 0);
        if (sum > 0) stages[sk] = sum;
      }
    }
    return { stages, generations, details };
  } catch {
    return defaults;
  }
}

export function saveProjectCredits(
  workdir: string,
  projectName: string,
  credits: ProjectCredits
): ProjectCredits {
  const projectDir = resolveProjectDir(workdir, projectName);
  if (!fs.existsSync(projectDir)) {
    throw new Error(`Project not found: ${projectName}`);
  }
  const clean: ProjectCredits = {
    stages: {
      stage1Script: Math.max(0, Number(credits.stages?.stage1Script) || 0),
      stage2Plates: Math.max(0, Number(credits.stages?.stage2Plates) || 0),
      stage3Keyframes: Math.max(0, Number(credits.stages?.stage3Keyframes) || 0),
      stage4Video: Math.max(0, Number(credits.stages?.stage4Video) || 0),
      stage5Audio: Math.max(0, Number(credits.stages?.stage5Audio) || 0),
    },
    generations: {},
    details: {},
  };
  if (credits.generations && typeof credits.generations === 'object') {
    for (const [k, v] of Object.entries(credits.generations)) {
      const num = Number(v);
      if (Number.isFinite(num) && num >= 0) {
        clean.generations[k] = num;
      }
    }
  }
  if (credits.details && typeof credits.details === 'object') {
    for (const [k, entry] of Object.entries(credits.details)) {
      if (!entry || typeof entry !== 'object') continue;
      const unitCost = Math.max(0, Number(entry.unitCost) || 0);
      const regens = Math.max(0, Math.round(Number(entry.regens) || 0));
      const model = entry.model ? String(entry.model).trim() : undefined;
      clean.details![k] = model ? { unitCost, regens, model } : { unitCost, regens };
      clean.generations[k] = unitCost * (1 + regens);
    }
  }
  fs.writeFileSync(path.join(projectDir, 'credits.json'), JSON.stringify(clean, null, 2), 'utf-8');
  return clean;
}
