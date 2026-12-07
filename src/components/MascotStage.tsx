import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronRight,
  History,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Sliders,
  Sparkles,
  StepForward,
} from 'lucide-react';
import type { AgentId, AgentNode, DAGEdge, StudioEvent } from '../types';
import { MascotSvg } from './MascotSvg';

interface MascotStageProps {
  agents: AgentNode[];
  edges: DAGEdge[];
  selectedAgentId: AgentId | null;
  onSelectAgent: (id: AgentId) => void;
  liveEvents: StudioEvent[];
  presenterMode: boolean;
  projectName?: string;
  shotCount?: number;
}

interface StagePos {
  x: number; // percentage 0..100
  y: number; // percentage 0..100
}

const NODE_POSITIONS: Record<AgentId, StagePos> = {
  production_supervisor: { x: 50, y: 50 },
  showrunner: { x: 18, y: 24 },
  screenwriter: { x: 14, y: 56 },
  voice_director: { x: 24, y: 82 },
  art_director: { x: 50, y: 16 },
  keyframe_artist: { x: 82, y: 24 },
  cinematographer: { x: 86, y: 56 },
  sound_designer: { x: 76, y: 82 },
};

function shortenCurveEndpoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  padStart = 42,
  padEnd = 42
): { sx: number; sy: number; ex: number; ey: number; cx: number; cy: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  const sx = x1 + ux * Math.min(padStart, dist * 0.35);
  const sy = y1 + uy * Math.min(padStart, dist * 0.35);
  const ex = x2 - ux * Math.min(padEnd, dist * 0.35);
  const ey = y2 - uy * Math.min(padEnd, dist * 0.35);
  const cx = (sx + ex) / 2;
  const cy = (sy + ey) / 2 - (Math.abs(y1 - y2) < 10 ? 0 : 12);
  return { sx, sy, ex, ey, cx, cy };
}

function evalQuadraticBezier(
  sx: number,
  sy: number,
  cx: number,
  cy: number,
  ex: number,
  ey: number,
  t: number
): { x: number; y: number } {
  const mt = 1 - t;
  return {
    x: mt * mt * sx + 2 * mt * t * cx + t * t * ex,
    y: mt * mt * sy + 2 * mt * t * cy + t * t * ey,
  };
}

export const MascotStage: React.FC<MascotStageProps> = ({
  agents,
  edges,
  selectedAgentId,
  onSelectAgent,
  liveEvents,
  presenterMode,
  projectName,
  shotCount = 14,
}) => {
  const [mode, setMode] = useState<'sim' | 'live'>('sim');
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [stepIdx, setStepIdx] = useState(0);
  const [packetProgress, setPacketProgress] = useState(0);
  const [showEventLog, setShowEventLog] = useState(false);

  const simSteps = useMemo(
    () => [
      { from: 'production_supervisor' as AgentId, to: 'art_director' as AgentId, packet: 'Lock Props & Sets', bubble: 'Locking Plates (@tags)' },
      { from: 'production_supervisor' as AgentId, to: 'showrunner' as AgentId, packet: 'Story Twist Check', bubble: 'Refining Tension Arc' },
      { from: 'production_supervisor' as AgentId, to: 'voice_director' as AgentId, packet: 'EN + AR Voice DNA', bubble: 'Timing Dual V.O.' },
      { from: 'production_supervisor' as AgentId, to: 'screenwriter' as AgentId, packet: 'Dialogue Polish', bubble: 'Tightening Beats' },
      { from: 'production_supervisor' as AgentId, to: 'cinematographer' as AgentId, packet: 'Shot Plan & Camera', bubble: 'Directing Micro-Shots' },
      { from: 'cinematographer' as AgentId, to: 'keyframe_artist' as AgentId, packet: 'Camera & Lens Specs', bubble: 'Composing Frame 0 / N' },
      { from: 'keyframe_artist' as AgentId, to: 'cinematographer' as AgentId, packet: 'Locked Keyframe Stills', bubble: `Building ${shotCount}-Shot Prompts` },
      { from: 'production_supervisor' as AgentId, to: 'sound_designer' as AgentId, packet: 'Audio Mix & Stems', bubble: 'Mixing 4-Stem Audio' },
    ],
    [shotCount]
  );

  // Simulation playback loop
  useEffect(() => {
    if (mode !== 'sim' || !playing) return;
    const interval = setInterval(() => {
      setPacketProgress((prev) => {
        const next = prev + 0.04 * speed;
        if (next >= 1) {
          setStepIdx((s) => (s + 1) % simSteps.length);
          return 0;
        }
        return next;
      });
    }, 50);
    return () => clearInterval(interval);
  }, [mode, playing, speed, simSteps.length]);

  const latestLive = liveEvents[liveEvents.length - 1];
  const latestAgentEvent = useMemo(
    () => [...liveEvents].reverse().find((e) => e.agent),
    [liveEvents]
  );

  const activeStep = simSteps[stepIdx % simSteps.length];

  const agentById = useMemo(() => {
    const map = new Map<AgentId, AgentNode>();
    for (const a of agents) map.set(a.id, a);
    return map;
  }, [agents]);

  const completedInSim = useMemo(() => {
    const done = new Set<AgentId>();
    if (mode !== 'sim') return done;
    for (let i = 0; i < stepIdx; i++) {
      done.add(simSteps[i].from);
    }
    return done;
  }, [mode, stepIdx, simSteps]);

  const liveAgentLastAction = useMemo(() => {
    const map = new Map<AgentId, string>();
    for (const ev of liveEvents) {
      if (ev.targetAgent) {
        map.set(ev.targetAgent, ev.tool ? `Running ${ev.tool}` : ev.message);
      }
      if (ev.agent) {
        if (ev.type === 'handoff' && ev.targetAgent) {
          map.set(ev.agent, `Sent → ${agentById.get(ev.targetAgent)?.role || ev.targetAgent}`);
        } else if (ev.filePath) {
          map.set(ev.agent, `Updated ${ev.filePath.split('/').pop()}`);
        } else if (ev.tool) {
          map.set(ev.agent, `Calling ${ev.tool}`);
        } else {
          map.set(ev.agent, ev.message);
        }
      }
    }
    return map;
  }, [liveEvents, agentById]);

  const senderId: AgentId | null =
    mode === 'sim'
      ? activeStep.from
      : latestAgentEvent?.type === 'handoff' && latestAgentEvent.agent
      ? latestAgentEvent.agent
      : null;

  const receiverId: AgentId | null =
    mode === 'sim'
      ? activeStep.to
      : latestAgentEvent?.targetAgent || latestAgentEvent?.agent || null;

  const activeAgentIds = useMemo(() => {
    const set = new Set<AgentId>();
    if (senderId) set.add(senderId);
    if (receiverId) set.add(receiverId);
    return set;
  }, [senderId, receiverId]);

  const agentStatusInfo = useMemo(() => {
    const map = new Map<
      AgentId,
      { kind: 'sending' | 'working' | 'done' | 'idle'; text: string }
    >();

    for (const a of agents) {
      if (mode === 'sim') {
        if (a.id === activeStep.from) {
          const toRole = agentById.get(activeStep.to)?.role || activeStep.to;
          map.set(a.id, { kind: 'sending', text: `Sending → ${toRole}` });
        } else if (a.id === activeStep.to) {
          map.set(a.id, { kind: 'working', text: activeStep.bubble });
        } else if (completedInSim.has(a.id)) {
          map.set(a.id, { kind: 'done', text: 'Ready' });
        } else {
          map.set(a.id, { kind: 'idle', text: 'Ready' });
        }
      } else {
        if (latestAgentEvent?.type === 'handoff' && latestAgentEvent.agent === a.id && latestAgentEvent.targetAgent) {
          const toRole = agentById.get(latestAgentEvent.targetAgent)?.role || latestAgentEvent.targetAgent;
          map.set(a.id, { kind: 'sending', text: `Sending → ${toRole}` });
        } else if (receiverId === a.id) {
          map.set(a.id, {
            kind: 'working',
            text: liveAgentLastAction.get(a.id) || 'Active',
          });
        } else if (liveAgentLastAction.has(a.id)) {
          map.set(a.id, { kind: 'done', text: liveAgentLastAction.get(a.id)! });
        } else {
          map.set(a.id, { kind: 'idle', text: 'Standby' });
        }
      }
    }
    return map;
  }, [agents, mode, activeStep, agentById, completedInSim, latestAgentEvent, receiverId, liveAgentLastAction]);

  const packetPos = useMemo(() => {
    if (mode === 'sim') {
      const a = NODE_POSITIONS[activeStep.from];
      const b = NODE_POSITIONS[activeStep.to];
      const { sx, sy, ex, ey, cx, cy } = shortenCurveEndpoints(
        a.x * 10,
        a.y * 4.2,
        b.x * 10,
        b.y * 4.2,
        46,
        46
      );
      const pt = evalQuadraticBezier(sx, sy, cx, cy, ex, ey, packetProgress);
      const fromRole = agentById.get(activeStep.from)?.role || activeStep.from;
      const toRole = agentById.get(activeStep.to)?.role || activeStep.to;
      return {
        x: pt.x / 10,
        y: pt.y / 4.2,
        label: activeStep.packet,
        route: `${fromRole} → ${toRole}`,
      };
    }
    if (latestAgentEvent?.agent && latestAgentEvent?.targetAgent) {
      const a = NODE_POSITIONS[latestAgentEvent.agent];
      const b = NODE_POSITIONS[latestAgentEvent.targetAgent];
      const fromRole = agentById.get(latestAgentEvent.agent)?.role || latestAgentEvent.agent;
      const toRole = agentById.get(latestAgentEvent.targetAgent)?.role || latestAgentEvent.targetAgent;
      return {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        label: latestAgentEvent.message,
        route: `${fromRole} → ${toRole}`,
      };
    }
    return null;
  }, [mode, activeStep, packetProgress, latestAgentEvent, agentById]);

  return (
    <section
      className={`overflow-hidden rounded-2xl border border-[#E1D9EC] bg-white shadow-sm transition-all ${
        presenterMode ? 'ring-2 ring-[#FFD700]/70' : ''
      }`}
    >
      {/* Stage Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E1D9EC]/70 bg-[#F7F6FA] px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2D2D30] text-[#FFD700]">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[#1E1E1E]">
                The Studio Stage
              </h2>
              {presenterMode && projectName && (
                <span className="rounded-full bg-[#2D2D30] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#FFD700]">
                  {projectName}
                </span>
              )}
            </div>
            <p className="text-xs text-[#2D2D30]/70">
              Click any mascot to inspect &amp; tune skills, knobs, and{' '}
              <code className="font-mono text-[11px]">SKILL.md</code>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Mode Switcher */}
          <div className="inline-flex rounded-lg border border-[#E1D9EC] bg-white p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setMode('sim')}
              className={`rounded-md px-2.5 py-1 transition ${
                mode === 'sim'
                  ? 'bg-[#2D2D30] text-white'
                  : 'text-[#2D2D30]/70 hover:text-[#1E1E1E]'
              }`}
            >
              Playback Sim
            </button>
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                mode === 'live'
                  ? 'bg-[#2D2D30] text-[#FFD700]'
                  : 'text-[#2D2D30]/70 hover:text-[#1E1E1E]'
              }`}
            >
              <Radio className="h-3 w-3" />
              Live Antigravity
            </button>
          </div>

          {mode === 'sim' && (
            <div className="flex items-center gap-1 rounded-lg border border-[#E1D9EC] bg-white px-2 py-1">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="rounded p-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
                title={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStepIdx((s) => (s + 1) % simSteps.length);
                  setPacketProgress(0);
                }}
                className="rounded p-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
                title="Next Handoff"
              >
                <StepForward className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setStepIdx(0);
                  setPacketProgress(0);
                }}
                className="rounded p-1 text-[#2D2D30] hover:bg-[#F7F6FA]"
                title="Restart"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <span className="mx-1 h-4 w-px bg-[#E1D9EC]" />
              {[0.5, 1, 2].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
                    speed === s
                      ? 'bg-[#E1D9EC] font-semibold text-[#1E1E1E]'
                      : 'text-[#2D2D30]/60 hover:text-[#1E1E1E]'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Interactive SVG DAG + Mascot Stage */}
      <div
        className={`relative w-full select-none overflow-hidden bg-[radial-gradient(#E1D9EC_1px,transparent_1px)] [background-size:20px_20px] ${
          presenterMode ? 'h-[490px]' : 'h-[410px]'
        }`}
      >
        {/* Curved SVG Edges */}
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox="0 0 1000 420"
          preserveAspectRatio="none"
        >
          <defs>
            <marker
              id="arrow-idle"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#C9BCDD" />
            </marker>
            <marker
              id="arrow-active"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#FFD700" />
            </marker>
            <marker
              id="arrow-idle-rev"
              markerWidth="8"
              markerHeight="8"
              refX="1"
              refY="4"
              orient="auto"
            >
              <path d="M7,1 L0,4 L7,7 Z" fill="#C9BCDD" />
            </marker>
            <marker
              id="arrow-active-rev"
              markerWidth="8"
              markerHeight="8"
              refX="1"
              refY="4"
              orient="auto"
            >
              <path d="M7,1 L0,4 L7,7 Z" fill="#FFD700" />
            </marker>
          </defs>

          {edges.map((edge, idx) => {
            const a = NODE_POSITIONS[edge.from];
            const b = NODE_POSITIONS[edge.to];
            const { sx, sy, ex, ey, cx, cy } = shortenCurveEndpoints(
              a.x * 10,
              a.y * 4.2,
              b.x * 10,
              b.y * 4.2,
              46,
              46
            );

            const isForwardActive =
              (mode === 'sim' && activeStep.from === edge.from && activeStep.to === edge.to) ||
              (mode === 'live' &&
                latestAgentEvent?.agent === edge.from &&
                latestAgentEvent?.targetAgent === edge.to);
            const isReverseActive =
              (mode === 'sim' &&
                Boolean(edge.bidirectional) &&
                activeStep.from === edge.to &&
                activeStep.to === edge.from) ||
              (mode === 'live' &&
                Boolean(edge.bidirectional) &&
                latestAgentEvent?.agent === edge.to &&
                latestAgentEvent?.targetAgent === edge.from);
            const isActive = isForwardActive || isReverseActive;

            return (
              <path
                key={idx}
                d={`M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`}
                fill="none"
                stroke={isActive ? '#FFD700' : '#E1D9EC'}
                strokeWidth={isActive ? 3.5 : 1.5}
                strokeDasharray={isActive ? 'none' : '4 5'}
                markerStart={isReverseActive ? 'url(#arrow-active-rev)' : undefined}
                markerEnd={isForwardActive ? 'url(#arrow-active)' : undefined}
              />
            );
          })}
        </svg>

        {/* Active Handoff HUD */}
        {packetPos && (
          <div className="pointer-events-none absolute left-4 top-3 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-[#E1D9EC] bg-white/95 px-3 py-1.5 text-[11px] shadow-sm backdrop-blur">
            <span className="rounded bg-[#FFD700] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#1E1E1E]">
              HANDOFF
            </span>
            <span className="font-semibold text-[#1E1E1E]">{packetPos.route}</span>
            <span className="text-[#2D2D30]/40">•</span>
            <span className="font-mono text-[#2D2D30]/80">{packetPos.label}</span>
          </div>
        )}

        {/* Animated Work-Order Packet */}
        {packetPos && (
          <div
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 transition-transform duration-75"
            style={{ left: `${packetPos.x}%`, top: `${packetPos.y}%` }}
          >
            <div className="flex flex-col items-center">
              <div className="flex items-center gap-1.5 rounded-full border-2 border-[#FFD700] bg-[#2D2D30] px-2.5 py-1 text-[10px] font-semibold text-[#FFD700] shadow-lg">
                <span className="h-2 w-2 animate-ping rounded-full bg-[#FFD700]" />
                <span className="max-w-[175px] truncate">{packetPos.label}</span>
              </div>
              <span className="mt-0.5 rounded bg-white/95 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-[#2D2D30] shadow-sm border border-[#E1D9EC]">
                {packetPos.route}
              </span>
            </div>
          </div>
        )}

        {/* 8 Mascot Nodes */}
        {agents.map((agent) => {
          const pos = NODE_POSITIONS[agent.id];
          const isWorking = activeAgentIds.has(agent.id);
          const isSelected = selectedAgentId === agent.id;
          const status = agentStatusInfo.get(agent.id);

          return (
            <button
              key={agent.id}
              type="button"
              onClick={() => onSelectAgent(agent.id)}
              style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
              className={`group absolute z-10 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl p-1.5 transition-all ${
                isSelected
                  ? 'scale-105 bg-white/95 shadow-lg ring-2 ring-[#2D2D30]'
                  : 'hover:scale-105 hover:bg-white/85'
              }`}
            >
              {/* Per-Agent Current Activity / Handoff Pill */}
              {status && (
                <div
                  className={`pointer-events-none absolute -top-6 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-semibold shadow-sm ${
                    status.kind === 'sending'
                      ? 'border border-[#2D2D30] bg-[#FFD700] text-[#1E1E1E]'
                      : status.kind === 'working'
                      ? 'border border-[#FFD700] bg-[#2D2D30] text-[#FFD700]'
                      : status.kind === 'done'
                      ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border border-[#E1D9EC] bg-white/90 text-[#2D2D30]/60'
                  }`}
                >
                  {status.kind === 'sending' && 'OUT: '}
                  {status.kind === 'working' && 'ACT: '}
                  {status.kind === 'done' && '✓ '}
                  <span className="max-w-[140px] truncate inline-block align-bottom">
                    {status.text}
                  </span>
                </div>
              )}

              {isWorking && (
                <span className="pulse-ring pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#FFD700]" />
              )}
              <MascotSvg agentId={agent.id} active={isWorking} size={presenterMode ? 84 : 70} />
              <div className="mt-0.5 flex flex-col items-center">
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-tight shadow-sm ${
                    isWorking
                      ? 'bg-[#2D2D30] text-[#FFD700]'
                      : 'border border-[#E1D9EC] bg-white/95 text-[#1E1E1E]'
                  }`}
                >
                  {agent.role}
                </span>
                <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1 text-[10px] text-[#2D2D30]/70">
                  <span className="inline-flex items-center gap-1">
                    <Sliders className="h-2.5 w-2.5" />
                    {agent.primarySkills.length} skills
                  </span>
                  {agent.mcpServers?.map((mcp) => (
                    <span
                      key={mcp.server}
                      className="rounded bg-[#2D2D30] px-1.5 py-0.2 font-mono text-[9px] font-semibold text-[#FFD700]"
                      title={`${mcp.displayName}: ${mcp.tools.join(', ')}`}
                    >
                      {mcp.server}
                    </span>
                  ))}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Live Activity Ticker */}
      <div className="flex items-center justify-between gap-4 border-t border-[#E1D9EC]/80 bg-[#2D2D30] px-5 py-2.5 text-xs text-white">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#FFD700]/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#FFD700]">
            <Activity className="h-3 w-3" />
            {mode === 'sim' ? 'SIMULATION' : 'LIVE WATCHER'}
          </span>
          <span className="truncate font-mono text-[11px] text-white/90">
            {mode === 'sim' ? (
              <>
                <span className="text-[#FFD700]">{activeStep.from}</span>
                <ChevronRight className="mx-1 inline h-3 w-3 text-white/50" />
                <span className="text-[#E1D9EC]">{activeStep.to}</span>
                <span className="ml-2 text-white/60">[{activeStep.packet}]</span>
              </>
            ) : latestLive ? (
              latestLive.message
            ) : (
              'Listening to <workdir> & Antigravity transcript.jsonl...'
            )}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowEventLog((s) => !s)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1 font-mono text-[11px] text-white/80 hover:bg-white/20"
        >
          <History className="h-3 w-3" />
          <span>{liveEvents.length} events</span>
        </button>
      </div>

      {/* Optional Recent Events Drawer */}
      {showEventLog && (
        <div className="max-h-40 overflow-y-auto border-t border-white/10 bg-[#1E1E1E] px-5 py-2.5 font-mono text-[11px] text-white/85">
          {liveEvents.length === 0 ? (
            <p className="text-white/50">No live events recorded yet.</p>
          ) : (
            <div className="space-y-1">
              {[...liveEvents]
                .reverse()
                .slice(0, 12)
                .map((evt) => (
                  <div key={evt.id} className="flex items-center gap-2 truncate">
                    <span className="text-white/40">
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </span>
                    <span className="rounded bg-white/10 px-1.5 py-0.2 text-[10px] text-[#FFD700]">
                      {evt.source}
                    </span>
                    <span className="truncate">{evt.message}</span>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
