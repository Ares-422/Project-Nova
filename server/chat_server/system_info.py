"""System and process resource snapshots for startup logs and health checks."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
from typing import Any


def get_system_resources() -> dict[str, Any]:
    """Return best-effort host RAM, process RAM, CPU, and NVIDIA VRAM metrics."""
    resources: dict[str, Any] = {
        "system": platform.platform(),
        "cpu": platform.processor() or "unknown",
        "logical_cpu_count": os.cpu_count(),
        "ram": None,
        "process_ram_bytes": None,
        "gpus": [],
        "gpu_status": None,
    }

    try:
        import psutil
    except ImportError:
        resources["ram_status"] = "psutil not installed"
    else:
        try:
            memory = psutil.virtual_memory()
            resources["ram"] = {
                "total_bytes": memory.total,
                "available_bytes": memory.available,
                "used_bytes": memory.used,
                "percent_used": memory.percent,
            }
            resources["process_ram_bytes"] = psutil.Process().memory_info().rss
        except (OSError, psutil.Error) as exc:
            resources["ram_status"] = f"{type(exc).__name__}: {exc}"

    nvidia_smi = shutil.which("nvidia-smi")
    if nvidia_smi is None:
        resources["gpu_status"] = "nvidia-smi not found"
        return resources

    try:
        result = subprocess.run(
            [
                nvidia_smi,
                "--query-gpu=name,memory.total,memory.used,memory.free",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=3,
            check=True,
        )
        for line in result.stdout.splitlines():
            name, total, used, free = (part.strip() for part in line.split(",", 3))
            resources["gpus"].append(
                {
                    "name": name,
                    "vram_total_bytes": int(total) * 1024 * 1024,
                    "vram_used_bytes": int(used) * 1024 * 1024,
                    "vram_free_bytes": int(free) * 1024 * 1024,
                }
            )
        if not resources["gpus"]:
            resources["gpu_status"] = "nvidia-smi reported no GPUs"
    except subprocess.TimeoutExpired:
        resources["gpu_status"] = "nvidia-smi timed out"
    except subprocess.CalledProcessError as exc:
        detail = exc.stderr.strip() or f"exit code {exc.returncode}"
        resources["gpu_status"] = f"nvidia-smi failed: {detail}"
    except (ValueError, OSError) as exc:
        resources["gpu_status"] = f"Could not read GPU data: {exc}"

    return resources


def format_resource_snapshot(resources: dict[str, Any]) -> str:
    """Format a resource snapshot as a compact, readable multi-line report."""
    lines = [
        f"System: {resources['system']}",
        (f"CPU: {resources['cpu']} ({resources['logical_cpu_count'] or 'unknown'} logical cores)"),
    ]

    ram = resources.get("ram")
    if ram:
        lines.append(
            "RAM: "
            f"{_gib(ram['used_bytes'])} GiB used / "
            f"{_gib(ram['total_bytes'])} GiB total, "
            f"{_gib(ram['available_bytes'])} GiB available "
            f"({ram['percent_used']:.1f} % in use)"
        )
    else:
        lines.append(f"RAM: not available ({resources.get('ram_status', 'unknown')})")

    process_ram = resources.get("process_ram_bytes")
    lines.append(
        f"Main chat process: {_gib(process_ram)} GiB RAM"
        if process_ram is not None
        else "Main chat process: RAM usage not available"
    )

    gpus = resources.get("gpus", [])
    if gpus:
        for index, gpu in enumerate(gpus):
            lines.append(
                f"GPU {index}: {gpu['name']} | VRAM "
                f"{_gib(gpu['vram_used_bytes'])} / "
                f"{_gib(gpu['vram_total_bytes'])} GiB used, "
                f"{_gib(gpu['vram_free_bytes'])} GiB free "
                "(system-wide)"
            )
    else:
        lines.append(f"GPU/VRAM: not available ({resources.get('gpu_status', 'unknown')})")

    return "\n".join(lines)


def _gib(byte_count: int) -> str:
    return f"{byte_count / (1024**3):.2f}"
