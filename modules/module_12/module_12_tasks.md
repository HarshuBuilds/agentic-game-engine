# Module 12 Tasks: Production Polish, Build & Ecosystem
*Highly detailed, step-by-step actionable checklist for execution.*

## 3.1 Build Pipeline & Automation

### [ ] Task 3.1.1: Set up CI/CD environment (GitHub Actions/GitLab CI)
- [ ] **Create Workflow Directory**: Create `.github/workflows/` (or `.gitlab-ci.yml` if using GitLab).
- [ ] **Define Main CI Pipeline**: Create a file named `build.yml` for GitHub Actions.
- [ ] **Configure Triggers**: Set triggers for `push` to `main`, `pull_request` to `main`, and manual `workflow_dispatch`.
- [ ] **Set Up Godot Action**: Integrate `godot-ci` (e.g., `abarichello/godot-ci`) or manually configure a Linux runner to install the Godot engine executable.
- [ ] **Cache Dependencies**: Configure caching for `.godot/` folder and GDExtension build artifacts (`.scons_cache/`) to speed up subsequent builds.

### [ ] Task 3.1.2: Configure Godot headless export templates for Windows, macOS, and Linux
- [ ] **Install Export Templates**: In the CI runner, download the official Godot Export Templates `.tpz` that matches the exact Godot version being used.
- [ ] **Create `export_presets.cfg`**: Open the Godot project locally, define Windows, macOS, and Linux export presets via the Export menu, and ensure this file is tracked in Git.
- [ ] **Configure Build Paths**: Set the output paths for each preset in `export_presets.cfg` to align with the CI artifact upload directories (e.g., `build/windows/agentic_engine.exe`).
- [ ] **Mac Notarization (Optional but Recommended)**: Set up Apple Developer certificates and configure the macOS export preset with API keys for signing and notarization, storing keys as repository secrets.

### [ ] Task 3.1.3: Implement automated versioning and tagging based on commit history
- [ ] **Semantic Versioning Logic**: Integrate an automated semantic versioning tool like `semantic-release` or `gitversion` in the CI pipeline.
- [ ] **Version Bump Script**: Write a Python/GDScript that reads the output of the versioning tool and automatically updates `application/config/version` in `project.godot`.
- [ ] **Tagging Generation**: Configure the CI pipeline to automatically tag the repository (e.g., `v1.2.0`) when a new release is successfully built on the `main` branch.

### [ ] Task 3.1.4: Create a build script (`build.py` or `build.sh`)
- [ ] **Script Boilerplate**: Create `build.py` in the repository root.
- [ ] **Compile GDExtension**: Add a step in `build.py` to run `scons target=template_release` to compile any C++ extensions before Godot export.
- [ ] **Asset Baking**: Add a step to run Godot in headless mode to import all assets: `godot --headless --editor --quit`.
- [ ] **Export Execution**: Execute the Godot CLI commands for each platform: `godot --headless --export-release "<Preset Name>" <output_path>`.
- [ ] **Error Handling**: Ensure `build.py` captures exit codes from SCons and Godot, failing the CI job if any step returns a non-zero exit code.

### [ ] Task 3.1.5: Set up automated unit and integration testing execution
- [ ] **Install GUT (Godot Unit Test)**: Ensure the GUT addon is installed in `addons/gut/`.
- [ ] **CLI Test Script**: Add a CI step prior to exporting to run tests: `godot --headless -s addons/gut/gut_cmdln.gd -gdir=res://tests/ -gexit`.
- [ ] **Parse Test Results**: Configure GUT to output results to a JUnit XML file and use a CI action to parse and report these results in the pull request.

### [ ] Task 3.1.6: Configure artifact storage and release distribution
- [ ] **Zip Artifacts**: In the CI pipeline, zip the exported executables and `.pck` files.
- [ ] **Upload GitHub Artifacts**: Use `actions/upload-artifact` to make the zipped builds available on the run page.
- [ ] **GitHub Releases**: Use `softprops/action-gh-release` to attach the zipped artifacts to the automatically generated semantic version tag.
- [ ] **Itch.io Butler Integration (Optional)**: Configure the pipeline to use the `butler` CLI to push builds directly to an itch.io page (`butler push build/windows myuser/mygame:windows`).

## 3.2 Performance Profiling Tooling

### [ ] Task 3.2.1: Implement custom in-engine debug overlay
- [ ] **Create UI Scene**: Create a `DebugOverlay.tscn` with a `CanvasLayer` (highest Z-index) and labels for metrics.
- [ ] **Gather Metrics**: In a global Autoload (`DebugMonitor.gd`), use `Engine.get_frames_per_second()`, `Performance.get_monitor(Performance.TIME_FPS)`, `Performance.get_monitor(Performance.MEMORY_STATIC)`, and `Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)`.
- [ ] **Toggle Logic**: Bind a debug key (e.g., F3) in the Input Map to toggle the visibility of the `DebugOverlay`.
- [ ] **Export Exclusion**: Ensure this overlay is either disabled or stripped out in release builds using feature tags (e.g., `if OS.has_feature("debug"):`).

### [ ] Task 3.2.2: Integrate Tracy Profiler via GDExtension
- [ ] **Clone Tracy**: Add Tracy as a Git submodule in the `thirdparty/` directory of your GDExtension source.
- [ ] **Build Configuration**: Modify the `SConstruct` file to include Tracy source files and add the `TRACY_ENABLE` macro.
- [ ] **Instrument C++ Code**: Add `ZoneScoped` macros to critical C++ functions (e.g., AI update loops, pathfinding).
- [ ] **GDScript Wrapper**: Create a GDExtension class that exposes Tracy's zone begin/end functions to GDScript, allowing developers to manually profile GDScript blocks.

### [ ] Task 3.2.3: Document procedures for capturing and analyzing GPU frames using RenderDoc
- [ ] **Create Documentation**: Create `docs/profiling_with_renderdoc.md`.
- [ ] **Setup Instructions**: Detail how to launch Godot through RenderDoc (provide path to Godot executable and working directory).
- [ ] **Capture Trigger**: Explain how to trigger a frame capture (F12 or via the RenderDoc UI).
- [ ] **Analysis Guidelines**: Document common GPU bottlenecks in Godot (e.g., overdraw, expensive shaders, high draw calls) and how to identify them in the RenderDoc Event Browser.

### [ ] Task 3.2.4: Create a "Performance Budget" enforcement tool
- [ ] **Define Thresholds**: Create a configuration file or Project Settings section defining limits (e.g., `max_draw_calls = 1000`, `max_vram_mb = 1024`).
- [ ] **Monitor Script**: Implement a script that runs in the Editor (using `@tool`) or during debug play.
- [ ] **Alerting System**: If a threshold is crossed for more than X consecutive frames, trigger an on-screen warning and log an error in the Godot console.

## 3.3 LOD & Texture Optimization

### [ ] Task 3.3.1: Integrate automated mesh decimation tool for LODs
- [ ] **Configure Import Settings**: In Godot, go to Project Settings -> Import Defaults -> 3D Mesh.
- [ ] **Enable LOD Generation**: Ensure "Generate LODs" is checked.
- [ ] **Tune Thresholds**: Adjust the default LOD merge angle and split angle to balance quality and performance.
- [ ] **Validation Script**: Write an editor script that iterates over all imported `.glb`/`.blend` files to verify that LODs are present and log any assets that failed generation.

### [ ] Task 3.3.2: Configure Godot's import settings for VRAM compression
- [ ] **Project Defaults**: Open Project Settings -> Import Defaults -> Texture2D.
- [ ] **Set Compression Mode**: Set "Compress/Mode" to `VRAM Compressed` (ASTC/BPTC).
- [ ] **Normal Map Exceptions**: Ensure normal maps have "Compress/Normal Map" checked to use RGTC and prevent blocky artifacts.

### [ ] Task 3.3.3: Implement asset auditor script for textures
- [ ] **Create Tool Script**: Create `TextureAuditor.gd` as an Editor tool (`@tool`).
- [ ] **Scan Directory**: Use `DirAccess` to recursively scan the `res://` directory for `.png`, `.jpg`, and `.exr` files.
- [ ] **Load ConfigFiles**: Read the `.import` file for each texture.
- [ ] **Check Compression**: Parse the `.import` file to ensure `compress/mode=2` (VRAM).
- [ ] **Check Dimensions**: Check texture dimensions to ensure they are power-of-two (POT) and flag textures exceeding a defined maximum size (e.g., 4096x4096).
- [ ] **Output Report**: Generate a CSV or Markdown report of offending assets.

### [ ] Task 3.3.4: Set up HLOD baking for large, static environments
- [ ] **Research HLOD approaches**: Determine if using Godot's built-in VisibilityDirectories/Occluders or a custom script merging static meshes at a distance is optimal.
- [ ] **Create Merge Tool**: Write an editor script that takes a group of static MeshInstances within a spatial grid sector and bakes them into a single MeshInstance with a unified material/texture atlas.
- [ ] **Distance Swapping**: Implement a script that swaps the high-res individual meshes with the baked HLOD mesh when the camera exceeds a specific distance threshold.

## 3.4 Plugin/Extension API

### [ ] Task 3.4.1: Define core Plugin Interface (`AgenticPlugin`)
- [ ] **Create Base Class**: Define `class_name AgenticPlugin extends Node` in GDScript.
- [ ] **Define Virtual Methods**: Declare methods that plugins must override: `_get_plugin_name()`, `_get_plugin_version()`, `_on_plugin_enable()`, `_on_plugin_disable()`, and `_on_engine_update(delta)`.
- [ ] **Signals**: Define signals for plugin lifecycle events.

### [ ] Task 3.4.2: Implement Plugin Manager
- [ ] **Create Autoload**: Create `PluginManager.gd` and add it as an Autoload.
- [ ] **Directory Scanning**: Make it scan a specific folder (e.g., `user://plugins/` or `res://plugins/`) for plugin metadata files (`plugin.cfg` or `manifest.json`).
- [ ] **Dependency Graph**: Implement a mechanism to parse dependencies from manifests and load plugins in the correct order to satisfy them.
- [ ] **Lifecycle Control**: Provide functions to `enable_plugin(id)` and `disable_plugin(id)`, which instantiate and add/remove the plugin nodes to the scene tree.

### [ ] Task 3.4.3: Create documentation and starter templates
- [ ] **GDScript Template**: Create a minimal zip folder containing a sample GDScript plugin implementing `AgenticPlugin`.
- [ ] **GDExtension Template**: Create a CMake/SCons skeleton for C++ developers wanting to interface with the plugin system.
- [ ] **API Documentation**: Generate HTML/Markdown docs detailing exposed engine singletons and classes safe for plugin use.

### [ ] Task 3.4.4: Establish a "sandbox" or permission model
- [ ] **Define Permissions**: Create a list of sensitive operations (e.g., `OS.execute`, `FileAccess` outside of `user://`, network requests).
- [ ] **Manifest Declaration**: Require plugins to declare needed permissions in their `manifest.json`.
- [ ] **Runtime Checks (GDScript limits)**: Since true GDScript sandboxing is difficult, rely on static analysis via a custom linter script that scans plugin code for unauthorized API calls before loading, or implement an approval prompt for users when a plugin requests permissions.

### [ ] Task 3.4.5: Develop central registry/package manager
- [ ] **Registry Repo**: Create a separate GitHub repository holding a `registry.json` file mapping plugin IDs to their Git repository URLs and release versions.
- [ ] **In-Engine Downloader**: Build a UI within Godot (`HTTPRequest` node) that fetches `registry.json`, displays available plugins, and downloads/extracts zip releases directly into the `user://plugins/` folder.

## 3.5 Upstream Open-Source Compliance Strategy

### [ ] Task 3.5.1: Integrate REUSE tool into CI pipeline
- [ ] **Install REUSE**: Add a step in the CI pipeline to run `pip install reuse`.
- [ ] **Annotate Files**: Ensure all files in the project have SPDX license identifiers (e.g., `// SPDX-License-Identifier: MIT`) and copyright headers.
- [ ] **Run Linting**: Execute `reuse lint` in the CI pipeline; configure the build to fail if compliance checks fail.

### [ ] Task 3.5.2: Maintain automated `THIRD_PARTY_LICENSES.txt`
- [ ] **Identify Dependencies**: List all third-party libraries (e.g., standard libraries, GDExtension dependencies, external assets).
- [ ] **Automation Script**: Use a tool or write a Python script that concatenates the license files from the `thirdparty/` directory and Godot's built-in copyright list into a single `THIRD_PARTY_LICENSES.txt` file.
- [ ] **Build Hook**: Trigger this script automatically in `build.py` prior to packing the final Godot `.pck`.

### [ ] Task 3.5.3: Define CLA/DCO process
- [ ] **Create `CONTRIBUTING.md`**: Detail the contribution guidelines and code standards.
- [ ] **Implement DCO**: Add instructions requiring contributors to sign-off their commits (`git commit -s`) to acknowledge the Developer Certificate of Origin.
- [ ] **CI Enforcement**: Add a GitHub Action (e.g., `src-d/guide`) that blocks PRs containing commits without the `Signed-off-by` trailer.

### [ ] Task 3.5.4: Set up regular dependency audits
- [ ] **Dependabot/Renovate**: Enable GitHub Dependabot or Renovate bot for the repository to monitor updates to build scripts (`requirements.txt`, `package.json` if using JS tooling).
- [ ] **Vulnerability Scanning**: Configure CI to run security scans (e.g., OSV-Scanner) on dependencies periodically to catch known CVEs.
- [ ] **License Scanning**: Use a tool like FOSSA (or equivalent free alternative) to scan the dependency tree specifically to catch accidentally introduced GPL/copyleft code that conflicts with an MIT-licensed engine.
