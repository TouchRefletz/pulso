import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  CalendarPlus,
  ChevronRight,
  Copy,
  Layers,
  Maximize2,
  PauseCircle,
  Pin,
  Play,
  Repeat,
  Scissors,
  Split,
  Trash2,
} from 'lucide-react';
import type { TaskNode } from '../types';
import { getActivePauseForDate } from '../utils/recurrence';

export interface MergeLaneCandidate {
  id: string;
  title: string;
  swatch: string;
}

interface ContextMenuProps {
  node: TaskNode;
  nowAt: string;
  x: number;
  y: number;
  mergeCandidates: MergeLaneCandidate[];
  onClose: () => void;
  onFocus: (nodeId: string) => void;
  onStartPulse: (nodeId: string) => void;
  onMoveOrder: (nodeId: string, dir: 'up' | 'down' | 'top' | 'bottom') => void;
  onMergeIntoLane: (sourceId: string, targetId: string) => void;
  onSeparateLane: (nodeId: string) => void;
  onDuplicate: (nodeId: string) => void;
  onSplitBlocks: (nodeId: string, count: number) => void;
  onReschedule: (nodeId: string, days: number) => void;
  onOpenPauseEditor: (nodeId: string) => void;
  onResumeRoutine: (nodeId: string) => void;
  onToggleKind: (nodeId: string) => void;
  onTogglePin: (nodeId: string) => void;
  onArchive: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
}

export function ContextMenu({
  node,
  nowAt,
  x,
  y,
  mergeCandidates,
  onClose,
  onFocus,
  onStartPulse,
  onMoveOrder,
  onMergeIntoLane,
  onSeparateLane,
  onDuplicate,
  onSplitBlocks,
  onReschedule,
  onOpenPauseEditor,
  onResumeRoutine,
  onToggleKind,
  onTogglePin,
  onArchive,
  onDelete,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [showMore, setShowMore] = useState(false);
  const [showMergeList, setShowMergeList] = useState(false);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [sheetDragging, setSheetDragging] = useState(false);
  const [sheetClosing, setSheetClosing] = useState(false);
  const swipeRef = useRef<{
    startY: number;
    startX: number;
    startTime: number;
    dragging: boolean;
    dragY: number;
  } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; isMobile: boolean }>({
    left: x,
    top: y,
    isMobile: typeof window !== 'undefined' && window.innerWidth <= 640,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const el = menuRef.current;
    if (!el || !pos.isMobile) return;

    let pointerTrack: {
      pointerId: number;
      startY: number;
      startX: number;
      startTime: number;
      dragging: boolean;
      dragY: number;
    } | null = null;

    const finishDrag = (dragY: number, startTime: number) => {
      setSheetDragging(false);
      const velocity = dragY / Math.max(1, Date.now() - startTime);
      if (dragY > 84 || (dragY > 36 && velocity > 0.42)) {
        setSheetClosing(true);
        window.setTimeout(() => onClose(), 180);
      } else {
        setSheetDragY(0);
      }
    };

    const onPD = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (!(e.target as HTMLElement).closest('.sheet-grabber-row, .context-menu-header')) return;
      pointerTrack = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startX: e.clientX,
        startTime: Date.now(),
        dragging: false,
        dragY: 0,
      };
    };

    const onPM = (e: PointerEvent) => {
      if (!pointerTrack || e.pointerId !== pointerTrack.pointerId) return;
      const dy = e.clientY - pointerTrack.startY;
      const dx = Math.abs(e.clientX - pointerTrack.startX);
      if (!pointerTrack.dragging && dy > 6 && dy > dx) {
        pointerTrack.dragging = true;
        setSheetDragging(true);
      }
      if (pointerTrack.dragging) {
        pointerTrack.dragY = Math.max(0, dy);
        setSheetDragY(pointerTrack.dragY);
      }
    };

    const onPU = (e: PointerEvent) => {
      if (!pointerTrack || e.pointerId !== pointerTrack.pointerId) return;
      const t = pointerTrack;
      pointerTrack = null;
      if (!t.dragging) {
        setSheetDragging(false);
        return;
      }
      finishDrag(t.dragY, t.startTime);
    };

    const onTS = (e: TouchEvent) => {
      if (e.touches.length !== 1 || pointerTrack) return;
      if ((e.target as HTMLElement).closest('.sheet-grabber-row, .context-menu-header')) return;
      if (el.scrollTop > 2) return;
      swipeRef.current = {
        startY: e.touches[0].clientY,
        startX: e.touches[0].clientX,
        startTime: Date.now(),
        dragging: false,
        dragY: 0,
      };
    };
    const onTM = (e: TouchEvent) => {
      const s = swipeRef.current;
      if (!s || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - s.startY;
      const dx = Math.abs(e.touches[0].clientX - s.startX);
      if (!s.dragging && dy > 8 && dy > dx * 1.15) {
        s.dragging = true;
        setSheetDragging(true);
      }
      if (s.dragging) {
        e.preventDefault();
        s.dragY = Math.max(0, dy);
        setSheetDragY(s.dragY);
      }
    };
    const onTE = () => {
      const s = swipeRef.current;
      swipeRef.current = null;
      if (!s || !s.dragging) {
        setSheetDragging(false);
        return;
      }
      finishDrag(s.dragY, s.startTime);
    };
    el.addEventListener('pointerdown', onPD);
    window.addEventListener('pointermove', onPM);
    window.addEventListener('pointerup', onPU);
    window.addEventListener('pointercancel', onPU);
    el.addEventListener('touchstart', onTS, { passive: true });
    el.addEventListener('touchmove', onTM, { passive: false });
    el.addEventListener('touchend', onTE, { passive: true });
    el.addEventListener('touchcancel', onTE, { passive: true });
    return () => {
      el.removeEventListener('pointerdown', onPD);
      window.removeEventListener('pointermove', onPM);
      window.removeEventListener('pointerup', onPU);
      window.removeEventListener('pointercancel', onPU);
      el.removeEventListener('touchstart', onTS);
      el.removeEventListener('touchmove', onTM);
      el.removeEventListener('touchend', onTE);
      el.removeEventListener('touchcancel', onTE);
    };
  }, [pos.isMobile, onClose]);

  useLayoutEffect(() => {
    const clamp = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw <= 640) {
        setPos({ left: 10, top: 0, isMobile: true });
        return;
      }
      const pad = 10;
      const el = menuRef.current;
      const w = el?.offsetWidth || 236;
      const h = el?.offsetHeight || 280;
      setPos({
        left: Math.max(pad, Math.min(vw - w - pad, x)),
        top: Math.max(pad, Math.min(vh - h - pad, y)),
        isMobile: false,
      });
    };
    clamp();
    const ro = menuRef.current ? new ResizeObserver(() => clamp()) : null;
    if (ro && menuRef.current) ro.observe(menuRef.current);
    window.addEventListener('resize', clamp);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', clamp);
    };
  }, [x, y, showMore, showMergeList, mergeCandidates.length]);

  return (
    <>
      <div
        className={`popover-clickaway ${pos.isMobile ? 'mobile-sheet-backdrop' : ''}`}
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        className={`context-menu ${pos.isMobile ? 'is-mobile-sheet' : ''}`}
        role="menu"
        style={
          pos.isMobile
            ? {
                transform: sheetClosing
                  ? 'translateY(100%)'
                  : sheetDragY > 0
                  ? `translateY(${sheetDragY}px)`
                  : undefined,
                transition: sheetDragging ? 'none' : 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : { left: `${pos.left}px`, top: `${pos.top}px` }
        }
      >
        <div className="sheet-grabber-row" aria-hidden="true">
          <span className="sheet-grabber-bar" />
        </div>
        <div className="context-menu-header">{node.title}</div>

        <div className="context-order-row" role="group" aria-label="Ordenar na timeline">
          <span className="context-order-label">Ordem</span>
          <div className="context-order-btns">
            <button
              type="button"
              className="context-order-btn"
              title="Enviar para o topo"
              aria-label="Enviar para o topo"
              onClick={() => {
                onMoveOrder(node.id, 'top');
                onClose();
              }}
            >
              <ArrowUpToLine size={12} />
            </button>
            <button
              type="button"
              className="context-order-btn"
              title="Subir 1 posição"
              aria-label="Subir 1 posição"
              onClick={() => onMoveOrder(node.id, 'up')}
            >
              <ArrowUp size={12} />
            </button>
            <button
              type="button"
              className="context-order-btn"
              title="Descer 1 posição"
              aria-label="Descer 1 posição"
              onClick={() => onMoveOrder(node.id, 'down')}
            >
              <ArrowDown size={12} />
            </button>
            <button
              type="button"
              className="context-order-btn"
              title="Enviar para o fim"
              aria-label="Enviar para o fim"
              onClick={() => {
                onMoveOrder(node.id, 'bottom');
                onClose();
              }}
            >
              <ArrowDownToLine size={12} />
            </button>
          </div>
        </div>

        <button type="button" className="context-menu-item" onClick={() => { onFocus(node.id); onClose(); }}>
          <Maximize2 size={13} />
          <span>Focar timeline só nela</span>
        </button>

        <button type="button" className="context-menu-item" onClick={() => { onStartPulse(node.id); onClose(); }}>
          <Play size={13} />
          <span>Iniciar Modo Pulso</span>
        </button>

        {mergeCandidates.length > 0 && (
          <>
            <button
              type="button"
              className="advanced-toggle-btn in-menu"
              aria-expanded={showMergeList}
              onClick={() => setShowMergeList((v) => !v)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Layers size={13} />
                Unir na linha de...
              </span>
              <ChevronRight size={13} className={`adv-chevron ${showMergeList ? 'open' : ''}`} />
            </button>
            {showMergeList && (
              <div className="context-merge-list">
                {mergeCandidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    className="context-menu-item compact"
                    onClick={() => {
                      onMergeIntoLane(node.id, cand.id);
                      onClose();
                    }}
                  >
                    <span className="popover-color-dot" style={{ backgroundColor: cand.swatch }} />
                    <span className="context-merge-title">{cand.title}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {!node.soloRow && (
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              onSeparateLane(node.id);
              onClose();
            }}
          >
            <Split size={13} />
            <span>Deixar em linha própria</span>
          </button>
        )}

        {node.kind === 'continuous' ? (
          getActivePauseForDate(node, nowAt) ? (
            <>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  onResumeRoutine(node.id);
                  onClose();
                }}
              >
                <Play size={13} />
                <span>Retomar rotina agora</span>
              </button>
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  onOpenPauseEditor(node.id);
                  onClose();
                }}
              >
                <PauseCircle size={13} />
                <span>Alterar pausa...</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onOpenPauseEditor(node.id);
                onClose();
              }}
            >
              <PauseCircle size={13} />
              <span>Pausar até uma data...</span>
            </button>
          )
        ) : (
          <button type="button" className="context-menu-item" onClick={() => { onReschedule(node.id, 1); onClose(); }}>
            <CalendarPlus size={13} />
            <span>Estender +1 dia</span>
          </button>
        )}

        <button type="button" className="context-menu-item" onClick={() => { onToggleKind(node.id); onClose(); }}>
          <Repeat size={13} />
          <span>
            {node.kind === 'continuous'
              ? 'Converter para Prazo Único'
              : 'Converter para Contínua'}
          </span>
        </button>

        <div className="topbar-menu-divider" />

        <button
          type="button"
          className="advanced-toggle-btn in-menu"
          aria-expanded={showMore}
          onClick={() => setShowMore((v) => !v)}
        >
          <span>Mais ações</span>
          <ChevronRight size={13} className={`adv-chevron ${showMore ? 'open' : ''}`} />
        </button>

        {showMore && (
          <div className="topbar-menu-advanced-group">
            <button type="button" className="context-menu-item" onClick={() => { onDuplicate(node.id); onClose(); }}>
              <Copy size={13} />
              <span>Duplicar árvore</span>
              <kbd className="menu-kbd">⌘D</kbd>
            </button>

            {node.kind === 'deadline' && (
              <button type="button" className="context-menu-item" onClick={() => { onSplitBlocks(node.id, 3); onClose(); }}>
                <Scissors size={13} />
                <span>Fatiar prazo em 3 blocos</span>
              </button>
            )}

            <button type="button" className="context-menu-item" onClick={() => { onReschedule(node.id, 7); onClose(); }}>
              <CalendarPlus size={13} />
              <span>Adiar +1 semana</span>
            </button>

            <button type="button" className="context-menu-item" onClick={() => { onTogglePin(node.id); onClose(); }}>
              <Pin size={13} />
              <span>{node.pinned ? 'Desafixar do topo' : 'Fixar no topo'}</span>
            </button>

            <button type="button" className="context-menu-item" onClick={() => { onArchive(node.id); onClose(); }}>
              <Archive size={13} />
              <span>Arquivar</span>
            </button>
          </div>
        )}

        <div className="topbar-menu-divider" />

        <button
          type="button"
          className="context-menu-item danger"
          onClick={() => {
            onDelete(node.id);
            onClose();
          }}
        >
          <Trash2 size={13} />
          <span>Excluir</span>
        </button>
      </div>
    </>
  );
}
