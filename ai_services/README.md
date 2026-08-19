# Specialized AI & Computer Vision Services

This package provides dedicated AI, Computer Vision, and local Neural processing microservices for the **Agentic Game Engine**.

---

## Capabilities

- **Rendered Frame Analysis**: Evaluates in-game viewport frames for object detection, layout anomalies, and lighting defects.
- **Visual Regression Testing**: Computes pixel and perceptual image diffs between baseline frames and candidate builds.
- **Neural Asset Pipeline Support**: Ready for PyTorch/CUDA-accelerated local 3D and texture generation models.

---

## Directory Structure

```
ai_services/
├── src/
│   └── ai_services/
│       ├── __init__.py
│       ├── main.py              # CLI & service entry point
│       └── vision_service.py    # Frame analysis & diffing logic
├── tests/
│   └── test_vision_service.py   # Pytest suite
├── pyproject.toml
├── ruff.toml
└── README.md
```

---

## Setup & Running

```bash
# Create and activate virtual environment
python -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate

# Install dependencies
pip install -e .

# Run test suite
pytest

# Start the vision service
python -m ai_services.main --port 50052
```
