# VisionGrade

Teacher-only exam tool with two modules:

1. **Generate** a question paper and answer key from syllabus PDFs.
2. **Evaluate** student answer sheets from the uploaded photo against that key.

Scoring does **not** use OCR. Module 2 stores the sheet on Cloudinary and a vision LLM (Gemini, falling back to Groq) reads the photo directly against structured marking criteria from Module 1.

## Current flow

### Module 1 — Generate

Exam details → upload syllabus PDFs or PowerPoint presentations → set topic budgets → generate and review questions → generate or edit answer drafts → approve each answer → finalize and export.

The teacher approves each model answer and its `markingCriteria` before finalization:

```json
{ "point": "Definition of a stack", "marks": 1 }
```

Each criterion is marked independently. The sum is capped at the question’s max marks.

### Module 2 — Evaluate

Select exam → upload sheet (PDF or image) → review photo + key → **Score** → results / class report.

Teachers can override marks after scoring.

| Step | Route |
|------|--------|
| Select exam / upload | `/module2/upload` |
| Review sheet + key | `/module2/mapping` |
| Results | `/module2/evaluate` |
| Class report | `/module2/report` |

`/module2/ocr` redirects to review.

## Stack

| Layer | Tech |
|-------|------|
| Frontend | React 18, Vite, Tailwind, Zustand, React Router |
| Backend | Node.js, Express, MongoDB (Mongoose) |
| Storage | Cloudinary (syllabus PDFs and answer sheets) |
| LLMs | Groq (paper generation) and Gemini (paper fallback); Module 2 scores with Gemini vision, falling back to Groq vision |
| Auth | JWT for teachers |

Local ports: frontend **5173**, API **5001**.

## Setup

```bash
git clone https://github.com/sarthakk-sood/VisionGrade.git
cd VisionGrade
git checkout phase-1-4-reliability
```

### Backend

```bash
cd backend
npm install
cp .env.example .env   # fill in your own credentials; do not commit this file
npm run dev            # http://localhost:5001
```

Backend settings in `backend/.env`:

| Variable | Required | Purpose |
|----------|----------|---------|
| `PORT` | No | Defaults to `5001` |
| `CLIENT_URL` | No | Defaults to `http://localhost:5173` |
| `MONGO_URI` | Yes | MongoDB connection string |
| `DB_NAME` | No | Defaults to `vision_grade` |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Yes | PDF / image storage |
| `JWT_SECRET` | Yes | Teacher auth |

Cloudinary requires `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`. `GROQ_API_KEY`, `GEMINI_API_KEY`, and `OPENROUTER_API_KEY` are optional at startup, but question generation and sheet scoring require a working configured provider. The backend exits with missing variable names if required configuration is absent; it does not print secret values.

`MAX_FILE_SIZE_MB` must be 1–10 (default 10). Course uploads accept at most 10 PDF, PPT, or PPTX files and 30 MB combined, or 10 times the configured file size if that is smaller; each PDF is limited to 200 pages and each presentation to 200 slides. Presentations with image-only slides require a configured Gemini key for text extraction. Answer sheets accept PDF, JPEG, PNG, or WebP up to the configured per-file size. PDF fallback scoring supports at most 10 pages. The frontend reads these limits from `GET /api/health/limits`. Set `LLM_BATCH_PAUSE_MS=0` to disable the inter-batch pause.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env   # VITE_API_BASE_URL=http://localhost:5001/api
npm run dev            # http://localhost:5173
```

In PowerShell, use `Copy-Item .env.example .env` in place of `cp`. If `.env` already exists, edit its nonsecret settings rather than overwriting credentials. Restart Vite after changing `VITE_API_BASE_URL`. Confirm `http://localhost:5001/api/health` reports MongoDB connected before registration.

On macOS, if Vite fails with `EACCES`:

```bash
chmod +x node_modules/.bin/vite
```

## Scoring behaviour

1. Teacher reviews and approves every model answer and marking criterion, then finalizes the paper.
2. Teacher uploads a student sheet. The file is stored on Cloudinary; no OCR is run.
3. **Score this student** (or **Score remaining**) downloads the Cloudinary file and sends the image or PDF with the criteria to Gemini vision.
4. If Gemini fails on a PDF, the backend renders every supported page and sends the ordered images to Groq vision, then OpenRouter vision if configured. Scoring is LLM-only; no OCR or keyword-only fallback is used.
5. If media retrieval, full-page rendering, or all configured providers fail, the sheet remains unscored with an explicit error.
## API (Module 2)

All routes except health require a teacher JWT.

| Method | Path | What it does |
|--------|------|----------------|
| `POST` | `/api/ocr/extract` | Upload and store a sheet |
| `GET` | `/api/ocr/session/:sessionId` | List sheets for an exam |
| `GET` | `/api/ocr/:sheetId` | Fetch one sheet |
| `POST` | `/api/evaluation/sheets/:sheetId` | Score one student |
| `POST` | `/api/evaluation/sessions/:sessionId/evaluate-all` | Score remaining sheets |
| `GET` | `/api/evaluation/sessions/:sessionId` | List reports |
| `PATCH` | `/api/evaluation/reports/:reportId/override` | Teacher mark overrides |

## Repo layout

```
backend/          Express API (port 5001)
frontend/         Vite React app (port 5173)
```
