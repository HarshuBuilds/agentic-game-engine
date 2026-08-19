# Core Platform Desktop Runtime & Orchestrator

The **Core Platform** is the central TypeScript/Node.js desktop orchestration layer for the Agentic Game Engine. It manages local child processes (Godot Engine instances, OpenCode workspaces, and Python AI vision workers), routes commands across the IPC bridge, and executes agent tools.

---

## Directory Structure

```
core_platform/
├── src/
│   ├── index.ts             # Main platform entrypoint & orchestrator
│   ├── process_manager.ts   # Subprocess lifecycle management (Godot, OpenCode, AI services)
│   ├── bridge_client.ts     # gRPC/IPC bridge communication stubs
│   └── types.ts             # Core interface types
├── tests/
│   └── index.test.ts        # Vitest test suite
├── package.json
├── tsconfig.json
└── README.md
```

---

## Getting Started

### Installation
```bash
npm install
```

### Typecheck & Build
```bash
npm run typecheck
npm run build
```

### Running Tests
```bash
npm test
```
