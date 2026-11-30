import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles, Loader2, ArrowRight, ArrowLeft,
  AlertCircle, CheckCircle2, Cpu, BookOpen, Clock, Hash,
  Layers, FileSearch
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import Navbar        from '../../components/layout/Navbar';
import Sidebar       from '../../components/layout/Sidebar';
import PageContainer from '../../components/layout/PageContainer';
import Stepper       from '../../components/common/Stepper';
import Card          from '../../components/common/Card';
import Button        from '../../components/common/Button';
import ProgressBar   from '../../components/common/ProgressBar';
import { useAppStore } from '../../store/useAppStore';
import { StepGuard } from '../../hooks/useWorkflow';
import { PAGE_BG } from '../../utils/theme';
import { configApi, describeApiError } from '../../services/api';

const M1_STEPS = ['Exam Details', 'Upload PDFs', 'Topics & Weightage', 'Generate Questions', 'Review Questions', 'Export'];

const GENERATION_STAGES = [
  'Indexing your uploaded documents…',
  'Matching passages to each topic…',
  'Allocating questions across topics…',
  'Writing questions from your source passages…',
  'Checking each question against your PDFs…',
  'Finalising question paper…',
];

const PROVIDER_LABELS = {
  'gpt-4o':                'GPT-4o',
  'gemini-2.5-flash':      'Gemini 2.5 Flash',
  'gemini-2.0-flash-lite': 'Gemini 2.0 Flash Lite',
};

/** A run generates in batches and can fall back partway, so the provider may be a '+'-joined list. */
const formatProvider = (provider) =>
  provider
    .split('+')
    .map((name) => PROVIDER_LABELS[name] || name.replace(/^groq-llama-/, 'Groq Llama ').replace(/^groq-/, 'Groq '))
    .join(' + ');

const QUESTION_TYPES = ['MCQ', 'ShortAnswer', 'MediumAnswer', 'LongAnswer', 'FillInTheBlanks'];
const TYPE_LABELS     = { MCQ: 'MCQ', ShortAnswer: 'Short Answer', MediumAnswer: 'Medium Answer', LongAnswer: 'Long Answer', FillInTheBlanks: 'Fill in Blanks' };

export default function QuestionGeneration() {
  const navigate = useNavigate();

  const projectId                   = useAppStore((s) => s.projectId);
  const examInfo                    = useAppStore((s) => s.examInfo);
  const topics                      = useAppStore((s) => s.topics);
  const questionsLoading            = useAppStore((s) => s.questionsLoading);
  const questionsError              = useAppStore((s) => s.questionsError);
  const generatedQuestions          = useAppStore((s) => s.generatedQuestions);
  const generationProvider          = useAppStore((s) => s.generationProvider);
  const groundedCount               = useAppStore((s) => s.groundedCount);
  const generationWarnings          = useAppStore((s) => s.generationWarnings);
  const setExamInfo                 = useAppStore((s) => s.setExamInfo);
  const setQuestionType             = useAppStore((s) => s.setQuestionType);
  const generateQuestionsFromBackend = useAppStore((s) => s.generateQuestionsFromBackend);
  const completeM1Step              = useAppStore((s) => s.completeM1Step);

  const [stageIdx, setStageIdx]   = useState(0);
  const [progress, setProgress]   = useState(0);
  const [done, setDone]           = useState(generatedQuestions.length > 0);
  const [generationLimits, setGenerationLimits] = useState(null);
  const [limitsError, setLimitsError] = useState('');

  useEffect(() => {
    configApi.getLimits().then((value) => setGenerationLimits(value.questionGeneration))
      .catch((err) => setLimitsError(describeApiError(err, 'Could not load generation limits.')));
  }, []);

  // Derived
  const selectedTopics  = topics.filter((t) => t.isSelected);

  // Calculate marks based on global question distribution
  const totalQuestionMarks = Object.values(examInfo.questionTypes).reduce(
    (sum, q) => sum + (q.count * q.marks), 0
  );
  
  const totalQuestionCount = Object.values(examInfo.questionTypes).reduce(
    (sum, q) => sum + q.count, 0
  );

  const isMarksValid = totalQuestionMarks === examInfo.totalMarks;
  const blueprintError = !generationLimits ? (limitsError || 'Loading generation limits...')
    : !Number.isInteger(examInfo.totalMarks) || examInfo.totalMarks < 1 || examInfo.totalMarks > generationLimits.maxTotalMarks
      ? `Total marks must be a whole number from 1 to ${generationLimits.maxTotalMarks}.`
      : totalQuestionCount < 1 || totalQuestionCount > generationLimits.maxQuestions ||
        Object.values(examInfo.questionTypes).some((q) => !Number.isInteger(q.count) || q.count < 0 || q.count > generationLimits.maxQuestionsPerType ||
          !Number.isInteger(q.marks) || q.marks < 1 || q.marks > generationLimits.maxMarksPerQuestion)
        ? `Use at most ${generationLimits.maxQuestions} questions, with whole-number counts and 1–${generationLimits.maxMarksPerQuestion} marks each.`
        : !isMarksValid ? 'Question marks must equal the exam total.'
          : selectedTopics.length < 1 || selectedTopics.length > generationLimits.maxTopics ||
            selectedTopics.some((topic) => !Number.isInteger(topic.marks) || topic.marks < 1) ||
            selectedTopics.reduce((sum, topic) => sum + topic.marks, 0) !== examInfo.totalMarks
            ? 'Selected topic marks must be positive whole numbers and equal the exam total.'
            : null;

  // ── Animate progress bar during generation ─────────────────────────────────
  const startFakeProgress = () => {
    let p = 0;
    const interval = setInterval(() => {
      p += 1.2;
      const capped = Math.min(p, 92); // hold at 92% until LLM responds
      setProgress(capped);
      setStageIdx(Math.floor((capped / 100) * (GENERATION_STAGES.length - 1)));
      if (p >= 92) clearInterval(interval);
    }, 300);
    return interval;
  };

  const handleGenerate = async () => {
    if (questionsLoading || !projectId || blueprintError) return;
    setDone(false);
    setProgress(0);
    setStageIdx(0);

    const timer = startFakeProgress();
    const result = await generateQuestionsFromBackend(projectId);
    clearInterval(timer);

    if (result) {
      setProgress(100);
      setStageIdx(GENERATION_STAGES.length - 1);
      setDone(true);
      completeM1Step(4);
      setTimeout(() => navigate('/module1/review'), 1200);
    } else {
      setProgress(0);
    }
  };

  return (
    <StepGuard step={4}>
      <div className={PAGE_BG}>
      <Navbar />
      <PageContainer subtitle="Module 1 / Step 4" title="Generate Questions">
        <div className="flex flex-col gap-6 lg:flex-row">
          <Sidebar />

          <div className="flex-1 min-w-0">
            <Stepper steps={M1_STEPS} currentStep={4} />

            <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">

              {/* ── Left: Config ── */}
              <div className="space-y-5">

                {/* Exam Info */}
                <Card>
                  <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-slate-500">Exam Information</p>
                  <h3 className="mt-1 text-base font-bold text-slate-900">Paper Details</h3>

                  <div className="mt-4 space-y-4">
                    {/* Exam Title */}
                    <div>
                      <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <BookOpen className="h-3 w-3" /> Exam Title
                      </label>
                      <input
                        type="text"
                        value={examInfo.examTitle}
                        onChange={(e) => setExamInfo({ examTitle: e.target.value })}
                        placeholder="e.g. Mid Semester Examination — Data Structures"
                        className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder-slate-600 outline-none focus:border-blue-400/40 transition"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      {/* Total Marks (Read-Only here, set in Step 3) */}
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total Marks (From Topics)</label>
                        <input
                          type="text"
                          readOnly
                          value={examInfo.totalMarks}
                          className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xl font-black text-slate-500 outline-none cursor-not-allowed"
                        />
                      </div>
                      {/* Duration */}
                      <div>
                        <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          <Clock className="h-3 w-3" /> Duration (min)
                        </label>
                        <input
                          type="number" min="30" max="300"
                          value={examInfo.durationMinutes}
                          onChange={(e) => setExamInfo({ durationMinutes: Number(e.target.value) })}
                          className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xl font-black text-slate-900 outline-none focus:border-blue-400/40 transition"
                        />
                      </div>
                    </div>
                  </div>
                </Card>

                {/* Overall Question Types Distribution */}
                <Card>
                  <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-slate-500">Question Blueprint</p>
                  <div className="flex items-center justify-between">
                    <h3 className="mt-1 text-base font-bold text-slate-900">Overall Question Distribution</h3>
                    <div className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border ${isMarksValid ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-rose-50 text-rose-400 border-rose-500/20'}`}>
                      {isMarksValid ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                      Marks: {totalQuestionMarks} / {examInfo.totalMarks}
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">Specify exactly how many of each question type you want in the entire exam, and how many marks each carries.</p>

                  <div className="mt-5 space-y-3">
                    {/* Header */}
                    <div className="grid grid-cols-[1fr_100px_100px_80px] gap-3 px-3">
                      <span className="text-[10px] font-bold uppercase text-slate-500">Type</span>
                      <span className="text-[10px] font-bold uppercase text-slate-500 text-center">Count</span>
                      <span className="text-[10px] font-bold uppercase text-slate-500 text-center">Marks / Q</span>
                      <span className="text-[10px] font-bold uppercase text-slate-500 text-right">Total</span>
                    </div>

                    {/* Rows */}
                    {QUESTION_TYPES.filter((qt) => !examInfo.questionType || examInfo.questionType === 'Mixed' || qt === examInfo.questionType).map((qt) => {
                      const data = examInfo.questionTypes[qt];
                      const total = data.count * data.marks;
                      
                      return (
                        <div key={qt} className="grid grid-cols-[1fr_100px_100px_80px] gap-3 items-center rounded-xl border border-slate-100 bg-slate-50 p-2 hover:bg-slate-50 transition">
                          <span className="text-sm font-semibold text-slate-600 ml-2">{TYPE_LABELS[qt]}</span>
                          
                          <input
                            type="number" min="0" max="50"
                            value={data.count || 0}
                            onChange={(e) => setQuestionType(qt, { count: Number(e.target.value) })}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-center text-sm font-bold text-slate-900 outline-none focus:border-blue-400/40"
                          />
                          
                          <input
                            type="number" min="1" max="50"
                            value={data.marks || 1}
                            onChange={(e) => setQuestionType(qt, { marks: Number(e.target.value) })}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-center text-sm font-bold text-slate-900 outline-none focus:border-blue-400/40"
                          />
                          
                          <span className={`text-right font-black ${total > 0 ? 'text-blue-600' : 'text-slate-600'} mr-2`}>
                            {total}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </Card>

                {/* Generate button */}
                <motion.button
                  type="button"
                  onClick={handleGenerate}
                  disabled={questionsLoading || !projectId || !examInfo.examTitle || Boolean(blueprintError)}
                  whileHover={!questionsLoading ? { scale: 1.01, y: -1 } : undefined}
                  whileTap={!questionsLoading ? { scale: 0.99 } : undefined}
                  className={[
                    'w-full rounded-xl px-6 py-4 text-sm font-bold transition-all',
                    questionsLoading
                      ? 'cursor-not-allowed bg-blue-100 text-blue-600'
                      : done
                        ? 'bg-gradient-to-r from-emerald-600 to-emerald-500 text-slate-900 shadow-lg shadow-emerald-500/20'
                        : 'bg-gradient-to-r from-blue-600 to-blue-500 text-slate-900 shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 disabled:opacity-50 disabled:cursor-not-allowed',
                  ].join(' ')}
                >
                  {questionsLoading ? (
                    <span className="flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Generating…</span>
                  ) : done ? (
                    <span className="flex items-center justify-center gap-2"><Sparkles className="h-4 w-4" /> Regenerate Questions</span>
                  ) : (
                    <span className="flex items-center justify-center gap-2"><Sparkles className="h-4 w-4" /> Generate Questions with AI</span>
                  )}
                </motion.button>

                {/* Error */}
                <AnimatePresence>
                  {blueprintError && <p className="mt-2 text-xs text-amber-700">{blueprintError}</p>}
                  {questionsError && (
                    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                      className="flex items-start gap-3 rounded-2xl border border-rose-500/20 bg-rose-50 p-4"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
                      <p className="text-xs text-rose-600">{questionsError}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* ── Right: Status + Summary ── */}
              <div className="space-y-5">

                {/* AI Provider card */}
                <motion.div
                  animate={{ y: [0, -5, 0] }}
                  transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
                  className="rounded-2xl border border-blue-200 bg-blue-500/[0.06] p-5"
                >
                  <div className="flex items-center gap-2 text-blue-600">
                    <Sparkles className="h-4 w-4" />
                    <p className="text-sm font-semibold">VisionGrade AI</p>
                    <span className="ml-auto rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-bold text-blue-600">
                      {generationProvider ? formatProvider(generationProvider) : 'Groq → Gemini fallback'}
                    </span>
                  </div>
                  <p className="mt-3 text-xs leading-6 text-slate-600">
                    {done
                      ? `${generatedQuestions.length} questions generated successfully across ${selectedTopics.length} topic(s).`
                      : `Each of the ${totalQuestionCount} questions is written from passages retrieved out of your uploaded PDFs, so the wording stays specific to your material rather than generic to the topic.`}
                  </p>

                  {done && generatedQuestions.length > 0 && (
                    <div className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 ${
                      groundedCount === generatedQuestions.length
                        ? 'border-emerald-200 bg-emerald-50'
                        : 'border-amber-300 bg-amber-50'
                    }`}>
                      <FileSearch className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        groundedCount === generatedQuestions.length ? 'text-emerald-700' : 'text-amber-700'
                      }`} />
                      <p className={`text-[11px] leading-5 ${
                        groundedCount === generatedQuestions.length ? 'text-emerald-800' : 'text-amber-800'
                      }`}>
                        {groundedCount} of {generatedQuestions.length} questions were traced back to an exact passage in your PDFs.
                        {groundedCount < generatedQuestions.length &&
                          ' Open Review Questions to see which ones could not be verified, and regenerate or edit them.'}
                      </p>
                    </div>
                  )}
                </motion.div>

                {generationWarnings?.length > 0 && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
                    <div className="flex items-center gap-2 text-amber-800">
                      <AlertCircle className="h-4 w-4" />
                      <p className="text-xs font-semibold">Blueprint notes</p>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {generationWarnings.map((warning, i) => (
                        <li key={i} className="text-[11px] leading-5 text-amber-800">• {warning}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Progress during generation */}
                <AnimatePresence>
                  {(questionsLoading || done) && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="rounded-2xl border border-blue-200 bg-blue-500/[0.06] p-5"
                    >
                      <div className="mb-3 flex items-center gap-2">
                        {questionsLoading
                          ? <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                          : <CheckCircle2 className="h-4 w-4 text-emerald-700" />}
                        <p className="text-xs font-semibold text-blue-600">
                          {questionsLoading ? 'AI Processing…' : 'Generation Complete!'}
                        </p>
                      </div>
                      <ProgressBar value={progress} tone={done ? 'emerald' : 'blue'} />
                      <p className="mt-2 text-[10px] text-slate-500">
                        {done ? `${generatedQuestions.length} questions ready — navigating to review…` : GENERATION_STAGES[stageIdx]}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Topic Blueprint Summary */}
                <Card>
                  <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-slate-500">Topic Blueprint</p>
                  <h3 className="mt-1 text-sm font-bold text-slate-900">Configured Topics</h3>

                  <div className="mt-4 space-y-3">
                    {selectedTopics.length === 0 ? (
                      <p className="text-xs text-slate-500">No topics selected. Go back and select topics.</p>
                    ) : (
                      selectedTopics.map((t) => {
                        const pct = examInfo.totalMarks > 0 ? Math.round(((t.marks || 0) / examInfo.totalMarks) * 100) : 0;
                        return (
                          <div key={t.id}>
                            <div className="mb-1 flex justify-between text-xs">
                              <span className="truncate text-slate-500 max-w-[140px]">{t.name}</span>
                              <span className="shrink-0 font-semibold text-slate-900">{t.difficulty || 'Mixed'} · {t.marks || 0}m</span>
                            </div>
                            <ProgressBar value={pct} showValue={false} height="h-1" tone="blue" />
                          </div>
                        );
                      })
                    )}
                  </div>
                </Card>
              </div>
            </div>

            {/* Actions */}
            <div className="mt-5 flex items-center justify-between">
              <Button variant="ghost" to="/module1/topics" icon={<ArrowLeft className="h-4 w-4" />}>Back</Button>
              <Button
                to="/module1/review"
                disabled={generatedQuestions.length === 0}
                icon={<ArrowRight className="h-4 w-4" />}
              >
                Review Questions
              </Button>
            </div>
          </div>
        </div>
      </PageContainer>
    </div>
    </StepGuard>
  );
}
