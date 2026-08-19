"""Unit tests for agent_runtime main module."""

from agent_runtime.main import AIRuntimeServer, RuntimeConfig, parse_args


def test_parse_args_defaults() -> None:
    """Test argument parsing default parameters."""
    config = parse_args([])
    assert config.host == "0.0.0.0"
    assert config.port == 50051
    assert config.vision_enabled is True
    assert config.debug is False


def test_parse_args_custom() -> None:
    """Test argument parsing custom parameters."""
    config = parse_args(["--host", "127.0.0.1", "--port", "9090", "--disable-vision", "--debug"])
    assert config.host == "127.0.0.1"
    assert config.port == 9090
    assert config.vision_enabled is False
    assert config.debug is True


def test_ai_runtime_server_lifecycle() -> None:
    """Test AI Runtime server start and stop lifecycle."""
    config = RuntimeConfig(host="127.0.0.1", port=50051, vision_enabled=True, debug=True)
    server = AIRuntimeServer(config)
    assert not server.is_running

    server.start()
    assert server.is_running

    server.stop()
    assert not server.is_running
