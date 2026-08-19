# ADR 0001: Protobuf Generated Code Strategy

## Status
**Accepted**

## Context
The Agentic Game Engine features a multi-tiered polyglot architecture connecting several critical components:
- **Desktop Application & Core Platform** (TypeScript / Node.js)
- **Game Engine Core & Extension Bridge** (C++17 / GDScript)
- **Specialized AI & Computer Vision Services** (Python 3.11+)
- **IDE / OpenCode Editor Integration** (TypeScript)

Cross-process communication between these subsystems is governed by Protocol Buffers (`.proto` schemas) and gRPC / IPC interfaces defined in `bridge/proto/`.

A key architectural question is how generated protobuf stubs should be managed across development environments, AI coding agents, and CI pipelines: on-demand generation vs. committed generated stubs.

## Decision

1. **Authoritative Source of Truth:**
   - The `.proto` definitions located under `bridge/proto/` SHALL remain the single, authoritative source of truth.
   - Generated code under `bridge/generated/` MUST NOT be manually edited.

2. **Committed Generated Stubs:**
   - Generated protobuf code under `bridge/generated/` (TypeScript, Python, and C++) SHALL be committed to version control.
   - Any modification to `.proto` definitions must include the corresponding regenerated stubs in the exact same commit / pull request.

3. **Deterministic & Pinned Toolchain:**
   - The repository SHALL provide deterministic generation scripts (`bridge/compile_protos.sh` and `bridge/compile_protos.ps1`).
   - The project SHALL pin the exact versions of the Protocol Buffer compiler (`protoc`) and language plugins in `tools/protobuf/VERSION`:
     - `protoc`: `25.3` (or containerized equivalent)
     - `grpc_tools` (Python): `1.62.0`
     - `ts-proto` / `@grpc/proto-loader` (TypeScript): pinned in `core_platform/package.json`

4. **Regeneration in Build Pipeline:**
   - Protobuf generation is integrated directly into the `build_all` pipeline (`build_all.sh` / `build_all.ps1`) and local development workflows.

5. **CI Validation & Mismatch Failure Check:**
   - Continuous Integration (CI) SHALL regenerate protobuf stubs from committed `.proto` files using the pinned toolchain and execute:
     ```bash
     git diff --exit-code bridge/generated/
     ```
   - If any difference exists between the committed stubs and regenerated output, the CI pipeline MUST fail immediately.

## Workflow

```
[ .proto files ]
       │
       ▼
[ Pinned protoc + language plugins ]
       │
       ▼
[ compile_protos script ]
       │
       ▼
[ bridge/generated/ stubs ]
       │
       ├─► Committed to Git
       └─► Verified in CI: git diff --exit-code bridge/generated/ (FAILS if drifted)
```

## Rationale
Committing generated protobuf code provides substantial benefits:
- **Developer Onboarding**: Fresh repository clones can immediately build and run without requiring developers to pre-install complex C++/Python protobuf compiler plugins.
- **AI Agent Usability**: AI coding agents can immediately inspect and invoke typed interfaces and generated classes without having to discover or trigger stub compilation steps first.
- **Code Navigation & LSP**: Language servers (TypeScript, Python, C++) immediately resolve imports and offer rich autocomplete across process boundaries.
- **Reproducibility & Offline Dev**: Guarantees consistent interfaces across machines even in constrained or offline environments.
- **Drift Prevention**: The strict CI check (`git diff --exit-code bridge/generated/`) guarantees that committed stubs never drift out of sync with `.proto` definitions.

## Repository Rules Summary
- `.proto` files are authoritative.
- Generated files must never be edited manually.
- Changes to `.proto` definitions must regenerate the corresponding stubs.
- Generated output must be committed in the same change as the `.proto` modification.
- CI must verify generated-code consistency and fail on discrepancies.
