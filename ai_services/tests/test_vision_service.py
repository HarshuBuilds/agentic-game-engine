"""Unit tests for the AI Vision Service."""

import pytest
from ai_services.vision_service import VisionAnalyzer

def test_health_status():
    analyzer = VisionAnalyzer(device="cpu")
    status = analyzer.get_health_status()
    assert status["is_healthy"] is True
    assert status["version"] == "0.1.0"
    assert status["device"] == "cpu"

def test_analyze_empty_frame():
    analyzer = VisionAnalyzer()
    res = analyzer.analyze_frame(image_data=b"")
    assert len(res["detected_objects"]) == 0
    assert "Empty image data received." in res["anomaly_warnings"]

def test_visual_diff_empty():
    analyzer = VisionAnalyzer()
    res = analyzer.compute_visual_diff(b"", b"")
    assert res["is_match"] is False
    assert res["similarity_score"] == 0.0
