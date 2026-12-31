import type { RouteDirection } from '../wasm/bridge.ts';
import type { StudioOverridesFile } from './types.ts';

export interface StudioStatusResponse {
  ok: boolean;
  dataDir: string;
  hasOverrides: boolean;
  files: string[];
  error?: string;
}

export interface StudioWorldResponse {
  ok: boolean;
  direction: RouteDirection;
  files: Record<string, string>;
  overrides: StudioOverridesFile | null;
  error?: string;
}

export interface StudioSaveResponse {
  ok: boolean;
  written: string[];
  error?: string;
}

export async function fetchStudioStatus(): Promise<StudioStatusResponse> {
  const resp = await fetch('/__studio/api/status', { cache: 'no-store' });
  const data = (await resp.json()) as StudioStatusResponse;
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || `Status HTTP ${resp.status}`);
  }
  return data;
}

export async function fetchStudioWorld(direction: RouteDirection): Promise<StudioWorldResponse> {
  const resp = await fetch(`/__studio/api/world?dir=${encodeURIComponent(direction)}`, {
    cache: 'no-store',
  });
  const data = (await resp.json()) as StudioWorldResponse;
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || `World load HTTP ${resp.status}`);
  }
  return data;
}

export async function saveStudioWorld(
  direction: RouteDirection,
  files: Record<string, string>,
  overrides: StudioOverridesFile,
): Promise<StudioSaveResponse> {
  const resp = await fetch('/__studio/api/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ direction, files, overrides }),
  });
  const data = (await resp.json()) as StudioSaveResponse;
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || `Save HTTP ${resp.status}`);
  }
  return data;
}
