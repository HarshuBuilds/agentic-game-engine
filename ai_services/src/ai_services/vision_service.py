"""Vision and Image Processing Service Implementation."""

import io
import time
from typing import List, Tuple

try:
    from PIL import Image, ImageChops, ImageStat
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False


class VisionAnalyzer:
    """Provides frame analysis and visual diffing capabilities."""

    def __init__(self, device: str = "cpu"):
        self.device = device
        self.version = "0.1.0"

    def get_health_status(self) -> dict:
        return {
            "is_healthy": True,
            "version": self.version,
            "device": self.device,
        }

    def analyze_frame(
        self,
        image_data: bytes,
        image_format: str = "PNG",
        width: int = 0,
        height: int = 0,
        prompt: str = "",
        target_classes: List[str] | None = None,
    ) -> dict:
        start_time = time.perf_counter()
        detected_objects = []
        anomaly_warnings = []

        if not image_data:
            anomaly_warnings.append("Empty image data received.")
        elif PIL_AVAILABLE:
            try:
                img = Image.open(io.BytesIO(image_data))
                width, height = img.size
            except Exception as e:
                anomaly_warnings.append(f"Image parsing error: {e}")

        duration_ms = (time.perf_counter() - start_time) * 1000.0

        return {
            "detected_objects": detected_objects,
            "scene_summary": f"Analyzed {width}x{height} frame with {len(detected_objects)} detected objects.",
            "anomaly_warnings": anomaly_warnings,
            "analysis_duration_ms": duration_ms,
        }

    def compute_visual_diff(
        self,
        baseline_bytes: bytes,
        candidate_bytes: bytes,
        tolerance_threshold: float = 0.05,
    ) -> dict:
        if not baseline_bytes or not candidate_bytes:
            return {
                "is_match": False,
                "similarity_score": 0.0,
                "diff_heatmap_image": b"",
                "visual_discrepancies": ["Missing baseline or candidate image payload."],
            }

        if not PIL_AVAILABLE:
            is_match = baseline_bytes == candidate_bytes
            return {
                "is_match": is_match,
                "similarity_score": 1.0 if is_match else 0.0,
                "diff_heatmap_image": b"",
                "visual_discrepancies": [] if is_match else ["Payload byte mismatch."],
            }

        try:
            img1 = Image.open(io.BytesIO(baseline_bytes)).convert("RGB")
            img2 = Image.open(io.BytesIO(candidate_bytes)).convert("RGB")

            if img1.size != img2.size:
                return {
                    "is_match": False,
                    "similarity_score": 0.0,
                    "diff_heatmap_image": b"",
                    "visual_discrepancies": [f"Dimension mismatch: {img1.size} vs {img2.size}"],
                }

            diff = ImageChops.difference(img1, img2)
            stat = ImageStat.Stat(diff)
            # Normalize RMS diff (max error 255.0 per channel)
            mean_diff = sum(stat.mean) / (3.0 * 255.0)
            similarity = max(0.0, 1.0 - mean_diff)
            is_match = mean_diff <= tolerance_threshold

            diff_buf = io.BytesIO()
            diff.save(diff_buf, format="PNG")

            discrepancies = []
            if not is_match:
                discrepancies.append(
                    f"Visual diff exceeded tolerance: mean diff {mean_diff:.4f} > {tolerance_threshold}"
                )

            return {
                "is_match": is_match,
                "similarity_score": similarity,
                "diff_heatmap_image": diff_buf.getvalue(),
                "visual_discrepancies": discrepancies,
            }
        except Exception as e:
            return {
                "is_match": False,
                "similarity_score": 0.0,
                "diff_heatmap_image": b"",
                "visual_discrepancies": [f"Diff computation failure: {e}"],
            }
