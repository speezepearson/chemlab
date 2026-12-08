import { THERMO, defaultChemParams, type ChemParams } from '../chem/params';
import { NS, SPECIES } from '../chem/species';
import { roomFor, volume, type Vessel } from './flask';
import type { ToolKind } from './tools';

/**
 * A saved lab: everything in it, plus the chemistry parameters. Across and up are stored as they were on the old
 * flat bench, which is now the lab's back wall (see fromFrac), so saves from before the lab was 3D still load.
 * How far out from the wall things are, and which way they face, are optional, since those saves lack them.
 */
export interface SaveState {
  v: 1;
  /** The preset Reset goes back to. */
  preset: string;
  flasks: SavedFlask[];
  tools: SavedTool[];
  scales: SavedScale[];
  hoses: SavedHose[];
  /**
   * Each faucet's note and how far its valve is open (0 shut to 1 fully open), with where it was on the old flat bench.
   * The lab's faucets are fixed, so where is ignored; it's kept so saves still load on the old bench. A save from
   * before faucets had valves, when they ran all the time, has none: its faucets load fully open. And the stopcock on
   * each, if there is one (see Cock): how it's set, and whether it's on the end of its hose.
   */
  faucets?: { x: number; y: number; note?: string; valve?: number; cock?: { valve: number; nozzle?: boolean } | null; end?: { valve: number } | null }[];
  chem?: { bonds: ChemParams['bonds']; swapA: number; heatCap: number };
  /** The target the receptacle has taken so far, by volume, toward the goal; none if left out. */
  delivered?: number;
  /** Whether the alarms are silenced (see GameEngine); not if left out. */
  alarmsOff?: boolean;
  /** Whether the porthole's blinds are shut (see GameEngine); not if left out. */
  blindsShut?: boolean;
  /** Whether the player has been told they can nap (see GameEngine.nap); not if left out. */
  nap?: boolean;
  /** Whether she's wearing the heat-proof mitts (see GameEngine.mitts); not if left out, so they're on their hook. */
  mitts?: boolean;
  /** The sticky notes of saves from when there was a pencil to write them with; no longer written, and ignored. */
  papers?: unknown;
  /**
   * What's in the equipment cabinet (see cabinet.ts): for each kind it holds a limited supply of, the slots that are
   * filled. Left out (as in saves from before the cabinet), it's full but for what's out in the lab.
   */
  cabinet?: Record<string, number[]>;
  /** Where the player stood and looked (see GameEngine); where they start if left out. */
  player?: { x: number; z: number; yaw: number; pitch: number };
}

/** Contents by species name (names outlast reorderings of the species list), and whole quanta of heat. */
export interface SavedVessel {
  n: Record<string, number>;
  Q: number;
  label?: string;
}

/** How far out from the back wall something is, in world units, and which way it faces (see Pose); optional. */
export interface SavedDepth {
  z?: number;
  yaw?: number;
}

export interface SavedFlask extends SavedVessel, SavedDepth {
  /** Where its mouth is: across as a fraction of the home area's width (see HOME_W), up from the counter in world units. */
  x: number;
  up: number;
  glass: number;
}

export interface SavedTool extends SavedDepth {
  kind: ToolKind;
  id: number;
  fx: number;
  fy: number;
  /**
   * Its built-in valves' settings (see ToolShape.valves). From before there were stopcocks, a tool's flow valves were
   * here too, a tank's each: a save with no `cocks` fits stopcocks set as those were (see GameEngine.loadCocks).
   */
  valves: number[];
  /**
   * Per spout, the stopcock fitted at its tip (see Cock), or null for none: its setting. A save from before there were
   * stopcocks has none; one from when a spout had only one, on either end, says `nozzle` of one on its hose's end.
   */
  cocks?: ({ valve: number; nozzle?: boolean } | null)[];
  /** Per spout, the stopcock on the end of its hose (see Tool.ends), or null for none. */
  ends?: ({ valve: number } | null)[];
  tanks: SavedVessel[];
  /** Per spout, the drop hanging there, if any. */
  drops?: SavedVessel[];
  /** A heater's tube, stretch by stretch (see Tool.tube). */
  tube?: SavedVessel[];
  /** From when tools could be flipped left to right; ignored now. */
  flipped?: boolean;
  /** The player's note about it (see Tool.note), if any. */
  note?: string;
  /** A spectrometer's last reading, if it's been run (see spectrum). */
  reading?: number[];
  /**
   * An instrument's own state, if it has any (see Tool.memory): a thermometer's bulb's temperature, and whether it's
   * broken; how much a wicking strip's paper has drunk and how scorched it is; how much a column's bed has
   * drunk; what the station is fitted for, and how far into its
   * changeover it is (a save from before it was fitted for anything but the cryostabilizer has none).
   */
  memory?: number[];
  /** What's on a wicking strip's paper, stretch by stretch from its foot (see Tool.paper). */
  paper?: SavedVessel[];
  /** What's on a column's bed, stretch by stretch from its top (see Tool.bed). */
  bed?: SavedVessel[];
  /** From when a wicking strip's paper took up a sample from a pad on top of it, as one vessel; ignored now. */
  sample?: SavedVessel;
  /** From when there was shadow paper, a sheet's image; ignored now, as the sheet is. */
  image?: string;
}

export interface SavedScale extends SavedDepth {
  fx: number;
  fy: number;
  /**
   * Subtracted from what it reads: in whole units of its own (see SCALE_UNIT) if `units` is set; or else, from before
   * it read in units of its own, in grams (it's 0 either way while it's untared).
   */
  tare: number;
  units?: true;
  /**
   * Flasks standing on it, by index into `flasks`, and where on its platform: `dx` along it and `dz` across it, from
   * its middle (a save from when a flask stood in one of two places along it has no `dz`: it stood across its middle).
   */
  load: { f: number; dx: number; dz?: number }[];
  /** The player's note about it, if any. */
  note?: string;
}

/**
 * A hose pulled out of a spout or a faucet. Older saves' hoses had a funnel inlet anywhere, hung under a spout, a
 * faucet or another hose's nozzle or on a stand of its own, so the fields they kept for it (inlet, funnel, drop, note,
 * and on.hose) are only read to tell which spout or faucet a hose is on.
 */
export interface SavedHose {
  /**
   * Its nozzle as fractions of the home area (see HOME_W), and how far out from the back wall, which way it faces
   * (see Hose.turn) and how far behind it its stand is (see Hose.reach), each optional.
   */
  outlet: { x: number; y: number; z?: number; yaw?: number; reach?: number };
  /** The spout (a tool by its id, and a spout) or faucet it's on; an older save's hose with neither is dropped. */
  on?: { tool?: number; spout?: number; faucet?: number; hose?: number };
  inlet?: { x: number; y: number; z?: number; yaw?: number };
  funnel?: SavedVessel;
  drop?: SavedVessel;
  note?: string;
}

const BY_NAME = new Map(SPECIES.map((s) => [s.name, s.i]));

export function saveVessel(v: Vessel): SavedVessel {
  const n: Record<string, number> = {};
  for (let s = 0; s < NS; s++) if (v.n[s] > 0) n[SPECIES[s].name] = v.n[s];
  return { n, Q: v.Q, ...(v.label ? { label: v.label } : {}) };
}

/** Fill a vessel from a save: whole, non-negative counts only, dropping unknown species and whatever won't fit. */
export function loadVessel(v: Vessel, saved: SavedVessel): void {
  v.n.fill(0);
  v.N = 0;
  for (const [name, count] of Object.entries(saved.n ?? {})) {
    const s = BY_NAME.get(name);
    if (s === undefined) continue;
    const m = Math.max(0, Math.min(Math.round(Number(count) || 0), Math.floor((v.cap - volume(v)) / roomFor(s))));
    v.n[s] = m;
    v.N += m * SPECIES[s].size;
  }
  v.Q = v.N > 0 ? Math.max(0, Math.round(Number(saved.Q) || 0)) : 0;
  v.label = typeof saved.label === 'string' ? saved.label : '';
}

/**
 * Copy saved chemistry parameters over the live ones (known bonds and fields only). A bond the save doesn't have, as
 * a save from the six-atom chemistry has no black bonds, gets the default chemistry's.
 */
export function loadChem(params: ChemParams, chem: SaveState['chem']): void {
  if (!chem) return;
  const defaults = defaultChemParams().bonds;
  for (const [k, b] of Object.entries(params.bonds)) {
    const s = chem.bonds?.[k];
    Object.assign(b, defaults[k]);
    if (!s) continue;
    for (const f of ['E', 'Ea', 'A'] as const) if (Number.isFinite(s[f])) b[f] = s[f];
  }
  if (Number.isFinite(chem.swapA)) params.swapA = chem.swapA;
  if (Number.isFinite(chem.heatCap) && chem.heatCap > 0) THERMO.heatCap = chem.heatCap;
}

export function saveChem(params: ChemParams): NonNullable<SaveState['chem']> {
  return { bonds: structuredClone(params.bonds), swapA: params.swapA, heatCap: THERMO.heatCap };
}

/* ---------------- export strings ---------------- */

/** A save as a pasteable string: base64 of its JSON. */
export function encodeSave(s: SaveState): string {
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Read a string from encodeSave (or the bare JSON). Throws if it isn't a save. */
export function decodeSave(text: string): SaveState {
  text = text.trim();
  let json = text;
  if (!text.startsWith('{')) {
    const bin = atob(text.replace(/\s+/g, ''));
    json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }
  const s = JSON.parse(json) as SaveState;
  if (!s || s.v !== 1 || !Array.isArray(s.flasks) || !Array.isArray(s.tools)) throw new Error('not a Chemlab save');
  s.scales ??= [];
  s.hoses ??= [];
  return s;
}

/* ---------------- local storage ---------------- */

const KEY = 'chemlab.save';

/** When the lab was last written to local storage (`Date.now()`), and why the latest try failed, if it did. */
export const stored: { at: number | null; error: string | null } = { at: null, error: null };

export function storeSave(s: SaveState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    stored.at = Date.now();
    stored.error = null;
  } catch (e) {
    // storage full or blocked: the bench just won't survive a refresh, and the header's "Saved ... ago" says so
    stored.error = e instanceof Error ? e.message || e.name : String(e);
  }
}

/** The header's note of how long ago the lab was last saved, `ms` after it was (null: never). */
export function savedAgo(ms: number | null): string {
  if (ms === null) return 'Not saved';
  const s = Math.floor(ms / 1000);
  if (s < 10) return 'Saved just now';
  if (s < 60) return `Saved ${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `Saved ${m} min ago`;
  return `Saved ${Math.floor(m / 60)} h ago`;
}

export function storedSave(): SaveState | null {
  try {
    const text = localStorage.getItem(KEY);
    return text ? decodeSave(text) : null;
  } catch {
    return null;
  }
}

export function clearStoredSave(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}

const GOD_KEY = 'chemlab.god';

/**
 * Whether god mode was on when the player last left it, kept beside the save (but not in it, so exporting a bench
 * doesn't carry it): off if it's never been set, or storage is blocked.
 */
export function storedGod(): boolean {
  try {
    return localStorage.getItem(GOD_KEY) === '1';
  } catch {
    return false;
  }
}

export function storeGod(on: boolean): void {
  try {
    localStorage.setItem(GOD_KEY, on ? '1' : '0');
  } catch {
    // storage blocked: god mode just starts off next time
  }
}
