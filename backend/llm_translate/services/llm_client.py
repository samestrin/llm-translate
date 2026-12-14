"""
One client for any OpenAI-compatible chat completions endpoint.

It has two tiers: `translate` (a fast model) and `review` (a reasoning model).
Base URL, key, models, timeout and concurrency come from `LLMSettings`.
"""
import asyncio
from contextlib import asynccontextmanager
from typing import AsyncIterator, Dict, List, Optional

import httpx
from pydantic import BaseModel, Field, StrictStr, ValidationError

from llm_translate.services.model_errors import (
    DEMO_CODE_BUSY,
    DEMO_CODE_USED_UP,
    demo_budget_exceeded,
    key_rejected,
    rate_limited,
    retry_after_seconds,
)
from llm_translate.services.presets import DEMO_PRESET
from llm_translate.utils.config import LLMSettings, load_llm_settings
from llm_translate.utils.exceptions import TranslationError, ErrorType
from llm_translate.utils.logging import setup_logger

TIERS = ("translate", "review")

_shared_client: Optional["LLMClient"] = None


class Usage(BaseModel):
    """Tokens a model call spent, as the endpoint reported them."""
    prompt_tokens: int = Field(0, ge=0)
    completion_tokens: int = Field(0, ge=0)
    total_tokens: int = Field(0, ge=0)

    def __add__(self, other: "Usage") -> "Usage":
        return Usage(
            prompt_tokens=self.prompt_tokens + other.prompt_tokens,
            completion_tokens=self.completion_tokens + other.completion_tokens,
            total_tokens=self.total_tokens + other.total_tokens,
        )


class ChatResult(BaseModel):
    """One model answer: its content, the model that wrote it and the tokens it spent."""
    content: str
    model: str
    usage: Usage


class _Message(BaseModel):
    content: StrictStr


class _Choice(BaseModel):
    message: _Message


class _Completion(BaseModel):
    """The part of an OpenAI chat completion body the client reads."""
    choices: List[_Choice] = Field(min_length=1)
    model: Optional[StrictStr] = None
    usage: Optional[Usage] = None


class LLMClient:
    """
    Async client for `POST {base_url}/chat/completions`.
    """

    def __init__(self, settings: LLMSettings, http_client: Optional[httpx.AsyncClient] = None):
        """
        Initialize the client.

        Args:
            settings (LLMSettings): Endpoint, key, models, timeout and concurrency.
            http_client (httpx.AsyncClient, optional): Client to send requests with.
                The caller owns it. Defaults to a new client per request.
        """
        self.settings = settings
        self._http_client = http_client
        self._semaphore = asyncio.Semaphore(settings.max_concurrency)
        self.logger = setup_logger("llm_translate.LLMClient")

    def model_for(self, tier: str) -> str:
        """
        Return the model name for a tier.

        Raises:
            ValueError: If the tier is not `translate` or `review`.
        """
        if tier == "translate":
            return self.settings.translate_model
        if tier == "review":
            return self.settings.review_model
        raise ValueError(f"Unknown model tier {tier!r}; expected one of {', '.join(TIERS)}")

    @asynccontextmanager
    async def _client(self) -> AsyncIterator[httpx.AsyncClient]:
        if self._http_client is not None:
            yield self._http_client
        else:
            async with httpx.AsyncClient() as client:
                yield client

    def _headers(self) -> Dict[str, str]:
        headers = {"Content-Type": "application/json", **self.settings.extra_headers}
        if self.settings.api_key:
            headers["Authorization"] = f"Bearer {self.settings.api_key}"
        return headers

    async def chat(self, messages: List[Dict[str, str]], tier: str = "translate", temperature: float = 0.3) -> str:
        """
        Send a chat completion and return the first choice's message content.

        Same arguments and errors as `complete`.

        Returns:
            str: The message content, as the model sent it.
        """
        return (await self.complete(messages, tier=tier, temperature=temperature)).content

    async def complete(
        self, messages: List[Dict[str, str]], tier: str = "translate", temperature: float = 0.3
    ) -> ChatResult:
        """
        Send a chat completion and return the first choice's content, the model and the usage.

        The model is the demo gateway's `X-Demo-Model` for a demo code, else the one the
        endpoint names in its answer, else the one asked for.
        Usage is zero when the endpoint reports none.

        Args:
            messages (List[Dict[str, str]]): OpenAI-style chat messages.
            tier (str, optional): `translate` or `review`. Defaults to `translate`.
            temperature (float, optional): Sampling temperature. Defaults to 0.3.

        Returns:
            ChatResult: The answer.

        Raises:
            ValueError: If the tier is unknown.
            TranslationError: If the call fails or the answer does not match the completion schema.
        """
        model = self.model_for(tier)
        url = f"{self.settings.base_url.rstrip('/')}/chat/completions"
        payload = {"model": model, "messages": messages, "temperature": temperature}

        async with self._semaphore:
            self.logger.debug(f"Calling {tier} model {model} at {self.settings.base_url}")
            try:
                async with self._client() as client:
                    response = await client.post(
                        url, headers=self._headers(), json=payload, timeout=self.settings.timeout
                    )
            except httpx.TimeoutException as e:
                self.logger.error(f"Model endpoint timed out after {self.settings.timeout}s: {e}")
                raise TranslationError(
                    message=f"The model endpoint did not answer within {self.settings.timeout:g} seconds.",
                    error_type=ErrorType.TIMEOUT,
                    status_code=504,
                    original_exception=e
                ) from e
            except httpx.RequestError as e:
                self.logger.error(f"Model endpoint connection error: {e}")
                raise TranslationError(
                    message="Failed to connect to the model endpoint. Please check LLM_BASE_URL.",
                    error_type=ErrorType.CONNECTION,
                    status_code=503,
                    original_exception=e
                ) from e

        if response.status_code != 200:
            raise self._status_error(response)
        return self._result(response, model)

    def _status_error(self, response: httpx.Response) -> TranslationError:
        status = response.status_code
        # Status only: the upstream body can echo part of the key, so it is never logged or shown.
        self.logger.error(f"Model endpoint returned HTTP {status}")
        demo = self.settings.preset == DEMO_PRESET
        provider = self.settings.provider_label or "the model provider"
        if status in (401, 403):
            if demo:
                return TranslationError(
                    message=DEMO_CODE_USED_UP,
                    error_type=ErrorType.AUTHENTICATION,
                    status_code=401
                )
            if not self.settings.api_key:
                return TranslationError(
                    message="No model API key is set, and the model endpoint requires one. "
                            "Set LLM_API_KEY (in the .env file next to docker-compose.yml, or in backend/.env) "
                            "and restart the backend.",
                    error_type=ErrorType.AUTHENTICATION,
                    status_code=401
                )
            return TranslationError(
                message=key_rejected(provider),
                error_type=ErrorType.AUTHENTICATION,
                status_code=401
            )
        if status == 429:
            # litellm answers 429 for a spent budget and for an rpm/tpm limit alike;
            # only its budget markers tell them apart (the body is never shown or logged).
            if demo and not demo_budget_exceeded(response):
                return TranslationError(
                    message=DEMO_CODE_BUSY,
                    error_type=ErrorType.RATE_LIMIT,
                    status_code=429,
                    retry_after=retry_after_seconds(response)
                )
            return TranslationError(
                message=DEMO_CODE_USED_UP if demo else rate_limited(provider),
                error_type=ErrorType.RATE_LIMIT,
                status_code=429,
                retry_after=retry_after_seconds(response)
            )
        if status == 400:
            return TranslationError(
                message="Invalid request to the model endpoint. Please check your parameters.",
                error_type=ErrorType.BAD_REQUEST,
                status_code=400
            )
        return TranslationError(
            message=f"Model endpoint error (HTTP {status}). Please try again later.",
            error_type=ErrorType.API_ERROR,
            status_code=500
        )

    def _result(self, response: httpx.Response, requested_model: str) -> ChatResult:
        try:
            completion = _Completion.model_validate(response.json())
        except (ValueError, ValidationError) as e:
            self.logger.error("Unexpected response format from model endpoint")
            # No original_exception: pydantic's text echoes the input values, which can hold the key.
            raise TranslationError(
                message="Unexpected response format from the model endpoint.",
                error_type=ErrorType.API_ERROR,
                status_code=500,
            ) from e
        return ChatResult(
            content=completion.choices[0].message.content,
            model=self._demo_model(response) or completion.model or requested_model,
            usage=completion.usage or Usage(),
        )

    def _demo_model(self, response: httpx.Response) -> Optional[str]:
        """
        The demo gateway's backing model from its `X-Demo-Model` header, or None.

        The gateway rewrites the answer's `model` to the alias it was asked for, so
        the header is the only place the real model is named. It is read only for a
        demo code, and a value that holds the code is dropped, never reported.
        """
        if self.settings.preset != DEMO_PRESET:
            return None
        value = response.headers.get("X-Demo-Model", "").strip()
        if not value or (self.settings.api_key and self.settings.api_key in value):
            return None
        return value

def get_llm_client(settings: Optional[LLMSettings] = None) -> "LLMClient":
    """
    Return the app-wide client for the current environment, or a client of its own for `settings`.

    The app-wide client is reused while the settings stay the same, so
    `LLM_MAX_CONCURRENCY` caps every request the app makes, not one call. A
    request's own settings (a preset and the visitor's key) get a new client
    that lives for that request only, so the key is never kept.

    Raises:
        ValueError: If the environment holds an invalid setting.
    """
    global _shared_client
    if settings is not None:
        return LLMClient(settings)
    settings = load_llm_settings()
    if _shared_client is None or _shared_client.settings != settings:
        _shared_client = LLMClient(settings)
    return _shared_client
