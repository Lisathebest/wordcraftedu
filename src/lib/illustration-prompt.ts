const ILLUSTRATION_STYLE_PROMPT = [
  "Use case: stylized-concept.",
  "Asset type: one standalone square vocabulary illustration for use inside an app.",
  "Scene/backdrop: a clean pure white background (#FFFFFF) covering the entire canvas. Keep subtle paper grain within the painted subject, not a tinted background or a visible sheet of paper.",
  "Subject: exactly one immediately recognizable subject that literally matches the requested vocabulary meaning. Show the requested object, animal, person, place, or action itself; never replace it with an unrelated animal, mascot, or character.",
  "For an inanimate object, draw the object itself and do not add animal anatomy, fur, ears, whiskers, paws, a tail, or a separate animal. For an abstract or adjective word, use one simple human pose or action that clearly expresses the meaning.",
  "Style/medium: the fixed Wordcraft house style is cute vintage watercolor and colored-pencil children's picture-book illustration. Use soft translucent watercolor washes with natural pigment variations, loose visible pencil strokes, delicate sketch marks, subtle wax-crayon grain, and small unpainted paper flecks. Keep the drawing warm, airy, tactile, and gently imperfect, with softly rounded proportions and recognizable real-world structure.",
  "Outlines: thin, slightly irregular dark-brown or soft-charcoal pencil contours, with varied pressure and occasional broken strokes. Internal details are light and sparse. Avoid thick marker outlines, uniform black borders, rigid vector geometry, mechanically smooth curves, and solid digital color fills.",
  "Color palette: fresh, light, softly muted sage green, dusty blue, warm beige, butter yellow, muted peach, dusty pink, terracotta, and soft brown, choosing only colors appropriate to the subject. Use gentle watercolor layering and restrained soft shading, retaining enough contrast for a clear silhouette. Avoid neon colors, heavy saturation, muddy washes, hard shadows, and glossy highlights.",
  "Face rule for inanimate objects: at most one small face on the entire object, placed on one coherent, naturally visible surface. If that surface faces the viewer, use two tiny black dot eyes, a small curved mouth, and delicate rosy cheeks, all together on the same plane. Respect the surface's angle and occlusion; never force both eyes onto a narrow side view. Omit the face when there is no natural placement. Never repeat faces across parts of the same object, its facade and interior, panels, windows, curtains, stage backdrop, lid, or handle. Never add a separate character just to carry a face.",
  "Face rule for animals and people: use only their own naturally positioned facial features on the head. Respect anatomy, perspective, and occlusion: a side profile shows only one visible eye and the natural mouth or beak line; show two eyes only when the viewpoint naturally reveals both. Never place an extra kawaii face on the torso, flank, fin, wing, or another body part, and never distort the subject to expose both eyes. Keep expressions gentle and features small, without oversized eyes or exaggerated baby proportions.",
  "Composition/framing: center the single subject, show it completely, and let it occupy about 55 to 70 percent of the square canvas with even breathing room. Choose a natural front, slight three-quarter, or side view that best communicates the meaning; do not force a front view to accommodate a face. Draw one illustration, not a collection or grid. Keep outline weight, watercolor texture, color saturation, proportions, and level of detail consistent across vocabulary illustrations.",
  "Text: none. The final bitmap must contain zero words, letters, numbers, symbols, captions, labels, handwriting, signs, logos, signatures, or watermarks. Never print the vocabulary word or its translation.",
  "Constraints: no visible card, flashcard, poster, paper sheet, inset rectangle, border, frame, outline around the canvas, drop shadow, pedestal, badge, sticker, speech bubble, or decorative layout. The background must run cleanly to all four edges.",
  "Avoid: extra characters, unrelated props, busy scenery, photorealistic people, photorealistic anatomy, soft realistic painted portraits, cinematic lighting, 3D rendering, smooth digital painting, vector graphics, and glossy cartoon rendering. Do not make a realistic child or a realistic product illustration.",
].join(" ");

export function buildIllustrationPrompt(word: string, translation: string) {
  const exactMeaning = translation
    ? `Exact subject meaning: the English vocabulary word “${word}”, using the teacher-provided meaning or translation “${translation}”. The gloss may be written in any language; use it only as semantic guidance and never reproduce it as text. Depict that exact meaning.`
    : `Exact subject meaning: the ordinary literal classroom meaning of the English word “${word}”. No teacher meaning or translation was provided, so rely on the English word itself. The subject must be identifiable without relying on written text.`;

  return [
    ILLUSTRATION_STYLE_PROMPT,
    exactMeaning,
    "Semantic lock: the requested subject must be the main drawing while preserving this watercolor-and-colored-pencil style. Recognizable structure and natural facial placement take priority over adding a cute face. Never use a cute animal or mascot as a substitute for an object or concept.",
  ].join(" ");
}
