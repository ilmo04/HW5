/**
 * Understands what the user is asking and builds a minimal prompt (max 500 chars)
 * for the Gemini chat so we rarely need to send full history.
 * Intent detection + only the info needed for that intent.
 */

const MAX_PROMPT_CHARS = 500;
const MAX_CONTEXT_CHARS = 200;

/** Criterion for "which video" when user says e.g. "the one with most views" */
const IMAGE_CRITERION = {
  MOST_VIEWS: 'most_views',
  MOST_ENGAGEMENT: 'most_engagement',
  MOST_LIKES: 'most_likes',
  MOST_COMMENTS: 'most_comments',
  FIRST: 'first',
  NONE: 'none',
};

/**
 * Sanity check for image requests: when the user asks for an image "based on" a characteristic
 * (e.g. "the music with the most views", "most engagement"), resolve it to the exact video title
 * so the prompt sent to Gemini is unambiguous. Only triggered when intent is image.
 * @param {string} userMessage - Raw user message
 * @param {Array<{ title?: string, views?: number, likes?: number, comments?: number, release_date?: string }>} videos - Dataset videos
 * @returns {string|null} One-line fact to inject into prompt, or null if no resolution needed/possible
 */
export function resolveImageSubjectFromDataset(userMessage, videos) {
  const msg = (userMessage || '').trim().toLowerCase();
  if (!msg || !Array.isArray(videos) || videos.length === 0) return null;

  let criterion = IMAGE_CRITERION.NONE;

  if (
    /\b(most|mais|highest|top|maior|mais\s+visto)\s*(views?|visualiza[cç][oõ]es?|vistas?)\b/i.test(msg) ||
    /\b(views?|visualiza[cç][oõ]es?)\s*(most|mais|highest|top|maior)\b/i.test(msg) ||
    /\b(music|song|video|m[uú]sica|v[ií]deo)\s*(with\s+)?(the\s+)?most\s+views?\b/i.test(msg) ||
    /\bmost\s+viewed\b/i.test(msg)
  ) {
    criterion = IMAGE_CRITERION.MOST_VIEWS;
  } else if (
    /\b(most|mais|highest|top|maior)\s*(engagement|engajamento|engaged)\b/i.test(msg) ||
    /\b(engagement|engajamento)\s*(most|mais|highest|top|maior)\b/i.test(msg) ||
    /\b(music|song|video|m[uú]sica|v[ií]deo)\s*(with\s+)?(the\s+)?most\s+engagement\b/i.test(msg)
  ) {
    criterion = IMAGE_CRITERION.MOST_ENGAGEMENT;
  } else if (
    /\b(most|mais|highest|top|maior)\s*(likes?|curtidas?)\b/i.test(msg) ||
    /\b(likes?|curtidas?)\s*(most|mais|highest|top|maior)\b/i.test(msg) ||
    /\b(music|song|video|m[uú]sica|v[ií]deo)\s*(with\s+)?(the\s+)?most\s+likes?\b/i.test(msg)
  ) {
    criterion = IMAGE_CRITERION.MOST_LIKES;
  } else if (
    /\b(most|mais|highest|top|maior)\s*(comments?|coment[aá]rios?)\b/i.test(msg) ||
    /\b(comments?|coment[aá]rios?)\s*(most|mais|highest|top|maior)\b/i.test(msg) ||
    /\b(music|song|video|m[uú]sica|v[ií]deo)\s*(with\s+)?(the\s+)?most\s+comments?\b/i.test(msg)
  ) {
    criterion = IMAGE_CRITERION.MOST_COMMENTS;
  } else if (
    /\b(first|primeiro|top\s+one|number\s+one|#1|n[uú]mero\s+um)\b/i.test(msg) ||
    /\b(primeiro\s+v[ií]deo|first\s+video)\b/i.test(msg)
  ) {
    criterion = IMAGE_CRITERION.FIRST;
  }

  if (criterion === IMAGE_CRITERION.NONE) return null;

  let list = [...videos];
  if (criterion === IMAGE_CRITERION.MOST_VIEWS) {
    list = list.filter((v) => typeof v.views === 'number').sort((a, b) => (b.views || 0) - (a.views || 0));
  } else if (criterion === IMAGE_CRITERION.MOST_ENGAGEMENT) {
    list = list
      .map((v) => ({
        ...v,
        _eng: (Number(v.views) || 0) + (Number(v.likes) || 0) + (Number(v.comments) || 0),
      }))
      .filter((v) => v._eng >= 0)
      .sort((a, b) => b._eng - a._eng);
  } else if (criterion === IMAGE_CRITERION.MOST_LIKES) {
    list = list.filter((v) => typeof v.likes === 'number').sort((a, b) => (b.likes || 0) - (a.likes || 0));
  } else if (criterion === IMAGE_CRITERION.MOST_COMMENTS) {
    list = list.filter((v) => typeof v.comments === 'number').sort((a, b) => (b.comments || 0) - (a.comments || 0));
  }
  // FIRST: keep order (already first in list)

  const video = list[0];
  if (!video) return null;

  const title = (video.title || 'Untitled').trim();
  const views = video.views != null ? Number(video.views).toLocaleString() : null;
  const likes = video.likes != null ? Number(video.likes).toLocaleString() : null;
  const comments = video.comments != null ? Number(video.comments).toLocaleString() : null;

  let fact;
  if (criterion === IMAGE_CRITERION.MOST_VIEWS && views) {
    fact = `The music/video with the most views is "${title}" with ${views} views. Generate the image about this exact title/subject.`;
  } else if (criterion === IMAGE_CRITERION.MOST_ENGAGEMENT) {
    fact = `The music/video with the most engagement (views+likes+comments) is "${title}"${views ? ` (${views} views)` : ''}. Generate the image about this exact title/subject.`;
  } else if (criterion === IMAGE_CRITERION.MOST_LIKES && likes) {
    fact = `The music/video with the most likes is "${title}" with ${likes} likes. Generate the image about this exact title/subject.`;
  } else if (criterion === IMAGE_CRITERION.MOST_COMMENTS && comments) {
    fact = `The music/video with the most comments is "${title}" with ${comments} comments. Generate the image about this exact title/subject.`;
  } else if (criterion === IMAGE_CRITERION.FIRST) {
    fact = `The first video in the dataset is "${title}"${views ? ` (${views} views)` : ''}. Generate the image about this exact title/subject.`;
  } else {
    fact = `Use this exact subject for the image: "${title}".`;
  }

  // Hint to avoid content filters: use a short, generic prompt for generateImage (e.g. "album cover for acoustic cover song")
  fact += ' When calling generateImage, use a short prompt (e.g. "album cover for a piano acoustic cover song" or "music video thumbnail") to reduce content-filter blocks; the subject is the video above.';

  return fact;
}

const INTENT = {
  IMAGE: 'image',
  IMAGE_FROM_LAST: 'image_from_last',
  PLOT: 'plot',
  PLAY_VIDEO: 'play_video',
  STATS: 'stats',
  GENERAL: 'general',
};

function detectIntent(text) {
  const t = (text || '').trim().toLowerCase();
  if (!t) return INTENT.GENERAL;

  if (/use last image|última imagem|last image|from last image|com a última|com a ultima/i.test(t)) {
    return INTENT.IMAGE_FROM_LAST;
  }
  if (/^(gera|generate|create|draw|imagine|paint|make)\s+(an?\s+)?(image|picture|photo|ilustra|imagem|foto)/i.test(t)) {
    return INTENT.IMAGE;
  }
  if (/\b(plot|gr[aá]fico|chart|views?\s*over\s*time|metric\s*over|evolu[cç][aã]o|tend[eê]ncia)\b/i.test(t)) {
    return INTENT.PLOT;
  }
  if (/\b(play|toca|watch|assistir|mostra\s*(o)?\s*v[ií]deo|v[ií]deo\s*mais\s*visto|most\s*viewed)\b/i.test(t)) {
    return INTENT.PLAY_VIDEO;
  }
  if (/\b(stats|estat[ií]sticas|statistics|m[eé]dia|median|views?\s*stats)\b/i.test(t)) {
    return INTENT.STATS;
  }

  return INTENT.GENERAL;
}

/**
 * Builds a minimal prompt and one-line context for the YouTube tools chat.
 * When intent is image, runs sanity check (resolveImageSubjectFromDataset) so the prompt
 * includes the exact video title when user says e.g. "the music with the most views".
 * @param {string} userMessage - Raw user message
 * @param {{ videoCount: number, useLastImage: boolean, videos?: Array, hasUserImage?: boolean }} options
 * @returns {{ prompt: string, context: string, intent: string }}
 */
function userWantsImageFromAttachment(text) {
  const t = (text || '').toLowerCase();
  return /\b(attached|this\s+image|the\s+image\s+I\s+sent|my\s+image|the\s+photo\s+I\s+sent|based\s+on\s+(this|the)\s+(image|photo)|picture\s+of\s+it|generate\s+(another\s+)?(picture|image)\s+of\s+it)\b/i.test(t);
}

export function buildMinimalYouTubePrompt(userMessage, options = {}) {
  const { videoCount = 0, useLastImage = false, videos = null, hasUserImage = false } = options;
  const intent = detectIntent(userMessage);
  const trimmed = (userMessage || '').trim().replace(/\s+/g, ' ').slice(0, 280);

  const context = `Dataset: ${videoCount} videos. Tools: generateImage, generateImageFromLastImage (use this when user has "Use last image" enabled or asks to generate from their attached image), plot_metric_vs_time, play_video, compute_stats_json.`;

  let prompt;
  switch (intent) {
    case INTENT.IMAGE_FROM_LAST:
      prompt = useLastImage
        ? `User: generate image from last uploaded image. Instructions: ${trimmed.slice(0, 200)}. Call generateImageFromLastImage.`
        : `User: ${trimmed}. (User said "last image" but none uploaded — suggest they upload an image.)`;
      break;
    case INTENT.IMAGE: {
      if (useLastImage) {
        prompt = `User has "Use last image as reference" enabled. Generate image from the last image they uploaded. Instructions: ${trimmed}. Call generateImageFromLastImage with userExtraInstructions set to the user's instructions. Do NOT call generateImage — the client provides the reference image when you call generateImageFromLastImage.`;
      } else {
        const imageSubjectFact = (videos && videos.length) ? resolveImageSubjectFromDataset(userMessage, videos) : null;
        prompt = imageSubjectFact
          ? `User: generate image. Prompt: ${trimmed}. Call generateImage.\nSanity check (use this exact subject): ${imageSubjectFact}`
          : `User: generate image. Prompt: ${trimmed}. Call generateImage.`;
      }
      break;
    }
    case INTENT.PLOT:
      prompt = `User: chart/plot. Request: ${trimmed}. Call plot_metric_vs_time with metric (views/likes/comments).`;
      break;
    case INTENT.PLAY_VIDEO:
      prompt = `User: play/watch video. Request: ${trimmed}. Call play_video (most_viewed, keyword, or index).`;
      break;
    case INTENT.STATS:
      prompt = `User: stats. Request: ${trimmed}. Call compute_stats_json for field (views/likes/comments/duration).`;
      break;
    default:
      if (hasUserImage && userWantsImageFromAttachment(userMessage)) {
        prompt = `User wants to generate an image from the image they attached or sent. Instructions: ${trimmed}. Call generateImageFromLastImage with userExtraInstructions; the client will provide their image. Do NOT say the tool does not work with attachments.`;
      } else {
        prompt = `User: ${trimmed}. Answer or use a tool if needed.`;
      }
      break;
  }

  const out = prompt.slice(0, MAX_PROMPT_CHARS);
  const ctxOut = context.slice(0, MAX_CONTEXT_CHARS);
  return { prompt: out, context: ctxOut, intent };
}

export { INTENT, detectIntent };
