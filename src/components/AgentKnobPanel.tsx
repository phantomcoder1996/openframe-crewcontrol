import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookText,
  Check,
  Copy,
  FileCode2,
  Plug,
  RotateCw,
  Save,
  Sliders,
  X,
} from 'lucide-react';
import type { AgentId, AgentNode, SkillInfo } from '../types';
import { MascotSvg } from './MascotSvg';

interface AgentKnobPanelProps {
  agent: AgentNode;
  skills: SkillInfo[];
  onClose: () => void;
  onSaveAgent: (agentName: string, primarySkills: string[], model: string) => Promise<void>;
  onSaveSkill: (skillName: string, rawContent: string) => Promise<void>;
}

interface KnobValues {
  creativity: number;
  shotCeiling: number;
  strictness: number;
}

const DEFAULT_KNOBS: Record<AgentId, KnobValues> = {
  production_supervisor: { creativity: 0.4, shotCeiling: 8, strictness: 95 },
  showrunner: { creativity: 0.7, shotCeiling: 8, strictness: 80 },
  screenwriter: { creativity: 0.6, shotCeiling: 8, strictness: 85 },
  art_director: { creativity: 0.3, shotCeiling: 8, strictness: 100 },
  voice_director: { creativity: 0.4, shotCeiling: 7, strictness: 90 },
  cinematographer: { creativity: 0.4, shotCeiling: 8, strictness: 95 },
  keyframe_artist: { creativity: 0.3, shotCeiling: 8, strictness: 100 },
  sound_designer: { creativity: 0.5, shotCeiling: 8, strictness: 90 },
};

const KNOBS_STORAGE_KEY = 'my_animation_studio_knobs_v1';

function loadAgentKnobs(agentId: AgentId): KnobValues {
  try {
    const raw = localStorage.getItem(KNOBS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<AgentId, KnobValues>>;
      if (parsed[agentId]) return parsed[agentId]!;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_KNOBS[agentId];
}

function saveAgentKnobs(agentId: AgentId, values: KnobValues): void {
  try {
    const raw = localStorage.getItem(KNOBS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, KnobValues>) : {};
    parsed[agentId] = values;
    localStorage.setItem(KNOBS_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (val: number) => void;
}

const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}) => {
  const ratio = (value - min) / (max - min || 1);
  const angle = -135 + ratio * 270;

  const stepUp = () => {
    const next = value + step > max + 1e-6 ? min : Number((value + step).toFixed(2));
    onChange(next);
  };

  const stepDown = () => {
    const next = value - step < min - 1e-6 ? max : Number((value - step).toFixed(2));
    onChange(next);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      stepUp();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      stepDown();
    }
  };

  return (
    <div className="flex flex-col items-center rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-3">
      <button
        type="button"
        onClick={stepUp}
        onKeyDown={handleKeyDown}
        onWheel={(e) => {
          e.preventDefault();
          if (e.deltaY < 0) stepUp();
          else stepDown();
        }}
        aria-label={`${label}: ${value}${unit}`}
        title="Click, scroll, or use arrow keys to dial"
        className="group relative flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#2D2D30] bg-white shadow-inner transition hover:border-[#FFD700] focus:border-[#FFD700] focus:outline-none"
      >
        <div
          className="flex h-full w-full items-start justify-center pt-1.5 transition-transform duration-150"
          style={{ transform: `rotate(${angle}deg)` }}
        >
          <span className="h-3 w-1 rounded-full bg-[#2D2D30] group-hover:bg-[#FFD700]" />
        </div>
        <span className="absolute -bottom-1 rounded bg-[#2D2D30] px-1.5 py-0.2 font-mono text-[10px] font-semibold text-[#FFD700]">
          {value}
          {unit}
        </span>
      </button>
      <span className="mt-2.5 text-center text-[11px] font-medium text-[#2D2D30]">{label}</span>
    </div>
  );
};

export const AgentKnobPanel: React.FC<AgentKnobPanelProps> = ({
  agent,
  skills,
  onClose,
  onSaveAgent,
  onSaveSkill,
}) => {
  const [selectedSkills, setSelectedSkills] = useState<string[]>(agent.primarySkills);
  const [model, setModel] = useState<string>(agent.model || 'inherit');
  const [savingAgent, setSavingAgent] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [knobs, setKnobs] = useState<KnobValues>(() => loadAgentKnobs(agent.id));

  const [editingSkillName, setEditingSkillName] = useState<string | null>(
    agent.primarySkills[0] || skills[0]?.name || null
  );
  const [skillDraft, setSkillDraft] = useState<string>('');
  const [savingSkill, setSavingSkill] = useState(false);
  const [rightTab, setRightTab] = useState<'instructions' | 'skill'>('instructions');
  const [copiedInstr, setCopiedInstr] = useState(false);

  useEffect(() => {
    setSelectedSkills(agent.primarySkills);
    setModel(agent.model || 'inherit');
    setKnobs(loadAgentKnobs(agent.id));
    setEditingSkillName((prev) =>
      prev && skills.some((s) => s.name === prev)
        ? prev
        : agent.primarySkills[0] || skills[0]?.name || null
    );
    setErrorBanner(null);
  }, [agent, skills]);

  useEffect(() => {
    if (!editingSkillName) return;
    const found = skills.find((s) => s.name === editingSkillName);
    setSkillDraft(found?.rawContent || '');
  }, [editingSkillName, skills]);

  const updateKnob = (patch: Partial<KnobValues>) => {
    setKnobs((prev) => {
      const next = { ...prev, ...patch };
      saveAgentKnobs(agent.id, next);
      return next;
    });
  };

  const toggleSkill = (name: string) => {
    setSelectedSkills((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]
    );
  };

  const agentDirty =
    model !== (agent.model || 'inherit') ||
    selectedSkills.length !== agent.primarySkills.length ||
    selectedSkills.some((s, i) => agent.primarySkills[i] !== s);

  const activeSkillObj = skills.find((s) => s.name === editingSkillName);
  const skillDirty = Boolean(activeSkillObj && skillDraft !== activeSkillObj.rawContent);

  const handleSaveAgent = async () => {
    setSavingAgent(true);
    setErrorBanner(null);
    try {
      await onSaveAgent(agent.id, selectedSkills, model);
      setSavedBanner(`Saved ${agent.id}.md`);
      setTimeout(() => setSavedBanner(null), 2500);
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setSavingAgent(false);
    }
  };

  const handleSaveSkill = async () => {
    if (!editingSkillName) return;
    setSavingSkill(true);
    setErrorBanner(null);
    try {
      await onSaveSkill(editingSkillName, skillDraft);
      setSavedBanner(`Saved ${editingSkillName}/SKILL.md`);
      setTimeout(() => setSavedBanner(null), 2500);
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setSavingSkill(false);
    }
  };

  return (
    <aside className="overflow-hidden rounded-2xl border border-[#E1D9EC] bg-white shadow-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#E1D9EC] bg-[#2D2D30] px-5 py-3.5 text-white">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-white p-1">
            <MascotSvg agentId={agent.id} active size={44} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">{agent.role}</h3>
              <span className="rounded bg-[#FFD700]/20 px-2 py-0.5 font-mono text-[10px] text-[#FFD700]">
                {agent.id}
              </span>
            </div>
            <p className="mt-0.5 max-w-xl truncate text-xs text-white/70">{agent.description}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {savedBanner && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-300">
              <Check className="h-3.5 w-3.5" />
              {savedBanner}
            </span>
          )}
          {errorBanner && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2.5 py-1 text-xs font-medium text-red-200">
              <AlertCircle className="h-3.5 w-3.5" />
              {errorBanner}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-12">
        {/* Left: Rotary Knobs, Model & Primary Skill Toggles */}
        <div className="space-y-5 lg:col-span-5">
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#2D2D30]/70">
                <Sliders className="h-3.5 w-3.5" />
                Studio Parameter Dials
              </span>
              <span className="text-[11px] text-[#2D2D30]/50">Click or scroll dial</span>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <RotaryKnob
                label="Creativity"
                value={knobs.creativity}
                min={0.1}
                max={1.0}
                step={0.1}
                onChange={(creativity) => updateKnob({ creativity })}
              />
              <RotaryKnob
                label="Shot Ceiling"
                value={knobs.shotCeiling}
                min={4}
                max={10}
                step={1}
                unit="s"
                onChange={(shotCeiling) => updateKnob({ shotCeiling })}
              />
              <RotaryKnob
                label="Lock Strict"
                value={knobs.strictness}
                min={50}
                max={100}
                step={10}
                unit="%"
                onChange={(strictness) => updateKnob({ strictness })}
              />
            </div>
          </div>

          {/* Model Selector */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#2D2D30]/70">
              Agent Model Tier
            </label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full rounded-lg border border-[#E1D9EC] bg-[#F7F6FA] px-3 py-2 font-mono text-xs text-[#1E1E1E] focus:border-[#2D2D30] focus:outline-none"
            >
              <option value="inherit">inherit (Parent Model)</option>
              <option value="pro">pro (Complex Reasoning)</option>
              <option value="flash">flash (Fast Execution)</option>
              <option value="flash_lite">flash_lite (Lightweight)</option>
            </select>
          </div>

          {/* Primary Skills Toggles */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#2D2D30]/70">
                  Primary Skills ({selectedSkills.length})
                </span>
                {agentDirty && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                    Unsaved
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={savingAgent}
                onClick={handleSaveAgent}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2D2D30] px-3 py-1.5 text-xs font-semibold text-[#FFD700] shadow-sm transition hover:bg-[#1E1E1E] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingAgent ? 'Saving...' : 'Save Agent .md'}
              </button>
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-2.5">
              {skills.length === 0 ? (
                <p className="p-2 text-xs text-[#2D2D30]/60">
                  No skills discovered in this workspace.
                </p>
              ) : (
                skills.map((skill) => {
                  const active = selectedSkills.includes(skill.name);
                  return (
                    <div
                      key={skill.name}
                      className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                        active
                          ? 'bg-white shadow-sm ring-1 ring-[#E1D9EC]'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    >
                      <label className="flex flex-1 cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => toggleSkill(skill.name)}
                          className="h-3.5 w-3.5 rounded border-[#2D2D30] accent-[#2D2D30]"
                        />
                        <span className="font-mono text-[11px] font-medium text-[#1E1E1E]">
                          {skill.name}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSkillName(skill.name);
                          setRightTab('skill');
                        }}
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                          editingSkillName === skill.name && rightTab === 'skill'
                            ? 'bg-[#2D2D30] text-[#FFD700]'
                            : 'bg-[#E1D9EC]/60 text-[#2D2D30] hover:bg-[#E1D9EC]'
                        }`}
                      >
                        Edit SKILL.md
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Right: Agent Instructions + MCP Servers / Inline SKILL.md Editor */}
        <div className="flex flex-col lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setRightTab('instructions')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  rightTab === 'instructions'
                    ? 'bg-[#2D2D30] text-[#FFD700]'
                    : 'text-[#2D2D30]/75 hover:text-[#1E1E1E]'
                }`}
              >
                <BookText className="h-3.5 w-3.5" />
                Instructions &amp; MCP ({agent.mcpServers?.length || 0})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('skill')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  rightTab === 'skill'
                    ? 'bg-[#2D2D30] text-white'
                    : 'text-[#2D2D30]/75 hover:text-[#1E1E1E]'
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                SKILL.md Editor
                {skillDirty && (
                  <span className="rounded bg-amber-400 px-1 text-[9px] text-[#1E1E1E]">●</span>
                )}
              </button>
            </div>

            {rightTab === 'skill' && (
              <div className="flex flex-wrap items-center gap-2">
                {editingSkillName && (
                  <span className="rounded bg-[#E1D9EC] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1E1E1E]">
                    skills/{editingSkillName}/SKILL.md
                  </span>
                )}
                <button
                  type="button"
                  disabled={!skillDirty}
                  onClick={() => {
                    if (activeSkillObj) setSkillDraft(activeSkillObj.rawContent);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E1D9EC] px-2.5 py-1.5 text-xs text-[#2D2D30] hover:bg-[#F7F6FA] disabled:opacity-40"
                >
                  <RotateCw className="h-3 w-3" />
                  Revert
                </button>
                <button
                  type="button"
                  disabled={!editingSkillName || savingSkill || !skillDraft}
                  onClick={handleSaveSkill}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFD700] px-3 py-1.5 text-xs font-semibold text-[#1E1E1E] shadow-sm transition hover:bg-[#f2cc00] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingSkill ? 'Saving...' : 'Save to Disk'}
                </button>
              </div>
            )}
          </div>

          {rightTab === 'instructions' ? (
            <div className="space-y-4">
              {/* MCP Servers & Specific Instructions */}
              <div className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#2D2D30]/80">
                  <Plug className="h-3.5 w-3.5 text-[#2D2D30]" />
                  MCP Servers &amp; Specific Directives
                </div>
                {agent.mcpServers && agent.mcpServers.length > 0 ? (
                  <div className="space-y-3">
                    {agent.mcpServers.map((mcp) => (
                      <div
                        key={mcp.server}
                        className="rounded-lg border border-[#E1D9EC] bg-white p-3"
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="rounded-md bg-[#2D2D30] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#FFD700]">
                            {mcp.displayName}
                          </span>
                          <span className="font-mono text-[10px] text-[#2D2D30]/60">
                            {mcp.tools.length} tool{mcp.tools.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        {mcp.tools.length > 0 && (
                          <div className="mb-2 flex flex-wrap gap-1">
                            {mcp.tools.map((tool) => (
                              <span
                                key={tool}
                                className="rounded bg-[#E1D9EC]/60 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#1E1E1E]"
                              >
                                {tool}
                              </span>
                            ))}
                          </div>
                        )}
                        {mcp.instructions.length > 0 && (
                          <ul className="space-y-1 text-[11px] leading-relaxed text-[#2D2D30]/90">
                            {mcp.instructions.map((instr, idx) => (
                              <li key={idx} className="flex gap-1.5">
                                <span className="text-[#D4AF37]">•</span>
                                <span>{instr}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#2D2D30]/65">
                    No direct MCP server tools configured for this agent — operates via prompt craft &amp; local skills.
                  </p>
                )}
              </div>

              {/* Full Agent Instructions */}
              <div className="rounded-xl border border-[#E1D9EC] bg-[#1E1E1E] p-4 text-[#F7F6FA]">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold text-[#FFD700]">
                    agents/{agent.id}.md — Full Agent Instructions
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(agent.body || '');
                      setCopiedInstr(true);
                      setTimeout(() => setCopiedInstr(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10px] text-white hover:bg-white/20"
                  >
                    {copiedInstr ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-white/90">
                  {agent.body || 'No instructions body found.'}
                </pre>
              </div>
            </div>
          ) : (
            <textarea
              value={skillDraft}
              onChange={(e) => setSkillDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault();
                  void handleSaveSkill();
                }
              }}
              spellCheck={false}
              className="h-[380px] w-full flex-1 rounded-xl border border-[#E1D9EC] bg-[#1E1E1E] p-4 font-mono text-xs leading-relaxed text-[#F7F6FA] focus:border-[#FFD700] focus:outline-none"
              placeholder="Select a skill on the left to inspect and edit its SKILL.md..."
            />
          )}
        </div>
      </div>
    </aside>
  );
};
