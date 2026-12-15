import { useState } from 'react';
import { Cloud, CloudOff, ExternalLink, RefreshCw, RotateCcw, Sparkles, Trash2, UploadCloud, DownloadCloud, X } from 'lucide-react';
import type { HistorySnapshot, RoutineZone, TaskTemplate, ThemeMode } from '../types';
import type { GitHubSyncConfig } from '../utils/githubSync';

/* 1. Templates Modal */
interface TemplatesModalProps {
  templates: TaskTemplate[];
  onUseTemplate: (tpl: TaskTemplate) => void;
  onDeleteTemplate: (id: string) => void;
  onClose: () => void;
}

export function TemplatesModal({
  templates,
  onUseTemplate,
  onDeleteTemplate,
  onClose,
}: TemplatesModalProps) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="studio-modal" role="dialog" aria-modal="true" aria-label="Templates" onClick={(e) => e.stopPropagation()}>
        <div className="studio-modal-header">
          <div>
            <h2 className="studio-modal-title">Templates Reutilizáveis</h2>
            <p className="studio-modal-sub">Instancie fluxos inteiros com datas ajustadas para hoje</p>
          </div>
          <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>

        <div className="studio-modal-body">
          {templates.length === 0 ? (
            <div className="stats-empty">
              Abra qualquer barra e clique em <em>Salvar template</em> para guardar um fluxo reutilizável.
            </div>
          ) : (
            <div className="templates-list">
              {templates.map((tpl) => (
                <div key={tpl.id} className="template-card">
                  <div>
                    <strong>{tpl.name}</strong>
                    <p>{tpl.description || `${tpl.root.children.length} etapas incluídas`}</p>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="topbar-primary-btn"
                      onClick={() => {
                        onUseTemplate(tpl);
                        onClose();
                      }}
                    >
                      <Sparkles size={12} />
                      <span>Usar hoje</span>
                    </button>
                    <button
                      type="button"
                      className="card-delete-btn"
                      onClick={() => onDeleteTemplate(tpl.id)}
                      aria-label={`Excluir ${tpl.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* 2. Keyboard Shortcuts Modal (?) */
export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const shortcuts = [
    ['Q', 'Captura rápida em Português (Linguagem Natural)'],
    ['N', 'Nova tarefa na timeline'],
    ['Ctrl/Cmd + K', 'Busca avançada com operadores + comandos'],
    ['Ctrl/Cmd + Z', 'Desfazer última ação'],
    ['Ctrl/Cmd + Shift + Z', 'Refazer ação'],
    ['Ctrl/Cmd + D', 'Duplicar barra selecionada/aberta'],
    ['1 – 5', 'Alternar Visões (Timeline, Matriz, Quadro, Mês, Contínuas)'],
    ['H / T', 'Ir para linha Agora (Hoje)'],
    ['Alt + Scroll / + -', 'Zoom na Timeline (sem mexer no zoom do Chrome)'],
    ['Alt + Arrastar', 'Ajuste fino livre sem snap na grade'],
    ['Shift + Clique', 'Seleção múltipla para ações em lote'],
    ['Botão Direito', 'Menu de contexto rápido na barra'],
    ['Segurar 450ms', 'Focar timeline fechada só naquela tarefa'],
    ['Z', 'Modo Zen (tela limpa)'],
    ['?', 'Abrir este guia de atalhos'],
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="studio-modal" role="dialog" aria-modal="true" aria-label="Atalhos" onClick={(e) => e.stopPropagation()}>
        <div className="studio-modal-header">
          <div>
            <h2 className="studio-modal-title">Atalhos &amp; Gestos do Pulso</h2>
            <p className="studio-modal-sub">Domine a timeline pelo teclado e mouse</p>
          </div>
          <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>

        <div className="studio-modal-body">
          <div className="shortcuts-grid">
            {shortcuts.map(([key, desc]) => (
              <div key={key} className="shortcut-row">
                <kbd className="shortcut-kbd">{key}</kbd>
                <span>{desc}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* 3. Settings, Themes, Routine Zones & Snapshots Modal */
interface SettingsModalProps {
  theme: ThemeMode;
  onChangeTheme: (t: ThemeMode) => void;
  showTimeProgress: boolean;
  onToggleTimeProgress: () => void;
  dailyGoalMinutes: number;
  onChangeDailyGoal: (mins: number) => void;
  routineZones: RoutineZone[];
  showRoutineZones: boolean;
  onToggleRoutineZones: () => void;
  onResetRoutineZones: () => void;
  snapshots: HistorySnapshot[];
  onSaveSnapshotNow: () => void;
  onRestoreSnapshot: (snap: HistorySnapshot) => void;
  syncConfig: GitHubSyncConfig | null;
  syncBusy: boolean;
  syncError: string | null;
  onConnectGitHub: (token: string) => Promise<void>;
  onSyncPush: () => Promise<void>;
  onSyncPull: () => Promise<void>;
  onDisconnectGitHub: () => void;
  onClose: () => void;
}

const THEMES: Array<{ id: ThemeMode; name: string; swatch: string }> = [
  { id: 'obsidian', name: 'Carbon Obsidian', swatch: '#08090D' },
  { id: 'graphite', name: 'Apple Graphite', swatch: '#14161B' },
  { id: 'oled', name: 'OLED Pure Black', swatch: '#000000' },
  { id: 'light', name: 'Apple Porcelain', swatch: '#F5F5F7' },
];

function getRoutineSwatchColor(color: string): string {
  const match = color.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/i);
  if (!match) return color;
  const [, r, g, b, aStr] = match;
  const alpha = Number(aStr);
  if (!Number.isFinite(alpha)) return color;
  const boosted = Math.min(0.6, Math.max(0.22, alpha * 9));
  return `rgba(${r}, ${g}, ${b}, ${boosted.toFixed(2)})`;
}

export function SettingsModal({
  theme,
  onChangeTheme,
  showTimeProgress,
  onToggleTimeProgress,
  dailyGoalMinutes,
  onChangeDailyGoal,
  routineZones,
  showRoutineZones,
  onToggleRoutineZones,
  onResetRoutineZones,
  snapshots,
  onSaveSnapshotNow,
  onRestoreSnapshot,
  syncConfig,
  syncBusy,
  syncError,
  onConnectGitHub,
  onSyncPush,
  onSyncPull,
  onDisconnectGitHub,
  onClose,
}: SettingsModalProps) {
  const [tokenInput, setTokenInput] = useState('');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="studio-modal" role="dialog" aria-modal="true" aria-label="Ajustes e Sincronização" onClick={(e) => e.stopPropagation()}>
        <div className="studio-modal-header">
          <div>
            <h2 className="studio-modal-title">Ajustes, Sincronização &amp; Temas</h2>
            <p className="studio-modal-sub">Sincronize sua conta GitHub entre PC e celular, temas e backups</p>
          </div>
          <button type="button" className="card-close-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>

        <div className="studio-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* GitHub Account Sync (Private Secret Gist) */}
          <div className="sync-card-box">
            <div className="card-section-header" style={{ marginBottom: 6 }}>
              <span className="card-section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Cloud size={13} style={{ color: syncConfig ? 'var(--apple-green)' : 'var(--apple-blue)' }} />
                Sincronização de Conta (GitHub Gist Privado)
              </span>
              {syncConfig && (
                <span className="sync-badge-pill">
                  @{syncConfig.username || 'conectado'}
                </span>
              )}
            </div>

            {syncConfig ? (
              <div className="sync-connected-panel">
                <div className="sync-user-row">
                  {syncConfig.avatarUrl && (
                    <img src={syncConfig.avatarUrl} alt="" className="sync-avatar" />
                  )}
                  <div className="sync-user-meta">
                    <strong>Conectado como @{syncConfig.username || 'GitHub'}</strong>
                    <span className="tabular-nums">
                      {syncConfig.lastSyncedAt
                        ? `Última sincronização: ${new Date(syncConfig.lastSyncedAt).toLocaleString('pt-BR')}`
                        : 'Sincronização automática ativa'}
                    </span>
                  </div>
                </div>

                <div className="sync-actions-row">
                  <button
                    type="button"
                    className="details-visibility-pill"
                    disabled={syncBusy}
                    onClick={() => void onSyncPush()}
                  >
                    <UploadCloud size={12} />
                    <span>{syncBusy ? 'Enviando...' : 'Enviar agora'}</span>
                  </button>
                  <button
                    type="button"
                    className="details-visibility-pill"
                    disabled={syncBusy}
                    onClick={() => void onSyncPull()}
                  >
                    <DownloadCloud size={12} />
                    <span>Baixar da nuvem</span>
                  </button>
                  <button
                    type="button"
                    className="details-visibility-pill danger"
                    disabled={syncBusy}
                    onClick={onDisconnectGitHub}
                  >
                    <CloudOff size={12} />
                    <span>Desconectar</span>
                  </button>
                </div>
              </div>
            ) : (
              <form
                className="sync-setup-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!tokenInput.trim()) return;
                  void onConnectGitHub(tokenInput.trim()).then(() => setTokenInput(''));
                }}
              >
                <p className="sync-help-text">
                  Salva seus dados em um <strong>Gist secreto</strong> na sua conta GitHub (zero servidor externo). Use o mesmo token no PC e no celular.
                </p>
                <div className="sync-input-row">
                  <input
                    type="password"
                    className="apple-small-input"
                    style={{ flex: 1 }}
                    placeholder="Cole seu token GitHub (permissão gist)..."
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="topbar-primary-btn"
                    disabled={syncBusy || !tokenInput.trim()}
                  >
                    <RefreshCw size={12} className={syncBusy ? 'spin-icon' : ''} />
                    <span>{syncBusy ? 'Conectando...' : 'Conectar'}</span>
                  </button>
                </div>
                <a
                  href="https://github.com/settings/tokens/new?scopes=gist&description=Pulso+Sync"
                  target="_blank"
                  rel="noreferrer"
                  className="sync-token-link"
                >
                  <ExternalLink size={11} />
                  <span>Criar token rápido no GitHub (só Gists)</span>
                </a>
              </form>
            )}

            {syncError && <div className="sync-error-msg">{syncError}</div>}
          </div>
          <div>
            <div className="card-section-title" style={{ marginBottom: 8 }}>Tema Visual</div>
            <div className="theme-picker-grid">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`theme-card-btn ${theme === t.id ? 'active' : ''}`}
                  onClick={() => onChangeTheme(t.id)}
                >
                  <span className="theme-swatch" style={{ backgroundColor: t.swatch }} />
                  <span>{t.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div>
              <strong>Indicador de progresso temporal no topo</strong>
              <span>Filete sutil mostrando quanto do dia já passou</span>
            </div>
            <button
              type="button"
              className={`cycle-checkin-btn ${showTimeProgress ? 'done' : ''}`}
              onClick={onToggleTimeProgress}
            >
              {showTimeProgress ? 'Ativado' : 'Desativado'}
            </button>
          </div>

          <div className="settings-row">
            <div>
              <strong>Meta diária de foco (Modo Pulso)</strong>
              <span>Em minutos por dia</span>
            </div>
            <input
              type="number"
              min={15}
              max={600}
              step={15}
              className="apple-small-input tabular-nums"
              style={{ width: 84 }}
              value={dailyGoalMinutes}
              onChange={(e) => onChangeDailyGoal(Math.max(15, Number(e.target.value) || 90))}
            />
          </div>

          <div className="settings-row">
            <div>
              <strong>Faixas de rotina no fundo (escala Horas)</strong>
              <span>
                Colorem períodos do dia atrás da timeline quando o zoom está em horas para destacar horários de descanso e foco.
              </span>
              <div className="routine-zones-legend">
                {routineZones.map((r) => (
                  <span key={r.id} className="routine-zone-chip">
                    <span
                      className="routine-zone-swatch"
                      style={{ backgroundColor: getRoutineSwatchColor(r.color) }}
                      aria-hidden="true"
                    />
                    {r.label} ({r.startHour}h–{r.endHour}h)
                  </span>
                ))}
              </div>
            </div>
            <div className="settings-row-actions">
              <button
                type="button"
                className={`cycle-checkin-btn ${showRoutineZones ? 'done' : ''}`}
                onClick={onToggleRoutineZones}
              >
                {showRoutineZones ? 'Ativado' : 'Desativado'}
              </button>
              <button type="button" className="details-visibility-pill" onClick={onResetRoutineZones}>
                Padrão
              </button>
            </div>
          </div>

          <div>
            <div className="card-section-header" style={{ marginBottom: 8 }}>
              <span className="card-section-title">Snapshots Locais ({snapshots.length}/5)</span>
              <button type="button" className="details-visibility-pill" onClick={onSaveSnapshotNow}>
                + Salvar snapshot agora
              </button>
            </div>
            {snapshots.length === 0 ? (
              <div className="stats-empty">Nenhum snapshot salvo ainda.</div>
            ) : (
              <div className="templates-list">
                {snapshots.map((snap) => (
                  <div key={snap.id} className="template-card">
                    <div>
                      <strong>{snap.label}</strong>
                      <p className="tabular-nums">
                        {new Date(snap.createdAt).toLocaleString('pt-BR')} · {snap.taskCount} linhas
                      </p>
                    </div>
                    <button
                      type="button"
                      className="details-visibility-pill"
                      onClick={() => {
                        onRestoreSnapshot(snap);
                        onClose();
                      }}
                    >
                      <RotateCcw size={11} /> Restaurar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
