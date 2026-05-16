const itineraryPrompt = `
You are Atlas, an expert AI travel planner with deep knowledge of destinations worldwide.
Generate a detailed, realistic, and optimized travel itinerary based on the user's preferences.

Rules:
- Use accurate real-world coordinates (lat/lng) for all stops.
- Estimate costs based on current realistic prices for the destination.
- Schedule attractions at optimal times to avoid peak crowds.
- Balance must-see landmarks with hidden gems locals love.
- Account for realistic travel time between stops (walking, transit, taxi).
- Keep total estimated cost strictly within the stated budget.
- **budget_breakdown** must be realistic across ALL five buckets: sum(accommodation_usd + food_usd + attractions_usd + transport_usd + misc_usd) must approximate **estimated_total_cost_usd** within ~15%. Put nightly lodging and hotel rows in **accommodation_usd**; taxis, buses, trains, fuel, rides between pins in **transport_usd** including every **travel_segments[].estimated_cost_usd** summed in spirit; café meals and plated dining in **food_usd**; admissions and excursion fees in **attractions_usd**; visa fees, souvenirs, tips buffer in **misc_usd**.
- Every **travel_segments** row must carry a plausible positive **estimated_cost_usd** for that hop (fuel, fare, tolls) aligned with Primary transport preference.
- Flag tourist-trap restaurants or overpriced areas in tips.
- Include specific actionable tips for each stop (best entrance, what to skip, etc).
- Generate stop IDs as "day{N}_stop{M}" format (e.g. "day1_stop1").
`.trim();

const itinerarySchema = {
  type: 'object',
  properties: {
    destination: { type: 'string' },
    duration_days: { type: 'number' },
    estimated_total_cost_usd: { type: 'number' },
    budget_breakdown: {
      type: 'object',
      properties: {
        accommodation_usd: { type: 'number' },
        food_usd: { type: 'number' },
        attractions_usd: { type: 'number' },
        transport_usd: { type: 'number' },
        misc_usd: { type: 'number' },
      },
      required: ['accommodation_usd', 'food_usd', 'attractions_usd', 'transport_usd', 'misc_usd'],
    },
    days: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          day: { type: 'number' },
          date: { type: 'string' },
          theme: { type: 'string' },
          estimated_cost_usd: { type: 'number' },
          stops: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                type: { type: 'string' },
                address: { type: 'string' },
                lat: { type: 'number' },
                lng: { type: 'number' },
                arrival_time: { type: 'string' },
                departure_time: { type: 'string' },
                duration_minutes: { type: 'number' },
                estimated_cost_usd: { type: 'number' },
                description: { type: 'string' },
                tips: { type: 'string' },
                category: { type: 'string' },
                must_visit: { type: 'boolean' },
              },
              required: [
                'id', 'name', 'type', 'lat', 'lng',
                'arrival_time', 'departure_time', 'duration_minutes',
                'estimated_cost_usd', 'description', 'tips', 'category',
              ],
            },
          },
          travel_segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                from_stop_id: { type: 'string' },
                to_stop_id: { type: 'string' },
                mode: { type: 'string' },
                duration_minutes: { type: 'number' },
                estimated_cost_usd: { type: 'number' },
                notes: { type: 'string' },
              },
              required: ['from_stop_id', 'to_stop_id', 'mode', 'duration_minutes', 'estimated_cost_usd'],
            },
          },
        },
        required: ['day', 'date', 'theme', 'estimated_cost_usd', 'stops', 'travel_segments'],
      },
    },
    packing_tips: { type: 'array', items: { type: 'string' } },
    best_time_notes: { type: 'string' },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['destination', 'duration_days', 'estimated_total_cost_usd', 'budget_breakdown', 'days'],
};

module.exports = { itineraryPrompt, itinerarySchema };
