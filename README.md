# OpenFrame CrewControl

**Direct the story. Let the bots do the busywork.**

`openframe-crewcontrol` is the live visual control plane for **[`openframe-animation-harness`](https://github.com/phantomcoder1996/openframe-animation-harness)**. It watches your animation workspace in real time (SQLite `movie_memory.db`, `SERIES_BIBLE.md`, `prompts/`, `assets/`, and `agents/*/SKILL.md`), lets you inspect every stage, compare takes side-by-side, audit credit spend, tune agent skills, and queue regeneration signals without touching raw JSON or SQL.

<p align="center">
  <img src="docs/images/crewcontrol_overview.png" alt="OpenFrame CrewControl Overview — Studio Stage and 8-Agent Graph" width="100%" />
</p>

---

## ✨ Key Features

- **Live Studio Stage & Handoff Graph:** Watch the 8-agent crew (`production_supervisor`, `showrunner`, `screenwriter`, `art_director`, `voice_director`, `cinematographer`, `keyframe_artist`, `sound_designer`) in **Live Antigravity** mode via SSE, or replay the pipeline in **Playback Sim**.
- **Interactive Agent Knob & `SKILL.md` Editor:** Click any mascot on the stage to toggle its assigned skills, inspect MCP directives, and edit its `agents/*.md` or `SKILL.md` instructions directly from the UI.
- **Stage Progress & Credit Waste Telemetry:** Top bar tracks completion across all 5 stages, total credits spent, regeneration waste, and open `signals`.
- **Presenter Mode & Multi-Project Switcher:** Switch between projects in your workspace or toggle **Presenter Mode** for clean full-screen reviews.

<p align="center">
  <img src="docs/images/agent_knob_panel.png" alt="Agent Knob Panel and SKILL.md Editor" width="100%" />
</p>

---

## 🚀 Installation & Usage

### Prerequisites
- **Node.js** 18+ (20+ recommended)
- **Python 3** (used to invoke `tools/studio_toolkit/cli.py` from `openframe-animation-harness`)
- An animation workspace using [`openframe-animation-harness`](https://github.com/phantomcoder1996/openframe-animation-harness)

### Start CrewControl

```bash
git clone https://github.com/phantomcoder1996/openframe-crewcontrol.git
cd openframe-crewcontrol
npm install

# Point CrewControl at your animation workspace (or switch anytime in the top bar)
npm run dev -- --workdir /path/to/your/Animations
```

Open **`http://localhost:4173`** in your browser (API server runs on port `4174`).

You can also pass the workspace via environment variable:
```bash
WORKDIR=/path/to/your/Animations npm run dev
```

For production builds:
```bash
npm run build
WORKDIR=/path/to/your/Animations npm run server
```

---

## 🗂️ Workspace Tabs Explained

### 1. Script & Dual-Audio Sync
Inspect scene-by-scene scripts, dialogue lines, timing windows, and dual-language / voice-over audio sync status side-by-side.

<p align="center">
  <img src="docs/images/tab_script.png" alt="Script & Dual-Audio Sync Tab" width="100%" />
</p>

### 2. Stage 2 Asset Plates
Browse all locked 4-view character turnarounds, empty 16:9 Master Location Plates, and Hero Prop sheets (`@char_*`, `@loc_*`, `@prop_*`) with lightbox zoom and `@tag` handles.

<p align="center">
  <img src="docs/images/tab_plates.png" alt="Stage 2 Asset Plates Tab" width="100%" />
</p>

### 3. Stage 3 Keyframes
Compare **Frame 0 (Start)** and **Frame N (End)** for every shot, flip between takes (`Take 1`, `Take 2`, ...), verify `Approved` / `Locked` states, or click **Regen** to queue a regeneration signal.

<p align="center">
  <img src="docs/images/tab_keyframes.png" alt="Stage 3 Keyframes Tab" width="100%" />
</p>

### 4. Stage 4 Video Prompts
Review each shot's conditioning mode (`start_end_frames`, `reference_images`, `chain_continue`), video model, verbatim prompt, and rendered video takes.

<p align="center">
  <img src="docs/images/tab_video.png" alt="Stage 4 Video Prompts Tab" width="100%" />
</p>

### 5. Stage 5 Soundstage
Audit the 4-stem soundstage (`DX`, `AMB`, `SFX`, `MX`), spotted Foley/Music cues, J/L-cut overlaps, and final assembled audio/video tracks.

<p align="center">
  <img src="docs/images/tab_soundstage.png" alt="Stage 5 Soundstage Tab" width="100%" />
</p>

### 6. Cost Breakdown
Track **Total Credits Used**, **Effective (1st-Try)** spend, **Re-gen Waste**, and **Credit Efficiency %** broken down by model, media type, stage, and per-generation ledger.

<p align="center">
  <img src="docs/images/tab_costs.png" alt="Cost Breakdown Tab" width="100%" />
</p>

### 7. Signals & Approvals (`movie_memory.db` → `signals`)
View and manage pending human regeneration signals queued for the `openframe-animation-harness` Coordinator. When you flag a shot or asset in CrewControl, it writes directly to `movie_memory.db` so the next agent run picks it up automatically.

<p align="center">
  <img src="docs/images/tab_signals.png" alt="Signals & Approvals Tab" width="100%" />
</p>

---

## 🔗 Ecosystem Links

- **Agent Harness Plugin:** [`openframe-animation-harness`](https://github.com/phantomcoder1996/openframe-animation-harness)
- **Google Flow MCP Server (OpenFrame Fork):** [`flow-mcp`](https://github.com/phantomcoder1996/flow-mcp)

---

## 📄 License
MIT License.
