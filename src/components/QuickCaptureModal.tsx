import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Inbox, Repeat, Sparkles, Wand2, X } from 'lucide-react';
import type { TaskKind } from '../types';
import { parsePtBrTaskInput } from '../utils/nlpPtBr';
import { formatRecurrenceLabel } from '../utils/recurrence';
import { formatShortDateTime } from '../utils/time';

interface QuickCaptureModalProps {
  onCreate: (opts: {
    title: string;
    kind: TaskKind;
    startAt: string;
    endAt: string;
    recurrence?: ReturnType<typeof parsePtBrTaskInput>['recurrence'];
    priority: 1 | 2 | 3 | 4;
    tags: string[];
    space?: string;
    energy?: 'high' | 'medium' | 'low';
    isMilestone: boolean;
    toInbox: boolean;
    fitFreeSlot: boolean;
    durationMinutes: number;
  }) => void;
  onClose: () => void;
}

export function QuickCaptureModal({ onCreate, onClose }: QuickCaptureModalProps) {
  const [raw, setRaw] = useState('');
  const [kindOverride, setKindOverride] = useState<TaskKind | null>(null);
  const [toInbox, setToInbox] = useState(false);
  const [fitFreeSlot, setFitFreeSlot] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const parsed = useMemo(() => parsePtBrTaskInput(raw, new Date()), [raw]);
  const effectiveKind = kindOverride ?? parsed.kind;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsed.title.trim()) return;
    onCreate({
      title: parsed.title,
      kind: effectiveKind,
      startAt: parsed.startAt,
      endAt: parsed.endAt,
      recurrence:
        effectiveKind === 'continuous'
          ? parsed.recurrence ?? { freq: 'daily' }
          : undefined,
      priority: parsed.priority,
      tags: parsed.tags,
      space: parsed.space,
      energy: parsed.energy,
      isMilestone: effectiveKind === 'deadline' ? parsed.isMilestone : false,
      toInbox,
      fitFreeSlot,
      durationMinutes: parsed.durationMinutes,
    });
    onClose();
  };

  return (
    <div className="modal-backdrop floating-top" onClick={onClose}>
      <div
        className="quick-capture-card"
        role="dialog"
        aria-modal="true"
        aria-label="Captura rápida em Português"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="quick-capture-head">
          <div className="quick-capture-badge">
            <Sparkles size={13} />
            <span>Captura Rápida · Linguagem Natural PT-BR</span>
          </div>
          <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
            <X size={14} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <input
            ref={inputRef}
            type="text"
            className="quick-capture-input"
            placeholder='Ex.: "Academia seg qua sex 19h #saúde" ou "Relatório sexta 18h !alta @trabalho"'
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                setKindOverride((prev) =>
                  (prev ?? parsed.kind) === 'deadline' ? 'continuous' : 'deadline'
                );
              }
            }}
          />

          {/* Kind Separation Switch */}
          <div className="quick-kind-row">
            <button
              type="button"
              className={`quick-kind-card ${effectiveKind === 'deadline' ? 'active deadline' : ''}`}
              onClick={() => setKindOverride('deadline')}
            >
              <Calendar size={14} />
              <div>
                <strong>Prazo Único</strong>
                <span>Fazer 1 vez até a data</span>
              </div>
            </button>
            <button
              type="button"
              className={`quick-kind-card ${effectiveKind === 'continuous' ? 'active continuous' : ''}`}
              onClick={() => setKindOverride('continuous')}
            >
              <Repeat size={14} />
              <div>
                <strong>Contínua</strong>
                <span>Ritmo recorrente / hábito</span>
              </div>
            </button>
          </div>

          {/* Live NLP Interpretation Preview */}
          {raw.trim() && (
            <div className="quick-nlp-preview">
              <div className="quick-nlp-title">{parsed.title}</div>
              <div className="quick-nlp-chips tabular-nums">
                <span className="nlp-chip">
                  {effectiveKind === 'continuous'
                    ? `↻ ${formatRecurrenceLabel(parsed.recurrence ?? { freq: 'daily' })}`
                    : `${formatShortDateTime(parsed.startAt)} → ${formatShortDateTime(parsed.endAt)}`}
                </span>
                <span className="nlp-chip">P{parsed.priority}</span>
                {parsed.space && <span className="nlp-chip">@{parsed.space}</span>}
                {parsed.tags.map((t) => (
                  <span key={t} className="nlp-chip">#{t}</span>
                ))}
                {parsed.isMilestone && <span className="nlp-chip">◆ Marco</span>}
              </div>
            </div>
          )}

          <div className="quick-capture-footer">
            <div className="quick-capture-options">
              <button
                type="button"
                className={`quick-opt-pill ${toInbox ? 'active' : ''}`}
                onClick={() => {
                  setToInbox((v) => !v);
                  if (!toInbox) setFitFreeSlot(false);
                }}
              >
                <Inbox size={12} />
                <span>Guardar na Inbox (sem data)</span>
              </button>

              {!toInbox && effectiveKind === 'deadline' && (
                <button
                  type="button"
                  className={`quick-opt-pill ${fitFreeSlot ? 'active' : ''}`}
                  onClick={() => setFitFreeSlot((v) => !v)}
                >
                  <Wand2 size={12} />
                  <span>Encaixar no próximo horário livre</span>
                </button>
              )}
            </div>

            <button
              type="submit"
              className="topbar-primary-btn"
              disabled={!raw.trim()}
            >
              <span>Criar (Enter)</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
