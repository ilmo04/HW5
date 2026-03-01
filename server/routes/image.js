const express = require('express');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const router = express.Router();
const genAI = new GoogleGenerativeAI(process.env.REACT_APP_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '');

const IMAGE_MODEL = process.env.MODEL || process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const VISION_MODEL = process.env.REACT_APP_GEMINI_CHAT_MODEL || process.env.GEMINI_CHAT_MODEL || 'gemini-2.0-flash';

const MAX_PROMPT_CHARS = 8000;
const DATA_URL_REGEX = /data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+/gi;

function sanitizeText(text) {
  if (typeof text !== 'string') return '';
  const stripped = text.replace(DATA_URL_REGEX, '[image omitted]');
  if (stripped !== text && process.env.NODE_ENV !== 'production') {
    console.warn('[image] Sanitizer: removed dataURL/base64 from text');
  }
  return stripped.slice(0, MAX_PROMPT_CHARS);
}

function buildGeminiParts(textPrompt, anchorImage) {
  const parts = [];
  const safePrompt = sanitizeText(textPrompt);
  if (safePrompt) parts.push({ text: safePrompt });
  if (anchorImage?.data) {
    const raw = anchorImage.data.replace(/^data:[^;]+;base64,/, '') || anchorImage.data;
    const mimeType = (anchorImage.data.match(/data:([^;]+);/)?.[1]) || anchorImage.mimeType || 'image/png';
    if (raw && raw.length < 10 * 1024 * 1024) {
      parts.unshift({ inlineData: { mimeType, data: raw } });
    }
  }
  return parts;
}

const IMAGE_TO_PROMPT_SYSTEM = `You are an expert at describing images for use as AI image-generation prompts. Given an image, output a single dense prompt (500-1000 characters) that describes:
- Subject(s) and scene, composition, framing, camera angle
- Style, lighting, colors, mood
- Any text visible in the image and its approximate placement
- Constraints to preserve (e.g. "logo must remain", "keep aspect ratio")
Output only the prompt text, no preamble or labels. Be specific and production-grade.`;

// POST /api/image/describe — body: { image: { data (base64), mimeType }, userExtraInstructions?: string }
// Returns { autoPrompt, mergedPrompt } for use with generateImage.
router.post('/describe', async (req, res) => {
  try {
    const { image, userExtraInstructions } = req.body;
    if (!image?.data) return res.status(400).json({ error: 'image.data (base64) required' });
    if (!genAI.apiKey) return res.status(503).json({ error: 'Gemini API key not configured' });

    const base64Data = (image.data || '').replace(/^data:[^;]+;base64,/, '') || image.data;
    const mimeType = image.mimeType || 'image/png';
    const visionModel = genAI.getGenerativeModel({ model: VISION_MODEL });
    const userInstr = sanitizeText((userExtraInstructions || '').slice(0, 1000));
    const parts = [
      { text: IMAGE_TO_PROMPT_SYSTEM.slice(0, 2000) },
      { inlineData: { mimeType, data: base64Data } },
      { text: userInstr ? `Describe this image. User instructions: ${userInstr}` : 'Describe this image as a single dense prompt for image generation.' },
    ];
    const result = await visionModel.generateContent({ contents: [{ role: 'user', parts }] });
    const text = result.response?.text?.()?.trim() || '';
    const autoPrompt = text.slice(0, 1000);
    const mergedPrompt = userExtraInstructions?.trim()
      ? `${autoPrompt}\n\nUser instructions: ${userExtraInstructions.trim()}`
      : autoPrompt;

    res.json({ autoPrompt, mergedPrompt });
  } catch (err) {
    const safeMessage = err.message?.includes('API key') ? 'Invalid or missing API key' : 'Image description failed.';
    res.status(err.message?.includes('400') ? 400 : 500).json({ error: err.message, safeMessage });
  }
});

// POST /api/image/generate — body: { prompt, anchorImage?: { type: 'base64', data }, size?, notes? }
// Only short text + optional anchor as inlineData. No conversation, no JSON, no base64 in text.
router.post('/generate', async (req, res) => {
  try {
    const { prompt, anchorImage, size, notes } = req.body;
    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ error: 'prompt (string) required' });
    }
    if (!genAI.apiKey) return res.status(503).json({ error: 'Gemini API key not configured' });

    const textPrompt = notes ? `${prompt}\n\n${notes}` : prompt;
    const parts = buildGeminiParts(textPrompt, anchorImage?.type === 'base64' ? anchorImage : null);
    if (parts.length === 0) return res.status(400).json({ error: 'prompt required (after sanitization)' });

    const model = genAI.getGenerativeModel({
      model: IMAGE_MODEL,
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
      },
    });
    const result = await model.generateContent({ contents: [{ role: 'user', parts }] });
    const response = result.response;
    const candidate = response.candidates?.[0];
    const finishReason = candidate?.finishReason || response.promptFeedback?.blockReason;
    const reasonStr = finishReason ? String(finishReason) : '';

    if (finishReason && reasonStr !== 'STOP' && reasonStr !== '1') {
      const reasonMsg = reasonStr.replace(/^[0-9]+$/, 'BLOCKED');
      const safeMsg =
        reasonStr.toUpperCase().includes('SAFETY')
          ? 'Image blocked by content filters. Try a shorter prompt or a different description (e.g. "album cover for a song" without the full title).'
          : reasonStr.toUpperCase().includes('RECITATION')
            ? 'The model could not generate that content. Try describing the scene in your own words.'
            : `Image generation was not completed (${reasonMsg}). Try a different or simpler prompt.`;
      console.warn('[image/generate] No image — finishReason:', reasonStr, '| prompt length:', (prompt || '').length);
      return res.status(502).json({
        error: `Model did not produce image: ${reasonMsg}`,
        safeMessage: safeMsg,
      });
    }
    if (!candidate?.content?.parts?.length) {
      console.warn('[image/generate] No content parts in response');
      return res.status(502).json({ error: 'No image in response', safeMessage: 'Image generation did not return an image.' });
    }
    const part = candidate.content.parts.find((p) => p.inlineData);
    if (!part?.inlineData?.data) {
      const textPart = candidate.content.parts.find((p) => p.text);
      const hint = textPart?.text ? ` Model said: ${String(textPart.text).slice(0, 200)}` : '';
      console.warn('[image/generate] No inlineData; text part:', textPart?.text?.slice(0, 150));
      return res.status(502).json({
        error: 'No image in response',
        safeMessage: `Image generation did not return an image.${hint}`,
      });
    }
    const raw = part.inlineData.data;
    const image_base64 =
      typeof raw === 'string'
        ? raw
        : Buffer.from(Buffer.isBuffer(raw) ? raw : new Uint8Array(raw)).toString('base64');
    if (!image_base64 || image_base64.length < 100) {
      return res.status(502).json({ error: 'Invalid image data', safeMessage: 'Image generation returned empty or invalid data.' });
    }
    res.json({
      image_base64,
      mime_type: part.inlineData.mimeType || 'image/png',
      width: null,
      height: null,
      alt_text: sanitizeText(prompt).slice(0, 120),
    });
  } catch (err) {
    const raw = err?.message || String(err);
    console.error('[image/generate]', raw);
    const safeMessage =
      raw.includes('API key') ? 'Invalid or missing API key' :
      raw.includes('404') || raw.includes('not found') ? 'Image model not available. Check MODEL in .env (e.g. gemini-2.5-flash-image).' :
      raw.includes('429') || raw.includes('quota') ? 'Quota exceeded. Try again later.' :
      raw.length > 200 ? raw.slice(0, 200) + '…' : raw;
    const status = raw.includes('400') ? 400 : raw.includes('429') ? 429 : raw.includes('404') ? 404 : 500;
    res.status(status).json({ error: raw, safeMessage });
  }
});

module.exports = router;
