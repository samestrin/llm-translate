# HTTP API

The backend's interactive API reference, at `/docs`, lists every route, with request and response schemas and examples; the OpenAPI schema at `/openapi.json` is the machine-readable specification. With the demo compose they are http://localhost:8000/docs and http://localhost:8000/openapi.json. The web app's footer "API" link opens the reference on the backend the app calls.

## Model access for a public demo

`GET /v1/presets` is public and returns `public_demo` plus each preset's `id`, `label`, `speech` flag and default `translate_model` and `review_model` (the demo preset's come from `DEMO_TRANSLATE_MODEL` and `DEMO_REVIEW_MODEL`). It never returns a provider base URL or credential.

All five model-calling routes—`/v1/translate`, `/v1/translate/file`, `/v1/speak` and the deprecated `/translate` and `/speak`—accept either:

- `X-Model-Preset: <preset-id>` with `X-Model-Key: <your-key>` for your own key; or
- `X-Demo-Code: <demo-code>` for a demo code, optionally with `X-Model-Preset: demo`.

Do not send both a key and a demo code. A key without a preset, an unknown preset, or a demo code with another preset is rejected. When `PUBLIC_DEMO=true`, omitting credentials is a 401; when it is false, an omitted credential uses the server's `LLM_*` and `TTS_*` configuration. Provider base URLs always come from the server's presets or `DEMO_GATEWAY_URL`, never from request headers. Credentials are used for the request only and are not stored in the translation cache.

A preset without a speech model returns HTTP 400 with error type `speech_not_available` rather than falling back to another provider. A rejected credential is reported as "The key was rejected by &lt;provider&gt;", a demo code whose budget is spent or that has expired as "This demo code is used up or expired", and an upstream 429 on your own key as "&lt;provider&gt; is rate limiting this key. Try again shortly." A demo code over its per-minute (rpm/tpm) limit is busy, not used up: HTTP 429 (`rate_limit_error`) with "This demo code is busy. Try again in a minute." and a `Retry-After` header (seconds) when the gateway sends one. Upstream response bodies are not exposed to callers.

## Picking a model

With your own key you can choose which model does the translating; a demo code always uses the server's model.

`POST /v1/models` returns the models you may pick from. It takes `X-Model-Preset` and `X-Model-Key`, asks the preset's own model list endpoint (base URL from the server's presets, never from the request; 10 s timeout) and answers `{default, models, note}`: `default` is the preset's default translate model, `models` lists the provider's models with `text` among their output modalities sorted by id with the default first, and `note` is `text output not checked` for providers whose list carries no modality data (OpenAI and Alibaba, whose list is given whole). Omitting the credentials is the usual 401 in the public demo, as above; with `PUBLIC_DEMO=false` and no headers the route answers 400 `invalid_request_error`, and a preset without its key is the usual 401 too. A demo code is refused with 400 `model_not_allowed_with_code`. If the provider's list cannot be had — an error status, the 10 s timeout, or an answer that is not a model list — the route answers 502 `model_list_unavailable`. The key is used for the list call only and is never stored, cached or logged. No demo code is needed, so the route also lets anyone holding a provider key ask your server to call that provider's list endpoint; deployment rate limits are what keep it from becoming an open relay.

`X-Model-Name: <model>` on the two translation routes picks one of those models for the translation; the review pass keeps the preset's review model. The choice is checked before any model is called, and a name without a key is never ignored (with a preset it is the usual 401 "Enter your <Provider> API key.", without one a 400 `invalid_request_error`):

- the model is not on the provider's list: 400 `model_not_listed` with "&lt;model&gt; is not in &lt;Provider&gt;'s model list";
- it comes with a demo code: 400 `model_not_allowed_with_code` ("A demo code uses the server's model; choose a model with your own API key.");
- the list could not be loaded: 502 `model_list_unavailable`, and any model other than the preset's default is refused (the default always needs no list call).

The chosen model is held per visit by the page and never stored; a model choice can never read another model's cached answer.

## What a translation reports

Translation answers carry two new fields beside `model`: `provider`, the preset label the answer came from (for example `Synthetic`; null for a custom `LLM_BASE_URL`), and `elapsed_ms`, the whole milliseconds the server spent on the model calls, review included. The file route reports both in its `report`, beside `model`. A cached answer (`cached: true`) carries no `elapsed_ms`. For a demo code, `model` is the backing model the demo gateway names in its `X-Demo-Model` response header, or the gateway's alias (for example `demo-chat`) when that header is absent; a header value that contains the demo code is never reported.

The page shows these as the result details line under every translation and file translation: `Translated in 28 s · Synthetic · syn:small:text` — one decimal under 10 s, whole seconds above, `under 1 s` below one — and a cached answer reads `from cache · <provider> · <model>` with no time. The page never times a call itself.

## Translate an i18n file in CI

This GitHub Actions job translates `locales/en.json` into Spanish on every push and fails if the API returns an error. It needs a running instance (here the `LLM_TRANSLATE_URL` repository variable) and `jq`, which the runner already has:

```yaml
name: translate-locales
on: push
jobs:
  translate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Translate locales/en.json to Spanish
        env:
          LLM_TRANSLATE_URL: ${{ vars.LLM_TRANSLATE_URL }}
        run: |
          curl --fail-with-body -sS -X POST "$LLM_TRANSLATE_URL/v1/translate/file" \
            -F "file=@locales/en.json" -F "from_lang=English" -F "to_lang=Spanish" \
            | jq -r .content > locales/es.json
      - name: Fail on a malformed file
        run: jq empty locales/es.json
```
