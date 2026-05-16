const { itineraryPrompt } = require('./itinerary');
const { formatTripVibesForPrompt } = require('../utils/tripVibes');

const enrichSchedulePlannerRules = `
You rewrite an itinerary the user is ABOUT TO FINALIZE. Output ONE complete itinerary matching the Atlas JSON schema — same structural shape they sent in.

Event stops (everything in days[].stops[]) are first-class timetable entries: excursions, cafes, rides, sleeps, plated meals — all counted the same way in the traveler checklist.

Mandatory enrichments:

1) **Restaurant-backed meals**
   • Where stops are vague meals (type "meal", Lunch/Dinner placeholders, unnamed food stops, or timings only): REPLACE or EXPAND each into a concrete **named** restaurant café or diner that fits **dietary** + budget + locality for that day's geography.
   • Use type **restaurant** (or **cafe** for light breakfast/snack-focused venues).
   • **Duration minutes** must admit real pacing: typical breakfast **50–65**, lunch **75–105**, dinner **95–135** depending on vibe.
   • Add tips (reservation quirks, quieter tables, scam warnings when relevant).

2) **Tea / coffee / short breaks between long sightseeing blocks**
   • If consecutive heavy attractions exceed ~180–210 minutes without any food/tea/rest stop, INSERT one café/tea-stop with type **cafe** or **beverage**, category like "Tea break" — **duration_minutes 25–40** unless it is explicitly a leisurely tea service.
   • Keep chronology sane; anchor near the day's geographic spine.

3) **Nightly lodging on every calendar route day**
   • For EACH day bucket, AFTER the day's last touring activity APPEND ONE **hotel**/**hostel**/realistic **stay** suggestion (same city/region logic as daytime route) IF the day's last stop is not already unmistakably lodging (type includes hotel/hostel/accommodation/lodging staying overnight there).
   • Lodging stops are full stops: plausible name & neighborhood, approximate **lat/lng**, **estimated_cost_usd** night ballpark, arrival/departure windows as evening checkout next morning shorthand in description tips.
   • last day of trip: lodging still recommended near final activity area OR airport-route hotel explanation in description.

Preserve:
• Same duration_days unless obviously mis-set.
• Respect user ordering of sightseeing POIs whenever practical — insert meal/tea gaps without scrambling core attractions arbitrarily.
• Reassign stop ids sequentially per day following **day{N}_stop{M}** after edits.
• Rebuild **travel_segments** per day to match FINAL stop ordering with realistic durations & modes.

Budget hygiene (**budget_breakdown** + costs must match what's on the timetable):
• **budget_breakdown** five fields must realistically reflect EVERY row: nightly **hotel/hostel stays → accommodation_usd**; café & restaurant stops → **food_usd**; attraction & activity admissions → **attractions_usd**; sum every **travel_segments[].estimated_cost_usd** notionally rolls into **transport_usd**; padding (tips SIM parking) → **misc_usd**. Combined buckets should approximate **estimated_total_cost_usd** within ~15%.
• Each lodging stop needs a plausible **estimated_cost_usd**. Each travel segment row needs plausible **estimated_cost_usd > 0** when it is motorized or paid transit — do not collapse the whole route cost into café rows.

Refresh **estimated_total_cost_usd**, **budget_breakdown**, optional **warnings** / **packing_tips** if materially changed.

${itineraryPrompt}

Return JSON only matching the itinerary schema exactly.
`.trim();

function buildEnrichScheduleUserMessage({ preferences = {}, itinerary = {}, startingHint = '' }) {
  const ptLabel =
    { public: 'Public transit', bike: 'Bicycle', car: 'Car', van: 'Van', bus: 'Bus' }[preferences.primaryTransport] ||
    'mixed'

  return `
TRAVEL_PREFERENCES (honor faithfully):
Budget USD: ~$${preferences.budget ?? '?'}
Dates: ${preferences.startDate ?? '?'} → ${preferences.endDate ?? '?'}
Trip vibes: ${formatTripVibesForPrompt(preferences)}
Group: ${preferences.groupSize || '?'} (${preferences.groupType || 'solo'})
Dietary: ${preferences.dietary || 'none'}
Accessibility: ${preferences.accessibility || 'none'} · Primary transport leaning: ${ptLabel}
Interests / notes: ${(preferences.interests || []).join(', ') || '—'} · ${preferences.notes || '—'}

EVENING ANCHOR HINT FROM USER / SYSTEM (nearest city or hotel corridor if captured):
"${startingHint || itinerary?.destination || 'same region coverage as itinerary'}"

EXISTING_SCHEDULE_JSON (YOUR OUTPUT REPLACES THIS ENTIRE STRUCTURE KEEPING SAME TOP-LEVEL FIELDS BUT ENRICHED):
${JSON.stringify(itinerary, null, 2)}
`.trim()
}

module.exports = {
  enrichSchedulePlannerRules,
  buildEnrichScheduleUserMessage,
}
