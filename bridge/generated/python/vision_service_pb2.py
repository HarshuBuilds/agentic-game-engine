# -*- coding: utf-8 -*-
# Generated Python stubs from bridge/proto/vision_service.proto
# DO NOT EDIT MANUALLY - Authoritative source is bridge/proto/vision_service.proto
from typing import Dict, List, Optional
from pydantic import BaseModel, Field

class BoundingBox(BaseModel):
    x_min: float = 0.0
    y_min: float = 0.0
    x_max: float = 0.0
    y_max: float = 0.0
    confidence: float = 1.0
    label: str = ""

class FrameAnalysisRequest(BaseModel):
    image_data: bytes = b""
    image_format: str = "PNG"
    width: int = 0
    height: int = 0
    prompt: str = ""
    target_classes: List[str] = Field(default_factory=list)

class DetectedObject(BaseModel):
    class_name: str = ""
    confidence: float = 1.0
    box: BoundingBox = Field(default_factory=BoundingBox)
    attributes: Dict[str, str] = Field(default_factory=dict)

class FrameAnalysisResponse(BaseModel):
    detected_objects: List[DetectedObject] = Field(default_factory=list)
    scene_summary: str = ""
    anomaly_warnings: List[str] = Field(default_factory=list)
    analysis_duration_ms: float = 0.0

class VisualDiffRequest(BaseModel):
    baseline_image: bytes = b""
    candidate_image: bytes = b""
    tolerance_threshold: float = 0.05

class VisualDiffResponse(BaseModel):
    is_match: bool = True
    similarity_score: float = 1.0
    diff_heatmap_image: bytes = b""
    visual_discrepancies: List[str] = Field(default_factory=list)

class HealthCheckRequest(BaseModel):
    pass

class HealthCheckResponse(BaseModel):
    is_healthy: bool = True
    version: str = "1.0.0"
    device: str = "cpu"
