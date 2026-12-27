"""Tests for ConfigHub (service registry and loopback defaults)."""

from pathlib import Path

import pytest

from config_hub.config_hub import ConfigHub

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def hub():
    return ConfigHub(project_root=ROOT)


def test_services_bind_to_loopback_by_default(hub):
    for service in ("main_chat", "vrm_server", "animation_server"):
        assert hub.get_service_host(service) == "127.0.0.1"


def test_service_ports_and_urls(hub):
    assert hub.get_service_port("main_chat", 1) == 9000
    assert hub.get_service_url("vrm_server") == "http://127.0.0.1:8000"


def test_missing_service_uses_default_or_fails_fast(hub):
    assert hub.get_service_url("does_not_exist", default="http://x:1") == "http://x:1"
    with pytest.raises(KeyError):
        hub.get_service_url("does_not_exist")


def test_known_configs_are_present(hub):
    assert hub.load_yaml_config("services_config.yaml", env_var="SERVICES_CONFIG_PATH")
    assert hub.load_yaml_config("main_chat.yaml", env_var="MAIN_CHAT_CONFIG_PATH")
