/**
 * Shared LLM routing: client choice + server key presence + Gemini auth-error fallback.
 */

function geminiApiKeyConfigured() {
  return Boolean(process.env.GEMINI_API_KEY && String(process.env.GEMINI_API_KEY).trim());
}

function openaiApiKeyConfigured() {
  return Boolean(process.env.OPENAI_API_KEY && String(process.env.OPENAI_API_KEY).trim());
}

/** Normalize body.provider / raw header-style value to 'gemini' | 'openai'. */
function normalizeClientProviderChoice(raw) {
  const s = String(raw ?? 'openai').toLowerCase().trim();
  return s === 'gemini' ? 'gemini' : 'openai';
}

/**
 * Effective provider for plan/adapt/vision: use Gemini only when the client asks for it
 * and a Gemini API key is configured. Otherwise OpenAI.
 */
function resolveEffectiveProvider(bodyOrRaw) {
  const raw =
    bodyOrRaw && typeof bodyOrRaw === 'object' && !Array.isArray(bodyOrRaw)
      ? bodyOrRaw.provider
      : bodyOrRaw;
  const choice = normalizeClientProviderChoice(raw);
  if (choice === 'gemini' && geminiApiKeyConfigured()) return 'gemini';
  return 'openai';
}

/**
 * True when Google Generative Language API rejected the configured key
 * (invalid, revoked, or wrong project restrictions).
 */
function isGeminiInvalidApiKeyError(err) {
  const m = String(err?.message ?? err ?? '');
  return (
    m.includes('API_KEY_INVALID') ||
    m.includes('API key not valid') ||
    /invalid api key/i.test(m)
  );
}

/**
 * Run Gemini when `provider === 'gemini'`, else OpenAI. If Google rejects the configured
 * Gemini key, fall back to OpenAI when `OPENAI_API_KEY` is set.
 * @param {'gemini'|'openai'} provider
 * @param {{ runGemini: () => Promise<any>, runOpenai: () => Promise<any> }} runners
 */
async function withGeminiOrOpenAi(provider, { runGemini, runOpenai }) {
  if (provider === 'openai') {
    if (!openaiApiKeyConfigured()) {
      const e = new Error('OPENAI_API_KEY is not configured on the server');
      e.httpStatus = 400;
      throw e;
    }
    return runOpenai();
  }
  try {
    return await runGemini();
  } catch (err) {
    if (isGeminiInvalidApiKeyError(err) && openaiApiKeyConfigured()) {
      console.warn('[llm] Gemini API key rejected by Google; falling back to OpenAI');
      return runOpenai();
    }
    throw err;
  }
}

module.exports = {
  geminiApiKeyConfigured,
  openaiApiKeyConfigured,
  normalizeClientProviderChoice,
  resolveEffectiveProvider,
  isGeminiInvalidApiKeyError,
  withGeminiOrOpenAi,
};
