import copy
import logging
import os
import threading
import time
from pathlib import Path

import yaml

logger = logging.getLogger(__name__)


PROJECT_ROOT = Path(__file__).resolve().parent.parent

KNOWN_CONFIGS: dict[str, str] = {
    "character_config.yaml": "CHARACTER_CONFIG_PATH",
    "main_chat.yaml": "MAIN_CHAT_CONFIG_PATH",
    "llm_system_config.yaml": "LLM_SYSTEM_CONFIG_PATH",
    "tts_config.yaml": "TTS_CONFIG_PATH",
    "asr_config.yaml": "ASR_CONFIG_PATH",
    "vision_config.yaml": "VISION_CONFIG_PATH",
    "vrm_ping_config.yaml": "VRM_CONFIG_PATH",
    "services_config.yaml": "SERVICES_CONFIG_PATH",  # central port/URL registry
}

# Legacy optional configs from the older layout are intentionally not part of
# KNOWN_CONFIGS anymore: they were removed during the restructure and should not
# produce startup warnings when absent.
# Note: "algorithms_config.yaml" (EIRP regeneration, see the comment in
# chat_server/config.py) was removed here - nobody in the code loads this
# file; it was only a placeholder for a feature that was never built and
# made validate_known_configs() permanently report it as "missing".
# Re-add it here once the feature exists.


class _CacheEntry:
    """Internal cache entry with timestamp for invalidation."""

    def __init__(self, data: dict, mtime: float):
        self.data = data
        self.mtime = mtime


class ConfigHub:
    """Central access point for project configurations."""

    def __init__(self, project_root: Path | None = None):
        self.project_root = Path(project_root) if project_root else PROJECT_ROOT
        self.character_dir = self.project_root / "character_files"
        self.memory_system_dir = self.project_root / "server" / "process" / "llm_funcs" / "memory_system"
        self._cache: dict[tuple[Path, str | None, str | None], _CacheEntry] = {}
        self._lock = threading.Lock()
        logger.info(
            f"[config-hub][init] initialized project_root={self.project_root} "
            f"character_dir={self.character_dir}"
        )

    def resolve_config_path(
        self,
        file_name: str,
        env_var: str | None = None,
        override_path: str | None = None,
    ) -> Path | None:
        candidates: list[Path] = []
        if override_path:
            candidates.append(Path(override_path))
        if env_var:
            env_path = os.environ.get(env_var)
            if env_path:
                candidates.append(Path(env_path))
        candidates.append(self.character_dir / file_name)
        logger.info(
            f"[config-hub][resolve] start file={file_name} env_var={env_var} override={override_path}"
        )

        for path in candidates:
            if path.is_file():
                logger.info(f"[config-hub][resolve] hit file={file_name} path={path}")
                return path

        # Fallback: since the restructure, character_files is sorted into
        # subfolders (character/, pipeline/, modules/, ...).
        # Direct hits (above) still take precedence so that e.g. local
        # overrides directly in the character_files root folder don't break -
        # only then is a recursive search in the subfolders performed.
        if self.character_dir.is_dir():
            matches = sorted(self.character_dir.rglob(file_name))
            if matches:
                logger.info(f"[config-hub][resolve] hit (subfolder) file={file_name} path={matches[0]}")
                return matches[0]

        logger.warning(f"[config-hub][resolve] miss file={file_name}")
        return None

    def _get_cache_key(
        self, path: Path, env_var: str | None, override_path: str | None
    ) -> tuple[Path, str | None, str | None]:
        """Builds a unique cache key including env_var and override_path."""
        return (path, env_var, override_path)

    def invalidate_cache(self, file_name: str | None = None) -> None:
        """
        Invalidates the cache.
        - If file_name is given: invalidate only that file
        - Otherwise: clear the entire cache
        """
        with self._lock:
            if file_name:
                keys_to_remove = []
                for key in self._cache:
                    path, _, _ = key
                    if path.name == file_name:
                        keys_to_remove.append(key)
                for key in keys_to_remove:
                    del self._cache[key]
                logger.info(
                    f"[config-hub][cache] invalidated file={file_name} (removed {len(keys_to_remove)} entries)"
                )
            else:
                self._cache.clear()
                logger.info("[config-hub][cache] fully invalidated")

    def load_yaml_config(
        self,
        file_name: str,
        env_var: str | None = None,
        override_path: str | None = None,
        use_cache: bool = True,
    ) -> dict:
        t0 = time.perf_counter()
        path = self.resolve_config_path(file_name, env_var=env_var, override_path=override_path)
        if not path:
            logger.warning(f"[config-hub][load] failed: file not found ({file_name})")
            return {}

        cache_key = self._get_cache_key(path, env_var, override_path)

        with self._lock:
            if use_cache and cache_key in self._cache:
                entry = self._cache[cache_key]
                try:
                    current_mtime = path.stat().st_mtime
                    if current_mtime <= entry.mtime:
                        logger.info(f"[config-hub][load] cache hit file={file_name} path={path}")
                        return copy.deepcopy(entry.data)
                    logger.info(f"[config-hub][load] file changed, reloading file={file_name} path={path}")
                except OSError:
                    pass

        try:
            with open(path, encoding="utf-8") as f:
                data = yaml.safe_load(f) or {}
            if isinstance(data, dict):
                mtime = path.stat().st_mtime
                with self._lock:
                    self._cache[cache_key] = _CacheEntry(data, mtime)
                logger.info(
                    f"[config-hub][load] success file={file_name} path={path} "
                    f"keys={len(data)} cache={'on' if use_cache else 'off'} "
                    f"duration={time.perf_counter() - t0:.2f}s"
                )
                return copy.deepcopy(data)
            logger.warning(f"[config-hub][load] failed: YAML root is not dict ({path})")
        except Exception:
            logger.exception(f"[config-hub][load] exception file={file_name} path={path}")
            return {}
        return {}

    def save_yaml_config(self, path: str | Path, data: dict) -> None:
        t0 = time.perf_counter()
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            yaml.safe_dump(data, f, allow_unicode=True, sort_keys=False)

        try:
            mtime = p.stat().st_mtime
            with self._lock:
                keys_to_update = [key for key in self._cache if key[0] == p]
                for key in keys_to_update:
                    self._cache[key] = _CacheEntry(data, mtime)
        except OSError:
            pass

        logger.info(
            f"[config-hub][save] success path={p} keys={len(data)} duration={time.perf_counter() - t0:.2f}s"
        )

    def list_yaml_files(self, root_dir: str | Path | None = None, max_depth: int = 3) -> list[str]:
        t0 = time.perf_counter()
        root = Path(root_dir) if root_dir else self.project_root
        root = root.resolve()
        found: list[str] = []
        for dirpath, dirnames, filenames in os.walk(root):
            rel = Path(dirpath).resolve().relative_to(root)
            depth = len(rel.parts)
            if depth >= max_depth:
                dirnames[:] = []
                continue
            for fn in sorted(filenames):
                if fn.lower().endswith((".yaml", ".yml")):
                    found.append(str(Path(dirpath) / fn))
        logger.info(
            f"[config-hub][list] root={root} max_depth={max_depth} "
            f"found={len(found)} duration={time.perf_counter() - t0:.2f}s"
        )
        return found

    def get_memory_defaults(self) -> dict[str, str]:
        """Default paths for memory/RAG without obsolete legacy config files."""
        db_path = self.project_root / "ultrafast_memory.db"
        rag_dir = self.project_root / "RAG_Database"
        lorebook = self.project_root / "character_files" / "character" / "Lorebook.json"

        logger.info(
            f"[config-hub][defaults] memory sqlite_db={db_path} rag_dir={rag_dir} lorebook={lorebook}"
        )
        return {
            "sqlite_db": str(db_path),
            "rag_dir": str(rag_dir),
            "lorebook_json": str(lorebook),
        }

    def _load_services_config(self) -> dict:
        return self.load_yaml_config(
            "services_config.yaml",
            env_var=KNOWN_CONFIGS["services_config.yaml"],
        )

    def get_service_url(self, service: str, *, default: str | None = None) -> str:
        """Reads a service URL from services_config.yaml (single source of
        truth for ports/hosts, see the file comment there).

        Builds the URL from host+port if no explicit "url" is set.
        0.0.0.0 is a bind host, not a valid connect target for clients,
        and is therefore mapped to 127.0.0.1.

        Args:
            service: key in services_config.yaml (e.g. "vrm_server").
            default: fallback if the service is not (yet) listed there.
                Without a default a KeyError is raised (fail fast) -
                a silent, wrong default would be worse than a crash.

        Returns:
            Full URL, e.g. "http://127.0.0.1:8000".
        """
        cfg = self._load_services_config()
        entry = cfg.get(service, {}) if isinstance(cfg, dict) else {}

        if "url" in entry:
            return entry["url"]

        port = entry.get("port")
        if port is None:
            if default is not None:
                logger.warning(
                    f"[config-hub][services] no entry for '{service}' in "
                    f"services_config.yaml, using fallback default={default}"
                )
                return default
            raise KeyError(
                f"services_config.yaml: no entry for service '{service}' and no fallback default provided."
            )

        host = entry.get("host", "127.0.0.1")
        connect_host = "127.0.0.1" if host == "0.0.0.0" else host
        return f"http://{connect_host}:{port}"

    def get_service_host(self, service: str, default: str = "127.0.0.1") -> str:
        """Reads the bind address of a service from services_config.yaml.

        The default is loopback (``127.0.0.1``): servers are by default only
        reachable locally. For LAN access set ``host: "0.0.0.0"`` and
        configure ``NOVA_API_KEY`` (see config_hub/security.py).
        """
        cfg = self._load_services_config()
        entry = cfg.get(service, {}) if isinstance(cfg, dict) else {}
        return str(entry.get("host", default))

    def get_service_port(self, service: str, default: int) -> int:
        """Reads only the port of a service from services_config.yaml (for
        servers that need their own bind port; see get_service_url
        for client URLs)."""
        cfg = self._load_services_config()
        entry = cfg.get(service, {}) if isinstance(cfg, dict) else {}
        return int(entry.get("port", default))

    def validate_known_configs(self) -> list[str]:
        errors: list[str] = []
        logger.info("[config-hub][validate] started")
        for file_name, env_var in KNOWN_CONFIGS.items():
            path = self.resolve_config_path(file_name, env_var=env_var)
            if not path:
                errors.append(f"Missing: {file_name}")
                continue
            try:
                with open(path, encoding="utf-8") as f:
                    yaml.safe_load(f)
                logger.info(f"[config-hub][validate] ok file={file_name} path={path}")
            except (OSError, ValueError, yaml.YAMLError) as exc:
                errors.append(f"Invalid: {file_name} ({exc})")
                logger.warning(f"[config-hub][validate] failed file={file_name} error={exc}")
        logger.info(f"[config-hub][validate] finished errors={len(errors)}")
        return errors


HUB = ConfigHub()
