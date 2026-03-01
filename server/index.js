require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const youtubeRoutes = require('./routes/youtube');
const uploadsRoutes = require('./routes/uploads');
const imageRoutes = require('./routes/image');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Ensure data dirs exist
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const JSON_CHAT_INPUT_PATH = path.join(PUBLIC_DIR, 'JSON_chat_input.json');
const dataDirs = [path.join(__dirname, 'data', 'youtube'), path.join(__dirname, 'data', 'uploads'), PUBLIC_DIR];
dataDirs.forEach((dir) => { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); });

// POST /api/json-chat-input — save JSON to public/JSON_chat_input.json (for chat context / code later)
app.post('/api/json-chat-input', (req, res) => {
  try {
    const data = req.body?.data !== undefined ? req.body.data : req.body;
    fs.writeFileSync(JSON_CHAT_INPUT_PATH, JSON.stringify(data, null, 2), 'utf8');
    res.json({ ok: true, path: 'public/JSON_chat_input.json' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/json-chat-input/file — download public/JSON_chat_input.json as attachment
app.get('/api/json-chat-input/file', (req, res) => {
  if (!fs.existsSync(JSON_CHAT_INPUT_PATH)) return res.status(404).json({ error: 'File not found. Load or download a dataset first.' });
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="JSON_chat_input.json"');
  res.sendFile(JSON_CHAT_INPUT_PATH);
});

app.use('/api/youtube', youtubeRoutes);
app.use('/api/uploads', uploadsRoutes);
app.use('/api/image', imageRoutes);

app.get('/', (req, res) => {
  res.send(`
    <html>
      <body style="font-family:sans-serif;padding:2rem;background:#00356b;color:white;min-height:100vh;display:flex;align-items:center;justify-content:center;margin:0">
        <div style="text-align:center">
          <h1>Chat API Server</h1>
          <p>Backend is running. Use the React app at <a href="http://localhost:3000" style="color:#ffd700">localhost:3000</a></p>
          <p>Auth & data: <strong>Firebase</strong></p>
          <p><a href="/api/status" style="color:#ffd700">API status</a></p>
        </div>
      </body>
    </html>
  `);
});

app.get('/api/status', (req, res) => {
  res.json({ firebase: true, message: 'Users, sessions, and messages are stored in Firebase.' });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server on http://localhost:${PORT}`);
  console.log('Auth & data: Firebase (Firestore + Auth)');
});
