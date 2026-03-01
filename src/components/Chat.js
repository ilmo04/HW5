import { useState, useEffect, useRef, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { streamChat, chatWithCsvTools, chatWithYouTubeTools, CODE_KEYWORDS, sanitizeTextForGemini } from '../services/gemini';
import { parseCsvToRows, executeTool, computeDatasetSummary, enrichWithEngagement, buildSlimCsv } from '../services/csvTools';
import {
  executePlotMetricVsTime,
  executePlayVideo,
  executeComputeStatsJson,
  executeListTitles,
} from '../services/youtubeTools';
import { generateImage, getJsonChatInputFileUrl, describeImageToPrompt, uploadDataset, saveJsonChatInput } from '../services/youtubeApi';
import { buildMinimalYouTubePrompt } from '../services/youtubePromptBuilder';
import {
  getSessions,
  createSession,
  deleteSession,
  saveMessage,
  loadMessages,
} from '../services/firebaseApi';
import EngagementChart from './EngagementChart';
import ImageCard from './ImageCard';
import ChartCard from './ChartCard';
import VideoCard from './VideoCard';
import StatsCard from './StatsCard';
import Modal from './Modal';
import './Chat.css';

// ── Helpers ───────────────────────────────────────────────────────────────────

const chatTitle = () => {
  const d = new Date();
  return `Chat · ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

// Encode a string to base64 safely (handles unicode/emoji in tweet text etc.)
const toBase64 = (str) => {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
};

const parseCSV = (text) => {
  const lines = text.split('\n').filter((l) => l.trim());
  if (!lines.length) return null;
  const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const rowCount = lines.length - 1;

  // Short human-readable preview (header + first 5 rows) for context
  const preview = lines.slice(0, 6).join('\n');

  // Full CSV as base64 — avoids ALL string-escaping issues in Python code execution
  // (tweet text with quotes, apostrophes, emojis, etc. all break triple-quoted strings)
  const raw = text.length > 500000 ? text.slice(0, 500000) : text;
  const base64 = toBase64(raw);
  const truncated = text.length > 500000;

  return { headers, rowCount, preview, base64, truncated };
};

// Extract plain text from a message (for history only — never returns base64)
const messageText = (m) => {
  if (m.parts) return m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  return m.content || '';
};

/**
 * Last user-provided image: newest user message (by array order) that has image attachments,
 * then the last image in that message's attachments. Only user messages count; AI-generated images are ignored.
 * Returns null if none. Used for "Use last image" and generateImageFromLastImage.
 */
export function getLastUserImage(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    const attachments = m.images;
    if (!Array.isArray(attachments) || attachments.length === 0) continue;
    const img = attachments[attachments.length - 1];
    const data = img?.data;
    const mimeType = img?.mimeType || 'image/png';
    if (!data || !mimeType.startsWith('image/')) continue;
    return {
      messageId: m.id,
      index: attachments.length - 1,
      data,
      mimeType,
      name: img.name || undefined,
    };
  }
  return null;
}

// ── Structured part renderer (code execution responses) ───────────────────────

function StructuredParts({ parts }) {
  return (
    <>
      {parts.map((part, i) => {
        if (part.type === 'text' && part.text?.trim()) {
          return (
            <div key={i} className="part-text">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{part.text}</ReactMarkdown>
            </div>
          );
        }
        if (part.type === 'code') {
          return (
            <div key={i} className="part-code">
              <div className="part-code-header">
                <span className="part-code-lang">
                  {part.language === 'PYTHON' ? 'Python' : part.language}
                </span>
              </div>
              <pre className="part-code-body">
                <code>{part.code}</code>
              </pre>
            </div>
          );
        }
        if (part.type === 'result') {
          const ok = part.outcome === 'OUTCOME_OK';
          return (
            <div key={i} className="part-result">
              <div className="part-result-header">
                <span className={`part-result-badge ${ok ? 'ok' : 'err'}`}>
                  {ok ? '✓ Output' : '✗ Error'}
                </span>
              </div>
              <pre className="part-result-body">{part.output}</pre>
            </div>
          );
        }
        if (part.type === 'image') {
          return (
            <img
              key={i}
              src={`data:${part.mimeType};base64,${part.data}`}
              alt="Generated plot"
              className="part-image"
            />
          );
        }
        return null;
      })}
    </>
  );
}

const CHAT_STORAGE_KEY_SESSION = 'chatapp_chat_active_session';
const CHAT_STORAGE_KEY_DRAFT_MESSAGES = 'chatapp_chat_draft_messages';
const CHAT_STORAGE_KEY_FILE_CONTEXT = 'chatapp_chat_file_context';
const CHAT_STORAGE_KEY_LOADED_SESSIONS = 'chatapp_loaded_sessions';
const MAX_FILE_CONTEXT_STORAGE_BYTES = 1.5 * 1024 * 1024; // 1.5MB cap for sessionStorage

/** Log each step of file submit + refresh for debugging (filter console by "FileTrace") */
function fileTrace(step, detail = {}) {
  const ts = new Date().toISOString().slice(11, 23);
  console.log(`[FileTrace] ${ts} ${step}`, detail);
}

/** Persist file context to sessionStorage immediately (so Strict Mode remount or any remount doesn't lose it before useEffect runs) */
function persistFileContextNow(username, partial) {
  if (!username || !partial) return;
  try {
    const key = `${CHAT_STORAGE_KEY_FILE_CONTEXT}_${username}`;
    const merged = {};
    if (partial.youtube) merged.youtube = partial.youtube;
    if (partial.json) merged.json = partial.json;
    if (!merged.youtube && !merged.json) {
      sessionStorage.removeItem(key);
      return;
    }
    const str = JSON.stringify(merged);
    if (str.length <= MAX_FILE_CONTEXT_STORAGE_BYTES) sessionStorage.setItem(key, str);
  } catch (_) {}
}

// ── Main component ────────────────────────────────────────────────────────────

export default function Chat({ user, onLogout }) {
  const username = user?.username ?? '';
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionIdState] = useState(null);
  const [messages, setMessages] = useState([]);

  useEffect(() => {
    const threadId = activeSessionId;
    fileTrace('MOUNT: Chat montado', { threadId, time: Date.now() });
    return () => {
      fileTrace('UNMOUNT: Chat desmontado (antes do refresh/remount)', { threadId, time: Date.now() });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setActiveSessionId = (id) => {
    setActiveSessionIdState(id);
    try {
      sessionStorage.setItem(`${CHAT_STORAGE_KEY_SESSION}_${username}`, id == null ? '' : String(id));
    } catch (_) {}
  };
  const [input, setInput] = useState('');
  const [images, setImages] = useState([]);
  const [csvContext, setCsvContext] = useState(null);     // pending attachment chip
  const [sessionCsvRows, setSessionCsvRows] = useState(null);    // parsed rows for JS tools
  const [sessionCsvHeaders, setSessionCsvHeaders] = useState(null); // headers for tool routing
  const [csvDataSummary, setCsvDataSummary] = useState(null);    // auto-computed column stats summary
  const [sessionSlimCsv, setSessionSlimCsv] = useState(null);   // key-columns CSV string sent directly to Gemini
  const [youtubeDataset, setYoutubeDataset] = useState(null);    // { name, videos: [], uploadId? }
  const [youtubeDatasetError, setYoutubeDatasetError] = useState(null);
  const [uploadedJsonContext, setUploadedJsonContext] = useState(null); // { name, sizeKB, type, summary, keysCountOrLength } for generic JSON
  const [uploadedJsonError, setUploadedJsonError] = useState(null);
  const [streaming, setStreaming] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [modalContent, setModalContent] = useState(null);       // { type: 'image'|'chart', data } for enlarge modal

  const lastUserImage = useMemo(() => getLastUserImage(messages), [messages]);
  /** Anexar e drag só disponíveis antes do usuário enviar qualquer mensagem */
  const canAttachOrDrop = !messages.some((m) => m.role === 'user');
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(false);
  const fileInputRef = useRef(null);
  const FILE_CONTEXT_KEEP_MS = 15000;
  const fileContextRef = useRef({
    json: null, youtube: null, csv: null,
    csvRows: null, csvHeaders: null, csvSummary: null, slimCsv: null,
    jsonSetAt: 0, youtubeSetAt: 0, csvSetAt: 0,
  });
  // Prevent click-after-drop from switching session (browser can fire click on drop target)
  const hydrationRunRef = useRef(false);

  // Restore file state from ref if something cleared it (same mount only; ref is lost on remount)
  useEffect(() => {
    const now = Date.now();
    const r = fileContextRef.current;
    if (!uploadedJsonContext && r.json && now - r.jsonSetAt < FILE_CONTEXT_KEEP_MS) {
      setUploadedJsonContext(r.json);
    }
    if (!youtubeDataset?.videos?.length && r.youtube && now - r.youtubeSetAt < FILE_CONTEXT_KEEP_MS) {
      setYoutubeDataset(r.youtube);
    }
    if (!csvContext && r.csv && now - r.csvSetAt < FILE_CONTEXT_KEEP_MS) {
      setCsvContext(r.csv);
      if (r.csvRows) setSessionCsvRows(r.csvRows);
      if (r.csvHeaders) setSessionCsvHeaders(r.csvHeaders);
      if (r.csvSummary) setCsvDataSummary(r.csvSummary);
      if (r.slimCsv) setSessionSlimCsv(r.slimCsv);
    }
  }, [uploadedJsonContext, youtubeDataset, csvContext]);

  // On login: load sessions from DB; restore last session/draft, file context, and loaded badges so remount doesn't lose conversation or loaded file.
  // Hydration runs on mount and when username changes (e.g. after refresh).
  useEffect(() => {
    fileTrace('REFRESH/HYDRATE: início (useEffect dependente de username)', { username });
    hydrationRunRef.current = true;
    const init = async () => {
      fileTrace('REFRESH/HYDRATE: 1. Buscando sessões no Firebase (getSessions)', {});
      const list = await getSessions(username);
      fileTrace('REFRESH/HYDRATE: 2. Sessões recebidas', { count: list?.length ?? 0 });
      try {
        const loadedRaw = sessionStorage.getItem(`${CHAT_STORAGE_KEY_LOADED_SESSIONS}_${username}`);
        const loadedIds = loadedRaw ? JSON.parse(loadedRaw) : {};
        const listWithLoaded = list.map((s) => ({ ...s, isLoaded: !!loadedIds[s.id] }));
        setSessions((prev) => {
          const serverIds = new Set(listWithLoaded.map((s) => s.id));
          const localOnly = prev.filter((s) => !serverIds.has(s.id));
          const next = localOnly.length ? [...localOnly, ...listWithLoaded] : listWithLoaded;
          fileTrace('REFRESH/HYDRATE: 3. setSessions (merge com loaded badges)', { count: next.length });
          return next;
        });
      } catch (_) {
        setSessions((prev) => prev.length ? prev : list);
      }
      try {
        const saved = sessionStorage.getItem(`${CHAT_STORAGE_KEY_SESSION}_${username}`);
        const id = (saved === '' || saved == null) ? 'new' : saved;
        const valid = id === 'new' || list.some((s) => String(s.id) === String(id));
        fileTrace('REFRESH/HYDRATE: 4. Sessão ativa restaurada do sessionStorage', { savedId: id, valid });
        if (valid) {
          setActiveSessionIdState(id);
          if (id === 'new') {
            const raw = sessionStorage.getItem(`${CHAT_STORAGE_KEY_DRAFT_MESSAGES}_${username}`);
            if (raw) {
              try {
                const draft = JSON.parse(raw);
                if (Array.isArray(draft) && draft.length > 0) {
                  setMessages((current) => {
                    if (current.length > draft.length) {
                      fileTrace('REFRESH/HYDRATE: 5a. setMessages SKIP (draft): current > draft', { current: current.length, draft: draft.length });
                      return current;
                    }
                    fileTrace('REFRESH/HYDRATE: 5a. setMessages: restaurando draft do sessionStorage', { messagesCount: draft.length });
                    return draft;
                  });
                }
              } catch (_) {}
            }
          } else {
            fileTrace('REFRESH/HYDRATE: 5b. loadMessages(id) — buscando mensagens da sessão no Firebase', { id });
            loadMessages(id).then((loaded) => {
              setMessages((current) => {
                if (current.length > loaded.length) {
                  fileTrace('REFRESH/HYDRATE: 5b. setMessages SKIP (loadMessages): current > loaded', { current: current.length, loaded: loaded.length });
                  return current;
                }
                // Não sobrescrever se acabamos de adicionar "File loaded" (drop/anexo): a promise do Firebase
                // pode resolver depois e apagaria a mensagem proativa.
                const hasProactive = current.some(
                  (m) => m.id?.startsWith('a-proactive-') || (m.content && m.content.includes('File loaded'))
                );
                if (hasProactive && loaded.length >= 0) {
                  const toKeep = current.filter(
                    (m) => m.id?.startsWith('a-proactive-') || (m.content && m.content.includes('File loaded'))
                  );
                  const merged = [...loaded, ...toKeep];
                  fileTrace('REFRESH/HYDRATE: 5b. setMessages: merge (Firebase + mensagem File loaded)', {
                    loaded: loaded.length,
                    toKeep: toKeep.length,
                    merged: merged.length,
                  });
                  return merged;
                }
                fileTrace('REFRESH/HYDRATE: 5b. setMessages: mensagens restauradas do Firebase', { messagesCount: loaded.length });
                return loaded;
              });
            });
          }
          try {
            const stored = sessionStorage.getItem(`${CHAT_STORAGE_KEY_FILE_CONTEXT}_${username}`);
            if (stored) {
              const parsed = JSON.parse(stored);
              if (parsed.youtube && parsed.youtube.name && Array.isArray(parsed.youtube.videos)) {
                setYoutubeDataset(parsed.youtube);
                fileContextRef.current.youtube = parsed.youtube;
                fileContextRef.current.youtubeSetAt = Date.now();
                fileTrace('REFRESH/HYDRATE: 6. File context restaurado (YouTube) do sessionStorage', { name: parsed.youtube.name, videos: parsed.youtube.videos?.length });
              }
              if (parsed.json && parsed.json.name) {
                setUploadedJsonContext(parsed.json);
                fileContextRef.current.json = parsed.json;
                fileContextRef.current.jsonSetAt = Date.now();
                fileTrace('REFRESH/HYDRATE: 6. File context restaurado (JSON) do sessionStorage', { name: parsed.json.name });
              }
            } else {
              fileTrace('REFRESH/HYDRATE: 6. Nenhum file context no sessionStorage', {});
            }
          } catch (_) {}
        } else {
          setActiveSessionId('new');
        }
        fileTrace('REFRESH/HYDRATE: fim', {});
      } catch (_) {
        setActiveSessionId('new');
      }
    };
    init();
  }, [username]);

  // Persist file context to sessionStorage so remount/refresh keeps the loaded file (same conversation)
  useEffect(() => {
    if (!username) return;
    try {
      const payload = {};
      if (youtubeDataset?.name && Array.isArray(youtubeDataset.videos)) {
        payload.youtube = youtubeDataset;
      }
      if (uploadedJsonContext?.name) {
        payload.json = uploadedJsonContext;
      }
      if (Object.keys(payload).length === 0) {
        sessionStorage.removeItem(`${CHAT_STORAGE_KEY_FILE_CONTEXT}_${username}`);
        return;
      }
      const str = JSON.stringify(payload);
      if (str.length <= MAX_FILE_CONTEXT_STORAGE_BYTES) {
        sessionStorage.setItem(`${CHAT_STORAGE_KEY_FILE_CONTEXT}_${username}`, str);
      }
    } catch (_) {}
  }, [username, youtubeDataset, uploadedJsonContext]);

  // When user just downloaded JSON from YouTube tab: feed that JSON into this chat (last used)
  useEffect(() => {
    if (!username) return;
    try {
      if (localStorage.getItem('chatapp_feed_chat_with_last_yt_json') !== '1') return;
      localStorage.removeItem('chatapp_feed_chat_with_last_yt_json');
    } catch (_) {
      return;
    }
    const feed = async () => {
      try {
        const url = getJsonChatInputFileUrl();
        const res = await fetch(url);
        if (!res.ok) return;
        const data = await res.json();
        const videos = parseYouTubeJson(data);
        if (videos && videos.length >= 0) {
          const payload = { name: 'JSON_chat_input.json', videos };
          setYoutubeDataset(payload);
          setYoutubeDatasetError(null);
          setUploadedJsonContext(null);
          setUploadedJsonError(null);
          fileContextRef.current.youtube = payload;
          fileContextRef.current.youtubeSetAt = Date.now();
          fileContextRef.current.json = null;
          appendProactiveFileMessage([`your YouTube dataset **JSON_chat_input.json** (${videos.length} videos).`]);
        }
      } catch (_) {}
    };
    feed();
  }, [username]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Persist draft messages when on 'new' so reload/remount can restore conversation
  useEffect(() => {
    if (activeSessionId !== 'new' || !username) return;
    try {
      sessionStorage.setItem(`${CHAT_STORAGE_KEY_DRAFT_MESSAGES}_${username}`, JSON.stringify(messages));
    } catch (_) {}
  }, [activeSessionId, username, messages]);

  // Persist which sessions have "Loaded" badge so refresh restores it
  useEffect(() => {
    if (!username || !sessions.length) return;
    try {
      const ids = {};
      sessions.filter((s) => s.isLoaded).forEach((s) => { ids[s.id] = true; });
      sessionStorage.setItem(`${CHAT_STORAGE_KEY_LOADED_SESSIONS}_${username}`, JSON.stringify(ids));
    } catch (_) {}
  }, [username, sessions]);

  useEffect(() => {
    if (!openMenuId) return;
    const handler = () => setOpenMenuId(null);
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [openMenuId]);


  // ── Session management ──────────────────────────────────────────────────────

  const clearFileContextRef = () => {
    fileContextRef.current = {
      json: null, youtube: null, csv: null,
      csvRows: null, csvHeaders: null, csvSummary: null, slimCsv: null,
      jsonSetAt: 0, youtubeSetAt: 0, csvSetAt: 0,
    };
  };

  const handleNewChat = () => {
    setActiveSessionId('new');
    setMessages([]);
    setInput('');
    setImages([]);
    setCsvContext(null);
    setSessionCsvRows(null);
    setSessionCsvHeaders(null);
    setYoutubeDataset(null);
    setUploadedJsonContext(null);
    setUploadedJsonError(null);
    clearFileContextRef();
  };

  const handleSelectSession = (sessionId) => {
    if (sessionId === activeSessionId) return;
    setActiveSessionId(sessionId);
    setMessages([]);
    if (sessionId !== 'new') loadMessages(sessionId).then(setMessages);
    setInput('');
    setImages([]);
    setCsvContext(null);
    setSessionCsvRows(null);
    setSessionCsvHeaders(null);
    setYoutubeDataset(null);
    setUploadedJsonContext(null);
    setUploadedJsonError(null);
    clearFileContextRef();
  };

  const handleDeleteSession = async (sessionId, e) => {
    e.stopPropagation();
    setOpenMenuId(null);
    await deleteSession(sessionId);
    const remaining = sessions.filter((s) => s.id !== sessionId);
    setSessions(remaining);
    if (activeSessionId === sessionId) {
      const nextId = remaining.length > 0 ? remaining[0].id : 'new';
      setActiveSessionId(nextId);
      setMessages([]);
      if (nextId !== 'new') loadMessages(nextId).then(setMessages);
    }
  };

  // ── File handling (drag-and-drop + attach button) ─────────────────────────

  const fileToBase64 = (file) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result.split(',')[1]);
      r.onerror = reject;
      r.readAsDataURL(file);
    });

  const fileToText = (file) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsText(file);
    });

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer?.types?.includes?.('Files')) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(true);
    }
  };

  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer?.types?.includes?.('Files')) setDragOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = [...(e.dataTransfer?.files || [])];
    fileTrace('1. handleDrop: arquivo(s) solto(s) na área do chat', { count: files.length, names: files.map((f) => f.name), activeSessionId });
    if (!files.length) return;
    try {
      await handleDropProcess(files);
    } catch (err) {
      try {
        setUploadedJsonError(err?.message || 'Failed to process file');
      } catch (_) {}
    }
  };

  const handleFileSelect = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const files = [...(e.target?.files || [])];
    if (e.target) e.target.value = '';
    fileTrace('1. handleFileSelect: anexo escolhido pelo botão 📎', { count: files.length, names: files.map((f) => f.name), activeSessionId });
    if (!files.length) return;
    try {
      await handleDropProcess(files);
    } catch (err) {
      try {
        setUploadedJsonError(err?.message || 'Failed to process file');
      } catch (_) {}
    }
  };

  const handleDropProcess = async (files) => {
    const csvFiles = files.filter((f) => f.name.endsWith('.csv') || f.type === 'text/csv');
    const jsonFiles = files.filter((f) => f.name.endsWith('.json') || f.type === 'application/json');
    const imageFiles = files.filter((f) => f.type?.startsWith?.('image/'));

    fileTrace('2. handleDropProcess: classificação dos arquivos', { json: jsonFiles.length, csv: csvFiles.length, image: imageFiles.length });

    const qualifyParts = [];

    try {
      if (jsonFiles.length > 0) {
        const file = jsonFiles[0];
        setYoutubeDatasetError(null);
        setUploadedJsonError(null);
        fileTrace('3a. JSON: lendo e parseando arquivo', { name: file.name, size: file.size });
        try {
          const text = await fileToText(file);
          const sizeKB = (file.size / 1024).toFixed(1);
          let data;
          try {
            data = JSON.parse(text);
          } catch (parseErr) {
            fileTrace('3a. JSON: erro de parse', { error: parseErr.message });
            setUploadedJsonError(`Invalid JSON: ${parseErr.message || 'parse error'}`);
            return;
          }
          const videos = parseYouTubeJson(data);
          if (videos && videos.length >= 0) {
            fileTrace('3b. JSON detectado como dataset YouTube', { videosCount: videos.length });
            const payload = { name: file.name, videos };
            setYoutubeDataset(payload);
            setUploadedJsonContext(null);
            fileContextRef.current.youtube = payload;
            fileContextRef.current.youtubeSetAt = Date.now();
            fileContextRef.current.json = null;
            persistFileContextNow(username, { youtube: payload });
            fileTrace('4. persistFileContextNow: gravando contexto YouTube no sessionStorage', { key: `chatapp_chat_file_context_${username}` });
            qualifyParts.push(`your YouTube dataset **${file.name}** (${videos.length} videos).`);
            try {
              fileTrace('5. Enviando para backend: uploadDataset + saveJsonChatInput', {});
              await uploadDataset(username, videos);
              await saveJsonChatInput(videos);
              fileTrace('5. Backend respondeu OK', {});
            } catch (_) {}
          } else {
            const type = Array.isArray(data) ? 'array' : typeof data === 'object' ? 'object' : typeof data;
            const keysCountOrLength = Array.isArray(data) ? data.length : (data && typeof data === 'object' ? Object.keys(data).length : 0);
            const summary = summarizeGenericJson(data);
            setYoutubeDataset(null);
            if (!summary || String(summary).trim().length === 0) {
              setUploadedJsonError('File could not be read as context for chat');
              return;
            }
            fileTrace('3c. JSON genérico (não-YouTube): resumindo e guardando contexto', { type, keysCountOrLength });
            const payload = { name: file.name, sizeKB, type, keysCountOrLength, summary };
            setUploadedJsonContext(payload);
            fileContextRef.current.json = payload;
            fileContextRef.current.jsonSetAt = Date.now();
            fileContextRef.current.youtube = null;
            persistFileContextNow(username, { json: payload });
            fileTrace('4. persistFileContextNow: gravando contexto JSON no sessionStorage', {});
            qualifyParts.push(`your JSON file **${file.name}** (${type}, ${keysCountOrLength} ${type === 'array' ? 'items' : 'keys'}, ${sizeKB} KB).`);
          }
        } catch (err) {
          setUploadedJsonError(err.message || 'Failed to read file');
        }
      }

      if (csvFiles.length > 0) {
        const file = csvFiles[0];
        fileTrace('3d. CSV: lendo e parseando', { name: file.name });
        const text = await fileToText(file);
        const parsed = parseCSV(text);
        if (parsed) {
          const csvPayload = { name: file.name, ...parsed };
          setCsvContext(csvPayload);
          const raw = parseCsvToRows(text);
          const { rows, headers } = enrichWithEngagement(raw.rows, raw.headers);
          const summary = computeDatasetSummary(rows, headers);
          const slim = buildSlimCsv(rows, headers);
          setSessionCsvHeaders(headers);
          setSessionCsvRows(rows);
          setCsvDataSummary(summary);
          setSessionSlimCsv(slim);
          fileContextRef.current.csv = csvPayload;
          fileContextRef.current.csvRows = rows;
          fileContextRef.current.csvHeaders = headers;
          fileContextRef.current.csvSummary = summary;
          fileContextRef.current.slimCsv = slim;
          fileContextRef.current.csvSetAt = Date.now();
          fileTrace('3e. CSV: processado (rows, headers, summary, slim)', { rowCount: parsed.rowCount, headers: parsed.headers?.length });
          qualifyParts.push(`your CSV file **${file.name}** (${parsed.rowCount} rows, ${parsed.headers?.length ?? 0} columns).`);
        }
      }

      if (imageFiles.length > 0) {
        fileTrace('3f. Imagem(ns): convertendo para base64', { count: imageFiles.length });
        const newImages = await Promise.all(
          imageFiles.map(async (f) => ({
            data: await fileToBase64(f),
            mimeType: f.type,
            name: f.name,
          }))
        );
        setImages((prev) => [...prev, ...newImages]);
        qualifyParts.push(`${newImages.length} image(s).`);
      }

      if (qualifyParts.length > 0) {
        fileTrace('6. appendProactiveFileMessage: adicionando mensagem "File loaded" ao chat', { qualifyParts, messagesLength: 'prev+1' });
        appendProactiveFileMessage(qualifyParts);
        if (activeSessionId && activeSessionId !== 'new') {
          setSessions((prev) => prev.map((s) => (s.id === activeSessionId ? { ...s, isLoaded: true } : s)));
          fileTrace('7. Sessão atual marcada como isLoaded=true', { activeSessionId });
        }
        fileTrace('8. handleDropProcess concluído', {});
      }
    } catch (err) {
      fileTrace('ERRO em handleDropProcess', { error: err?.message });
      setUploadedJsonError(err?.message || 'Failed to process file');
    }
  };

  // ── Stop generation ─────────────────────────────────────────────────────────

  // Build a short summary for generic JSON (for AI context); cap length to avoid huge prompts
  const summarizeGenericJson = (data, maxLen = 2000) => {
    if (data == null) return 'null';
    if (Array.isArray(data)) {
      const len = data.length;
      const sample = data[0];
      const keys = sample && typeof sample === 'object' && !Array.isArray(sample) ? Object.keys(sample).join(', ') : '—';
      let out = `Array of ${len} items. First item keys: ${keys}.`;
      if (len > 0 && sample && typeof sample === 'object') {
        const sampleStr = JSON.stringify(sample).slice(0, 300);
        out += ` Sample: ${sampleStr}${JSON.stringify(sample).length > 300 ? '…' : ''}`;
      }
      return out.slice(0, maxLen);
    }
    if (typeof data === 'object') {
      const keys = Object.keys(data).join(', ');
      const preview = JSON.stringify(data).slice(0, maxLen - 50);
      return `Object with keys: ${keys}. Preview: ${preview}${JSON.stringify(data).length > maxLen - 50 ? '…' : ''}`;
    }
    return String(data).slice(0, maxLen);
  };

  const parseYouTubeJson = (obj) => {
    if (!Array.isArray(obj)) return null;
    return obj.map((v) => ({
      title: v?.title ?? null,
      description: v?.description ?? null,
      transcript: v?.transcript ?? null,
      duration: v?.duration ?? null,
      release_date: v?.release_date ?? null,
      views: v?.views ?? null,
      likes: v?.likes ?? null,
      comments: v?.comments ?? null,
      video_url: v?.video_url ?? null,
      thumbnail_url: v?.thumbnail_url ?? null,
    }));
  };

  const buildProactiveFileMessage = (firstName, parts) => {
    const name = firstName || username || 'there';
    const qual = parts.length ? parts.join(' ') : 'your file';
    const toolLines = [];
    if (parts.some((p) => p.includes('YouTube') || p.includes('videos')))
      toolLines.push('**YouTube dataset main tools:**\n- generate images\n- plot metrics over time\n- play videos\n- compute statistics');
    if (parts.some((p) => p.includes('JSON')))
      toolLines.push('**JSON:** summarize, analyze structure, filter or search, answer questions using it as context.');
    if (parts.some((p) => p.includes('CSV') || p.includes('rows')))
      toolLines.push('**CSV:** analyze columns, run Python (charts, statistics), or use built-in tools.');
    if (parts.some((p) => p.includes('image')))
      toolLines.push('**Images:** describe, compare, or use in follow-up analysis.');
    if (!toolLines.length) toolLines.push('I can analyze, summarize, or help you work with this content.');
    const tools = toolLines.join('\n\n');
    return `Hi ${name}, I've received ${qual}\n\nWhat would you like to do next? I can:\n\n${tools}`;
  };

  const appendProactiveFileMessage = (qualifyParts) => {
    if (!qualifyParts.length || !username) return;
    const fileLoadedLine = qualifyParts.length ? `File loaded: ${qualifyParts.join(' ').replace(/\*\*/g, '')}. Ready for chat.\n\n` : '';
    const content = fileLoadedLine + buildProactiveFileMessage(user?.firstName, qualifyParts);
    const newMsg = { id: `a-proactive-${Date.now()}`, role: 'model', content, timestamp: new Date().toISOString() };
    fileTrace('6b. appendProactiveFileMessage: agendando setMessages (setTimeout 0)', { newMsgId: newMsg.id });
    // Defer so this runs after all other setState from file processing (setYoutubeDataset, setImages, etc.)
    setTimeout(() => {
      setMessages((prev) => {
        const next = [...prev, newMsg];
        try {
          sessionStorage.setItem(`${CHAT_STORAGE_KEY_DRAFT_MESSAGES}_${username}`, JSON.stringify(next));
        } catch (_) {}
        fileTrace('6c. appendProactiveFileMessage: setMessages executado; draft salvo no sessionStorage', { messagesLength: next.length });
        return next;
      });
    }, 0);
  };

  // ── Stop generation ─────────────────────────────────────────────────────────

  const handlePaste = async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItems = items.filter((item) => item.type.startsWith('image/'));
    if (!imageItems.length) return;
    e.preventDefault();
    const newImages = await Promise.all(
      imageItems.map(
        (item) =>
          new Promise((resolve) => {
            const file = item.getAsFile();
            if (!file) return resolve(null);
            const reader = new FileReader();
            reader.onload = () =>
              resolve({ data: reader.result.split(',')[1], mimeType: file.type, name: 'pasted-image' });
            reader.readAsDataURL(file);
          })
      )
    );
    setImages((prev) => [...prev, ...newImages.filter(Boolean)]);
  };

  const handleStop = () => {
    abortRef.current = true;
  };

  // ── Send message ────────────────────────────────────────────────────────────

  const handleSend = async () => {
    const text = input.trim();
    if ((!text && !images.length && !csvContext && !uploadedJsonContext && !youtubeDataset?.videos?.length) || streaming || !activeSessionId) return;

    // Lazily create the session in DB on the very first message
    let sessionId = activeSessionId;
    if (sessionId === 'new') {
      const title = chatTitle();
      const { id } = await createSession(username, 'lisa', title);
      sessionId = id;
      setActiveSessionId(id);
      const hasLoadedFile = !!(youtubeDataset?.videos?.length || uploadedJsonContext || csvContext);
      setSessions((prev) => [{ id, agent: 'lisa', title, createdAt: new Date().toISOString(), messageCount: 0, isLoaded: hasLoadedFile }, ...prev]);
    }

    // ── Routing intent ──
    const PYTHON_ONLY_KEYWORDS = /\b(regression|scatter|histogram|seaborn|matplotlib|numpy|time.?series|heatmap|box.?plot|violin|distribut|linear.?model|logistic|forecast|trend.?line)\b/i;
    const wantPythonOnly = PYTHON_ONLY_KEYWORDS.test(text);
    const wantCode = CODE_KEYWORDS.test(text) && !sessionCsvRows;
    const capturedCsv = csvContext;
    const hasCsvInSession = !!sessionCsvRows || !!capturedCsv;
    const needsBase64 = !!capturedCsv && wantPythonOnly;
    const useTools = !!sessionCsvRows && !wantPythonOnly && !wantCode && !capturedCsv;
    const useCodeExecution = wantPythonOnly || wantCode;
    const wantsYouTubeChartOrVideo =
      /plot|gr[aá]fico|views?\s*over\s*time|metric\s*over|chart|video|play\s*video|most\s*viewed|engagement|stats\s*for|estat[ií]sticas|evolu[cç][aã]o|tend[eê]ncia/i.test(
        text || ''
      );
    const useYouTubeTools =
      !!youtubeDataset?.videos?.length &&
      !useCodeExecution &&
      (!useTools || wantsYouTubeChartOrVideo);

    // ── Build prompt ─────────────────────────────────────────────────────────
    const MAX_SLIM_CSV_CHARS = 28000;
    const MAX_JSON_CONTEXT_CHARS = 3500;
    const MAX_CSV_BASE64_CHARS = 120000;
    const sessionSummary = csvDataSummary || '';
    const slimCsvTruncated =
      sessionSlimCsv && sessionSlimCsv.length > MAX_SLIM_CSV_CHARS
        ? sessionSlimCsv.slice(0, MAX_SLIM_CSV_CHARS) + '\n\n[CSV truncated to fit token limit.]'
        : sessionSlimCsv;
    const slimCsvBlock = slimCsvTruncated
      ? `\n\nFull dataset (key columns):\n\`\`\`csv\n${slimCsvTruncated}\n\`\`\``
      : '';

    const youtubeSummary =
      useYouTubeTools && youtubeDataset?.videos?.length
        ? (() => {
            const vs = youtubeDataset.videos;
            const sample = vs.slice(0, 8).map((v) => (v.title || v.video_url || 'Untitled').slice(0, 60)).join(' | ');
            const rest = vs.length > 8 ? ` (and ${vs.length - 8} more)` : '';
            const keys = vs[0] && typeof vs[0] === 'object' ? Object.keys(vs[0]).filter((k) => !k.startsWith('_')).join(', ') : 'title, video_url, ...';
            return `Sample titles: ${sample}${rest}. Fields per video: ${keys}.`;
          })()
        : '';
    const youtubeContext = useYouTubeTools
      ? `Loaded YouTube dataset "${youtubeDataset?.name ?? 'dataset'}" with ${youtubeDataset?.videos?.length ?? 0} videos. ${youtubeSummary}Available tools:\n• generateImageFromLastImage — use when the user asks to generate an image from the image they attached/sent; you do not pass the image, the client provides it. Never say image generation does not work with attachments.\n• generateImage — text-only prompts (e.g. from dataset). For "based on my image" use generateImageFromLastImage.\n• plot_metric_vs_time (chart/trend)\n• play_video\n• compute_stats_json (includes total sum for views/likes/comments/duration)\n• list_titles (list titles or any field from the JSON)`
      : '';

    const jsonSummary =
      uploadedJsonContext?.summary &&
      uploadedJsonContext.summary.length > MAX_JSON_CONTEXT_CHARS
        ? uploadedJsonContext.summary.slice(0, MAX_JSON_CONTEXT_CHARS) + ' [truncated]'
        : uploadedJsonContext?.summary || '';
    const genericJsonContext = uploadedJsonContext
      ? `Uploaded JSON file "${uploadedJsonContext.name}" (${uploadedJsonContext.sizeKB} KB). Type: ${uploadedJsonContext.type}. ${uploadedJsonContext.type === 'array' ? `Length: ${uploadedJsonContext.keysCountOrLength}.` : `Keys: ${uploadedJsonContext.keysCountOrLength}.`} Use this as authoritative context for this conversation.\n\nSummary:\n${jsonSummary}`
      : '';

    const csvBase64 =
      capturedCsv?.base64 && capturedCsv.base64.length > MAX_CSV_BASE64_CHARS
        ? capturedCsv.base64.slice(0, MAX_CSV_BASE64_CHARS)
        : capturedCsv?.base64 || '';
    const csvBase64Note =
      capturedCsv?.base64 && capturedCsv.base64.length > MAX_CSV_BASE64_CHARS
        ? '\n[Base64 truncated; use a smaller CSV or ask for analysis without full data.]'
        : '';
    const csvPrefix = capturedCsv
      ? needsBase64
        ? `[CSV File: "${capturedCsv.name}" | ${capturedCsv.rowCount} rows | Columns: ${capturedCsv.headers.join(', ')}]

${sessionSummary}${slimCsvBlock}

IMPORTANT — to load the data in Python use this pattern:
\`\`\`python
import pandas as pd, io, base64
df = pd.read_csv(io.BytesIO(base64.b64decode("${csvBase64}")))
\`\`\`${csvBase64Note}

---
`
        // Standard path: plain CSV text — no encoding needed
        : `[CSV File: "${capturedCsv.name}" | ${capturedCsv.rowCount} rows | Columns: ${capturedCsv.headers.join(', ')}]

${sessionSummary}${slimCsvBlock}

---

`
      : sessionSummary
      ? `[CSV columns: ${sessionCsvHeaders?.join(', ')}]\n\n${sessionSummary}\n\n---\n\n`
      : '';

    // Greeting injection: first message of session → assistant should greet by first name
    const isFirstMessage = messages.length === 0;
    const greetingPrefix =
      isFirstMessage && user?.firstName
        ? `The user's name is ${[user.firstName, user.lastName].filter(Boolean).join(' ')}. In your first response, greet them by first name.\n\n`
        : '';

    // userContent  — displayed in bubble and stored in Firestore (never contains base64)
    // promptForGemini — sent to the Gemini API (may contain the full prefix)
    const userContent = text || (images.length ? '(Image)' : uploadedJsonContext || youtubeDataset?.videos?.length ? '(JSON attached)' : '(CSV attached)');
    const basePrompt = text || (images.length ? 'What do you see in this image?' : youtubeDataset?.videos?.length ? 'What can you tell me about this dataset?' : uploadedJsonContext ? 'What can you tell me about this JSON?' : 'Please analyze this CSV data.');
    const promptForGemini =
      greetingPrefix +
      (youtubeContext ? youtubeContext + '\n\n' : '') +
      (genericJsonContext ? genericJsonContext + '\n\n' : '') +
      csvPrefix +
      basePrompt;

    const { prompt: promptForYouTubeTools, context: youtubeContextForApi } = useYouTubeTools
      ? buildMinimalYouTubePrompt(text || '', {
          videoCount: youtubeDataset?.videos?.length ?? 0,
          useLastImage: false,
          videos: youtubeDataset?.videos ?? null,
          hasUserImage: !!lastUserImage || !!(images?.length),
        })
      : { prompt: '', context: '' };

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: userContent,
      timestamp: new Date().toISOString(),
      images: [...images],
      csvName: capturedCsv?.name || null,
    };

    setMessages((m) => [...m, userMsg]);
    setInput('');
    const capturedImages = [...images];
    setImages([]); // only images are “consumed” per message; file context (CSV/JSON/YouTube) stays so chip remains
    // Do NOT clear csvContext / uploadedJsonContext / youtubeDataset — user keeps the file for follow-up messages
    setStreaming(true);

    // Store display text only — base64 is never persisted
    await saveMessage(sessionId, 'user', userContent, capturedImages.length ? capturedImages : null);

    const imageParts = capturedImages.map((img) => ({ mimeType: img.mimeType, data: img.data }));

    // History: plain display text only — session summary handles CSV context on every message
    const history = messages
      .filter((m) => m.role === 'user' || m.role === 'model')
      .map((m) => ({ role: m.role, content: m.content || messageText(m) }));

    const assistantId = `a-${Date.now()}`;
    setMessages((m) => [
      ...m,
      { id: assistantId, role: 'model', content: '', timestamp: new Date().toISOString() },
    ]);

    abortRef.current = false;

    let fullContent = '';
    let groundingData = null;
    let structuredParts = null;
    let toolCharts = [];
    let toolCalls = [];
    let toolResults = [];

    try {
      if (useYouTubeTools) {
        const fullMessagesForSend = [...messages, userMsg];
        const getLastUserImageForSend = () => getLastUserImage(fullMessagesForSend);

        const executeYouTubeFn = async (toolName, args) => {
          if (toolName === 'generateImage' || toolName === 'generateImageFromLastImage') {
            setMessages((m) =>
              m.map((msg) =>
                msg.id === assistantId
                  ? { ...msg, content: 'Generating image… (usually 15–30 seconds)' }
                  : msg
              )
            );
          }
          if (toolName === 'generateImageFromLastImage') {
            const last = getLastUserImageForSend();
            if (!last) {
              return {
                error:
                  'No image available. Please upload or drag an image into the chat first, then try again.',
              };
            }
            try {
              const { autoPrompt, mergedPrompt } = await describeImageToPrompt(
                last,
                args.userExtraInstructions || ''
              );
              const anchorImage = {
                type: 'base64',
                data: last.data.includes(',') ? last.data : `data:${last.mimeType};base64,${last.data}`,
              };
              const safeMergedPrompt = sanitizeTextForGemini(mergedPrompt).slice(0, 8000);
              const res = await generateImage(safeMergedPrompt, anchorImage, null, null);
              return {
                type: 'image',
                image_base64: res.image_base64,
                mime_type: res.mime_type,
                alt_text: res.alt_text || mergedPrompt.slice(0, 120),
                autoPrompt,
                mergedPrompt,
              };
            } catch (err) {
              let msg = 'Image generation from last image failed.';
              try {
                const body = typeof err?.message === 'string' ? JSON.parse(err.message) : null;
                if (body?.safeMessage) msg = body.safeMessage;
                else if (body?.error) msg = body.error;
              } catch (_) {
                if (err?.message) msg = err.message;
              }
              return { error: msg };
            }
          }
          if (toolName === 'generateImage') {
            try {
              const safePrompt = sanitizeTextForGemini((args.prompt || '').slice(0, 8000));
              const safeNotes = args.notes ? sanitizeTextForGemini((args.notes || '').slice(0, 2000)) : null;
              const res = await generateImage(safePrompt, args.anchorImage, args.size, safeNotes);
              return { image_base64: res.image_base64, mime_type: res.mime_type, alt_text: res.alt_text };
            } catch (err) {
              let msg = 'Image generation failed.';
              try {
                const body = typeof err?.message === 'string' ? JSON.parse(err.message) : null;
                if (body?.safeMessage) msg = body.safeMessage;
                else if (body?.error) msg = body.error;
              } catch (_) {
                if (err?.message) msg = err.message;
              }
              return { error: msg };
            }
          }
          if (toolName === 'plot_metric_vs_time') return executePlotMetricVsTime(args, youtubeDataset?.videos ?? []);
          if (toolName === 'play_video') return executePlayVideo(args, youtubeDataset?.videos ?? []);
          if (toolName === 'compute_stats_json') return executeComputeStatsJson(args, youtubeDataset?.videos ?? []);
          if (toolName === 'list_titles') return executeListTitles(args, youtubeDataset?.videos ?? []);
          return { error: `Unknown tool: ${toolName}` };
        };
        const out = await chatWithYouTubeTools(
          [], // no history — minimal prompt carries intent + needed info (max 500 chars)
          promptForYouTubeTools,
          youtubeContextForApi,
          executeYouTubeFn
        );
        fullContent = out.text;
        toolCharts = out.charts || [];
        toolCalls = out.toolCalls || [];
        toolResults = out.toolResults?.length ? [...out.toolResults] : [];
            if (out.toolCalls?.length) {
              for (const tc of out.toolCalls) {
                if (tc.result?.error) toolResults.push({ type: 'toolError', error: tc.result.error });
                else if (!out.toolResults?.length) {
                  if (tc.result?.image_base64) toolResults.push({ type: 'image', ...tc.result });
                  else if (tc.result?._cardType === 'video_list' && Array.isArray(tc.result.videos)) {
                    tc.result.videos.forEach((v) => toolResults.push({ type: 'video', ...v }));
                  } else if (tc.result?._cardType === 'video') toolResults.push({ type: 'video', ...tc.result });
                  else if (tc.result?._cardType === 'stats') toolResults.push({ type: 'stats', ...tc.result });
                  else if (tc.result?._cardType === 'list') toolResults.push({ type: 'list', ...tc.result });
                }
              }
            }
        if (out.charts?.length) {
          for (const ch of out.charts) toolResults.push({ type: 'chart', ...ch });
        }
        setMessages((m) =>
          m.map((msg) =>
            msg.id === assistantId
              ? {
                  ...msg,
                  content: fullContent,
                  charts: toolCharts.length ? toolCharts : undefined,
                  toolCalls: toolCalls.length ? toolCalls : undefined,
                  toolResults: toolResults.length ? toolResults : undefined,
                }
              : msg
          )
        );
      } else if (useTools) {
        // ── Function-calling path: Gemini picks tool + args, JS executes ──────
        console.log('[Chat] useTools=true | rows:', sessionCsvRows.length, '| headers:', sessionCsvHeaders);
        const { text: answer, charts: returnedCharts, toolCalls: returnedCalls } = await chatWithCsvTools(
          history,
          promptForGemini,
          sessionCsvHeaders,
          (toolName, args) => executeTool(toolName, args, sessionCsvRows)
        );
        fullContent = answer;
        toolCharts = returnedCharts || [];
        toolCalls = returnedCalls || [];
        console.log('[Chat] returnedCharts:', JSON.stringify(toolCharts));
        console.log('[Chat] toolCalls:', toolCalls.map((t) => t.name));
        setMessages((m) =>
          m.map((msg) =>
            msg.id === assistantId
              ? {
                  ...msg,
                  content: fullContent,
                  charts: toolCharts.length ? toolCharts : undefined,
                  toolCalls: toolCalls.length ? toolCalls : undefined,
                }
              : msg
          )
        );
      } else {
        // ── Streaming path: code execution or search ─────────────────────────
        for await (const chunk of streamChat(history, promptForGemini, imageParts, useCodeExecution)) {
          if (abortRef.current) break;
          if (chunk.type === 'text') {
            fullContent += chunk.text;
            setMessages((m) =>
              m.map((msg) => (msg.id === assistantId ? { ...msg, content: fullContent } : msg))
            );
          } else if (chunk.type === 'fullResponse') {
            structuredParts = chunk.parts;
            setMessages((m) =>
              m.map((msg) =>
                msg.id === assistantId ? { ...msg, content: '', parts: structuredParts } : msg
              )
            );
          } else if (chunk.type === 'grounding') {
            groundingData = chunk.data;
          }
        }
      }
    } catch (err) {
      const errText = `Error: ${err.message}`;
      setMessages((m) =>
        m.map((msg) => (msg.id === assistantId ? { ...msg, content: errText } : msg))
      );
      fullContent = errText;
    }

    if (groundingData) {
      setMessages((m) =>
        m.map((msg) => (msg.id === assistantId ? { ...msg, grounding: groundingData } : msg))
      );
    }

    const savedContent = structuredParts
      ? structuredParts.filter((p) => p.type === 'text').map((p) => p.text).join('\n')
      : fullContent;
    await saveMessage(
      sessionId,
      'model',
      savedContent,
      null,
      toolCharts.length ? toolCharts : null,
      toolCalls.length ? toolCalls : null
    );

    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, messageCount: s.messageCount + 2 } : s))
    );

    setStreaming(false);
    inputRef.current?.focus();
  };

  const removeImage = (i) => setImages((prev) => prev.filter((_, idx) => idx !== i));

  const activeSession = sessions.find((s) => s.id === activeSessionId);

  const formatDate = (dateStr) => {
    const d = new Date(dateStr);
    const diffDays = Math.floor((Date.now() - d) / 86400000);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (diffDays === 0) return `Today · ${time}`;
    if (diffDays === 1) return `Yesterday · ${time}`;
    return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${time}`;
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div
      className="chat-layout"
      data-testid="chat-drop-zone"
      {...(canAttachOrDrop && {
        onDragOver: handleDragOver,
        onDragEnter: handleDragEnter,
        onDragLeave: handleDragLeave,
        onDrop: handleDrop,
      })}
    >
      {/* ── Sidebar ──────────────────────────────── */}
      <aside className="chat-sidebar" aria-label="Chat sessions">
        <div className="sidebar-top">
          <h1 className="sidebar-title">Chat</h1>
          <button type="button" className="new-chat-btn" onClick={handleNewChat}>
            + New Chat
          </button>
        </div>

        <div className="sidebar-sessions">
          {sessions.map((session) => (
            <div
              key={session.id}
              className={`sidebar-session${session.id === activeSessionId ? ' active' : ''}`}
              onClick={() => handleSelectSession(session.id)}
            >
              <div className="sidebar-session-info">
                <span className="sidebar-session-title">{session.title}</span>
                <div className="sidebar-session-meta">
                  <span className="sidebar-session-date">{formatDate(session.createdAt)}</span>
                  {session.isLoaded && (
                    <span className="chat-loaded-pill" aria-label="Chat has loaded dataset">Loaded</span>
                  )}
                </div>
              </div>
              <div
                className="sidebar-session-menu"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenuId(openMenuId === session.id ? null : session.id);
                }}
              >
                <span className="three-dots">⋮</span>
                {openMenuId === session.id && (
                  <div className="session-dropdown">
                    <button
                      type="button"
                      className="session-delete-btn"
                      onClick={(e) => handleDeleteSession(session.id, e)}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="sidebar-footer">
          <span className="sidebar-username">{username}</span>
          <button type="button" onClick={onLogout} className="sidebar-logout">
            Log out
          </button>
        </div>
      </aside>

      {/* ── Main chat area ──────────────────────────────────────────────────────────────────────────────────────── */}
      <div className="chat-main">
        <>
        <header className="chat-header">
          <h2 className="chat-header-title">{activeSession?.title ?? 'New Chat'}</h2>
        </header>

        <div className={`chat-messages${canAttachOrDrop && dragOver ? ' drag-over' : ''}`}>
          {messages.map((m) => (
            <div key={m.id} className={`chat-msg ${m.role}`}>
              <div className="chat-msg-meta">
                <span className="chat-msg-role">{m.role === 'user' ? username : 'Lisa'}</span>
                <span className="chat-msg-time">
                  {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>

              {/* CSV badge on user messages */}
              {m.csvName && (
                <div className="msg-csv-badge">
                  📄 {m.csvName}
                </div>
              )}

              {/* Image attachments */}
              {m.images?.length > 0 && (
                <div className="chat-msg-images">
                  {m.images.map((img, i) => (
                    <img key={i} src={`data:${img.mimeType};base64,${img.data}`} alt="" className="chat-msg-thumb" />
                  ))}
                </div>
              )}

              {/* Message body */}
              <div className="chat-msg-content">
                {m.role === 'model' ? (
                  m.parts ? (
                    <StructuredParts parts={m.parts} />
                  ) : m.content ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                  ) : (
                    <span className="thinking-dots">
                      <span /><span /><span />
                    </span>
                  )
                ) : (
                  m.content
                )}
              </div>

              {/* Tool calls log */}
              {m.toolCalls?.length > 0 && (
                <details className="tool-calls-details">
                  <summary className="tool-calls-summary">
                    🔧 {m.toolCalls.length} tool{m.toolCalls.length > 1 ? 's' : ''} used
                  </summary>
                  <div className="tool-calls-list">
                    {m.toolCalls.map((tc, i) => (
                      <div key={i} className="tool-call-item">
                        <span className="tool-call-name">{tc.name}</span>
                        <span className="tool-call-args">{JSON.stringify(tc.args)}</span>
                        {tc.result && !tc.result._chartType && (
                          <span className="tool-call-result">
                            → {JSON.stringify(tc.result).slice(0, 200)}
                            {JSON.stringify(tc.result).length > 200 ? '…' : ''}
                          </span>
                        )}
                        {tc.result?._chartType && (
                          <span className="tool-call-result">→ rendered chart</span>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {/* Engagement charts from tool calls */}
              {m.charts?.map((chart, ci) =>
                chart._chartType === 'engagement' ? (
                  <EngagementChart
                    key={ci}
                    data={chart.data}
                    metricColumn={chart.metricColumn}
                  />
                ) : chart._chartType === 'metric_vs_time' ? (
                  <ChartCard
                    key={ci}
                    metric={chart.metric}
                    data={chart.data}
                    pointCount={chart.pointCount}
                    dateRange={chart.dateRange}
                    onEnlarge={(payload) => setModalContent(payload)}
                  />
                ) : null
              )}
              {/* YouTube tool result cards (from toolResults or derived from toolCalls for persisted messages) */}
              {(m.toolResults || (m.toolCalls && m.toolCalls.filter((tc) => tc.result && !tc.result._chartType).map((tc) => tc.result)) || []).map((tr, ti) => {
                if (tr.type === 'toolError') {
                  return (
                    <div key={ti} className="tool-error-bubble" role="alert">
                      {tr.error}
                    </div>
                  );
                }
                if (tr.type === 'image' || tr.image_base64) {
                  const hasPromptMeta = tr.autoPrompt || tr.mergedPrompt;
                  return (
                    <div key={ti} className="tool-result-image-wrap">
                      {hasPromptMeta && (
                        <details className="prompt-used-details">
                          <summary className="prompt-used-summary">Show prompt used</summary>
                          <div className="prompt-used-body">
                            {tr.autoPrompt && (
                              <div className="prompt-used-section">
                                <span className="prompt-used-label">Auto-generated:</span>
                                <p className="prompt-used-text">{tr.autoPrompt}</p>
                                <button
                                  type="button"
                                  className="prompt-copy-btn"
                                  onClick={() => navigator.clipboard?.writeText(tr.autoPrompt)}
                                >
                                  Copy
                                </button>
                              </div>
                            )}
                            {tr.mergedPrompt && tr.mergedPrompt !== tr.autoPrompt && (
                              <div className="prompt-used-section">
                                <span className="prompt-used-label">Merged prompt sent:</span>
                                <p className="prompt-used-text">{tr.mergedPrompt}</p>
                                <button
                                  type="button"
                                  className="prompt-copy-btn"
                                  onClick={() => navigator.clipboard?.writeText(tr.mergedPrompt)}
                                >
                                  Copy
                                </button>
                              </div>
                            )}
                          </div>
                        </details>
                      )}
                      <ImageCard
                        image_base64={tr.image_base64}
                        mime_type={tr.mime_type}
                        alt_text={tr.alt_text}
                        prompt={tr.prompt}
                        onEnlarge={(payload) => setModalContent(payload)}
                      />
                    </div>
                  );
                }
                if (tr.type === 'video' || tr._cardType === 'video') {
                  return (
                    <VideoCard
                      key={ti}
                      title={tr.title}
                      video_url={tr.video_url}
                      thumbnail_url={tr.thumbnail_url}
                      stats={tr.stats}
                      release_date={tr.release_date}
                    />
                  );
                }
                if (tr.type === 'stats' || tr._cardType === 'stats') {
                  return (
                    <StatsCard
                      key={ti}
                      field={tr.field}
                      count={tr.count}
                      sum={tr.sum}
                      mean={tr.mean}
                      median={tr.median}
                      std={tr.std}
                      min={tr.min}
                      max={tr.max}
                      missing_count={tr.missing_count}
                      interpretation={tr.interpretation}
                      error={tr.error}
                    />
                  );
                }
                if (tr.type === 'list' || tr._cardType === 'list') {
                  const items = tr.items || [];
                  const totalCount = tr.totalCount ?? items.length;
                  const fieldLabel = tr.field || 'title';
                  return (
                    <div key={ti} className="tool-card glass-card list-card">
                      <p className="tool-card-title">
                        List: {fieldLabel} ({items.length}{totalCount > items.length ? ` of ${totalCount}` : ''})
                      </p>
                      <ul className="list-card-items">
                        {items.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                      {totalCount > items.length && (
                        <p className="tool-card-summary">Showing first {items.length} of {totalCount} items.</p>
                      )}
                    </div>
                  );
                }
                return null;
              })}

              {/* Search sources */}
              {m.grounding?.groundingChunks?.length > 0 && (
                <div className="chat-msg-sources">
                  <span className="sources-label">Sources</span>
                  <div className="sources-list">
                    {m.grounding.groundingChunks.map((chunk, i) =>
                      chunk.web ? (
                        <a key={i} href={chunk.web.uri} target="_blank" rel="noreferrer" className="source-link">
                          {chunk.web.title || chunk.web.uri}
                        </a>
                      ) : null
                    )}
                  </div>
                  {m.grounding.webSearchQueries?.length > 0 && (
                    <div className="sources-queries">
                      Searched: {m.grounding.webSearchQueries.join(' · ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {canAttachOrDrop && dragOver && <div className="chat-drop-overlay">Drop JSON, CSV, or images here</div>}

        {/* ── Input area ── */}
        <form
          onSubmit={(e) => e.preventDefault()}
          onReset={(e) => { e.preventDefault(); return false; }}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); }}
          style={{ display: 'contents' }}
          noValidate
        >
        <div className="chat-input-area">
          {/* CSV chip */}
          {csvContext && (
            <div className="csv-chip">
              <span className="csv-chip-icon">📄</span>
              <span className="csv-chip-name">{csvContext.name}</span>
              <span className="csv-chip-meta">
                {csvContext.rowCount} rows · {csvContext.headers.length} cols
              </span>
              <span className="chat-file-check">✓ Chat can read this file</span>
              <button type="button" className="csv-chip-remove" onClick={() => { setCsvContext(null); fileContextRef.current.csv = null; fileContextRef.current.csvSetAt = 0; }} aria-label="Remove CSV">×</button>
            </div>
          )}

          {/* Image previews */}
          {images.length > 0 && (
            <div className="chat-image-previews">
              {images.map((img, i) => (
                <div key={i} className="chat-img-preview">
                  <img src={`data:${img.mimeType};base64,${img.data}`} alt="" />
                  <button type="button" onClick={() => removeImage(i)} aria-label="Remove">×</button>
                </div>
              ))}
            </div>
          )}

          {/* Hidden file picker */}
          {(youtubeDatasetError || uploadedJsonError) && (
            <div className="chat-json-error">{youtubeDatasetError || uploadedJsonError}</div>
          )}
          {youtubeDataset && (
            <div className="csv-chip youtube-dataset-chip">
              <span className="csv-chip-icon">📁</span>
              <span className="csv-chip-name">File loaded: {youtubeDataset.name}</span>
              <span className="csv-chip-meta">{(youtubeDataset.videos?.length ?? 0)} videos · ready for chat</span>
              <span className="chat-file-check">✓ Chat can read this file</span>
              <button type="button" className="csv-chip-remove" onClick={() => { setYoutubeDataset(null); setYoutubeDatasetError(null); fileContextRef.current.youtube = null; fileContextRef.current.youtubeSetAt = 0; }} aria-label="Clear dataset">×</button>
            </div>
          )}
          {uploadedJsonContext && (
            <div className="csv-chip uploaded-json-chip">
              <span className="csv-chip-icon">📄</span>
              <span className="csv-chip-name">File loaded: {uploadedJsonContext.name}</span>
              <span className="csv-chip-meta">{uploadedJsonContext.sizeKB} KB · {uploadedJsonContext.type} ({uploadedJsonContext.keysCountOrLength}) · ready for chat</span>
              <span className="chat-file-check" title="Contexto que a Lisa recebe para este ficheiro">
                ✓ Chat can read this file (summary: {uploadedJsonContext.summary?.length ?? 0} chars)
              </span>
              <button type="button" className="csv-chip-remove" onClick={() => { setUploadedJsonContext(null); setUploadedJsonError(null); fileContextRef.current.json = null; fileContextRef.current.jsonSetAt = 0; }} aria-label="Clear JSON">×</button>
            </div>
          )}
          {canAttachOrDrop && (
            <input
              id="chat-file-input"
              ref={fileInputRef}
              type="file"
              accept="image/*,.csv,text/csv,.json,application/json"
              multiple
              style={{ position: 'absolute', width: 0, height: 0, opacity: 0, overflow: 'hidden', pointerEvents: 'none' }}
              onChange={handleFileSelect}
              onClick={(e) => e.stopPropagation()}
              disabled={streaming}
              aria-label="Attach file"
            />
          )}
          <div className="chat-input-row">
            {canAttachOrDrop && (streaming ? (
              <span className="attach-btn attach-btn-disabled" title="Attach JSON, CSV or image" aria-hidden>📎</span>
            ) : (
              <button
                type="button"
                className="attach-btn"
                title="Attach JSON, CSV or image"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (fileInputRef.current && !streaming) {
                    fileInputRef.current.value = '';
                    fileInputRef.current.click();
                  }
                }}
                aria-label="Attach file"
              >
                📎
              </button>
            ))}
            <input
              ref={inputRef}
              type="text"
              placeholder={youtubeDataset?.videos?.length ? 'Write about your dataset (e.g. summarize, top 5 by views, plot over time)…' : uploadedJsonContext ? 'Ask about this JSON (e.g. top keys, summarize, schema)…' : 'Ask a question, request analysis, or write & run code…'}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              onPaste={handlePaste}
              disabled={streaming}
            />
            {streaming ? (
              <button type="button" onClick={handleStop} className="stop-btn">
                ■ Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSend}
                disabled={!input.trim() && !images.length && !csvContext && !uploadedJsonContext && !youtubeDataset?.videos?.length}
              >
                Send
              </button>
            )}
          </div>
        </div>
        </form>
        {modalContent && (
          <Modal onClose={() => setModalContent(null)} fullScreen={modalContent.type === 'chart'}>
            {modalContent.type === 'image' && modalContent.src && (
              <>
                <img src={modalContent.src} alt="" style={{ maxWidth: '100%', display: 'block' }} />
                {modalContent.onDownload && (
                  <button type="button" className="tool-card-btn" onClick={modalContent.onDownload} style={{ marginTop: '1rem' }}>
                    Download
                  </button>
                )}
              </>
            )}
            {modalContent.type === 'chart' && modalContent.content}
          </Modal>
        )}
        </>
      </div>
    </div>
  );
}
