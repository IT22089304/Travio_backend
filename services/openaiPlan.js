const OpenAI = require('openai');
const { itineraryPrompt } = require('../prompts/itinerary');
const { adaptPrompt } = require('../prompts/adapt');
const { dualRoutePlannerRules, buildDualRouteUserMessage } = require('../prompts/dualRoute');
const {
  enrichSchedulePlannerRules,
  buildEnrichScheduleUserMessage,
} = require('../prompts/enrichSchedule');
const { formatTripVibesForPrompt } = require('../utils/tripVibes');

const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

function client() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

function buildItineraryUserMessage(preferences) {
  const ptLabel =
    { public: 'Public transit', bike: 'Bicycle', car: 'Car', van: 'Van', bus: 'Bus' }[preferences.primaryTransport] ||
    'Public transit'

  const budgetEnteredNote =
    preferences.budgetCurrency === 'LKR' && preferences.budgetEntered != null && preferences.budgetEntered !== ''
      ? ` — entered as Rs. ${preferences.budgetEntered} LKR`
      : ''

  return `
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

Generate a complete day-by-day itinerary as structured JSON matching this shape:
- destination (string), duration_days (number), estimated_total_cost_usd (number)
- budget_breakdown: accommodation_usd, food_usd, attractions_usd, transport_usd, misc_usd (numbers)
  → All buckets must reflect real allocations: sleeps & hotels in accommodation; meals/cafés in food; tickets & excursions in attractions; drive/taxi/train costs (aligned with segments) in transport; souvenirs/tips/misc in misc. Sum should align with estimated_total_cost_usd within ~15%.
- days[]: each day has day, date, theme, estimated_cost_usd, stops[], travel_segments[]
- each stop: id (day{N}_stop{M}), name, type, address, lat, lng, arrival_time, departure_time, duration_minutes, estimated_cost_usd, description, tips, category, must_visit (boolean)
- travel_segments: from_stop_id, to_stop_id, mode, duration_minutes, estimated_cost_usd, notes (optional)
- packing_tips (string array), best_time_notes (string), warnings (string array)
`.trim();
}

async function generateItinerary(preferences) {
  const openai = client();
  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      { role: 'system', content: `${itineraryPrompt}\nRespond with JSON only — no markdown fences.` },
      { role: 'user', content: buildItineraryUserMessage(preferences) },
    ],
    response_format: { type: 'json_object' },
  });
  const text = completion.choices[0]?.message?.content;
  if (!text) throw new Error('Empty OpenAI response');
  return JSON.parse(text);
}

function buildAdaptUserMessage(context) {
  return `
Current Location: ${context.lat}, ${context.lng}
Current Time: ${context.currentTime}
Day: ${context.dayNumber} of ${context.totalDays}
Weather: ${context.weatherSummary}
Trigger: ${context.trigger}

Today's remaining schedule:
${JSON.stringify(context.remainingStops, null, 2)}

Full current itinerary:
${JSON.stringify(context.itinerary, null, 2)}

Adapt the plan based on the current situation and return structured JSON with:
message (string), trigger_type (string), changes[] (each with type, action, reason; optional stop_name, replacement_name, new_time),
updated_days[] full revised schedule for affected days only — same shape as itinerary days (day, date, theme, estimated_cost_usd, stops[], travel_segments[]).
`.trim();
}

async function adaptPlan(context) {
  const openai = client();
  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      { role: 'system', content: `${adaptPrompt}\nRespond with JSON only — no markdown fences.` },
      { role: 'user', content: buildAdaptUserMessage(context) },
    ],
    response_format: { type: 'json_object' },
  });
  const text = completion.choices[0]?.message?.content;
  if (!text) throw new Error('Empty OpenAI response');
  return JSON.parse(text);
}

/**
 * Same shape as Gemini dual-route: { routing_summary, option_a_title?, option_b_title?, option_a, option_b }
 * @param {{ preferences?: Record<string, any>, startingPlace?: string, places?: any[], itineraryShell?: Record<string, any> }} payload
 */
async function generateDualRouteOptions(payload = {}) {
  const openai = client();
  const inner = buildDualRouteUserMessage(payload);
  const userMessage =
    `${inner}

Return ONE JSON object (no prose, no markdown) with keys:
routing_summary (string),
option_a_title (string),
option_b_title (string),
option_a (complete itinerary: destination, duration_days, estimated_total_cost_usd, budget_breakdown object, days[] with stops + travel_segments, optional packing_tips array, optional best_time_notes string, optional warnings array),
option_b (same full itinerary shape).

Each day's stops must include: id, name, type, lat, lng, arrival_time, departure_time, duration_minutes, estimated_cost_usd, description, tips, category, must_visit.
Each day's travel_segments: from_stop_id, to_stop_id, mode, duration_minutes, estimated_cost_usd.`.trim();

  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: 'system',
        content: `${dualRoutePlannerRules}\nRespond with JSON only — no markdown fences.`,
      },
      { role: 'user', content: userMessage },
    ],
    response_format: { type: 'json_object' },
  });
  const text = completion.choices[0]?.message?.content;
  if (!text) throw new Error('Empty OpenAI response');
  return JSON.parse(text);
}

/**
 * @param {{ preferences?: Record<string, any>, itinerary?: Record<string, any>, startingPlace?: string }} payload
 */
async function generateEnrichedSchedule(payload = {}) {
  const openai = client();
  const inner = buildEnrichScheduleUserMessage({
    preferences: payload.preferences || {},
    itinerary: payload.itinerary || {},
    startingHint: payload.startingPlace ? String(payload.startingPlace).trim() : '',
  });
  const userMessage =
    `${inner}

Return ONE itinerary JSON object (no markdown) with the SAME top-level shape as Atlas outputs: destination, duration_days, estimated_total_cost_usd, budget_breakdown, days[]{ day, date, theme, estimated_cost_usd, stops[], travel_segments[] }, plus optional packing_tips, best_time_notes, warnings.
Each stop: id day{N}_stop{M}, name, type, address, lat, lng, arrival_time, departure_time, duration_minutes, estimated_cost_usd, description, tips, category, must_visit`.trim();

  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: 'system',
        content: `${enrichSchedulePlannerRules}\nRespond with JSON only — no markdown fences.`,
      },
      { role: 'user', content: userMessage },
    ],
    response_format: { type: 'json_object' },
  });
  const text = completion.choices[0]?.message?.content;
  if (!text) throw new Error('Empty OpenAI response');
  return JSON.parse(text);
}

module.exports = {
  generateItinerary,
  adaptPlan,
  generateDualRouteOptions,
  generateEnrichedSchedule,
};
