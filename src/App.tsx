import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clapperboard,
  FolderOpen,
  MonitorPlay,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { AgentKnobPanel } from './components/AgentKnobPanel';
import { MascotStage } from './components/MascotStage';
import { OutputPlayground, type TabKey } from './components/OutputPlayground';
import type { TruthActionRequest } from './components/TruthScratchpadPanel';
import type {
  AgentId,
  ProjectCredits,
  ProjectOutputs,
  ProjectSummary,
  StageCreditKey,
  StudioEvent,
  StudioGraph,
} from './types';

export function App() {
  const [workdirInput, setWorkdirInput] = useState('');
  const [activeWorkdir, setActiveWorkdir] = useState('');
  const [workdirError, setWorkdirError] = useState<string | null>(null);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>('');
  const selectedProjectRef = useRef<string>('');
  selectedProjectRef.current = selectedProject;

  const [graph, setGraph] = useState<StudioGraph | null>(null);
  const [outputs, setOutputs] = useState<ProjectOutputs | null>(null);
  const [loadingOutputs, setLoadingOutputs] = useState(false);
  const [outputsError, setOutputsError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [activeTab, setActiveTab] = useState<TabKey>('script');
  const [selectedAgentId, setSelectedAgentId] = useState<AgentId | null>(null);
  const [presenterMode, setPresenterMode] = useState(false);
  const [liveEvents, setLiveEvents] = useState<StudioEvent[]>([]);
  const [sseConnected, setSseConnected] = useState(false);

  const playgroundRef = useRef<HTMLDivElement | null>(null);
  const loadedProjectRef = useRef('');

  const fetchStudioData = useCallback(async (keepProject?: string) => {
    try {
      const [projRes, graphRes] = await Promise.all([
        fetch('/api/projects'),
        fetch('/api/studio/graph'),
      ]);
      if (!projRes.ok || !graphRes.ok) {
        throw new Error('Failed to load workspace metadata from backend');
      }
      const projData = (await projRes.json()) as { workdir: string; projects: ProjectSummary[] };
      const graphData = (await graphRes.json()) as StudioGraph;

      setActiveWorkdir(projData.workdir);
      setWorkdirInput(projData.workdir);
      setProjects(projData.projects);
      setGraph(graphData);
      setWorkdirError(null);

      const nextProject =
        keepProject && projData.projects.some((p) => p.name === keepProject)
          ? keepProject
          : projData.projects[0]?.name || '';
      setSelectedProject(nextProject);
    } catch (err) {
      setWorkdirError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void fetchStudioData();
  }, [fetchStudioData]);

  // Fetch selected project outputs (re-runs on project switch or live file update)
  useEffect(() => {
    if (!selectedProject) {
      loadedProjectRef.current = '';
      setOutputs(null);
      setOutputsError(null);
      return;
    }
    let cancelled = false;
    const isProjectSwitch = loadedProjectRef.current !== selectedProject;
    if (isProjectSwitch) {
      setLoadingOutputs(true);
    }
    setOutputsError(null);

    fetch(`/api/project/outputs?project=${encodeURIComponent(selectedProject)}`)
      .then(async (r) => {
        const data = (await r.json()) as ProjectOutputs & { error?: string };
        if (!r.ok) {
          throw new Error(data.error || `Failed to load ${selectedProject}`);
        }
        return data;
      })
      .then((data) => {
        if (!cancelled) {
          loadedProjectRef.current = selectedProject;
          setOutputs(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setOutputs(null);
          setOutputsError((err as Error).message);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOutputs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedProject, refreshNonce]);

  // Live SSE watcher — keeps a single connection across project switches (debounced)
  useEffect(() => {
    const es = new EventSource('/api/events');
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = (msg) => {
      try {
        const evt = JSON.parse(msg.data) as StudioEvent;
        setLiveEvents((prev) => [...prev.slice(-49), evt]);
        if (evt.type === 'file_updated') {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            void fetchStudioData(selectedProjectRef.current);
            setRefreshNonce((n) => n + 1);
          }, 150);
        }
      } catch {
        // ignore malformed event
      }
    };
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      es.close();
    };
  }, [fetchStudioData]);

  const handleSwitchWorkdir = async (e: React.FormEvent) => {
    e.preventDefault();
    setWorkdirError(null);
    try {
      const res = await fetch('/api/config/workdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workdir: workdirInput }),
      });
      const data = (await res.json()) as { workdir?: string; error?: string };
      if (!res.ok) {
        setWorkdirError(data.error || 'Failed to switch directory');
        return;
      }
      await fetchStudioData();
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      setWorkdirError((err as Error).message);
    }
  };

  const handleSaveAgent = async (agentName: string, primarySkills: string[], model: string) => {
    const res = await fetch(`/api/agents/${encodeURIComponent(agentName)}/skills`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ primarySkills, model }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Failed to save ${agentName}.md`);
    }
    await fetchStudioData(selectedProject);
  };

  const handleSaveSkill = async (skillName: string, rawContent: string) => {
    const res = await fetch(`/api/skills/${encodeURIComponent(skillName)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawContent }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Failed to save ${skillName}/SKILL.md`);
    }
    await fetchStudioData(selectedProject);
  };

  const handleUpdateCredits = async (nextCredits: ProjectCredits) => {
    if (!selectedProject) return;
    setOutputs((prev) => (prev ? { ...prev, credits: nextCredits } : prev));
    const res = await fetch(`/api/project/credits?project=${encodeURIComponent(selectedProject)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credits: nextCredits }),
    });
    if (res.ok) {
      const data = (await res.json()) as { credits: ProjectCredits };
      setOutputs((prev) => (prev ? { ...prev, credits: data.credits } : prev));
      await fetchStudioData(selectedProject);
    }
  };

  const handleTruthAction = async (action: TruthActionRequest) => {
    if (!selectedProject) return;
    const res = await fetch(
      `/api/project/truth/action?project=${encodeURIComponent(selectedProject)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        truth: NonNullable<ProjectOutputs['truth']>;
        truthAssembleJson: string;
      };
      setOutputs((prev) =>
        prev
          ? { ...prev, truth: data.truth, truthAssembleJson: data.truthAssembleJson }
          : prev
      );
      await fetchStudioData(selectedProject);
    }
  };

  const handleStagePillClick = (tab: TabKey) => {
    setActiveTab(tab);
    if (!presenterMode) {
      playgroundRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const currentProject = projects.find((p) => p.name === selectedProject);
  const selectedAgent = graph?.agents.find((a) => a.id === selectedAgentId) || null;

  return (
    <div className="min-h-screen bg-[#F7F6FA] text-[#1E1E1E]">
      {/* Studio Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E1D9EC] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2D2D30] text-[#FFD700] shadow-sm">
              <Clapperboard className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-[#1E1E1E]">
                  Crew Control
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    sseConnected
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  <Radio className="h-2.5 w-2.5" />
                  {sseConnected ? 'Live Watcher' : 'Connecting...'}
                </span>
              </div>
              <p className="text-[11px] text-[#2D2D30]/65">
                Direct the story. Let the bots do the busywork.
              </p>
            </div>
          </div>

          {/* Workdir Switcher */}
          {!presenterMode && (
            <form onSubmit={handleSwitchWorkdir} className="flex max-w-xl flex-1 items-center gap-2">
              <div className="relative flex-1">
                <FolderOpen className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#2D2D30]/50" />
                <input
                  type="text"
                  value={workdirInput}
                  onChange={(e) => setWorkdirInput(e.target.value)}
                  placeholder="/path/to/Animations"
                  className="w-full rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] py-1.5 pl-8 pr-3 font-mono text-xs text-[#1E1E1E] focus:border-[#2D2D30] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="rounded-xl border border-[#E1D9EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#2D2D30] hover:bg-[#E1D9EC]/40"
              >
                Load
              </button>
              <button
                type="button"
                onClick={() => {
                  void fetchStudioData(selectedProject);
                  setRefreshNonce((n) => n + 1);
                }}
                className="rounded-xl border border-[#E1D9EC] bg-white p-1.5 text-[#2D2D30] hover:bg-[#E1D9EC]/40"
                title="Refresh workspace"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </form>
          )}

          {/* Project Switcher & Presenter Mode */}
          <div className="flex items-center gap-2">
            {projects.length > 0 && (
              <select
                value={selectedProject}
                onChange={(e) => setSelectedProject(e.target.value)}
                className="rounded-xl border border-[#E1D9EC] bg-[#F7F6FA] px-3 py-1.5 text-xs font-semibold text-[#1E1E1E] focus:border-[#2D2D30] focus:outline-none"
              >
                {projects.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} ({p.overallPercent}%)
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setPresenterMode((m) => !m)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                presenterMode
                  ? 'bg-[#FFD700] text-[#1E1E1E] shadow-sm'
                  : 'bg-[#2D2D30] text-white hover:bg-[#1E1E1E]'
              }`}
            >
              <MonitorPlay className="h-3.5 w-3.5" />
              {presenterMode ? 'Exit Presenter' : 'Presenter Mode'}
            </button>
          </div>
        </div>

        {workdirError && (
          <div className="border-t border-red-200 bg-red-50 px-5 py-1.5 text-xs text-red-700">
            {workdirError}
          </div>
        )}

        {/* Stage 1-5 Progress Tracker Bar */}
        {currentProject && (
          <div className="border-t border-[#E1D9EC]/70 bg-[#F7F6FA] px-5 py-2">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    {
                      key: 'script' as TabKey,
                      creditKey: 'stage1Script' as StageCreditKey,
                      label: `1. Script & Bible (${currentProject.stages.stage1Script.count}/${currentProject.stages.stage1Script.total})`,
                      done: currentProject.stages.stage1Script.done,
                    },
                    {
                      key: 'plates' as TabKey,
                      creditKey: 'stage2Plates' as StageCreditKey,
                      label: `2. Plates (${currentProject.stages.stage2Plates.count})`,
                      done: currentProject.stages.stage2Plates.done,
                    },
                    {
                      key: 'keyframes' as TabKey,
                      creditKey: 'stage3Keyframes' as StageCreditKey,
                      label: `3. Keyframes (F0: ${currentProject.stages.stage3Keyframes.frame0}/${currentProject.stages.stage3Keyframes.requiredF0 ?? currentProject.stages.stage3Keyframes.totalShots} • FN: ${currentProject.stages.stage3Keyframes.frameN}/${currentProject.stages.stage3Keyframes.requiredFN ?? currentProject.stages.stage3Keyframes.totalShots})`,
                      done: currentProject.stages.stage3Keyframes.done,
                    },
                    {
                      key: 'video' as TabKey,
                      creditKey: 'stage4Video' as StageCreditKey,
                      label: `4. Video (${currentProject.stages.stage4Video.count}/${currentProject.stages.stage4Video.total})`,
                      done: currentProject.stages.stage4Video.done,
                    },
                    {
                      key: 'soundstage' as TabKey,
                      creditKey: 'stage5Audio' as StageCreditKey,
                      label: `5. Dual Audio (${currentProject.stages.stage5Audio.count}/${currentProject.stages.stage5Audio.total})`,
                      done: currentProject.stages.stage5Audio.done,
                    },
                  ] as const
                ).map((pill) => {
                  const isActiveTab = !presenterMode && activeTab === pill.key;
                  const stageCr =
                    outputs?.project === currentProject.name
                      ? outputs.credits.stages[pill.creditKey]
                      : currentProject.stageCredits?.[pill.creditKey] ?? 0;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => handleStagePillClick(pill.key)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                        pill.done
                          ? 'bg-[#2D2D30] text-[#FFD700]'
                          : 'border border-[#E1D9EC] bg-white text-[#2D2D30]/80 hover:border-[#2D2D30]/40'
                      } ${isActiveTab ? 'ring-2 ring-[#FFD700]/80 ring-offset-1' : ''}`}
                    >
                      {pill.done && <CheckCircle2 className="h-3 w-3" />}
                      <span>{pill.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                          pill.done
                            ? 'bg-[#FFD700]/20 text-[#FFD700]'
                            : 'bg-[#E1D9EC]/70 text-[#2D2D30]'
                        }`}
                      >
                        {stageCr} cr
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#2D2D30]/60">
                {(() => {
                  const isCurrent = outputs?.project === currentProject.name;
                  const totalCr = isCurrent
                    ? Object.values(outputs.credits.stages).reduce((a, b) => a + b, 0)
                    : currentProject.totalCredits ?? 0;
                  const wasteCr = isCurrent
                    ? Object.values(outputs.credits.details || {}).reduce(
                        (a, e) => a + (e.wastedCredits ?? e.unitCost * e.regens),
                        0
                      )
                    : currentProject.wasteCredits ?? 0;
                  const regens = isCurrent
                    ? Object.values(outputs.credits.details || {}).reduce((a, e) => a + e.regens, 0)
                    : currentProject.totalRegens ?? 0;
                  const openSigs = isCurrent
                    ? (outputs.truth?.pendingSignals || []).filter((s) => s.status === 'open').length
                    : currentProject.openSignalsCount ?? 0;
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => handleStagePillClick('truth')}
                        className={`rounded px-2 py-0.5 font-semibold transition ${
                          openSigs > 0
                            ? 'bg-rose-600 text-white shadow-sm hover:bg-rose-700'
                            : 'bg-white text-[#2D2D30] border border-[#E1D9EC] hover:bg-[#E1D9EC]/40'
                        }`}
                        title="Open Single Source of Truth Scratchpad"
                      >
                        Truth: {openSigs} open signal{openSigs === 1 ? '' : 's'}
                      </button>
                      {isCurrent && outputs.credits.byProvider && outputs.credits.byProvider.length > 0 ? (
                        outputs.credits.byProvider
                          .filter((p) => p.total > 0 || p.provider === 'google_flow')
                          .map((p) => (
                            <span
                              key={p.provider}
                              className={`rounded px-2 py-0.5 font-semibold ${
                                p.provider === 'google_flow'
                                  ? 'bg-[#2D2D30] text-[#FFD700]'
                                  : 'border border-[#E1D9EC] bg-white text-[#2D2D30]'
                              }`}
                              title={`${p.label}: ${p.total} ${p.unit} (${p.count} gens)`}
                            >
                              {p.label}: {p.total} {p.unit}
                            </span>
                          ))
                      ) : (
                        <span className="rounded bg-[#2D2D30] px-2 py-0.5 font-semibold text-[#FFD700]">
                          Flow: {totalCr} cr
                        </span>
                      )}
                      <span
                        className={`rounded px-2 py-0.5 font-semibold ${
                          wasteCr > 0
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                        title="Credits spent on re-generations"
                      >
                        Waste: {wasteCr} cr ({regens} regen{regens === 1 ? '' : 's'})
                      </span>
                    </>
                  );
                })()}
                <span className="rounded bg-[#E1D9EC]/60 px-2 py-0.5 font-semibold text-[#1E1E1E]">
                  {currentProject.overallPercent}% Complete
                </span>
                <span className="hidden md:inline">{activeWorkdir}</span>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1440px] space-y-6 p-5">
        {!workdirError && projects.length === 0 && (
          <div className="rounded-2xl border border-[#E1D9EC] bg-white p-6 text-center text-xs text-[#2D2D30]/75">
            No animation projects found in <code className="font-mono">{activeWorkdir}</code>. Make sure the directory contains a project folder with <code className="font-mono">SERIES_BIBLE.md</code>, <code className="font-mono">scripts/</code>, <code className="font-mono">prompts/</code>, or <code className="font-mono">assets/</code>.
          </div>
        )}

        {graph && (
          <MascotStage
            agents={graph.agents}
            edges={graph.edges}
            selectedAgentId={selectedAgentId}
            onSelectAgent={(id) =>
              setSelectedAgentId((prev) => (prev === id ? null : id))
            }
            liveEvents={liveEvents}
            presenterMode={presenterMode}
            projectName={currentProject?.name}
            shotCount={currentProject?.stages.stage3Keyframes.totalShots}
          />
        )}

        {!presenterMode && selectedAgent && graph && (
          <AgentKnobPanel
            agent={selectedAgent}
            skills={graph.skills}
            onClose={() => setSelectedAgentId(null)}
            onSaveAgent={handleSaveAgent}
            onSaveSkill={handleSaveSkill}
          />
        )}

        {!presenterMode && (
          <div ref={playgroundRef}>
            {outputsError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-xs text-red-700">
                {outputsError}
              </div>
            ) : (
              <OutputPlayground
                outputs={outputs}
                loading={loadingOutputs}
                activeTab={activeTab}
                onTabChange={setActiveTab}
                onUpdateCredits={handleUpdateCredits}
                onTruthAction={handleTruthAction}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
