import { GoogleGenerativeAI } from '@google/generative-ai';
import { CSV_TOOL_DECLARATIONS } from './csvTools';
import { YOUTUBE_TOOL_DECLARATIONS } from './youtubeTools';

const genAI = new GoogleGenerativeAI(process.env.REACT_APP_GEMINI_API_KEY || '');

export const GEMINI_CHAT_MODEL_ID = process.env.REACT_APP_GEMINI_CHAT_MODEL || 'gemini-2.5-flash';
const MODEL = GEMINI_CHAT_MODEL_ID;

const SEARCH_TOOL = { googleSearch: {} };
const CODE_EXEC_TOOL = { codeExecution: {} };

export const CODE_KEYWORDS = /\b(plot|chart|graph|analyz|statistic|regression|correlat|histogram|visualiz|calculat|compute|run code|write code|execute|pandas|numpy|matplotlib|csv|data)\b/i;

const DATA_URL_REGEX = /data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+/gi;
const MAX_TEXT_FOR_MODEL_CHARS = 8000;

export function sanitizeTextForGemini(text) {
  if (text == null || typeof text !== 'string') return '';
  const stripped = text.replace(DATA_URL_REGEX, '[image omitted]');
  if (stripped !== text && process.env.NODE_ENV === 'development') {
    console.warn('[Gemini] Sanitizer: removed dataURL/base64 from text');
  }
  return stripped.slice(0, MAX_TEXT_FOR_MODEL_CHARS);
}

let cachedPrompt = null;

const MAX_SYSTEM_PROMPT_CHARS = 16000;

async function loadSystemPrompt() {
  if (cachedPrompt) return cachedPrompt;
  try {
    const res = await fetch('/prompt_chat.txt');
    const raw = res.ok ? (await res.text()).trim() : '';
    cachedPrompt = raw.length > MAX_SYSTEM_PROMPT_CHARS ? raw.slice(0, MAX_SYSTEM_PROMPT_CHARS) + '\n\n[System prompt truncated.]' : raw;
  } catch {
    cachedPrompt = '';
  }
  return cachedPrompt;
}

// Yields:
//   { type: 'text', text }           — streaming text chunks
//   { type: 'fullResponse', parts }  — when code was executed; replaces streamed text
//   { type: 'grounding', data }      — Google Search metadata
//
// fullResponse parts: { type: 'text'|'code'|'result'|'image', ... }
//
// useCodeExecution: pass true to use codeExecution tool (CSV/analysis),
//                   false (default) to use googleSearch tool.
// Note: Gemini does not support both tools simultaneously.
const MAX_HISTORY_MESSAGES = 24;
const MAX_HISTORY_MESSAGES_YOUTUBE = 12;
const MAX_HISTORY_MSG_CHARS = 1200;

export const streamChat = async function* (history, newMessage, imageParts = [], useCodeExecution = false) {
  const systemInstruction = await loadSystemPrompt();
  const tools = useCodeExecution ? [CODE_EXEC_TOOL] : [SEARCH_TOOL];
  const model = genAI.getGenerativeModel({
    model: MODEL,
    tools,
  });

  const recentHistory = history.length > MAX_HISTORY_MESSAGES ? history.slice(-MAX_HISTORY_MESSAGES) : history;
  const baseHistory = recentHistory.map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: sanitizeTextForGemini(m.content || '') }],
  }));

  const chatHistory = systemInstruction
    ? [
        {
          role: 'user',
          parts: [{ text: `Follow these instructions in every response:\n\n${systemInstruction}` }],
        },
        { role: 'model', parts: [{ text: "Got it! I'll follow those instructions." }] },
        ...baseHistory,
      ]
    : baseHistory;

  const chat = model.startChat({ history: chatHistory });

  const parts = [
    { text: newMessage },
    ...imageParts.map((img) => ({
      inlineData: { mimeType: img.mimeType || 'image/png', data: img.data },
    })),
  ].filter((p) => p.text !== undefined || p.inlineData !== undefined);

  const result = await chat.sendMessageStream(parts);

  // Stream text chunks for live display
  for await (const chunk of result.stream) {
    const chunkParts = chunk.candidates?.[0]?.content?.parts || [];
    for (const part of chunkParts) {
      if (part.text) yield { type: 'text', text: part.text };
    }
  }

  // After stream: inspect all response parts
  const response = await result.response;
  const allParts = response.candidates?.[0]?.content?.parts || [];

  const hasCodeExecution = allParts.some(
    (p) =>
      p.executableCode ||
      p.codeExecutionResult ||
      (p.inlineData && p.inlineData.mimeType?.startsWith('image/'))
  );

  if (hasCodeExecution) {
    // Build ordered structured parts to replace the streamed text
    const structuredParts = allParts
      .map((p) => {
        if (p.text) return { type: 'text', text: p.text };
        if (p.executableCode)
          return {
            type: 'code',
            language: p.executableCode.language || 'PYTHON',
            code: p.executableCode.code,
          };
        if (p.codeExecutionResult)
          return {
            type: 'result',
            outcome: p.codeExecutionResult.outcome,
            output: p.codeExecutionResult.output,
          };
        if (p.inlineData)
          return { type: 'image', mimeType: p.inlineData.mimeType, data: p.inlineData.data };
        return null;
      })
      .filter(Boolean);

    yield { type: 'fullResponse', parts: structuredParts };
  }

  // Grounding metadata (search sources)
  const grounding = response.candidates?.[0]?.groundingMetadata;
  if (grounding) {
    console.log('[Search grounding]', grounding);
    yield { type: 'grounding', data: grounding };
  }
};

// ── Function-calling chat for CSV tools ───────────────────────────────────────
// Gemini picks a tool + args → executeFn runs it client-side (free) → Gemini
// receives the result and returns a natural-language answer.
//
// executeFn(toolName, args) → plain JS object with the result
// Returns the final text response from the model.

export const chatWithCsvTools = async (history, newMessage, csvHeaders, executeFn) => {
  const systemInstruction = await loadSystemPrompt();
  const model = genAI.getGenerativeModel({
    model: MODEL,
    tools: [{ functionDeclarations: CSV_TOOL_DECLARATIONS }],
  });

  const recentHistory = history.length > MAX_HISTORY_MESSAGES ? history.slice(-MAX_HISTORY_MESSAGES) : history;
  const baseHistory = recentHistory.map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: sanitizeTextForGemini(m.content || '') }],
  }));

  const chatHistory = systemInstruction
    ? [
        {
          role: 'user',
          parts: [{ text: `Follow these instructions in every response:\n\n${systemInstruction}` }],
        },
        { role: 'model', parts: [{ text: "Got it! I'll follow those instructions." }] },
        ...baseHistory,
      ]
    : baseHistory;

  const chat = model.startChat({ history: chatHistory });

  const safeNewMessage = (newMessage || '').slice(0, 15000);
  const msgWithContext = csvHeaders?.length
    ? `[CSV columns: ${csvHeaders.join(', ')}]\n\n${safeNewMessage}`
    : safeNewMessage;

  let response = (await chat.sendMessage(msgWithContext)).response;

  // Accumulate chart payloads and a log of every tool call made
  const charts = [];
  const toolCalls = [];

  // Function-calling loop (Gemini may chain multiple tool calls)
  for (let round = 0; round < 5; round++) {
    const parts = response.candidates?.[0]?.content?.parts || [];
    const funcCall = parts.find((p) => p.functionCall);
    if (!funcCall) break;

    const { name, args } = funcCall.functionCall;
    console.log('[CSV Tool]', name, args);
    const toolResult = executeFn(name, args);
    console.log('[CSV Tool result]', toolResult);

    // Log the call for persistence
    toolCalls.push({ name, args, result: toolResult });

    // Capture chart payloads so the UI can render them
    if (toolResult?._chartType) {
      charts.push(toolResult);
    }

    response = (
      await chat.sendMessage([
        { functionResponse: { name, response: { result: toolResult } } },
      ])
    ).response;
  }

  return { text: response.text(), charts, toolCalls };
};

// Strip large payloads from tool result before sending back to the model (avoids token limit).
function safeResultForApi(toolResult) {
  if (toolResult?.image_base64) {
    return { success: true, alt_text: toolResult.alt_text || 'Image generated.', note: 'Image is displayed in the chat.' };
  }
  if (toolResult?._cardType === 'video_list' && Array.isArray(toolResult.videos)) {
    return { count: toolResult.videos?.length ?? 0, note: 'Videos are shown in the chat.' };
  }
  if (toolResult?._cardType === 'video') {
    return { title: toolResult.title, note: 'Video is shown in the chat.' };
  }
  if (toolResult?._chartType) return toolResult;
  if (toolResult?._cardType === 'stats') return toolResult;
  if (toolResult?._cardType === 'list') {
    const items = toolResult.items || [];
    const safe = items.length > 50 ? items.slice(0, 50) : items;
    return { field: toolResult.field, totalCount: toolResult.totalCount, showing: safe.length, items: safe, note: items.length > 50 ? 'List truncated to 50 for response; full list shown in chat.' : 'List displayed in chat.' };
  }
  if (toolResult?.error) return { error: toolResult.error };
  const str = JSON.stringify(toolResult);
  if (str.length > 4000) return { note: 'Result is displayed in the chat.', length: str.length };
  return toolResult;
}

// ── Function-calling chat for YouTube tools (generateImage, plot_metric_vs_time, play_video, compute_stats_json)
// executeFn(toolName, args) can return a Promise (e.g. for generateImage API call).
// Keep payload small to avoid 400 token limit (1M) on gemini-2.5-flash-lite.
export const chatWithYouTubeTools = async (history, newMessage, datasetContext, executeFn) => {
  const modelId = MODEL;
  if (process.env.NODE_ENV === 'development') {
    console.log('[Gemini YouTube] Model:', modelId);
  }

  const systemInstruction = await loadSystemPrompt();
  const noHistory = !history || history.length === 0;
  const systemCap = noHistory ? 2000 : 8000;
  const systemText = systemInstruction
    ? sanitizeTextForGemini(systemInstruction).slice(0, systemCap)
    : '';

  const model = genAI.getGenerativeModel({
    model: modelId,
    tools: [{ functionDeclarations: YOUTUBE_TOOL_DECLARATIONS }],
  });

  const recentHistory = history.length > MAX_HISTORY_MESSAGES_YOUTUBE
    ? history.slice(-MAX_HISTORY_MESSAGES_YOUTUBE)
    : history;
  const baseHistory = recentHistory.map((m) => {
    const raw = sanitizeTextForGemini(m.content || '');
    const capped = raw.length > MAX_HISTORY_MSG_CHARS ? raw.slice(0, MAX_HISTORY_MSG_CHARS) + ' [truncated]' : raw;
    return { role: m.role === 'user' ? 'user' : 'model', parts: [{ text: capped }] };
  });

  const chatHistory = systemText
    ? [
        { role: 'user', parts: [{ text: `Follow these instructions:\n\n${systemText}` }] },
        { role: 'model', parts: [{ text: "Got it! I'll follow those instructions." }] },
        ...baseHistory,
      ]
    : baseHistory;

  const chat = model.startChat({ history: chatHistory });
  const maxContextChars = 5000;
  const truncatedContext =
    datasetContext && datasetContext.length > maxContextChars
      ? datasetContext.slice(0, maxContextChars) + '\n\n[Context truncated.]'
      : sanitizeTextForGemini(datasetContext || '');
  const maxNewMessageChars = 5000;
  const safeNewMessage = sanitizeTextForGemini((newMessage || '').slice(0, maxNewMessageChars));
  const msgWithContext = truncatedContext ? `${truncatedContext}\n\n${safeNewMessage}` : safeNewMessage;

  const historyChars = chatHistory.reduce((sum, m) => sum + (m.parts?.[0]?.text?.length || 0), 0);
  const totalChars = historyChars + msgWithContext.length;
  if (process.env.NODE_ENV === 'development') {
    console.log('[Gemini YouTube] Sending to', modelId, '—', 'history:', chatHistory.length, 'msgs,', historyChars, 'chars;', 'new message:', msgWithContext.length, 'chars;', 'total:', totalChars, 'chars');
    if (totalChars > 25000) console.warn('[Gemini YouTube] Total text > 25k chars — risk of token limit.');
  }

  let response = (await chat.sendMessage(msgWithContext)).response;

  const charts = [];
  const toolCalls = [];
  const toolResults = []; // for image/video/stats cards

  for (let round = 0; round < 8; round++) {
    const parts = response.candidates?.[0]?.content?.parts || [];
    const funcCall = parts.find((p) => p.functionCall);
    if (!funcCall) break;

    const { name, args } = funcCall.functionCall;
    const toolResult = await Promise.resolve(executeFn(name, args || {}));
    toolCalls.push({ name, args: args || {}, result: toolResult });
    if (toolResult?._chartType) charts.push(toolResult);
    if (toolResult?._cardType === 'video_list' && Array.isArray(toolResult.videos)) {
      toolResult.videos.forEach((v) => toolResults.push({ type: 'video', ...v }));
    } else if (toolResult?._cardType) {
      toolResults.push({ type: toolResult._cardType, ...toolResult });
    }
    if (toolResult?.image_base64) toolResults.push({ type: 'image', ...toolResult });

    const payloadForApi = safeResultForApi(toolResult);
    if (process.env.NODE_ENV === 'development') {
      console.log('[Gemini YouTube] Round', round + 1, 'tool', name, '→ result to model:', JSON.stringify(payloadForApi).length, 'chars (image/base64 stripped)');
    }
    response = (
      await chat.sendMessage([
        { functionResponse: { name, response: { result: payloadForApi } } },
      ])
    ).response;
  }

  return { text: response.text(), charts, toolCalls, toolResults };
};
