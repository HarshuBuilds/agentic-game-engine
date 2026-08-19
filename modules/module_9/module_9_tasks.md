# Module 9: Multimodal Input & References - Actionable Execution Checklist

This document expands the high-level tasks from the Module 9 specification into a highly detailed, step-by-step technical checklist for execution.

## Phase 1: Ingestion and Storage

### [ ] T1.1: Design unified API endpoint for multipart file uploads
- [ ] Select a high-performance web framework capable of async I/O (e.g., FastAPI for Python, Express/Fastify for Node.js).
- [ ] Define the REST endpoint structure, e.g., `POST /api/v1/ingest/multimodal`.
- [ ] Configure multipart/form-data parsing middleware.
- [ ] Implement streaming upload to stream chunks directly to object storage or a temporary disk buffer to prevent memory bloat on large video files.
- [ ] Return a unique `session_id` and `job_id` to the client for polling/webhook notifications.

### [ ] T1.2: Implement file type validation and sanitization
- [ ] Implement MIME type checking by reading file signatures/magic numbers (e.g., using `python-magic` or `file-type` in JS), rather than relying on file extensions.
- [ ] Enforce configured maximum file size limits (e.g., Images: 20MB, Videos: 500MB, Documents: 50MB).
- [ ] Sanitize uploaded filenames to strip path traversal sequences (`../`), spaces, and special characters.
- [ ] Reject unsupported formats explicitly with standard HTTP 415 Unsupported Media Type error codes.

### [ ] T1.3: Set up S3 bucket structure for raw media and configure access policies
- [ ] Provision S3 buckets using Infrastructure as Code (e.g., Terraform) with naming conventions like `agentic-engine-media-ingest-{environment}`.
- [ ] Define the object key schema: `/{project_id}/{session_id}/{timestamp}_{sanitized_filename}`.
- [ ] Create strict IAM Roles/Policies: The Ingest API gets `s3:PutObject` (write-only), while backend processing workers get `s3:GetObject` (read-only).
- [ ] Configure a bucket lifecycle policy to transition raw media to cheaper storage tiers (e.g., Glacier) after 30 days, or delete after processing.

### [ ] T1.4: Implement message queue (RabbitMQ/Kafka) for asynchronous task dispatch
- [ ] Provision the message broker infrastructure (RabbitMQ, Kafka, or AWS SQS).
- [ ] Define specific routing keys/topics for different media pipelines: `task.process.image`, `task.process.video`, `task.process.document`.
- [ ] Implement a message producer in the Ingest API to push a JSON payload containing the `job_id`, S3 URL, MIME type, and metadata to the broker.
- [ ] Develop consumer worker boilerplate code that subscribes to queues, handles message acknowledgment (ACK) upon successful processing, and pushes to a Dead Letter Queue (DLQ) on failure.

## Phase 2: Image Pipeline Integration

### [ ] T2.1: Integrate VLM for semantic segmentation
- [ ] Choose and deploy a Vision-Language Model or Segmentation model (e.g., Segment Anything Model (SAM), LLaVA, or GPT-4V API).
- [ ] Write a worker script that consumes from `task.process.image`, downloads the image from S3, and passes it to the model.
- [ ] Parse model outputs to generate bounding boxes, segmentation masks, and entity labels (e.g., "character", "sword", "tree").
- [ ] Save the resulting structured metadata (JSON) to the Document DB.

### [ ] T2.2: Implement monocular depth estimation inference node
- [ ] Deploy a depth estimation model (e.g., MiDaS or Depth Anything) as a dedicated microservice.
- [ ] Process the input image to generate a depth map.
- [ ] Normalize the depth map to a standard 0-255 grayscale image.
- [ ] Upload the depth map image to S3 and record its reference URL in the Document DB associated with the `job_id`.

### [ ] T2.3: Develop script to extract color palettes and style tags
- [ ] Implement an image processing script utilizing K-Means clustering (via OpenCV or scikit-image) to extract the dominant color palette (outputting hex codes).
- [ ] Pass the image through an image classification CNN fine-tuned on art styles to extract style tags (e.g., `voxel`, `low-poly`, `photorealistic`, `cel-shaded`).
- [ ] Update the Document DB record with the `color_palette` array and `style_tags` array.

### [ ] T2.4: Build UI layout parser and scene graph generator
- [ ] Implement an OCR engine (like Tesseract) and an object detection model fine-tuned on UI elements (buttons, sliders, text fields).
- [ ] Calculate bounding boxes for all detected UI elements.
- [ ] Develop a spatial analysis algorithm to build a hierarchical Scene Graph by grouping elements based on bounding box containment and intersection (e.g., Text inside Button inside Panel).
- [ ] Serialize the Scene Graph into a generic UI JSON format.

## Phase 3: Video Pipeline Integration

### [ ] T3.1: Implement smart frame extraction using optical flow/FFmpeg
- [ ] Integrate FFmpeg as a subprocess or via bindings (e.g., `ffmpeg-python`).
- [ ] Implement a script to decode the video stream and calculate frame differences or utilize optical flow to detect significant visual changes (scene cuts, high motion).
- [ ] Extract keyframes based on these motion heuristics rather than blindly extracting every Nth frame.
- [ ] Upload keyframes to S3 and generate a timeline mapping keyframe index to the original video timestamp.

### [ ] T3.2: Integrate pose estimation model for animation extraction
- [ ] Deploy a pose estimation microservice (e.g., OpenPose, MediaPipe Pose, or YOLOv8-pose).
- [ ] Process the extracted sequence of keyframes through the pose model to output 2D joint coordinates and confidence scores for each frame.
- [ ] Apply a smoothing algorithm (like Kalman filter or Savitzky-Golay filter) over the temporal coordinate data to reduce jitter.

### [ ] T3.3: Develop the "Physics Inference Algorithm"
- [ ] Implement an object tracking algorithm (like DeepSORT) to track the main subject's bounding box across the video frames.
- [ ] Calculate velocity in pixels/frame.
- [ ] Map pixel distances to game units (e.g., meters) by using a reference height assumption (e.g., assuming a humanoid is 1.8m tall).
- [ ] Fit a quadratic curve to the tracked vertical movement during a "jump" phase to estimate the gravitational acceleration constant ($g$) and initial jump force.
- [ ] Save the calculated constants to a physics parameter JSON object.

### [ ] T3.4: Build the State Machine synthesizer
- [ ] Analyze the temporal velocity and pose data to cluster frames into distinct states (e.g., velocity ~ 0 -> `Idle`, positive horizontal velocity -> `Walk`, positive vertical velocity -> `Jump`).
- [ ] Define transition rules based on how these states change across the temporal windows.
- [ ] Synthesize this logic into a JSON representation of a Finite State Machine (FSM), detailing nodes (states) and edges (transition conditions).

## Phase 4: Reference Generation and Integration

### [ ] T4.1: Define the strict JSON Schema for the Game Design Directive (GDD)
- [ ] Draft a comprehensive JSON Schema (using Draft 7 or 2020-12 specs) for the GDD.
- [ ] Define precise properties for `environment`, `characters`, `ui_layouts`, `physics`, and `animations`.
- [ ] Enforce `required` fields, explicit data types, and specific `enum` values for constraints.
- [ ] Integrate a schema validation library (e.g., `jsonschema` for Python or `ajv` for Node.js) into the pipeline codebase.

### [ ] T4.2: Implement the synthesizer to aggregate pipeline outputs into the GDD
- [ ] Create a "Reducer" or "Aggregator" service that listens for completion events from all Phase 2 and Phase 3 workers associated with a specific `session_id`.
- [ ] Fetch all intermediate JSON components (segmentation data, UI graphs, physics params, FSMs) from the Document DB.
- [ ] Map and merge these diverse outputs into the unified GDD JSON structure.
- [ ] Validate the newly formed GDD against the strict schema defined in T4.1. Implement error handling for schema violations.

### [ ] T4.3: Build the contextual prompt generator for the AI Coding Agents
- [ ] Integrate a templating engine (e.g., Jinja2, Handlebars).
- [ ] Develop template files that dynamically map GDD sections to natural language instructions.
- [ ] Add conditional logic to the templates. (e.g., `{% if physics.jump_height > 0 %} Implement a jump mechanism with an apex of {{ physics.jump_height }} meters. {% endif %}`).
- [ ] Expose an API or output artifact that provides the final rendered prompt string to the downstream Agentic Coders.

### [ ] T4.4: End-to-end integration testing
- [ ] Compile a standard test fixture dataset: e.g., a sample concept art image, a UI mockup image, and a short 5-second 2D platformer gameplay video.
- [ ] Automate a test that submits these files to the Ingest API.
- [ ] Assert that files correctly land in S3, messages are routed, and workers execute without crashes.
- [ ] Assert that the final generated GDD passes schema validation.
- [ ] Assert that the Contextual Prompt string is successfully generated, coherent, and contains the accurate numeric values extracted by the physics inference algorithm.
