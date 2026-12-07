import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import cors from 'cors';
import express from 'express';
import {
  discoverProjects,
  invalidateProjectCache,
  loadProjectOutputs,
  loadStudioGraph,
  resolveSafeChild,
  saveProjectCredits,
  updateAgentSkillsOnDisk,
  updateSkillOnDisk,
} from './parsers.js';
import {
  applyTruthAction,
  buildTruthAssemblePayload,
  type TruthActionPayload,
} from './truth.js';
import { StudioWatcher } from './watcher.js';

const DEFAULT_WORKDIR = process.cwd();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const execFileAsync = promisify(execFile);

function resolveCliPath(workdir: string): string {
  const candidates = [
    path.join(workdir, '.agents', 'plugins', 'openframe-animation-harness', 'tools', 'studio_toolkit', 'cli.py'),
    path.join(workdir, '.agents', 'plugins', 'antigravity-animation-studio', 'tools', 'studio_toolkit', 'cli.py'),
    path.join(workdir, '.agents', 'tools', 'studio_toolkit', 'cli.py'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error('studio_toolkit/cli.py not found in workdir');
  }
  return found;
}

function resolveInitialWorkdir(): string {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--workdir');
  if (idx !== -1 && args[idx + 1]) {
    return path.resolve(args[idx + 1]);
  }
  const eqArg = args.find((a) => a.startsWith('--workdir='));
  if (eqArg) {
    return path.resolve(eqArg.slice('--workdir='.length));
  }
  if (process.env.WORKDIR) {
    return path.resolve(process.env.WORKDIR);
  }
  return DEFAULT_WORKDIR;
}

let activeWorkdir = resolveInitialWorkdir();
const watcher = new StudioWatcher(activeWorkdir);
watcher.start(activeWorkdir);

const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, workdir: activeWorkdir });
});

app.get('/api/config/workdir', (_req, res) => {
  res.json({ workdir: activeWorkdir, exists: fs.existsSync(activeWorkdir) });
});

app.post('/api/config/workdir', (req, res) => {
  const next = String(req.body?.workdir || '').trim();
  if (!next) {
    res.status(400).json({ error: 'workdir is required' });
    return;
  }
  const resolved = path.resolve(next);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    res.status(404).json({ error: `Directory does not exist: ${resolved}` });
    return;
  }
  activeWorkdir = resolved;
  watcher.start(activeWorkdir);
  watcher.emit({
    type: 'watcher_status',
    message: `Switched workspace to ${activeWorkdir}`,
    source: 'system',
  });
  res.json({ workdir: activeWorkdir, exists: true });
});

app.get('/api/projects', (_req, res) => {
  try {
    const projects = discoverProjects(activeWorkdir);
    res.json({ workdir: activeWorkdir, projects });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/studio/graph', (_req, res) => {
  try {
    const graph = loadStudioGraph(activeWorkdir);
    res.json(graph);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.put('/api/agents/:name/skills', (req, res) => {
  try {
    const agentName = req.params.name;
    const primarySkills = Array.isArray(req.body?.primarySkills)
      ? req.body.primarySkills.map(String)
      : [];
    const model = req.body?.model ? String(req.body.model) : undefined;
    const updated = updateAgentSkillsOnDisk(activeWorkdir, agentName, primarySkills, model);
    watcher.emit({
      type: 'file_updated',
      agent: updated.id,
      message: `Saved skills & model for ${agentName}`,
      source: 'system',
    });
    res.json({ agent: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put('/api/skills/:name', (req, res) => {
  try {
    const skillName = req.params.name;
    const rawContent = String(req.body?.rawContent || '');
    if (!rawContent) {
      res.status(400).json({ error: 'rawContent is required' });
      return;
    }
    const updated = updateSkillOnDisk(activeWorkdir, skillName, rawContent);
    watcher.emit({
      type: 'file_updated',
      message: `Saved SKILL.md for ${skillName}`,
      source: 'system',
    });
    res.json({ skill: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get('/api/project/outputs', (req, res) => {
  try {
    const projectName = String(req.query.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project query parameter is required' });
      return;
    }
    if (req.query.fresh === '1') {
      invalidateProjectCache(projectName);
    }
    const outputs = loadProjectOutputs(activeWorkdir, projectName);
    res.json(outputs);
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 404;
    res.status(status).json({ error: msg });
  }
});

app.put('/api/project/credits', (req, res) => {
  try {
    const projectName = String(req.query.project || req.body?.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project is required' });
      return;
    }
    const saved = saveProjectCredits(activeWorkdir, projectName, req.body?.credits || req.body);
    watcher.emit({
      type: 'file_updated',
      message: `Updated credits.json for ${projectName}`,
      source: 'system',
      filePath: `${projectName}/credits.json`,
    });
    res.json({ credits: saved });
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 400;
    res.status(status).json({ error: msg });
  }
});

app.get('/api/project/truth', (req, res) => {
  try {
    const projectName = String(req.query.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project query parameter is required' });
      return;
    }
    if (req.query.fresh === '1') {
      invalidateProjectCache(projectName);
    }
    const outputs = loadProjectOutputs(activeWorkdir, projectName);
    res.json({
      truth: outputs.truth,
      truthAssembleJson: outputs.truthAssembleJson,
    });
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 404;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/project/truth/action', (req, res) => {
  try {
    const projectName = String(req.query.project || req.body?.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project is required' });
      return;
    }
    const action = (req.body?.action || req.body) as TruthActionPayload;
    if (!action || !action.type) {
      res.status(400).json({ error: 'action.type is required' });
      return;
    }
    if (req.query.fresh === '1') {
      invalidateProjectCache(projectName);
    }
    const outputs = loadProjectOutputs(activeWorkdir, projectName);
    const { truth, highlightAgent, summaryMessage } = applyTruthAction(
      activeWorkdir,
      projectName,
      outputs,
      action
    );
    invalidateProjectCache(projectName);
    if (action.type === 'create_signal' && highlightAgent) {
      watcher.emit({
        type: 'handoff',
        agent: 'production_supervisor',
        targetAgent: highlightAgent,
        message: summaryMessage,
        source: 'system',
        filePath: `${projectName}/STUDIO_TRUTH.json`,
      });
    } else {
      watcher.emit({
        type: 'file_updated',
        agent: highlightAgent,
        message: summaryMessage,
        source: 'system',
        filePath: `${projectName}/STUDIO_TRUTH.json`,
      });
    }
    res.json({
      truth,
      truthAssembleJson: buildTruthAssemblePayload(truth),
    });
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 400;
    res.status(status).json({ error: msg });
  }
});

app.get('/api/project/db', async (req, res) => {
  try {
    const projectName = String(req.query.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project query parameter is required' });
      return;
    }
    const projectRoot = resolveSafeChild(activeWorkdir, projectName);
    const dbPath = path.join(projectRoot, 'movie_memory.db');
    const cliPath = resolveCliPath(activeWorkdir);
    const q = String(req.query.q || '');
    const statusFilter = String(req.query.status || 'all');

    const { stdout } = await execFileAsync('python3', [
      cliPath,
      'db-query',
      '--db',
      dbPath,
      '--q',
      q,
      '--status',
      statusFilter,
    ]);
    res.json(JSON.parse(stdout));
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/project/db/update', async (req, res) => {
  try {
    const projectName = String(req.query.project || req.body?.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project is required' });
      return;
    }
    const projectRoot = resolveSafeChild(activeWorkdir, projectName);
    const dbPath = path.join(projectRoot, 'movie_memory.db');
    const cliPath = resolveCliPath(activeWorkdir);

    const { type, id, status, note, startFrame, endFrame, video, mediaUri, title } = req.body || {};
    if (!type || !id) {
      res.status(400).json({ error: 'type and id are required' });
      return;
    }
    const args = [cliPath, 'db-update', '--db', dbPath, '--type', String(type), '--id', String(id)];
    if (status) args.push('--status', String(status));
    if (note !== undefined) args.push('--note', String(note));
    if (startFrame !== undefined) args.push('--start-frame', String(startFrame));
    if (endFrame !== undefined) args.push('--end-frame', String(endFrame));
    if (video !== undefined) args.push('--video', String(video));
    if (mediaUri !== undefined) args.push('--media-uri', String(mediaUri));
    if (title !== undefined) args.push('--title', String(title));

    const { stdout } = await execFileAsync('python3', args);
    watcher.emit({
      type: 'file_updated',
      message: `Updated ${type} ${id} in movie_memory.db`,
      source: 'system',
      filePath: `${projectName}/movie_memory.db`,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 400;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/project/audio/record', async (req, res) => {
  try {
    const projectName = String(req.query.project || req.body?.project || '').trim();
    const shotId = String(req.body?.shotId || '').trim();
    const language = String(req.body?.language || 'en').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'en';
    const audioBase64 = String(req.body?.audioBase64 || '');
    const mimeType = String(req.body?.mimeType || 'audio/webm');
    const prompt = String(req.body?.prompt || '');
    if (!projectName || !shotId || !audioBase64) {
      res.status(400).json({ error: 'project, shotId, and audioBase64 are required' });
      return;
    }

    const projectRoot = resolveSafeChild(activeWorkdir, projectName);
    const dialogueDir = path.join(projectRoot, 'assets', 'audio', 'dialogue');
    fs.mkdirSync(dialogueDir, { recursive: true });

    const buf = Buffer.from(audioBase64, 'base64');
    const rawExt = mimeType.includes('mp4') ? '.m4a' : mimeType.includes('ogg') ? '.ogg' : '.webm';
    const ts = Date.now().toString(36);
    const tmpPath = path.join(dialogueDir, `${shotId}_tmp_${ts}${rawExt}`);
    fs.writeFileSync(tmpPath, buf);

    let takeIdx = 1;
    let finalRel = `assets/audio/dialogue/${shotId}_human_${language}.wav`;
    while (fs.existsSync(path.join(projectRoot, finalRel))) {
      takeIdx += 1;
      finalRel = `assets/audio/dialogue/${shotId}_human_${language}__take${takeIdx}.wav`;
    }
    const finalAbs = path.join(projectRoot, finalRel);

    try {
      await execFileAsync('ffmpeg', ['-y', '-i', tmpPath, '-ar', '48000', '-ac', '1', finalAbs]);
      fs.unlinkSync(tmpPath);
    } catch {
      finalRel = finalRel.replace(/\.wav$/, rawExt);
      fs.renameSync(tmpPath, path.join(projectRoot, finalRel));
    }

    const dbPath = path.join(projectRoot, 'movie_memory.db');
    const cliPath = resolveCliPath(activeWorkdir);
    const { stdout } = await execFileAsync('python3', [
      cliPath,
      'db-record-audio',
      '--db', dbPath,
      '--shot-id', shotId,
      '--audio-path', finalRel,
      '--language', language,
      '--stem-type', 'DX',
      '--provider', 'human_mic',
      '--model', 'human_mic',
      '--prompt', prompt,
      '--status', 'locked',
    ]);

    invalidateProjectCache(projectName);
    watcher.emit({
      type: 'file_updated',
      agent: 'voice_director',
      message: `Recorded ${language.toUpperCase()} audio take for ${shotId}`,
      source: 'system',
      filePath: `${projectName}/${finalRel}`,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/project/db/sync', async (req, res) => {
  try {
    const projectName = String(req.query.project || req.body?.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project is required' });
      return;
    }
    const projectRoot = resolveSafeChild(activeWorkdir, projectName);
    const dbPath = path.join(projectRoot, 'movie_memory.db');
    const cliPath = resolveCliPath(activeWorkdir);

    await execFileAsync('python3', [cliPath, 'truth-sync-db', projectRoot, '--db', dbPath]);
    const { stdout } = await execFileAsync('python3', [cliPath, 'db-query', '--db', dbPath]);
    watcher.emit({
      type: 'file_updated',
      message: `Synced STUDIO_TRUTH.json → movie_memory.db`,
      source: 'system',
      filePath: `${projectName}/movie_memory.db`,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 500;
    res.status(status).json({ error: msg });
  }
});

app.get('/api/project/db/export', async (req, res) => {
  try {
    const projectName = String(req.query.project || '').trim();
    if (!projectName) {
      res.status(400).json({ error: 'project query parameter is required' });
      return;
    }
    const projectRoot = resolveSafeChild(activeWorkdir, projectName);
    const dbPath = path.join(projectRoot, 'movie_memory.db');
    const cliPath = resolveCliPath(activeWorkdir);
    await execFileAsync('python3', [cliPath, 'db-export-json', '--db', dbPath]);
    const jsonPath = path.join(projectRoot, 'movie_memory_db.json');
    res.setHeader('Content-Disposition', `attachment; filename="${projectName}_movie_memory_db.json"`);
    res.sendFile(jsonPath);
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('Invalid path') ? 403 : 500;
    res.status(status).json({ error: msg });
  }
});

app.get('/api/media/:project/*', (req, res) => {
  try {
    const project = req.params.project;
    const relPath = (req.params as unknown as Record<string, string>)[0] || '';
    const projectRoot = resolveSafeChild(activeWorkdir, project);
    const assetsRoot = path.resolve(projectRoot, 'assets');
    const target = resolveSafeChild(assetsRoot, relPath);

    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.status(404).json({ error: 'Media file not found' });
      return;
    }
    res.sendFile(target);
  } catch {
    res.status(403).json({ error: 'Forbidden path' });
  }
});

app.get('/api/events', (_req, res) => {
  watcher.addClient(res);
});

// Serve built production frontend if dist/ exists
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 4174);
const server = app.listen(PORT, () => {
  console.log(`OpenFrame CrewControl API listening on http://localhost:${PORT}`);
  console.log(`Active workdir: ${activeWorkdir}`);
});

function shutdown() {
  watcher.stop();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
