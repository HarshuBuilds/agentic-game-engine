# Module 1: Desktop Shell & Project Management - Detailed Execution Checklist

This document expands the task breakdown from the detailed specification into a highly detailed, actionable checklist for execution.

## Phase 1: Core Tauri Setup & IPC

### 1.1 Initialize Tauri + React + TypeScript + Vite project
- [ ] Install prerequisite tools: Node.js (v18+), Rust (latest stable via `rustup`), and OS-specific build tools (e.g., `build-essential` on Linux, C++ build tools via Visual Studio on Windows).
- [ ] Run `npm create tauri-app@latest` in the terminal to scaffold the project.
- [ ] Select `React` as the frontend framework.
- [ ] Select `TypeScript` for type safety.
- [ ] Select `Vite` as the bundler.
- [ ] Run `npm install` in the generated project directory to fetch all dependencies.
- [ ] Verify the basic app builds and runs successfully via `npm run tauri dev`.

### 1.2 Configure `tauri.conf.json`
- [ ] Set the `productName` to `"Agentic Game Engine"`.
- [ ] Update the `identifier` to a reverse domain notation (e.g., `"com.agentic.engine"`).
- [ ] Configure `window` settings:
  - [ ] Set `title` to `"Agentic Engine Hub"`.
  - [ ] Set `width` to `1280` and `height` to `800` (default size).
  - [ ] Set `minWidth` to `1024` and `minHeight` to `600`.
  - [ ] Enable `center: true` so the app opens in the screen center.
  - [ ] Disable `transparent` unless a custom OS titlebar implementation is planned.
- [ ] Define security policies and OS permissions under `tauri > allowlist`:
  - [ ] Enable `fs` scopes for reading/writing inside the `$APPDATA` directory (required for the SQLite database and configurations).
  - [ ] Enable `dialog` APIs for folder selection dialogs.
  - [ ] Enable `shell > open` to launch external file explorers or URLs securely.

### 1.3 Set up Tailwind CSS and basic styling variables
- [ ] Install Tailwind CSS, PostCSS, and Autoprefixer: `npm install -D tailwindcss postcss autoprefixer`.
- [ ] Initialize the Tailwind configuration: `npx tailwindcss init -p`.
- [ ] Update `tailwind.config.js` to scan `.tsx` and `.html` files in the `src` directory for class names.
- [ ] Add the Tailwind directives (`@tailwind base; @tailwind components; @tailwind utilities;`) to the main CSS file (e.g., `src/styles.css`).
- [ ] Define custom styling variables in `tailwind.config.js` (colors, spacing, typography) matching the default dark theme (e.g., background `#1e1e2e`, text `#cdd6f4`, accent colors).
- [ ] Install Framer Motion (`npm install framer-motion`) to handle fluid, performant animations for modals and layout shifts.

### 1.4 Establish Rust-to-React IPC boilerplate
- [ ] In Rust (`src-tauri/src`), create a standard error type/macro that implements `serde::Serialize`. This ensures backend errors are converted into JSON-compatible responses for the frontend instead of causing panics.
- [ ] Define a `Result<T, String>` type alias in Rust specifically for Tauri commands.
- [ ] In the React frontend, create an API service module (`src/api/ipc.ts`).
- [ ] Implement typed wrapper functions using `@tauri-apps/api/invoke` that enforce TypeScript return types via Generics.
- [ ] Implement a basic ping-pong integration test: `#[tauri::command] fn ping() -> String { "pong".to_string() }` and call it from React on mount to verify IPC functionality.

## Phase 2: Database Integration

### 2.1 Add `rusqlite` crate to Rust backend
- [ ] Navigate to `src-tauri` and open `Cargo.toml`.
- [ ] Add dependencies: `rusqlite = { version = "0.29", features = ["bundled"] }`. The `bundled` feature ensures SQLite is compiled in, removing external OS dependency requirements.
- [ ] Add serialization dependencies: `serde = { version = "1.0", features = ["derive"] }` and `serde_json`.

### 2.2 Write database initialization script
- [ ] Create a new Rust module `src-tauri/src/db.rs`.
- [ ] Define a function `initialize_db(app_handle: &tauri::AppHandle) -> Result<rusqlite::Connection, rusqlite::Error>`.
- [ ] Resolve the app data directory dynamically using Tauri's `path_resolver().app_data_dir()`.
- [ ] Ensure the database directory exists before creating the file by utilizing `std::fs::create_dir_all`.
- [ ] Open the SQLite connection to `engine_core.db`.
- [ ] Execute the SQL `CREATE TABLE IF NOT EXISTS` commands defined in the spec for: `user_preferences`, `projects`, `recent_files`, and `templates`.

### 2.3 Implement Rust state management for SQLite connection pool
- [ ] Wrap a `rusqlite::Connection` in a `std::sync::Mutex` as Managed State to allow concurrent access across different Tauri commands.
- [ ] Register the database connection as Tauri state during app initialization in `src-tauri/src/main.rs` using `.manage(DbState { conn: Mutex::new(conn) })`.
- [ ] Inject `tauri::State<'_, DbState>` into all CRUD commands signature to access the database.

### 2.4 Write Rust CRUD functions for `user_preferences`
- [ ] Define a `Preferences` struct matching the schema with `#[derive(Serialize, Deserialize)]`.
- [ ] **Read Command:** `#[tauri::command] fn get_user_preferences(state: tauri::State<DbState>) -> Result<Preferences, String>`. Execute `SELECT * FROM user_preferences WHERE id = 1`. If no rows exist, insert default values and return them.
- [ ] **Update Command:** `#[tauri::command] fn update_user_preferences(...) -> Result<(), String>`. Execute an `UPDATE` statement altering the preferences.

### 2.5 Write Rust CRUD functions for `projects`
- [ ] Define a `Project` struct matching the schema.
- [ ] **Create Command:** `insert_project(...)`. Use the `uuid` crate to generate a UUID v4 for `project_id`. Insert the row.
- [ ] **Read Command:** `get_projects(...)`. Execute `SELECT * FROM projects ORDER BY last_accessed DESC`.
- [ ] **Update Command:** `update_project(...)`. Perform an `UPDATE` statement dynamically applying passed fields.
- [ ] **Delete Command:** `delete_project_record(...)`. Remove the record where `project_id` matches.

## Phase 3: UI - The Hub

### 3.1 Build Sidebar component
- [ ] Create `Sidebar.tsx` in React.
- [ ] Implement a vertical flexbox layout container mapped to the left edge of the screen.
- [ ] Add a user avatar/profile placeholder section at the top.
- [ ] Map over navigation items ("Projects", "Templates", "Learn") creating active/inactive styling states (use React Router `NavLink` or conditional styling).
- [ ] Place the Engine Version string at the bottom.

### 3.2 Build Top Bar component
- [ ] Create `TopBar.tsx`.
- [ ] Implement a horizontal flex layout spanning the top of the main content area.
- [ ] Add a prominent search input field (`<input type="text">`) with a magnifying glass icon for filtering projects by name locally.
- [ ] Add a primary CTA button: "New Project". This will trigger the modal.
- [ ] Add a secondary button: "Import Project".

### 3.3 Build Project Grid and Project Card components
- [ ] Create `ProjectCard.tsx` that accepts a `Project` object as props.
- [ ] Layout the card: Thumbnail placeholder at the top, Project Title, Last Modified relative time string (formatted using `date-fns` `formatDistanceToNow`), and a Template badge.
- [ ] Add an action menu (three dots icon) opening a dropdown/popover with options: 'Open in Explorer', 'Rename', and 'Delete'.
- [ ] Create `ProjectGrid.tsx` utilizing responsive CSS Grid classes (e.g., `grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6`).

### 3.4 Integrate frontend with `get_projects` IPC call
- [ ] Use a React `useEffect` hook or `@tanstack/react-query` to fetch projects immediately on component mount.
- [ ] Call `ipc.invoke('get_projects')`.
- [ ] Store the returned projects array in local React state.
- [ ] Iterate through the list. Note: Add logic in the backend to verify the `path` exists on disk before returning. If a path is missing, add a visual flag in `ProjectCard` (e.g., greyed out with a "Path Missing" warning).

### 3.5 Implement empty states
- [ ] Create an `EmptyState.tsx` component.
- [ ] Conditionally render this component inside the main area if the fetched `projects` array is empty.
- [ ] Provide an appealing SVG illustration, a title ("No projects yet"), and a prominent "Create your first project" button to guide the user.

## Phase 4: UI - Project Creation & Templates

### 4.1 Build New Project Modal UI
- [ ] Create a `NewProjectModal.tsx` wrapper component.
- [ ] Use Framer Motion `AnimatePresence` and `motion.div` for smooth fade-in/slide-up animations.
- [ ] Add a semi-transparent overlay background (`bg-black/50 backdrop-blur-sm`).
- [ ] Implement the layout container holding the template selection and project detail form.

### 4.2 Implement Template Selection grid
- [ ] Fetch available templates from the backend (for initial phase, can mock core templates).
- [ ] Render templates as selectable cards in the modal (Blank, 2D Platformer, etc.).
- [ ] Highlight the currently selected template using state to toggle a distinct border/glow class.

### 4.3 Write Rust function to unpack `.agetemplate` files
- [ ] Add a zip-extraction crate (e.g., `zip`) to `Cargo.toml`.
- [ ] In Rust, create a command `#[tauri::command] fn unpack_template(template_id: String, target_path: String) -> Result<(), String>`.
- [ ] Open the `.agetemplate` (zip format) file using `std::fs::File`.
- [ ] Iterate over the archive and extract files cleanly to the `target_path`.
- [ ] Implement error handling: Ensure extraction stops gracefully if a file fails, returning a descriptive error.

### 4.4 Connect "Create" button to `create_project` IPC call
- [ ] In React, build a form to collect: Project Name (text), Target Location Path (text), Engine Version (select).
- [ ] On submit, prevent default form submission and disable the button.
- [ ] Call `ipc.invoke('create_project', { name, path, templateId, version })`.
- [ ] Rust backend sequence to implement:
  - [ ] Validate target path doesn't exist or is an empty directory.
  - [ ] Call `unpack_template`.
  - [ ] Generate `project_id` (UUID v4).
  - [ ] Create a `project.json` file inside the extracted folder containing project metadata.
  - [ ] Execute the SQL `INSERT` to add the project to the database.

### 4.5 Add loading indicators and error handling
- [ ] Inside the modal, switch to a "Creating..." state utilizing a spinner or progress bar during backend execution.
- [ ] If an error is returned (e.g., "Folder already contains files"), display the string inline with red text and re-enable the submit button.
- [ ] On success, close the modal, trigger a re-fetch of the projects list, and show a success toast notification using a library like `react-hot-toast`.

## Phase 5: File System & OS Integration

### 5.1 Implement native file dialogs for "Browse Location"
- [ ] In the New Project form, add a "Browse" button next to the Location path input.
- [ ] Import Tauri's API: `import { open } from '@tauri-apps/api/dialog'`.
- [ ] Bind click handler to invoke `open({ directory: true, multiple: false })`.
- [ ] Await the result and update the React path input state with the returned OS-specific path string.

### 5.2 Implement "Open in File Explorer" feature
- [ ] Add the `open` crate to `Cargo.toml`.
- [ ] In Rust, create `#[tauri::command] fn open_in_explorer(path: String) -> Result<(), String>`.
- [ ] Execute `open::that(path)`. This handles opening Explorer on Windows, Finder on Mac, or Nautilus on Linux.
- [ ] Wire this command to the `ProjectCard`'s action dropdown menu in React.

### 5.3 Implement "Move to Trash" logic for project deletion
- [ ] Add the `trash` crate to `Cargo.toml`.
- [ ] In the Rust `delete_project` command, receive a `delete_files` boolean parameter.
- [ ] If `delete_files` is `true`, call `trash::delete(&path)`.
- [ ] If successful, delete the database record via the SQLite state.
- [ ] Handle potential errors (e.g., file locked by another process) and fallback or notify the frontend.

### 5.4 Set up deep linking
- [ ] Configure deep linking using the `tauri-plugin-deep-link` crate.
- [ ] Register the custom URL scheme (e.g., `agentic://`).
- [ ] In Rust, handle the application lifecycle `on_open_url` event hook.
- [ ] Parse the URL payload (e.g., `agentic://open?project=<uuid>`).
- [ ] Emit a global event to the React frontend: `tauri::event::emit_all(&app, "deep-link-open", payload)`.
- [ ] In React, set up a global listener using Tauri's `@tauri-apps/api/event` to intercept "deep-link-open" and trigger the corresponding UI transition (e.g., opening the project editor).
