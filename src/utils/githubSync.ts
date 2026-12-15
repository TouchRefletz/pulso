import type { RoutineZone, SavedView, TaskNode, TaskTemplate, ThemeMode } from '../types';

export interface GitHubSyncConfig {
  token: string;
  gistId?: string;
  username?: string;
  avatarUrl?: string;
  lastSyncedAt?: string;
}

export interface PulsoCloudSnapshot {
  version: 5;
  updatedAt: string;
  tasks: TaskNode[];
  templates: TaskTemplate[];
  savedViews: SavedView[];
  customLists?: string[];
  routineZones: RoutineZone[];
  showRoutineZones?: boolean;
  dailyGoalMinutes: number;
  theme: ThemeMode;
}

const SYNC_CONFIG_KEY = 'pulso_github_sync_v1';
const LOCAL_UPDATED_KEY = 'pulso_local_updated_at_v1';
const GIST_FILENAME = 'pulso-planner-sync.json';
const GIST_DESCRIPTION = 'Pulso Planner — Sincronização Privada';

export function loadGitHubSyncConfig(): GitHubSyncConfig | null {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GitHubSyncConfig;
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token.trim()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveGitHubSyncConfig(cfg: GitHubSyncConfig | null): void {
  try {
    if (!cfg) localStorage.removeItem(SYNC_CONFIG_KEY);
    else localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export function getLocalUpdatedAt(): string {
  try {
    return localStorage.getItem(LOCAL_UPDATED_KEY) || '';
  } catch {
    return '';
  }
}

export function stampLocalUpdatedAt(iso: string = new Date().toISOString()): string {
  try {
    localStorage.setItem(LOCAL_UPDATED_KEY, iso);
  } catch {
    // ignore
  }
  return iso;
}

async function ghRequest<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.trim()}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => res.statusText);
    throw new Error(`GitHub (${res.status}): ${msg.slice(0, 140)}`);
  }
  return (await res.json()) as T;
}

interface GitHubUserRes {
  login: string;
  avatar_url: string;
}

interface GitHubGistItem {
  id: string;
  files: Record<string, { filename?: string; content?: string }>;
}

export async function connectAndResolveGist(
  rawToken: string,
  localSnapshot: PulsoCloudSnapshot
): Promise<{
  config: GitHubSyncConfig;
  remotePayload: PulsoCloudSnapshot | null;
}> {
  const token = rawToken.trim();
  if (!token) throw new Error('Informe um token do GitHub com permissão de Gists.');

  const user = await ghRequest<GitHubUserRes>(token, '/user');
  const gists = await ghRequest<GitHubGistItem[]>(token, '/gists?per_page=50');
  const existing = gists.find((g) => Boolean(g.files?.[GIST_FILENAME]));

  if (existing) {
    const full = await ghRequest<GitHubGistItem>(token, `/gists/${existing.id}`);
    const content = full.files?.[GIST_FILENAME]?.content;
    let remotePayload: PulsoCloudSnapshot | null = null;
    if (content) {
      try {
        const parsed = JSON.parse(content) as PulsoCloudSnapshot;
        if (parsed && Array.isArray(parsed.tasks)) {
          remotePayload = parsed;
        }
      } catch {
        // invalid json in existing gist -> overwrite cleanly
      }
    }
    const config: GitHubSyncConfig = {
      token,
      gistId: existing.id,
      username: user.login,
      avatarUrl: user.avatar_url,
      lastSyncedAt: new Date().toISOString(),
    };
    saveGitHubSyncConfig(config);
    return { config, remotePayload };
  }

  // Create new private secret gist initialized with local snapshot
  const created = await ghRequest<GitHubGistItem>(token, '/gists', {
    method: 'POST',
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(localSnapshot, null, 2),
        },
      },
    }),
  });

  const config: GitHubSyncConfig = {
    token,
    gistId: created.id,
    username: user.login,
    avatarUrl: user.avatar_url,
    lastSyncedAt: new Date().toISOString(),
  };
  saveGitHubSyncConfig(config);
  return { config, remotePayload: null };
}

export async function pushSnapshotToGist(
  config: GitHubSyncConfig,
  payload: PulsoCloudSnapshot
): Promise<GitHubSyncConfig> {
  if (!config.gistId) {
    const res = await connectAndResolveGist(config.token, payload);
    return res.config;
  }
  await ghRequest<GitHubGistItem>(config.token, `/gists/${config.gistId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(payload, null, 2),
        },
      },
    }),
  });
  const updated: GitHubSyncConfig = {
    ...config,
    lastSyncedAt: new Date().toISOString(),
  };
  saveGitHubSyncConfig(updated);
  return updated;
}

export async function pullSnapshotFromGist(
  config: GitHubSyncConfig
): Promise<PulsoCloudSnapshot | null> {
  if (!config.gistId) return null;
  const full = await ghRequest<GitHubGistItem>(config.token, `/gists/${config.gistId}`);
  const content = full.files?.[GIST_FILENAME]?.content;
  if (!content) return null;
  const parsed = JSON.parse(content) as PulsoCloudSnapshot;
  if (!parsed || !Array.isArray(parsed.tasks)) return null;
  return parsed;
}
