const express = require('express');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const router = express.Router();

function generateId() {
  return crypto.randomBytes(12).toString('hex');
}

const DATA_DIR = path.join(__dirname, '..', 'data', 'youtube');
const jobProgress = new Map(); // jobId -> { status, message, progress, error }

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function isVideoEntry(raw) {
  return raw && typeof raw === 'object' && (raw.title != null || raw.webpage_url != null || raw.url != null);
}

function normalizeVideo(raw) {
  const uploadDate = raw.upload_date;
  let release_date = null;
  if (uploadDate) {
    const s = String(uploadDate);
    if (s.length >= 8)
      release_date = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T00:00:00.000Z`;
  }
  return {
    title: raw.title ?? null,
    description: raw.description ?? null,
    transcript: null,
    duration: typeof raw.duration === 'number' ? raw.duration : null,
    release_date,
    views: typeof raw.view_count === 'number' ? raw.view_count : null,
    likes: typeof raw.like_count === 'number' ? raw.like_count : null,
    comments: typeof raw.comment_count === 'number' ? raw.comment_count : null,
    video_url: raw.webpage_url ?? raw.url ?? null,
    thumbnail_url: raw.thumbnail ?? null,
  };
}

// POST /api/youtube/download — start job. Body: { channelUrl, maxVideos, username }
router.post('/download', async (req, res) => {
  try {
    const { channelUrl, maxVideos = 10, username } = req.body;
    if (!channelUrl || !username) {
      return res.status(400).json({ error: 'channelUrl and username required' });
    }
    const max = Math.min(100, Math.max(1, parseInt(maxVideos, 10) || 10));
    const jobId = generateId();
    ensureDir(DATA_DIR);
    jobProgress.set(jobId, { status: 'pending', message: 'Starting…', progress: 0 });

    res.json({ jobId });

    const updateProgress = (status, message, progress) => {
      jobProgress.set(jobId, { status, message, progress });
    };

    (async () => {
      try {
        updateProgress('running', 'Connecting to channel…', 0.02);
        const outputPath = path.join(DATA_DIR, `${jobId}.json`);
        const args = [
          '--no-download',
          '--dump-json',
          '--no-warnings',
          '-N',
          String(max),
          channelUrl.trim(),
        ];
        const proc = spawn('yt-dlp', args, { shell: true });
        let stderr = '';
        let buffer = '';
        const videos = [];
        const progressStart = 0.05;
        const progressRange = 0.85;
        let written = false;
        let finishTimeout = null;

        function finishJob() {
          if (written) return;
          written = true;
          if (finishTimeout) clearTimeout(finishTimeout);
          updateProgress('running', 'Saving file…', 0.92);
          fs.writeFileSync(outputPath, JSON.stringify(videos, null, 2), 'utf8');
          const successMsg = 'File saved successfully. Use the "Download JSON" button below to get the file.';
          updateProgress('done', successMsg, 1);
        }

        proc.stdout.on('data', (chunk) => {
          buffer += chunk.toString();
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const raw = JSON.parse(trimmed);
              if (!isVideoEntry(raw) || videos.length >= max) continue;
              videos.push(normalizeVideo(raw));
              const count = videos.length;
              const p = progressStart + (progressRange * count) / max;
              updateProgress('running', `Fetching video ${count}/${max}…`, Math.min(p, 0.9));
              if (count === max) {
                updateProgress('running', 'Saving file…', 0.92);
                finishTimeout = setTimeout(finishJob, 300);
              }
            } catch (_) {}
          }
        });
        proc.stderr.on('data', (chunk) => { stderr += chunk; });

        proc.on('close', async (code) => {
          if (finishTimeout) clearTimeout(finishTimeout);
          if (written) return;
          if (code !== 0) {
            updateProgress('error', stderr || 'yt-dlp failed', 0);
            return;
          }
          if (buffer.trim() && videos.length < max) {
            try {
              const raw = JSON.parse(buffer.trim());
              if (isVideoEntry(raw)) videos.push(normalizeVideo(raw));
            } catch (_) {}
          }
          finishJob();
        });
      } catch (err) {
        updateProgress('error', err.message || 'Job failed', 0);
      }
    })();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/youtube/progress/:jobId — SSE or JSON
router.get('/progress/:jobId', (req, res) => {
  const { jobId } = req.params;
  const accept = req.headers.accept || '';
  if (accept.includes('text/event-stream')) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    const state = jobProgress.get(jobId);
    if (state) send(state);
    const interval = setInterval(() => {
      const s = jobProgress.get(jobId);
      if (s) send(s);
      if (s?.status === 'done' || s?.status === 'error') clearInterval(interval);
    }, 800);
    req.on('close', () => clearInterval(interval));
    return;
  }
  const state = jobProgress.get(jobId) || { status: 'unknown', message: '', progress: 0 };
  res.json(state);
});

// GET /api/youtube/datasets — now handled by Firebase (frontend). Return [] for backward compatibility.
router.get('/datasets', (req, res) => {
  res.json([]);
});

// GET /api/youtube/datasets/:id — metadata not stored on server; frontend uses Firestore. 404 here.
router.get('/datasets/:id', (req, res) => {
  res.status(404).json({ error: 'Dataset metadata is in Firebase. Use the app to list datasets.' });
});

// GET /api/youtube/datasets/:id/file — download JSON file
router.get('/datasets/:id/file', (req, res) => {
  const filePath = path.join(DATA_DIR, `${req.params.id}.json`);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}.json"`);
  res.sendFile(filePath);
});

// POST /api/youtube/save-as-chat-input — copy dataset file to public/JSON_chat_input.json
router.post('/save-as-chat-input', (req, res) => {
  try {
    const { datasetId } = req.body;
    if (!datasetId) return res.status(400).json({ error: 'datasetId required' });
    const srcPath = path.join(DATA_DIR, `${datasetId}.json`);
    const publicDir = path.join(__dirname, '..', '..', 'public');
    const destPath = path.join(publicDir, 'JSON_chat_input.json');
    if (!fs.existsSync(srcPath)) return res.status(404).json({ error: 'Dataset file not found' });
    if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
    fs.copyFileSync(srcPath, destPath);
    res.json({ ok: true, path: 'public/JSON_chat_input.json' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
