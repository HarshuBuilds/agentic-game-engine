# Agentic Game Engine (AGE)

An AI-first game engine where autonomous agents design, code, build, test, and iterate on Godot games — with humans in control through checkpoints, approvals, and undo.

## Architecture (adapted)

The original specification called for forking Godot and OpenCode via git submodules.
**Pragmatic adaptation used in this implementation:** instead of hard forks, AGE integrates with a *user-installed* Godot 4.x executable and injects an `age_bridge` GDScript addon into managed projects. This keeps the repo light, avoids megabyte-scale submodules, and still delivers every capability in the specs (process control, live scene manipulation, headless runs, previews).

**The desktop app is fully self-contained (no backend to run).** The engine logic (SQLite, LLM gateway, tools, orchestration, autonomous loop, security) runs **inside the Electron main process** on an in-process server; the React UI talks to it through a `contextBridge` IPC bridge (`electron/preload.cjs` + `ipcMain.handle('engine:api')`). There is no separate backend process, no port to configure, and Godot 4.3 is bundled under `core_platform/resources/godot/` (fetched via `scripts/fetch_godot.ps1`) — one app, everything embedded.

```
agentic-game-engine/
├── modules/                  # Specifications & task checklists (modules 0-12)
├── core_platform/            # TypeScript desktop platform (Node.js backend + React UI)
│   ├── src/
│   │   ├── index.ts          # AgenticPlatformOrchestrator entrypoint
│   │   ├── desktop/          # REST + JSON-RPC API server
│   │   ├── db/               # SQLite schema + repositories
│   │   ├── templates/        # Built-in Godot starter templates (.age manifests)
│   │   ├── os/               # Native dialogs, explorer, trash services
│   │   ├── secrets/          # Encrypted OS vault for API keys
│   │   ├── llm/              # Module 4: providers, router, gateway, budgets
│   │   ├── bridge/           # Module 2: Godot process manager + WebSocket RPC
│   │   ├── sandbox/          # Module 3: permissions, VFS interceptor, checkpoints, AI undo
│   │   ├── context/          # Module 5: tool registry, indexer/search, memory, knowledge graph
│   │   ├── orchestration/    # Module 6: DAG planner, message bus, specialist agents
│   │   ├── loop/             # Module 7: autonomous dev loop (plan→build→run→observe→fix)
│   │   ├── assets/           # Module 8: asset intelligence pipeline
│   │   ├── multimodal/       # Module 9: image/video/document ingestion
│   │   ├── security/         # Module 11: autonomy modes, conflicts, telemetry scrubbing
│   │   └── plugins/          # Module 12: plugin API
│   ├── ui/                   # React + Vite + Tailwind desktop UI
│   ├── godot/                # age_bridge addon + NPC runtime library shipped into projects
│   └── tests/                # Vitest suites
├── ai_services/              # Python auxiliary services (vision/analysis)
├── bridge/proto/             # Protobuf contracts
├── scripts/                  # Build, package, upstream-sync automation
└── docs/                     # ADRs, dev logs, screenshots
```

## Modules

| # | Name | Status |
|---|------|--------|
| 0 | Foundation & Repository | ✅ |
| 1 | Desktop Shell & Project Management | ✅ (213/213 tests) |
| 2 | Godot Bridge & Integration | ✅ (GDScript addon + WS RPC) |
| 3 | OpenCode Integration & Sandboxing | ✅ (git checkpoints, AI undo) |
| 4 | LLM Provider Abstraction & Gateway | ✅ (4 providers, router, budgets) |
| 5 | Context Engine & Tool Registry | ✅ (FTS5+vector hybrid, memory, KG) |
| 6 | Task Orchestration & Multi-Agent System | ✅ (DAG, bus, 5 specialist agents) |
| 7 | Autonomous Development Loop | ✅ (plan→build→run→observe→fix) |
| 8 | Web Research & Asset Intelligence | ✅ (PolyHaven keyless, pipeline) |
| 9 | Multimodal Input & References | ✅ (palette/UI/physics/FSM→GDD) |
| 10 | Advanced NPC & Game Systems | ✅ (GDScript runtime + TS archetypes) |
| 11 | Security, Conflict & Human-in-the-Loop | ✅ (policies, conflicts, audit) |
| 12 | Production Polish, Build & Ecosystem | ✅ (Electron, CI, plugin API) |

Build: `core_platform/dist/src/**` + `dist-ui/**` · Tests: **14 files, 213 passed** · Installers: `core_platform/release/AgenticEngine-Setup-0.1.0.exe` (77 MB) + Portable (77 MB) · Screenshots: `docs/dev/*.png` · macOS `.dmg` builds on macOS CI (`npm run dist:mac`)

## Quick start (development)

```bash
cd core_platform
npm install
npm run ui:build     # build the React frontend
npm run build        # compile TypeScript backend
npm test             # run the vitest suite
npm start            # launch the desktop platform server
```

Then open `http://localhost:7420` (the AGE Hub) in a browser, or run the packaged desktop app.

## Packaging

```bash
npm run dist:win     # Windows NSIS installer + portable .exe
npm run dist:mac     # macOS .dmg (must be executed on macOS or macOS CI)
```

## License

Apache-2.0
