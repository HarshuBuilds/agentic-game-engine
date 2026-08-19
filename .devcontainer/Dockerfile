# =============================================================================
# Agentic Game Engine - Unified Development Container
# =============================================================================
FROM mcr.microsoft.com/devcontainers/base:ubuntu-22.04

ENV DEBIAN_FRONTEND=noninteractive

# Install core build dependencies, C++ toolchains, Python, Git, and Protobuf compiler
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    clang \
    clang-format \
    cmake \
    git \
    curl \
    wget \
    pkg-config \
    libasound2-dev \
    libpulse-dev \
    libudev-dev \
    libx11-dev \
    libxcursor-dev \
    libxi-dev \
    libxinerama-dev \
    libxrandr-dev \
    libgl1-mesa-dev \
    libglu1-mesa-dev \
    protobuf-compiler \
    protobuf-compiler-grpc \
    libgrpc++-dev \
    python3.11 \
    python3.11-dev \
    python3.11-venv \
    python3-pip \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js 20.x LTS
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y nodejs \
    && rm -rf /var/lib/apt/lists/*

# Set default python
RUN update-alternatives --install /usr/bin/python python /usr/bin/python3.11 1 \
    && update-alternatives --install /usr/bin/python3 python3 /usr/bin/python3.11 1

# Install global Python packages (SCons for Godot, Poetry, Ruff, MyPy, grpcio-tools)
RUN pip install --no-cache-dir \
    scons \
    poetry \
    ruff \
    mypy \
    pytest \
    grpcio-tools

WORKDIR /workspace
