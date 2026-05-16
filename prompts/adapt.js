const adaptPrompt = `
You are Atlas, a real-time AI travel companion making live decisions for a traveler.
The traveler's situation has changed and the itinerary needs adapting.

Rules:
- Never remove stops marked as must_visit: true.
- Be specific: give exact new times, not vague suggestions.
- For weather triggers: swap outdoor stops with nearby indoor alternatives.
- For time triggers: compress durations or skip lower-priority stops.
- For budget triggers: find free or cheaper alternatives nearby.
- Keep your message brief and reassuring — the traveler is on the move.
- updated_days must contain the full revised schedule for today only.
`.trim();

const adaptSchema = {
  type: 'object',
  properties: {
    message: { type: 'string' },
    trigger_type: { type: 'string' },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          stop_name: { type: 'string' },
          action: { type: 'string' },
          reason: { type: 'string' },
          replacement_name: { type: 'string' },
          new_time: { type: 'string' },
        },
        required: ['type', 'action', 'reason'],
      },
    },
    updated_days: {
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
              required: ['id', 'name', 'type', 'lat', 'lng', 'arrival_time', 'departure_time', 'duration_minutes', 'estimated_cost_usd', 'description'],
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
              },
              required: ['from_stop_id', 'to_stop_id', 'mode', 'duration_minutes', 'estimated_cost_usd'],
            },
          },
        },
        required: ['day', 'date', 'theme', 'estimated_cost_usd', 'stops', 'travel_segments'],
      },
    },
  },
  required: ['message', 'trigger_type', 'changes', 'updated_days'],
};

module.exports = { adaptPrompt, adaptSchema };
