import { useState, useEffect, useRef, useCallback } from 'react';
import {
  startYouTubeDownload,
  getYouTubeProgress,
  saveDatasetAsChatInput,
  getJsonChatInputFileUrl,
} from '../services/youtubeApi';
import { saveYouTubeDataset } from '../services/firebaseApi';
import './YouTubeDownload.css';

const API = process.env.REACT_APP_API_URL || '';
const STORAGE_KEY_LAST_DONE = 'chatapp_yt_last_done';

// ~12–25 sec per video for metadata-only fetch
function getEstimatedTimeLabel(maxVideos) {
  const n = Math.max(1, Math.min(100, Number(maxVideos) || 10));
  const minSec = n * 12;
  const maxSec = n * 25;
  const format = (sec) => {
    if (sec < 60) return `${sec} sec`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (s === 0) return `${m} min`;
    return `${m} min ${s} sec`;
  };
  if (minSec >= 60 || maxSec >= 60) {
    const minM = Math.floor(minSec / 60);
    const maxM = Math.ceil(maxSec / 60);
    if (minM === maxM) return `~${minM} min`;
    return `~${minM}–${maxM} min`;
  }
  return `~${format(minSec)}–${format(maxSec)}`;
}

export default function YouTubeDownload({ user }) {
  const username = user?.username ?? '';
  const [channelUrl, setChannelUrl] = useState('');
  const [maxVideos, setMaxVideos] = useState(10);
  const [jobId, setJobId] = useState(null);
  const [status, setStatus] = useState(''); // message to show (e.g. "Fetching video 1/10…")
  const [jobStatus, setJobStatus] = useState(''); // 'pending' | 'running' | 'done' | 'error'
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [downloadResult, setDownloadResult] = useState(null); // { success: true } | { success: false, error: string } | null
  const [lastDownloadSuccess, setLastDownloadSuccess] = useState(() => {
    try {
      return sessionStorage.getItem(STORAGE_KEY_LAST_DONE) === '1';
    } catch {
      return false;
    }
  });
  const eventSourceRef = useRef(null);
  const autoDownloadDoneRef = useRef(null);

  useEffect(() => {
    if (!jobId) return;
    const url = `${API}/api/youtube/progress/${jobId}`;
    const es = new EventSource(url);
    eventSourceRef.current = es;
    let pollFallback = null;
    const fetchProgress = () => {
      getYouTubeProgress(jobId).then((d) => {
        setStatus(d.message || d.status || '');
        setJobStatus(d.status || '');
        setProgress(d.progress != null ? d.progress : 0);
        if (d.status === 'done' || d.status === 'error') {
          if (pollFallback) clearInterval(pollFallback);
          if (d.status === 'done') {
            const match = (d.message || '').match(/Saved (\d+) videos/);
            const videoCount = match ? parseInt(match[1], 10) : 0;
            saveYouTubeDataset(username, jobId, `${jobId}.json`, channelUrl, videoCount).catch(() => {});
          }
        }
      }).catch(() => {});
    };
    es.onmessage = (e) => {
      try {
        const d = JSON.parse(e.data);
        setStatus(d.message || d.status || '');
        setJobStatus(d.status || '');
        setProgress(d.progress != null ? d.progress : 0);
        if (d.status === 'done' || d.status === 'error') {
          es.close();
          if (pollFallback) clearInterval(pollFallback);
          if (d.status === 'done') {
            const match = (d.message || '').match(/Saved (\d+) videos/);
            const videoCount = match ? parseInt(match[1], 10) : 0;
            saveYouTubeDataset(username, jobId, `${jobId}.json`, channelUrl, videoCount).catch(() => {});
          }
        }
      } catch (_) {}
    };
    es.onerror = () => { fetchProgress(); };
    pollFallback = setInterval(fetchProgress, 1500);
    return () => {
      es.close();
      if (pollFallback) clearInterval(pollFallback);
      eventSourceRef.current = null;
    };
  }, [jobId, username, channelUrl]);

  /** Save dataset to chat input and mark for chat feed; no programmatic link click to avoid page navigation/reload */
  const runSaveAndDownload = useCallback(async (datasetId) => {
    setError('');
    try {
      await saveDatasetAsChatInput(datasetId);
      setDownloadResult({ success: true });
      setLastDownloadSuccess(true);
      try {
        sessionStorage.setItem(STORAGE_KEY_LAST_DONE, '1');
        localStorage.setItem('chatapp_feed_chat_with_last_yt_json', '1');
      } catch (_) {}
    } catch (err) {
      setDownloadResult({ success: false, error: err.message || 'Failed to save file' });
    }
  }, []);

  /** Download JSON file to the user's device (triggered by button click) */
  const handleDownloadJsonClick = useCallback(async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    try {
      const fileUrl = getJsonChatInputFileUrl();
      const res = await fetch(fileUrl);
      if (!res.ok) throw new Error('Failed to fetch file');
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'JSON_chat_input.json';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Revoke after a delay so the browser has time to start the download
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    } catch (err) {
      setDownloadResult({ success: false, error: err.message || 'Download failed' });
    }
  }, []);

  useEffect(() => {
    if (!jobId || jobStatus !== 'done') return;
    if (autoDownloadDoneRef.current === jobId) return;
    autoDownloadDoneRef.current = jobId;
    runSaveAndDownload(jobId);
  }, [jobId, jobStatus, runSaveAndDownload]);

  const handleStart = async () => {
    setError('');
    if (!channelUrl.trim()) {
      setError('Enter a YouTube channel URL');
      return;
    }
    try {
      setLastDownloadSuccess(false);
      try {
        sessionStorage.removeItem(STORAGE_KEY_LAST_DONE);
      } catch (_) {}
      const { jobId: id } = await startYouTubeDownload(channelUrl.trim(), maxVideos, username);
      setJobId(id);
      setStatus('Starting…');
      setJobStatus('running');
      setProgress(0);
      setDownloadResult(null);
      autoDownloadDoneRef.current = null;
    } catch (err) {
      setError(err.message || 'Failed to start download');
    }
  };

  const loading = jobId && jobStatus !== 'done' && jobStatus !== 'error';

  return (
    <div className="yt-download-page">
      <div className="yt-glass-card yt-main-card">
        <h1 className="yt-title">YouTube Channel Download</h1>
        <p className="yt-subtitle">Download channel video metadata as JSON (no official API key required)</p>

        <div className="yt-form">
          <label className="yt-label">Channel URL</label>
          <input
            type="url"
            className="yt-input"
            placeholder="https://www.youtube.com/@ChannelName or /c/ChannelName"
            value={channelUrl}
            onChange={(e) => setChannelUrl(e.target.value)}
            disabled={loading}
          />
          <label className="yt-label">Max videos (1–100)</label>
          <input
            type="number"
            min={1}
            max={100}
            className="yt-input yt-input-num"
            value={maxVideos}
            onChange={(e) => setMaxVideos(Math.min(100, Math.max(1, parseInt(e.target.value, 10) || 10)))}
            disabled={loading}
          />
          <p className="yt-estimate">
            Estimated time for {maxVideos} videos: <strong>{getEstimatedTimeLabel(maxVideos)}</strong>
          </p>
          <button
            type="button"
            className="yt-btn yt-btn-primary"
            onClick={handleStart}
            disabled={loading}
          >
            Download Channel Data
          </button>
        </div>

        {error && <div className="yt-error">{error}</div>}

        {loading && (
          <div className="yt-progress-section">
            <div className="yt-progress-bar-wrap">
              <div className="yt-progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="yt-status-text">
              <span className="yt-progress-pct">{Math.round(progress * 100)}%</span> — {status}
            </p>
          </div>
        )}

        {((jobId && jobStatus === 'done') || lastDownloadSuccess) && (
          <div className="yt-done">
            {(downloadResult?.success || (lastDownloadSuccess && downloadResult?.success !== false)) ? (
              <>
                <p className="yt-done-msg">Download complete. The file has been saved and loaded into the chat.</p>
                <button
                  type="button"
                  className="yt-btn yt-btn-secondary"
                  onClick={handleDownloadJsonClick}
                  style={{ marginTop: '0.75rem' }}
                >
                  Download JSON file
                </button>
              </>
            ) : downloadResult?.success === false ? (
              <div className="yt-error">{downloadResult.error}</div>
            ) : jobId && jobStatus === 'done' ? (
              <p className="yt-done-msg">Processing… saving file and loading into chat.</p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
