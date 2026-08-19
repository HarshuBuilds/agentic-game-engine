"""Specialized AI & Vision Runtime Entry Point.

Hosts local AI model inference, computer vision processing, and gRPC IPC services
for the Agentic Game Engine.
"""

from __future__ import annotations

import argparse
import logging
import sys
from typing import NamedTuple

logging.basicConfig(
    level=logging.INFO,
    format="[%(asctime)s] [%(levelname)s] [%(name)s]: %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger("agent_runtime")


class RuntimeConfig(NamedTuple):
    """Configuration options for the AI Runtime process."""

    host: str = "0.0.0.0"
    port: int = 50051
    vision_enabled: bool = True
    debug: bool = False


class AIRuntimeServer:
    """Manages lifecycle of AI & Vision services."""

    def __init__(self, config: RuntimeConfig) -> None:
        self.config = config
        self._is_running = False

    def start(self) -> None:
        """Start the AI Runtime and IPC services."""
        logger.info(
            "Starting AI & Vision Runtime on %s:%d (Vision: %s)",
            self.config.host,
            self.config.port,
            self.config.vision_enabled,
        )
        self._is_running = True
        logger.info("AI Runtime initialized successfully.")

    def stop(self) -> None:
        """Stop the AI Runtime."""
        logger.info("Stopping AI Runtime...")
        self._is_running = False
        logger.info("AI Runtime stopped.")

    @property
    def is_running(self) -> bool:
        """Return current running status."""
        return self._is_running


def parse_args(args: list[str] | None = None) -> RuntimeConfig:
    """Parse command line arguments."""
    parser = argparse.ArgumentParser(
        description="Agentic Game Engine - Specialized AI/Vision Runtime"
    )
    parser.add_argument("--host", default="0.0.0.0", help="Host interface to bind gRPC server")
    parser.add_argument("--port", type=int, default=50051, help="Port to listen for IPC")
    parser.add_argument(
        "--disable-vision", action="store_true", help="Disable specialized vision pipeline"
    )
    parser.add_argument("--debug", action="store_true", help="Enable debug logging")

    parsed = parser.parse_args(args)
    if parsed.debug:
        logging.getLogger().setLevel(logging.DEBUG)

    return RuntimeConfig(
        host=parsed.host,
        port=parsed.port,
        vision_enabled=not parsed.disable_vision,
        debug=parsed.debug,
    )


def main() -> None:
    """Main execution function."""
    config = parse_args()
    server = AIRuntimeServer(config)
    try:
        server.start()
    except KeyboardInterrupt:
        server.stop()


if __name__ == "__main__":
    main()
