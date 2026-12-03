import { GripVertical, Plus, Trash2, Wand2, X } from 'lucide-react';
import type { TaskNode } from '../types';
import { COLOR_THEMES, PRIORITY_SPECS } from '../utils/models';

interface InboxDrawerProps {
  items: TaskNode[];
  onClose: () => void;
  onAddInboxItem: (title: string) => void;
  onAutoSchedule: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
  onOpenNode: (nodeId: string) => void;
}

export function InboxDrawer({
  items,
  onClose,
  onAddInboxItem,
  onAutoSchedule,
  onDelete,
  onOpenNode,
}: InboxDrawerProps) {
  const handleForm = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem('inboxTitle') as HTMLInputElement;
    const val = input.value.trim();
    if (!val) return;
    onAddInboxItem(val);
    input.value = '';
  };

  return (
    <aside className="inbox-drawer" aria-label="Inbox sem data">
      <div className="inbox-header">
        <div>
          <div className="inbox-title">Inbox · Backlog</div>
          <div className="inbox-sub">Arraste um cartão direto para a timeline</div>
        </div>
        <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar Inbox">
          <X size={14} />
        </button>
      </div>

      <form className="inbox-add-form" onSubmit={handleForm}>
        <Plus size={14} style={{ color: 'var(--text-muted)' }} />
        <input
          name="inboxTitle"
          type="text"
          placeholder="Capturar ideia sem data..."
          className="inbox-add-input"
        />
      </form>

      <div className="inbox-list">
        {items.length === 0 ? (
          <div className="inbox-empty">
            Nenhum item sem data. Use <code>Q</code> ou capture acima.
          </div>
        ) : (
          items.map((item) => {
            const theme = COLOR_THEMES[item.color];
            const prio = PRIORITY_SPECS.find((p) => p.id === (item.priority ?? 3));
            return (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-pulso-inbox-id', item.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                className="inbox-card"
                style={{ borderLeftColor: theme.swatch }}
                onClick={() => onOpenNode(item.id)}
              >
                <div className="inbox-card-top">
                  <GripVertical size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  <span className="inbox-card-title">{item.title}</span>
                  {prio && (
                    <span className="inbox-prio-tag" style={{ color: prio.color }}>
                      {prio.short}
                    </span>
                  )}
                </div>

                <div className="inbox-card-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="inbox-fit-btn"
                    onClick={() => onAutoSchedule(item.id)}
                    title="Encaixar automaticamente no próximo horário livre"
                  >
                    <Wand2 size={11} />
                    <span>Encaixar livre</span>
                  </button>
                  <button
                    type="button"
                    className="inbox-del-btn"
                    onClick={() => onDelete(item.id)}
                    aria-label={`Excluir ${item.title}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
