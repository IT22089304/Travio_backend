const { itineraryPrompt, itinerarySchema } = require('./itinerary');
const { formatTripVibesForPrompt } = require('../utils/tripVibes');

/** System text layered with the base itinerary rules. */
const dualRoutePlannerRules = `
You are producing TWO complete alternative itineraries (option_a and option_b) after the traveler already picked their place list.

Route optimization expectations:
- The traveler identifies a FIXED starting location (hotel, airport, neighborhood, landmark, or city district). ALL daily routing should presume trips begin/end around that spine when realistic.
- Minimize needless long-distance criss-cross versus simply shuffling sightseeing order: offer two DIFFERENT high-quality sequencing strategies that both reasonably reduce backtracking vs a random shuffle (examples: clockwise loop vs hub-and-spoke, north-to-south sweep vs clustered days).
- Every user-listed place MUST appear exactly once somewhere across the itinerary (unless impossible — if truly impossible for timing/transport, omit only with a crisp explanation inside routing_summary and replace with the closest feasible alternative explicitly named).

Structure & schedule:
- Respect the user's duration in days exactly (same duration_days).
- Maintain total estimated cost reasonably within stated budget preferences.
- For each option: **budget_breakdown** must meaningfully populate all five categories (stay, meals, activities, hops/transport reflecting travel_segments fares, miscellaneous) — do not bury most spending in food alone.
- Place breakfast, lunch, and dinner explicitly as stops with type "meal" where appropriate — not only attraction-type stops — with realistic arrival/departure times.
- Populate travel_segments daily with realistic inferred legs between successive stops including mode compatible with user's transport preference.
- Keep coherent stop IDs formatted as day{N}_stop{M}.

Output fields:
- routing_summary: concise comparison of A vs B and why distances / flow differ.
- option_a_title / option_b_title: very short nicknames shown in the UI.

${itineraryPrompt}
`.trim();

function buildDualRouteUserMessage({ preferences = {}, startingPlace, places = [], itineraryShell = {} }) {
  const ptLabel =
    { public: 'Public transit', bike: 'Bicycle', car: 'Car', van: 'Van', bus: 'Bus' }[preferences.primaryTransport] ||
    'Public transit'

  const budgetEnteredNote =
    preferences.budgetCurrency === 'LKR' && preferences.budgetEntered != null && preferences.budgetEntered !== ''
      ? ` — entered as Rs. ${preferences.budgetEntered} LKR`
      : ''

  const dest =
    itineraryShell.destination || preferences.destination || 'Unknown destination'

  const dur =
    Number(itineraryShell.duration_days) ||
    Number(preferences.durationDays) ||
    3

  return `
Destination context: ${dest}
Start Date: ${preferences.startDate || 'unspecified'}
End Date: ${preferences.endDate || 'unspecified'}
Duration: ${dur} days
Budget cap (USD): ${preferences.budget ?? 'not specified'}${budgetEnteredNote}
Starting place anchor (FIRST — plan routes from here): ${startingPlace}
Trip vibes: ${formatTripVibesForPrompt(preferences)}
Interests: ${(preferences.interests || []).join(', ') || 'general sightseeing'}
Dietary: ${preferences.dietary || 'none'} · Accessibility: ${preferences.accessibility || 'none'} · Transport: ${preferences.transport || 'mixed'} · Primary mode: ${ptLabel}
Notes: ${preferences.notes || 'none'}

User-curated places (each must appear as a substantive stop somewhere):
${JSON.stringify(places, null, 2)}

Rough day/date scaffolding from existing shell (reuse dates/themes if plausible, but you MAY revise themes to match sequencing):
${JSON.stringify(
  {
    destination: itineraryShell.destination,
    duration_days: itineraryShell.duration_days,
    days: (itineraryShell.days || []).map((d) => ({
      day: d.day,
      date: d.date,
      theme: d.theme,
    })),
  },
  null,
  2,
)}

Return JSON only: routing_summary plus option_a and option_b, each option being a FULL standalone itinerary matching the schema (same shape as a normal generated trip). option_a_title and option_b_title are short labels.

`.trim()
}

/** Nested schema wrapper for Gemini responseSchema — each option mirrors a full itinerary. */
const dualRouteResponseSchema = {
  type: 'object',
  properties: {
    routing_summary: { type: 'string' },
    option_a_title: { type: 'string' },
    option_b_title: { type: 'string' },
    option_a: itinerarySchema,
    option_b: itinerarySchema,
  },
  required: ['routing_summary', 'option_a', 'option_b'],
}

module.exports = {
  dualRoutePlannerRules,
  dualRouteResponseSchema,
  buildDualRouteUserMessage,
}
