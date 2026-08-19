"""Main entrypoint for AI and Computer Vision Services worker."""

import argparse
import sys
from ai_services.vision_service import VisionAnalyzer

def main():
    parser = argparse.ArgumentParser(description="Agentic Game Engine - AI Vision Service")
    parser.add_argument("--port", type=int, default=50052, help="gRPC service port")
    parser.add_argument("--device", type=str, default="cpu", help="Compute device (cpu, cuda, mps)")
    args = parser.parse_args()

    print(f"==> Starting AI Vision Service on port {args.port} (device: {args.device})...")
    analyzer = VisionAnalyzer(device=args.device)
    status = analyzer.get_health_status()
    print(f"  [OK] Service healthy: {status}")

if __name__ == "__main__":
    main()
