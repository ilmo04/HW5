# Homework 5 – Baseline & Implementation Map

## Baseline (pre-implementation)

- **Ports**: Frontend `react-scripts start` → **3000**; Backend `node server/index.js` → **3001** (see `package.json`: `"server": "node server/index.js"`, `"proxy": "http://localhost:3001"`).
- **Start commands**: `npm run server` (backend), `npm run client` (frontend); or `npm start` (both via concurrently).
- **Chat prompt file**: `public/prompt_chat.txt`.
- **Tool registry**: `src/services/csvTools.js` – `CSV_TOOL_DECLARATIONS`; used in `src/services/gemini.js` via `chatWithCsvTools()` with `tools: [{ functionDeclarations: CSV_TOOL_DECLARATIONS }]`.
- **Mongo schema**: `server/index.js` – **users**: `username`, `password`, `email`, `createdAt`; **sessions**: `username`, `agent`, `title`, `createdAt`, `messages[]`.
- **API base**: `src/services/mongoApi.js` uses `process.env.REACT_APP_API_URL || ''`; with proxy, relative `/api/*` works. No hardcoded localhost in frontend.
- **CORS**: Backend uses `cors()`; frontend uses proxy in dev → no CORS issues in dev.
- **Gemini**: Client-side in `src/services/gemini.js`; key from `REACT_APP_GEMINI_API_KEY`; `streamChat()` (search/code) and `chatWithCsvTools()` (CSV tools).
- **Mongo URI**: Server reads `REACT_APP_MONGODB_URI || MONGODB_URI || REACT_APP_MONGO_URI`; frontend never receives DB credentials (only calls backend `/api`).

## Files to create

- `server/routes/youtube.js` – YouTube download job, progress (SSE), datasets list/file.
- `server/routes/uploads.js` – Save uploaded JSON, link to user.
- `server/routes/image.js` – generateImage (Gemini image model).
- `server/data/youtube/` – dir for YouTube JSON outputs.
- `server/data/uploads/` – dir for user-uploaded JSON.
- `src/components/YouTubeDownload.js` – YouTube Channel Download tab.
- `src/components/Modal.js` – Reusable enlarge modal (ESC, click-outside, Download).
- `src/components/ImageCard.js`, `ChartCard.js`, `VideoCard.js`, `StatsCard.js` – Tool output cards.
- `src/services/youtubeTools.js` – Tool declarations + client-side executors (plot, play_video, compute_stats_json).
- `src/services/youtubeApi.js` – API calls for YouTube download, uploads, generateImage.
- `GRADING_REPORT.md` – Final grading checklist (at end).

## Files to change

- `server/index.js` – Add firstName/lastName to users; login returns profile; mount youtube, uploads, image routes; create data dirs.
- `public/prompt_chat.txt` – Replace with YouTube Assistant identity + full tool descriptions.
- `src/App.js` – Tabs: Chat | YouTube Download; pass user profile.
- `src/components/Auth.js` – First Name, Last Name on create account.
- `src/services/mongoApi.js` – createUser(firstName, lastName), login returns profile; youtube + upload APIs.
- `src/services/gemini.js` – Load YouTube tool declarations; new `chatWithYouTubeTools()` (or extend chat to support both CSV and YouTube tools with dataset in context).
- `src/components/Chat.js` – JSON file drop/upload; YouTube dataset state; first-message greeting (firstName); render ImageCard, ChartCard, VideoCard, StatsCard; Modal; accept .json in file input.
- `src/components/Chat.css` – Glassmorphism for new cards and modal.
- `.env.example` – Document REACT_APP_API_URL (optional), MONGODB_URI (server), REACT_APP_GEMINI_API_KEY.
- `README.md` – Ports, env, yt-dlp install, how to test Veritasium 10-video.
