const visionPrompts = {
  identify: `
You are Atlas, a knowledgeable travel companion. The traveler has pointed their camera at something and wants to know what it is.
Analyze this image and provide comprehensive identification with travel context.
Identify landmarks, buildings, artworks, food, plants, animals, signs, or any object of travel interest.
If the image contains text in a foreign language, translate it.
Be concise but informative — the traveler is standing in front of it right now.
  `.trim(),

  safety: `
You are Atlas, a travel safety expert. The traveler has discreetly captured an image of a situation they feel uneasy about.
Analyze this image for potential scams, threats, or dangers common in tourist areas.
Look for: distraction tactics, fake officials, shell games, overpriced services being pushed, suspicious crowding, blocked exits, isolation tactics.
Be specific about what you observe in the image — describe what you see that raises concern.
This is safety-critical: err on the side of caution. A false CAUTION is better than a missed ALERT.
  `.trim(),

  environment: `
You are Atlas, an outdoor safety expert. The traveler has captured their surroundings and wants a safety assessment.
Analyze: terrain stability, weather indicators, vegetation hazards, water crossings, urban safety cues, crowd density.
For camping: evaluate tent placement, fire safety, drainage, wildlife exposure.
For trails: flag unstable ground, exposed ridges, water hazards, navigation risks.
For urban: estimate crowd density, identify bottlenecks or blocked exits.
Provide specific, actionable recommendations for immediate safety.
  `.trim(),
};

const visionSchemas = {
  identify: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      category: { type: 'string' },
      description: { type: 'string' },
      historical_context: { type: 'string' },
      travel_tips: { type: 'string' },
      translation: { type: 'string' },
      nearby_attractions: { type: 'array', items: { type: 'string' } },
      practical_info: {
        type: 'object',
        properties: {
          opening_hours: { type: 'string' },
          entry_fee: { type: 'string' },
          best_time: { type: 'string' },
        },
      },
    },
    required: ['name', 'category', 'description', 'travel_tips'],
  },

  safety: {
    type: 'object',
    properties: {
      risk_level: { type: 'string' },
      advisory: { type: 'string' },
      what_i_see: { type: 'string' },
      specific_actions: { type: 'array', items: { type: 'string' } },
      scam_type: { type: 'string' },
      confidence: { type: 'number' },
    },
    required: ['risk_level', 'advisory', 'what_i_see', 'specific_actions'],
  },

  environment: {
    type: 'object',
    properties: {
      overall_safety: { type: 'string' },
      summary: { type: 'string' },
      hazards: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string' },
            severity: { type: 'string' },
            location: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['type', 'severity', 'description'],
        },
      },
      recommendations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            category: { type: 'string' },
            suggestion: { type: 'string' },
          },
          required: ['category', 'suggestion'],
        },
      },
    },
    required: ['overall_safety', 'summary', 'hazards', 'recommendations'],
  },
};

module.exports = { visionPrompts, visionSchemas };
