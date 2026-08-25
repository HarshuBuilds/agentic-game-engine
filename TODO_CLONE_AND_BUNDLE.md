# TODO — Clone, Modify & Bundle (Godot + OpenCode into AGE)

> Goal: AGE desktop app ships Godot inside it. User installs only AGE — engines, projects, and AI work in one place.

## Phase 0 — Commit Current Version (Do First)
- [ ] `git add -A` (captures deletions of old scaffold + 14/213-test core_platform, dist-ui, docs/dev screenshots, LICENSE/CONTRIBUTING)
- [ ] `git commit -m "feat: agentic game engine MVP (14 modules, 213 tests, win installer + screenshots)"`
- [ ] `git remote add origin <url>` — `gh` not authenticated, so user must supply URL or run `gh auth login`
- [ ] `git push -u origin <branch>`

## Phase 1 — Clone Upstream Repos
- [ ] Recreate `.gitmodules`:
  ```
  [submodule "engine"]
    path = engine
    url = https://github.com/godotengine/godot.git
    branch = 4.3
  [submodule "ide"]
    path = ide
    url = https://github.com/sst/opencode.git
  ```
- [ ] `git submodule update --init --depth 1 -- engine`  (~80 MB shallow)
- [ ] `git submodule update --init --depth 1 -- ide`    (~40 MB shallow)
- [ ] Verify: `git submodule status` shows both initialized
- [ ] Create `agentic-dev` branches in each: `git -C engine checkout -b agentic-dev`, same for `ide`

## Phase 2 — Modify Godot For AGE Use Case
- [ ] Add engine module skeleton `engine/modules/age_bridge/`:
  - `SCsub` + `config.py` (register module)
  - `age_bridge_module.cpp` / `.h` exposing singleton `AGEBridge` (`get_version() -> "0.1.0"`)
  - Comment `// AGENTIC_ENGINE_MOD` on every patched file per spec 4.2
- [ ] Copy `core_platform/godot/addons/age_bridge/` into `engine/` docs as reference
- [ ] Update `engine/README.md` note: AGE modifications + build flag `module_age_bridge_enabled=yes`
- [ ] **Note:** Full Godot C++ build requires MSVC + SCons + ~8 GB RAM and hours; attempt `scons target=editor` only if `cl.exe` is present, otherwise leave source modifications as documented fork
- [ ] Bundle prebuilt fallback (to achieve "Godot inside app" without compiling):
  - Download `https://github.com/godotengine/godot/releases/download/4.3-stable/Godot_v4.3-stable_win64.exe.zip`
  - Extract to `core_platform/resources/godot/Godot_v4.3-stable_win64.exe`
  - `git add` the binary (or download at build time via `scripts/fetch_godot.ps1`)

## Phase 3 — Modify OpenCode For AGE Use Case
- [ ] After cloning `sst/opencode`, inspect `packages/` layout (TUI + TypeScript SDK)
- [ ] Add `docs/AGE_INTEGRATION.md` describing how AGE Orchestrator calls OpenCode daemon
- [ ] Add `plugins/age-bridge/` stub package (or `.opencode/age.json`) exposing:
  - `age.create_project`, `age.loop_run`, `age.tool_execute` commands that proxy to `http://127.0.0.1:7420/api/*`
- [ ] Patch `ide/` `package.json` or `opencode.json` to register AGE plugin
- [ ] Document dev workflow: `cd ide && npm install && npm run dev` alongside `core_platform`

## Phase 4 — Make Godot Present In App (One-Place Launcher)
- [ ] Update `core_platform/src/bridge/process_manager.ts:resolveExecutable()` to check in order:
  1. `GODOT_BIN_PATH` env
  2. `path.join(app.getPath('appData'), '../resources/godot/...')` via `process.resourcesPath` (packaged) fallback
  3. `core_platform/resources/godot/Godot_v4.3-stable_win64.exe` (dev)
  4. Existing Program Files / LOCALAPPDATA scan
- [ ] Add to `core_platform/electron-builder.yml`:
  ```yaml
  extraResources:
    - from: resources/godot
      to: godot
      filter: ["**/*"]
  ```
- [ ] Verify bundled resolution works in packaged app (`process.resourcesPath`)

## Phase 5 — Testing
- [ ] `core_platform/node_modules/.bin/tsc -p core_platform/tsconfig.json --noEmit` → clean
- [ ] `core_platform/node_modules/.bin/vitest run` → 14 files / 213 tests (currently green)
- [ ] Integration smoke: `node core_platform/dist/src/index.js &` then `curl http://127.0.0.1:7420/api/health`, `/api/llm/models`, `/api/tools`
- [ ] Screenshot regression: `node core_platform/scripts/screenshot.mjs` produces 5 PNGs in `docs/dev/` without CORS errors
- [ ] Cold-start test of installed `AgenticEngine-Setup-*.exe` on clean VM (no Godot installed) → New Project → scaffold → Godot binary resolves

## Phase 6 — Package .exe and .dmg
- [ ] `cd core_platform && npm run build && npm run ui:build`
- [ ] **Windows:** `npx electron-builder --win nsis portable --config electron-builder.yml` → `release/AgenticEngine-Setup-0.1.0.exe` (~77 MB) + Portable
- [ ] **macOS:** must run on macOS or `macos-latest` CI: `npx electron-builder --mac dmg --config electron-builder.yml` → `release/AgenticEngine-0.1.0-*.dmg`
  - Local Windows attempt correctly fails: "Build for macOS is supported only on macOS" — use GitHub Actions job `build-macos` in `.github/workflows/ci-main.yml`
- [ ] Upload artifacts: `actions/upload-artifact@v4` for both platforms

## Notes & Risks
- VS Build Tools not installed (better-sqlite3 failed to compile earlier) → disable native rebuild attempts; stick to `node:sqlite`.
- Godot source clone is ~3 GB full history; shallow `--depth 1` keeps it ~80 MB and is sufficient for modifications.
- No `gh auth` / no `git remote` currently — push blocked until user provides remote URL.
