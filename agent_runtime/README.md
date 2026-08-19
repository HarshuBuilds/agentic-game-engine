# Agent Runtime (Specialized AI & Vision Subsystem)

This module provides specialized AI processing, computer vision routines, and local model inference for the Agentic Game Engine.

## Development Setup

```bash
# Using Poetry
poetry install
poetry run pytest
poetry run ruff check .
poetry run mypy src tests

# Or using standard pip virtualenv
python -m venv .venv
# Activate virtualenv:
# Linux/macOS: source .venv/bin/activate
# Windows: .venv\Scripts\Activate.ps1
pip install -e .
```

## Running the Server
```bash
python -m agent_runtime.main --port 50051 --debug
```
