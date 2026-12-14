"""
A provider's model list, and the visitor's model choice checked against it.

The server asks `<preset base URL>/models` with the visitor's key (the base URL comes
from `presets.json`, never the request) and keeps the models that output text. The key
is used for that one call: it is never stored, cached, logged or put in an error.
"""
from dataclasses import dataclass, replace
from typing import Any, List, Optional, Tuple

import httpx

from llm_translate.services.presets import ModelAccess
from llm_translate.utils.exceptions import ErrorType, TranslationError
from llm_translate.utils.logging import setup_logger

LIST_TIMEOUT = 10.0
UNCHECKED_NOTE = "text output not checked"

logger = setup_logger("llm_translate.model_list")


@dataclass(frozen=True)
class ModelList:
    """The preset's default translate model, the listed text models (default first), and a note."""
    default: str
    models: List[str]
    note: Optional[str]


def _output_modalities(entry: dict) -> Optional[Any]:
    """Synthetic names them at the top level, OpenRouter under `architecture`; None when absent."""
    if "output_modalities" in entry:
        return entry["output_modalities"]
    architecture = entry.get("architecture")
    return architecture.get("output_modalities") if isinstance(architecture, dict) else None


def text_models(entries: List[Any]) -> Tuple[List[str], Optional[str]]:
    """
    The ids of the entries that can translate, in list order, and a note.

    When any entry carries output modalities (Synthetic, OpenRouter), only entries
    with `text` among them are kept. A list with none (OpenAI, Alibaba) is kept
    whole, with the note `text output not checked`.
    """
    entries = [e for e in entries if isinstance(e, dict) and isinstance(e.get("id"), str) and e["id"]]
    checked = any(_output_modalities(e) is not None for e in entries)
    ids: List[str] = []
    for entry in entries:
        modalities = _output_modalities(entry)
        if checked and not (isinstance(modalities, list) and "text" in modalities):
            continue
        if entry["id"] not in ids:
            ids.append(entry["id"])
    return ids, None if checked else UNCHECKED_NOTE


def _unavailable(label: str) -> TranslationError:
    return TranslationError(
        message=f"Could not get {label}'s model list.",
        error_type=ErrorType.MODEL_LIST_UNAVAILABLE, status_code=502,
    )


async def fetch_model_list(access: ModelAccess) -> ModelList:
    """
    Ask the preset's list endpoint for its models, with a 10 s timeout.

    Returns the text models sorted by id with the preset's default translate model
    first, when the provider lists it (it is never added when it does not).

    Raises:
        TranslationError: 502 `model_list_unavailable` when the call fails, times out,
            or answers anything but a JSON `{"data": [...]}`. No message or log line
            carries the key or the provider's answer.
    """
    preset = access.preset
    try:
        async with httpx.AsyncClient(timeout=LIST_TIMEOUT) as client:
            response = await client.get(
                f"{preset.base_url.rstrip('/')}/models", headers={"Authorization": f"Bearer {access.api_key}"})
    except httpx.HTTPError as e:
        logger.error(f"Model list for {preset.id} failed: {type(e).__name__}")
        raise _unavailable(preset.label) from None
    if response.status_code != 200:
        logger.error(f"Model list for {preset.id} answered {response.status_code}")
        raise _unavailable(preset.label)
    try:
        data = response.json()["data"]
    except (ValueError, TypeError, KeyError):
        data = None
    if not isinstance(data, list):
        logger.error(f"Model list for {preset.id} was not a list of models")
        raise _unavailable(preset.label)
    ids, note = text_models(data)
    default = preset.translate_model
    ordered = sorted(ids, key=lambda model: (model != default, model))
    return ModelList(default=default, models=ordered, note=note)


async def choose_model(access: ModelAccess, model_name: Optional[str]) -> ModelAccess:
    """
    Apply the visitor's `X-Model-Name` to the translate model; the review model stays the preset's.

    The preset's default is allowed without a list call. Any other model must be on the
    provider's text-model list, which is asked for again on every request.

    Raises:
        TranslationError: 400 `model_not_listed` for a model not on the list; 502
            `model_list_unavailable` when the list cannot be had (the custom model is refused).
    """
    model_name = model_name.strip() if model_name else None
    if not model_name or model_name == access.preset.translate_model:
        return access
    listed = await fetch_model_list(access)
    if model_name not in listed.models:
        raise TranslationError(
            message=f"{model_name} is not in {access.preset.label}'s model list",
            error_type=ErrorType.MODEL_NOT_LISTED, status_code=400,
        )
    return replace(access, preset=replace(access.preset, translate_model=model_name))
