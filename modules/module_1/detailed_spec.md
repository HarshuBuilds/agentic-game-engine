# Module 1: Desktop Shell & Project Management - Detailed Specification

## 1. Overview
The Desktop Shell & Project Management module serves as the foundational entry point for the Agentic Game Engine. It provides a native, offline-first desktop experience where users can manage their game projects, access templates, and configure engine-level settings. The primary goal is to ensure a fast, reliable, and user-friendly interface that acts as the control center for all subsequent engine modules.

## 2. Architectural Decisions

### 2.1 Desktop Framework: Tauri vs. Electron
**Decision:** **Tauri**
*   **Rationale:** Tauri offers a significantly smaller bundle size and lower memory footprint compared to Electron by utilizing the OS's native webview (WebView2 on Windows, WebKit on macOS/Linux) instead of bundling a full Chromium instance.
*   **Backend:** Rust. Provides memory safety, high performance for heavy engine tasks (file I/O, asset processing), and a robust ecosystem.
*   **Frontend:** React (TypeScript) + Tailwind CSS + Framer Motion. Ensures a modern, responsive, and highly maintainable UI.

### 2.2 Database: Offline-First SQLite
**Decision:** **SQLite** (via `rusqlite` in Rust backend or Tauri SQLite plugin).
*   **Rationale:** The engine must be fully functional offline. SQLite provides a lightweight, zero-configuration, transactional SQL database engine that is perfect for local project metadata, user preferences, and offline caching of assets/templates.

### 2.3 IPC (Inter-Process Communication)
*   **Mechanism:** Tauri Commands. The React frontend will invoke Rust functions asynchronously for all OS-level operations (file system access, database queries, process management).

## 3. Offline-First SQLite Database Schema

The SQLite database (`engine_core.db`) will reside in the user's application data directory.

```sql
-- Table: users (Preferences and local profile)
CREATE TABLE IF NOT EXISTS user_preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1), -- Single row table
    theme TEXT DEFAULT 'dark',
    default_project_path TEXT,
    auto_save BOOLEAN DEFAULT 1,
    telemetry_enabled BOOLEAN DEFAULT 0
);

-- Table: projects (Core metadata for all games)
CREATE TABLE IF NOT EXISTS projects (
    project_id TEXT PRIMARY KEY, -- UUID
    name TEXT NOT NULL,
    description TEXT,
    path TEXT NOT NULL UNIQUE,
    template_used TEXT,
    engine_version TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_accessed DATETIME DEFAULT CURRENT_TIMESTAMP,
    thumbnail_path TEXT,
    is_favorite BOOLEAN DEFAULT 0
);

-- Table: recent_files (For quick access within projects)
CREATE TABLE IF NOT EXISTS recent_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    file_path TEXT NOT NULL,
    opened_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(project_id) REFERENCES projects(project_id) ON DELETE CASCADE
);

-- Table: templates (Cached templates available offline)
CREATE TABLE IF NOT EXISTS templates (
    template_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    category TEXT, -- e.g., '2D Platformer', '3D RPG', 'Empty'
    local_archive_path TEXT,
    version TEXT,
    installed_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

## 4. UI Layouts

### 4.1 The Hub (Main Dashboard)
**Structure:**
*   **Sidebar (Left):**
    *   User Profile / Settings Avatar.
    *   Navigation Links: "Projects", "Templates", "Learn", "Marketplace" (Future).
    *   Engine Version Indicator (e.g., `v1.0.0-beta`).
*   **Main Content Area (Right):**
    *   **Top Bar:** Search bar (find projects by name), "New Project" primary button, "Import Project" secondary button.
    *   **Content Grid:** Grid of project cards.
    *   **Project Card:** Thumbnail, Project Name, Last Modified Date, Template Badge, "..." menu (Open in Explorer, Rename, Delete).

### 4.2 New Project Wizard (Modal)
**Steps:**
1.  **Template Selection:** Grid of available templates (Blank, 2D Platformer, FPS, Visual Novel).
2.  **Project Details:**
    *   Project Name (Input text).
    *   Location (Path selector, defaults to `user_preferences.default_project_path`).
    *   Engine Version (Dropdown, defaults to latest installed).
3.  **Creation Progress:** A loading bar showing file extraction, dependency installation, and workspace initialization.

### 4.3 Settings View
*   **Tabs:** General, Appearance, Keybindings, Advanced.
*   **General:** Default project directory, language.
*   **Appearance:** Theme (Light/Dark/System), Accent Color.
*   **Advanced:** Clear Cache, Export Logs, Factory Reset.

## 5. Project CRUD Operations & Procedures

### 5.1 Create (New Project)
1.  **Frontend:** User submits "New Project" form.
2.  **IPC Call:** `invoke('create_project', { name, path, templateId })`.
3.  **Rust Backend:**
    *   Validate path (ensure directory doesn't exist or is empty).
    *   If `templateId` is provided, locate the template archive (`.zip` or `.tar.gz`) from the local template cache.
    *   Extract template contents to the target `path`.
    *   Generate a unique `project_id` (UUID v4).
    *   Create a `project.json` (or `project.age`) inside the project folder with metadata.
    *   Insert record into the `projects` SQLite table.
4.  **Frontend:** Update state, redirect to Project Editor view or show success toast.

### 5.2 Read (Load Projects)
1.  **IPC Call:** `invoke('get_projects')`.
2.  **Rust Backend:**
    *   Query `SELECT * FROM projects ORDER BY last_accessed DESC`.
    *   Iterate through results and verify that the `path` still exists on disk.
    *   If a path is missing, mark as 'missing' in the response (do not auto-delete, user might have unmounted a drive).
3.  **Frontend:** Render project cards.

### 5.3 Update (Rename/Modify)
1.  **IPC Call:** `invoke('update_project', { projectId, updates })`.
2.  **Rust Backend:**
    *   Update `project.json` on disk.
    *   Execute `UPDATE projects SET ... WHERE project_id = ?`.
3.  **Frontend:** Optimistically update UI.

### 5.4 Delete (Remove Project)
1.  **Frontend:** User selects "Delete Project". Prompt confirmation ("Delete from list only" vs "Move to Trash").
2.  **IPC Call:** `invoke('delete_project', { projectId, deleteFiles })`.
3.  **Rust Backend:**
    *   Remove record from `projects` SQLite table.
    *   If `deleteFiles` is true, use OS APIs (e.g., `trash` crate in Rust) to move the folder to the recycle bin.
4.  **Frontend:** Remove from grid.

## 6. One-Click Game Templates

### 6.1 Template Architecture
Templates are pre-configured project folders zipped into an archive (`.agetemplate`).
They contain:
*   `template.json`: Metadata (name, description, required engine version).
*   `assets/`: Starter sprites, sounds, UI elements.
*   `scenes/`: Pre-built initial scene (e.g., Main Menu, Level 1).
*   `scripts/`: Basic movement or logic scripts (Agentic Engine syntax).

### 6.2 Template Delivery & Offline Caching
*   **Bundled:** The engine installer bundles 3-5 core templates.
*   **Online Sync:** When connected to the internet, the engine fetches a `templates_manifest.json` from the central server.
*   **Caching:** If a user clicks a non-local template, it downloads to `%APPDATA%/AgenticEngine/templates/`, inserts a record into the `templates` SQLite table, and is henceforth available offline.

## 7. Exhaustive Task Breakdown

### Phase 1: Core Tauri Setup & IPC
- [ ] Initialize Tauri + React + TypeScript + Vite project.
- [ ] Configure `tauri.conf.json` (window size, title, security policies, permissions).
- [ ] Set up Tailwind CSS and basic styling variables.
- [ ] Establish Rust-to-React IPC boilerplate and error handling wrapper.

### Phase 2: Database Integration
- [ ] Add `rusqlite` crate to Rust backend.
- [ ] Write database initialization script (create tables if not exists).
- [ ] Implement Rust state management to hold the SQLite connection pool.
- [ ] Write Rust CRUD functions for `user_preferences`.
- [ ] Write Rust CRUD functions for `projects`.

### Phase 3: UI - The Hub
- [ ] Build Sidebar component.
- [ ] Build Top Bar component.
- [ ] Build Project Grid and Project Card components.
- [ ] Integrate frontend with `get_projects` IPC call to populate grid.
- [ ] Implement empty states (no projects found).

### Phase 4: UI - Project Creation & Templates
- [ ] Build New Project Modal UI.
- [ ] Implement Template Selection grid within the modal.
- [ ] Write Rust function to unpack `.agetemplate` files securely.
- [ ] Connect "Create" button to `create_project` IPC call.
- [ ] Add loading indicators and error boundary handling for creation process.

### Phase 5: File System & OS Integration
- [ ] Implement native file dialogs using Tauri API for "Browse Location".
- [ ] Implement "Open in File Explorer" feature using `open` crate in Rust.
- [ ] Implement "Move to Trash" logic for project deletion.
- [ ] Set up deep linking (e.g., `agentic://open?project=uuid`) for opening projects from external sources.
