# Module 8: Web Research & Asset Intelligence
## Detailed Specification

## 1. Overview
The Web Research & Asset Intelligence module is a critical subsystem within the Agentic Game Engine. Its primary responsibility is to autonomously discover, validate, procure, and optimize external assets (3D models, audio, textures, scripts, and documentation) required by other engine subsystems. It acts as an intelligent bridge between the internal game environment and external repositories (e.g., Sketchfab, Freesound, GitHub, general web search).

## 2. Core Components & Task Breakdowns

### 2.1 Asset Requirements Detection
**Purpose:** Parse requests from the game design or world-building agents to understand what assets are needed, their stylistic constraints, and technical specifications.

*   **Task 1: Request Ingestion & Parsing**
    *   Listen to the internal event bus for `AssetRequest` events.
    *   Extract keywords, semantic meaning, poly-count limits, texture resolution requirements, and audio sample rates.
*   **Task 2: Contextual Expansion**
    *   Use LLM to expand basic requests (e.g., "scary tree") into robust search queries ("low poly dead oak tree twisted branches gnarled bark").
*   **Task 3: Feasibility Assessment**
    *   Determine if the requested asset can be found online or if it should be procedurally generated/synthesized locally.

### 2.2 Web Research Agent (WRA)
**Purpose:** Navigate the web, query APIs, and scrape pages to find candidates matching the requirements.

*   **Task 1: API Interfacing**
    *   Query whitelisted APIs (e.g., Sketchfab API, Freesound API, Wikipedia).
*   **Task 2: Heuristic Web Scraping**
    *   Perform general web searches for open-source assets or reference imagery.
*   **Task 3: Candidate Scoring**
    *   Score candidates based on visual similarity (using CLIP/embeddings), technical fit, and license compatibility.

### 2.3 Licensing Provenance Tracker
**Purpose:** Ensure all ingested assets are legally usable and properly attributed.

*   **Task 1: License Extraction**
    *   Parse metadata, scraping site text, or reading `LICENSE` files to determine the exact license (e.g., CC0, CC-BY 4.0, MIT, GPL).
*   **Task 2: Compatibility Check**
    *   Cross-reference the found license against the project's global license policy. Reject incompatible assets.
*   **Task 3: Provenance Logging**
    *   Record source URL, author, download timestamp, hash, and exact license text in the global `asset_provenance_ledger.json`.

### 2.4 Safe Download Validation Pipeline
**Purpose:** Download assets securely, ensuring they are not malicious and are well-formed.

*   **Task 1: Secure Fetching**
    *   Download files to an isolated temporary directory.
*   **Task 2: MIME & Magic Number Checking**
    *   Validate that the downloaded file's actual format matches the expected format (e.g., block executable files disguised as `.obj` or `.wav`).
*   **Task 3: Antivirus & Sandboxing**
    *   Scan files using local AV definitions.
    *   Extract archives (`.zip`, `.tar.gz`) in a restricted, unprivileged sandbox environment (e.g., Docker container or Firecracker microVM) to prevent path traversal attacks or zip bombs.

### 2.5 Asset Importer & Optimizer
**Purpose:** Convert raw assets into engine-ready, optimized formats.

*   **Task 1: Format Normalization**
    *   3D Models: Convert various formats (OBJ, DAE, old FBX) to standard `GLTF 2.0` or binary `GLB`.
    *   Audio: Convert raw audio (MP3, FLAC) to normalized `WAV` or `OGG` depending on use case (SFX vs. BGM).
    *   Textures: Convert to compressed formats (e.g., KTX2, ASTC) and generate mipmaps.
*   **Task 2: Geometry Optimization (LOD Generation)**
    *   Run algorithms (e.g., using `meshoptimizer` or `Simplygon` equivalents) to decimate meshes and generate Level of Detail (LOD) models.
*   **Task 3: Metadata Attachment & Engine Handover**
    *   Package the optimized asset with its provenance metadata, collision bounds, and tag it in the Engine Asset Registry.

## 3. Schemas

### 3.1 AssetRequest Schema
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "request_id": { "type": "string", "format": "uuid" },
    "asset_type": { "enum": ["3d_model", "audio", "texture", "script"] },
    "prompt": { "type": "string" },
    "constraints": {
      "type": "object",
      "properties": {
        "max_polygons": { "type": "integer" },
        "style": { "enum": ["realistic", "stylized", "low_poly", "pixel"] },
        "required_license": { "type": "array", "items": { "type": "string" } }
      }
    }
  },
  "required": ["request_id", "asset_type", "prompt"]
}
```

### 3.2 AssetLedgerEntry Schema
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "asset_id": { "type": "string", "format": "uuid" },
    "source_url": { "type": "string", "format": "uri" },
    "author": { "type": "string" },
    "license": {
      "type": "object",
      "properties": {
        "type": { "type": "string" },
        "requires_attribution": { "type": "boolean" },
        "url": { "type": "string", "format": "uri" }
      }
    },
    "sha256_hash": { "type": "string" },
    "download_timestamp": { "type": "string", "format": "date-time" }
  },
  "required": ["asset_id", "source_url", "license", "sha256_hash"]
}
```

## 4. Procedures

### 4.1 End-to-End Asset Acquisition Procedure
1.  **Receive:** Subsystem emits `AssetRequest`.
2.  **Analyze:** Module 8 analyzes requirements and generates N search queries.
3.  **Search:** WRA queries configured external APIs and scrapes relevant pages.
4.  **Filter:** Filter out results with incompatible licenses.
5.  **Score:** Rank remaining candidates using LLM/Vision models.
6.  **Fetch:** Download the top candidate to `/sandbox/temp/`.
7.  **Validate:**
    *   Check MIME/Magic numbers.
    *   Extract in sandbox (if zipped).
    *   Run virus scan.
8.  **Verify Provenance:** Finalize license extraction and build `AssetLedgerEntry`.
9.  **Optimize:**
    *   Convert to engine target format (e.g., `FBX` -> `GLB`).
    *   Bake textures, generate LODs.
    *   Normalize audio peaks.
10. **Publish:** Move to `/engine/assets/`, write ledger entry, and emit `AssetReady` event to the engine bus.
11. **Fallback:** If validation or optimization fails, mark candidate as failed, delete temp files, and return to step 6 with the next best candidate.
