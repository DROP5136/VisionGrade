import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5001/api';

const internalDetails = /\b(?:GPT|Claude|Gemini|Groq|LaTeX|LLM|OCR|OpenAI|OpenRouter|Cloudinary|API|backend|frontend|provider|prompt|token|model|AI|database|HTTP)\b/i;

export const teacherMessage = (message, fallback = 'Please review this step and try again.') =>
  typeof message === 'string' && !internalDetails.test(message) ? message : fallback;

export const describeApiError = (error, fallback = 'This step could not be completed. Please try again.') => {
  const message = error?.response?.data?.error || error?.response?.data?.message;
  if (typeof message === 'string') return teacherMessage(message, fallback);
  if (error?.code === 'ECONNABORTED') return 'This is taking longer than expected. Please try again.';
  return error?.response ? fallback : 'Cannot connect to VisionGrade. Please try again shortly.';
};

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 120000, // 2 min — topic detection can take ~60s with Gemini retry
});

api.interceptors.response.use(undefined, (error) => {
  error.message = error.code === 'ECONNABORTED'
    ? 'This is taking longer than expected. Please try again.'
    : 'This step could not be completed. Please try again.';
  if (error?.response?.data) {
    for (const key of ['error', 'message', 'detail']) {
      const value = error.response.data[key];
      if (typeof value === 'string' && internalDetails.test(value)) {
        error.response.data[key] = 'This step could not be completed. Please try again.';
      }
    }
  }
  return Promise.reject(error);
});

export const configApi = {
  getLimits: () => api.get('/health/limits').then((r) => r.data.limits),
};

/**
 * Question generation and answer generation run the LLM once per small batch of
 * questions so each batch can be given the source passages it needs, so a full
 * paper takes several sequential calls. Each batch can itself fall back across
 * three providers (Groq → Gemini → OpenRouter) before it succeeds, so this
 * needs real headroom for larger exams.
 */
const LLM_BATCH_TIMEOUT = 10 * 60 * 1000;

// ── Auth interceptor — attach JWT from localStorage automatically ─────────────
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('vg_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// ── Response interceptor — auto-logout on 401 (expired/stale token) ──────────
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Clear the stale token and bounce to login
      localStorage.removeItem('vg_token');
      if (!window.location.pathname.includes('/login')) {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// ── Topic API ─────────────────────────────────────────────────────────────────
export const topicApi = {
  /**
   * POST /api/topics/detect/:projectId
   * Sends PDF extracted text to the LLM and returns detected topics.
   */
  detect: (projectId) =>
    api.post(`/topics/detect/${projectId}`).then((r) => r.data),

  /**
   * GET /api/topics/:projectId
   * Returns previously saved topics for a project.
   */
  get: (projectId) =>
    api.get(`/topics/${projectId}`).then((r) => r.data),

  /**
   * PATCH /api/topics/:projectId/selection
   * Updates which topics are selected/deselected by the teacher.
   * @param {string} projectId
   * @param {Array<{id: number, isSelected: boolean}>} topics
   */
  updateSelection: (projectId, topics) =>
    api.patch(`/topics/${projectId}/selection`, { topics }).then((r) => r.data),
};

// ── Question Generation API ────────────────────────────────────────────────────
export const questionApi = {
  generate: (projectId, config) =>
    api.post('/questions/generate', { projectId, ...config }, { timeout: LLM_BATCH_TIMEOUT })
      .then((r) => r.data),

  list: (projectId) =>
    api.get(`/questions/list/${projectId}`).then((r) => r.data),

  add: (projectId, payload) =>
    api.post(`/questions/${projectId}/add`, payload).then((r) => r.data),

  update: (projectId, questionId, payload) =>
    api.patch(`/questions/${projectId}/${questionId}`, payload).then((r) => r.data),

  delete: (projectId, questionId) =>
    api.delete(`/questions/${projectId}/${questionId}`).then((r) => r.data),

  regenerateSingle: (projectId, questionId, { questionType, topicName, marks, difficulty }) =>
    api.post('/questions/regenerate-single', {
      projectId, questionId, questionType, topicName, marks, difficulty,
    }, { timeout: LLM_BATCH_TIMEOUT }).then((r) => r.data),

  approveSelection: (projectId, questionIds) =>
    api.patch(`/questions/${projectId}/approve-selection`, { questionIds }).then((r) => r.data),
};

// ── Exam Session API ─────────────────────────────────────────────────────────
export const sessionApi = {
  getAnswerDraft: (projectId) => api.get(`/sessions/answer-key/${projectId}`).then((r) => r.data),
  generateAnswerDraft: (projectId) => api.post(`/sessions/answer-key/${projectId}/generate`, null, { timeout: LLM_BATCH_TIMEOUT }).then((r) => r.data),
  saveAnswerDraft: (projectId, questionId, payload) => api.patch(`/sessions/answer-key/${projectId}/${questionId}`, payload).then((r) => r.data),
  approveAnswerDraft: (projectId, questionId, version) => api.post(`/sessions/answer-key/${projectId}/${questionId}/approve`, { version }).then((r) => r.data),
  approveAllAnswerDrafts: (projectId, version) => api.post(`/sessions/answer-key/${projectId}/approve-all`, { version }).then((r) => r.data),
  finalize: (projectId) =>
    api.post(`/sessions/finalize/${projectId}`, null, { timeout: LLM_BATCH_TIMEOUT })
      .then((r) => r.data),

  list: () =>
    api.get('/sessions').then((r) => r.data),

  get: (sessionId) =>
    api.get(`/sessions/${sessionId}`).then((r) => r.data),

  /**
   * Returns a direct download URL with ?token= embedded.
   * This lets IDM (and other download managers) re-request the URL
   * without needing the Authorization header, preventing the 401 error.
   */
  exportQuestionPaperUrl: (sessionId) => {
    const token = localStorage.getItem('vg_token') || '';
    return `${API_BASE}/sessions/${sessionId}/export/question-paper?token=${encodeURIComponent(token)}`;
  },

  exportAnswerKeyUrl: (sessionId) => {
    const token = localStorage.getItem('vg_token') || '';
    return `${API_BASE}/sessions/${sessionId}/export/answer-key?token=${encodeURIComponent(token)}`;
  },
};

/** Trigger a browser download from an axios blob response. */
export const downloadBlobResponse = (response, fallbackName = 'export.pdf') => {
  const disposition = response.headers?.['content-disposition'] || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match?.[1] || fallbackName;
  const blob = new Blob([response.data], { type: response.headers?.['content-type'] || 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

// ── Upload API ────────────────────────────────────────────────────────────────
export const uploadApi = {
  /**
   * POST /api/questions/upload-documents
   * Uploads PDFs or presentations and returns a projectId + extracted text preview per doc.
   * @param {FormData} formData  — must include fields: documents[], title, subject
   * @param {function} onProgress  — (percent: number) => void
   */
  uploadPDFs: (formData, onProgress) =>
    api.post('/questions/upload-documents', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 5 * 60 * 1000,
      onUploadProgress: (e) => {
        if (onProgress && e.total) {
          onProgress(Math.round((e.loaded * 100) / e.total));
        }
      },
    }).then((r) => r.data),
};

// ── Auth API ──────────────────────────────────────────────────────────────────
export const authApi = {
  login: (email, password) =>
    api.post('/auth/login', { email, password }).then((r) => r.data),

  register: (payload) =>
    api.post('/auth/register', payload).then((r) => r.data),

  logout: () =>
    api.post('/auth/logout').then((r) => r.data).catch(() => { }), // best-effort

  getMe: () =>
    api.get('/auth/me').then((r) => r.data),

  updateProfile: (payload) =>
    api.patch('/auth/profile', payload).then((r) => r.data),

  changePassword: (payload) =>
    api.patch('/auth/password', payload).then((r) => r.data),
};

// ── Answer Sheet API (Module 2) ───────────────────────────────────────────────
export const ocrApi = {
  detectIdentity: (formData) => api.post('/ocr/detect-identity', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 2 * 60 * 1000,
  }).then((r) => r.data),
  /**
   * POST /api/ocr/extract
   * Upload a PDF or image answer sheet. The file is stored; scoring reads the photo.
   *
     * Required FormData fields : pdf (File), rollNumber (string), studentName (string), sessionId (string)
   */
  extract: (formData, onUploadProgress) =>
    api.post('/ocr/extract', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 2 * 60 * 1000,
      onUploadProgress: (e) => {
        if (onUploadProgress && e.total) {
          onUploadProgress(Math.round((e.loaded * 100) / e.total));
        }
      },
    }).then((r) => r.data),

  get: (sheetId) => api.get(`/ocr/${sheetId}`).then((r) => r.data),

  listBySession: (sessionId) =>
    api.get(`/ocr/session/${sessionId}`).then((r) => r.data),
};

const EVAL_TIMEOUT = 20 * 60 * 1000;

export const evaluationApi = {
  evaluateSheet: (sheetId, reevaluate = false) =>
    api.post(`/evaluation/sheets/${sheetId}`, { reevaluate }, { timeout: EVAL_TIMEOUT }).then((r) => r.data),

  evaluateAll: (sessionId) =>
    api.post(`/evaluation/sessions/${sessionId}/evaluate-all`, null, { timeout: EVAL_TIMEOUT })
      .then((r) => r.data),

  list: (sessionId) =>
    api.get(`/evaluation/sessions/${sessionId}`).then((r) => r.data),

  override: (reportId, overrides) =>
    api.patch(`/evaluation/reports/${reportId}/override`, { overrides }).then((r) => r.data),

  /** One row per session — evaluated/pending sheet counts + average score, for the dashboard. */
  overview: () =>
    api.get('/evaluation/overview').then((r) => r.data),

  /** Per-student evaluated-sheet PDF — question, student answer, marks + step-marking breakdown. */
  exportReportPdfUrl: (reportId) => {
    const token = localStorage.getItem('vg_token') || '';
    return `${API_BASE}/evaluation/reports/${reportId}/export/pdf?token=${encodeURIComponent(token)}`;
  },
};
