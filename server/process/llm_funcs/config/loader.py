# config/loader.py
import logging
import os
from pathlib import Path

from dotenv import load_dotenv

from config_hub.config_hub import HUB

from ..shared.console import console_handler

_LLM_FUNCS_DIR = Path(__file__).resolve().parent.parent  # config/ -> llm_funcs/
PROJECT_ROOT = HUB.project_root

__all__ = [
    "PROJECT_ROOT",
    "setup_logging",
    "logger",
    "load_env_files",
    "resolve_config_path",
    "load_yaml_config",
    "load_system_config",
    "get_api_config",
    "load_character_config",
    "get_history_file_path",
]


def setup_logging():
    logger = logging.getLogger("ai_system")
    if logger.handlers:
        return logger

    log_dir = Path("logs")
    log_dir.mkdir(exist_ok=True)

    detailed_fmt = logging.Formatter(
        "%(asctime)s - %(name)s - %(levelname)s - %(funcName)s:%(lineno)d - %(message)s"
    )

    logger.setLevel(logging.DEBUG)
    logger.propagate = False

    ch = console_handler()

    fh = logging.FileHandler(log_dir / "ai_system.log", encoding="utf-8")
    fh.setLevel(logging.DEBUG)
    fh.setFormatter(detailed_fmt)

    eh = logging.FileHandler(log_dir / "errors.log", encoding="utf-8")
    eh.setLevel(logging.ERROR)
    eh.setFormatter(detailed_fmt)

    if not logger.handlers:
        logger.addHandler(ch)
        logger.addHandler(fh)
        logger.addHandler(eh)

    return logger


def load_env_files() -> list[Path]:
    """Loads .env: project_root → llm_funcs → cwd (later overrides earlier)."""
    loaded: list[Path] = []
    candidates = [
        PROJECT_ROOT / ".env",
        _LLM_FUNCS_DIR / ".env",
        Path.cwd() / ".env",
    ]
    seen: set[Path] = set()
    for path in candidates:
        p = path.resolve()
        if p in seen or not p.is_file():
            continue
        seen.add(p)
        load_dotenv(p, override=True)
        loaded.append(p)
    return loaded


logger = setup_logging()
_env_files = load_env_files()
if _env_files:
    logger.debug(f"[init] .env loaded: {', '.join(str(p) for p in _env_files)}")
else:
    logger.warning("[warn] No .env file found (GITHUB_TOKEN may not be set).")


def resolve_config_path(
    file_name: str, env_var: str | None = None, override_path: str | None = None
) -> Path | None:
    return HUB.resolve_config_path(file_name, env_var=env_var, override_path=override_path)


def load_yaml_config(file_name: str, env_var: str | None = None, override_path: str | None = None) -> dict:
    p = resolve_config_path(file_name, env_var=env_var, override_path=override_path)
    if not p:
        return {}
    try:
        cfg = HUB.load_yaml_config(file_name, env_var=env_var, override_path=override_path, use_cache=False)
        logger.debug(f"[init] {file_name} loaded from {p}")
        return cfg
    except Exception as e:
        logger.warning(f"[warn] Could not parse {p}: {e}", exc_info=True)
        return {}


# ---------------------------------------------------------------------------
# llm_system_config.yaml loader
# ---------------------------------------------------------------------------


def load_system_config(path=None) -> dict:
    return load_yaml_config("llm_system_config.yaml", env_var="LLM_SYSTEM_CONFIG_PATH", override_path=path)


def get_api_config(system_cfg: dict) -> dict:
    api_cfg = system_cfg.get("api", {})
    provider = str(api_cfg.get("provider", "github-ai")).lower()
    default_endpoint = (
        HUB.get_service_url("ollama", default="http://127.0.0.1:11434")
        if provider == "ollama"
        else HUB.get_service_url("github_models", default="https://models.github.ai/inference")
    )
    return {
        "provider": provider,
        "model": api_cfg.get("model", "openai/gpt-4o-mini"),
        "endpoint": api_cfg.get("endpoint") or default_endpoint,
        "temperature": api_cfg.get("temperature", 1.0),
        "top_p": api_cfg.get("top_p", 1.0),
        "max_tokens": api_cfg.get("max_tokens", 2048),
    }


# ---------------------------------------------------------------------------
# Character config
# ---------------------------------------------------------------------------


def load_character_config(config_path=None):
    env_config = os.environ.get("CHARACTER_CONFIG_PATH")
    default_config = PROJECT_ROOT / "character_files" / "character" / "character_config.yaml"
    path = Path(config_path) if config_path else Path(env_config) if env_config else default_config
    logger.debug(f"PROJECT_ROOT={PROJECT_ROOT}  config_path={path}")

    fallback = {
        "history_file": "conversation_history.json",
        "presets": {
            "default": {
                "system_prompt": (
                    "You are a helpful AI assistant named Nova. "
                    "You maintain conversation memory to provide better assistance."
                )
            }
        },
    }

    try:
        cfg = load_yaml_config(
            "character_config.yaml", env_var="CHARACTER_CONFIG_PATH", override_path=config_path
        )
        if cfg:
            logger.info("[init] Character config loaded")

            sys_cfg = load_yaml_config("llm_system_config.yaml", env_var="LLM_SYSTEM_CONFIG_PATH")
            if sys_cfg:
                cfg["system_config"] = sys_cfg
                logger.info("[init] System config attached")

            return cfg, str(path)
        else:
            logger.warning("[warn] Character config not found, using fallback.")
            return fallback, str(path)
    except Exception as e:
        logger.error(f"[error] Error loading character config: {e}", exc_info=True)
        return fallback, str(path)


def get_history_file_path(char_config: dict) -> str:
    fallback = "conversation_history.json"
    raw = char_config.get("history_file", fallback)
    p = Path(raw)
    project_root = HUB.project_root

    if not p.is_absolute():
        p = project_root / p
    else:
        invalid = False
        if os.name == "nt":
            drive = p.drive
            if drive and not Path(f"{drive}\\").exists():
                logger.warning(f"[warn] Drive unavailable: {drive} — switching to project-relative")
                invalid = True
            elif not p.name or p == Path(f"{drive}\\"):
                logger.warning("[warn] Invalid history path — switching to project-relative")
                invalid = True
        parent = p.parent
        if not invalid and parent != p and str(parent) not in ("", ".") and not parent.exists():
            logger.warning(f"[warn] Parent path does not exist: {parent} — switching to project-relative")
            invalid = True
        if invalid:
            p = project_root / fallback

    p.parent.mkdir(parents=True, exist_ok=True)
    return str(p)
