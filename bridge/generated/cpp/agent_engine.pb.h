// Generated C++ header from bridge/proto/agent_engine.proto
// DO NOT EDIT MANUALLY - Authoritative source is bridge/proto/agent_engine.proto
#pragma once

#include <string>
#include <vector>
#include <map>
#include <cstdint>

namespace agentic_bridge {

enum CommandStatus {
    COMMAND_STATUS_UNKNOWN = 0,
    COMMAND_STATUS_PENDING = 1,
    COMMAND_STATUS_SUCCESS = 2,
    COMMAND_STATUS_FAILED = 3,
    COMMAND_STATUS_TIMEOUT = 4
};

struct Vector3 {
    float x{0.0f};
    float y{0.0f};
    float z{0.0f};
};

struct Quaternion {
    float x{0.0f};
    float y{0.0f};
    float z{0.0f};
    float w{1.0f};
};

struct Transform3D {
    Vector3 position;
    Quaternion rotation;
    Vector3 scale{1.0f, 1.0f, 1.0f};
};

struct EntityProperty {
    std::string key;
    std::string type_name;
    std::string value_string;
};

struct EntityState {
    uint32_t entity_id{0};
    std::string name;
    std::string node_type;
    std::string node_path;
    Transform3D transform;
    std::vector<EntityProperty> properties;
    std::vector<uint32_t> child_entity_ids;
};

struct SceneGraph {
    std::string scene_name;
    std::string scene_file_path;
    uint32_t root_entity_id{0};
    std::vector<EntityState> entities;
};

struct EnginePerformanceMetrics {
    float fps{60.0f};
    float process_frame_time_ms{16.6f};
    float physics_frame_time_ms{16.6f};
    uint64_t memory_used_bytes{0};
    uint32_t draw_calls{0};
    uint32_t object_count{0};
};

struct EngineState {
    double timestamp{0.0};
    uint64_t frame_number{0};
    bool is_paused{false};
    EnginePerformanceMetrics metrics;
    std::vector<EntityState> entities;
    SceneGraph active_scene;
};

struct AgentCommand {
    std::string command_id;
    std::string action_type;
    std::string payload;
    int64_t timestamp_utc_ms{0};
    std::map<std::string, std::string> metadata;
};

struct CommandResponse {
    std::string command_id;
    CommandStatus status{COMMAND_STATUS_SUCCESS};
    std::string message;
    std::string result_payload;
    int64_t execution_time_us{0};
};

} // namespace agentic_bridge
