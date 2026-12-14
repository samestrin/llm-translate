"""
The result details a page shows under an answer: how long the model calls took
(`elapsed_ms`), which provider answered (`provider`, the preset label) and which
model (`model`). A demo-code answer names the gateway's backing model from its
`X-Demo-Model` header, or the alias when the header is absent. A cached answer
carries no time.
"""
import pytest

from llm_translate.services.presets import load_presets
# The fake-endpoint fixtures from the credential tests.
from tests.integration.test_model_access import CODE, KEY, OPENAI, TEXT, client, public, server  # noqa: F401

FILE = {
    "files": {"file": ("strings.json", b'{"greeting": "Hello"}', "application/json")},
    "data": {"from_lang": "English", "to_lang": "Spanish"},
}
DEMO = {"X-Demo-Code": CODE}
SYNTHETIC = {"X-Model-Preset": "synthetic", "X-Model-Key": KEY}


def _translate(client, headers, **extra):  # noqa: F811
    response = client.post("/v1/translate", headers=headers, json={**TEXT, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def _file_report(client, headers):  # noqa: F811
    response = client.post("/v1/translate/file", headers=headers, **FILE)
    assert response.status_code == 200, response.text
    return response.json()["report"]


# elapsed_ms and provider

def test_a_translation_reports_its_time_and_provider(public, client):  # noqa: F811
    body = _translate(client, OPENAI)

    assert isinstance(body["elapsed_ms"], int) and body["elapsed_ms"] >= 0
    assert body["provider"] == "OpenAI"
    assert body["model"] == "gpt-5-nano"
    assert body["cached"] is False


def test_a_file_translation_reports_its_time_and_provider_beside_the_model(public, client):  # noqa: F811
    report = _file_report(client, SYNTHETIC)

    assert isinstance(report["elapsed_ms"], int) and report["elapsed_ms"] >= 0
    assert report["provider"] == "Synthetic"
    assert report["model"] == "syn:small:text"


@pytest.mark.parametrize("route", ["text", "file"])
def test_the_time_is_measured_by_the_server_around_the_model_calls(public, client, route):  # noqa: F811
    public.delay = 0.05

    body = _translate(client, OPENAI) if route == "text" else _file_report(client, OPENAI)

    assert body["elapsed_ms"] >= 50


def test_a_cached_answer_carries_no_time_but_keeps_provider_and_model(public, client, monkeypatch):  # noqa: F811
    monkeypatch.setenv("LLM_CACHE_SIZE", "8")
    first = _translate(client, OPENAI)

    second = _translate(client, OPENAI)

    assert len(public.requests) == 1
    assert "elapsed_ms" in first
    assert second["cached"] is True
    assert "elapsed_ms" not in second
    assert (second["provider"], second["model"]) == ("OpenAI", "gpt-5-nano")


def test_a_custom_env_endpoint_has_no_provider_label(server, client):  # noqa: F811
    body = _translate(client, {})

    assert body["provider"] is None
    assert isinstance(body["elapsed_ms"], int)


def test_the_schema_documents_both_fields(client):  # noqa: F811
    schemas = client.get("/openapi.json").json()["components"]["schemas"]

    for name in ("V1TranslationResponse", "V1FileReport"):
        assert {"elapsed_ms", "provider"} <= set(schemas[name]["properties"]), name


# X-Demo-Model

def test_a_demo_answer_names_the_backing_model_from_the_gateway_header(public, client):  # noqa: F811
    public.headers = {"X-Demo-Model": "syn:small:text"}

    body = _translate(client, DEMO)
    report = _file_report(client, DEMO)

    assert (body["provider"], body["model"]) == ("Demo code", "syn:small:text")
    assert (report["provider"], report["model"]) == ("Demo code", "syn:small:text")
    # The request still goes out on the alias; only the reported name changes.
    assert {r["json"]["model"] for r in public.requests} == {"demo-translate"}


@pytest.mark.parametrize("headers", [{}, {"X-Demo-Model": ""}, {"X-Demo-Model": "   "}])
def test_a_demo_answer_without_the_header_names_the_alias(public, client, headers):  # noqa: F811
    public.headers = headers

    body = _translate(client, DEMO)

    assert (body["provider"], body["model"]) == ("Demo code", "demo-translate")


def test_the_header_is_read_only_from_the_demo_gateway(public, client):  # noqa: F811
    public.headers = {"X-Demo-Model": "something-else"}

    body = _translate(client, OPENAI)

    assert body["model"] == "gpt-5-nano"


def test_a_header_that_echoes_the_demo_code_is_not_reported(public, client):  # noqa: F811
    public.headers = {"X-Demo-Model": f"model-{CODE}"}

    body = _translate(client, DEMO)

    assert body["model"] == "demo-translate"
    assert CODE not in str(body)


# Synthetic defaults

def test_no_synthetic_default_is_an_hf_id():
    synthetic = load_presets()["synthetic"]

    for model in (synthetic.translate_model, synthetic.review_model):
        assert not model.startswith("hf:"), model
    assert (synthetic.translate_model, synthetic.review_model) == ("syn:small:text", "syn:small:text")
