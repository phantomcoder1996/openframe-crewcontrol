import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import type { Response } from 'express';
import { AGENT_ORDER, discoverProjectDirs } from './parsers.js';
import type { AgentId, StudioEvent } from './types.js';

function inferAgentFromPath(filePath: string): AgentId {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  if (
    normalized.includes('01_art_director') ||
    normalized.includes('/plates/') ||
    /\/jana\.[^/]+$/.test(normalized)
  ) {
    return 'art_director';
  }
  if (normalized.includes('02_voice_director') || normalized.includes('/audio/dialogue')) {
    return 'voice_director';
  }
  if (normalized.includes('03_keyframe') || normalized.includes('/keyframes/')) {
    return 'keyframe_artist';
  }
  if (normalized.includes('04_cinematographer') || normalized.includes('04a_cinematographer') || normalized.includes('/videos/')) {
    return 'cinematographer';
  }
  if (normalized.includes('05_soundstage') || normalized.includes('/audio/')) {
    return 'sound_designer';
  }
  if (normalized.includes('/scripts/')) {
    return 'screenwriter';
  }
  if (normalized.includes('series_bible')) {
    return 'showrunner';
  }
  return 'production_supervisor';
}

function parseMcpArguments(args: Record<string, unknown>): Record<string, unknown> {
  const rawArgs = args.Arguments ?? args.arguments;
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return rawArgs as Record<string, unknown>;
  }
  if (typeof rawArgs === 'string') {
    const cleaned = cleanArgString(rawArgs);
    try {
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // fall through
    }
  }
  return args;
}

function inferAgentFromFlowTool(toolName: string, args: Record<string, unknown>): AgentId {
  const t = toolName.toLowerCase();
  const payload = parseMcpArguments(args);

  if (t.includes('character')) return 'art_director';
  if (t === 'flow_agent_images') return 'keyframe_artist';
  if (t === 'flow_narrate' || t === 'flow_voices' || t === 'flow_transcribe') {
    return 'voice_director';
  }
  if (t === 'flow_assemble' || t === 'flow_captions') return 'sound_designer';
  if (t === 'flow_generate') {
    const scenes = Array.isArray(payload.scenes)
      ? (payload.scenes as Array<Record<string, unknown>>)
      : [];
    const firstScene = scenes[0] || {};
    const rawType = String(payload.type || firstScene.type || '')
      .replace(/^"|"$/g, '')
      .toLowerCase();

    if (rawType === 'image') {
      const title = String(firstScene.title || payload.title || '').toLowerCase();
      if (/^(char_|loc_|prop_)/.test(title)) {
        return 'art_director';
      }
      return 'keyframe_artist';
    }
    return 'cinematographer';
  }
  if (t === 'flow_continue' || t === 'flow_edit' || t === 'flow_extend' || t === 'flow_techniques') {
    return 'cinematographer';
  }
  return 'production_supervisor';
}

function cleanArgString(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return String(JSON.parse(trimmed));
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

export class StudioWatcher {
  private clients = new Set<Response>();
  private recentEvents: StudioEvent[] = [];
  private fsWatcher: FSWatcher | null = null;
  private transcriptTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private activeTranscriptPath: string | null = null;
  private transcriptOffset = 0;
  private workdir: string;

  constructor(initialWorkdir: string) {
    this.workdir = initialWorkdir;
  }

  public addClient(res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    this.clients.add(res);

    const hello: StudioEvent = {
      id: `evt_${Date.now()}`,
      timestamp: new Date().toISOString(),
      type: 'watcher_status',
      message: `Connected to Live Studio Watcher (${this.workdir})`,
      source: 'system',
    };
    try {
      res.write(`data: ${JSON.stringify(hello)}\n\n`);
      for (const evt of this.recentEvents.slice(-15)) {
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      }
    } catch {
      this.clients.delete(res);
    }

    res.on('close', () => {
      this.clients.delete(res);
    });
  }

  public emit(event: Omit<StudioEvent, 'id' | 'timestamp'>): void {
    const full: StudioEvent = {
      ...event,
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.recentEvents.push(full);
    if (this.recentEvents.length > 50) {
      this.recentEvents.shift();
    }
    const payload = `data: ${JSON.stringify(full)}\n\n`;
    for (const client of Array.from(this.clients)) {
      try {
        client.write(payload);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  public start(workdir: string): void {
    this.workdir = workdir;
    this.stopFsWatcher();

    if (fs.existsSync(workdir)) {
      const projectDirs = discoverProjectDirs(workdir);
      const watchTargets = projectDirs.length > 0 ? projectDirs : [workdir];
      this.fsWatcher = chokidar.watch(watchTargets, {
        ignoreInitial: true,
        depth: projectDirs.length > 0 ? 5 : 2,
        ignored: /(^|[/\\])(\.|node_modules|target|dist|build|out|venv|__pycache__|\.DS_Store)/,
      });

      this.fsWatcher.on('all', (eventName, changedPath) => {
        if (eventName !== 'add' && eventName !== 'change') return;
        const agent = inferAgentFromPath(changedPath);
        const rel = path.relative(workdir, changedPath);
        this.emit({
          type: 'file_updated',
          agent,
          message: `${agent} updated ${rel}`,
          source: 'filesystem',
          filePath: rel,
        });
      });

      this.fsWatcher.on('error', () => {
        // Ignore transient watcher errors during directory switches
      });
    }

    if (!this.transcriptTimer) {
      this.startTranscriptPolling();
    }

    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        for (const client of Array.from(this.clients)) {
          try {
            client.write(': keepalive\n\n');
          } catch {
            this.clients.delete(client);
          }
        }
      }, 25000);
    }
  }

  private stopFsWatcher(): void {
    if (this.fsWatcher) {
      void this.fsWatcher.close();
      this.fsWatcher = null;
    }
  }

  private findLatestTranscript(): string | null {
    const brainRoot = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
    try {
      if (!fs.existsSync(brainRoot)) return null;
      const dirs = fs.readdirSync(brainRoot, { withFileTypes: true });
      let bestPath: string | null = null;
      let bestMtime = 0;

      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const candidate = path.join(brainRoot, d.name, '.system_generated', 'logs', 'transcript.jsonl');
        if (fs.existsSync(candidate)) {
          const stat = fs.statSync(candidate);
          if (stat.mtimeMs > bestMtime) {
            bestMtime = stat.mtimeMs;
            bestPath = candidate;
          }
        }
      }
      return bestPath;
    } catch {
      return null;
    }
  }

  private startTranscriptPolling(): void {
    const poll = () => {
      try {
        const latest = this.findLatestTranscript();
        if (!latest) return;

        const stat = fs.statSync(latest);
        if (latest !== this.activeTranscriptPath) {
          this.activeTranscriptPath = latest;
          // Start tailing near the end so we don't replay hours of historical logs
          this.transcriptOffset = Math.max(0, stat.size - 8192);
        } else if (stat.size < this.transcriptOffset) {
          this.transcriptOffset = 0;
        }

        if (stat.size <= this.transcriptOffset) return;

        const fd = fs.openSync(latest, 'r');
        const len = stat.size - this.transcriptOffset;
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, this.transcriptOffset);
        fs.closeSync(fd);

        // Only advance offset up to the last complete newline so partial lines aren't dropped
        const lastNewline = buf.lastIndexOf(0x0a);
        if (lastNewline === -1) return;
        this.transcriptOffset += lastNewline + 1;

        const chunk = buf.subarray(0, lastNewline + 1).toString('utf-8');
        const lines = chunk.split('\n').filter((l) => l.trim().startsWith('{'));
        for (const line of lines) {
          this.parseTranscriptLine(line);
        }
      } catch {
        // Read-only watcher silently ignores transient lock/permission errors
      }
    };

    poll();
    this.transcriptTimer = setInterval(poll, 1500);
  }

  private parseTranscriptLine(line: string): void {
    try {
      const obj = JSON.parse(line) as {
        tool_calls?: Array<{ name?: string; args?: Record<string, unknown> }>;
      };
      if (!Array.isArray(obj.tool_calls) || obj.tool_calls.length === 0) return;

      for (const tc of obj.tool_calls) {
        const toolName = tc.name || '';
        const args = tc.args || {};

        if (toolName === 'invoke_subagent') {
          const typeName = cleanArgString(args.TypeName || args.typeName) as AgentId;
          if (AGENT_ORDER.includes(typeName)) {
            this.emit({
              type: 'handoff',
              agent: 'production_supervisor',
              targetAgent: typeName,
              tool: 'invoke_subagent',
              message: `Coordinator dispatched → ${typeName}`,
              source: 'antigravity',
            });
          }
          continue;
        }

        if (toolName === 'send_message') {
          const msg = cleanArgString(args.Message || args.message);
          const matchedAgent = AGENT_ORDER.find((id) => msg.includes(id));
          this.emit({
            type: 'handoff',
            agent: 'production_supervisor',
            targetAgent: matchedAgent,
            tool: 'send_message',
            message: matchedAgent
              ? `Message → ${matchedAgent}`
              : 'Agent message exchanged',
            source: 'antigravity',
          });
          continue;
        }

        if (toolName === 'call_mcp_tool' || toolName.startsWith('flow_')) {
          const mcpTool =
            toolName === 'call_mcp_tool'
              ? cleanArgString(args.ToolName || args.toolName)
              : toolName;
          if (mcpTool.startsWith('flow_')) {
            const owner = inferAgentFromFlowTool(mcpTool, args);
            this.emit({
              type: 'tool_call',
              agent: owner,
              tool: mcpTool,
              message: `Google Flow MCP: ${mcpTool}()`,
              source: 'antigravity',
            });
          }
          continue;
        }

        if (toolName === 'write_file' || toolName === 'edit_file' || toolName === 'write_to_file') {
          const filePath = cleanArgString(args.Path || args.TargetFile || args.path);
          if (filePath) {
            const owner = inferAgentFromPath(filePath);
            this.emit({
              type: 'agent_active',
              agent: owner,
              tool: toolName,
              filePath,
              message: `${owner} editing ${path.basename(filePath)}`,
              source: 'antigravity',
            });
          }
        }
      }
    } catch {
      // Ignore malformed partial JSONL line
    }
  }

  public stop(): void {
    this.stopFsWatcher();
    if (this.transcriptTimer) {
      clearInterval(this.transcriptTimer);
      this.transcriptTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.clients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
