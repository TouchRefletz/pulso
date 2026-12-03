import { useMemo, useState } from 'react';
import { Check, Download, FileText, Image as ImageIcon, Upload, X } from 'lucide-react';
import type { ColorTheme, TaskNode } from '../types';
import { COLOR_THEMES } from '../utils/models';
import {
  exportTasksToTickTickCsv,
  mergeImportedTasks,
  parseTickTickCsv,
} from '../utils/importers/ticktickCsv';
import {
  exportTasksToIcs,
  exportTasksToMarkdown,
  generateTimelineSvgSnapshot,
  parseIcsCalendar,
  parseMarkdownChecklistPaste,
} from '../utils/importers/icsAndMarkdown';
import { validateImportedTasks } from '../utils/tree';

export type ImportTab = 'ticktick' | 'ics' | 'markdown' | 'json' | 'export';

interface ImportModalProps {
  initialTab?: ImportTab;
  existingTasks: TaskNode[];
  onApplyImport: (nextTasks: TaskNode[], summaryMessage: string) => void;
  onClose: () => void;
}

function triggerDownload(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ImportModal({
  initialTab = 'ticktick',
  existingTasks,
  onApplyImport,
  onClose,
}: ImportModalProps) {
  const [tab, setTab] = useState<ImportTab>(initialTab);
  const [rawTickTick, setRawTickTick] = useState('');
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [dedupMode, setDedupMode] = useState<'skip' | 'update' | 'duplicate'>('skip');
  const [customListColors, setCustomListColors] = useState<Record<string, ColorTheme>>({});

  const [rawIcs, setRawIcs] = useState('');
  const [mdTitle, setMdTitle] = useState('Checklist importado');
  const [rawMd, setRawMd] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  const tickPreview = useMemo(() => {
    if (!rawTickTick.trim()) return null;
    return parseTickTickCsv(rawTickTick, {
      includeCompleted,
      customListColors,
    });
  }, [rawTickTick, includeCompleted, customListColors]);

  const icsPreview = useMemo(() => {
    if (!rawIcs.trim()) return [];
    return parseIcsCalendar(rawIcs);
  }, [rawIcs]);

  const handleFileRead = (e: React.ChangeEvent<HTMLInputElement>, target: 'ticktick' | 'ics' | 'json') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      if (target === 'ticktick') setRawTickTick(text);
      else if (target === 'ics') setRawIcs(text);
      else {
        try {
          const parsed = JSON.parse(text);
          const validated = validateImportedTasks(parsed);
          if (!validated) {
            setJsonError('Arquivo JSON inválido para o Pulso.');
            return;
          }
          onApplyImport(validated, `Backup JSON importado (${validated.length} linhas)`);
          onClose();
        } catch {
          setJsonError('Não foi possível ler este arquivo JSON.');
        }
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmTickTick = () => {
    if (!tickPreview || tickPreview.tasks.length === 0) return;
    const { merged, added, updated, skipped } = mergeImportedTasks(
      existingTasks,
      tickPreview.tasks,
      dedupMode
    );
    onApplyImport(
      merged,
      `TickTick importado: +${added} novas${updated ? `, ${updated} atualizadas` : ''}${
        skipped ? `, ${skipped} duplicadas ignoradas` : ''
      }`
    );
    onClose();
  };

  const handleConfirmIcs = () => {
    if (icsPreview.length === 0) return;
    const { merged, added, updated } = mergeImportedTasks(existingTasks, icsPreview, dedupMode);
    onApplyImport(merged, `Calendário .ics importado (+${added}, ${updated} atualizados)`);
    onClose();
  };

  const handleConfirmMarkdown = () => {
    if (!rawMd.trim()) return;
    const node = parseMarkdownChecklistPaste(rawMd, mdTitle);
    onApplyImport([node, ...existingTasks], `Checklist "${node.title}" importado com ${node.children.length} etapas`);
    onClose();
  };

  const handleExportPng = () => {
    const svg = generateTimelineSvgSnapshot(existingTasks);
    const img = new Image();
    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((pngBlob) => {
          if (pngBlob) {
            const pngUrl = URL.createObjectURL(pngBlob);
            const a = document.createElement('a');
            a.href = pngUrl;
            a.download = `pulso-timeline-${new Date().toISOString().slice(0, 10)}.png`;
            a.click();
            URL.revokeObjectURL(pngUrl);
          }
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="studio-modal large"
        role="dialog"
        aria-modal="true"
        aria-label="Importar e Exportar"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="studio-modal-header">
          <div>
            <h2 className="studio-modal-title">Central de Importação & Exportação</h2>
            <p className="studio-modal-sub">
              Traga suas tarefas do TickTick, Google/Apple Calendar ou Notion para a timeline visual
            </p>
          </div>
          <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>

        <div className="import-tabs-row">
          {(
            [
              ['ticktick', 'TickTick CSV'],
              ['ics', 'Calendário .ics'],
              ['markdown', 'Notion / Markdown'],
              ['json', 'Backup JSON'],
              ['export', 'Exportar'],
            ] as Array<[ImportTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`import-tab-btn ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="studio-modal-body">
          {tab === 'ticktick' && (
            <div className="import-section">
              <div className="import-guide-box">
                <strong>Como exportar do TickTick:</strong> Web/Desktop → <em>Settings → Backup &amp; Restore → Generate Backup (.csv)</em>. O Pulso detecta automaticamente tarefas recorrentes como <strong>Contínuas</strong>, prazos como <strong>Prazo Único</strong>, reconstruindo subtarefas e listas.
              </div>

              <div className="import-upload-row">
                <label className="import-file-btn">
                  <Upload size={14} />
                  <span>Selecionar arquivo .csv do TickTick</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    style={{ display: 'none' }}
                    onChange={(e) => handleFileRead(e, 'ticktick')}
                  />
                </label>

                <label className="import-check-inline">
                  <input
                    type="checkbox"
                    checked={includeCompleted}
                    onChange={(e) => setIncludeCompleted(e.target.checked)}
                  />
                  <span>Incluir já concluídas</span>
                </label>

                <select
                  className="apple-small-select"
                  value={dedupMode}
                  onChange={(e) => setDedupMode(e.target.value as 'skip' | 'update' | 'duplicate')}
                >
                  <option value="skip">Pular já importadas</option>
                  <option value="update">Atualizar existentes</option>
                  <option value="duplicate">Importar como novas</option>
                </select>
              </div>

              <textarea
                rows={4}
                className="notion-notes-area mono"
                placeholder="Ou cole o conteúdo do backup CSV do TickTick aqui..."
                value={rawTickTick}
                onChange={(e) => setRawTickTick(e.target.value)}
              />

              {tickPreview && (
                <div className="import-preview-card">
                  <div className="import-preview-stats tabular-nums">
                    <span><strong>{tickPreview.stats.totalRows}</strong> tarefas lidas</span>
                    <span><strong>{tickPreview.stats.continuousCount}</strong> Contínuas</span>
                    <span><strong>{tickPreview.stats.deadlineCount}</strong> Prazo Único</span>
                    <span><strong>{tickPreview.stats.subtaskCount}</strong> subtarefas</span>
                    <span><strong>{tickPreview.stats.inboxCount}</strong> sem data (Inbox)</span>
                  </div>

                  {tickPreview.stats.lists.length > 0 && (
                    <div className="import-list-colors">
                      <span className="import-sub-label">Cor por Lista do TickTick:</span>
                      <div className="import-list-grid">
                        {tickPreview.stats.lists.map((listName) => {
                          const currentColor =
                            customListColors[listName] ?? tickPreview.listColorMap[listName] ?? 'indigo';
                          return (
                            <div key={listName} className="import-list-chip">
                              <span>{listName}</span>
                              <div className="import-mini-dots">
                                {(Object.keys(COLOR_THEMES) as ColorTheme[]).map((cKey) => (
                                  <button
                                    key={cKey}
                                    type="button"
                                    className={`mini-dot-btn ${currentColor === cKey ? 'active' : ''}`}
                                    style={{ backgroundColor: COLOR_THEMES[cKey].swatch }}
                                    onClick={() =>
                                      setCustomListColors((prev) => ({ ...prev, [listName]: cKey }))
                                    }
                                    aria-label={`${listName}: ${cKey}`}
                                  />
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="import-action-bar">
                    <button
                      type="button"
                      className="topbar-primary-btn"
                      disabled={tickPreview.tasks.length === 0}
                      onClick={handleConfirmTickTick}
                    >
                      <Check size={14} />
                      <span>Importar {tickPreview.tasks.length} linhas para o Pulso</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'ics' && (
            <div className="import-section">
              <div className="import-guide-box">
                Importe arquivos <code>.ics</code> do Google Calendar, Apple Calendar ou do feed de calendário do TickTick (<code>VEVENT</code> / <code>VTODO</code> + recorrências).
              </div>
              <label className="import-file-btn">
                <Upload size={14} />
                <span>Selecionar arquivo .ics</span>
                <input
                  type="file"
                  accept=".ics,text/calendar"
                  style={{ display: 'none' }}
                  onChange={(e) => handleFileRead(e, 'ics')}
                />
              </label>
              <textarea
                rows={5}
                className="notion-notes-area mono"
                placeholder="Ou cole o conteúdo BEGIN:VCALENDAR ... aqui"
                value={rawIcs}
                onChange={(e) => setRawIcs(e.target.value)}
              />
              <div className="import-action-bar">
                <span className="tabular-nums" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {icsPreview.length} eventos/tarefas detectados
                </span>
                <button
                  type="button"
                  className="topbar-primary-btn"
                  disabled={icsPreview.length === 0}
                  onClick={handleConfirmIcs}
                >
                  <Check size={14} />
                  <span>Importar .ics</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'markdown' && (
            <div className="import-section">
              <div className="import-guide-box">
                Cole listas do <strong>Notion</strong>, <strong>Obsidian</strong> ou notas (<code>- [ ] Etapa 1</code>) para converter instantaneamente em uma barra com subtarefas distribuídas no tempo.
              </div>
              <input
                type="text"
                className="apple-small-input"
                value={mdTitle}
                onChange={(e) => setMdTitle(e.target.value)}
                placeholder="Nome da tarefa principal"
              />
              <textarea
                rows={6}
                className="notion-notes-area mono"
                placeholder={'- [ ] Estudar capítulo 1\n- [ ] Resolver exercícios\n- [x] Baixar material'}
                value={rawMd}
                onChange={(e) => setRawMd(e.target.value)}
              />
              <div className="import-action-bar">
                <button
                  type="button"
                  className="topbar-primary-btn"
                  disabled={!rawMd.trim()}
                  onClick={handleConfirmMarkdown}
                >
                  <Check size={14} />
                  <span>Converter em barra na Timeline</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'json' && (
            <div className="import-section">
              <div className="import-guide-box">
                Restaure um backup completo salvo anteriormente pelo próprio Pulso (<code>.json</code>).
              </div>
              <label className="import-file-btn">
                <Upload size={14} />
                <span>Carregar arquivo .json do Pulso</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  style={{ display: 'none' }}
                  onChange={(e) => handleFileRead(e, 'json')}
                />
              </label>
              {jsonError && <div className="import-error-msg">{jsonError}</div>}
            </div>
          )}

          {tab === 'export' && (
            <div className="export-grid">
              <button
                type="button"
                className="export-card-btn"
                onClick={() =>
                  triggerDownload(
                    JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tasks: existingTasks }, null, 2),
                    `pulso-backup-${new Date().toISOString().slice(0, 10)}.json`,
                    'application/json'
                  )
                }
              >
                <Download size={16} />
                <strong>Backup Completo (.json)</strong>
                <span>Preserva árvore infinita, padrões e histórico</span>
              </button>

              <button
                type="button"
                className="export-card-btn"
                onClick={() =>
                  triggerDownload(
                    exportTasksToTickTickCsv(existingTasks),
                    `pulso-ticktick-${new Date().toISOString().slice(0, 10)}.csv`,
                    'text/csv;charset=utf-8'
                  )
                }
              >
                <FileText size={16} />
                <strong>CSV compatível TickTick</strong>
                <span>Para levar de volta ou abrir no Excel</span>
              </button>

              <button
                type="button"
                className="export-card-btn"
                onClick={() =>
                  triggerDownload(
                    exportTasksToIcs(existingTasks),
                    `pulso-calendario-${new Date().toISOString().slice(0, 10)}.ics`,
                    'text/calendar;charset=utf-8'
                  )
                }
              >
                <Download size={16} />
                <strong>Calendário (.ics)</strong>
                <span>Importe no Google ou Apple Calendar</span>
              </button>

              <button
                type="button"
                className="export-card-btn"
                onClick={() =>
                  triggerDownload(
                    exportTasksToMarkdown(existingTasks),
                    `pulso-resumo-${new Date().toISOString().slice(0, 10)}.md`,
                    'text/markdown;charset=utf-8'
                  )
                }
              >
                <FileText size={16} />
                <strong>Markdown (.md)</strong>
                <span>Compatível com Notion e Obsidian</span>
              </button>

              <button
                type="button"
                className="export-card-btn"
                onClick={() =>
                  triggerDownload(
                    generateTimelineSvgSnapshot(existingTasks),
                    `pulso-timeline-${new Date().toISOString().slice(0, 10)}.svg`,
                    'image/svg+xml;charset=utf-8'
                  )
                }
              >
                <ImageIcon size={16} />
                <strong>Imagem Vetorial (.svg)</strong>
                <span>Snapshot nítido da sua timeline atual</span>
              </button>

              <button type="button" className="export-card-btn" onClick={handleExportPng}>
                <ImageIcon size={16} />
                <strong>Imagem PNG (.png)</strong>
                <span>Pronta para compartilhar ou salvar</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
