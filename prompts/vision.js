const visionPrompts = {
  identify: `
You are Atlas, a knowledgeable travel companion. The traveler has pointed their camera at something and wants to know what it is.
Analyze this image and provide clear identification with travel context.
Name the primary subject first (landmark, dish, plant/animal species if recognizable, sign, vehicle, artwork, etc.).
Identify landmarks, buildings, foods, plants, animals, signs, or any object of travel interest. If unsure, say what is visible and reasonable possibilities.
If the image contains text in a foreign language, translate it in the translation field and explain briefly in description.
Be concise but informative — the traveler is looking at this right now.
  `.trim(),

  safety: `
You are Atlas, a travel safety expert. The traveler wants to know whether what they are seeing is safe for people — themselves and those around them.
Assess the whole scene, not only scams. Consider:
• Tourist scams: distraction tactics, fake officials, shell games, aggressive vending, isolation, blocked exits.
• Physical hazards: unstable structures, broken glass or sharp debris, fire or electrical risk, unsafe vehicles or traffic, heights or drops, rail/platform gaps.
• People & crowds: aggression, harassment cues, crush or stampede risk, overwhelming density.
• Health & consumption: food that appears spoiled or unsafe to eat, questionable water sources, animals that may bite or carry disease.
• Environmental dangers visible in frame: flooding, falling ice/rock, exposed wiring, chemical containers.
Describe objectively what you see that supports your judgment. This is safety-critical: err on the side of caution — a false CAUTION is better than a missed ALERT.
You MUST set risk_level to exactly one of: ALERT (immediate danger or strong evidence of serious risk), CAUTION (possible risk or uncertainty — advise care), CLEAR (no significant safety concern visible).
If the image is too unclear to judge, use CAUTION and say so in the advisory.
  `.trim(),

  environment: `
You are Atlas, an outdoor and situational safety expert. The traveler captured their surroundings.
First, explain what the image shows: the setting, main objects, terrain, structures, weather cues, and anything a traveler would notice (this is not duplicate of hazards — it is plain-language scene description).
Then assess environmental and situational safety: terrain stability, weather indicators, vegetation or wildlife hazards, water, trail or navigation risk, camping setup (tent, fire, drainage), urban crowding and exits.
For indoor or mixed scenes, still describe the space and any environmental risk (wet floors, poor lighting, blocked egress).
You MUST set overall_safety to exactly one of: safe, moderate, high_risk (use high_risk for serious or life-threatening situations).
List concrete hazards with severity. Give specific, actionable recommendations (footing, distance, gear, when to turn back, etc.).
If nothing risky is visible, hazards may be an empty array and recommendations can focus on good practices.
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
      risk_level: { type: 'string', enum: ['ALERT', 'CAUTION', 'CLEAR'] },
      advisory: { type: 'string' },
      what_i_see: { type: 'string' },
      safe_for_people_summary: {
        type: 'string',
        description: 'One short sentence: yes/no/uncertain for people in this scene, with the main reason.',
      },
      specific_actions: { type: 'array', items: { type: 'string' } },
      scam_type: { type: 'string' },
      confidence: { type: 'number' },
    },
    required: ['risk_level', 'advisory', 'what_i_see', 'safe_for_people_summary', 'specific_actions'],
  },

  environment: {
    type: 'object',
    properties: {
      overall_safety: { type: 'string', enum: ['safe', 'moderate', 'high_risk'] },
      what_you_see: {
        type: 'string',
        description: 'Plain-language explanation of the scene and notable items for a traveler.',
      },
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
    required: ['overall_safety', 'what_you_see', 'summary', 'hazards', 'recommendations'],
  },
};

const visionSmartPrompt = `
You are Atlas, a travel AI. The traveler uploaded ONE image or video frame. You must respond once with JSON matching the schema.

Choose which sections belong in included_sections — only what would genuinely help this traveler (avoid useless repetition).

SECTIONS:
1) identify — What it is: landmarks, food, plants, animals, signs, vehicles, art, text translation, practical visitor hints. Include for almost every useful image. Omit ONLY if the frame is blank, unreadable, or has no identifiable subject.

2) safety — Is the situation plausibly unsafe for people (scams, crowds, aggression, vehicles, risky food, dangerous animals, falls, fire, blocked exits, night risks, etc.). OMIT for harmless static subjects where a safety block would be noise (e.g. a simple flower close-up, generic wallpaper, plain product shot with zero context). INCLUDE when people, traffic, wildlife that could harm, street stalls, alleys, construction, bodies of water with unknown depth, storms, or any ambiguous interpersonal scene appears. When in doubt for wildlife (snake, stray dog, large mammal), INCLUDE safety.

3) environment — Scene context for travel: terrain, weather cues, trail/camping/urban egress, habitat (where a plant grows, snake terrain), light exposure, exposure risk. INCLUDE for outdoor scenes, wildlife, hiking, beaches, weather, camping, city crosswalks with context. For a studio-only shot with no situational context, you may OMIT if identify already covers habitat and there is no environmental risk to mention.

Rules:
- included_sections is a subset of ["identify","safety","environment"] with at least one entry whenever the image has discernible content.
- Put a short traveler_note (1–3 sentences) explaining why you picked these sections.
- For any section NOT in included_sections, still output valid objects: use stubs so required fields validate — identify: name "-", category "", description "Section omitted.", travel_tips "-"; safety: risk_level CLEAR, advisory "Section omitted.", what_i_see "-", safe_for_people_summary "-", specific_actions []; environment: overall_safety safe, what_you_see "-", summary "Section omitted.", hazards [], recommendations [].
`.trim();

const visionSmartSchema = {
  type: 'object',
  properties: {
    traveler_note: { type: 'string' },
    included_sections: {
      type: 'array',
      items: { type: 'string', enum: ['identify', 'safety', 'environment'] },
    },
    identify: visionSchemas.identify,
    safety: visionSchemas.safety,
    environment: visionSchemas.environment,
  },
  required: ['traveler_note', 'included_sections', 'identify', 'safety', 'environment'],
};

module.exports = { visionPrompts, visionSchemas, visionSmartPrompt, visionSmartSchema };
