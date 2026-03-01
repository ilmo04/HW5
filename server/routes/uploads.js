const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const router = express.Router();

function generateId() {
  return crypto.randomBytes(12).toString('hex');
}
const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'uploads');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function isValidYouTubeVideo(v) {
  return v && typeof v === 'object' && (v.title != null || v.video_url != null);
}

// POST /api/uploads — body: { username, data: array of video objects }
router.post('/', async (req, res) => {
  try {
    const { username, data } = req.body;
    if (!username) return res.status(400).json({ error: 'username required' });
    if (!Array.isArray(data)) return res.status(400).json({ error: 'data must be an array' });
    const normalized = data.map((v) => ({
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
    const uploadId = generateId();
    ensureDir(UPLOAD_DIR);
    const filePath = path.join(UPLOAD_DIR, `${uploadId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(normalized, null, 2), 'utf8');
    res.json({ uploadId, videoCount: normalized.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
