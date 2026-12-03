import { useAppStore } from '../../store/useAppStore';

export default function SessionSelector({ disabled = false }) {
  const examSessions = useAppStore((state) => state.examSessions);
  const selectedSessionId = useAppStore((state) => state.selectedSessionId);
  const selectSession = useAppStore((state) => state.selectSession);

  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-slate-600 sm:flex-row sm:items-center sm:gap-3">
      <span className="shrink-0">Selected session</span>
      <select
        value={selectedSessionId || ''}
        onChange={(event) => selectSession(event.target.value || null)}
        disabled={disabled || examSessions.length === 0}
        className="min-w-0 max-w-sm rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:opacity-60"
      >
        {!selectedSessionId && <option value="">Select an exam session</option>}
        {examSessions.map((session) => (
          <option key={session.id} value={session.id}>{session.examName}{session.subject ? ` · ${session.subject}` : ''}</option>
        ))}
      </select>
    </label>
  );
}
