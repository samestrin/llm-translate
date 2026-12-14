import axios from 'axios';
import { accessHeaders, assertModelCredential, credentialHeaders } from './modelAccess';

/**
 * The page's only HTTP client: hand-written calls to the backend's `/v1` routes, and `GET /`
 * for the service-reachable indicator.
 * `api.contract.test.js` checks every call against the backend's OpenAPI paths.
 */

// Calls that ask no model: the presets list.
export const DEFAULT_TIMEOUT_MS = 15000; // 15 seconds
// The health check only says whether the backend answers; it calls no model.
export const HEALTH_TIMEOUT_MS = 5000;
// Every model call (text, file, review and speech). A visitor's own provider can be slow:
// Synthetic's GLM-5.3-Flash took 16.9 s for a 141-character title (EST-7600), and whole-document,
// file and review calls make many model calls in one request.
export const LONG_TIMEOUT_MS = 300000; // 5 minutes

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

/**
 * The backend's interactive API reference (its `/docs` route) under an API base URL:
 * `/api/docs` on the review host, `http://localhost:8000/docs` with the demo compose.
 */
export const apiDocsUrl = (base = API_BASE_URL) => `${base.replace(/\/+$/, '')}/docs`;

// No Content-Type default: axios sends JSON for objects and multipart for FormData.
export const http = axios.create({
  baseURL: API_BASE_URL,
  timeout: DEFAULT_TIMEOUT_MS,
});

// Shown instead of axios's own messages, which name a raw status ("Request failed with status code 502").
const UNREACHABLE = 'Could not reach the translation service. Check that the backend is running, then try again.';
const TIMED_OUT = 'The translation service took too long to answer. Try again.';
const NO_DETAILS = 'The translation service had a problem and sent no details. Try again.';

/**
 * Format error response for consistent error handling
 * @param {Error} error - The error object from axios
 * @returns {Error} - An error whose message a visitor can read, with `status`, `type` and `data`
 */
const formatError = (error) => {
  // `/v1` errors are `{"error": {"type", "message", ...}}`; a request-validation 422 is `{"detail": [{"msg"}]}`
  const data = error.response?.data;
  const detail = Array.isArray(data?.detail) ? data.detail.map((d) => d.msg).filter(Boolean).join('; ') : data?.detail;
  let fallback = NO_DETAILS;
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') fallback = TIMED_OUT;
  else if (!error.response) fallback = UNREACHABLE;
  const formattedError = new Error(
    data?.error?.message ||
    (typeof detail === 'string' && detail) ||
    fallback
  );

  // Add additional properties for debugging
  formattedError.status = error.response?.status;
  formattedError.statusText = error.response?.statusText;
  formattedError.type = data?.error?.type;
  formattedError.data = error.response?.data;
  formattedError.originalError = error;

  return formattedError;
};

// The backend's 401 when LLM_API_KEY is empty (`llm_client.py`); a wrong key has another message.
const NO_MODEL_KEY = /^No model API key is set/;
// The server's refusals of a chosen model (`X-Model-Name`), before any model call.
const MODEL_REFUSALS = new Set(['model_not_listed', 'model_not_allowed_with_code', 'model_list_unavailable']);

/**
 * What the page shows for a failed call.
 * @param {Error} error - An error from this client
 * @returns {{title: string, message: string, segmentErrors: Array}}
 */
export const describeError = (error) => {
  const message = error?.message || 'Something went wrong. Try again.';
  if (error?.type === 'missing_credentials') {
    return { title: 'Key or demo code needed', message, segmentErrors: [] };
  }
  if (MODEL_REFUSALS.has(error?.type)) {
    return { title: 'Model not available', message, segmentErrors: [] };
  }
  const noKey = error?.type === 'authentication_error' && NO_MODEL_KEY.test(message);
  return {
    title: noKey ? 'No model key set' : 'Translation failed',
    message,
    segmentErrors: error?.data?.error?.segment_errors || [],
  };
};

// The credential headers must not survive on an error object: the page logs caught
// errors, and an axios config carries the headers the request was sent with.
const CREDENTIAL_HEADERS = ['X-Model-Preset', 'X-Model-Key', 'X-Demo-Code'];
const scrubCredentialHeaders = (headers) => {
  if (!headers) return;
  for (const name of CREDENTIAL_HEADERS) {
    if (typeof headers.delete === 'function') headers.delete(name);
    else {
      delete headers[name];
      delete headers[name.toLowerCase()];
    }
  }
};

// No automatic retry: a retried POST spends the tokens again. The page offers "Try again" instead.
http.interceptors.response.use(
  (response) => response,
  async (error) => {
    scrubCredentialHeaders(error.config?.headers);
    scrubCredentialHeaders(error.response?.config?.headers);
    // `/v1/speak` asks for a Blob, so its JSON error body arrives as one too.
    const blob = error.response?.data;
    if (typeof Blob !== 'undefined' && blob instanceof Blob) {
      try {
        error.response.data = JSON.parse(await blob.text());
      } catch {
        // not JSON: keep the generic message
      }
    }
    return Promise.reject(formatError(error));
  }
);

/**
 * POST /v1/translate
 * @param {Object} request
 * @param {string} request.text - The text to translate
 * @param {string} request.fromLang - The source language, or "Auto-detect"
 * @param {string} request.toLang - The target language
 * @param {Array} [request.glossary] - Glossary entries (`source_term`, `target_term`, `note`, `do_not_translate`)
 * @param {Object} [request.styleGuide] - Style guide (`tone`, `formality`, `audience`, `notes`)
 * @param {boolean} [request.review] - Ask for a review (`review=on`)
 * @returns {Promise<Object>} - `translation`, `from_lang`, `to_lang`, `model`, `usage`, `glossary_misses`, `cached`,
 *   and `review` (flags, models and tokens per step) when asked
 */
const translateText = async ({ text, fromLang, toLang, glossary, styleGuide, review = false }) => {
  assertModelCredential();
  const body = { text, from_lang: fromLang, to_lang: toLang };
  if (glossary?.length) body.glossary = glossary;
  if (styleGuide) body.style_guide = styleGuide;
  if (review) body.review = 'on';

  const response = await http.post('/v1/translate', body, { timeout: LONG_TIMEOUT_MS, headers: accessHeaders() });
  return response.data;
};

/**
 * POST /v1/translate/file
 * @param {Object} request
 * @param {File} request.file - JSON, YAML, PO, Markdown, HTML or SRT; the extension names the format
 * @param {string} request.fromLang - The source language, or "Auto-detect"
 * @param {string} request.toLang - The target language
 * @param {boolean} [request.review] - Ask for a review (`review=on`)
 * @returns {Promise<Object>} - `content`, `format`, `from_lang`, `to_lang`, `report` (with `review` when asked)
 */
const translateFile = async ({ file, fromLang, toLang, review = false }) => {
  assertModelCredential();
  const form = new FormData();
  form.append('file', file);
  form.append('from_lang', fromLang);
  form.append('to_lang', toLang);
  if (review) form.append('review', 'on');

  const response = await http.post('/v1/translate/file', form, { timeout: LONG_TIMEOUT_MS, headers: accessHeaders() });
  return response.data;
};

/**
 * POST /v1/speak
 * @param {Object} request
 * @param {string} request.text - The text to convert to speech
 * @param {string} request.lang - The language of the text (full name, e.g. "Spanish")
 * @param {string} [request.responseFormat] - The audio format (default "mp3")
 * @returns {Promise<Blob>} - The audio
 */
const speak = async ({ text, lang, responseFormat = 'mp3' }) => {
  assertModelCredential();
  const response = await http.post(
    '/v1/speak',
    { text, lang, response_format: responseFormat },
    // The credential only: a chosen model is a text model, not a voice.
    { responseType: 'blob', timeout: LONG_TIMEOUT_MS, headers: credentialHeaders() }
  );
  return response.data;
};

/**
 * GET / -- the backend's health check, behind the page's service-reachable indicator
 * @returns {Promise<Object>} - `{"message": "llm-translate is running"}`
 */
const health = async () => {
  const response = await http.get('/', { timeout: HEALTH_TIMEOUT_MS });
  return response.data;
};

/**
 * GET /v1/presets -- the presets the page may offer and whether this server is a public
 * demo. Needs no credential and carries none: the body has no base URL or key.
 * @returns {Promise<Object>} - `{public_demo, presets: [{id, label, speech}]}`
 */
const presets = async () => {
  const response = await http.get('/v1/presets');
  return response.data;
};

/**
 * POST /v1/models -- the selected preset's text models, for the model picker. Carries the
 * preset and key in headers (never `X-Model-Name`); the server asks the provider, so the
 * key never leaves our path. A failed list is 502 `model_list_unavailable`.
 * @returns {Promise<Object>} - `{default, models: [{id}], note}`, the default first
 */
const models = async () => {
  const response = await http.post('/v1/models', null, { headers: credentialHeaders() });
  return response.data;
};

export default { translateText, translateFile, speak, health, presets, models };
