const { GoogleGenAI } = require('@google/genai');
const { itineraryPrompt, itinerarySchema } = require('../prompts/itinerary');
const {
  dualRoutePlannerRules,
  dualRouteResponseSchema,
  buildDualRouteUserMessage,
} = require('../prompts/dualRoute');
const {
  enrichSchedulePlannerRules,
  buildEnrichScheduleUserMessage,
} = require('../prompts/enrichSchedule');
const { adaptPrompt, adaptSchema } = require('../prompts/adapt');
const { visionPrompts, visionSchemas, visionSmartPrompt, visionSmartSchema } = require('../prompts/vision');
const { summaryPrompt } = require('../prompts/summary');
const { formatTripVibesForPrompt } = require('../utils/tripVibes');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const FLASH = 'gemini-2.0-flash';

async function generateItinerary(preferences) {
  const ptLabel =
    { public: 'Public transit', bike: 'Bicycle', car: 'Car', van: 'Van', bus: 'Bus' }[preferences.primaryTransport] ||
    'Public transit'

  const budgetEnteredNote =
    preferences.budgetCurrency === 'LKR' && preferences.budgetEntered != null && preferences.budgetEntered !== ''
      ? ` — entered as Rs. ${preferences.budgetEntered} LKR`
      : ''

  const userMessage = `
Destination: ${preferences.destination}
Start Date: ${preferences.startDate}
End Date: ${preferences.endDate}
Duration: ${preferences.durationDays} days
Total Budget: $${preferences.budget} USD${budgetEnteredNote}
Group Size: ${preferences.groupSize || 1} (${preferences.groupType || 'solo'})
Trip vibes: ${formatTripVibesForPrompt(preferences)}
Interests: ${(preferences.interests || []).join(', ') || 'general sightseeing'}
Dietary Restrictions: ${preferences.dietary || 'none'}
Accessibility Needs: ${preferences.accessibility || 'none'}
Transport Preference: ${preferences.transport || 'mixed'}
Primary transport mode: ${ptLabel}
Additional Notes: ${preferences.notes || 'none'}

Generate a complete day-by-day itinerary as structured JSON.
`.trim();

  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    config: {
      systemInstruction: itineraryPrompt,
      tools: [{ googleSearch: {} }],
      responseMimeType: 'application/json',
      responseSchema: itinerarySchema,
    },
  });

  return JSON.parse(response.text);
}

/**
 * Given a curated stop list + starting anchor + preferences, return two itinerary variants.
 * @param {{ preferences?: Record<string, any>, startingPlace?: string, places?: any[], itineraryShell?: Record<string, any> }} payload
 */
async function generateDualRouteOptions(payload = {}) {
  const userMessage = buildDualRouteUserMessage(payload)

  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    config: {
      systemInstruction: dualRoutePlannerRules,
      tools: [{ googleSearch: {} }],
      responseMimeType: 'application/json',
      responseSchema: dualRouteResponseSchema,
    },
  })

  return JSON.parse(response.text)
}

/**
 * Meals @ restaurants/tea cafes + nightly lodging as real stops — same itinerary schema out.
 */
async function generateEnrichedSchedule(payload = {}) {
  const { preferences = {}, itinerary = {}, startingPlace } = payload
  const userMessage = buildEnrichScheduleUserMessage({
    preferences,
    itinerary,
    startingHint: startingPlace ? String(startingPlace).trim() : '',
  })

  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    config: {
      systemInstruction: enrichSchedulePlannerRules,
      tools: [{ googleSearch: {} }],
      responseMimeType: 'application/json',
      responseSchema: itinerarySchema,
    },
  })

  return JSON.parse(response.text)
}

async function adaptPlan(context) {
  const userMessage = `
Current Location: ${context.lat}, ${context.lng}
Current Time: ${context.currentTime}
Day: ${context.dayNumber} of ${context.totalDays}
Weather: ${context.weatherSummary}
Trigger: ${context.trigger}

Today's remaining schedule:
${JSON.stringify(context.remainingStops, null, 2)}

Full current itinerary:
${JSON.stringify(context.itinerary, null, 2)}

Adapt the plan based on the current situation and return the structured response.
`.trim();

  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    config: {
      systemInstruction: adaptPrompt,
      responseMimeType: 'application/json',
      responseSchema: adaptSchema,
    },
  });

  return JSON.parse(response.text);
}

async function analyzeImage(imageBase64, mimeType, analysisType) {
  const prompt = visionPrompts[analysisType];
  const schema = visionSchemas[analysisType];

  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          { inlineData: { mimeType, data: imageBase64 } },
        ],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: schema,
    },
  });

  return JSON.parse(response.text);
}

async function analyzeImageSmart(imageBase64, mimeType) {
  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [
      {
        role: 'user',
        parts: [{ text: visionSmartPrompt }, { inlineData: { mimeType, data: imageBase64 } }],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: visionSmartSchema,
    },
  });

  return JSON.parse(response.text);
}

async function rankGapActivities(places, userProfile, gapMinutes) {
  const forModel = places.map(({ photo_reference: _ph, ...rest }) => rest);
  const userMessage = `
The traveler has ${gapMinutes} minutes of free time. 
User preferences: ${JSON.stringify(userProfile)}

Nearby places (from Google Places API):
${JSON.stringify(forModel, null, 2)}

Rank these places by suitability for the available gap time. 
Consider: fit within gap duration, match preferences, currently open, walkability.
Return the top 3 suggestions with a brief recommendation for each.
For every suggestion you MUST copy the exact place_id string from the matching entry in the nearby places list (do not invent or omit it).
`.trim();

  const rankSchema = {
    type: 'object',
    properties: {
      gap_duration_minutes: { type: 'number' },
      suggestions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            place_id: { type: 'string' },
            name: { type: 'string' },
            type: { type: 'string' },
            distance_meters: { type: 'number' },
            walk_time_minutes: { type: 'number' },
            rating: { type: 'number' },
            price_level: { type: 'number' },
            description: { type: 'string' },
            why_recommended: { type: 'string' },
            address: { type: 'string' },
          },
          required: ['place_id', 'name', 'type', 'walk_time_minutes', 'description', 'why_recommended'],
        },
      },
    },
    required: ['gap_duration_minutes', 'suggestions'],
  };

  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    config: {
      responseMimeType: 'application/json',
      responseSchema: rankSchema,
    },
  });

  return JSON.parse(response.text);
}

/**
 * @param {unknown[]} eventLog
 * @param {Record<string, any>} itinerary
 * @param {{ data: string, mimeType: string }[]} photos
 * @param {Record<string, unknown> | null | undefined} journalContext — client-provided voice, vision, visited stops
 */
async function generateSummary(eventLog, itinerary, photos, journalContext) {
  const jcText =
    journalContext && typeof journalContext === 'object'
      ? `

Traveler journal context (from Travio app — merge with event log):
${JSON.stringify(journalContext, null, 2)}
`.trim()
      : ''

  const userMessage = `
Trip Details:
Destination: ${itinerary?.destination || journalContext?.tripTitle || 'Unknown'}
Duration: ${itinerary?.duration_days || 0} days

Full Event Log (server):
${JSON.stringify(eventLog, null, 2)}
${jcText ? `\n${jcText}\n` : ''}

${photos && photos.length > 0 ? `Photos attached in order: ${photos.length} image(s) — caption each in photo_captions with matching photo_index (0..${photos.length - 1}).` : ''}

Generate a compelling post-trip journal article as specified in your system instructions.
`.trim();

  const parts = [{ text: userMessage }];

  if (photos && photos.length > 0) {
    photos.forEach((photo, i) => {
      parts.push({ text: `Photo ${i}:` });
      parts.push({ inlineData: { mimeType: photo.mimeType, data: photo.data } });
    });
  }

  const response = await ai.models.generateContent({
    model: FLASH,
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction: summaryPrompt,
    },
  });

  return response.text;
}

/** Plain-text companion replies (not Live) — used when the user types instead of speaking. */
async function atlasCompanionTextChat(history, systemInstructionText) {
  const contents = [];
  for (const row of history) {
    const role = row.role === 'assistant' ? 'model' : 'user';
    contents.push({ role, parts: [{ text: row.text }] });
  }
  const response = await ai.models.generateContent({
    model: FLASH,
    contents,
    config: {
      systemInstruction: { parts: [{ text: systemInstructionText }] },
    },
  });
  return (response.text || '').trim();
}

module.exports = {
  generateItinerary,
  generateDualRouteOptions,
  generateEnrichedSchedule,
  adaptPlan,
  analyzeImage,
  analyzeImageSmart,
  rankGapActivities,
  generateSummary,
  atlasCompanionTextChat,
  ai,
};
