# Module 1: Desktop Shell & Project Management - Detailed Execution Checklist

This document details the completed implementation tasks for Module 1 in alignment with the TypeScript desktop-first platform architecture.

## Phase 1: Core Platform Desktop Setup & IPC

### 1.1 Initialize React + TypeScript + Vite + Node Desktop Platform
- [ ] Node.js runtime and dependency setup in `core_platform/`.
- [ ] Select `React` as frontend UI library.
- [ ] Select `TypeScript` for full type safety across both frontend and backend runtime.
- [ ] Select `Vite` as the ultra-fast frontend bundler in `core_platform/ui`.
- [ ] Run `npm install` and verify dependencies in `core_platform/` and `core_platform/ui/`.
- [ ] Verified full app builds and passes Vitest integration test suite.

### 1.2 Desktop Architecture & API Bridge Configuration
- [ ] Configured Desktop Runtime Orchestrator in `core_platform/src/index.ts`.
- [ ] Implemented `DesktopServer` in `core_platform/src/desktop/server.ts` providing local REST & JSON-RPC API bridge.
- [ ] Defined security policies and local file scoping for project creation and metadata.
- [ ] Configured native OS dialogs and explorer hooks.

### 1.3 Set up Tailwind CSS and Styling Variables
- [ ] Installed Tailwind CSS, PostCSS, and Autoprefixer in `core_platform/ui/`.
- [ ] Configured `tailwind.config.js` scanning `.tsx` and `.html` files.
- [ ] Added Tailwind directives in `core_platform/ui/src/styles/globals.css`.
- [ ] Defined custom dark theme styling variables (background `#0f111a`, surface `#1a1d29`, accent `#8b5cf6`, primary `#6366f1`).
- [ ] Integrated `lucide-react` icons for smooth desktop UI visuals.

### 1.4 Establish Core Platform IPC & Client Bridge Boilerplate
- [ ] Created `core_platform/ui/src/api/desktop_api.ts` with typed methods for project CRUD, templates, preferences, and OS dialogs.
- [ ] Implemented error serialization and error boundary handling.
- [ ] Verified end-to-end communication between React frontend and TypeScript desktop backend in `core_platform/tests/orchestrator.test.ts`.

---

## Phase 2: Database Integration

### 2.1 Add SQLite to Core Platform Runtime
- [ ] Added `better-sqlite3` and `uuid` to `core_platform/package.json`.
- [ ] Bundled SQLite with WAL mode (`journal_mode = WAL`) and foreign key enforcement.

### 2.2 Write Database Initialization & Schema
- [ ] Created `core_platform/src/db/schema.ts` defining SQLite tables: `user_preferences`, `projects`, `recent_files`, and `templates`.
- [ ] Implemented dynamic app data directory resolution in `core_platform/src/db/database.ts` (`%APPDATA%/AgenticGameEngine/engine_core.db` on Windows, `~/.config/AgenticGameEngine/` on POSIX).
- [ ] Automated directory creation and schema migration bootstrap.

### 2.3 Implement Database Connection & State Management
- [ ] Created `EngineDatabase` class managing database lifecycle and connection instances.
- [ ] Integrated database into `AgenticPlatformOrchestrator` in `core_platform/src/index.ts`.

### 2.4 Implement `user_preferences` Repository
- [ ] Created `core_platform/src/db/preferences_repository.ts`.
- [ ] **Read:** `getPreferences()` retrieving theme, default project path, auto_save, and executable path overrides.
- [ ] **Update:** `updatePreferences(...)` updating user settings dynamically.

### 2.5 Implement `projects` Repository
- [ ] Created `core_platform/src/db/project_repository.ts`.
- [ ] **Create:** `createProject(...)` generating UUID v4 and inserting project record.
- [ ] **Read:** `getAllProjects()` ordered by `last_accessed DESC` with dynamic `is_missing` filesystem check.
- [ ] **Update:** `updateProject(...)` updating name, favorite state, description, and engine version.
- [ ] **Delete:** `deleteProjectRecord(...)` removing record from database.
- [ ] **Recent Files:** `recordRecentFile(...)` and `getRecentFiles(...)` tracking opened assets/scripts.

---

## Phase 3: UI - The Hub

### 3.1 Build Sidebar Component
- [ ] Created `core_platform/ui/src/components/layout/Sidebar.tsx`.
- [ ] Added brand header with "Agentic Engine" title and logo.
- [ ] Added navigation tabs ("Projects", "Templates", "Learn & Docs", "Settings") with active state indicators.
- [ ] Added Godot 4.3 Engine version and status indicator at bottom.

### 3.2 Build Top Bar Component
- [ ] Created `core_platform/ui/src/components/layout/TopBar.tsx`.
- [ ] Added live search input for project filtering.
- [ ] Added primary CTA "New Project" and secondary "Import Project" buttons.
- [ ] Added Refresh button.

### 3.3 Build Project Grid and Project Card Components
- [ ] Created `core_platform/ui/src/components/projects/ProjectCard.tsx` with thumbnail header, title, path, favorite star, template badge, and Godot version.
- [ ] Added action dropdown menu ("Open in OpenCode", "Show in Explorer", "Delete Project").
- [ ] Created `core_platform/ui/src/components/projects/ProjectGrid.tsx` with responsive grid layout (`grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4`).

### 3.4 Integrate Frontend with Desktop API
- [ ] Integrated `DesktopApi.getProjects()` on mount with React hooks.
- [ ] Handled missing path badges (`is_missing`) and disabled launch for missing paths.

### 3.5 Implement Empty States
- [ ] Created `core_platform/ui/src/components/projects/EmptyState.tsx`.
- [ ] Rendered custom illustrations and CTAs for both empty library and zero-match search queries.

---

## Phase 4: UI - Project Creation & Templates

### 4.1 Build New Project Modal UI
- [ ] Created `core_platform/ui/src/components/modals/NewProjectModal.tsx`.
- [ ] Added template selection, project name input, target location path with "Browse..." button, engine version select, and description.

### 4.2 Implement Template Selection Grid
- [ ] Created `core_platform/ui/src/components/modals/TemplateSelector.tsx`.
- [ ] Rendered visual template cards (Blank 2D, 2D Action Platformer, 3D Action Sandbox) with active borders and check badges.

### 4.3 Implement Template Scaffolding & Godot Project Setup
- [ ] Created `core_platform/src/templates/template_manager.ts`.
- [ ] Bundled 3 complete starter templates in `core_platform/src/templates/builtin/`:
  - `blank_2d`: Minimal 2D Godot 4.x scene and GDScript.
  - `platformer_2d`: 2D character controller with gravity, jump physics, collision layers, and level scene.
  - `sandbox_3d`: 3D environment with lighting, 3D character controller, and camera rig.
- [ ] Generated `project.age` manifest and updated `project.godot` configuration automatically.

### 4.4 Connect Project Creation Flow
- [ ] Connected "Create Project" button to `DesktopApi.createProject(...)`.
- [ ] Added validation to ensure destination path is not an existing non-empty folder.
- [ ] Inserted record into SQLite `projects` table and refreshed grid.

### 4.5 Add Loading Indicators & Error Handling
- [ ] Added loading spinner during project scaffolding.
- [ ] Rendered inline error banners for validation failures.

---

## Phase 5: OS & Native Integration

### 5.1 Implement Native Folder Dialogs
- [ ] Created `core_platform/src/os/file_dialogs.ts` with cross-platform native directory picker dialogs.
- [ ] Wired "Browse..." button in New Project Modal and Settings View to native folder dialogs.

### 5.2 Implement "Reveal in Explorer"
- [ ] Created `core_platform/src/os/explorer_service.ts` supporting Windows Explorer (`explorer.exe /select`), macOS Finder (`open -R`), and Linux (`xdg-open`).
- [ ] Wired "Show in Explorer" in `ProjectCard` action menu.

### 5.3 Implement Safe Deletion ("Move to Trash")
- [ ] Created `core_platform/src/os/trash_service.ts` moving files to the OS Recycle Bin on Windows, Finder Trash on macOS, and `gio trash` on Linux.
- [ ] Created `DeleteConfirmModal.tsx` allowing users to choose between removing from list only or moving folder to Recycle Bin.

### 5.4 Automated Verification & Vitest Test Suite
- [ ] Created `core_platform/tests/db.test.ts` (SQLite schema, preferences, project CRUD, recent files).
- [ ] Created `core_platform/tests/templates.test.ts` (builtin template syncing, 2D platformer & 3D sandbox scaffolding, `project.godot` renaming).
- [ ] Created `core_platform/tests/orchestrator.test.ts` (REST/IPC API endpoints, project creation, updates, and deletion).
- [ ] All 16 automated tests passing with 100% success rate.
