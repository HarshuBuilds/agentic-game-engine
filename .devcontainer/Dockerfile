FROM mcr.microsoft.com/devcontainers/base:ubuntu-22.04

# Avoid prompts during apt installation
ENV DEBIAN_FRONTEND=noninteractive

# Install essential system build tools, libraries, Node.js, and Protobuf compiler
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    cmake \
    ninja-build \
    pkg-config \
    git \
    curl \
    ca-certificates \
    software-properties-common \
    # Godot build dependencies (LinuxBSD platform)
    libx11-dev \
    libxcursor-dev \
    libxinerama-dev \
    libgl1-mesa-dev \
    libglu-dev \
    libasound2-dev \
    libpulse-dev \
    libudev-dev \
    libxi-dev \
    libxrandr-dev \
    libwayland-dev \
    # Protobuf & gRPC compilers
    protobuf-compiler \
    libgrpc++-dev \
    protobuf-compiler-grpc \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js (v20.x LTS)
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && npm install -g npm@latest

# Install Python 3.11 & tooling
RUN add-apt-repository ppa:deadsnakes/ppa -y \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        python3.11 \
        python3.11-dev \
        python3.11-venv \
        python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && update-alternatives --install /usr/bin/python3 python3 /usr/bin/python3.11 1 \
    && update-alternatives --install /usr/bin/python python /usr/bin/python3.11 1

# Install global Python packages (SCons, Poetry, Linters)
RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir \
        scons \
        poetry \
        ruff \
        mypy \
        pytest \
        pytest-asyncio \
        grpcio-tools \
        protobuf

# Set working directory
WORKDIR /workspace

ENV DEBIAN_FRONTEND=dialog
