"""process.llm_funcs.models – Shared data structures for the LLM system."""

from dataclasses import dataclass, field
from typing import Any


@dataclass
class MemoryBundle:
    """Container for all memory layer results."""

    sql: list[dict[str, Any]] = field(default_factory=list)
    rag: str = ""
    semantic: str = ""
    lorebook: str = ""


@dataclass
class SystemConfigs:
    """Injectable configurations, loaded via ConfigHub at startup."""

    char_config: dict[str, Any] = field(default_factory=dict)
    system_config: dict[str, Any] = field(default_factory=dict)
    memory_config: dict[str, Any] = field(default_factory=dict)
    pipeline_config: dict[str, Any] = field(default_factory=dict)
    project_root: str = ""
