import { useMemo, useState } from 'react';
import { TaskSubmissionClient } from '../services/taskSubmission';
import type { TaskRecord, TaskStatus } from '../contracts/task';

interface TaskInputProps {
  apiBaseUrl: string;
  robotId: string;
}

const TERMINAL_STATUSES: readonly TaskStatus[] = [
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
];

export function TaskInput({ apiBaseUrl, robotId }: TaskInputProps) {
  const client = useMemo(
    () => new TaskSubmissionClient({ apiBaseUrl, robotId }),
    [apiBaseUrl, robotId],
  );
  const [instruction, setInstruction] = useState('');
  const [clarification, setClarification] = useState('');
  const [task, setTask] = useState<TaskRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runRequest = async (request: () => Promise<TaskRecord>) => {
    setBusy(true);
    setError(null);
    try {
      setTask(await request());
      setClarification('');
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Task request failed unexpectedly',
      );
    } finally {
      setBusy(false);
    }
  };

  const submitInstruction = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!instruction.trim() || busy) return;
    void runRequest(() => client.submit(instruction));
  };

  const submitClarification = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!task || !clarification.trim() || busy) return;
    void runRequest(() => client.clarify(task.taskId, clarification));
  };

  const canCancel =
    task !== null && !TERMINAL_STATUSES.includes(task.status) && task.status !== 'APPROVED';

  return (
    <section
      aria-label="Task submission"
      className="fixed left-3 top-14 z-30 w-[min(26rem,calc(100vw-1.5rem))] overflow-hidden rounded-lg border border-slate-600/70 bg-[#101216]/95 text-slate-100 shadow-xl backdrop-blur"
    >
      <form onSubmit={submitInstruction} className="space-y-2 p-3">
        <label htmlFor="task-instruction" className="block font-mono text-[10px] tracking-wider text-slate-300">
          TEXT TASK
        </label>
        <textarea
          id="task-instruction"
          dir="auto"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          maxLength={4000}
          rows={3}
          placeholder="Describe a pick-and-place task in your language"
          className="w-full resize-y rounded border border-slate-600 bg-[#191c22] p-2 text-sm text-white outline-none focus:border-cyan-400"
        />
        <button
          type="submit"
          disabled={busy || !instruction.trim()}
          className="rounded border border-cyan-500/60 bg-cyan-950/70 px-3 py-1.5 font-mono text-[10px] tracking-wide text-cyan-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'UNDERSTANDING…' : 'INTERPRET TASK'}
        </button>
      </form>

      {error && (
        <p role="alert" className="border-t border-slate-700 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}

      {task && (
        <div className="max-h-[45vh] space-y-2 overflow-y-auto border-t border-slate-700 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <strong className="font-mono tracking-wide">{task.status.replaceAll('_', ' ')}</strong>
            <span className="text-[10px] text-slate-400">{task.taskId.slice(0, 8)}</span>
          </div>
          <p dir="auto" className="whitespace-pre-wrap break-words text-slate-300">
            {task.originalInstruction}
          </p>

          {task.status === 'NEEDS_CLARIFICATION' && task.clarificationQuestion && (
            <form onSubmit={submitClarification} className="space-y-2">
              <p dir="auto" className="text-amber-200">{task.clarificationQuestion}</p>
              <textarea
                dir="auto"
                value={clarification}
                onChange={(event) => setClarification(event.target.value)}
                maxLength={2000}
                rows={2}
                aria-label="Clarification response"
                className="w-full rounded border border-slate-600 bg-[#191c22] p-2 text-sm outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={busy || !clarification.trim()}
                className="rounded border border-amber-500/60 px-3 py-1 font-mono text-[10px] disabled:opacity-50"
              >
                SEND CLARIFICATION
              </button>
            </form>
          )}

          {task.plan && (
            <div className="space-y-2 rounded border border-slate-700 bg-black/20 p-2">
              <div>
                <span className="text-slate-400">TARGET · </span>
                {task.plan.targetObject.name} — {task.plan.targetObject.description}
                {task.plan.targetObject.color && ` · ${task.plan.targetObject.color}`}
                {task.plan.targetObject.objectClass && ` · ${task.plan.targetObject.objectClass}`}
              </div>
              <div>
                <span className="text-slate-400">DESTINATION · </span>
                {task.plan.destinationObject.name} — {task.plan.destinationObject.description}
                {task.plan.destinationObject.color && ` · ${task.plan.destinationObject.color}`}
                {task.plan.destinationObject.objectClass &&
                  ` · ${task.plan.destinationObject.objectClass}`}
              </div>
              <div>
                <span className="text-slate-400">ACTIONS · </span>
                {task.plan.requestedActions.join(', ')}
              </div>
              <ol className="list-inside list-decimal space-y-1 text-slate-300">
                {task.plan.orderedSteps.map((step, index) => (
                  <li key={`${step.action}-${index}`} dir="auto">
                    {step.description}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {task.errorCode && (
            <p role="status" className="text-rose-300">
              Task was not prepared: {task.errorCode.replaceAll('_', ' ')}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {task.status === 'READY_FOR_APPROVAL' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runRequest(() => client.approve(task.taskId))}
                className="rounded border border-emerald-500/60 px-3 py-1 font-mono text-[10px] text-emerald-200 disabled:opacity-50"
              >
                APPROVE PLAN
              </button>
            )}
            {canCancel && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runRequest(() => client.cancel(task.taskId))}
                className="rounded border border-rose-500/60 px-3 py-1 font-mono text-[10px] text-rose-200 disabled:opacity-50"
              >
                CANCEL TASK
              </button>
            )}
          </div>
          {task.status === 'APPROVED' && (
            <p role="status" className="text-emerald-200">
              Plan approved. No robot movement is started in this phase.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
