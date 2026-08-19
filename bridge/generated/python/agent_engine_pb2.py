# -*- coding: utf-8 -*-
# Generated Python stubs from bridge/proto/agent_engine.proto
# DO NOT EDIT MANUALLY - Authoritative source is bridge/proto/agent_engine.proto
from typing import Dict, List, Optional
from pydantic import BaseModel, Field

class CommandStatus:
    COMMAND_STATUS_UNKNOWN = 0
    COMMAND_STATUS_PENDING = 1
    COMMAND_STATUS_SUCCESS = 2
    COMMAND_STATUS_FAILED = 3
    COMMAND_STATUS_TIMEOUT = 4

class AgentCommand(BaseModel):
    command_id: str = ""
    action_type: str = ""
    payload: bytes = b""
    timestamp_utc_ms: int = 0
    metadata: Dict[str, str] = Field(default_factory=dict)

class CommandResponse(BaseModel):
    command_id: str = ""
    status: int = CommandStatus.COMMAND_STATUS_SUCCESS
    message: str = ""
    result_payload: bytes = b""
    execution_time_us: int = 0

class Vector3(BaseModel):
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0

class Quaternion(BaseModel):
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    w: float = 1.0

class Transform3D(BaseModel):
    position: Vector3 = Field(default_factory=Vector3)
    rotation: Quaternion = Field(default_factory=Quaternion)
    scale: Vector3 = Field(default_factory=lambda: Vector3(x=1.0, y=1.0, z=1.0))

class EntityProperty(BaseModel):
    key: str = ""
    type_name: str = ""
    value_string: str = ""

class EntityState(BaseModel):
    entity_id: int = 0
    name: str = ""
    node_type: str = ""
    node_path: str = ""
    transform: Transform3D = Field(default_factory=Transform3D)
    properties: List[EntityProperty] = Field(default_factory=list)
    child_entity_ids: List[int] = Field(default_factory=list)

class SceneGraph(BaseModel):
    scene_name: str = ""
    scene_file_path: str = ""
    root_entity_id: int = 0
    entities: List[EntityState] = Field(default_factory=list)

class EnginePerformanceMetrics(BaseModel):
    fps: float = 60.0
    process_frame_time_ms: float = 16.6
    physics_frame_time_ms: float = 16.6
    memory_used_bytes: int = 0
    draw_calls: int = 0
    object_count: int = 0

class EngineState(BaseModel):
    timestamp: float = 0.0
    frame_number: int = 0
    is_paused: bool = False
    metrics: EnginePerformanceMetrics = Field(default_factory=EnginePerformanceMetrics)
    entities: List[EntityState] = Field(default_factory=list)
    active_scene: Optional[SceneGraph] = None

class FrameCaptureRequest(BaseModel):
    viewport_name: str = ""
    image_format: str = "PNG"
    target_width: int = 0
    target_height: int = 0

class FrameCaptureResponse(BaseModel):
    frame_number: int = 0
    image_data: bytes = b""
    image_format: str = "PNG"
    width: int = 0
    height: int = 0

class Empty(BaseModel):
    pass
