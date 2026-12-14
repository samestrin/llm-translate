"""
The model list (`POST /v1/models`) and the visitor's model choice (`X-Model-Name`).

The server asks the preset's own list endpoint, never one the request names. A chosen
model must be on that list and overrides the translate model only; a demo code cannot
choose; a choice without a key is refused, never ignored.
"""
import logging
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient

import llm_translate.services.cache as cache_module
from main import app
from tests.fake_openai_server import REVIEW_MARKER, FakeOpenAIServer
from tests.integration.test_model_access import CODE, ENV_KEY, ENV_VARS, KEY

TEXT = {"text": "Hello, world", "from_lang": "English", "to_lang": "Spanish"}
FILE = {
    "files": {"file": ("strings.json", b'{"greeting": "Hello"}', "application/json")},
    "data": {"from_lang": "English", "to_lang": "Spanish"},
}
SYNTHETIC = {"X-Model-Preset": "synthetic", "X-Model-Key": KEY}
OPENROUTER = {"X-Model-Preset": "openrouter", "X-Model-Key": KEY}
OPENAI = {"X-Model-Preset": "openai", "X-Model-Key": KEY}
REAL_ASYNC_CLIENT = httpx.AsyncClient

# Shaped as Synthetic's `GET /openai/v1/models` answers: modalities at the top level.
SYNTHETIC_MODELS = [
    {"id": "syn:large:vision", "object": "model",
     "input_modalities": ["text", "image"], "output_modalities": ["text"]},
    {"id": "hf:nomic-ai/nomic-embed-text-v1.5", "object": "model",
     "input_modalities": ["text"], "output_modalities": ["embeddings"]},
    {"id": "syn:small:text", "object": "model", "input_modalities": ["text"], "output_modalities": ["text"]},
    {"id": "syn:large:text", "object": "model", "input_modalities": ["text"], "output_modalities": ["text"]},
]
# Shaped as OpenRouter's `GET /api/v1/models` answers: modalities under `architecture`.
OPENROUTER_MODELS = [
    {"id": "qwen/qwen3.7-flash", "name": "Qwen: Qwen3.7 Flash",
     "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]}},
    {"id": "openai/text-embedding-3-small", "name": "OpenAI: Text Embedding 3 Small",
     "architecture": {"input_modalities": ["text"], "output_modalities": ["embeddings"]}},
    {"id": "google/gemini-image", "name": "Google: Gemini Image",
     "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["image", "text"]}},
    {"id": "black-forest-labs/flux", "name": "FLUX",
     "architecture": {"input_modalities": ["text"], "output_modalities": ["image"]}},
]
# Shaped as OpenAI's list: no modality data at all.
OPENAI_MODELS = [
    {"id": "text-embedding-3-small", "object": "model", "owned_by": "system"},
    {"id": "gpt-5-nano", "object": "model", "owned_by": "system"},
    {"id": "gpt-5-mini", "object": "model", "owned_by": "system"},
]


@pytest.fixture
def server(monkeypatch):
    """A fake provider that every outgoing request lands on; the env endpoint holds the owner's key."""
    for var in ENV_VARS:
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("LLM_BASE_URL", "http://llm.local/v1")
    monkeypatch.setenv("LLM_API_KEY", ENV_KEY)
    monkeypatch.setenv("LLM_TRANSLATE_MODEL", "env-model")
    monkeypatch.setenv("DEMO_GATEWAY_URL", "http://gateway.internal:4000/v1")
    monkeypatch.setenv("DEMO_TRANSLATE_MODEL", "demo-translate")
    fake = FakeOpenAIServer(translation='"Hola, mundo"', detected_language="English")
    fake.models = SYNTHETIC_MODELS
    fake.client_kwargs = []

    def fake_client(**kwargs):
        fake.client_kwargs.append(kwargs)
        return REAL_ASYNC_CLIENT(transport=httpx.ASGITransport(app=fake.app), **kwargs)

    monkeypatch.setattr("httpx.AsyncClient", fake_client)
    monkeypatch.setattr(cache_module, "_shared_cache", None)
    with patch("llm_translate.utils.config.load_dotenv"):
        yield fake


@pytest.fixture
def public(server, monkeypatch):
    monkeypatch.setenv("PUBLIC_DEMO", "true")
    return server


@pytest.fixture
def client():
    return TestClient(app)


def _list_calls(server):
    return [r for r in server.requests if r["json"] is None]


def _chat_calls(server):
    return [r for r in server.requests if r["json"] is not None]


# POST /v1/models

def test_the_list_comes_from_the_preset_endpoint_with_the_default_first(public, client):
    response = client.post("/v1/models", headers=SYNTHETIC)

    assert response.status_code == 200
    assert response.json() == {
        "default": "syn:small:text",
        "models": [{"id": "syn:small:text"}, {"id": "syn:large:text"}, {"id": "syn:large:vision"}],
        "note": None,
    }
    [call] = public.requests
    assert call["url"] == "https://api.synthetic.new/openai/v1/models"
    assert call["headers"]["authorization"] == f"Bearer {KEY}"


def test_the_list_call_has_a_ten_second_timeout(public, client):
    client.post("/v1/models", headers=SYNTHETIC)

    assert public.client_kwargs[-1]["timeout"] == 10.0


def test_openrouter_keeps_text_output_models_and_drops_embedding_and_image_only_ones(public, client):
    public.models = OPENROUTER_MODELS

    response = client.post("/v1/models", headers=OPENROUTER)

    assert response.json() == {
        "default": "qwen/qwen3.7-flash",
        "models": [{"id": "qwen/qwen3.7-flash"}, {"id": "google/gemini-image"}],
        "note": None,
    }


def test_a_list_without_modality_data_is_shown_in_full_with_a_note(public, client):
    public.models = OPENAI_MODELS

    response = client.post("/v1/models", headers=OPENAI)

    assert response.json() == {
        "default": "gpt-5-nano",
        "models": [{"id": "gpt-5-nano"}, {"id": "gpt-5-mini"}, {"id": "text-embedding-3-small"}],
        "note": "text output not checked",
    }


def test_the_default_is_not_invented_when_the_provider_does_not_list_it(public, client):
    public.models = [m for m in SYNTHETIC_MODELS if m["id"] != "syn:small:text"]

    body = client.post("/v1/models", headers=SYNTHETIC).json()

    assert body["default"] == "syn:small:text"
    assert [m["id"] for m in body["models"]] == ["syn:large:text", "syn:large:vision"]


def test_a_failed_list_is_a_502_model_list_unavailable(public, client):
    public.models_status = 500

    response = client.post("/v1/models", headers=SYNTHETIC)

    assert response.status_code == 502
    assert response.json()["error"]["type"] == "model_list_unavailable"
    assert response.json()["error"]["message"] == "Could not get Synthetic's model list."


@pytest.mark.parametrize("body", ["not json", {"data": "nope"}, {"models": []}, [1, 2]])
def test_a_malformed_list_is_a_502_model_list_unavailable(public, client, body):
    public.models_body = body

    response = client.post("/v1/models", headers=SYNTHETIC)

    assert response.status_code == 502
    assert response.json()["error"]["type"] == "model_list_unavailable"


@pytest.mark.parametrize("exc_type", [httpx.ReadTimeout, httpx.ConnectError])
def test_an_unreachable_list_is_a_502_model_list_unavailable(public, client, monkeypatch, exc_type):
    def handler(request):
        raise exc_type("went away", request=request)

    monkeypatch.setattr("httpx.AsyncClient", lambda **kw: REAL_ASYNC_CLIENT(transport=httpx.MockTransport(handler), **kw))

    response = client.post("/v1/models", headers=SYNTHETIC)

    assert response.status_code == 502
    assert response.json()["error"]["type"] == "model_list_unavailable"


def test_a_demo_code_cannot_list_models(public, client):
    response = client.post("/v1/models", headers={"X-Demo-Code": CODE})

    assert response.status_code == 400
    assert response.json()["error"]["type"] == "model_not_allowed_with_code"
    assert public.requests == []


def test_listing_needs_a_preset_and_key_in_env_key_mode_too(server, client):
    response = client.post("/v1/models")

    assert response.status_code == 400
    assert response.json()["error"]["type"] == "invalid_request_error"
    assert server.requests == []


def test_listing_without_a_key_is_the_existing_401(public, client):
    response = client.post("/v1/models", headers={"X-Model-Preset": "synthetic"})

    assert response.status_code == 401
    assert response.json()["error"]["message"] == "Enter your Synthetic API key."
    assert public.requests == []


# X-Model-Name on the translate routes

def test_a_listed_model_is_used_for_the_translation(public, client):
    response = client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, json=TEXT)

    assert response.status_code == 200
    assert response.json()["model"] == "syn:large:text"
    assert [c["json"]["model"] for c in _chat_calls(public)] == ["syn:large:text"]
    assert len(_list_calls(public)) == 1


def test_a_listed_model_is_used_for_a_file_translation(public, client):
    response = client.post("/v1/translate/file", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, **FILE)

    assert response.status_code == 200
    assert response.json()["report"]["model"] == "syn:large:text"
    assert {c["json"]["model"] for c in _chat_calls(public)} == {"syn:large:text"}


def test_the_choice_overrides_the_translate_model_only(public, client):
    response = client.post(
        "/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, json={**TEXT, "review": "on"})

    assert response.status_code == 200
    calls = [(c["json"]["messages"][0]["content"], c["json"]["model"]) for c in _chat_calls(public)]
    review_tier = {model for system, model in calls if REVIEW_MARKER in system}
    translate_tier = {model for system, model in calls if REVIEW_MARKER not in system}
    # The review step keeps the preset's review model; the translation and back-translation are on the choice.
    assert (review_tier, translate_tier) == ({"syn:small:text"}, {"syn:large:text"})


def test_an_unlisted_model_is_refused_before_any_model_call(public, client):
    for path, request in (("/v1/translate", {"json": TEXT}), ("/v1/translate/file", FILE), ("/translate", {"json": TEXT})):
        response = client.post(path, headers={**SYNTHETIC, "X-Model-Name": "made-up/model"}, **request)

        assert response.status_code == 400, path
        assert response.json()["error"]["type"] == "model_not_listed"
        assert response.json()["error"]["message"] == "made-up/model is not in Synthetic's model list"
    assert _chat_calls(public) == []


def test_an_embedding_model_on_the_list_is_still_refused(public, client):
    response = client.post(
        "/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "hf:nomic-ai/nomic-embed-text-v1.5"}, json=TEXT)

    assert response.status_code == 400
    assert response.json()["error"]["type"] == "model_not_listed"
    assert _chat_calls(public) == []


def test_the_default_is_allowed_without_a_list_call(public, client):
    public.models_status = 500

    response = client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:small:text"}, json=TEXT)

    assert response.status_code == 200
    assert _list_calls(public) == []


def test_a_failing_list_refuses_a_custom_model(public, client):
    public.models_status = 503

    response = client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, json=TEXT)

    assert response.status_code == 502
    assert response.json()["error"]["type"] == "model_list_unavailable"
    assert _chat_calls(public) == []


@pytest.mark.parametrize("name", ["has space", "x" * 201, "tab\tname"])
def test_a_model_name_that_cannot_be_an_id_is_refused(public, client, name):
    response = client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": name}, json=TEXT)

    assert response.status_code == 400
    assert response.json()["error"]["type"] == "invalid_request_error"
    assert public.requests == []


def test_a_blank_model_name_means_no_choice(public, client):
    response = client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "  "}, json=TEXT)

    assert response.status_code == 200
    assert response.json()["model"] == "syn:small:text"
    assert _list_calls(public) == []


@pytest.mark.parametrize("path", ["/v1/translate", "/v1/translate/file", "/translate"])
def test_a_demo_code_with_a_model_name_is_refused(public, client, path):
    request = FILE if path.endswith("/file") else {"json": TEXT}

    response = client.post(path, headers={"X-Demo-Code": CODE, "X-Model-Name": "syn:large:text"}, **request)

    assert response.status_code == 400
    assert response.json()["error"]["type"] == "model_not_allowed_with_code"
    assert public.requests == []


@pytest.mark.parametrize("mode", ["public", "env-key"])
def test_a_model_name_with_a_preset_and_no_key_is_the_existing_401(server, client, monkeypatch, mode):
    monkeypatch.setenv("PUBLIC_DEMO", "true" if mode == "public" else "false")

    response = client.post(
        "/v1/translate", headers={"X-Model-Preset": "openrouter", "X-Model-Name": "qwen/qwen3.7-flash"}, json=TEXT)

    assert response.status_code == 401
    assert response.json()["error"]["message"] == "Enter your OpenRouter API key."
    assert server.requests == []


@pytest.mark.parametrize("mode", ["public", "env-key"])
def test_a_model_name_with_no_preset_and_no_key_is_a_400_never_ignored(server, client, monkeypatch, mode):
    monkeypatch.setenv("PUBLIC_DEMO", "true" if mode == "public" else "false")

    for path, request in (("/v1/translate", {"json": TEXT}), ("/v1/translate/file", FILE), ("/translate", {"json": TEXT})):
        response = client.post(path, headers={"X-Model-Name": "gpt-5-mini"}, **request)

        assert response.status_code == 400, path
        assert response.json()["error"]["type"] == "invalid_request_error"
    assert server.requests == []


# The cache

def test_a_model_choice_cannot_read_another_models_cached_answer(public, client, monkeypatch):
    monkeypatch.setenv("LLM_CACHE_SIZE", "8")

    default = client.post("/v1/translate", headers=SYNTHETIC, json=TEXT).json()
    chosen = client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, json=TEXT).json()
    chosen_again = client.post(
        "/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, json=TEXT).json()
    default_again = client.post("/v1/translate", headers=SYNTHETIC, json=TEXT).json()

    assert [default["cached"], chosen["cached"], chosen_again["cached"], default_again["cached"]] == [
        False, False, True, True]
    assert [default_again["model"], chosen_again["model"]] == ["syn:small:text", "syn:large:text"]
    assert [c["json"]["model"] for c in _chat_calls(public)] == ["syn:small:text", "syn:large:text"]


# The key never leaks from the list route or the choice

@pytest.mark.parametrize("status", [200, 401, 403, 500])
def test_a_planted_key_never_reaches_logs_errors_or_the_cache_on_the_choice_paths(
    public, client, monkeypatch, caplog, status
):
    monkeypatch.setenv("LOG_LEVEL", "DEBUG")
    monkeypatch.setenv("LLM_CACHE_SIZE", "8")
    caplog.set_level(logging.DEBUG)
    public.models_status = status
    public.models_body = None if status == 200 else {"error": {"message": f"Incorrect API key provided: {KEY}"}}

    responses = [
        client.post("/v1/models", headers=SYNTHETIC),
        client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, json=TEXT),
        client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, json=TEXT),
        client.post("/v1/translate", headers={**SYNTHETIC, "X-Model-Name": "not-listed"}, json=TEXT),
        client.post("/v1/translate/file", headers={**SYNTHETIC, "X-Model-Name": "syn:large:text"}, **FILE),
        client.post("/v1/translate", headers={"X-Demo-Code": CODE, "X-Model-Name": "syn:large:text"}, json=TEXT),
        client.post("/v1/models", headers={"X-Demo-Code": CODE}),
    ]

    for response in responses:
        for secret in (KEY, CODE):
            assert secret not in response.text
            assert secret not in str(response.headers)
    for secret in (KEY, CODE):
        assert secret not in caplog.text
    cache = cache_module._shared_cache
    if cache is not None:
        stored = repr(list(cache._entries.items()))
        assert KEY not in stored and CODE not in stored
    assert any(call["headers"]["authorization"] == f"Bearer {KEY}" for call in _list_calls(public))
