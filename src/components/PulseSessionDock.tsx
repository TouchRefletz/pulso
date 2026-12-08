import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Coffee, Pause, Play, Plus, Square, Volume2 } from 'lucide-react';
import type { AmbientSound, PulseSession, PulseTimerMode, TaskNode } from '../types';
import {
  COLOR_THEMES,
  getAdaptiveNumericPace,
  getTaskProgress,
} from '../utils/models';
import { ambientAudio } from '../utils/ambientAudio';

interface PulseSessionDockProps {
  session: PulseSession;
  node: TaskNode;
  nowAt: string;
  dailyFocusedMinutes: number;
  dailyGoalMinutes: number;
  onToggleRun: () => void;
  onChangeMode: (mode: PulseTimerMode) => void;
  onChangeAmbient: (sound: AmbientSound) => void;
  onCompleteStep: (nodeId: string) => void;
  onQuickIncrement: (nodeId: string, delta: number) => void;
  onFinish: (loggedMinutes: number) => void;
  onOpenNode: (nodeId: string) => void;
}

const AMBIENT_OPTIONS: Array<{ id: AmbientSound; label: string }> = [
  { id: 'off', label: 'Mudo' },
  { id: 'rain', label: 'Chuva' },
  { id: 'brown', label: 'Marrom' },
  { id: 'cafe', label: 'Foco' },
];

function playSoftChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.14 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.7);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1400);
  } catch {
    // ignore audio errors
  }
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function PulseSessionDock({
  session,
  node,
  nowAt,
  dailyFocusedMinutes,
  dailyGoalMinutes,
  onToggleRun,
  onChangeMode,
  onChangeAmbient,
  onCompleteStep,
  onQuickIncrement,
  onFinish,
  onOpenNode,
}: PulseSessionDockProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const chimeFiredRef = useRef<boolean>(false);

  useEffect(() => {
    chimeFiredRef.current = false;
  }, [session.nodeId, session.mode, session.durationSec]);

  useEffect(() => {
    if (!session.running) {
      setNowMs(Date.now());
      return;
    }
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [session.running]);

  useEffect(() => {
    const sound = session.ambientSound ?? 'off';
    if (session.running && sound !== 'off') {
      ambientAudio.play(sound);
    } else {
      ambientAudio.stop();
    }
    return () => ambientAudio.stop();
  }, [session.running, session.ambientSound]);

  const elapsedSec = session.running
    ? session.elapsedBeforePauseSec + Math.max(0, Math.floor((nowMs - session.startedAtMs) / 1000))
    : session.elapsedBeforePauseSec;

  const isCountdown = session.mode !== 'flow' && session.durationSec > 0;
  const remainingSec = isCountdown ? Math.max(0, session.durationSec - elapsedSec) : 0;
  const isFinishedCountdown = isCountdown && remainingSec === 0;
  const displayClock = isCountdown ? formatClock(remainingSec) : formatClock(elapsedSec);
  const progressPct = isCountdown
    ? Math.min(100, (elapsedSec / Math.max(1, session.durationSec)) * 100)
    : 0;

  useEffect(() => {
    if (isFinishedCountdown && !chimeFiredRef.current) {
      chimeFiredRef.current = true;
      playSoftChime();
    }
  }, [isFinishedCountdown]);

  useEffect(() => {
    if (session.running) {
      document.title = `${displayClock} · ${node.title} — Pulso`;
    } else {
      document.title = `Pausado · ${node.title} — Pulso`;
    }
    return () => {
      document.title = 'Pulso — Horologia do Tempo';
    };
  }, [session.running, displayClock, node.title]);

  const theme = COLOR_THEMES[node.color];
  const progress = getTaskProgress(node, nowAt);
  const nextSubtask = useMemo(
    () =>
      node.children.find((c) => !c.optional && getTaskProgress(c, nowAt) < 100) ??
      node.children.find((c) => getTaskProgress(c, nowAt) < 100) ??
      null,
    [node.children, nowAt]
  );

  const numericPace = node.mode === 'numeric' ? getAdaptiveNumericPace(node, nowAt) : null;
  const quickStep =
    numericPace && numericPace.perDay >= 100
      ? 50
      : numericPace && numericPace.perDay >= 15
      ? 10
      : 1;

  const handleStopAndLog = () => {
    ambientAudio.stop();
    const loggedMinutes =
      session.mode === 'break'
        ? 0
        : elapsedSec >= 30
        ? Math.max(1, Math.round(elapsedSec / 60))
        : 0;
    onFinish(loggedMinutes);
  };

  const currentAmbient = session.ambientSound ?? 'off';
  const nextAmbient = () => {
    const idx = AMBIENT_OPTIONS.findIndex((o) => o.id === currentAmbient);
    const next = AMBIENT_OPTIONS[(idx + 1) % AMBIENT_OPTIONS.length];
    onChangeAmbient(next.id);
  };

  return (
    <aside className="pulse-dock" aria-label="Sessão de foco Pulso">
      {isCountdown && (
        <div
          className="pulse-dock-progress"
          style={{
            width: `${progressPct}%`,
            backgroundColor: session.mode === 'break' ? '#30D158' : theme.swatch,
          }}
        />
      )}

      <div className="pulse-dock-main">
        <div className="pulse-dock-task">
          <span
            className={`pulse-dock-dot ${session.running ? 'running' : ''}`}
            style={{ backgroundColor: session.mode === 'break' ? '#30D158' : theme.swatch }}
          />
          <button
            type="button"
            className="pulse-dock-title-btn"
            onClick={() => onOpenNode(node.id)}
            title="Abrir detalhes da tarefa"
          >
            <span className="pulse-dock-title">
              {session.mode === 'break' ? 'Pausa curta · ' : ''}
              {node.title}
            </span>
            <span className="pulse-dock-pct tabular-nums">{progress}%</span>
          </button>
          <span className="pulse-daily-goal tabular-nums" title="Meta diária de foco">
            {dailyFocusedMinutes}/{dailyGoalMinutes}m hoje
          </span>
        </div>

        <div className="pulse-dock-controls">
          <div className="pulse-mode-pills" role="group" aria-label="Modo de sessão">
            {(
              [
                { id: 'pomodoro', label: '25m' },
                { id: 'deep', label: '50m' },
                { id: 'flow', label: 'Fluxo' },
                { id: 'break', label: 'Pausa' },
              ] as Array<{ id: PulseTimerMode; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                className={`pulse-mode-pill ${session.mode === m.id ? 'active' : ''}`}
                onClick={() => onChangeMode(m.id)}
              >
                {m.id === 'break' && <Coffee size={10} style={{ marginRight: 3 }} />}
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`pulse-ambient-btn ${currentAmbient !== 'off' ? 'active' : ''}`}
            onClick={nextAmbient}
            title="Alternar ruído ambiente (Mudo / Chuva / Marrom / Foco)"
          >
            <Volume2 size={12} />
            <span>{AMBIENT_OPTIONS.find((o) => o.id === currentAmbient)?.label}</span>
          </button>

          <span
            className={`pulse-dock-clock tabular-nums ${isFinishedCountdown ? 'done' : ''}`}
          >
            {isFinishedCountdown ? 'Concluído' : displayClock}
          </span>

          <button
            type="button"
            className="pulse-dock-btn primary"
            onClick={onToggleRun}
            aria-label={session.running ? 'Pausar sessão' : 'Retomar sessão'}
            title={session.running ? 'Pausar' : 'Retomar'}
          >
            {session.running ? <Pause size={13} /> : <Play size={13} />}
          </button>

          {session.mode !== 'break' && node.mode === 'checklist' && nextSubtask && (
            <button
              type="button"
              className="pulse-dock-step-btn"
              onClick={() => onCompleteStep(nextSubtask.id)}
              title={`Concluir ${nextSubtask.title}`}
            >
              <Check size={12} />
              <span>{nextSubtask.title}</span>
            </button>
          )}

          {session.mode !== 'break' && node.mode === 'numeric' && numericPace && numericPace.remaining > 0 && (
            <button
              type="button"
              className="pulse-dock-step-btn tabular-nums"
              onClick={() => onQuickIncrement(node.id, quickStep)}
              title={`Somar +${quickStep}`}
            >
              <Plus size={12} />
              <span>{quickStep}</span>
            </button>
          )}

          <button
            type="button"
            className="pulse-dock-btn stop"
            onClick={handleStopAndLog}
            title="Encerrar e registrar tempo focado"
            aria-label="Encerrar sessão"
          >
            <Square size={11} />
            <span>Encerrar</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
