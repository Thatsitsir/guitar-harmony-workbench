import { modes, standardTuning, type Key } from './theory.ts';
import { meters, rhythmOf, type Meter } from './practice.ts';
import type { Language } from './i18n.ts';
import type { Frets } from './voicings.ts';

export interface ProgressEntry {
  id: number;
  symbol: string;
  frets: Frets | null;
  tuning: number[] | null;
}
export interface WorkbenchState {
  language: Language;
  tuning: number[];
  picked: Frets;
  keyTonic: string | null;
  keyMode: string | null;
  muted: boolean;
  volume: number;
  movableDo: boolean;
  bpm: number;
  meter: Meter;
  rhythm: string;
  selection: ProgressEntry[];
}

const storageKey = 'guitar-harmony-workbench:v1';
const defaults: WorkbenchState = {
  language: 'zh-CN',
  tuning: [...standardTuning],
  picked: [null, null, null, null, null, null],
  keyTonic: null,
  keyMode: null,
  muted: false,
  volume: 0.65,
  movableDo: false,
  bpm: 60,
  meter: '4/4',
  rhythm: 'first',
  selection: [],
};

function isTuning(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 6 && value.every((note) => Number.isInteger(note) && note >= 12 && note <= 96);
}

interface LegacyPreferences { key?: Key; lockKey?: boolean; recognitionTonic?: string; recognitionMode?: string }

export function loadState(): WorkbenchState {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Partial<WorkbenchState> & LegacyPreferences | null;
    if (!stored || typeof stored !== 'object') return structuredClone(defaults);
    const { key, lockKey, recognitionTonic, recognitionMode, ...current } = stored;
    const state = { ...structuredClone(defaults), ...current };
    if (state.language !== 'en') state.language = defaults.language;
    if (!isTuning(state.tuning)) state.tuning = [...standardTuning];
    state.picked = [...defaults.picked];
    state.selection = [];
    if (!Object.hasOwn(stored, 'keyTonic')) {
      state.keyTonic = lockKey ? key?.tonic ?? null : recognitionTonic ?? null;
      state.keyMode = lockKey ? key?.mode ?? null : recognitionMode ?? null;
    }
    if (typeof state.keyTonic !== 'string' || !/^[A-G](?:#{1,2}|b{1,2})?$/.test(state.keyTonic)) state.keyTonic = null;
    if (!state.keyTonic) state.keyMode = null;
    else if (!modes.some(({ id }) => id === state.keyMode)) state.keyMode = 'major';
    if (!Number.isFinite(state.volume)) state.volume = defaults.volume;
    state.volume = Math.max(0, Math.min(1, state.volume));
    state.movableDo = state.movableDo === true;
    if (!Object.hasOwn(stored, 'meter')) {
      if (state.bpm === 100) state.bpm = defaults.bpm;
      if (state.rhythm === 'quarter') state.rhythm = defaults.rhythm;
    }
    if (!Object.hasOwn(meters, state.meter)) state.meter = defaults.meter;
    state.rhythm = rhythmOf(state.rhythm, state.meter).id;
    state.bpm = Number.isInteger(state.bpm) ? Math.max(40, Math.min(220, state.bpm)) : defaults.bpm;
    if (Object.hasOwn(stored, 'selection') || Object.hasOwn(stored, 'picked')) saveState(state);
    return state;
  } catch {
    return structuredClone(defaults);
  }
}

export function saveState(state: WorkbenchState) {
  try {
    const { picked: _picked, selection: _selection, ...stored } = state;
    localStorage.setItem(storageKey, JSON.stringify(stored));
    return true;
  } catch {
    return false;
  }
}

