import { useEffect, useState } from 'react';

import type { ParallelGoal } from '../hooks/useExtensionMessages.js';
import { transport } from '../transport/index.js';
import { Button } from './ui/Button.js';

interface ParallelGoalPanelProps {
  isOpen: boolean;
  onClose: () => void;
  configured: boolean;
  defaultModel: string;
  goal: ParallelGoal | null;
  error: string;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export function ParallelGoalPanel({
  isOpen,
  onClose,
  configured,
  defaultModel,
  goal,
  error,
}: ParallelGoalPanelProps) {
  const [file, setFile] = useState<File | null>(null);
  const [instruction, setInstruction] = useState('');
  const [model, setModel] = useState(defaultModel);
  const [recordLimit, setRecordLimit] = useState(10);
  const [localError, setLocalError] = useState('');
  const [isEncoding, setIsEncoding] = useState(false);
  const [submissionPending, setSubmissionPending] = useState(false);

  useEffect(() => {
    if (defaultModel && !model) setModel(defaultModel);
  }, [defaultModel, model]);

  useEffect(() => {
    if (goal || error) setSubmissionPending(false);
  }, [goal, error]);

  if (!isOpen) return null;
  const running = goal?.status === 'planning' || goal?.status === 'working';
  const canSubmit = configured && file && !running && !isEncoding && !submissionPending;

  const submit = async () => {
    if (!canSubmit) return;
    setLocalError('');
    setSubmissionPending(true);
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setLocalError('.xlsx 파일만 업로드할 수 있습니다.');
      setSubmissionPending(false);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setLocalError('엑셀 파일은 최대 5MB까지 업로드할 수 있습니다.');
      setSubmissionPending(false);
      return;
    }

    setIsEncoding(true);
    try {
      const fileBase64 = await readFileAsBase64(file);
      transport.send({
        type: 'startCivilComplaintWorkbook',
        fileName: file.name,
        fileBase64,
        model: model.trim() || defaultModel,
        recordLimit,
        instruction: instruction.trim() || undefined,
      });
    } catch {
      setLocalError('파일을 읽지 못했습니다. 다시 선택해주세요.');
      setSubmissionPending(false);
    } finally {
      setIsEncoding(false);
    }
  };

  return (
    <section className="absolute top-10 right-10 bottom-10 z-30 w-[min(520px,calc(100%-20px))] pixel-panel flex flex-col overflow-hidden">
      <header className="flex items-center justify-between border-b-2 border-border px-12 py-8">
        <div>
          <h2 className="m-0 text-lg">민원 병렬 처리</h2>
          <p className="m-0 mt-2 text-xs text-text-muted">분류 · 근거 조사 · 초안 · 검수</p>
        </div>
        <button className="text-xl text-text-muted hover:text-text" onClick={onClose} title="Close">
          ×
        </button>
      </header>

      <div className="p-12 overflow-y-auto flex-1">
        {!configured && (
          <p className="m-0 mb-10 text-sm text-warning">
            터미널에 OPENROUTER_API_KEY를 설정한 뒤 서버를 다시 시작하세요.
          </p>
        )}

        <label className="block text-sm text-text-muted mb-3">민원 엑셀</label>
        <label className="block bg-bg-dark border-2 border-border p-8 cursor-pointer hover:border-accent">
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            disabled={running}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setLocalError('');
            }}
          />
          <span className="text-sm">{file ? file.name : '.xlsx 파일 선택'}</span>
          {file && (
            <span className="block text-xs text-text-muted mt-2">{formatBytes(file.size)}</span>
          )}
        </label>

        <label className="block text-sm text-text-muted mt-8 mb-3">처리 지침</label>
        <textarea
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          rows={3}
          placeholder="예: 인사·복무 관련 민원을 우선하고 답변은 600자 이내로 작성"
          className="w-full resize-none bg-bg-dark border-2 border-border text-text p-8 text-sm outline-none focus:border-accent"
          disabled={running}
        />

        <div className="grid grid-cols-[1fr_130px] gap-8 mt-8">
          <div>
            <label className="block text-sm text-text-muted mb-3">Model</label>
            <input
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className="w-full bg-bg-dark border-2 border-border text-text px-6 py-5 text-sm outline-none focus:border-accent"
              disabled={running}
            />
          </div>
          <div>
            <label className="block text-sm text-text-muted mb-3">처리 건수</label>
            <select
              value={recordLimit}
              onChange={(event) => setRecordLimit(Number(event.target.value))}
              className="w-full bg-bg-dark border-2 border-border text-text px-6 py-5 text-sm"
              disabled={running}
            >
              <option value={5}>5건</option>
              <option value={10}>10건</option>
              <option value={20}>20건</option>
              <option value={50}>50건</option>
            </select>
          </div>
        </div>

        <p className="text-xs text-text-muted mt-8 mb-0">
          선택한 민원 내용은 분석을 위해 OpenRouter 모델로 전송됩니다. 원본 파일은 서버에 저장하지
          않습니다.
        </p>

        <Button
          variant={canSubmit ? 'accent' : 'disabled'}
          className="mt-10 w-full"
          onClick={() => void submit()}
          disabled={!canSubmit}
        >
          {running || isEncoding || submissionPending ? '처리 중...' : '4개 에이전트 실행'}
        </Button>

        {(localError || error) && (
          <p className="text-sm text-status-error mt-8 whitespace-pre-wrap">
            {localError || error}
          </p>
        )}

        {goal && (
          <div className="mt-14 border-t-2 border-border pt-10">
            <div className="flex justify-between gap-8 mb-4">
              <strong className="text-base break-all">{goal.sourceFileName ?? goal.prompt}</strong>
              <span className="text-sm text-accent-bright shrink-0">
                {statusLabel(goal.status)}
              </span>
            </div>
            {goal.recordCount !== undefined && (
              <p className="text-xs text-text-muted mt-0 mb-8">
                전체 {goal.totalRecordCount}건 중 {goal.recordCount}건 처리
              </p>
            )}
            {goal.error && <p className="text-sm text-status-error">{goal.error}</p>}
            {goal.summary && (
              <pre className="text-xs whitespace-pre-wrap overflow-x-auto bg-bg-dark p-8 border-2 border-border mb-8">
                {goal.summary}
              </pre>
            )}
            <div className="divide-y-2 divide-border">
              {goal.tasks.map((task) => (
                <details key={task.id} className="py-8" open={task.status === 'failed'}>
                  <summary className="cursor-pointer text-sm flex justify-between gap-8">
                    <span>{task.title}</span>
                    <span className="text-text-muted">{statusLabel(task.status)}</span>
                  </summary>
                  <p className="text-xs text-text-muted whitespace-pre-wrap">{task.description}</p>
                  {(task.result || task.error) && (
                    <pre className="text-xs whitespace-pre-wrap overflow-x-auto bg-bg-dark p-8 border border-border">
                      {task.result ?? task.error}
                    </pre>
                  )}
                </details>
              ))}
            </div>
            {goal.status === 'review' && (
              <div className="grid grid-cols-2 gap-8 mt-10">
                <Button
                  variant="accent"
                  onClick={() => transport.send({ type: 'approveParallelGoal' })}
                >
                  승인
                </Button>
                <Button onClick={() => transport.send({ type: 'rejectParallelGoal' })}>반려</Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma === -1) reject(new Error('Invalid data URL'));
      else resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    planning: '준비 중',
    queued: '대기',
    working: '작업 중',
    done: '완료',
    review: '승인 대기',
    approved: '승인됨',
    rejected: '반려됨',
    failed: '실패',
  };
  return labels[status] ?? status;
}
