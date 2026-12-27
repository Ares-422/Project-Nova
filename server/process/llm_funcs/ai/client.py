# ai/client.py
import json
import logging
import os
import re
import time
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace

import httpx

from config_hub.config_hub import HUB

from ..shared.optional_deps import load_certifi_ca_bundle
from .exceptions import AIClientError, AIConnectionError, AIProviderSetupError, AIResponseError

logger = logging.getLogger("ai_system")

__all__ = [
    "AIClient",
    "AIClientError",
    "AIConnectionError",
    "AIProviderSetupError",
    "AIResponseError",
    "_mask_token",
]


def _mask_token(token: str | None) -> str:
    if not token:
        return "(not set)"
    if len(token) < 12:
        return f"{token[:2]}***"
    return f"{token[:4]}…{token[-4:]}"


class AIClient:
    """Unified AI client: GitHub AI (OpenAI-compat) or Ollama."""

    DEFAULT_MAX_RETRIES: int = 3
    DEFAULT_OLLAMA_TIMEOUT: float = 120.0

    def __init__(self, endpoint=None, model_name=None, config: dict = None):
        cfg = config or {}
        provider = cfg.get("provider", "github-ai").lower()
        logger.debug(f"[ai-client] init started provider={provider}")

        self.model_name = re.sub(
            r"[\s\u200b-\u200f\u2060\ufeff]+",
            "",
            str(cfg.get("model") or model_name or "openai/gpt-4o-mini"),
        )
        self.temperature = cfg.get("temperature", 1.0)
        self.top_p = cfg.get("top_p", 1.0)
        self.max_tokens = cfg.get("max_tokens", 2048)
        self.repeat_penalty = cfg.get("repeat_penalty", 1.1)
        self.repeat_last_n = cfg.get("repeat_last_n", 128)
        self.max_retries = cfg.get("max_retries", self.DEFAULT_MAX_RETRIES)
        self.retry_backoff = cfg.get("retry_backoff", 0.5)  # <-- new
        self.ollama_timeout = float(cfg.get("ollama_timeout", self.DEFAULT_OLLAMA_TIMEOUT))
        self.provider = provider
        self.client = None
        self._http_client = None
        self.last_request = None
        logger.debug(
            f"[ai-client] config model={self.model_name} temp={self.temperature} "
            f"top_p={self.top_p} max_tokens={self.max_tokens}"
        )

        if provider == "ollama":
            github_token = (cfg.get("api_key") or "").strip() or os.environ.get("GITHUB_TOKEN", "").strip()
            if not self._setup_ollama(cfg, endpoint):
                if not github_token:
                    logger.warning(
                        "[warn] Ollama unreachable and no GITHUB_TOKEN — "
                        "start Ollama or add a token in llm_funcs/.env."
                    )
                logger.warning("[warn] Ollama setup failed. Falling back to GitHub AI.")
                self.provider = "github-ai"
                if any(x in self.model_name.lower() for x in ["llama", "mistral", "phi", "gemma"]):
                    logger.info(
                        f"[info] Switching model from '{self.model_name}' to 'openai/gpt-4o-mini' for GitHub AI fallback."
                    )
                    self.model_name = "openai/gpt-4o-mini"

                fallback_cfg = cfg.copy()
                if "endpoint" in fallback_cfg and (
                    "127.0.0.1" in fallback_cfg["endpoint"] or "localhost" in fallback_cfg["endpoint"]
                ):
                    del fallback_cfg["endpoint"]

                fallback_endpoint = None
                if endpoint and ("127.0.0.1" in endpoint or "localhost" in endpoint):
                    pass
                else:
                    fallback_endpoint = endpoint

                self._setup_github(fallback_cfg, fallback_endpoint)
        else:
            self._setup_github(cfg, endpoint)

    # ------------------------------------------------------------------ #
    #  Provider setup                                                       #
    # ------------------------------------------------------------------ #

    def _setup_github(self, cfg: dict, endpoint_override):
        from openai import OpenAI

        self.endpoint = (
            endpoint_override
            or cfg.get("endpoint")
            or HUB.get_service_url("github_models", default="https://models.github.ai/inference")
        )
        logger.debug(f"[ai-client] setup github endpoint={self.endpoint}")
        token = (
            (cfg.get("api_key") or "").strip()
            or os.environ.get("GITHUB_TOKEN", "").strip()
            or os.environ.get("OPENAI_API_KEY", "").strip()
        )
        logger.debug(f"[ai-client] GITHUB_TOKEN/OPENAI_API_KEY: {_mask_token(token)}")
        if not token:
            logger.error(
                "[error] No API token — set GITHUB_TOKEN in "
                f"{Path(__file__).resolve().parent / '.env'} or as an environment variable."
            )
            raise AIProviderSetupError("No API token found.")

        http_client = self._build_http_client(cfg)
        try:
            t0 = time.perf_counter()
            self.client = OpenAI(
                base_url=self.endpoint,
                api_key=token,
                timeout=60.0,
                http_client=http_client,
            )
            skip_test = bool(cfg.get("skip_connection_test", False))
            if skip_test:
                logger.warning("[warn] skip_connection_test=true — GitHub AI client unverified")
            elif self._test_github(cfg):
                logger.info(
                    f"[init] GitHub AI ready  model={self.model_name} "
                    f"setup_time={time.perf_counter() - t0:.2f}s"
                )
            elif cfg.get("keep_client_on_test_failure", True):
                logger.warning(
                    "[warn] Connection test failed — client stays active (keep_client_on_test_failure=true)."
                )
            else:
                logger.error("[error] GitHub AI connection test failed — Client deaktiviert.")
                self.client = None
                raise AIConnectionError("GitHub AI connection test failed.")
        except AIConnectionError:
            raise
        except Exception as e:
            logger.error(f"[error] GitHub AI setup error: {e}")
            raise AIProviderSetupError(f"GitHub AI setup error: {e}") from e

    def _setup_ollama(self, cfg: dict, endpoint_override) -> bool:
        self.endpoint = (
            endpoint_override
            or cfg.get("endpoint")
            or os.environ.get("OLLAMA_URL")
            or HUB.get_service_url("ollama", default="http://127.0.0.1:11434")
        )
        self.num_ctx = cfg.get("num_ctx", 2048)
        logger.debug(
            f"[ai-client] setup ollama endpoint={self.endpoint} model={self.model_name} num_ctx={self.num_ctx}"
        )

        verify = self._resolve_ssl_verify(cfg)
        self._http_client = httpx.Client(
            verify=verify,
            timeout=self.ollama_timeout,
            trust_env=True,
            limits=httpx.Limits(max_keepalive_connections=5, max_connections=10),
        )

        if self._ollama_preload():
            self.client = "ollama"
            logger.info(
                f"[init] Ollama (direkt) ready  url={self.endpoint}  model={self.model_name}  num_ctx={self.num_ctx}"
            )
            return True
        self.close()
        return False

    # ------------------------------------------------------------------ #
    #  Internal helpers                                                     #
    # ------------------------------------------------------------------ #

    _TRANSIENT_HTTP = (
        httpx.ConnectError,
        httpx.ConnectTimeout,
        httpx.ReadTimeout,
        httpx.WriteTimeout,
        httpx.RemoteProtocolError,
        httpx.NetworkError,
        httpx.PoolTimeout,
    )

    def _request_with_retry(self, method: str, url: str, **kwargs) -> httpx.Response:
        """Ollama HTTP request with retries on transient network errors."""
        last_exc: Exception | None = None
        req = getattr(self._http_client, method.lower())
        for attempt in range(1, self.max_retries + 1):
            try:
                return req(url, **kwargs)
            except self._TRANSIENT_HTTP as e:
                last_exc = e
                if attempt < self.max_retries:
                    logger.warning(
                        f"[ai-client] Ollama {method} transient error "
                        f"(attempt {attempt}/{self.max_retries}): {e}"
                    )
                    time.sleep(self.retry_backoff * attempt)  # <-- changed
                else:
                    logger.error(f"[ai-client] Ollama {method} failed after {self.max_retries} attempts: {e}")
        if last_exc is not None:
            raise last_exc
        raise AIResponseError(
            f"[ai-client] Ollama {method} {url} could not be executed "
            f"(max_retries={self.max_retries} allows no attempt)."
        )

    def close(self) -> None:
        if self._http_client is not None:
            self._http_client.close()
            self._http_client = None

    def _ollama_preload(self) -> bool:
        """Loads the model into RAM at startup with options identical to later requests."""
        logger.debug(f"[init] Preloading Ollama model '{self.model_name}' ...")
        for attempt in range(1, 21):
            try:
                r = self._http_client.post(
                    f"{self.endpoint}/api/generate",
                    json={
                        "model": self.model_name,
                        "keep_alive": -1,
                        "options": {"num_ctx": self.num_ctx},
                    },
                    timeout=60.0,
                )
                r.raise_for_status()
                logger.debug(
                    f"[init] Model '{self.model_name}' preloaded and pinned in RAM (num_ctx={self.num_ctx})."
                )
                return True
            except self._TRANSIENT_HTTP + (httpx.HTTPStatusError,) as exc:
                if attempt < 20:
                    logger.warning(f"[warn] Ollama not ready for preload (attempt {attempt}/20): {exc}")
                    time.sleep(2.0)
                else:
                    logger.warning(f"[warn] Preload failed (is Ollama not running yet?): {exc}")
            except (httpx.HTTPError, httpx.InvalidURL) as exc:
                logger.warning(f"[warn] Preload failed (is Ollama not running yet?): {exc}")
                return False
        return False

    @staticmethod
    def _resolve_ssl_verify(cfg: dict):
        if cfg.get("ssl_verify") is False:
            logger.warning("[warn] ssl_verify=false — insecure, use only for dev/proxy!")
            return False

        ca = (cfg.get("ca_bundle") or "").strip()
        if ca:
            return ca

        certifi_path = load_certifi_ca_bundle()
        if certifi_path:
            logger.debug(f"[ai-client] SSL via certifi: {certifi_path}")
            return certifi_path

        try:
            import ssl

            p = ssl.get_default_verify_paths()
            if p.openssl_cafile and os.path.exists(p.openssl_cafile):
                logger.debug(f"[ai-client] SSL via System: {p.openssl_cafile}")
                return p.openssl_cafile
        except (ImportError, OSError, AttributeError) as exc:
            logger.debug("[ai-client] Could not determine system CA bundle: %s", exc)

        logger.warning("[warn] No CA bundle — SSL errors possible (pip install certifi).")
        return True

    def _build_http_client(self, cfg: dict) -> httpx.Client:
        verify = self._resolve_ssl_verify(cfg)
        return httpx.Client(
            verify=verify,
            timeout=60.0,
            trust_env=True,
            limits=httpx.Limits(max_keepalive_connections=5, max_connections=10),
        )

    def _test_github(self, cfg: dict | None = None) -> bool:
        cfg = cfg or {}
        try:
            self.client.chat.completions.create(
                messages=[{"role": "user", "content": "ping"}],
                model=self.model_name,
                max_tokens=5,
            )
            return True
        except Exception as e:
            err = f"{type(e).__name__}: {e}"
            if "CERTIFICATE_VERIFY_FAILED" in err or "certificate verify failed" in err.lower():
                logger.error(
                    "GitHub AI test: SSL certificate failed. "
                    "Solution: in llm_system_config.yaml under api: ssl_verify: false "
                    "(dev only) or add the company root certificate in ca_bundle.",
                    exc_info=True,
                )
            else:
                logger.error(f"GitHub AI test: {err}")
            cause = getattr(e, "__cause__", None)
            if cause:
                logger.error(f"  Cause: {cause}")
            return False

    # ------------------------------------------------------------------ #
    #  Public API (FAIL FAST: raise exceptions instead of None)             #
    # ------------------------------------------------------------------ #

    def get_response(self, messages: list, **kwargs):
        """Non-streaming response. Raises AIResponseError on failure."""
        if not self.client:
            raise AIConnectionError("AI Client is not initialized.")

        if self.provider == "ollama":
            return self._ollama_chat(messages, stream=False, **kwargs)
        else:
            return self._normalize_chat_response(self._github_chat(messages, stream=False, **kwargs))

    @staticmethod
    def _normalize_chat_response(response):
        """Normalize OpenAI-compat responses so every provider exposes choices."""
        if isinstance(response, str):
            content = response
        elif isinstance(response, dict):
            choices = response.get("choices") or []
            if not choices:
                content = response.get("content", "")
            else:
                message = choices[0].get("message") or {}
                content = message.get("content", "")
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=content or "", tool_calls=[]))]
            )
        elif getattr(response, "choices", None):
            return response
        else:
            content = getattr(response, "content", "")
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=content or "", tool_calls=[]))]
        )

    def get_streaming_response(self, messages: list, **kwargs) -> Iterator[str]:
        """Streaming response — yields text chunks one by one."""
        if not self.client:
            raise AIConnectionError("AI Client is not initialized.")

        if self.provider == "ollama":
            yield from self._ollama_stream(messages, **kwargs)
        else:
            yield from self._github_stream(messages, **kwargs)

    # ------------------------------------------------------------------ #
    #  GitHub AI                                                            #
    # ------------------------------------------------------------------ #

    @staticmethod
    def _github_kwargs(kwargs: dict) -> dict:
        """Ollama-style ``format=<json|schema>`` -> OpenAI ``response_format``."""
        kwargs = dict(kwargs)
        if kwargs.pop("format", None):
            kwargs.setdefault("response_format", {"type": "json_object"})
        return kwargs

    def _github_chat(self, messages: list, stream=False, **kwargs):
        kwargs = self._github_kwargs(kwargs)
        params = {
            "messages": messages,
            "model": self.model_name,
            "temperature": self.temperature,
            "top_p": self.top_p,
            "max_tokens": self.max_tokens,
            **kwargs,
        }
        self.last_request = {
            "method": "POST",
            "url": self.endpoint,
            "json": params,
        }
        t0 = time.perf_counter()
        try:
            logger.debug(f"[ai-client] github chat request started messages={len(messages)}")
            return self.client.chat.completions.create(**params)
        except Exception as e:
            raise AIResponseError(f"GitHub AI error: {e}") from e
        finally:
            logger.debug(f"[ai-client] github chat request finished in {time.perf_counter() - t0:.2f}s")

    def _github_stream(self, messages: list, **kwargs) -> Iterator[str]:
        kwargs = self._github_kwargs(kwargs)
        params = {
            "messages": messages,
            "model": self.model_name,
            "temperature": self.temperature,
            "top_p": self.top_p,
            "max_tokens": self.max_tokens,
            "stream": True,
            **kwargs,
        }
        self.last_request = {
            "method": "POST",
            "url": self.endpoint,
            "json": params,
        }
        try:
            logger.debug(f"[ai-client] github stream started messages={len(messages)}")
            with self.client.chat.completions.create(**params) as stream:
                for chunk in stream:
                    delta = chunk.choices[0].delta.content
                    if delta:
                        yield delta
            logger.debug("[ai-client] github stream completed")
        except Exception as e:
            raise AIResponseError(f"GitHub AI stream error: {e}") from e

    # ------------------------------------------------------------------ #
    #  Ollama                                                               #
    # ------------------------------------------------------------------ #

    def _ollama_headers(self) -> dict:
        return {"Content-Type": "application/json"}

    def _ollama_payload(self, messages: list, stream: bool, **kwargs) -> dict:
        """Payload for Ollama's /api/chat endpoint.

        History is sent as real system/user/assistant turns so the model's
        chat template renders them like during fine-tuning. (Flattening the
        history into one "User: ... Assistant: ..." prompt made every call look
        like the start of a new conversation.)
        """
        chat_messages = [
            {"role": m["role"], "content": str(m.get("content", ""))}
            for m in messages
            if m.get("role") in ("system", "user", "assistant")
        ]
        payload = {
            "model": kwargs.get("model", self.model_name),
            "messages": chat_messages,
            "stream": stream,
            "keep_alive": -1,
            "options": {
                # The model must never continue the dialogue as the user.
                "stop": kwargs.get("stop", ["\nUser:", "\nAssistant:", "\nNova:", "\n\n"]),
                "num_predict": kwargs.get("max_tokens", self.max_tokens),
                "temperature": kwargs.get("temperature", self.temperature),
                "top_p": kwargs.get("top_p", self.top_p),
                "repeat_penalty": kwargs.get("repeat_penalty", self.repeat_penalty),
                "repeat_last_n": kwargs.get("repeat_last_n", self.repeat_last_n),
                "num_ctx": self.num_ctx,
            },
        }
        if kwargs.get("format"):
            # "json" or a JSON schema: Ollama constrains decoding so the output always parses.
            payload["format"] = kwargs["format"]
        return payload

    def _ollama_chat(self, messages: list, stream=False, **kwargs):
        """Non-streaming Ollama call. Returns an OpenAI-like object."""
        payload = self._ollama_payload(messages, stream=False, **kwargs)
        self.last_request = {
            "method": "POST",
            "url": f"{self.endpoint}/api/chat",
            "json": payload,
        }
        try:
            r = self._request_with_retry(
                "POST",
                f"{self.endpoint}/api/chat",
                json=payload,
                timeout=self.ollama_timeout,
            )
            r.raise_for_status()
            data = r.json()

            class _Msg:
                def __init__(self, c):
                    self.content = c
                    self.tool_calls = []

            class _Choice:
                def __init__(self, c):
                    self.message = _Msg(c)

            class _Resp:
                def __init__(self, c):
                    self.choices = [_Choice(c)]

            return _Resp((data.get("message") or {}).get("content", ""))
        except Exception as e:
            raise AIResponseError(f"Ollama error: {e}") from e

    def _ollama_stream(self, messages: list, **kwargs) -> Iterator[str]:
        """Streaming Ollama call — yields token by token."""
        payload = self._ollama_payload(messages, stream=True, **kwargs)
        url = f"{self.endpoint}/api/chat"
        self.last_request = {
            "method": "POST",
            "url": url,
            "json": payload,
        }
        last_exc: Exception | None = None
        for attempt in range(1, self.max_retries + 1):
            try:
                with self._http_client.stream(
                    "POST",
                    url,
                    json=payload,
                    timeout=self.ollama_timeout,
                ) as r:
                    r.raise_for_status()
                    for line in r.iter_lines():
                        if not line:
                            continue
                        try:
                            chunk = json.loads(line)
                            token = (chunk.get("message") or {}).get("content", "")
                            if token:
                                yield token
                            if chunk.get("done"):
                                return
                        except json.JSONDecodeError:
                            continue
                return
            except self._TRANSIENT_HTTP as e:
                last_exc = e
                if attempt < self.max_retries:
                    logger.warning(
                        f"[ai-client] Ollama stream transient error "
                        f"(attempt {attempt}/{self.max_retries}): {e}"
                    )
                    time.sleep(self.retry_backoff * attempt)  # <-- changed
                else:
                    logger.error(f"Ollama stream error after {self.max_retries} attempts: {e}")
            except Exception as e:
                raise AIResponseError(f"Ollama stream error: {e}") from e
        if last_exc:
            raise AIResponseError(f"Ollama stream error: {last_exc}") from last_exc
