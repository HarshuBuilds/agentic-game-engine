// Generated C++ header from bridge/proto/vision_service.proto
// DO NOT EDIT MANUALLY - Authoritative source is bridge/proto/vision_service.proto
#pragma once

#include <string>
#include <vector>
#include <map>
#include <cstdint>

namespace agentic_vision {

struct BoundingBox {
    float x_min{0.0f};
    float y_min{0.0f};
    float x_max{0.0f};
    float y_max{0.0f};
    float confidence{1.0f};
    std::string label;
};

struct DetectedObject {
    std::string class_name;
    float confidence{1.0f};
    BoundingBox box;
    std::map<std::string, std::string> attributes;
};

struct FrameAnalysisRequest {
    std::string image_data;
    std::string image_format{"PNG"};
    uint32_t width{0};
    uint32_t height{0};
    std::string prompt;
    std::vector<std::string> target_classes;
};

struct FrameAnalysisResponse {
    std::vector<DetectedObject> detected_objects;
    std::string scene_summary;
    std::vector<std::string> anomaly_warnings;
    float analysis_duration_ms{0.0f};
};

struct VisualDiffRequest {
    std::string baseline_image;
    std::string candidate_image;
    float tolerance_threshold{0.05f};
};

struct VisualDiffResponse {
    bool is_match{true};
    float similarity_score{1.0f};
    std::string diff_heatmap_image;
    std::vector<std::string> visual_discrepancies;
};

struct HealthCheckRequest {};

struct HealthCheckResponse {
    bool is_healthy{true};
    std::string version{"1.0.0"};
    std::string device{"cpu"};
};

} // namespace agentic_vision
