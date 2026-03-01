const API = process.env.REACT_APP_API_URL || '';

const api = async (path, options = {}) => {
  const res = await fetch(`${API}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text || res.statusText);
  return text ? JSON.parse(text) : {};
};

export const startYouTubeDownload = async (channelUrl, maxVideos, username) => {
  return api('/api/youtube/download', {
    method: 'POST',
    body: JSON.stringify({ channelUrl, maxVideos, username }),
  });
};

export const getYouTubeProgress = async (jobId, useSSE = false) => {
  const url = `${API}/api/youtube/progress/${jobId}`;
  if (useSSE) return url;
  return api(`/api/youtube/progress/${jobId}`);
};

export const getYouTubeDatasets = async (username) => {
  return api(`/api/youtube/datasets?username=${encodeURIComponent(username)}`);
};

export const getYouTubeDatasetMeta = async (datasetId) => {
  return api(`/api/youtube/datasets/${datasetId}`);
};

export const getYouTubeDatasetFileUrl = (datasetId) => {
  return `${API}/api/youtube/datasets/${datasetId}/file`;
};

/** Save dataset to public/JSON_chat_input.json and return URL to download it */
export const saveDatasetAsChatInput = async (datasetId) => {
  await api('/api/youtube/save-as-chat-input', {
    method: 'POST',
    body: JSON.stringify({ datasetId }),
  });
};

export const getJsonChatInputFileUrl = () => {
  return `${API}/api/json-chat-input/file`;
};

/** Save arbitrary JSON to public/JSON_chat_input.json (e.g. after drag-and-drop in chat) */
export const saveJsonChatInput = async (data) => {
  await api('/api/json-chat-input', {
    method: 'POST',
    body: JSON.stringify({ data }),
  });
};

export const uploadDataset = async (username, data) => {
  return api('/api/uploads', {
    method: 'POST',
    body: JSON.stringify({ username, data }),
  });
};

export const generateImage = async (prompt, anchorImage, size, notes) => {
  return api('/api/image/generate', {
    method: 'POST',
    body: JSON.stringify({ prompt, anchorImage, size, notes }),
  });
};

/** Image-to-text: describe image for use as prompt. Returns { autoPrompt, mergedPrompt }. */
export const describeImageToPrompt = async (imageData, userExtraInstructions = '') => {
  const body = {
    image: { data: imageData.data, mimeType: imageData.mimeType || 'image/png' },
    ...(userExtraInstructions?.trim() && { userExtraInstructions: userExtraInstructions.trim() }),
  };
  return api('/api/image/describe', {
    method: 'POST',
    body: JSON.stringify(body),
  });
};
