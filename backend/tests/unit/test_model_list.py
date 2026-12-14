"""
Which entries of a provider's model list can translate: models that output text.
"""
from llm_translate.services.model_list import UNCHECKED_NOTE, text_models
from tests.integration.test_model_choice import OPENAI_MODELS, OPENROUTER_MODELS, SYNTHETIC_MODELS


def test_synthetic_keeps_text_and_text_plus_image_models_and_drops_embeddings():
    ids, note = text_models(SYNTHETIC_MODELS)

    assert ids == ["syn:large:vision", "syn:small:text", "syn:large:text"]
    assert note is None


def test_openrouter_reads_modalities_under_architecture():
    ids, note = text_models(OPENROUTER_MODELS)

    assert ids == ["qwen/qwen3.7-flash", "google/gemini-image"]
    assert note is None


def test_a_list_with_no_modality_data_is_kept_whole_with_the_note():
    ids, note = text_models(OPENAI_MODELS)

    assert ids == ["text-embedding-3-small", "gpt-5-nano", "gpt-5-mini"]
    assert note == UNCHECKED_NOTE == "text output not checked"


def test_once_any_entry_has_modality_data_an_entry_without_it_is_dropped():
    ids, _ = text_models([{"id": "a", "output_modalities": ["text"]}, {"id": "b"}])

    assert ids == ["a"]


def test_entries_without_a_string_id_and_repeats_are_skipped():
    ids, _ = text_models([{"id": "a"}, {"id": 5}, "junk", {"name": "x"}, {"id": "a"}, {"id": ""}])

    assert ids == ["a"]


def test_malformed_modality_fields_count_as_not_text():
    entries = [
        {"id": "a", "output_modalities": "text"},
        {"id": "b", "architecture": "text"},
        {"id": "c", "architecture": {"output_modalities": None}},
        {"id": "d", "output_modalities": ["text"]},
    ]

    assert text_models(entries) == (["d"], None)
