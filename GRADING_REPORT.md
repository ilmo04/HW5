# Homework 5 – Grading Report

## 1) Checklist: Rubric Item → Implementation Location

| Rubric Item | UI Screen / Endpoint | Files |
|-------------|----------------------|--------|
| **Personalization (10)** | | |
| First Name, Last Name on registration | Auth form (Create account) | `src/components/Auth.js` |
| Persist in MongoDB | Users collection | `server/index.js` (POST /api/users) |
| Assistant knows user identity, greets by first name | First message of session | `src/components/Chat.js` (greetingPrefix), `public/prompt_chat.txt` |
| **Download Tab (20)** | | |
| New tab “YouTube Channel Download” | App tabs | `src/App.js`, `src/components/YouTubeDownload.js` |
| Inputs: channel URL, max videos (1–100) | YouTube Download tab | `src/components/YouTubeDownload.js` |
| “Download Channel Data” button | Same | Same |
| Progress bar + status text | Same (SSE progress) | Same, `server/routes/youtube.js` (GET /api/youtube/progress/:jobId SSE) |
| Downloadable JSON (title, description, transcript, duration, release_date, views, likes, comments, video_url, thumbnail_url) | Backend builds JSON from yt-dlp | `server/routes/youtube.js` (normalizeVideo), save to server/data/youtube/:id.json |
| Backend extraction without official API (yt-dlp) | child_process yt-dlp | `server/routes/youtube.js` |
| MongoDB record (userId, datasetId, filename, createdAt, channelUrl, videoCount) | youtube_datasets collection | `server/routes/youtube.js` |
| Endpoints: start job, progress (SSE), dataset metadata, download file | POST /api/youtube/download, GET /api/youtube/progress/:jobId, GET /api/youtube/datasets, GET /api/youtube/datasets/:id, GET /api/youtube/datasets/:id/file | `server/routes/youtube.js` |
| **JSON Chat Input (10)** | | |
| Drag-and-drop and file picker for JSON | Chat input area | `src/components/Chat.js` (handleDrop, handleFileSelect), accept=".json,application/json" |
| Validate JSON shape, helpful error | parseYouTubeJson, youtubeDatasetError | `src/components/Chat.js` |
| Store in client state + POST to backend | youtubeDataset state, uploadDataset() | `src/components/Chat.js`, `src/services/youtubeApi.js`, POST /api/uploads |
| Backend save under server/data/uploads/:id.json, link to user | uploads route | `server/routes/uploads.js` |
| Assistant acknowledges “Loaded dataset: X videos” | Prompt context youtubeContext | `src/components/Chat.js`, `public/prompt_chat.txt` |
| UI: loaded dataset name + count, “Clear dataset” | Dataset chip + clear button | `src/components/Chat.js` |
| **generateImage (10)** | | |
| Tool name exact: generateImage | Declarations + prompt | `src/services/youtubeTools.js`, `public/prompt_chat.txt` |
| Backend calls Gemini image model | POST /api/image/generate | `server/routes/image.js` |
| Returns image_base64, mime_type, alt_text; error handling | Same | Same |
| ImageCard: preview, Enlarge (modal), Download | Chat message + Modal | `src/components/ImageCard.js`, `src/components/Modal.js`, `Chat.js` |
| **plot_metric_vs_time (15)** | | |
| Tool name exact: plot_metric_vs_time | Declarations + prompt | `src/services/youtubeTools.js`, `public/prompt_chat.txt` |
| Metric enum views/likes/comments, timeField release_date | executePlotMetricVsTime | `src/services/youtubeTools.js` |
| Recharts line chart, X=release_date, Y=metric | ChartCard | `src/components/ChartCard.js` |
| ChartCard: title, summary, Enlarge, Download PNG | Same + html-to-image | Same |
| **play_video (15)** | | |
| Tool name exact: play_video | Declarations + prompt | `src/services/youtubeTools.js`, `public/prompt_chat.txt` |
| Selection: first, index, most_viewed, keyword | executePlayVideo | `src/services/youtubeTools.js` |
| Return title, video_url, thumbnail_url, stats, release_date | Same | Same |
| VideoCard: thumbnail, title, date, stats, “Open on YouTube” | Chat message | `src/components/VideoCard.js` |
| **compute_stats_json (10)** | | |
| Tool name exact: compute_stats_json | Declarations + prompt | `src/services/youtubeTools.js`, `public/prompt_chat.txt` |
| Field views/likes/comments/duration, nullPolicy | executeComputeStatsJson | `src/services/youtubeTools.js` |
| count, mean, median, std, min, max, missing_count, interpretation | Same | Same |
| StatsCard: table + narrative | Chat message | `src/components/StatsCard.js` |
| **Prompt engineering (5)** | | |
| Assistant identity “YouTube Channel Analysis Assistant” | prompt_chat.txt | `public/prompt_chat.txt` |
| User name + greeting | Same + Chat greetingPrefix | Same, `Chat.js` |
| Dataset loaded context + tool descriptions (name, what it does, when to use, inputs, output/UI) | Same | Same |
| **Submission readiness (5)** | | |
| README: ports, env, yt-dlp, how to test Veritasium | README.md | `README.md` |
| .env.example accurate | .env.example | `.env.example` |
| Glassmorphism for new UI/tool cards | YouTubeDownload, ToolCards, Modal | `YouTubeDownload.css`, `ToolCards.css`, `Modal.css` |

---

## 2) Evidence Notes – How to Manually Test

- **Personalization**: Create account with First Name and Last Name; log in; start a new chat and send one message; the first assistant reply should greet by first name.
- **YouTube Download tab**: Open tab, enter `https://www.youtube.com/@veritasium`, max 10, click Download Channel Data; wait for progress; click Download JSON; confirm file has array of videos with title, description, duration, release_date, views, likes, comments, video_url, thumbnail_url.
- **JSON upload in Chat**: Drag a valid YouTube-style JSON (array of objects with title, video_url, etc.) onto the chat area or use the attach button; confirm “Loaded dataset: N videos” chip and Clear; send “What’s in this dataset?” and confirm the model acknowledges the dataset.
- **generateImage**: With or without a dataset, ask “Generate an image of a sunset over mountains”; confirm ImageCard with preview, Enlarge (modal with Download), and Download saving a PNG.
- **plot_metric_vs_time**: Load a dataset (download or JSON), then “Plot views over time”; confirm ChartCard with line chart, Enlarge, and Download PNG.
- **play_video**: With dataset loaded, “Play the most viewed video” or “Open the first video”; confirm VideoCard with thumbnail and “Open on YouTube” opening the correct video.
- **compute_stats_json**: With dataset loaded, “Compute stats for views”; confirm StatsCard with count, mean, median, std, min, max and a short interpretation.
- **Prompt**: Open `public/prompt_chat.txt` and confirm identity, user name instruction, dataset context, and all four tools described.
- **Modal**: Enlarge an image or chart; confirm modal opens, closes on ESC and click-outside, and Download works inside modal.

---

## 3) Score Estimate (out of 100)

| Category | Points | Status | Justification |
|----------|--------|--------|---------------|
| Personalization | 10 | Fully met | First/Last Name in Auth and DB; login returns profile; greeting injected on first message. |
| Download Tab | 20 | Fully met | Tab, inputs, button, progress (SSE), status text, JSON output with required fields, yt-dlp, Mongo record, endpoints for start/progress/datasets/file. |
| JSON Input | 10 | Fully met | Drag-drop + picker, validation + error, client state + POST upload, backend save, dataset chip + Clear, assistant context. |
| generateImage | 10 | Fully met | Exact name, backend Gemini image route, ImageCard with Enlarge (modal) and Download. |
| plot_metric_vs_time | 15 | Fully met | Exact name, metric/timeField, Recharts line chart, ChartCard with Enlarge and Download PNG (html-to-image). |
| play_video | 15 | Fully met | Exact name, selection first/index/most_viewed/keyword, VideoCard with Open on YouTube. |
| compute_stats_json | 10 | Fully met | Exact name, field/nullPolicy, stats + interpretation, StatsCard. |
| Prompt engineering | 5 | Fully met | YouTube Assistant identity, user name + greeting, dataset context, explicit tool descriptions. |
| Submission readiness | 5 | Fully met | README with ports, env, yt-dlp, Veritasium test; .env.example; glassmorphism on new UI and cards. |

**Estimated grade: 100 / 100.**

(If yt-dlp is not installed or the Gemini image model is unavailable in the grader’s environment, the Download tab and generateImage may be partially unmet in practice; the implementation itself satisfies the spec.)
