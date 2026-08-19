# Module 8: Web Research & Asset Intelligence - Detailed Execution Checklist

## 1. Asset Requirements Detection Implementation

### [ ] 1.1 Request Ingestion & Parsing
- [ ] **Event Bus Integration**: Implement an event listener subscribing to the `AssetRequest` topic on the Engine Event Bus (e.g., using Redis Pub/Sub, Kafka, or an internal memory bus).
- [ ] **Schema Validation**: Validate incoming payloads against the `AssetRequest` JSON Schema. Drop/log invalid requests.
- [ ] **Parameter Extraction**: Write parsers to extract mandatory fields: `request_id`, `asset_type`, and `prompt`.
- [ ] **Constraint Extraction**: Extract optional constraints (`max_polygons`, `style`, `required_license`, texture resolution, audio sample rates). Fallback to global defaults if not provided.

### [ ] 1.2 Contextual Expansion (LLM Integration)
- [ ] **Prompt Engineering**: Develop a system prompt for the LLM to translate raw game design requests into highly specific search engine queries.
- [ ] **LLM API Client**: Implement an asynchronous client (e.g., using `httpx` in Python) to query the local or remote LLM (e.g., OpenAI API, local LLaMA instance).
- [ ] **Query Formatting**: Ensure the LLM outputs queries in a structured format (e.g., JSON array of 3-5 distinct search strings). Example: "scary tree" -> `["low poly dead oak tree", "creepy gnarled branches 3d model", "spooky dead wood texture"]`.

### [ ] 1.3 Feasibility Assessment
- [ ] **Rule-Based Pre-check**: Implement rules to immediately flag impossible requests (e.g., "1 trillion polygon tree") or requests better suited for procedural generation (e.g., "generic grass field").
- [ ] **Decision Matrix**: Create a fast routing logic to either trigger the Web Research Agent or emit an event to a Procedural Generation module.

## 2. Web Research Agent (WRA) Implementation

### [ ] 2.1 API Interfacing
- [ ] **Authentication Management**: Securely load and rotate API keys for Sketchfab, Freesound, and other providers from environment variables or a secret manager.
- [ ] **API Clients**: Develop robust HTTP clients with retry mechanisms (exponential backoff) and rate-limiting for:
    - [ ] Sketchfab API (3D Models)
    - [ ] Freesound API (Audio)
    - [ ] Wikipedia/Wikimedia Commons API (Reference Imagery)
- [ ] **Data Normalization**: Map different API responses to a common `AssetCandidate` internal data class.

### [ ] 2.2 Heuristic Web Scraping
- [ ] **Headless Browser Setup**: Configure Playwright or Selenium with stealth plugins for bypassing basic bot protections on un-APIfied sites.
- [ ] **Search Engine Scraping**: Implement a parser for DuckDuckGo/Google search results (using APIs like SerpApi if available, or HTML scraping) specifically targeting sites like OpenGameArt or Itch.io.
- [ ] **Regex & XPath Extraction**: Write robust XPaths and regex patterns to locate download links and asset metadata on common asset websites.

### [ ] 2.3 Candidate Scoring & Ranking
- [ ] **Embeddings Generation**: Integrate CLIP (or a similar Vision-Language model) to generate embeddings for the text prompt and candidate thumbnails.
- [ ] **Cosine Similarity**: Calculate the cosine similarity between the prompt embedding and candidate embeddings.
- [ ] **Technical Fit Scoring**: Apply penalties/bonuses based on poly count, format, and size matching the constraints.
- [ ] **License Weighting**: Highly rank CC0/MIT assets. Downrank or filter CC-BY if attribution is complex for the current context.
- [ ] **Sort & Queue**: Output a priority queue of `AssetCandidate` objects.

## 3. Licensing Provenance Tracker Implementation

### [ ] 3.1 License Extraction
- [ ] **Metadata Parsing**: Read license tags directly from API responses (e.g., Sketchfab `license` field).
- [ ] **Text Analysis**: For scraped sites, use an LLM or NLP matching to identify license types from page text (e.g., looking for "Creative Commons Attribution", "GPLv3").
- [ ] **Archive Inspection**: If downloaded, write a script to look for `LICENSE`, `README.txt`, or `COPYING` files in the root of the archive and extract text.

### [ ] 3.2 Compatibility Check
- [ ] **Policy Configuration**: Define a global `license_policy.json` (e.g., `["CC0", "CC-BY", "MIT"]` allowed, `["GPL"]` disallowed).
- [ ] **Validation Logic**: Create a strict comparison function. If a license is unknown or not in the allowed list, mark the candidate as `REJECTED`.

### [ ] 3.3 Provenance Logging
- [ ] **Hash Calculation**: Implement SHA-256 hashing for the downloaded binary payload.
- [ ] **Ledger Appends**: Write logic to append validated data to `asset_provenance_ledger.json` ensuring thread-safe/concurrent file writes (using file locks or a database like SQLite/PostgreSQL).
- [ ] **Schema Conformance**: Validate the entry against the `AssetLedgerEntry` schema before saving.

## 4. Safe Download Validation Pipeline Implementation

### [ ] 4.1 Secure Fetching
- [ ] **Directory Isolation**: Create a unique UUID-named temporary directory in `/sandbox/temp/` for each request.
- [ ] **Stream Downloading**: Implement chunked streaming downloads to prevent memory exhaustion on large files (e.g., 4GB 3D models). Define a hard timeout and max file size cutoff.

### [ ] 4.2 MIME & Magic Number Checking
- [ ] **libmagic Integration**: Use `python-magic` (or equivalent) to read the first few bytes of the file and identify its actual MIME type, ignoring the file extension.
- [ ] **Type Enforcement**: Assert that a file requested as an audio asset is actually an audio MIME type (e.g., `audio/wav`, `audio/mpeg`). Delete and fail if it's `application/x-executable`.

### [ ] 4.3 Antivirus & Sandboxing
- [ ] **ClamAV Integration**: Run a local ClamAV daemon (`clamd`). Use `clamdscan` via subprocess or API to scan the temporary directory. Delete file on positive hit.
- [ ] **Sandbox Extraction**:
    - [ ] Set up a Docker container or Firecracker microVM with no network access and strict memory/CPU limits.
    - [ ] Mount the temp directory as read-only, and an output directory as write-only.
    - [ ] Run extraction (unzip, tar) inside the sandbox.
    - [ ] Implement zip-bomb detection (e.g., monitoring extraction ratio and failing if uncompressed size > 100x compressed size).

## 5. Asset Importer & Optimizer Implementation

### [ ] 5.1 Format Normalization
- [ ] **3D Conversion**: Integrate `assimp` or Blender Python API (`bpy`) in headless mode to import OBJ/FBX/DAE and export to `GLTF 2.0` / `GLB`.
- [ ] **Audio Conversion**: Use `FFmpeg` to transcode all audio files to standard formats (e.g., 44.1kHz, 16-bit WAV for SFX; 48kHz OGG for BGM). Normalize volume peaks.
- [ ] **Texture Compression**: Use tools like `toktx` (KTX-Software) or `astcenc` to compress raw PNG/JPG textures into KTX2/ASTC formats. Generate mipmaps automatically.

### [ ] 5.2 Geometry Optimization (LOD Generation)
- [ ] **Decimation**: Integrate `meshoptimizer` or Blender's Decimate modifier.
- [ ] **LOD Chain Creation**: Generate LOD0 (Original), LOD1 (50% tris), LOD2 (25% tris), LOD3 (Billboard/Imposter). Package these as standard GLTF LOD extensions if supported, or as separate files linked in metadata.

### [ ] 5.3 Metadata Attachment & Engine Handover
- [ ] **Bounding Box Calculation**: Compute AABB (Axis-Aligned Bounding Box) and collision meshes (convex hull) using physics libraries (e.g., PyBullet, or Blender).
- [ ] **Asset Packaging**: Bundle the `.glb`, optimized textures, and a generated `asset_meta.json` containing bounds, LOD info, and the `AssetLedgerEntry`.
- [ ] **Registry Update**: Move the final package to `/engine/assets/` and update the Engine Asset Registry database.
- [ ] **Completion Event**: Emit an `AssetReady` event with the `request_id` and internal asset path back to the Engine Event Bus.

## 6. Pipeline Orchestration & Fallback Implementation

### [ ] 6.1 State Machine Design
- [ ] **Orchestrator Setup**: Implement the 11-step End-to-End Asset Acquisition Procedure as a robust State Machine or using an orchestrator like Celery, Temporal, or a custom async loop.

### [ ] 6.2 Fallback Logic
- [ ] **Candidate Iteration**: If steps 7 (Validate) or 9 (Optimize) fail for Candidate A, catch the exception, wipe the temporary directory, and immediately begin Step 6 with Candidate B from the priority queue.
- [ ] **Failure Reporting**: If the priority queue is exhausted, emit an `AssetFailed` event back to the requester, logging the reasons (e.g., "No compatible licenses found", "All candidates failed AV scan").
