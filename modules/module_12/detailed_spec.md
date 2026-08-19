# Module 12: Production Polish, Build & Ecosystem

## 1. Overview
This module defines the finalization stage of the Agentic Game Engine. It covers the transition from a functional engine to a robust, production-ready product. The focus is on automated build pipelines, performance optimization, extending the ecosystem via plugins, and ensuring compliance with open-source licensing.

## 2. Architectural Decisions
- **Build System**: Utilize GitHub Actions/GitLab CI for continuous integration and continuous deployment (CI/CD) pipelines, triggering Godot's headless CLI for cross-platform exports.
- **Profiling Strategy**: Integrate Godot's built-in profiler alongside external tools (e.g., Tracy, RenderDoc) for deep-dive performance analysis.
- **Asset Optimization Pipeline**: Implement an automated preprocessing step to generate LODs and compress textures (VRAM compression formats like BPTC/ASTC) during the export phase, rather than at runtime.
- **Plugin Architecture**: Adopt a modular extension system using GDExtension (C++) and GDScript for dynamic plugin loading, allowing third-party developers to add engine features without modifying core source code.
- **Open-Source Compliance**: Enforce automated license scanning (e.g., FOSSA, REUSE) in the CI pipeline to ensure all dependencies and contributed code adhere to the engine's primary license (e.g., MIT) and compatible third-party licenses.

## 3. Exhaustive Task Breakdowns

### 3.1 Build Pipeline & Automation
- [ ] **Task 3.1.1**: Set up CI/CD environment (GitHub Actions/GitLab CI).
- [ ] **Task 3.1.2**: Configure Godot headless export templates for Windows, macOS, and Linux.
- [ ] **Task 3.1.3**: Implement automated versioning and tagging based on commit history.
- [ ] **Task 3.1.4**: Create a build script (`build.py` or `build.sh`) to orchestrate asset packing, code compilation (if using GDExtension), and Godot export.
- [ ] **Task 3.1.5**: Set up automated unit and integration testing execution before the build step.
- [ ] **Task 3.1.6**: Configure artifact storage and release distribution (e.g., pushing to itch.io via Butler or Steam via SteamCMD).

### 3.2 Performance Profiling Tooling
- [ ] **Task 3.2.1**: Implement a custom in-engine debug overlay showing real-time metrics (FPS, Frame Time, Memory Usage, Draw Calls).
- [ ] **Task 3.2.2**: Integrate Tracy Profiler via GDExtension for low-overhead C++ and GDScript profiling.
- [ ] **Task 3.2.3**: Document procedures for capturing and analyzing GPU frames using RenderDoc.
- [ ] **Task 3.2.4**: Create a "Performance Budget" enforcement tool that warns developers when scenes exceed defined limits (e.g., > 1000 draw calls).

### 3.3 LOD & Texture Optimization
- [ ] **Task 3.3.1**: Integrate an automated mesh decimation tool for generating LODs upon asset import.
- [ ] **Task 3.3.2**: Configure Godot's import settings to enforce VRAM texture compression (e.g., ASTC for mobile/web, BPTC for desktop).
- [ ] **Task 3.3.3**: Implement an asset auditor script that identifies uncompressed or excessively large textures in the project.
- [ ] **Task 3.3.4**: Set up HLOD (Hierarchical Level of Detail) baking for large, static environments.

### 3.4 Plugin/Extension API
- [ ] **Task 3.4.1**: Define the core Plugin Interface (`AgenticPlugin`) that all extensions must implement.
- [ ] **Task 3.4.2**: Implement a Plugin Manager to handle dynamic loading, unloading, and dependency resolution of plugins.
- [ ] **Task 3.4.3**: Create documentation and starter templates (C++ GDExtension and GDScript) for external developers.
- [ ] **Task 3.4.4**: Establish a "sandbox" or permission model for plugins to prevent malicious access to the host system.
- [ ] **Task 3.4.5**: Develop a central registry or package manager for discovering and installing community plugins.

### 3.5 Upstream Open-Source Compliance Strategy
- [ ] **Task 3.5.1**: Integrate REUSE tool into the CI pipeline to verify all source files contain valid copyright and license headers.
- [ ] **Task 3.5.2**: Generate and maintain an automated `THIRD_PARTY_LICENSES.txt` file aggregating licenses of all dependencies.
- [ ] **Task 3.5.3**: Define a clear Contributor License Agreement (CLA) or Developer Certificate of Origin (DCO) process for external contributions.
- [ ] **Task 3.5.4**: Set up regular audits of npm/pip/NuGet packages (if applicable to tooling) for known vulnerabilities or copyleft license violations.

## 4. Procedures for the Build Pipeline

### 4.1 Godot CLI Automated Export Profiles
The build pipeline relies heavily on Godot's command-line interface for headless exports. 

**Prerequisites:**
- Godot Engine executable (e.g., `godot.exe` or `godot_linux.64`).
- Pre-downloaded Godot Export Templates.
- `export_presets.cfg` defined in the project root.

**Export Command Structure:**
```bash
# Exporting for Windows
godot --headless --export-release "Windows Desktop" build/windows/agentic_engine.exe

# Exporting for Linux
godot --headless --export-release "Linux/X11" build/linux/agentic_engine.x86_64
```

**Pipeline Steps:**
1. **Checkout**: Git checkout the latest commit.
2. **Setup**: Install Godot binary and export templates.
3. **Pre-build Script**: Run Python script to increment version numbers and bake specific assets.
4. **Test**: Execute `godot --headless -s addons/gut/gut_cmdln.gd` to run Gut unit tests.
5. **Export**: Run the export commands for target platforms.
6. **Archive**: Zip the exported binaries and `.pck` files.
7. **Publish**: Upload artifacts to GitHub Releases.

## 5. Performance Profiling Tooling
### 5.1 Godot Built-in Profiler
Used for initial bottleneck identification.
- Focus on the **Monitors** tab for memory spikes.
- Use the **Visual Profiler** to identify expensive script functions.

### 5.2 Tracy Integration
For micro-second accuracy profiling.
- Use Tracy macros `ZoneScoped` in C++ code.
- Trace multithreaded AI agent execution paths.

## 6. LOD & Texture Optimization
- **LOD Generation**: 3D models imported via standard pipelines will automatically have LODs generated based on geometric complexity thresholds (e.g., < 10% screen space coverage triggers LOD2).
- **Texture Compression**: All albedo maps default to VRAM compression. Normal maps use specific RGTC formats to avoid artifacts.
