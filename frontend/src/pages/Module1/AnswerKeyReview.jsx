import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Navbar from '../../components/layout/Navbar';
import Sidebar from '../../components/layout/Sidebar';
import PageContainer from '../../components/layout/PageContainer';
import Card from '../../components/common/Card';
import Button from '../../components/common/Button';
import { sessionApi, teacherMessage } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { PAGE_BG } from '../../utils/theme';
import { displayType } from '../../utils/questionTypes';

const errorText = (err) => err?.response?.data?.error || err.message || 'Request failed';

export default function AnswerKeyReview() {
  const navigate = useNavigate();
  const projectId = useAppStore((s) => s.projectId);
  const finalizeExamSession = useAppStore((s) => s.finalizeExamSession);
  const finalizeError = useAppStore((s) => s.finalizeError);
  const [draft, setDraft] = useState(null);
  const [edits, setEdits] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const loadingProject = useRef(null);

  useEffect(() => {
    if (!projectId) return;
    if (loadingProject.current === projectId) return;
    loadingProject.current = projectId;
    setBusy(true);
    sessionApi.getAnswerDraft(projectId)
      .then(async (data) => {
        const current = data.draft;
        setDraft(current);
        if (!current.finalized && current.questions?.some((q) => q.answerStatus === 'pending' || q.errors?.length)) {
          const generated = await sessionApi.generateAnswerDraft(projectId);
          setDraft(generated.draft);
        }
      })
      .catch((err) => setError(errorText(err)))
      .finally(() => setBusy(false));
  }, [projectId]);

  const edit = (id, patch) => setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  const run = async (action, clearedId = null) => {
    setBusy(true);
    setError('');
    try {
      const data = await action();
      if (data?.draft) {
        setDraft(data.draft);
        if (clearedId) setEdits((current) => {
          const remaining = { ...current };
          delete remaining[clearedId];
          return remaining;
        });
      }
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  };
  const save = (question) => run(() => {
    const value = { ...question, ...edits[question.id] };
    return sessionApi.saveAnswerDraft(projectId, question.id, {
      version: draft.version,
      correctAnswer: value.correctAnswer,
      acceptedAnswers: value.acceptedAnswers,
      modelAnswer: value.modelAnswer,
      markingCriteria: value.markingCriteria,
      explanation: value.explanation,
    });
  }, question.id);
  const finalize = async () => {
    setBusy(true);
    const session = await finalizeExamSession(projectId);
    setBusy(false);
    if (session?.id) navigate(`/session/${session.id}`);
  };
  const questions = draft?.questions || [];
  const hasUnsavedEdits = Object.keys(edits).length > 0;
  const allApproved = questions.length > 0 && questions.every((q) => q.answerStatus === 'approved' && !q.errors.length);
  const unapprovedCount = questions.filter((q) => q.answerStatus !== 'approved').length;

  return (
    <div className={PAGE_BG}>
      <Navbar />
      <div className="flex">
        <Sidebar />
        <PageContainer>
          <div className="mx-auto max-w-5xl space-y-5 pb-12">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Review Answer Key</h1>
              <p className="mt-1 text-sm text-slate-600">Answers and marking criteria are generated automatically. You can edit them before approval.</p>
            </div>
            {!projectId && <p className="text-sm text-rose-700">Open a project before reviewing its answer key.</p>}
            {busy && !draft && <p className="text-sm text-slate-600">Loading answer key...</p>}
            {busy && draft && questions.some((q) => q.answerStatus === 'pending') &&
              <p className="text-sm text-blue-700">Generating written answers and marking criteria...</p>}
            {(error || finalizeError) && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error || finalizeError}</p>}
            {draft && !draft.finalized && (
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => run(() => sessionApi.generateAnswerDraft(projectId))} disabled={busy || !questions.length || hasUnsavedEdits}>
                  Regenerate missing answers
                </Button>
                <Button onClick={() => run(() => sessionApi.approveAllAnswerDrafts(projectId, draft.version))}
                  disabled={busy || !unapprovedCount || hasUnsavedEdits}>
                  Approve all answers ({unapprovedCount})
                </Button>
              </div>
            )}
            {questions.map((question, index) => {
              const value = { ...question, ...edits[question.id] };
              const criteria = value.markingCriteria || [];
              return (
                <Card key={question.id} className="space-y-4 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-blue-700">Question {index + 1} · {displayType(question.type)} · {question.marks} marks</p>
                      <h2 className="mt-1 font-semibold text-slate-900">{question.questionText}</h2>
                      {question.options?.length > 0 && <p className="mt-2 text-xs text-slate-600">{question.options.join(' | ')}</p>}
                    </div>
                    <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{question.answerStatus}</span>
                  </div>
                  {question.errors.length > 0 && <p className="text-xs text-amber-700">{question.errors.map((message) => teacherMessage(message)).join('; ')}</p>}
                  {(question.type === 'MCQ' || question.type === 'FillInTheBlanks') && (
                    <label className="block text-sm font-medium text-slate-700">Correct answer
                      <input className="mt-1 w-full rounded-lg border border-slate-300 p-2" value={value.correctAnswer || ''} onChange={(e) => edit(question.id, { correctAnswer: e.target.value })} disabled={draft.finalized} />
                    </label>
                  )}
                  {question.type === 'FillInTheBlanks' && (
                    <label className="block text-sm font-medium text-slate-700">Accepted alternatives (one per line)
                      <textarea className="mt-1 w-full rounded-lg border border-slate-300 p-2" value={(value.acceptedAnswers || []).join('\n')} onChange={(e) => edit(question.id, { acceptedAnswers: e.target.value.split('\n').map((a) => a.trim()).filter(Boolean) })} disabled={draft.finalized} />
                    </label>
                  )}
                  <label className="block text-sm font-medium text-slate-700">Suggested answer
                    <textarea className="mt-1 min-h-24 w-full rounded-lg border border-slate-300 p-2" value={value.modelAnswer || ''} onChange={(e) => edit(question.id, { modelAnswer: e.target.value })} disabled={draft.finalized} />
                  </label>
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-slate-700">Marking criteria</p>
                    {criteria.map((criterion, i) => (
                      <div key={i} className="flex gap-2">
                        <input aria-label={`Criterion ${i + 1}`} className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2" value={criterion.point || ''} onChange={(e) => edit(question.id, { markingCriteria: criteria.map((c, n) => n === i ? { ...c, point: e.target.value } : c) })} disabled={draft.finalized} />
                        <input aria-label={`Criterion ${i + 1} marks`} type="number" min="0" step="any" className="w-20 rounded-lg border border-slate-300 p-2" value={criterion.marks ?? ''} onChange={(e) => edit(question.id, { markingCriteria: criteria.map((c, n) => n === i ? { ...c, marks: e.target.value } : c) })} disabled={draft.finalized} />
                        <button type="button" className="text-sm text-rose-700" onClick={() => edit(question.id, { markingCriteria: criteria.filter((_, n) => n !== i) })} disabled={draft.finalized}>Remove</button>
                      </div>
                    ))}
                    <button type="button" className="text-sm font-semibold text-blue-700" onClick={() => edit(question.id, { markingCriteria: [...criteria, { point: '', marks: 0 }] })} disabled={draft.finalized}>Add criterion</button>
                    <p className="text-xs text-slate-500">Criteria total: {criteria.reduce((sum, c) => sum + (Number(c.marks) || 0), 0)} / {question.marks}</p>
                  </div>
                  {!draft.finalized && <div className="flex gap-2">
                    <Button onClick={() => save(question)} disabled={busy}>Save draft</Button>
                    <Button onClick={() => run(() => sessionApi.approveAnswerDraft(projectId, question.id, draft.version))} disabled={busy || question.answerStatus !== 'draft' || Boolean(edits[question.id]) || question.errors.length > 0}>Approve answer</Button>
                  </div>}
                </Card>
              );
            })}
            <div className="flex justify-between gap-3">
              <Button variant="ghost" onClick={() => navigate('/module1/review')}>Back to questions</Button>
              <Button onClick={finalize} disabled={busy || !allApproved || hasUnsavedEdits || Boolean(draft?.finalized)}>Finalize approved exam</Button>
            </div>
          </div>
        </PageContainer>
      </div>
    </div>
  );
}
