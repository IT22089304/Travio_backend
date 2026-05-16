const OpenAI = require('openai');
const { visionPrompts, visionSchemas, visionSmartPrompt, visionSmartSchema } = require('../prompts/vision');

const MODEL = process.env.OPENAI_VISION_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini';

function client() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

/**
 * Vision analysis via OpenAI (images only — no video in chat vision path).
 */
async function analyzeVisionOpenAI(imageBase64, mimeType, analysisType) {
  if (!mimeType || mimeType.startsWith('video/')) {
    throw new Error('OpenAI vision supports images only. Use Gemini for video, or upload a photo.');
  }

  const prompt = visionPrompts[analysisType];
  const schema = visionSchemas[analysisType];

  const openai = client();
  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: 'system',
        content: [
          'You respond with a single JSON object only — no markdown, no code fences.',
          'Fill every required field from the schema; use empty strings or empty arrays where unknown.',
          `JSON schema shape:\n${JSON.stringify(schema)}`,
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          {
            type: 'image_url',
            image_url: { url: `data:${mimeType};base64,${imageBase64}` },
          },
        ],
      },
    ],
    response_format: { type: 'json_object' },
  });

  const text = completion.choices[0]?.message?.content;
  if (!text) throw new Error('Empty OpenAI vision response');
  return JSON.parse(text);
}

async function analyzeVisionOpenAISmart(imageBase64, mimeType) {
  if (!mimeType || mimeType.startsWith('video/')) {
    throw new Error('OpenAI vision supports images only. Use Gemini for video, or upload a photo.');
  }

  const openai = client();
  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: 'system',
        content: [
          'You respond with a single JSON object only — no markdown, no code fences.',
          'Fill every required field from the schema; use the instructed stubs for sections not listed in included_sections.',
          `JSON schema shape:\n${JSON.stringify(visionSmartSchema)}`,
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: visionSmartPrompt },
          {
            type: 'image_url',
            image_url: { url: `data:${mimeType};base64,${imageBase64}` },
          },
        ],
      },
    ],
    response_format: { type: 'json_object' },
  });

  const text = completion.choices[0]?.message?.content;
  if (!text) throw new Error('Empty OpenAI vision response');
  return JSON.parse(text);
}

module.exports = { analyzeVisionOpenAI, analyzeVisionOpenAISmart };
