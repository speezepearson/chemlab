import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ATOM_RGB } from '../chem/atoms';
import type { Fluid } from '../chem/reactions';
import { OUTLINE } from './outline';
import { glowFalloff } from './appearance';
import {
  NOZZLE_H, STAND_BASE, STAND_ROD, STOPCOCK, TOOL_DEPTH, onScale, onTool, openingOf, plumbZ, tankNoteY, tankRect, valveLocal, valveZ, dialZ, DIAL_REACH, settleAngle, valveAngle, VALVE_WHEEL, type Stand,
} from './bodies';
import { SPECIES } from '../chem/species';
import { CAP, GOAL_PURITY, TRACE } from './config';
import { Flask, Vessel, fluidAlpha, fluidRGB, volume } from './flask';
import { FLASK_H, FLASK_OUTLINE, fillLevel } from './flaskShape';
import { SCALE_SHAPE, Scale } from './scale';
import { COUNTERS, LIFT, ROOM, groundAt, toWorld, type Pose, type Vec3 } from './space';
import { FAUCET_VALVE, faucetValvePose } from './faucets';
import { PORT_FRAC, PORT_WALL, porthole, type Porthole } from './porthole';
import { AIRLOCK, POD } from './airlock';
import { arrival, notice, type Block } from '../intro/notice';
import { STATION_POSE } from './presets';
import { litresOf, type Supply } from './supply';
import { FINISH } from './finish';
import { FITTINGS, SHORT_ROD } from './fittings';
import { applyShine, boxUV, metal, planeUV, surfaceMat, whenSurfaced } from './textures';
import { WHEEL } from './wheel';
import { WRECK } from './heat';
import {
  LAMP, SCREEN, TANK_SECTION, ringShare, atomSector, BOND_ENDS, SECTOR_ATOMS, INSTRUMENT, SPECTROSCOPE, spectroscopeAt, spectroscopeTop, spectroscopeUnit, spectroscopeY, HEATER, HEATER_BOX, HEATER_CELLS, HEATER_TUBE, HELIX, METER_BODY, METER_DIGITS,
  DIVERTER_HOLD, FUNNEL_TIP, INLINE_TOOLS, SORTER_CHUTE, STATION, STATION_FUNNEL, SUMP_TIP, gaugeSegments, needleAt, changeoverAt, BULB, STRIP, stripInk, COLUMN, columnInk, wetness, TEST_PAPER, paperTriangles, sectorInset, BOND_PAPER, bondDots, isBlotter, TANK_H, THERMOMETER, THERMOMETERS, THERMOMETER_ROD, isThermometer, thermometerAt, type ThermometerKind, chuteY, levelIn, meterText, tankPieces, tankX,
  type Cock, type Hose, type Piece, Tool,
} from './tools';
import { CABINET, CABINET_BUILD, STOCK, type Stock, type Stocked } from './cabinet';

/** What the crosshair is on. */
export type Pick =
  | { kind: 'flask'; f: Flask }
  /**
   * A tool: its body, or one of its tanks, built-in valves or spouts; or the stopcock on spout k (see Cock), its
   * handwheel and the hub it's on if `turns`, but for its foot, which is the spout's; or the shadow lamp's button.
   */
  | { kind: 'tool'; t: Tool; part: 'body' | 'tank' | 'valve' | 'spout' | 'button' | 'cock'; k: number; turns?: boolean }
  | { kind: 'scale'; sc: Scale; part: 'body' | 'tare' }
  /**
   * A hose's nozzle; or the stopcock on its end (see Cock), its handwheel and the hub it's on if `turns`, but for its
   * foot, which is the nozzle's.
   */
  | { kind: 'hose'; h: Hose; cock?: boolean; turns?: boolean }
  /**
   * A faucet: its spout, or the pipe down to it, if `spout` (or the foot of a stopcock at its tip); its valve's
   * handwheel, or the hub it's on, if `valve` (see FAUCET_VALVE); the stopcock at its tip, if `cock` (its handwheel and
   * hub if `turns`); else the pipe from the wall, and the elbow.
   */
  | { kind: 'faucet'; i: number; spout?: boolean; valve?: boolean; cock?: boolean; turns?: boolean }
  /** The button under the beacon that silences the alarms. */
  | { kind: 'alarm' }
  /** The button by the porthole that shuts its blinds, or opens them. */
  | { kind: 'blinds' }
  /** The heat-proof mitts on the cabinet's side, or the hook they hang on (see MittsView). */
  | { kind: 'mitts' }
  /** The OK on the message inside the cryopod. */
  | { kind: 'wake' }
  /**
   * The equipment cabinet itself: its shelves, uprights, back and top; or if `front`, its open front, which is only
   * hit while something's held, to put it in.
   */
  | { kind: 'cabinet'; front?: boolean }
  /** One of the things standing in the equipment cabinet: the one in its kind's `slot`. */
  | { kind: 'stock'; item: Stocked; slot: number };

/**
 * A faucet where it is: its spout, where its pipe meets the wall (or the top of its riser), and what it pours. One on
 * an island has a `base`, where its riser stands on the counter; one with none comes out of a manifold on the wall.
 */
export interface FaucetSpot {
  spout: Vec3;
  wall: Vec3;
  base?: Vec3;
  output: Fluid;
  /** The player's note, written above its elbow; empty for none. */
  note: string;
  /** How far its valve is open: 0 (shut) to 1 (fully open, FILL_RATE), as a tool's valve is (see faucetRate). */
  valve: number;
  /** The angle its valve is drawn and turned at, as a tool's (see settleAngle in bodies.ts): never saved. */
  angle?: number;
  /** The stopcock fitted at its tip, if there is one (see Cock). */
  cock: Cock | null;
  /** The stopcock on the end of its hose, under the nozzle, if the hose is out and there is one. */
  end: Cock | null;
}

/** Everything the view needs to draw one frame. */
export interface Frame {
  eye: Vec3;
  yaw: number;
  pitch: number;
  flasks: readonly Flask[];
  tools: readonly Tool[];
  scales: readonly Scale[];
  /**
   * Each hose, from the spout or faucet it's pulled out of, with what's running through it, and the stopcock on its
   * end, if there is one (see Cock).
   */
  hoses: readonly { h: Hose; from: Vec3; fluid: Fluid | null; cock: Cock | null }[];
  faucets: readonly FaucetSpot[];
  /** What's in the equipment cabinet. */
  stock: Stock;
  streams: readonly { from: Vec3; toY: number; fluid: Fluid; flow: number }[];
  /**
   * Streams for lining things up: gray where a held flask would pour, green for what will line up when what's held is
   * let go; each with the mouth it lands in, whose rim is outlined to match, and whose vessel, `v`, flashes green.
   */
  guides: readonly {
    from: Vec3;
    toY: number;
    look: GuideLook;
    mouth: Vec3 & { hx: number; hz: number; yaw: number; square?: boolean };
    v: Vessel;
  }[];
  /**
   * Where what's held would come to rest if let go, outlined where it'd stand (its footprint, or its stands' bases):
   * pale if it can be set down there, red if it can't. One as far across as front to back is taken for round (a
   * flask's), unless it's `square` (a sheet of test paper's, as is its face as a guide's mouth).
   */
  footprints: readonly (Vec3 & { hx: number; hz: number; yaw: number; ok: boolean; square?: boolean })[];
  /** Every clamp stand. */
  stands: readonly Stand[];
  /**
   * What's being moved by a ghost (see Held.ghost in engine.ts), drawn as one where it would come to rest if let go,
   * with its stands, their bases `y` high; or, `ok` false, where it's held, red, since it can't be set down. The tool
   * or scale itself is only for what it is (its kind, its valves and stopcocks, how many flasks ride on it, and what
   * a scale reads): the ghost is a copy.
   */
  ghost: { tool?: Tool; scale?: Scale; pose: Pose; ok: boolean; stands: readonly { s: Stand; y: number }[] } | null;
  /**
   * A stopcock in hand (see Cock), hanging from `pose`: where it would go on if let go of, outlined there, or in red
   * if there's no room for it (`ok` false); or with nowhere to go, just in hand (`ok` null), not outlined.
   */
  loose: { cock: Cock; pose: Pose; ok: boolean | null } | null;
  /**
   * The arrow of Q and E over the top of the handwheel or dial they'd turn (see turnHint): its valve's middle, just in
   * front of its face; the way it faces, toward the eyes; how far out from the middle its arc runs; whether Q's
   * side (−1) or E's (1) is lit, for the key held, or neither (0); and whether E turns it anticlockwise as it's seen,
   * so that E's end is the left one (`mirror`), as a plain valve's is seen from behind.
   */
  turnHint: { at: Vec3; yaw: number; r: number; lit: number; mirror: boolean } | null;
  /**
   * Where C's hint goes (see hoseHint): the outlet C would take hold of a hose by, a spout's or a set-down nozzle's,
   * which its picture hangs from; or (`stand`) where C would set down the nozzle in hand, which its picture stands on.
   */
  hoseHint: { at: Vec3; stand: boolean } | null;
  /** The middle of the mouth E would pour the flask in hand into, for its hint over it (see pourHint). */
  pourHint: Vec3 | null;
  /**
   * The middle of the open top E would dip the strip (`strip`) or thermometer in hand into, for its hint beside it
   * (see dipHint).
   */
  dipHint: { at: Vec3; strip: boolean } | null;
  drops: readonly { at: Vec3; v: Vessel; hanging: boolean }[];
  /** The scale whose tare key is held down. */
  tarePress: Scale | null;
  /** The key or button under the crosshair, to light it. */
  hot: Pick | null;
  /** Real seconds since the last frame, for the guides' flash, which isn't part of the lab. */
  dt: number;
  /** Sim seconds the lab has run, for what blinks on sim time (the station's gauge, the beacon). */
  clock: number;
  /** Each bond's energy, in BOND_KEYS order, for the spectroscope's graph. */
  energies: readonly number[];
  /** Whether the alarms are silenced, which the button under the beacon shows. */
  alarmsOff: boolean;
  /** Whether the porthole's blinds are shut, leaving it solid black. */
  blindsShut: boolean;
  /** Whether she's wearing the heat-proof mitts, so they're not on their hook (see MittsView). */
  mitts: boolean;
  airlock: AirlockLook;
  /** How far the ship has turned, in radians, which turns the stars about the axis straight out of the porthole. */
  spin: number;
  /**
   * The flask in hand while she juggles it, burning her (see stepHeat in engine.ts): how far it's drawn off from where
   * it's held, in the room, and how far it leans, in radians, toward her right as she sees it (as it tips to pour).
   * Only how it's drawn: everything else goes by where it's held.
   */
  toss: { f: Flask; x: number; y: number; z: number; roll: number } | null;
  /**
   * What's left of each flask that smashed (see WreckView): `key` the engine's own wreck, for which is which; where it
   * lies on the floor or a counter top, turned which way; what was in it; and how much of it is left to fade, from 1,
   * fresh, to 0, gone.
   */
  wrecks: readonly { key: object; at: Vec3; yaw: number; fluid: Fluid; fade: number }[];
}

export type GuideLook = 'solid' | 'snap';
/**
 * How each look of guide is drawn: the color and opacity of its stream, and of its rim; and the same for the outline
 * of where what's held will stand, `place`, or can't, `bad` (see Frame.footprints), which have no stream.
 */
const GUIDE_LOOKS: Record<GuideLook | 'place' | 'bad', { color: number; stream: number; edge: number; rim: number }> = {
  solid: { color: 0xb4bcb8, stream: 0.6, edge: 0xdfe6e2, rim: 0.85 },
  snap: { color: 0x7fd4ad, stream: 0.8, edge: 0x7fd4ad, rim: 0.95 },
  place: { color: 0, stream: 0, edge: 0xe8eeea, rim: 0.75 },
  bad: { color: 0, stream: 0, edge: 0xe0604c, rim: 0.85 },
};
/** Which look wins where guides of several looks end at the same mouth. */
const LOOK_RANK: Record<GuideLook | 'place' | 'bad', number> = { solid: 1, snap: 2, place: 3, bad: 3 };

/** Width of a stream flowing one flask per second; it goes as the square root of the flow. */
const STREAM_WIDTH = 4.5;
/** Radius of a guide stream (see Frame.guides), about a slow stream's; and how wide the outline round its mouth is. */
const GUIDE_R = 1.6;
/** Marks only how near things are, for hiding guides behind glass (see View.renderGuides). */
const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });

/** How long a guide's dashes are, and the gaps between them, in world units. */
const GUIDE_DASH = { on: 9, off: 7 };
/** The layer guides' streams are drawn on, apart from everything else (see View.render). */
const GUIDE_LAYER = 3;
/** The layer of what's seen at Mu Ceti (see View.renderArrival): the pod, and the white light round it. */
const VOID_LAYER = 4;
/**
 * The layer what's outlined is put on, for the moment its silhouette is drawn (see Outliner). Nothing else may be on
 * it, or it's outlined too.
 */
const OUTLINE_LAYER = 5;

/**
 * How the light of Mu Ceti looks as the pod opens on it at the end (see AirlockLook.arrival): a white void, `void` times
 * as bright as white, so that it blooms over everything (`bloom` strength, `radius`, from a brightness of `threshold`
 * up); the light pouring into the pod from it, from out in front (`light`) and all round (`ambient`); and how bright it
 * all comes out on the screen (`exposure`, through ACES tone mapping). Tunable in god mode's preview of it, along with
 * how far open the pod is there (`open`, which the game itself doesn't use).
 */
export const ARRIVAL = { void: 8, bloom: 1.16, radius: 0.08, threshold: 1, light: 6, ambient: 2.5, exposure: 1.3, open: 1 };
export const ARRIVAL_DEFAULTS = { ...ARRIVAL };

/** Stripes for a guide's dashes, as an alpha map: on at the top of each repeat, off below. */
const dashTexture = (() => {
  const n = GUIDE_DASH.on + GUIDE_DASH.off;
  const data = new Uint8Array(4 * n);
  for (let i = 0; i < n; i++) data.fill(i >= GUIDE_DASH.off ? 255 : 0, 4 * i, 4 * i + 4);
  const t = new THREE.DataTexture(data, 1, n);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
})();
const RIM_W = 1.6;
/** Drawn radius of a DROP_R_ATOMS drop; it goes as the cube root of the drop's size. */
const DROP_R = 3;
const DROP_R_ATOMS = 1.5e6;
/** A CRT's phosphor green. */
const PHOSPHOR = '64, 255, 110';
/**
 * The separator's manifold, below its tank, in local units (y down): two arms sloping down from a peak under its
 * tank, midway between its spouts, each `slope` (radians) below level, `thick` through and `deep` front to back,
 * reaching `over` past its spout; `top` is how far down the peak's top is, a short drop under its hopper's tip.
 */
const SEP_ARMS = { top: TANK_SECTION.h + 18, slope: Math.PI / 12, thick: 12, deep: 20, over: 10 };
/** Height of each line of a label, in world units. */
const LABEL_H = 10;
/** How far above a flask's mouth or a scale's platform its note sits, to the note's middle. */
const NOTE_Y = 13;

/* ---------------- materials ---------------- */

/**
 * Glass: what it reflects is added in full, however clear it is, and only what's behind it is dimmed by its opacity,
 * so it glints and shows the room in it as real glass does, and more so edge on. `lie`, for glass lying right against
 * something: +1, glass that fluid lies on (a tank's floor), drawn a hair further off than it is, so the fluid wins
 * cleanly there rather than the two flickering pixel by pixel; −1, glass lying on something (a flask's floor on the
 * counter), drawn a hair nearer, so the glass wins, and looks the same standing there as lifted off it. Only there:
 * the offset grows as the glass is seen edge on, so on walls, where the fluid is held a little inside the glass, it
 * would take a wall seen at a slant for being behind its fluid, and hide a band of it whose edge jitters as the view
 * turns.
 */
function makeGlass(lie: -1 | 0 | 1, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xd6ecf2, transparent: true, opacity: 0.1, roughness: 0.04, metalness: 0, depthWrite: false, side,
    envMapIntensity: 1.4, premultipliedAlpha: true,
    ...(lie ? { polygonOffset: true, polygonOffsetFactor: lie, polygonOffsetUnits: 4 * lie } : {}),
  });
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <opaque_fragment>', 'gl_FragColor = vec4( totalDiffuse * diffuseColor.a + totalSpecular + totalEmissiveRadiance, diffuseColor.a );')
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  mat.customProgramCacheKey = () => 'glass';
  return mat;
}
const glassMat = makeGlass(0);
/** Glass that fluid lies right against (see makeGlass). */
const floorGlassMat = makeGlass(1);
/** Glass lying right on something else (see makeGlass). */
const baseGlassMat = makeGlass(-1);
/**
 * The far side of each glass (see splitGlass): the same glass, but only its faces turned away from the eye, which on
 * a vessel are its far walls.
 */
const FAR_GLASS = new Map<THREE.Material, THREE.MeshStandardMaterial>(
  ([[glassMat, 0], [floorGlassMat, 1], [baseGlassMat, -1]] as const).map(([m, lie]) => [m, makeGlass(lie, THREE.BackSide)]),
);
/** Every glass material, for whatever's done to all glass alike. */
const GLASSES = [glassMat, floorGlassMat, baseGlassMat, ...FAR_GLASS.values()];

/**
 * Draw the glass under `root` in two, its far side before any fluid and its near side after: each glass mesh is drawn
 * in its near side's glass (the glass materials are made front-sided), and gets a twin as a child, in its far side's
 * (see FAR_GLASS), drawn before everything else see-through (renderOrder −2, under a fluid's −1). So fluid in a vessel
 * is seen over the vessel's far wall and under its near one, however clear it is. Drawn the other way, the far wall,
 * whose reflections glass adds in full (see makeGlass), was laid over every see-through fluid, and washed out a fluid
 * only a hair see-through, which an opaque one, drawn with what's solid, hid. The twin is picked as its original is
 * (see `pickables`), so the crosshair and the outline find glass from either side, as before.
 */
function splitGlass(root: THREE.Object3D, pickables?: Map<THREE.Object3D, Pick>): void {
  const glassy: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.farGlass) return;
    const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.some((m) => FAR_GLASS.has(m))) glassy.push(o);
  });
  for (const m of glassy) {
    const far = (x: THREE.Material) => FAR_GLASS.get(x) ?? hidden;
    const twin = new THREE.Mesh(m.geometry, Array.isArray(m.material) ? m.material.map(far) : far(m.material));
    twin.renderOrder = -2;
    twin.userData.farGlass = true;
    twin.layers.mask = m.layers.mask;
    m.add(twin);
    const pick = pickables?.get(m);
    if (pick) pickables!.set(twin, pick);
  }
}

/**
 * Geometry `g` with its triangles within `near` over height `y` (a floor, and the foot of any wall curving into it)
 * put first, as group 1, and the rest after, as group 0: so a floor can be drawn in a glass of its own and the walls
 * in glassMat.
 */
function floorFirst(g: THREE.BufferGeometry, y: number, near: number): THREE.BufferGeometry {
  const pos = g.attributes.position;
  const index = g.index!.array;
  const [floor, rest]: number[][] = [[], []];
  for (let i = 0; i < index.length; i += 3) {
    const tri = [index[i], index[i + 1], index[i + 2]];
    (tri.every((v) => pos.getY(v) - y <= near) ? floor : rest).push(...tri);
  }
  g.setIndex([...floor, ...rest]);
  g.clearGroups();
  g.addGroup(0, floor.length, 1);
  g.addGroup(floor.length, rest.length, 0);
  return g;
}
const edgeMat = new THREE.LineBasicMaterial({ color: 0xbfd4da, transparent: true, opacity: 0.3 });
// stainless pipework, dark anodized fittings, light powder-coated cabinets and black plastic levers, all of them
// reflecting the room (see View's environment)
const pipeMat = metal(new THREE.MeshStandardMaterial({ color: 0xa4adac, metalness: 0.9, roughness: 0.28 }));
const darkMat = metal(new THREE.MeshStandardMaterial({ color: 0x30373a, metalness: 0.6, roughness: 0.42 }));
/**
 * Graduations printed on glass (the pipette's and the swell bulbs' necks'): ink with no thickness, lying MARK_LIFT
 * off the glass's surface and following it, seen from both sides, as through the glass from behind.
 */
const markMat = new THREE.MeshStandardMaterial({ color: 0x30373a, metalness: 0.2, roughness: 0.6, side: THREE.DoubleSide });
const MARK_LIFT = 0.08;
const panelMat = new THREE.MeshPhysicalMaterial({ color: 0xc4cbc7, metalness: 0.1, roughness: 0.5, clearcoat: 0.4, clearcoatRoughness: 0.35 });
/** The separator's arm that molecules with a black atom leave by: the same paint, in a dark gray, at the user's request. */
const blackSideMat = new THREE.MeshPhysicalMaterial({ color: 0x45494b, metalness: 0.1, roughness: 0.5, clearcoat: 0.4, clearcoatRoughness: 0.35 });
const leverMat = new THREE.MeshPhysicalMaterial({ color: 0x15191a, metalness: 0, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.2 });
/**
 * A handwheel's face (see handwheel): light and quite matte, with a little light of its own, so the black bar or pointer
 * on it shows from any side and in any light, as a painted panel (which takes on what it reflects) doesn't.
 */
const wheelFaceMat = new THREE.MeshStandardMaterial({ color: 0xdfe4e1, metalness: 0, roughness: 0.85, emissive: 0xdfe4e1, emissiveIntensity: 0.18 });
/** A thermometer's white enamel backing (see THERMOMETER_ROD). */
const enamelMat = new THREE.MeshStandardMaterial({ color: 0xf1efe6, roughness: 0.4 });
const keyMats = {
  up: new THREE.MeshStandardMaterial({ color: 0xd8443b, roughness: 0.45 }),
  hot: new THREE.MeshStandardMaterial({ color: 0xf06358, roughness: 0.45, emissive: 0x401010 }),
  down: new THREE.MeshStandardMaterial({ color: 0x9c2d28, roughness: 0.6 }),
};
/** The shadow lamp's light, as its pane glows with it: a faint lavender, like a blacklight's. */
const LAMP_GLOW = 0xb9a6ff;
/**
 * The shadow lamp's screen (see SCREEN), a wall of green phosphor: what it gives off where no light falls on it, a
 * deep, dark green; and where the lamp's light falls on it unshadowed, a bright phosphor green; in between, a blend
 * of the two by how brightly it's fluorescing (see Tool.glow). All of it is light of its own (0 to 255 a channel),
 * so a shadow on it is green too, whatever the room's light; `back` is what's behind that, all but black.
 */
const SCREEN_COLORS = { back: 0x04120c, dark: [18, 88, 62], bright: [74, 234, 142] } as const;
/** Blotting paper, for the wicking strip and the sheets of test paper and bond paper. */
const paperMat = new THREE.MeshStandardMaterial({ color: 0xe6dfc8, roughness: 0.95, metalness: 0 });
/** Its cream, as drawn on a canvas. */
const PAPER = '#e6dfc8';
/** How blotting paper darkens where it's wet: toward `rgb`, `alpha` of the way where it's wet through (see wetness). */
const WET = { rgb: '96, 92, 78', alpha: 0.28 };
const hidden = new THREE.MeshBasicMaterial({ visible: false });
const faintMat = new THREE.MeshBasicMaterial({ color: 0xd6ecf2, transparent: true, opacity: 0.3, depthWrite: false });
const rodMat = metal(new THREE.MeshStandardMaterial({ color: 0xc8cfcd, metalness: 1, roughness: 0.18 }));
/** How see-through a faucet's handwheel is at the most, for a clear fluid's (the solvent's). */
const KNOB_ALPHA = 0.6;
/**
 * How light a faucet's handwheel's color must be (its luminance, 0 to 1) for its bar to be black; on a darker one
 * (black's), the bar is this white, so it shows on every one.
 */
const BAR_DARK_ABOVE = 0.3;
const BAR_LIGHT = 0xe9ecea;
const BAR_DARK = 0x15191a;
/** Polished chrome, for the faucets. */
const chromeMat = metal(new THREE.MeshStandardMaterial({ color: 0xe2e7e8, metalness: 1, roughness: 0.08 }));
/** The steel plate the supply station's panes are set in, and the lines marked on it. */
const plateMat = metal(new THREE.MeshStandardMaterial({ color: 0x6f7975, metalness: 0.5, roughness: 0.45 }));
/** The rubber seam round the supply station's block of the wall. */
const rubberMat = new THREE.MeshStandardMaterial({ color: 0x1a1d1c, roughness: 0.95, metalness: 0 });
/** The inside of the recess the station's block slides back into, behind its hole in the wall: dark, dull metal. */
const recessMat = metal(new THREE.MeshStandardMaterial({ color: 0x15181a, metalness: 0.3, roughness: 0.8, side: THREE.BackSide }));
/** The door that shuts over the station's hole through a changeover: pale brushed steel, lighter than the block's plate. */
const shutterMat = metal(new THREE.MeshStandardMaterial({ color: 0xb4bcb9, metalness: 0.4, roughness: 0.5 }));
/**
 * How wide the hazard tape round the station's block is, and how far apart its stripes repeat, in world units; and how
 * far its inner edge is from the block's edge, across and up, at each corner (bottom left, bottom right, top right, top
 * left), uneven as if laid on by hand.
 */
const TAPE = { w: 10, period: 14, gaps: [[2.5, 3.5], [4, 2], [3, 4.5], [2, 3]] as const };

/**
 * Hazard tape: yellow and black diagonal stripes, as round the alarms' silence button, as a texture that tiles both
 * ways, one stripe of each per TAPE.period across, so laid on with texture coordinates in world units over
 * TAPE.period, its stripes run on unbroken round corners.
 */
const tapeTexture = (() => {
  let t: THREE.CanvasTexture | null = null;
  return () => {
    if (t) return t;
    const n = 64;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(n, n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        // one yellow and one black band per tile, along the diagonal
        const yellow = (x + y) % n < n / 2;
        const [r, g, b] = yellow ? [0xd9, 0xb4, 0x2a] : [0x1b, 0x1d, 0x1c];
        img.data.set([r, g, b, 255], (y * n + x) * 4);
      }
    ctx.putImageData(img, 0, 0);
    t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / TAPE.period, 1 / TAPE.period);
    t.anisotropy = 4;
    return t;
  };
})();

/** The station's gauge's segments: lit green for what's held, red for what's wanted (flashing), and dark. */
const SEGMENT_COLORS = { held: 0x3cff6a, wanted: 0xff3a2e, off: 0x1d2a21 } as const;

/**
 * Text printed on a flat face, centered on (x, y) in a flat frame at depth z, `h` tall: pale paint, in capitals, as
 * signage is. Not a sprite: it lies on the face, and is seen from whatever angle the face is.
 */
function printed(parent: THREE.Object3D, text: string, x: number, y: number, z: number, h: number): THREE.Mesh {
  const ppu = 12;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const font = `700 ${h * ppu}px "Schibsted Grotesk", sans-serif`;
  ctx.font = font;
  const label = text.toUpperCase();
  const spacing = 0.12 * h * ppu;
  const w = ctx.measureText(label).width + spacing * (label.length - 1);
  c.width = Math.ceil(w + 4);
  c.height = Math.ceil(h * ppu * 1.3);
  ctx.font = font;
  ctx.fillStyle = '#d5dbd8';
  ctx.textBaseline = 'middle';
  let at = 2;
  for (const ch of label) {
    ctx.fillText(ch, at, c.height / 2);
    at += ctx.measureText(ch).width + spacing;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(c.width / ppu, c.height / ppu),
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.7, depthWrite: false }),
  );
  m.position.copy(v3(x, y, z));
  parent.add(m);
  return m;
}

/** Points in a flat frame (x right, y down), placed at depth z, as a vector in an object's own frame (y up). */
const v3 = (x: number, y: number, z = 0) => new THREE.Vector3(x, -y, z);

/**
 * How a see-through fluid shows its body and surface (see FluidMesh): how much it thickens toward opaque where it's
 * seen edge on; and the line along its surface, how far down it fades (by 1/e), in world units, and how opaque it is.
 */
const FLUID_EDGE = { edge: 0.7, line: 1.2, lineAlpha: 0.8 };
/** How far under the top of a vessel's fluid's solid it's cut off, at most, so a full one is drawn open (see FluidMesh). */
const FLUID_TOP = 0.05;

/**
 * How what's seen through a see-through fluid is bent, as through water in glass (see FluidMesh's `bent`): at most
 * `shift` world units sideways at the fluid's own distance, where the fluid's far side is seen edge on, and less as it
 * faces the eye, so a round flask acts as a lens; at full strength from opacity 1 − `fade` down, and fading to nothing
 * as the fluid turns opaque. What's behind is drawn again for it, at `scale` of the screen's resolution each way, once
 * a frame and only while some see-through fluid is in view.
 */
export const REFRACT = { shift: 14, fade: 0.3, scale: 0.5 };
/** The layer the bent views behind see-through fluids are on, drawn only in the frame itself (see View.render). */
const REFRACT_LAYER = 6;
/** The drawing buffer's size in pixels, shared by every `bent` material, set each frame (see View.render). */
const refractScreen = { value: new THREE.Vector2(1, 1) };

/**
 * What's behind a see-through fluid, bent: each pixel of the fluid's far side (its back faces, which cover all of it
 * from any side, the open top included) shows what's behind the fluid a little toward the fluid's middle, by how far
 * its surface there turns away from the eye. It uses three.js's transmission, which draws everything opaque to a
 * texture once a frame whenever something transmissive is in view; this then replaces what's behind with that
 * texture, shifted, and the fluid itself is blended over it as ever. Glass and other see-through things are drawn
 * after it, so they're seen straight.
 */
function bentMat(plane: THREE.Plane): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({ transmission: 1, side: THREE.BackSide, depthWrite: false, clippingPlanes: [plane] });
  const shift = { value: 0 };
  mat.userData.shift = shift;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.refractScreen = refractScreen;
    sh.uniforms.refractShift = shift;
    sh.fragmentShader = /* glsl */ `
      uniform sampler2D transmissionSamplerMap;
      uniform mat4 projectionMatrix;
      uniform vec2 refractScreen;
      uniform float refractShift;
      varying vec3 vViewPosition;
      varying vec3 vNormal;
      #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
        // the far side's normal, turned to face the eye (three.js flips it for a back side): toward the fluid's middle
        vec3 n = normalize( vNormal );
        vec2 perUnit = 0.5 * vec2( projectionMatrix[ 0 ][ 0 ], projectionMatrix[ 1 ][ 1 ] ) / max( vViewPosition.z, 1.0 );
        vec2 uv = gl_FragCoord.xy / refractScreen + n.xy * refractShift * perUnit;
        gl_FragColor = vec4( textureLod( transmissionSamplerMap, uv, 0.0 ).rgb, 1.0 );
        #include <colorspace_fragment>
      }`;
  };
  mat.customProgramCacheKey = () => 'bent';
  return mat;
}

/**
 * What a material that fluid is drawn in tells the shadow lamp about it (see Exposer), in its userData as `shade`: the
 * share of the fluid's molecules that have a ring in them (see ringShare), which is what dims the lamp's light; and
 * how high in the room the fluid's surface is, where what's drawn of it is cut off (see FluidMesh), or Infinity if all
 * of what's drawn is fluid. Whatever draws fluid tells it so, each time it's drawn (see shade).
 */
interface Shade {
  ring: number;
  level: number;
}

/** Mark a material as drawing fluid f, up to height `level` in the room if it's cut off there (see Shade). */
function shade(mat: THREE.Material, f: Fluid, level = Infinity): void {
  mat.userData.shade = { ring: ringShare(f), level } satisfies Shade;
}

/** The fluid in a vessel: drawn from a solid the shape of its inside, cut off at the fluid's level. */
class FluidMesh {
  readonly mat: THREE.MeshLambertMaterial;
  readonly plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  readonly meshes: THREE.Mesh[] = [];
  /** What's behind it, bent, while it's see-through (see bentMat). */
  private bent: THREE.MeshPhysicalMaterial;
  private bents: THREE.Mesh[] = [];
  private key = '';
  /** Where its solid reaches up to in the room, as of the last update (see update). */
  private reach = new THREE.Box3();
  private piece = new THREE.Box3();

  /**
   * `open`: whether it's always cut open at the top, as fluid in a vessel is, with no surface drawn, however full; not
   * for a solid sized to the fluid itself, whose top is meant to be seen (the station's reservoir).
   */
  constructor(
    geoms: THREE.BufferGeometry[],
    parent: THREE.Object3D,
    private open = true,
  ) {
    this.mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, clippingPlanes: [this.plane] });
    // a see-through fluid (one thinned by the solvent) thickens toward its edges, seen edge on, and shows a bright
    // line where its surface meets the glass, as clear liquid in glass does, so even pure solvent reads as a body of
    // liquid with a surface rather than nothing; an opaque one is unchanged
    this.mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <opaque_fragment>',
        `float edgeOn = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
        float clear = 1.0 - diffuseColor.a;
        diffuseColor.a += clear * ${FLUID_EDGE.edge.toFixed(2)} * edgeOn * edgeOn * edgeOn;
        #if NUM_CLIPPING_PLANES > 0
          float under = clippingPlanes[ 0 ].w - dot( vClipPosition, clippingPlanes[ 0 ].xyz );
          float line = exp( -max( under, 0.0 ) / ${FLUID_EDGE.line.toFixed(2)} );
          diffuseColor.a += clear * ${FLUID_EDGE.lineAlpha.toFixed(2)} * line;
          outgoingLight = mix( outgoingLight, vec3( 1.0 ), clear * 0.5 * line );
        #endif
        #include <opaque_fragment>`,
      );
    };
    this.mat.customProgramCacheKey = () => 'fluid';
    this.bent = bentMat(this.plane);
    for (const g of geoms) {
      g.computeBoundingBox();
      const m = new THREE.Mesh(g, this.mat);
      m.castShadow = true;
      // a see-through fluid is drawn before every other see-through thing, so always before the glass it's in, which
      // is then seen over it. Left to three.js, the two are drawn farthest first, by the middles of their shapes,
      // which are nearly in the same place: so which came first, and with it how dark the fluid looked through the
      // glass's shine, flipped as the eye passed the level of those middles
      m.renderOrder = -1;
      parent.add(m);
      this.meshes.push(m);
      // drawn only in the frame itself: never hit, outlined, reflected or in the end's white void
      const b = new THREE.Mesh(g, this.bent);
      b.layers.set(REFRACT_LAYER);
      b.raycast = () => {};
      b.userData.bent = true;
      b.visible = false;
      parent.add(b);
      this.bents.push(b);
    }
  }

  /** Show `f` up to height `level` in the room. */
  update(f: Fluid, level: number): void {
    const rgb = f.N > TRACE ? fluidRGB(f) : null;
    for (const m of this.meshes) m.visible = !!rgb;
    const a = rgb ? fluidAlpha(f) : 1;
    // bent as far as it's clear (see REFRACT), and not at all, nor drawn, once it's all but opaque
    const shift = REFRACT.shift * Math.min(1, (1 - a) / REFRACT.fade);
    (this.bent.userData.shift as { value: number }).value = shift;
    for (const b of this.bents) b.visible = shift > 0.01;
    if (!rgb) return;
    // never at or over the top of its solid: that would draw the solid's top, a lid of fluid with the bright line
    // along the surface (see FLUID_EDGE) lit all across it, so a full vessel would look capped where one a hair less
    // full is open (see FLUID_TOP)
    let cut = level;
    if (this.open) {
      this.reach.makeEmpty();
      for (const m of this.meshes) {
        m.updateWorldMatrix(true, false);
        this.reach.union(this.piece.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
      }
      cut = Math.min(level, this.reach.max.y - FLUID_TOP);
    }
    this.plane.constant = cut;
    shade(this.mat, f, cut);
    // how see-through it is, every time: a key rounding it would take 0.996 for 1, and leave a fluid that was a hair
    // see-through drawn so once it's opaque
    this.mat.opacity = a;
    if (this.mat.transparent !== a < 1) {
      // the shader only needs rebuilding when it turns see-through, or back
      this.mat.transparent = a < 1;
      this.mat.depthWrite = a >= 1;
      this.mat.needsUpdate = true;
    }
    const key = `${rgb.map(Math.round)}`;
    if (key === this.key) return;
    this.key = key;
    // mostly its own color, lit a little so its shape reads
    const c = new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
    this.mat.color.copy(c).multiplyScalar(0.45);
    this.mat.emissive.copy(c).multiplyScalar(0.6);
  }

  dispose(): void {
    this.mat.dispose();
    this.bent.dispose();
  }
}

/* ---------------- geometry helpers ---------------- */

/** A glass box with no top, edges drawn, x0..x1 by y0..y1 (flat frame, y down), `d` deep. */
function openBox(parent: THREE.Object3D, x0: number, x1: number, y0: number, y1: number, d: number, floor = true): THREE.Mesh {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, d);
  // faces go +x, −x, +y, −y, +z, −z: no top, and no floor if a hopper under it is its floor
  const m = new THREE.Mesh(g, [glassMat, glassMat, hidden, floor ? floorGlassMat : hidden, glassMat, glassMat]);
  m.position.copy(v3((x0 + x1) / 2, (y0 + y1) / 2));
  parent.add(m);
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), edgeMat);
  e.position.copy(m.position);
  parent.add(e);
  return m;
}

/**
 * A square-sectioned frustum from a top `wTop` wide (by `dTop` deep) at y0 down to `wBot` wide (by `dBot`) at y1,
 * centered on x; open ends if `open`.
 */
function frustum(x: number, y0: number, y1: number, wTop: number, dTop: number, wBot: number, dBot: number, open: boolean): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, y1 - y0, 4, 1, open);
  g.rotateY(Math.PI / 4);
  // stretch the top and bottom rings to their own widths and depths
  const pos = g.attributes.position;
  const h = (y1 - y0) / 2;
  for (let i = 0; i < pos.count; i++) {
    const top = pos.getY(i) > 0;
    pos.setX(i, pos.getX(i) * (top ? wTop : wBot));
    pos.setZ(i, pos.getZ(i) * (top ? dTop : dBot));
    pos.setY(i, top ? h : -h);
  }
  g.computeVertexNormals();
  g.translate(x, -(y0 + y1) / 2, 0);
  return g;
}

/**
 * Geometry `g`, drawn between depths y0 (its top) and y1 (its bottom) in a flat frame (y down), leaned forward by its
 * depth: its top stays where it is and its bottom moves `dz` toward the front, evenly in between, so each level slice
 * of it is as it was, only further forward. A hopper narrowing to its front (see ToolShape.front).
 */
function lean(g: THREE.BufferGeometry, y0: number, y1: number, dz: number): THREE.BufferGeometry {
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + (dz * (-pos.getY(i) - y0)) / (y1 - y0));
  g.computeVertexNormals();
  return g;
}

function glassFrom(parent: THREE.Object3D, g: THREE.BufferGeometry): void {
  parent.add(new THREE.Mesh(g, glassMat));
  parent.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), edgeMat));
}

/**
 * The faint green a vessel that a guide ends at flashes (see Frame.guides): added over its glass, pulsing FLASH.hz
 * times a real second between FLASH.lo and FLASH.hi opacity.
 */
const flashMat = new THREE.MeshBasicMaterial({
  color: 0x5cff9a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  toneMapped: false,
});
const FLASH = { hz: 1.5, lo: 0.05, hi: 0.22 };

/**
 * A copy of a glass mesh in flashMat, laid over it and hidden until its vessel is to flash; null for anything that
 * isn't glass. It's never hit by the crosshair.
 */
function flashOver(o: THREE.Object3D): THREE.Mesh | null {
  if (!(o instanceof THREE.Mesh)) return null;
  const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
  const glassy = (x: THREE.Material) => GLASSES.includes(x as THREE.MeshStandardMaterial);
  if (!mats.some(glassy)) return null;
  const m = new THREE.Mesh(o.geometry, Array.isArray(o.material) ? mats.map((x) => (glassy(x) ? flashMat : hidden)) : flashMat);
  m.position.copy(o.position);
  m.quaternion.copy(o.quaternion);
  m.scale.copy(o.scale);
  m.visible = false;
  m.raycast = () => {};
  o.parent!.add(m);
  return m;
}

/** A box of material `mat` over x0..x1, y0..y1 (flat frame, y down), z0..z1, its edges rounded by `r` if given. */
function block(parent: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, r = 0): THREE.Mesh {
  const [w, h, d] = [x1 - x0, y1 - y0, z1 - z0];
  const m = new THREE.Mesh(r > 0 ? new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d), mat);
  m.position.set((x0 + x1) / 2, -(y0 + y1) / 2, (z0 + z1) / 2);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Let go of the geometry built for one thing (shared geometry is uploaded again if it's used after). */
function disposeGeometry(o: THREE.Object3D): void {
  o.traverse((c) => {
    if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments) c.geometry.dispose();
  });
}

const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 12, 1);
const unitSphere = new THREE.SphereGeometry(1, 12, 8);
const unitBox = new THREE.BoxGeometry(1, 1, 1);
/** A flat ring of radius 1, lying level, RIM_W thick at radius 14 (about a flask's mouth). */
const unitRing = new THREE.TorusGeometry(1, 0.06, 6, 40).rotateX(Math.PI / 2);

/** A rod of radius r from a to b (in the parent's frame). */
function rod(parent: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number): THREE.Mesh {
  const m = new THREE.Mesh(unitCylinder, mat);
  const d = b.clone().sub(a);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.scale.set(r, d.length(), r);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  m.castShadow = true;
  parent.add(m);
  return m;
}

/** Pipes through points in a flat frame (y down), at depth z: their rods and the joints between them. */
function pipes(parent: THREE.Object3D, pts: number[][], r = 2, z = 0): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  for (let i = 1; i < pts.length; i++) meshes.push(rod(parent, pipeMat, v3(pts[i - 1][0], pts[i - 1][1], z), v3(pts[i][0], pts[i][1], z), r));
  for (let i = 1; i < pts.length - 1; i++) {
    const j = new THREE.Mesh(unitSphere, pipeMat);
    j.position.copy(v3(pts[i][0], pts[i][1], z));
    j.scale.setScalar(r);
    parent.add(j);
    meshes.push(j);
  }
  return meshes;
}

/** A handwheel's lobed outline (see VALVE_WHEEL), less `inset`, as a shape to extrude. */
function wheelShape(inset: number): THREE.Shape {
  const { r, lobes, notch } = VALVE_WHEEL;
  const pts: THREE.Vector2[] = [];
  const n = lobes * 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const rr = r - inset - (notch * (1 - Math.cos(lobes * a))) / 2;
    pts.push(new THREE.Vector2(rr * Math.sin(a), rr * Math.cos(a)));
  }
  return new THREE.Shape(pts);
}

/** How rounded a handwheel's edges are, front and back. */
const WHEEL_BEVEL = 0.45;
/** A handwheel's disk, its back at z = 0 and its face at VALVE_WHEEL.thick, facing +z (see handwheel). */
const wheelDisk = new THREE.ExtrudeGeometry(wheelShape(WHEEL_BEVEL), {
  depth: VALVE_WHEEL.thick - 2 * WHEEL_BEVEL, bevelEnabled: true, bevelThickness: WHEEL_BEVEL, bevelSize: WHEEL_BEVEL, bevelSegments: 2, curveSegments: 1,
}).translate(0, 0, WHEEL_BEVEL);
/** How far out from its middle a handwheel's painted face reaches, inside its rim. */
const WHEEL_FACE = VALVE_WHEEL.r - VALVE_WHEEL.notch - 1.1;
const wheelFace = new THREE.CircleGeometry(WHEEL_FACE, 40).translate(0, 0, VALVE_WHEEL.thick + 0.02);
/** A plain valve's bar, across a whole diameter of its face; and a splitter's pointer, from its middle to its rim, and the round boss it turns from. */
const wheelBar = new THREE.BoxGeometry(VALVE_WHEEL.bar, 2 * WHEEL_FACE + 0.6, 0.9).translate(0, 0, VALVE_WHEEL.thick + 0.45);
const wheelPointer = new THREE.BoxGeometry(VALVE_WHEEL.bar, WHEEL_FACE + 0.3, 0.9).translate(0, (WHEEL_FACE + 0.3) / 2, VALVE_WHEEL.thick + 0.45);
const wheelBoss = new THREE.CylinderGeometry(1.7, 1.7, 0.9, 20).rotateX(Math.PI / 2).translate(0, 0, VALVE_WHEEL.thick + 0.45);

/**
 * A valve's handwheel (see VALVE_WHEEL): a disk with a lobed, grippy rim, in `rim`, its face inside the rim in `face`,
 * and on the face, in `bar`, a raised bar across a whole diameter, which says how it's set (along the pipe open, square
 * to it shut); or with `pointer`, a pointer from its middle to its rim, which says which way it sends things. Its back
 * is at z = 0 and it faces +z, its bar upright: turn it about z (clockwise as seen from in front by −rotation.z).
 */
function handwheel(rim: THREE.Material, face: THREE.Material, bar: THREE.Material, pointer = false): THREE.Group {
  const g = new THREE.Group();
  const parts: THREE.Mesh[] = [new THREE.Mesh(wheelDisk, rim), new THREE.Mesh(wheelFace, face), new THREE.Mesh(pointer ? wheelPointer : wheelBar, bar)];
  if (pointer) parts.push(new THREE.Mesh(wheelBoss, bar));
  for (const m of parts) {
    m.castShadow = true;
    g.add(m);
  }
  return g;
}

/** A stopcock's parts' shapes (see STOPCOCK), in its own frame, y up from the tip it hangs from, shared by them all. */
const COCK_GEOMS = (() => {
  const { collar: c, barrel, foot, tip, drop } = STOPCOCK;
  const bot = drop - foot;
  return {
    collar: new RoundedBoxGeometry(2 * c.r, c.top + c.bottom, 2 * c.r, 2, 1).translate(0, (c.top - c.bottom) / 2, 0),
    barrel: new THREE.CylinderGeometry(barrel, barrel, bot - c.bottom + 1, 12).translate(0, -(c.bottom + bot) / 2, 0),
    foot: new THREE.BoxGeometry(2 * tip, foot, 2 * tip).translate(0, -(bot + foot / 2), 0),
    hub: new THREE.CylinderGeometry(2.2, 2.2, barrel + VALVE_WHEEL.gap + 0.2, 12)
      .rotateX(Math.PI / 2)
      .translate(0, -STOPCOCK.wheelY, (barrel + VALVE_WHEEL.gap + 0.2) / 2),
  };
})();

/**
 * A stopcock (see STOPCOCK and Cock), built in a group hanging from its origin, the tip of what it's fitted on, facing
 * +z: a dark collar sleeving that tip, a barrel of pipe down to a foot like a spout's tip, and on the barrel's front a
 * plain valve's handwheel on a short hub. Its parts, to be hit: the collar and barrel (`body`), the hub and the
 * handwheel (`wheel`, which turns about z), and the foot.
 */
function buildCock(): { group: THREE.Group; body: THREE.Mesh[]; turns: THREE.Mesh[]; foot: THREE.Mesh; wheel: THREE.Group } {
  const group = new THREE.Group();
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true;
    group.add(m);
    return m;
  };
  const body = [mesh(COCK_GEOMS.collar, darkMat), mesh(COCK_GEOMS.barrel, pipeMat)];
  const foot = mesh(COCK_GEOMS.foot, pipeMat);
  const hub = mesh(COCK_GEOMS.hub, darkMat);
  const wheel = handwheel(leverMat, wheelFaceMat, leverMat);
  wheel.position.set(0, -STOPCOCK.wheelY, STOPCOCK.barrel + VALVE_WHEEL.gap);
  group.add(wheel);
  const turns = [hub, ...wheel.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh)];
  return { group, body, turns, foot, wheel };
}

/**
 * A stopcock as drawn, kept turned to how it's set (see settleAngle), with its meshes registered as `cock`, `turns`
 * and `foot` say, in `pickables` if it's given (see buildCock).
 */
class CockView {
  readonly group: THREE.Group;
  private wheel: THREE.Group;
  private meshes: THREE.Mesh[];

  constructor(
    parent: THREE.Object3D,
    private pickables: Map<THREE.Object3D, Pick> | null,
    picks: { cock: Pick; turns: Pick } | null,
  ) {
    const b = buildCock();
    this.group = b.group;
    this.wheel = b.wheel;
    this.meshes = [...b.body, ...b.turns, b.foot];
    parent.add(this.group);
    if (pickables && picks) {
      for (const m of b.body) pickables.set(m, picks.cock);
      for (const m of b.turns) pickables.set(m, picks.turns);
      // (its foot is part of it: the left button there takes it off, as anywhere on it but its handwheel)
      pickables.set(b.foot, picks.cock);
    }
  }

  /** Turn its handwheel to how c is set, at the angle it was turned to (see settleAngle), and keep that angle with it. */
  set(c: Cock): void {
    c.angle = settleAngle('valve', c.angle, c.valve);
    this.wheel.rotation.z = -c.angle;
  }

  dispose(): void {
    this.group.removeFromParent();
    if (this.pickables) for (const m of this.meshes) this.pickables.delete(m);
  }
}

/* ---------------- text and screens ---------------- */

const textCache = new Map<string, { tex: THREE.CanvasTexture; aspect: number }>();

/** A label that always faces the player, `lines` of text centered on its anchor. */
function textSprite(lines: string[], color = '#c6d0cb'): THREE.Sprite {
  const key = `${color}|${lines.join('\n')}`;
  let t = textCache.get(key);
  if (!t) {
    const px = 48;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    ctx.font = `500 ${px}px "Schibsted Grotesk", sans-serif`;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
    c.width = Math.ceil(w);
    c.height = Math.ceil(px * 1.25 * lines.length);
    ctx.font = `500 ${px}px "Schibsted Grotesk", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    lines.forEach((l, i) => ctx.fillText(l, c.width / 2, px * 1.25 * (i + 0.5)));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    t = { tex, aspect: c.width / c.height };
    textCache.set(key, t);
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t.tex, transparent: true, depthWrite: false }));
  s.scale.set(LABEL_H * lines.length * t.aspect, LABEL_H * lines.length, 1);
  return s;
}

/** A label sprite kept in step with some text: replaced only when the text changes. */
class Label {
  private text = '';
  private sprite: THREE.Sprite | null = null;
  constructor(
    private parent: THREE.Object3D,
    private at: THREE.Vector3,
  ) {}

  /** Move it, in its parent's frame. */
  place(at: THREE.Vector3): void {
    this.at.copy(at);
    this.sprite?.position.copy(at);
  }

  set(text: string): void {
    if (text === this.text) return;
    this.text = text;
    if (this.sprite) {
      this.parent.remove(this.sprite);
      this.sprite.material.dispose();
      this.sprite = null;
    }
    if (!text) return;
    this.sprite = textSprite([text]);
    this.sprite.position.copy(this.at);
    this.parent.add(this.sprite);
  }
}

/** A flat screen on something's front face, drawn on a canvas `ppu` pixels per world unit. */
class Screen {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;
  readonly tex: THREE.CanvasTexture;
  key = '';

  /** If `clear`, what isn't drawn on shows what's behind. */
  constructor(parent: THREE.Object3D, x0: number, x1: number, y0: number, y1: number, z: number, readonly ppu: number, clear = false) {
    this.canvas.width = Math.round((x1 - x0) * ppu);
    this.canvas.height = Math.round((y1 - y0) * ppu);
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false, transparent: clear }));
    m.position.set((x0 + x1) / 2, -(y0 + y1) / 2, z);
    parent.add(m);
  }
}

/**
 * The supply station's diverter's LCD: a pipe down from the funnel, branching off toward the reservoir, with
 * the diverter's flap across whichever way it isn't sending what comes through, and that way lit while anything's
 * going through: green into the reservoir, red down to the waste spigot, filling the pipe right up to its walls; the
 * rest of the pipes black inside. Only the pipes, the flap and what's in them are drawn, straight on the plate.
 */
function drawDiverter(sc: Screen, gate: 'reservoir' | 'waste', flowing: boolean): void {
  const key = `${gate} ${flowing}`;
  if (key === sc.key) return;
  sc.key = key;
  const { ctx, ppu } = sc;
  const d = STATION.display;
  const [w, h] = [d.x1 - d.x0, d.y1 - d.y0];
  ctx.setTransform(ppu, 0, 0, ppu, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // the pipes' centerlines, in the display's frame: down from the top, with the branch leaving at j, down and
  // across at 45°, then straight across to the edge toward the reservoir; the pipe down is right under the funnel's
  // stem, in the display's middle
  const x = w / 2;
  const j = 14;
  const down: [number, number][] = [[x, 0], [x, h]];
  const branch: [number, number][] = [[x, j], [x + 10, j + 10], [w, j + 10]];
  const stroke = (pts: [number, number][], width: number, color: string) => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  // their walls: each stroked wide in the walls' color, then filled black inside, and the way it's sending lit
  // right up to the walls
  const wallColor = 'rgba(200, 222, 210, 0.75)';
  for (const p of [down, branch]) stroke(p, 9, wallColor);
  for (const p of [down, branch]) stroke(p, 6, '#000');
  if (flowing)
    stroke(gate === 'reservoir' ? [[x, 0], ...branch] : down, 6, gate === 'reservoir' ? '#3cff6a' : '#ff3a2e');
  // the flap: along the branch's lower wall, across the pipe below it; or across the branch's mouth
  ctx.lineCap = 'round';
  stroke(gate === 'reservoir' ? [[x - 3, j + 1.2], [x + 3, j + 7.2]] : [[x + 2.9, j + 7.1], [x + 7.1, j + 2.9]], 1.6, wallColor);
  sc.tex.needsUpdate = true;
}

/**
 * A gradient down a canvas L tall through C stretches of a strip's paper or a column's bed, each `color(c)` at its
 * middle, `at(c)` of the way down, blended smoothly between them, and the ends held out to the canvas's.
 */
function cellGradient(ctx: CanvasRenderingContext2D, L: number, C: number, at: (c: number) => number, color: (c: number) => string): CanvasGradient {
  const g = ctx.createLinearGradient(0, 0, 0, L);
  const order = Array.from({ length: C }, (_, c) => c).sort((a, b) => at(a) - at(b));
  order.forEach((c, i) => {
    if (i === 0) g.addColorStop(0, color(c));
    g.addColorStop(at(c), color(c));
    if (i === C - 1) g.addColorStop(1, color(c));
  });
  return g;
}

/**
 * How wet the stretches of a strip's paper or a column's bed look, from how wet each is (see wetness), but the one the
 * liquid comes in at drawn as wet as the next: it fills as liquid comes in and empties each time what's on it moves on
 * (see Bed), which would otherwise show as a flicker.
 */
function entryWet(wet: number[]): number[] {
  if (wet.length > 1) wet[0] = Math.max(wet[0], wet[1]);
  return wet;
}

/**
 * A wicking strip's paper's outline on its canvas, W across and L tall, foot at the bottom: its sides straight down,
 * and its last STRIP.paper.point narrowing to a point at its foot.
 */
function paperOutline(ctx: CanvasRenderingContext2D, W: number, L: number): void {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(W, 0);
  ctx.lineTo(W, L - STRIP.paper.point);
  ctx.lineTo(W / 2, L);
  ctx.lineTo(0, L - STRIP.paper.point);
  ctx.closePath();
}

/**
 * A wicking strip's paper, foot at the bottom, cut to a point there: cream, darker as far as each stretch of it is wet
 * (see wetness), by what's on it; each species on each stretch of it (see Tool.paper) as ink of its own
 * color, as opaque as stripInk says, single atoms first, so what's left in bands lies over the carrier's tint; both
 * blended smoothly from one stretch's middle to the next, except for a spot that has yet to move, which is drawn
 * stretch by stretch, so its top is a line, where the fluid's surface was; lines marked across its edges, over all
 * that (see drawMarks); and each stretch browned over by how scorched it is (see Tool.scorch), stretch by stretch too,
 * so that ends at a line as well. Nothing's drawn outside its outline.
 */
function drawStrip(sc: Screen, t: Tool): void {
  const { paper } = t;
  const C = paper.length;
  let sum = 0;
  paper.forEach((v, c) => (sum += v.N * (c + 1)));
  let char = 0;
  t.scorch.forEach((x, c) => (char += x * (c + 1)));
  const key = `${sum} ${t.soaked > 0} ${char.toFixed(2)}`;
  if (key === sc.key) return;
  sc.key = key;
  const { ctx, ppu } = sc;
  const [W, L] = [2 * STRIP.paper.w, STRIP.paper.len];
  const at = (c: number) => 1 - (c + 0.5) / C;
  // till the paper's drunk anything, what's on it is a spot, just where it was dipped: nothing's run to blend
  const spot = t.soaked === 0;
  const wet = spot ? paper.map((v) => wetness(volume(v), STRIP.cap, C)) : entryWet(paper.map((v) => wetness(volume(v), STRIP.cap, C)));
  ctx.setTransform(ppu, 0, 0, ppu, 0, 0);
  ctx.clearRect(0, 0, W, L);
  ctx.save();
  paperOutline(ctx, W, L);
  ctx.clip();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, L);
  // each stretch's own part of the paper, filled edge to edge, wherever it's to show at all
  const cells = (alpha: (c: number) => number, rgb: string) => {
    for (let c = 0; c < C; c++) {
      const a = alpha(c);
      if (a <= 0) continue;
      ctx.fillStyle = `rgba(${rgb}, ${a})`;
      ctx.fillRect(0, L * (1 - (c + 1) / C), W, L / C);
    }
  };
  // blended from each stretch's middle to the next's, or, for a spot, stretch by stretch
  const lay = (alpha: (c: number) => number, rgb: string) => {
    if (spot) return cells(alpha, rgb);
    ctx.fillStyle = cellGradient(ctx, L, C, at, (c) => `rgba(${rgb}, ${alpha(c)})`);
    ctx.fillRect(0, 0, W, L);
  };
  if (wet.some((w) => w > 0)) lay((c) => WET.alpha * wet[c], WET.rgb);
  const here = SPECIES.map((_, s) => s).filter((s) => paper.some((v) => v.n[s] > 0));
  here.sort((a, b) => SPECIES[a].size - SPECIES[b].size);
  for (const s of here) lay((c) => stripInk(s, paper[c].n[s]), SPECIES[s].color.slice(4, -1));
  // printed on the paper, so over what's run up it, and under where it's scorched
  drawMarks(ctx, W, L, STRIP.marks);
  cells((c) => 0.92 * t.scorch[c], '46, 28, 14');
  ctx.restore();
  sc.tex.needsUpdate = true;
}

/**
 * How the lines marked along a wicking strip's paper and a column's bed are drawn, in local units: `w` thick; on
 * paper, across each edge, `len` in from it, and `long` in for every `every`th; round a bed, right round it, every
 * `every`th `thick` times as thick.
 */
const MARKS = { len: 1.8, long: 3.2, every: 5, w: 0.3, thick: 2.2, color: 'rgba(52, 46, 38, 0.7)' };

/**
 * Lines marked on a strip of paper, or round a bed, W across and L long, dividing its length into `n` equal parts, to
 * read off how far along it something has run: on paper, across both its edges, every fifth longer; `round` a bed
 * (whose canvas runs right round it), rings, every fifth thicker. Nothing's marked at its ends.
 */
function drawMarks(ctx: CanvasRenderingContext2D, W: number, L: number, n: number, round = false): void {
  ctx.strokeStyle = MARKS.color;
  for (let k = 1; k < n; k++) {
    const y = (L * k) / n;
    const fifth = k % MARKS.every === 0;
    ctx.lineWidth = round && fifth ? MARKS.w * MARKS.thick : MARKS.w;
    const len = round ? W / 2 : fifth ? MARKS.long : MARKS.len;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(len, y);
    ctx.moveTo(W, y);
    ctx.lineTo(W - len, y);
    ctx.stroke();
  }
}

/** Where a thermometer's capillary runs across its rod, in its own frame, left of the middle, with its scale's ticks right of it. */
const CAPILLARY_X = -1.4;

/**
 * A column's bed, its top at the top: the paper's cream, darker as far as each stretch of it is wet (see wetness), by
 * what's on it; each species on each stretch (see Tool.bed) as ink of its own color, as opaque as columnInk says,
 * single atoms first, so bands lie over the carrier's tint; both blended smoothly from one stretch's middle to the next;
 * and lines marked round it, over all that (see drawMarks).
 */
function drawColumn(sc: Screen, t: Tool): void {
  const { bed } = t;
  const C = bed.length;
  let sum = 0;
  bed.forEach((v, c) => (sum += v.N * (c + 1)));
  const key = `${sum}`;
  if (key === sc.key) return;
  sc.key = key;
  const { ctx, ppu } = sc;
  const [W, L] = [sc.canvas.width / ppu, sc.canvas.height / ppu];
  const at = (c: number) => (c + 0.5) / C;
  ctx.setTransform(ppu, 0, 0, ppu, 0, 0);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, L);
  const wet = entryWet(bed.map((v) => wetness(volume(v), COLUMN.cap, C)));
  if (wet.some((w) => w > 0)) {
    ctx.fillStyle = cellGradient(ctx, L, C, at, (c) => `rgba(${WET.rgb}, ${WET.alpha * wet[c]})`);
    ctx.fillRect(0, 0, W, L);
  }
  const here = SPECIES.map((_, s) => s).filter((s) => bed.some((v) => v.n[s] > 0));
  here.sort((a, b) => SPECIES[a].size - SPECIES[b].size);
  for (const s of here) {
    const rgb = SPECIES[s].color.slice(4, -1);
    ctx.fillStyle = cellGradient(ctx, L, C, at, (c) => `rgba(${rgb}, ${columnInk(s, bed[c].n[s])})`);
    ctx.fillRect(0, 0, W, L);
  }
  drawMarks(ctx, W, L, COLUMN.marks, true);
  sc.tex.needsUpdate = true;
}

/**
 * How a sheet of test paper is printed and stained, in world units: its lines' black; `soft`, how far a stain's edge
 * fades over (the blur's standard deviation); and `rough`, how far, at most, a stain's edge strays in or out along
 * its length, and `steps`, into how many stretches each side is cut to stray by.
 */
const TEST_PRINT = { ink: 'rgba(22, 20, 18, 0.94)', soft: 0.45, rough: 0.4, steps: 7 };

/**
 * A seeded random in [0, 1) (mulberry32): each sheet of test paper's stains, and each sheet of bond paper's lines, have
 * edges of their own, the same every time.
 */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A sheet of blotting paper's bare face (see BLOTTERS), seen from above with its front edge at the bottom: cream, all
 * of it darker by how soaked it is (`wet`, see wetness), as a strip's paper is. It leaves the canvas drawn on in world
 * units from the sheet's middle, x right and y toward its front, for what's printed on it and what shows of what it
 * holds.
 */
function blotting(sc: Screen, wet: number): void {
  const { ctx, ppu } = sc;
  const { w, d } = TEST_PAPER;
  ctx.setTransform(ppu, 0, 0, ppu, (w / 2) * ppu, (d / 2) * ppu);
  ctx.fillStyle = PAPER;
  ctx.fillRect(-w / 2, -d / 2, w, d);
  if (wet > 0) {
    ctx.fillStyle = `rgba(${WET.rgb}, ${WET.alpha * wet})`;
    ctx.fillRect(-w / 2, -d / 2, w, d);
  }
}

/**
 * A sheet of test paper's face (see blotting), as far as it's come up (see Tool.showing): each small triangle of each
 * of its triangles (see paperTriangles) stained its atom's color, as opaque as its stain is so far, inside a margin
 * that keeps it clear of the lines (see sectorInset), its edge soft and a little uneven; and over that, printed in
 * black, each triangle's outline and the three lines that cut it in four. No words: reading it is part of the game.
 */
function drawTestPaper(sc: Screen, t: Tool): void {
  const [wet, ...stains] = t.showing;
  const n = SECTOR_ATOMS.length;
  const reading = TEST_PAPER.triangles.map((_, i) => stains.slice(i * n, (i + 1) * n));
  const key = t.showing.map((x) => x.toFixed(3)).join();
  if (key === sc.key) return;
  sc.key = key;
  const { ctx, ppu } = sc;
  const { line, margin } = TEST_PAPER;
  const { ink, soft, rough, steps } = TEST_PRINT;
  blotting(sc, wet);
  const rnd = seeded(t.id + 1);
  // (drawn far off to the left, so that only its shadow, which is the stain, soft-edged, lands on the paper)
  const OFF = 4 * sc.canvas.width;
  paperTriangles().forEach(({ x: cx, y: cy, r }, i) => {
    SECTOR_ATOMS.forEach((atom, c) => {
      const corners = sectorInset(atom, margin / r).map(([dx, dy]) => [cx + r * dx, cy + r * dy] as const);
      // each side in stretches, each joint strayed a little in or out (the same for this sheet whatever's on it)
      const edge: (readonly [number, number])[] = [];
      corners.forEach((p, k) => {
        const q = corners[(k + 1) % 3];
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const [nx, ny] = [(q[1] - p[1]) / len, -(q[0] - p[0]) / len];
        for (let j = 0; j < steps; j++) {
          const off = j ? rough * (2 * rnd() - 1) : 0;
          edge.push([p[0] + ((q[0] - p[0]) * j) / steps + nx * off, p[1] + ((q[1] - p[1]) * j) / steps + ny * off]);
        }
      });
      const a = reading[i][c];
      if (a <= 0) return;
      ctx.save();
      ctx.shadowColor = `rgba(${ATOM_RGB[atom].join(', ')}, ${a})`;
      ctx.shadowBlur = 2 * soft * ppu;
      ctx.shadowOffsetX = OFF;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      for (const [px, py] of edge) ctx.lineTo(px - OFF / ppu, py);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });
    // printed on the paper, so over what's soaked into it: the triangle, and the one upside down in its middle
    ctx.strokeStyle = ink;
    ctx.lineWidth = line;
    ctx.lineJoin = 'miter';
    for (const ps of [(['G', 'B', 'R'] as const).map((a) => atomSector(a)[0]), atomSector('K')]) {
      ctx.beginPath();
      for (const [dx, dy] of ps) ctx.lineTo(cx + r * dx, cy + r * dy);
      ctx.closePath();
      ctx.stroke();
    }
  });
  sc.tex.needsUpdate = true;
}

/**
 * How a sheet of bond paper's lines are inked, in world units: `ink`, their near-black (as opaque as BOND_PAPER's
 * `faint` and `dark` say); `soft`, how far a line's edge fades over (the blur's standard deviation); and `rough`, how
 * far, at most, each edge strays in or out along its length, and `steps`, into how many stretches it's cut to stray by.
 */
const BOND_PRINT = { ink: '22, 20, 18', soft: 0.3, rough: 0.28, steps: 9 };

/**
 * A sheet of bond paper's face (see blotting): a line between each two of its four dots (see bondDots and BOND_ENDS),
 * stopping short of them, as faint as it's printed where the sheet holds nothing with that bond, and darker by how far
 * it's darkened so far (see Tool.showing and bondReading), its edges soft and a little uneven, in their own way on each
 * sheet; and over them the dots, each printed in its atom's own color. No words: reading it is part of the game.
 */
function drawBondPaper(sc: Screen, t: Tool): void {
  const [wet, ...reading] = t.showing;
  const key = t.showing.map((x) => x.toFixed(3)).join();
  if (key === sc.key) return;
  sc.key = key;
  const { ctx, ppu } = sc;
  const { dot, line, gap, faint, dark } = BOND_PAPER;
  const { ink, soft, rough, steps } = BOND_PRINT;
  blotting(sc, wet);
  const dots = bondDots();
  const rnd = seeded(t.id + 1);
  // (drawn far off to the left, so that only its shadow, which is the line, soft-edged, lands on the paper)
  const OFF = 4 * sc.canvas.width;
  BOND_ENDS.forEach(([i, j], b) => {
    const [p, q] = [dots[i], dots[j]];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    const [ux, uy] = [(q.x - p.x) / len, (q.y - p.y) / len];
    const [a0, a1] = [dot + gap, len - dot - gap];
    // out along one edge and back along the other, each in stretches, each joint strayed a little in or out (the
    // same for this sheet whatever's on it)
    const outline: [number, number][] = [];
    for (const side of [1, -1])
      for (let k = 0; k <= steps; k++) {
        const along = side > 0 ? a0 + ((a1 - a0) * k) / steps : a1 - ((a1 - a0) * k) / steps;
        const off = side * (line / 2 + rough * (2 * rnd() - 1));
        outline.push([p.x + ux * along - uy * off, p.y + uy * along + ux * off]);
      }
    ctx.save();
    ctx.shadowColor = `rgba(${ink}, ${faint + (dark - faint) * reading[b]})`;
    ctx.shadowBlur = 2 * soft * ppu;
    ctx.shadowOffsetX = OFF;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    for (const [px, py] of outline) ctx.lineTo(px - OFF / ppu, py);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });
  SECTOR_ATOMS.forEach((atom, i) => {
    ctx.fillStyle = `rgb(${ATOM_RGB[atom].join(', ')})`;
    ctx.beginPath();
    ctx.arc(dots[i].x, dots[i].y, dot, 0, 2 * Math.PI);
    ctx.fill();
  });
  sc.tex.needsUpdate = true;
}

/**
 * A thermometer's scale, on the white enamel backing inside its rod (see THERMOMETER_ROD): from 0 at its foot to the
 * kind's top at its top, evenly (see thermometerAt), a tick every `tick` right of where the capillary runs, those at
 * every `long` longer, and those at every `num` numbered at the backing's right edge (see THERMOMETERS). It's drawn
 * once.
 */
function drawThermometerScale(sc: Screen, kind: ThermometerKind): void {
  const { ctx, ppu } = sc;
  const { backing: b, foot, top: y1 } = THERMOMETER_ROD;
  const { top, tick, long, num } = THERMOMETERS[kind];
  // the screen covers the backing, in the rod's own frame
  ctx.setTransform(ppu, 0, 0, ppu, (b.w / 2) * ppu, -b.y0 * ppu);
  ctx.fillStyle = '#f1efe6';
  ctx.fillRect(-b.w / 2, b.y0, b.w, b.y1 - b.y0);
  ctx.strokeStyle = ctx.fillStyle = '#1e201f';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = '700 3.2px "Schibsted Grotesk", sans-serif';
  const x = CAPILLARY_X + 0.45;
  const [L, M] = [Math.round(long / tick), Math.round(num / tick)];
  for (let i = 0; i <= Math.round(top / tick); i++) {
    const y = foot - ((i * tick) / top) * (foot - y1);
    ctx.lineWidth = i % L ? 0.2 : 0.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (i % L ? 0.55 : 1.1), y);
    ctx.stroke();
    // squeezed to fit beside the ticks, if it has to be
    if (i % M === 0) ctx.fillText(String(Math.round(i * tick)), b.w / 2 - 0.05, y + 0.15, b.w / 2 - 0.05 - (x + 1.3));
  }
  sc.tex.needsUpdate = true;
}

/** How far the station's needle swings, from its left stop to its right, in radians, about straight up. */
const NEEDLE_SWEEP = (140 * Math.PI) / 180;

/**
 * The supply station's needle: an enamel dial with no words or numbers on it (PURITY is printed on the plate over it), a needle swinging across it from its
 * left stop (see needleAt), evenly spaced ticks, and a red line where the diverter's line is, with a green band from
 * there to the right stop. `u` is how far across the needle stands, from 0 to 1 (see Tool.needle).
 */
function drawNeedle(sc: Screen, u: number): void {
  const key = u.toFixed(3);
  if (key === sc.key) return;
  sc.key = key;
  const { ctx, ppu } = sc;
  const d = STATION.needle;
  const [w, h] = [d.x1 - d.x0, d.y1 - d.y0];
  ctx.setTransform(ppu, 0, 0, ppu, 0, 0);
  ctx.fillStyle = '#d6d1be';
  ctx.fillRect(0, 0, w, h);
  const [cx, cy] = [w / 2, h - 7];
  const r = Math.min(w / 2 - 4, cy - 5);
  // where on the dial u is, at radius q: from the pivot, swung (u − ½) of the sweep from straight up
  const at = (v: number, q: number): [number, number] => {
    const a = (v - 0.5) * NEEDLE_SWEEP;
    return [cx + q * Math.sin(a), cy - q * Math.cos(a)];
  };
  const arc = (from: number, to: number, q: number, width: number, color: string) => {
    ctx.beginPath();
    ctx.arc(cx, cy, q, -Math.PI / 2 + (from - 0.5) * NEEDLE_SWEEP, -Math.PI / 2 + (to - 0.5) * NEEDLE_SWEEP);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  const line = (a: [number, number], b: [number, number], width: number, color: string) => {
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  ctx.lineCap = 'butt';
  const pass = needleAt(GOAL_PURITY);
  arc(0, 1, r, 0.5, '#3b3a34');
  arc(pass, 1, r - 2, 3, '#3f9a55');
  for (let i = 0; i <= 10; i++) line(at(i / 10, r), at(i / 10, r - (i % 5 ? 2.5 : 4)), 0.5, '#3b3a34');
  line(at(pass, r + 1.5), at(pass, r - 5.5), 1.1, '#c8372d');
  // the needle, over a little round cap on its pivot
  ctx.lineCap = 'round';
  line(at(u, -3), at(u, r - 1), 0.9, '#17161a');
  ctx.beginPath();
  ctx.arc(cx, cy, 2.2, 0, 2 * Math.PI);
  ctx.fillStyle = '#17161a';
  ctx.fill();
  sc.tex.needsUpdate = true;
}

/** The spectroscope's number for 10^k of its f axis's unit: 1, 10, 100, ..., and under 1, .1, .01, .... */
function fLabel(k: number): string {
  return k < 0 ? '.' + '0'.repeat(-k - 1) + '1' : String(10 ** k);
}

/**
 * A spectroscope's screen: a graph of the bonds passing through it lately, by energy (see spectroscopeAt). E, in uB,
 * runs across on a log scale, along an axis at the plot's foot, with ticks as on log paper (at 1 to 9 times each
 * power of ten, the fives longer and the powers of ten longer still, numbered under it, with a faint line up the
 * plot), and the same ticks across the baseline halfway up. f, in S with a prefix to suit the range (see spectroscopeUnit), runs up from the baseline for stable
 * bonds and down from it for uphill ones, on a log scale that ranges itself to the tallest line (see spectroscopeTop
 * and spectroscopeY), with log-paper ticks both ways along the left, the powers of ten numbered, so they slide as the
 * flow changes; clipped at the plot's top and bottom.
 */
function drawSpectroscope(sc: Screen, t: Tool, energies: readonly number[]): void {
  const key = `${t.bonds.map((c) => c.toPrecision(3)).join(',')}|${energies.join(',')}`;
  if (key === sc.key) return;
  sc.key = key;
  const { ctx, ppu } = sc;
  const s = INSTRUMENT.screen;
  const green = (a: number) => `rgba(${PHOSPHOR}, ${a})`;
  ctx.setTransform(ppu, 0, 0, ppu, -s.x0 * ppu, -s.y0 * ppu);
  ctx.fillStyle = '#040a06';
  ctx.fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
  // the plot, inside margins for the labels: f's title above, its numbers left, E's numbers and title below
  const p = { x0: s.x0 + 13, x1: s.x1 - 5, y0: s.y0 + 8, y1: s.y1 - 8 };
  const base = (p.y0 + p.y1) / 2;
  const half = base - p.y0;
  const { lnE0, lnE1, perS } = SPECTROSCOPE;
  const X = (l: number) => p.x0 + ((l - lnE0) / (lnE1 - lnE0)) * (p.x1 - p.x0);
  const n = Math.round((p.x1 - p.x0) * ppu);
  const lines = Array.from({ length: n + 1 }, (_, i) => spectroscopeAt(lnE0 + (i / n) * (lnE1 - lnE0), t.bonds, energies));
  const top = spectroscopeTop(Math.max(0, ...lines.map((l) => Math.max(l.up, l.down))));
  const unit = spectroscopeUnit(top);
  const Y = (v: number) => base - Math.max(-1, Math.min(1, v)) * half;
  ctx.strokeStyle = ctx.fillStyle = ctx.shadowColor = green(0.75);
  ctx.shadowBlur = 1.5 * ppu;
  ctx.lineWidth = 0.6;
  // f's axis up the left, the baseline, and E's axis along the plot's foot
  ctx.beginPath();
  ctx.moveTo(p.x0, p.y0);
  ctx.lineTo(p.x0, p.y1);
  ctx.lineTo(p.x1, p.y1);
  ctx.moveTo(p.x0, base);
  ctx.lineTo(p.x1, base);
  ctx.stroke();
  const mono = (px: number) => `${px}px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
  // E's ticks, up from its axis, as on log paper, each power of ten longer and numbered under it, with a faint line
  // up the whole plot from it, and ticks across the baseline too, so a peak's E can be read off either; the ticks'
  // numbers smaller than the axes' titles
  ctx.font = mono(3.8);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let d = Math.floor(lnE0 / Math.LN10); d <= Math.ceil(lnE1 / Math.LN10); d++)
    for (let m = 1; m <= 9; m++) {
      const e = m * 10 ** d;
      const l = Math.log(e);
      if (l < lnE0 || l > lnE1) continue;
      const tick = m === 1 ? 3.5 : m === 5 ? 2.2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(X(l), p.y1);
      ctx.lineTo(X(l), p.y1 - tick);
      ctx.moveTo(X(l), base - tick / 2);
      ctx.lineTo(X(l), base + tick / 2);
      ctx.stroke();
      if (m === 1) {
        ctx.save();
        ctx.strokeStyle = green(0.22);
        ctx.shadowBlur = 0;
        ctx.lineWidth = 0.4;
        ctx.setLineDash([1, 1]);
        ctx.beginPath();
        ctx.moveTo(X(l), p.y0);
        ctx.lineTo(X(l), p.y1);
        ctx.stroke();
        ctx.restore();
        ctx.fillText(String(+e.toPrecision(1)), X(l), p.y1 + 1.2);
      }
    }
  ctx.font = mono(5);
  ctx.textAlign = 'right';
  ctx.fillText('E (uB)', p.x1, p.y1 + 1.5);
  ctx.textAlign = 'left';
  ctx.fillText(`f (${unit.name})`, s.x0 + 2, s.y0 + 1.5);
  ctx.font = mono(3.5);
  // f's ticks, the same both ways from the baseline, numbered at the powers of ten that have room
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('0', p.x0 - 2.5, base);
  if (top > 0) {
    const floor = top / 10 ** SPECTROSCOPE.decades;
    let last = 0;
    for (let d = Math.floor(Math.log10(floor / perS)); d <= Math.ceil(Math.log10(top / perS)); d++)
      for (let m = 1; m <= 9; m++) {
        const f = m * 10 ** d * perS;
        if (f < floor || f > top) continue;
        const h = spectroscopeY(f, top) * half;
        const tick = m === 1 ? 2 : 1;
        ctx.beginPath();
        for (const y of [base - h, base + h]) {
          ctx.moveTo(p.x0 - tick, y);
          ctx.lineTo(p.x0, y);
        }
        ctx.stroke();
        if (m === 1 && h >= 3 && h - last >= 3.8) {
          last = h;
          ctx.fillText(fLabel(d - unit.exp), p.x0 - 2.5, base - h);
          ctx.fillText(fLabel(d - unit.exp), p.x0 - 2.5, base + h);
        }
      }
  }
  // the curve, glowing, over a faint fill back to the baseline
  ctx.beginPath();
  ctx.moveTo(p.x0, base);
  lines.forEach((l, i) => ctx.lineTo(p.x0 + i / ppu, Y(spectroscopeY(l.up, top) - spectroscopeY(l.down, top))));
  ctx.lineTo(p.x1, base);
  ctx.fillStyle = green(0.12);
  ctx.fill();
  ctx.strokeStyle = ctx.shadowColor = green(0.95);
  ctx.lineWidth = 0.5;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
  for (let y = s.y0; y < s.y1; y += 1.5) ctx.fillRect(s.x0, y, s.x1 - s.x0, 0.6);
  sc.tex.needsUpdate = true;
}

/**
 * Text on a seven-segment display, right-aligned in `cells` digit cells ending at x, with its digits' tops at y:
 * lit segments glow, and unlit ones show faintly, as on a real display. Shows digits, '-', and the letters of "OUEr";
 * a '.' lights the decimal point after the digit before it.
 */
function drawSevenSeg(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, cells: number, color: string, ghost: string, ppu: number): void {
  const W = 7;
  const H = 13;
  const PITCH = 11;
  const SEG = [
    [0, 0, W, 0], [W, 0, W, H / 2], [W, H / 2, W, H], [0, H, W, H], [0, H / 2, 0, H], [0, 0, 0, H / 2], [0, H / 2, W, H / 2],
  ];
  const LIT: Record<string, string> = {
    '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc',
    '8': 'abcdefg', '9': 'abcdfg', '-': 'g', O: 'abcdef', U: 'bcdef', E: 'adefg', r: 'eg', ' ': '',
  };
  // each cell is a character and whether the decimal point after it is lit
  const parsed: { ch: string; dp: boolean }[] = [];
  for (const ch of text) {
    if (ch === '.' && parsed.length) parsed[parsed.length - 1].dp = true;
    else parsed.push({ ch, dp: false });
  }
  while (parsed.length < cells) parsed.unshift({ ch: ' ', dp: false });
  const shown = parsed.slice(-cells);
  ctx.lineCap = 'butt';
  ctx.lineWidth = 1.7;
  for (let i = 0; i < cells; i++) {
    const { ch, dp } = shown[i];
    const lit = LIT[ch] ?? '';
    const left = x - (cells - i) * PITCH + (PITCH - W) / 2;
    // the decimal point, at the foot of the gap after the digit
    ctx.fillStyle = dp ? color : ghost;
    ctx.shadowColor = dp ? color : 'transparent';
    ctx.shadowBlur = dp ? 3 * ppu : 0;
    ctx.beginPath();
    ctx.arc(left + W + 1.6, y + H, 1.7 * 0.6, 0, Math.PI * 2);
    ctx.fill();
    for (let k = 0; k < 7; k++) {
      const on = lit.includes('abcdefg'[k]);
      const [ax, ay, bx, by] = SEG[k];
      const sl = (yy: number) => (H - yy) * 0.12;
      const gx = ax === bx ? 0 : 1.1;
      const gy = ay === by ? 0 : 1.1;
      ctx.strokeStyle = on ? color : ghost;
      ctx.shadowColor = on ? color : 'transparent';
      ctx.shadowBlur = on ? 3 * ppu : 0;
      ctx.beginPath();
      ctx.moveTo(left + ax + gx + sl(ay + gy), y + ay + gy);
      ctx.lineTo(left + bx - gx + sl(by - gy), y + by - gy);
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;
}

/* ---------------- glow ---------------- */

const glowTextures = new Map<number, THREE.Texture>();

/** A white disc fading out as glowFalloff does at this sharpness, to tint and add on top of everything. */
function glowTexture(sharpness: number): THREE.Texture {
  let t = glowTextures.get(sharpness);
  if (!t) {
    const N = 128;
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(N, N);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const r = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2);
        const i = 4 * (y * N + x);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(255 * glowFalloff(r, sharpness));
      }
    ctx.putImageData(img, 0, 0);
    t = new THREE.CanvasTexture(c);
    glowTextures.set(sharpness, t);
  }
  return t;
}

/* ---------------- flasks ---------------- */

/** The flask's glass and inside, turned about its axis, mouth at the origin. */
const FLASK_PROFILE = FLASK_OUTLINE.filter((p) => p.x >= 0 && !(p.x === 11 && p.y === 0) && p.y > 0)
  .map((p) => new THREE.Vector2(p.x, -p.y))
  .sort((a, b) => a.y - b.y);
/**
 * How far up from its floor a flask's glass is drawn as lying on what it stands on (see makeGlass): its heel curves
 * into its floor, all but flat for the last of it, so that fought what it stands on as the floor did.
 */
const FLASK_HEEL = 1;
const flaskGlassGeom = floorFirst(
  new THREE.LatheGeometry([new THREE.Vector2(0, -FLASK_H), ...FLASK_PROFILE, new THREE.Vector2(11, 0), new THREE.Vector2(12.5, 0.5)], 48),
  -FLASK_H,
  FLASK_HEEL,
);
/**
 * A flask's glass: its walls, and its floor, which lies right on whatever it stands on (see makeGlass), with its fluid
 * held off it (see FLASK_FLUID).
 */
const flaskGlassMats = [glassMat, baseGlassMat];
/**
 * The flask's fluid's solid: a hair inside the glass, so the two don't fight over the same pixels, standing `floor`
 * off the glass's floor, and so clear of what it stands on (a sink counter's drain grate is GRATE_LIFT over the counter);
 * and how thin a film of it is drawn at least, over that floor, so a trace in a flask shows, however little, rather
 * than being cut off below the solid.
 */
const FLASK_FLUID = { floor: 0.6, film: 0.15 };
/**
 * How far over a sink counter's top its drain grate is drawn: clear of the top, so the two don't fight over the same
 * pixels, but under a sheet of test paper or bond paper lying on the counter (TEST_PAPER.thick), which it would hide.
 */
const GRATE_LIFT = 0.2;
const flaskFluidGeom = new THREE.LatheGeometry(
  [
    new THREE.Vector2(0, -FLASK_H + FLASK_FLUID.floor),
    ...FLASK_PROFILE.map((p) => new THREE.Vector2(p.x * 0.95, Math.max(p.y, -FLASK_H + FLASK_FLUID.floor))),
    new THREE.Vector2(10.4, -0.4),
    new THREE.Vector2(0, -0.4),
  ],
  48,
);

class FlaskView {
  readonly root = new THREE.Group();
  private tilt = new THREE.Group();
  private fluid: FluidMesh;
  private label: Label;
  private flash: THREE.Mesh;

  constructor(
    readonly f: Flask,
    scene: THREE.Object3D,
    pickables: Map<THREE.Object3D, Pick>,
  ) {
    const glass = new THREE.Mesh(flaskGlassGeom, flaskGlassMats);
    this.tilt.add(glass, new THREE.LineSegments(new THREE.EdgesGeometry(flaskGlassGeom, 25), edgeMat));
    this.flash = flashOver(glass)!;
    this.fluid = new FluidMesh([flaskFluidGeom], this.tilt);
    this.root.add(this.tilt);
    this.label = new Label(this.root, new THREE.Vector3(0, NOTE_Y, 0));
    scene.add(this.root);
    pickables.set(glass, { kind: 'flask', f });
    splitGlass(glass, pickables);
  }

  /**
   * Draw it as it is now, flashing if it's in `targets` (see Frame.guides), and if she's juggling it (see Frame.toss),
   * off where the toss has it, leaning, its fluid going up and down with it.
   */
  update(targets: ReadonlySet<Vessel>, toss: Frame['toss'] = null): void {
    const { f } = this;
    const t = toss ?? { x: 0, y: 0, z: 0, roll: 0 };
    this.flash.visible = targets.has(f);
    this.root.position.set(f.pose.x + t.x, f.pose.y + t.y, f.pose.z + t.z);
    this.root.rotation.y = f.pose.yaw;
    this.tilt.rotation.z = -f.tilt - t.roll;
    // upright, a trace is drawn as a film at least FLASK_FLUID.film deep over the solid's floor (tipped, the level is
    // well above its lowest corner as soon as there's anything in it)
    const level = fillLevel(f.tilt, volume(f) / f.cap);
    const film = f.tilt === 0 ? -FLASK_H + FLASK_FLUID.floor + FLASK_FLUID.film : -Infinity;
    this.fluid.update(f, f.pose.y + t.y + Math.max(level, film));
    this.label.set(f.label);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.fluid.dispose();
  }
}

/* ---------------- a smashed flask ---------------- */

/** How many pixels of a wreck's picture (see WreckView) there are to a world unit. */
const WRECK_PPU = 3;

/**
 * What's left of a flask that smashed (see Frame.wrecks): a picture lying flat, WRECK.r either way from its middle,
 * just over the floor or counter top it fell on, turned as it fell, fading out as it goes. It's painted once, as it's
 * first seen (see paintWreck), and casts no shadow; it isn't hit, so the crosshair goes through it.
 */
class WreckView {
  private mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

  constructor(scene: THREE.Object3D, fluid: Fluid, seed: number) {
    const side = 2 * WRECK.r;
    const tex = new THREE.CanvasTexture(paintWreck(fluid, seeded(seed)));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    // (drawn after what it lies on, without writing depth, pulled toward the eye a hair so it never fights the floor's
    // or a counter's pixels, or a sink counter's grate's)
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(side, side).rotateX(-Math.PI / 2), mat);
    this.mesh.castShadow = this.mesh.receiveShadow = false;
    scene.add(this.mesh);
  }

  update(at: Vec3, yaw: number, fade: number): void {
    this.mesh.position.set(at.x, at.y + 0.5, at.z);
    this.mesh.rotation.y = yaw;
    this.mesh.material.opacity = Math.max(0, Math.min(1, fade));
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
  }
}

/**
 * A wreck's picture (see WreckView), seen from above, in world units from its middle: a pool of what the flask held,
 * an irregular rounded blob with a couple of splashes beside it, as big as there was of it, in the fluid's own color
 * as the lab draws it, see-through as it is (with a pale rim and a sheen whatever its color, so a clear one still
 * reads as a wet patch); and in it the flask on its side, its own silhouette (see FLASK_OUTLINE) broken in four (the
 * neck and rim, the two halves of its shoulders, its base), a little apart and turned, and a scatter of small shards,
 * pale see-through glass with brighter edges.
 */
function paintWreck(fluid: Fluid, rand: () => number): HTMLCanvasElement {
  const R = WRECK.r;
  const px = Math.ceil(2 * R * WRECK_PPU);
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const ctx = c.getContext('2d')!;
  ctx.setTransform(WRECK_PPU, 0, 0, WRECK_PPU, px / 2, px / 2);
  const between = (a: number, b: number) => a + (b - a) * rand();

  // the pool, as big as there was of it, and a splash or two beside it
  const rgb = fluidRGB(fluid);
  if (rgb) {
    const alpha = fluidAlpha(fluid);
    const size = Math.sqrt(Math.min(1, volume(fluid) / CAP));
    const r0 = R * (0.35 + 0.37 * size);
    const waves = [2, 3, 5].map((k) => ({ k, a: between(0.04, 0.1), ph: between(0, 2 * Math.PI) }));
    const blob = (cx: number, cy: number, r: number, wobble: number) => {
      const n = 48;
      const pts = Array.from({ length: n }, (_, i) => {
        const th = (2 * Math.PI * i) / n;
        const k = 1 + wobble * waves.reduce((t, w) => t + w.a * Math.sin(w.k * th + w.ph), 0);
        return [cx + r * k * Math.cos(th), cy + r * k * Math.sin(th)];
      });
      ctx.beginPath();
      // through the middles of the points, curving round each, so it's smooth
      const mid = (i: number) => pts[i % n].map((v, j) => (v + pts[(i + 1) % n][j]) / 2);
      ctx.moveTo(...(mid(0) as [number, number]));
      for (let i = 1; i <= n; i++) ctx.quadraticCurveTo(pts[i % n][0], pts[i % n][1], ...(mid(i) as [number, number]));
      ctx.closePath();
    };
    const splashes = Array.from({ length: 2 + Math.floor(rand() * 2) }, () => {
      const th = between(0, 2 * Math.PI);
      const d = r0 * between(1.12, 1.3);
      return { x: d * Math.cos(th), y: d * Math.sin(th), r: r0 * between(0.08, 0.16) };
    });
    const shapes = [{ x: 0, y: 0, r: r0, w: 1 }, ...splashes.map((s) => ({ ...s, w: 0.6 }))];
    // (a little darker than the fluid in glass: the picture isn't lit, and what it lies on is)
    const [r, g, b] = rgb.map((v) => Math.round(0.8 * v));
    for (const s of shapes) {
      // the floor darkened where it's wet, most where the fluid's clear, and the fluid over it, as see-through as it is
      blob(s.x, s.y, s.r, s.w);
      ctx.fillStyle = `rgba(10, 14, 14, ${0.22 * (1 - alpha) + 0.05})`;
      ctx.fill();
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.2 + 0.52 * alpha})`;
      ctx.fill();
      // its pale rim
      ctx.strokeStyle = 'rgba(232, 240, 240, 0.4)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    // and a sheen, off to one side
    blob(0, 0, r0, 1);
    ctx.save();
    ctx.clip();
    const sheen = ctx.createRadialGradient(-0.35 * r0, -0.3 * r0, 0, -0.35 * r0, -0.3 * r0, 0.6 * r0);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(-R, -R, 2 * R, 2 * R);
    ctx.restore();
  }

  // the flask on its side, mouth to the left, its middle about the pool's: x along it from its mouth, y across it
  const outline = (): void => {
    ctx.beginPath();
    FLASK_OUTLINE.forEach((p, i) => (i ? ctx.lineTo(p.y - FLASK_H / 2, p.x) : ctx.moveTo(p.y - FLASK_H / 2, p.x)));
    ctx.closePath();
  };
  // where it broke: three cracks across it, and one along its shoulders, each jagged, the pieces either side of one
  // sharing it
  const across = (d: number) => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= 10; i++) pts.push([d - FLASK_H / 2 + between(-4, 4), 6.8 * (i - 5)]);
    return pts;
  };
  const cuts = [across(24), across(47)];
  const along = [0, 1, 2, 3, 4].map((i): [number, number] => [
    cuts[0][5][0] + ((cuts[1][5][0] - cuts[0][5][0]) * i) / 4, i === 0 || i === 4 ? 0 : between(-3.5, 3.5),
  ]);
  const far = FLASK_H;
  const pieces: [number, number][][] = [
    // the neck and rim
    [[-far, -34], ...cuts[0], [-far, 34]],
    // the shoulders' two halves
    [...cuts[0].slice(0, 6), ...along.slice(1), ...cuts[1].slice(0, 5).reverse()],
    [...cuts[0].slice(5), ...cuts[1].slice(5).reverse(), ...along.slice(1, 4).reverse()],
    // the base
    [...cuts[1], [far, 34], [far, -34]],
  ];
  const spread = [
    [-6, 1, -0.15],
    [0, -4, 0.07],
    [1.5, 4, -0.06],
    [5, 0, 0.18],
  ];
  pieces.forEach((region, i) => {
    const [dx, dy, rot] = spread[i];
    ctx.save();
    ctx.translate(dx + between(-1.5, 1.5), dy + between(-1.5, 1.5));
    ctx.rotate(rot * between(0.6, 1.4));
    ctx.beginPath();
    region.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip();
    // pale see-through glass, a little darker where it lies thick, with a bright edge, and its lip at the mouth
    outline();
    ctx.fillStyle = 'rgba(214, 232, 238, 0.32)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(236, 248, 252, 0.85)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(236, 248, 252, 0.3)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(-FLASK_H / 2 + 22, 3);
    ctx.lineTo(FLASK_H / 2 - 8, 15);
    ctx.stroke();
    ctx.fillStyle = 'rgba(236, 248, 252, 0.7)';
    ctx.fillRect(-FLASK_H / 2 - 1.2, -12.5, 2.4, 25);
    // the broken edge, bright, where it crosses the glass
    outline();
    ctx.clip();
    ctx.beginPath();
    region.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(245, 252, 255, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  });

  // and the shards, scattered round it
  for (let i = 0; i < 14; i++) {
    const th = between(0, 2 * Math.PI);
    const d = between(20, R * 0.8);
    const x = d * Math.cos(th);
    const y = d * Math.sin(th);
    const s = between(1.5, 4.5);
    const a = between(0, 2 * Math.PI);
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const ak = a + (2 * Math.PI * k) / 3 + between(-0.5, 0.5);
      const sk = s * between(0.6, 1.3);
      const p: [number, number] = [x + sk * Math.cos(ak), y + sk * Math.sin(ak)];
      if (k) ctx.lineTo(...p);
      else ctx.moveTo(...p);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(214, 232, 238, 0.35)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(240, 250, 255, 0.85)';
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  return c;
}

/* ---------------- tools ---------------- */

/** The heater's wire as its dial turns up, at even steps from 0 to 1: copper, then glowing red, orange, yellow, white. */
const WIRE_RAMP: readonly (readonly number[])[] = [[184, 115, 51], [196, 62, 38], [255, 96, 30], [255, 192, 84], [255, 250, 236]];

/** The heater's wire's color at dial setting d (see WIRE_RAMP), 0–255 per channel. */
function wireColor(d: number): number[] {
  const x = Math.max(0, Math.min(1, d)) * (WIRE_RAMP.length - 1);
  const i = Math.min(WIRE_RAMP.length - 2, Math.floor(x));
  return WIRE_RAMP[i].map((c, k) => c + (WIRE_RAMP[i + 1][k] - c) * (x - i));
}

const setRGB = (c: THREE.Color, rgb: readonly number[]) => c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);

/**
 * Make a material as see-through as fluid f looks (see fluidAlpha: the solvent thins it), turning it transparent only
 * while it needs to be, since that rebuilds its shader. It's marked as that fluid's, for the shadow lamp (see shade).
 */
function fluidOpacity(mat: THREE.Material, f: Fluid): void {
  shade(mat, f);
  const a = fluidAlpha(f);
  mat.opacity = a;
  if (mat.transparent !== a < 1) {
    mat.transparent = a < 1;
    mat.depthWrite = a >= 1;
    mat.needsUpdate = true;
  }
}

/**
 * A tool, built from its flat outline with depth, in `art`. Every mesh of it can be hit, glass included, but not the
 * empty space around it.
 */
class ToolView {
  readonly root = new THREE.Group();
  /** Everything but the root's placement. */
  private body = new THREE.Group();
  private art = new THREE.Group();
  /**
   * Each tank's fluid, and how high it stands in the room; `fit`, if given, sizes the fluid's solid to that height
   * itself, so it has a top, rather than leaving it to be cut off open there.
   */
  private fluids: { fm: FluidMesh; level: (v: Vessel) => number; fit?: (v: Vessel) => void }[] = [];
  private levers = new Map<number, THREE.Group>();
  /** The stopcock drawn at each spout's tip, if one's fitted there (see Tool.cocks), and the one it was drawn for. */
  private cocks: ({ v: CockView; c: Cock } | null)[] = [];
  /** Each tank's glass's flash overlays (see flashOver). */
  private flashes: THREE.Mesh[][] = [];
  private dial?: THREE.Group;
  private lids: THREE.Mesh[] = [];
  private labels: Label[] = [];
  private note: Label;
  private screen?: Screen;
  /** The station's screen showing how long it's been delivering steadily. */
  /** The supply station's diverter's LCD (see drawDiverter). */
  private diverter?: Screen;
  /** The supply station's purity needle's dial (see drawNeedle). */
  private needle?: Screen;
  /** What's running down an inline instrument's tube, shown as a thin thread of its color. */
  private thread?: { m: THREE.Mesh; mat: THREE.MeshBasicMaterial };
  private helix?: { geom: THREE.TubeGeometry; colors: THREE.BufferAttribute; k: number }[];
  private films: THREE.Mesh[] = [];
  private filmMats: THREE.MeshBasicMaterial[] = [];
  private cells: { m: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
  private wire?: THREE.MeshStandardMaterial;
  /** The floats in the swell bulbs' necks, and how high each rides, in the tool's own frame, for what its tank holds. */
  private floats: { m: THREE.Mesh; at: (v: Vessel) => number }[] = [];
  /**
   * A thermometer's column of spirit, what's drawn of it only while it's whole (its rod below where it snaps, its bulb
   * and its column), and the jagged end it's left with once it's shattered (see buildThermometer).
   */
  private spirit?: { column: THREE.Mesh; whole: THREE.Group; stump: THREE.Group };
  /**
   * The shadow lamp's pane and its button's cap, which glow while it's lit, the cap pushed in (see buildLamp); and
   * its screen's picture of what it's fluorescing, with the glow it was last drawn from (see Tool.glowed).
   */
  private lamp?: {
    pane: THREE.MeshStandardMaterial; cap: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; out: number;
    tex: THREE.DataTexture; screen: THREE.MeshStandardMaterial; drawn: number;
  };
  /** The supply station's gauge's segments, bottom up. */
  private segments: THREE.MeshStandardMaterial[] = [];
  /**
   * What of the station stays on the wall through a changeover (see CHANGEOVER), while its block, `art`, slides back:
   * the door that comes down over the hole, how far it travels, and the warning lamp above it with its glow.
   */
  private changeover?: { door: THREE.Group; travel: number; lamp: THREE.MeshStandardMaterial; glow: THREE.Sprite };
  /** The station's reservoir's name printed on its plate: where, for which supply it was last printed, and the print. */
  private plate?: { at: [number, number, number]; supply: Supply | null; label: THREE.Mesh | null };

  constructor(
    readonly t: Tool,
    scene: THREE.Object3D,
    private pickables: Map<THREE.Object3D, Pick>,
  ) {
    const sh = t.shape;
    const { art } = this;
    const D = TOOL_DEPTH[t.kind];
    const pick = (m: THREE.Object3D, part: 'body' | 'tank' | 'valve' | 'spout' | 'button', k = 0) => pickables.set(m, { kind: 'tool', t, part, k });
    this.body.add(art);
    this.root.add(this.body);

    // drain pipes and spouts, from the bottom of the tanks (and their sumps); the pipe that runs to a spout alone is
    // part of that spout, as a faucet's is, so the crosshair on it is on the spout (and pulls its hose out)
    // all of it at the depth of the tool's plumbing: its middle, or for a tool that drains at its front, there (see
    // plumbZ)
    const pz = plumbZ(t);
    const outlet = (k: number, pts: number[][]) => pipes(art, pts, 2, pz).forEach((m) => pick(m, 'spout', k));
    const TH = sh.tankH ?? TANK_H;
    const floor = TH + (sh.sump?.h ?? 0);
    if (sh.wall) this.buildStation(pick);
    else if (t.kind === 'exchanger')
      sh.tanks.forEach((tk, k) => {
        pipes(art, [[tankX(tk), floor], [tankX(tk), HELIX.y - HELIX.r]], 2, pz);
        outlet(k, [[sh.spouts[k], HELIX.y + HELIX.r], [sh.spouts[k], sh.spoutY - 4]]);
      });
    else if (t.kind === 'separator') {
      // the manifold: the pipe from the tank runs down to a peak midway between the spouts, and from there an arm
      // slopes down to each, the one for what has a black atom in a dark gray, which is how its two sides are told apart
      const { top, slope, thick, deep, over } = SEP_ARMS;
      const [x0, x1] = sh.spouts;
      const peak = (x0 + x1) / 2;
      const mid = top + thick / 2;
      pipes(art, [[peak, floor], [peak, mid]], 2, pz);
      [x0, x1].forEach((x, k) => {
        const reach = Math.abs(x - peak) + over;
        const dir = Math.sign(x - peak);
        // (its middle, half its reach out from the peak and as far down as its slope takes it by there)
        const [cx, cy, len] = [peak + (dir * reach) / 2, mid + (reach / 2) * Math.tan(slope), reach / Math.cos(slope) + thick / 2];
        const arm = block(art, k ? blackSideMat : panelMat, cx - len / 2, cx + len / 2, cy - thick / 2, cy + thick / 2, pz - deep / 2, pz + deep / 2, 2);
        arm.rotation.z = -dir * slope;
        outlet(k, [[x, mid + Math.abs(x - peak) * Math.tan(slope)], [x, sh.spoutY - 4]]);
      });
    } else if (t.kind === 'splitter') {
      // far enough under its selector to clear its handwheel
      const fork = sh.valves![0].y + VALVE_WHEEL.r + 4;
      pipes(art, [[0, TH], [0, fork]]);
      sh.spouts.forEach((x, k) => outlet(k, [[0, fork], [x, fork + 16], [x, sh.spoutY - 4]]));
    } else if (t.kind === 'multiplexer') {
      // the splitter's fork upside down: each funnel's stem in to where they join, over its selector
      const join = sh.valves![0].y - VALVE_WHEEL.r - 4;
      for (const tk of sh.tanks) pipes(art, [[tankX(tk), TH], [tankX(tk), join - 16], [0, join]]);
      outlet(0, [[0, join], [0, sh.spoutY - 4]]);
    } else if (t.kind === 'sorter') {
      const x = tankX(sh.tanks[0]);
      pipes(art, [[x, TH], [x, chuteY(x)]]);
      sh.spouts.forEach((x, k) => outlet(k, [[x, k < sh.spouts.length - 1 ? chuteY(x) + 8 : SORTER_CHUTE.y1], [x, sh.spoutY - 4]]));
    } else if (t.kind === 'heater') {
      // the funnel's stem down into the tube, and a pipe from the tube down through each tap, and from its last
      // stretch down into the last spout
      const { y, r } = HEATER_TUBE;
      pipes(art, [[tankX(sh.tanks[0]), TH], [tankX(sh.tanks[0]), y - r + 1]]);
      sh.spouts.forEach((x, k) => outlet(k, [[x, y + r - 1], [x, sh.spoutY - 4]]));
    } else if (INLINE_TOOLS.includes(t.kind)) {
      // straight down from the tube to its spout, with a branch into the cabinet, if it has one
      const { body: b, inY } = INSTRUMENT;
      outlet(0, [[0, TH], [0, sh.spoutY - 4]]);
      if (t.kind !== 'meter') pipes(art, [[0, inY], [b.x0, inY]], 1.3);
    } else if (sh.neck) {
      // from under each bulb, out to its spout, under its inlet
      sh.neck.bodies.forEach((bx, k) => outlet(k, [[bx, floor], [bx, floor + 4], [sh.spouts[k], floor + 4], [sh.spouts[k], sh.spoutY - 4]]));
    }
    else if (t.kind === 'strip') this.buildStrip();
    else if (t.kind === 'shadowlamp') this.buildLamp(pick);
    else if (isBlotter(t.kind)) this.buildBlotter();
    else if (isThermometer(t.kind)) this.buildThermometer(t.kind);
    else if (t.kind === 'column') {
      this.buildColumn();
      // the funnel's stem down into the tube, and from the tube's foot down through the tap to the spout
      pipes(art, [[0, TH], [0, COLUMN.tube.y0]]);
      outlet(0, [[0, COLUMN.tube.y1], [0, sh.spoutY - 4]]);
    }
    else outlet(0, [[0, floor], [0, sh.spoutY - 4]]);
    sh.spouts.forEach((x, k) => pick(block(art, pipeMat, x - 4, x + 4, sh.spoutY - 6, sh.spoutY, pz - 4, pz + 4), 'spout', k));

    // tanks, with their fluid (the station's are built in buildStation)
    if (!sh.wall) t.tanks.forEach((_, k) => {
      const built = art.children.length;
      const r = tankRect(t, k);
      const o = openingOf(t, k);
      const d = D.tank;
      const w = r.x1 - r.x0;
      const cx = (r.x0 + r.x1) / 2;
      let geoms: THREE.BufferGeometry[];
      const share = (v: Vessel) => Math.min(1, volume(v) / v.cap);
      // the fluid settles into the tank as it's drawn (see tankPieces), from its bottom up
      const pieces = tankPieces(sh, k, d);
      const bottom = r.y1 + (sh.cup || sh.funnel ? 0 : (sh.sump?.h ?? 0));
      const level = (v: Vessel) => onTool(t, 0, bottom - levelIn(pieces, share(v))).y;
      if (sh.neck) geoms = this.buildBulb(k, bottom, pieces, share);
      else if (sh.cup) {
        openBox(art, r.x0, r.x1, r.y0, r.y1, d);
        glassFrom(art, frustum(cx, o.y, r.y0, 2 * sh.cup.w, 2 * sh.cup.w, w, d, true));
        geoms = [
          new THREE.BoxGeometry(w - 1, r.y1 - r.y0, d - 1).translate(cx, -(r.y0 + r.y1) / 2, 0),
          frustum(cx, o.y, r.y0, 2 * sh.cup.w - 1, 2 * sh.cup.w - 1, w - 1, d - 1, false),
        ];
        if (t.kind === 'pipette') this.graduations(r, o, sh.cup, d, pieces);
      } else if (sh.funnel) {
        glassFrom(art, frustum(cx, r.y0, r.y1, w, d, FUNNEL_TIP, FUNNEL_TIP, true));
        geoms = [frustum(cx, r.y0 + 0.5, r.y1 - 0.5, w - 1.5, d - 1.5, FUNNEL_TIP - 1, FUNNEL_TIP - 1, false)];
      } else if (sh.round) {
        // an upright glass cylinder with a thin metal rim, over a round sump, or a shallow hopper leaning to its front
        const rr = w / 2;
        const mid = -(r.y0 + r.y1) / 2;
        const sump = sh.sump;
        glassFrom(art, new THREE.CylinderGeometry(rr, rr, r.y1 - r.y0, 48, 1, true).translate(cx, mid, 0));
        if (!sh.front) art.add(new THREE.Mesh(new THREE.CircleGeometry(rr, 48).rotateX(Math.PI / 2).translate(cx, -r.y1, 0), floorGlassMat));
        geoms = [new THREE.CylinderGeometry(rr - 0.5, rr - 0.5, r.y1 - r.y0 - 0.5, 48).translate(cx, mid - 0.25, 0)];
        const rim = new THREE.Mesh(new THREE.TorusGeometry(rr + 0.6, 0.8, 6, 48).rotateX(Math.PI / 2).translate(cx, 0, 0), pipeMat);
        art.add(rim);
        if (sump) {
          const sm = -(r.y1 + sump.h / 2);
          const segs = sh.front ? 64 : 24;
          const [ya, yb] = [r.y1, r.y1 + sump.h];
          // leaned so its tip's middle is at the plumbing's depth, its front running straight down the tank's
          const glass = new THREE.CylinderGeometry(sump.w / 2, SUMP_TIP / 2, sump.h, segs, 1, true).translate(cx, sm, 0);
          const fluid = new THREE.CylinderGeometry(sump.w / 2 - 0.5, SUMP_TIP / 2 - 0.3, sump.h - 0.3, segs).translate(cx, sm, 0);
          glassFrom(art, sh.front ? lean(glass, ya, yb, pz) : glass);
          geoms.push(sh.front ? lean(fluid, ya, yb, pz) : fluid);
        }
        if (t.kind === 'tank') this.tankLines(r, bottom, d, pieces, rr);
      } else {
        openBox(art, r.x0, r.x1, r.y0, r.y1, d, !sh.front);
        // a thin metal rim
        const rw = 1.2;
        for (const [x0, x1, z0, z1] of [
          [r.x0 - rw, r.x0, -d / 2 - rw, d / 2 + rw], [r.x1, r.x1 + rw, -d / 2 - rw, d / 2 + rw],
          [r.x0, r.x1, -d / 2 - rw, -d / 2], [r.x0, r.x1, d / 2, d / 2 + rw],
        ])
          block(art, pipeMat, x0, x1, -0.6, 0.6, z0, z1).castShadow = false;
        geoms = [new THREE.BoxGeometry(w - 1, r.y1 - r.y0 - 0.5, d - 1).translate(cx, -(r.y0 + r.y1) / 2 - 0.25, 0)];
        const sump = sh.sump;
        if (sump) {
          // a narrow point under the middle of the floor, which fills first; or a shallow hopper under all of it,
          // leaned forward so its tip is at the middle of its front edge, its front straight down the tank's
          const sd = sh.front ? d : Math.min(d, sump.w);
          const [ya, yb] = [r.y1, r.y1 + sump.h];
          const glass = frustum(cx, ya, yb, sump.w, sd, SUMP_TIP, SUMP_TIP, true);
          const fluid = frustum(cx, ya - 0.5, yb - 0.3, sump.w - 1, sd - 1, SUMP_TIP - 0.6, SUMP_TIP - 0.6, false);
          glassFrom(art, sh.front ? lean(glass, ya, yb, pz) : glass);
          geoms.push(sh.front ? lean(fluid, ya, yb, pz) : fluid);
          if (t.kind === 'tank') this.tankLines(r, bottom, d, pieces);
        }
      }
      const fm = new FluidMesh(geoms, art);
      // its glass and rim are the tank too, as much as its fluid, so an empty one can be looked at as one
      for (const m of art.children.slice(built)) if (m instanceof THREE.Mesh) pick(m, 'tank', k);
      this.fluids.push({ fm, level });
      // a lid, while nothing may get in
      const lid = block(art, pipeMat, r.x0 - 4, r.x1 + 4, -5, 0, -d / 2 - 3, d / 2 + 3);
      lid.visible = false;
      this.lids.push(lid);
      this.labels.push(new Label(art, v3(tankX(sh.tanks[k]), tankNoteY(t, k))));
      this.flashFrom(art, built, k);
    });
    if (sh.label) {
      const s = textSprite(sh.label);
      s.position.copy(v3(0, -21 + (11 * (sh.label.length - 1)) / 2 - 4));
      art.add(s);
    }
    if (t.tanks.length > 1 && !sh.wall)
      sh.tanks.forEach((tk, k) => {
        const s = textSprite([tk.name], '#e6ece8');
        s.scale.multiplyScalar(0.9);
        s.position.copy(v3(sh.neck ? sh.neck.bodies[k] : tankX(tk), 14, D.tank / 2 + 1));
        art.add(s);
      });
    // a note about the whole tool, centered over it, above its tanks' labels
    const b = sh.box;
    this.note = new Label(art, v3((b.x0 + b.x1) / 2, b.y0 - 8 - (t.tanks.length > 1 ? 13 : 0)));

    if (t.kind === 'exchanger') this.buildHelix();
    if (t.kind === 'sorter') this.buildChute();
    if (INLINE_TOOLS.includes(t.kind)) {
      if (t.kind === 'meter') this.buildMeter();
      else this.buildInstrument();
      this.buildThread(TH);
    }
    if (t.kind === 'heater') this.buildHeater();
    if (t.kind === 'dilatometer') this.buildBulbs();

    // its built-in valves: a handwheel on the pipe, facing the front, on a short hub out from the pipe; or a dial
    t.valves.forEach((_, k) => {
        const vc = valveLocal(t, k);
      if (k === sh.dial) {
        this.dial = this.buildDial(vc, dialZ(t));
        art.traverse((m) => m.parent === this.dial && pick(m, 'valve', k));
        return;
      }
      const back = valveZ(t) - VALVE_WHEEL.thick / 2;
      const hub = rod(art, darkMat, v3(vc.x, vc.y, pz), v3(vc.x, vc.y, back + 0.2), 2.2);
      pick(hub, 'valve', k);
      const pivot = handwheel(leverMat, wheelFaceMat, leverMat, t.kind === 'splitter' || t.kind === 'multiplexer');
      pivot.position.copy(v3(vc.x, vc.y, back));
      art.add(pivot);
      pivot.traverse((m) => m instanceof THREE.Mesh && pick(m, 'valve', k));
      this.levers.set(k, pivot);
    });

    // everything else that's drawn is the tool's body, to grab it by
    this.body.traverse((m) => {
      if (m instanceof THREE.Mesh && !pickables.has(m) && !m.userData.bent) pick(m, 'body');
    });
    splitGlass(this.body, pickables);
    scene.add(this.root);
  }

  /** Lay flash overlays (see flashOver) over the glass among `parent`'s children from `from` on, as tank k's. */
  private flashFrom(parent: THREE.Object3D, from: number, k: number): void {
    for (const o of parent.children.slice(from)) {
      const m = flashOver(o);
      if (m) (this.flashes[k] ??= []).push(m);
    }
  }

  /**
   * Ten marks up the left wall of a tank with a cup, at each tenth of its capacity as its fluid is shown (see levelIn):
   * printed flat on its square glass's front face, and up the cup on its front face as it leans forward.
   */
  private graduations(
    r: { x0: number; x1: number; y0: number; y1: number },
    o: { x0: number },
    cup: { w: number; h: number },
    d: number,
    pieces: Piece[],
  ): void {
    const tubeH = r.y1 - r.y0;
    // how far the cup's front face leans forward, from upright, and which way it faces
    const lean = Math.atan2(cup.w - d / 2, cup.h);
    const marks: THREE.BufferGeometry[] = [];
    for (let i = 1; i <= 10; i++) {
      const h = levelIn(pieces, i / 10);
      // up the cup, its walls lean out, and its front comes forward
      const f = Math.max(0, (h - tubeH) / cup.h);
      const x = r.x0 + f * (o.x0 - r.x0);
      const z = d / 2 + f * (cup.w - d / 2);
      const a = f > 0 ? lean : 0;
      const len = i % 5 === 0 ? 5 : 3;
      marks.push(
        new THREE.PlaneGeometry(len, 0.7)
          .rotateX(a)
          .translate(x + len / 2, -(r.y1 - h), z)
          // just off the glass, along the face's normal
          .translate(0, -MARK_LIFT * Math.sin(a), MARK_LIFT * Math.cos(a)),
      );
    }
    this.art.add(new THREE.Mesh(mergeGeometries(marks), markMat));
  }

  /** Ten thin, faint lines across the big tank's front, one at each tenth of its capacity as its fluid is shown, the last at the brim. */
  private tankLines(r: { x0: number; x1: number }, bottom: number, d: number, pieces: Piece[], round?: number): void {
    for (let i = 1; i <= 10; i++) {
      const y = bottom - levelIn(pieces, i / 10);
      if (round) {
        // a ring round a round tank
        const ring = new THREE.Mesh(new THREE.TorusGeometry(round + 0.3, 0.3, 4, 64).rotateX(Math.PI / 2), faintMat);
        ring.position.set((r.x0 + r.x1) / 2, -y, 0);
        this.art.add(ring);
        continue;
      }
      block(this.art, faintMat, r.x0, r.x1, y - 0.3, y + 0.3, d / 2, d / 2 + 0.2).castShadow = false;
    }
  }

  /** The exchanger's two hoses, wound around each other, glass so each stream shows going from inlet to outlet color. */
  private buildHelix(): void {
    const { x0, x1, y, r, halfTwists } = HELIX;
    this.helix = [0, 1].map((k) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= halfTwists * 16; i++) {
        const u = i / (halfTwists * 16);
        const th = Math.PI * halfTwists * u;
        const sg = k ? -1 : 1;
        // strand A enters at the left and B at the right
        const x = k ? x1 + (x0 - x1) * u : x0 + (x1 - x0) * u;
        pts.push(v3(x, y - sg * r * Math.cos(th), plumbZ(this.t) + sg * r * Math.sin(th)));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const glass = new THREE.TubeGeometry(curve, halfTwists * 16, 3.4, 8);
      this.art.add(new THREE.Mesh(glass, glassMat));
      const geom = new THREE.TubeGeometry(curve, halfTwists * 16, 2.1, 6);
      const colors = new THREE.BufferAttribute(new Float32Array(geom.attributes.position.count * 3), 3);
      geom.setAttribute('color', colors);
      const m = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ vertexColors: true }));
      m.visible = false;
      this.art.add(m);
      return { geom, colors, k };
    });
  }

  /** The size sorter's chute: a plain sloping floor with a hopper under each screen, and a film of what's sliding down it. */
  private buildChute(): void {
    const c = SORTER_CHUTE;
    const sp = this.t.shape.spouts;
    const len = Math.hypot(c.x1 - c.x0, c.y1 - c.y0);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(len, 3, 26), pipeMat);
    floor.position.copy(v3((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2 + 1.5));
    floor.rotation.z = -Math.atan2(c.y1 - c.y0, c.x1 - c.x0);
    floor.castShadow = true;
    this.art.add(floor);
    for (const side of [-1, 1]) {
      const wall = floor.clone();
      wall.scale.set(1, 3, 1 / 13);
      wall.position.z = side * 13;
      wall.position.y += 3;
      this.art.add(wall);
    }
    // the plain floor doesn't give away what the screens let through; hoppers hang under them
    for (const x of sp.slice(0, -1)) this.art.add(new THREE.Mesh(frustum(x, chuteY(x) + 3, chuteY(x) + 10, 24, 22, 6, 6, false), pipeMat));
    const stops = [tankX(this.t.shape.tanks[0]), ...sp.slice(0, -1), c.x1];
    for (let k = 0; k < sp.length; k++) {
      const a = stops[k];
      const b = stops[k + 1];
      const mat = new THREE.MeshBasicMaterial();
      const m = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(b - a, chuteY(b) - chuteY(a)), 1.2, 18), mat);
      m.position.copy(v3((a + b) / 2, (chuteY(a) + chuteY(b)) / 2 - 0.8));
      m.rotation.z = floor.rotation.z;
      m.visible = false;
      this.art.add(m);
      this.films.push(m);
      this.filmMats.push(mat);
    }
  }

  /** The spectroscope's cabinet, beside its tube, with an old green-on-black screen. */
  private buildInstrument(): void {
    const { body: b, screen: s } = INSTRUMENT;
    const D = TOOL_DEPTH[this.t.kind].body;
    block(this.art, panelMat, b.x0, b.x1, b.y0, b.y1, -D / 2, D / 2, 3);
    block(this.art, darkMat, s.x0 - 1.5, s.x1 + 1.5, s.y0 - 1.5, s.y1 + 1.5, D / 2, D / 2 + 0.6);
    this.screen = new Screen(this.art, s.x0, s.x1, s.y0, s.y1, D / 2 + 0.7, 5);
  }

  /** A thin thread down the middle of an inline instrument's tube, `h` tall, in the color of what's running through it. */
  private buildThread(h: number): void {
    const mat = new THREE.MeshBasicMaterial();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, h, 8).translate(0, -h / 2, 0), mat);
    m.visible = false;
    this.art.add(m);
    this.thread = { m, mat };
  }

  /**
   * A heater's tube: glass, with what's in each stretch of it lying along its floor (as deep as that stretch holds
   * when the funnel feeds it flat out), and the wire coiled down its middle, from copper to white-hot as the dial
   * turns up; and the box the dial sits on, with the wire's lead running down into the tube.
   */
  private buildHeater(): void {
    const { x0, x1, y, r } = HEATER_TUBE;
    const tube = new THREE.CapsuleGeometry(r, x1 - x0, 6, 18).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, -y, 0);
    this.art.add(new THREE.Mesh(tube, glassMat));
    const w = (x1 - x0) / HEATER_CELLS;
    for (let c = 0; c < HEATER_CELLS; c++) {
      // the ends run on into the tube's rounded caps
      const a = c === 0 ? x0 - r * 0.7 : x0 + c * w;
      const b = c === HEATER_CELLS - 1 ? x1 + r * 0.7 : x0 + (c + 1) * w;
      const mat = new THREE.MeshBasicMaterial();
      const m = new THREE.Mesh(new THREE.BoxGeometry(b - a + 0.2, 1, 1.5 * r).translate((a + b) / 2, 0.5, 0), mat);
      m.visible = false;
      this.art.add(m);
      this.cells.push({ m, mat });
    }
    const B = HEATER_BOX;
    block(this.art, panelMat, B.x0, B.x1, B.y0, B.y1, -12, 12, 2.5);
    // the wire, coiled along the tube and up into the box
    const lead = B.x0 + 32;
    const pts: THREE.Vector3[] = [];
    for (let x = x0; x <= lead; x += 0.75) {
      const ph = ((x - x0) / 5) * Math.PI;
      pts.push(v3(x, y + 2.6 * Math.sin(ph), 2.6 * Math.cos(ph)));
    }
    pts.push(v3(lead, y - 4), v3(lead, B.y1));
    this.wire = metal(new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.6 }));
    this.art.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length, 0.65, 5), this.wire));
  }

  /**
   * The shadow lamp (see LAMP): one long, low trough. At one end its enclosure, a closed box with a square pane in a
   * dark bezel in its face onto the channel, which its light leaves by, and on its front a round button in a dark
   * collar; from it the channel's two side walls, and its floor between them; and the end wall across their far ends,
   * with the screen set in its inner face, straight across from the pane: a square of green phosphor, dark where no
   * light falls on it and bright where it's fluorescing (see drawScreen). The pane glows lavender while it's lit, and the
   * button's cap with it, pushed in. None of it lights anything in the room.
   */
  private buildLamp(pick: (m: THREE.Object3D, part: 'button') => void): void {
    const { art } = this;
    const { h, sides, wall, floor, box, channel: ch, window: win } = LAMP;
    const out = ch.z + wall;
    // the enclosure, the two side walls from its face on, half as high (see LAMP.sides), and the end wall across
    // them, full height, from side to side: each a closed block, so the enclosure's and end wall's faces show above
    // the side walls
    block(art, panelMat, box.x0, box.x1, 0, h, -out, out, 1.5);
    block(art, panelMat, ch.x0, ch.x1, h - sides, h, ch.z, out);
    block(art, panelMat, ch.x0, ch.x1, h - sides, h, -out, -ch.z);
    block(art, panelMat, ch.x1, ch.x1 + wall, 0, h, -out, out);
    block(art, panelMat, ch.x0, ch.x1, h - floor, h, -ch.z, ch.z);
    // the pane in the enclosure's face: dark glass, glowing with the lamp's light while it's lit, in a dark bezel
    const glass = new THREE.MeshStandardMaterial({ color: 0x6f6a86, roughness: 0.25, metalness: 0, emissive: LAMP_GLOW, emissiveIntensity: 0 });
    const [y0, y1] = [win.y - win.r, win.y + win.r];
    block(art, glass, ch.x0, ch.x0 + 0.8, y0, y1, -win.r, win.r).castShadow = false;
    const lip = 3;
    for (const [py0, py1, z0, z1] of [[y0 - lip, y0, -win.r - lip, win.r + lip], [y0, y1, -win.r - lip, -win.r], [y0, y1, win.r, win.r + lip]])
      block(art, darkMat, ch.x0, ch.x0 + 1.5, py0, py1, z0, z1).castShadow = false;
    // the button on the enclosure's front: a round cap in a dark collar, of the pane's glass
    const bt = LAMP.button;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(bt.r + 2.5, bt.r + 3.5, 3, 24).rotateX(Math.PI / 2), darkMat);
    collar.position.set(bt.x, -bt.y, out + 1.5);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(bt.r, bt.r, 6, 24).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x6f6a86, roughness: 0.35, metalness: 0, emissive: LAMP_GLOW, emissiveIntensity: 0 }),
    );
    cap.position.set(bt.x, -bt.y, out + 4);
    for (const m of [collar, cap]) {
      m.castShadow = m.receiveShadow = true;
      art.add(m);
      pick(m, 'button');
    }
    // the screen, on the end wall's inner face, facing the lamp: its picture's left is the screen's left as the lamp
    // faces it, a pixel to each of its cells
    const n = SCREEN.cells;
    const px = new Uint8Array(4 * n * n);
    for (let i = 0; i < n * n; i++) px[4 * i + 3] = 255;
    const tex = new THREE.DataTexture(px, n, n, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const screen = new THREE.MeshStandardMaterial({
      color: SCREEN_COLORS.back, roughness: 0.9, metalness: 0, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1,
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.side, SCREEN.side).rotateY(-Math.PI / 2), screen);
    face.position.set(ch.x1 - 0.2, -win.y, 0);
    face.receiveShadow = true;
    art.add(face);
    this.lamp = { pane: glass, cap, out: out + 4, tex, screen, drawn: -1 };
  }

  /**
   * Draw what the shadow lamp's screen is fluorescing, if that's changed since it was last drawn: each cell giving off
   * its green, from dark to bright by how brightly it is (see Tool.glow).
   */
  private drawScreen(): void {
    const l = this.lamp!;
    const { glow, glowed } = this.t;
    if (l.drawn === glowed) return;
    l.drawn = glowed;
    const px = l.tex.image.data as Uint8Array;
    const { dark, bright } = SCREEN_COLORS;
    for (let i = 0; i < glow.length; i++) for (let c = 0; c < 3; c++) px[4 * i + c] = Math.round(dark[c] + (bright[c] - dark[c]) * glow[i]);
    l.tex.needsUpdate = true;
  }

  /**
   * A sheet of test paper or bond paper (see TEST_PAPER and BLOTTERS): a thin sheet of blotting paper lying flat, with
   * what's printed on it and what it's soaked up shown on its top face (see drawTestPaper and drawBondPaper), its
   * front edge the bottom of the picture.
   */
  private buildBlotter(): void {
    const { w, d, thick } = TEST_PAPER;
    block(this.art, paperMat, -w / 2, w / 2, 0, thick, -d / 2, d / 2);
    // its face, laid flat just over its top: up the picture is toward the sheet's back
    const face = new THREE.Group();
    face.rotation.x = -Math.PI / 2;
    this.art.add(face);
    this.screen = new Screen(face, -w / 2, w / 2, -d / 2, d / 2, 0.06, 8);
    this.screen.tex.anisotropy = 8;
  }

  /**
   * A wicking strip: its paper hanging from a little clip at its top (which its stand holds), its foot cut to a point,
   * with what's on it shown on its front (see drawStrip).
   */
  private buildStrip(): void {
    const { w, top, len, point } = STRIP.paper;
    const c = STRIP.clip;
    const foot = top + len;
    // the paper, a thin sheet of its outline, flat side to the front
    const shape = new THREE.Shape([
      new THREE.Vector2(-w, -top), new THREE.Vector2(w, -top), new THREE.Vector2(w, -(foot - point)),
      new THREE.Vector2(0, -foot), new THREE.Vector2(-w, -(foot - point)),
    ]);
    const sheet = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.6, bevelEnabled: false }).translate(0, 0, -0.3), paperMat);
    sheet.castShadow = true;
    this.art.add(sheet);
    // the clip: two jaws over the paper's top, and a bar across above them
    block(this.art, darkMat, -c.w, c.w, top - 1, c.h, -c.d / 2, -0.35, 0.4);
    block(this.art, darkMat, -c.w, c.w, top - 1, c.h, 0.35, c.d / 2, 0.4);
    block(this.art, darkMat, -c.w, c.w, 0, top - 1, -c.d / 2, c.d / 2, 0.6);
    this.screen = new Screen(this.art, -w, w, top, foot, 0.31, 6, true);
  }

  /**
   * A column's tube: glass, with a metal collar at each end, and its bed filling it, what's on it shown round it (see
   * drawColumn).
   */
  private buildColumn(): void {
    const { w, y0, y1 } = COLUMN.tube;
    const r = w / 2;
    const mid = -(y0 + y1) / 2;
    glassFrom(this.art, new THREE.CylinderGeometry(r, r, y1 - y0, 32, 1, true).translate(0, mid, 0));
    for (const y of [y0, y1]) rod(this.art, pipeMat, v3(0, y - 1.5, 0), v3(0, y + 1.5, 0), r + 0.8);
    // its canvas runs round the bed and down it, the top of the canvas at the bed's top
    const ppu = 4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(4 * ppu);
    canvas.height = Math.round((y1 - y0) * ppu);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const bed = new THREE.Mesh(
      new THREE.CylinderGeometry(r - 0.8, r - 0.8, y1 - y0 - 3, 32).translate(0, mid, 0),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 }),
    );
    bed.receiveShadow = true;
    this.art.add(bed);
    this.screen = { canvas, ctx: canvas.getContext('2d')!, tex, key: '', ppu };
  }

  /**
   * Tank k of a tool whose tanks have necks (see ToolShape.neck), a swell bulb: a closed glass bulb over its sump; its
   * neck up from where it is on the bulb's top, open on top, with a little black float riding the fluid in it, so its
   * level is plain whatever its color; and its inlet, a little funnel up and out from the neck's top, on a thin tube
   * leaning down and in to it. With the first, the marks printed round all the necks' fronts, every fifth one longer.
   * Returns the solids its fluid is drawn from.
   */
  private buildBulb(k: number, bottom: number, pieces: Piece[], share: (v: Vessel) => number): THREE.BufferGeometry[] {
    const { art, t } = this;
    const sh = t.shape;
    const neck = sh.neck!;
    const H = sh.tankH ?? TANK_H;
    const [bx, nx, ix] = [neck.bodies[k], neck.necks[k], tankX(sh.tanks[k])];
    const [rr, nr] = [neck.body / 2, neck.w / 2];
    glassFrom(art, new THREE.CylinderGeometry(rr, rr, H, 48, 1, true).translate(bx, -H / 2, 0));
    for (const y of [0, H]) art.add(new THREE.Mesh(new THREE.CircleGeometry(rr, 48).rotateX(Math.PI / 2).translate(bx, -y, 0), y ? floorGlassMat : glassMat));
    glassFrom(art, new THREE.CylinderGeometry(nr, nr, neck.h, 20, 1, true).translate(nx, neck.h / 2, 0));
    const geoms = [
      new THREE.CylinderGeometry(rr - 0.5, rr - 0.5, H - 0.5, 48).translate(bx, -H / 2 - 0.25, 0),
      new THREE.CylinderGeometry(nr - 0.4, nr - 0.4, neck.h, 16).translate(nx, neck.h / 2, 0),
    ];
    const sump = sh.sump;
    if (sump) {
      const sm = -(H + sump.h / 2);
      glassFrom(art, new THREE.CylinderGeometry(sump.w / 2, SUMP_TIP / 2, sump.h, 24, 1, true).translate(bx, sm, 0));
      geoms.push(new THREE.CylinderGeometry(sump.w / 2 - 0.5, SUMP_TIP / 2 - 0.3, sump.h - 0.3, 24).translate(bx, sm, 0));
    }
    // the inlet's funnel, and the tube from it leaning down and in to the neck's top
    const { h: ih, y: iy } = neck.inlet;
    const iw = sh.tanks[k].x1 - sh.tanks[k].x0;
    glassFrom(art, frustum(ix, iy, iy + ih, iw, iw, 3, 3, true));
    rod(art, glassMat, v3(ix, iy + ih), v3(nx, -neck.h), 1.6);
    const float = new THREE.Mesh(new THREE.CylinderGeometry(nr - 0.7, nr - 0.7, 1.6, 16), leverMat);
    float.position.x = nx;
    art.add(float);
    this.floats.push({ m: float, at: (v) => -Math.min(0, bottom - levelIn(pieces, share(v))) + 0.8 });
    if (k === 0) {
      // printed round the necks' glass: on each, an arc across its front half, the longer ones running 3 further
      // round its outer side
      const marks: THREE.BufferGeometry[] = [];
      const R = nr + MARK_LIFT;
      for (const n of neck.necks) {
        const outer = Math.sign(n - (neck.necks[0] + neck.necks[neck.necks.length - 1]) / 2) || 1;
        for (let i = 0; i <= BULB.marks; i++) {
          const y = (i / BULB.marks) * neck.h;
          const out = i % 5 === 0 ? 3 / nr : 0;
          // angles from straight out the front, toward +x
          const [a0, a1] = outer > 0 ? [-Math.PI / 2, Math.PI / 2 + out] : [-Math.PI / 2 - out, Math.PI / 2];
          marks.push(new THREE.CylinderGeometry(R, R, 0.44, 24, 1, true, a0, a1 - a0).translate(n, y, 0));
        }
      }
      art.add(new THREE.Mesh(mergeGeometries(marks), markMat));
    }
    return geoms;
  }

  /**
   * The swell bulbs' heating: a box under the bulbs with the dial on its face, and one wire up from it wound three
   * times round both bulbs together, from copper to white-hot as the dial turns up.
   */
  private buildBulbs(): void {
    const { t } = this;
    const sh = t.shape;
    const neck = sh.neck!;
    const dial = valveLocal(t, sh.dial!);
    block(this.art, panelMat, dial.x - 14, dial.x + 14, dial.y - 14, dial.y + 14, -10, dialZ(t) - 3, 2.5);
    this.wire = metal(new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.6 }));
    // round both: along the front, round the right bulb's far side, along the back, round the left bulb's, and on
    const R = neck.body / 2 + 1.3;
    const a = Math.max(...neck.bodies);
    const lap = 4 * a + 2 * Math.PI * R;
    const at = (d: number): [number, number] => {
      if (d < a) return [d, R];
      if (d < a + Math.PI * R) return [a + R * Math.sin((d - a) / R), R * Math.cos((d - a) / R)];
      if (d < 3 * a + Math.PI * R) return [a - (d - a - Math.PI * R), -R];
      if (d < 3 * a + 2 * Math.PI * R) return [-a - R * Math.sin((d - 3 * a - Math.PI * R) / R), -R * Math.cos((d - 3 * a - Math.PI * R) / R)];
      return [-a + (d - 3 * a - 2 * Math.PI * R), R];
    };
    const H = sh.tankH ?? TANK_H;
    const [turns, n] = [3, 64];
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= turns * n; i++) {
      const [x, z] = at(((i % n) / n) * lap);
      pts.push(v3(x, 3 + (i / (turns * n)) * (H - 6), z));
    }
    // and down from its low end, at the front, into the top of the box
    pts.push(v3(0, dial.y - 14, R - 1));
    this.art.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 3, 0.7, 5), this.wire));
  }

  /** A dial on the face of a box: a knob on a ring of ticks running clockwise from down-left (off) to down-right (full). */
  private buildDial(vc: { x: number; y: number }, z: number): THREE.Group {
    const at = (d: number) => -0.75 * Math.PI + 1.5 * Math.PI * d; // clockwise from straight up
    for (let i = 0; i <= 6; i++) {
      const a = at(i / 6);
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.5, 0.6), darkMat);
      tick.position.copy(v3(vc.x + (DIAL_REACH - 1.25) * Math.sin(a), vc.y - (DIAL_REACH - 1.25) * Math.cos(a), z - 2.5));
      tick.rotation.z = -a;
      this.art.add(tick);
    }
    const knob = new THREE.Mesh(unitCylinder, panelMat);
    knob.rotation.x = Math.PI / 2;
    knob.scale.set(8, 5, 8);
    knob.position.copy(v3(vc.x, vc.y, z - 1));
    const pivot = new THREE.Group();
    pivot.position.copy(v3(vc.x, vc.y, z + 1.6));
    const pointer = new THREE.Mesh(new THREE.BoxGeometry(2.2, 5.5, 1).translate(0, 4.25, 0), leverMat);
    pivot.add(pointer);
    const dial = new THREE.Group();
    dial.add(knob, pivot);
    this.art.add(dial);
    return dial;
  }

  /**
   * A flow meter's readout: a slim box clipped round the pipe under its tube, nearly all display, with its reading (see
   * meterText) in small seven-segment digits like the scale's.
   */
  private buildMeter(): void {
    const { display: d, hz, ...b } = METER_BODY;
    block(this.art, panelMat, b.x0, b.x1, b.y0, b.y1, -hz, hz, 1.5);
    block(this.art, darkMat, d.x0, d.x1, d.y0, d.y1, hz, hz + 0.3);
    this.screen = new Screen(this.art, d.x0, d.x1, d.y0, d.y1, hz + 0.4, 16);
  }

  /**
   * A thermometer: an upright glass rod with rounded ends (see THERMOMETER_ROD), a white enamel backing inside it
   * along its upper part with its scale printed on it (see drawThermometerScale), a fine glass capillary up it in front
   * of the backing, from a bulb of red spirit at its foot, and the column of spirit in the capillary, as long as its
   * reading (see thermometerAt). Shattered, it's the rod snapped off short, a little way up from its foot, its end
   * jagged, with no bulb and no column.
   */
  private buildThermometer(kind: ThermometerKind): void {
    const { h, r, bulb, backing: b, foot, top, snap } = THERMOMETER_ROD;
    const art = this.art;
    const whole = new THREE.Group();
    const stump = new THREE.Group();
    art.add(whole, stump);
    const cap = (y: number, up: boolean) =>
      new THREE.SphereGeometry(r, 20, 6, 0, 2 * Math.PI, up ? 0 : Math.PI / 2, Math.PI / 2).translate(0, -y, 0);
    const tube = (y0: number, y1: number) => new THREE.CylinderGeometry(r, r, y1 - y0, 20, 1, true).translate(0, -(y0 + y1) / 2, 0);
    glassFrom(art, tube(r, snap));
    art.add(new THREE.Mesh(cap(r, true), glassMat));
    glassFrom(whole, tube(snap, h - r));
    whole.add(new THREE.Mesh(cap(h - r, false), glassMat));
    // the backing, white enamel all round behind its printed face
    block(art, enamelMat, -b.w / 2, b.w / 2, b.y0, b.y1, -0.75, -0.35).castShadow = false;
    const sc = new Screen(art, -b.w / 2, b.w / 2, b.y0, b.y1, -0.3, 28);
    drawThermometerScale(sc, kind);
    // the capillary, up to the burst point above the scale's top (see THERMOMETER.burst), and its spirit
    const capTop = foot - THERMOMETER.burst * (foot - top);
    const z = 0.25;
    rod(art, glassMat, v3(CAPILLARY_X, capTop, z), v3(CAPILLARY_X, snap, z), 0.55);
    rod(whole, glassMat, v3(CAPILLARY_X, snap, z), v3(CAPILLARY_X, bulb.y0 + 1, z), 0.55);
    const spiritMat = new THREE.MeshStandardMaterial({ color: 0xc92f27, roughness: 0.3, emissive: 0x300806 });
    const ball = new THREE.Mesh(new THREE.CapsuleGeometry(bulb.r, bulb.y1 - bulb.y0 - 2 * bulb.r, 4, 12), spiritMat);
    ball.position.copy(v3(0, (bulb.y0 + bulb.y1) / 2));
    whole.add(ball);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 1, 8).translate(0, 0.5, 0), spiritMat);
    column.position.copy(v3(CAPILLARY_X, bulb.y0 + 1, z));
    whole.add(column);
    // the jagged end it snaps to: shards of the glass round where it broke, of uneven lengths
    for (let i = 0; i < 7; i++) {
      const a = (2 * Math.PI * i) / 7;
      const len = 1.5 + 2.5 * Math.abs(Math.sin(i * 2.3 + 1));
      const shard = new THREE.Mesh(new THREE.ConeGeometry(1.1, len, 3).rotateX(Math.PI).translate(0, -len / 2, 0), glassMat);
      shard.position.copy(v3(r * 0.85 * Math.cos(a), snap, r * 0.85 * Math.sin(a)));
      shard.rotation.y = -a;
      stump.add(shard);
    }
    stump.visible = false;
    this.spirit = { column, whole, stump };
  }

  /**
   * The supply station (see STATION): a steel plate, a block of the wall in a rubber seam, with a narrow glass
   * pane for the reservoir's column, its fluid behind it filling it from the bottom as the column fills, and its name
   * printed above; a glass funnel low beside it, whose stem runs down and back into the plate, over the diverter's LCD
   * (see drawDiverter) and the waste spigot, whose valve has no handle, since only the diverter works it; a faucet
   * under the reservoir (its lever is built with the other valves); the gauge of LCD segments just right of the
   * reservoir (see gaugeSegments); and a green-on-black screen under its label showing the litres of cryostabilizer in
   * it of the litres needed. All of that is the block, `art`, which slides back into the wall through a changeover
   * (see slideStation). What stays on the wall is built apart: the seam and the tape round the hole, the recess
   * behind it, the door that shuts over it, and the warning lamp above it.
   */
  private buildStation(pick: (m: THREE.Object3D, part: 'body' | 'tank' | 'spout', k?: number) => void): void {
    const { t, art } = this;
    const sh = t.shape;
    const { paneW, paneH: H, out, plate, funnel: f, block: bk, gauge: g, display: dp } = STATION;
    // the plate's face is flush with the wall, set into a hole in it (see buildRoom), and the column is behind
    const face = -out;
    const wall = face - plate;
    const [fx, x] = sh.tanks.map(tankX);
    // the plate: a block of the wall, lined up with its panels, with a slot for the pane
    const rect = (d: number) =>
      [(bk.x0 + bk.x1) / 2, -(bk.y0 + bk.y1) / 2, bk.x1 - bk.x0 + 2 * d, bk.y1 - bk.y0 + 2 * d] as const;
    const shape = rectPath(...rect(0), new THREE.Shape());
    shape.holes.push(rectPath(x, -H / 2, paneW, H));
    const pl = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: plate, bevelEnabled: false }), plateMat);
    pl.position.z = wall;
    pl.receiveShadow = true;
    art.add(pl);
    // one rubber seam all round its edge, its outside on the wall's panels' seams, as if the block could be pulled and
    // another put in its place (the bevel grows the outline by 1 and shrinks the hole by 1)
    const seam = rectPath(...rect(-1), new THREE.Shape());
    seam.holes.push(rectPath(...rect(-7)));
    // (it stays on the wall, round the hole, with the rest of what does: the block slides back without it)
    const fixed = new THREE.Group();
    this.body.add(fixed);
    const gasket = new THREE.Mesh(new THREE.ExtrudeGeometry(seam, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.5, bevelSize: 1, bevelSegments: 2 }), rubberMat);
    gasket.position.z = face - 0.5;
    fixed.add(gasket);
    // and hazard tape on the wall round it, a little way outside the seam, laid on by hand: its inner edge is a few
    // units out from each corner, by TAPE.gaps, so each side runs not quite parallel to the seam
    const [cx, cy, bw, bh] = rect(0);
    const taped = <P extends THREE.Path>(d: number, path: P): P => {
      const corners = TAPE.gaps.map(([gx, gy], i) => {
        const [sx, sy] = [i === 0 || i === 3 ? -1 : 1, i < 2 ? -1 : 1];
        return [cx + sx * (bw / 2 + gx + d), cy + sy * (bh / 2 + gy + d)] as const;
      });
      path.moveTo(...corners[3]);
      for (const c of corners) path.lineTo(...c);
      return path;
    };
    const band = taped(TAPE.w, new THREE.Shape());
    band.holes.push(taped(0, new THREE.Path()));
    // a shape's texture coordinates are its own x and y, in world units: the texture's repeat makes them stripes
    const tape = new THREE.Mesh(new THREE.ShapeGeometry(band), new THREE.MeshStandardMaterial({ map: tapeTexture(), roughness: 0.55 }));
    tape.position.z = face + 0.3;
    tape.receiveShadow = true;
    fixed.add(tape);
    this.buildChangeover(fixed, cx, cy, bw, bh, face);
    // no lids: the funnel is open, and the reservoir is sealed
    const noLid = () => {
      const lid = new THREE.Mesh();
      lid.visible = false;
      this.lids.push(lid);
    };

    // the funnel, out over the counter, with its fluid settling into it as drawn (see STATION_FUNNEL)
    const built = art.children.length;
    glassFrom(art, frustum(fx, f.y, f.y + f.h, 2 * f.w, 2 * f.w, FUNNEL_TIP, FUNNEL_TIP, true));
    const fm = new FluidMesh([frustum(fx, f.y + 0.5, f.y + f.h - 0.5, 2 * f.w - 1.5, 2 * f.w - 1.5, FUNNEL_TIP - 1, FUNNEL_TIP - 1, false)], art);
    for (const m of art.children.slice(built)) if (m instanceof THREE.Mesh) pick(m, 'tank', 0);
    this.flashFrom(art, built, 0);
    this.fluids.push({ fm, level: (v) => onTool(t, 0, f.y + f.h - levelIn(STATION_FUNNEL, Math.min(1, volume(v) / v.cap))).y });
    noLid();
    this.labels.push(new Label(art, v3(fx, tankNoteY(t, 0))));
    // its stem, down and back into the plate, above the diverter's LCD
    const stem = f.y + f.h + 6;
    rod(art, glassMat, v3(fx, f.y + f.h, 0), v3(fx, stem, 0), FUNNEL_TIP / 2);
    rod(art, glassMat, v3(fx, stem, 0), v3(fx, stem, face), FUNNEL_TIP / 2);
    block(art, pipeMat, fx - 5, fx + 5, stem - 5, stem + 5, face, face + 1.5);
    this.diverter = new Screen(art, dp.x0, dp.x1, dp.y0, dp.y1, face + 0.3, 8, true);
    // the purity needle's dial, beside it: an enamel face in a dark bezel, with what it reads printed over it
    const nd = STATION.needle;
    block(art, darkMat, nd.x0 - 2, nd.x1 + 2, nd.y0 - 2, nd.y1 + 2, face, face + 0.8, 1.5);
    this.needle = new Screen(art, nd.x0, nd.x1, nd.y0, nd.y1, face + 0.9, 10);
    printed(art, 'purity', (nd.x0 + nd.x1) / 2, nd.y0 - 8, face + 0.1, 6);

    // the reservoir's column: its back, its fluid, and the glass in front
    block(art, darkMat, x - paneW / 2, x + paneW / 2, 0, H, wall, wall + 0.5);
    // a box standing on the column's floor, as tall as the fluid stands, so it has a top surface; held a little off
    // the column's back and the pane, so where they'd meet they don't flicker into each other
    const column = new FluidMesh([new THREE.BoxGeometry(paneW - 1, 1, plate - 4).translate(x, 0.5, wall + 1.5 + (plate - 4) / 2)], art, false);
    const [solid] = column.meshes;
    solid.position.y = -H;
    pick(solid, 'tank', 1);
    const height = (v: Vessel) => H * Math.min(1, volume(v) / v.cap);
    this.fluids.push({
      fm: column,
      // never cut off, above the column's top: it's already just as tall as the fluid
      level: () => onTool(t, 0, -1).y,
      fit: (v) => (solid.scale.y = Math.max(0.01, height(v))),
    });
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(paneW, H).translate(x, -H / 2, face - 0.5), glassMat);
    art.add(pane);
    pick(pane, 'tank', 1);
    this.flashFrom(art, art.children.length - 1, 1);
    noLid();
    // its name, printed on the plate above it, is whatever the station is fitted for (see updateStation)
    this.plate = { at: [x, STATION.labelY, face + 0.1], supply: null, label: null };
    this.labels.push(new Label(art, v3(x, tankNoteY(t, 1))));
    // the gauge beside the reservoir: an LCD stack of segments, as tall as the pane, each set on its own into the
    // station's face
    const seg = H / g.segments;
    for (let i = 0; i < g.segments; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: SEGMENT_COLORS.off, roughness: 0.4 });
      block(art, mat, g.x0, g.x1, H - (i + 1) * seg + 1, H - i * seg - 1, face, face + 0.4).castShadow = false;
      this.segments.push(mat);
    }

    // the waste spigot and the reservoir's faucet: out from the plate, and down; all of each pipe counts as its spout,
    // as a faucet's does, and so does the spigot's handleless valve
    sh.spouts.forEach((sx, k) => {
      const from = art.children.length;
      rod(art, pipeMat, v3(sx, H + 10, face), v3(sx, H + 10, 0), 2.5);
      pipes(art, [[sx, H + 10], [sx, sh.spoutY - 4]], 2.5);
      for (const m of art.children.slice(from)) pick(m, 'spout', k);
    });
    const valve = new THREE.Mesh(unitCylinder, panelMat);
    valve.rotation.x = Math.PI / 2;
    valve.scale.set(4.5, 8, 4.5);
    valve.position.copy(v3(sh.spouts[0], STATION.paneH + 24, 0));
    art.add(valve);
    pick(valve, 'spout', 0);
    // the readout of the litres in the reservoir, under its label
    const screen = (sc: { x0: number; x1: number; y0: number; y1: number }) => {
      block(art, darkMat, sc.x0 - 1.5, sc.x1 + 1.5, sc.y0 - 1.5, sc.y1 + 1.5, face, face + 0.5);
      return new Screen(art, sc.x0, sc.x1, sc.y0, sc.y1, face + 0.6, 8);
    };
    this.screen = screen(STATION.screen);
  }

  /**
   * What the station's changeover needs on the wall (see CHANGEOVER), round a hole bw by bh with its middle at (cx,
   * cy), in the wall's face at depth `face`: the recess behind the hole, lined in dark metal, deep enough for the
   * block all the way back; a steel door as big as the hole, just behind the wall's face, parked up inside the wall
   * above the hole, which slides down over it; and a warning lamp on the wall above, an amber dome on a dark base.
   */
  private buildChangeover(fixed: THREE.Group, cx: number, cy: number, bw: number, bh: number, face: number): void {
    const { recess, plate, door: dr, lamp: lp } = STATION;
    // the recess, seen from inside: a shade bigger than the hole, so the block's edges never lie in its walls
    const depth = recess + plate + 8;
    const lining = new THREE.Mesh(new THREE.BoxGeometry(bw + 1, bh + 1, depth), recessMat);
    lining.position.set(cx, cy, face - depth / 2);
    lining.receiveShadow = true;
    fixed.add(lining);
    // the door: a slab of slats, a rib standing out along the middle of each and a dark seam between each two, with a
    // rubber foot, hanging in a group that slides down
    const door = new THREE.Group();
    const [z0, z1] = [face - dr.back - dr.thick, face - dr.back];
    const slab = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.8, bh + 0.8, dr.thick), shutterMat);
    slab.position.set(cx, cy, (z0 + z1) / 2);
    slab.receiveShadow = true;
    door.add(slab);
    const slats = 6;
    const slat = bh / slats;
    for (let i = 0; i < slats; i++) {
      const top = cy + bh / 2 - i * slat;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(bw - 16, 6, 1.2), shutterMat);
      rib.position.set(cx, top - slat / 2, z1 + 0.6);
      rib.receiveShadow = true;
      door.add(rib);
      if (!i) continue;
      const seam = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.8, 1.6, 0.4), rubberMat);
      seam.position.set(cx, top, z1 + 0.2);
      door.add(seam);
    }
    const foot = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.8, 7, 1.4), rubberMat);
    foot.position.set(cx, cy - bh / 2 + 3.5, z1 + 0.7);
    door.add(foot);
    fixed.add(door);
    // the lamp: its base on the wall, and its dome standing out from it, with a glow round it while it's lit (a glow,
    // not a light, as the airlock's lamp's is)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(lp.r + 3, lp.r + 3, 4, 24).rotateX(Math.PI / 2), darkMat);
    base.position.set(lp.x, -lp.y, face + 2);
    fixed.add(base);
    const lamp = new THREE.MeshStandardMaterial({ color: 0x5c3a08, emissive: 0xffa21a, emissiveIntensity: 0, roughness: 0.3 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(lp.r, 24, 12, 0, 2 * Math.PI, 0, Math.PI / 2).rotateX(Math.PI / 2), lamp);
    dome.scale.z = 0.8;
    dome.position.set(lp.x, -lp.y, face + 4);
    fixed.add(dome);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture(2), color: 0xffa21a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    glow.scale.set(170, 170, 1);
    glow.position.set(lp.x, -lp.y, face + 4 + lp.r);
    glow.visible = false;
    fixed.add(glow);
    this.changeover = { door, travel: bh + 2, lamp, glow };
    door.position.y = bh + 2;
  }

  /**
   * Where the station's block and door are just now, through a changeover (see changeoverAt): the block slid back
   * into the wall, the door down over the hole, and the lamp lit while the alarm sounds.
   */
  private slideStation(): void {
    const co = this.changeover;
    if (!co) return;
    const { back, door, alarm } = changeoverAt(this.t.swap);
    this.art.position.z = -STATION.recess * back;
    co.door.position.y = (1 - door) * co.travel;
    co.lamp.emissiveIntensity = alarm ? 2.2 : 0;
    co.glow.visible = alarm;
  }

  update(clock: number, energies: readonly number[], targets: ReadonlySet<Vessel>): void {
    const { t } = this;
    this.flashes.forEach((ms, k) => ms.forEach((m) => (m.visible = targets.has(t.tanks[k]))));
    this.root.position.set(t.pose.x, t.pose.y, t.pose.z);
    this.root.rotation.y = t.pose.yaw;
    this.slideStation();
    this.body.updateMatrixWorld();
    t.tanks.forEach((v, k) => {
      const { fm, level, fit } = this.fluids[k];
      fm.update(v, level(v));
      fit?.(v);
      this.lids[k].visible = t.lidded;
      this.labels[k].set(v.label);
    });
    this.note.set(t.note);
    // each handwheel and dial at the angle it's been turned to (see valveAngle), clockwise from upright
    for (const [k, pv] of this.levers) pv.rotation.z = -valveAngle(t, k);
    if (this.dial) this.dial.children[1].rotation.z = -valveAngle(t, t.shape.dial!);
    this.updateCocks();
    if (this.helix)
      for (const { geom, colors, k } of this.helix) {
        const out = t.out[k];
        const m = this.art.children.find((c) => (c as THREE.Mesh).geometry === geom)!;
        m.visible = !!out;
        if (!out) continue;
        const tank = t.tanks[k];
        const ca = setRGB(new THREE.Color(), fluidRGB(tank.N > TRACE ? tank : out)!);
        const cb = setRGB(new THREE.Color(), fluidRGB(out)!);
        fluidOpacity((m as THREE.Mesh).material as THREE.Material, out);
        // the tube's vertices run ring by ring along it, from the inlet
        const rings = geom.parameters.tubularSegments + 1;
        const per = colors.count / rings;
        const c = new THREE.Color();
        for (let i = 0; i < colors.count; i++) {
          c.copy(ca).lerp(cb, Math.floor(i / per) / (rings - 1));
          colors.setXYZ(i, c.r, c.g, c.b);
        }
        colors.needsUpdate = true;
      }
    this.films.forEach((m, k) => {
      const on = new Vessel(Infinity);
      for (const v of t.out.slice(k)) if (v) on.addFrom(v, volume(v));
      const rgb = on.N > 0 ? fluidRGB(on) : null;
      m.visible = !!rgb;
      if (!rgb) return;
      setRGB(this.filmMats[k].color, rgb);
      fluidOpacity(this.filmMats[k], on);
    });
    if (this.cells.length) {
      const full = (HEATER.feed * HEATER.transit) / HEATER_CELLS;
      const { y, r } = HEATER_TUBE;
      t.tube.forEach((v, c) => {
        const { m, mat } = this.cells[c];
        const rgb = v.N > TRACE ? fluidRGB(v) : null;
        m.visible = !!rgb;
        if (!rgb) return;
        setRGB(mat.color, rgb);
        fluidOpacity(mat, v);
        const d = Math.max(0.3, 2 * r * Math.min(1, volume(v) / full));
        m.scale.y = d;
        m.position.y = -(y + r);
      });
    }
    if (this.wire) {
      const dial = t.valves[t.shape.dial!];
      const rgb = wireColor(dial);
      setRGB(this.wire.color, rgb);
      setRGB(this.wire.emissive, rgb).multiplyScalar(Math.min(1, 1.3 * dial));
    }
    if (t.kind === 'spectroscope' && this.screen) drawSpectroscope(this.screen, t, energies);
    if (this.thread) {
      const through = new Vessel(Infinity);
      for (const v of t.out) if (v) through.addFrom(v, volume(v));
      const rgb = through.N > 0 ? fluidRGB(through) : null;
      this.thread.m.visible = !!rgb;
      if (rgb) {
        setRGB(this.thread.mat.color, rgb);
        fluidOpacity(this.thread.mat, through);
      }
    }
    this.floats.forEach((f, k) => (f.m.position.y = f.at(t.tanks[k])));
    if (this.spirit) {
      const { column, whole, stump } = this.spirit;
      if (t.broken && whole.visible) {
        // shattered: only the stump is left, and what's gone can't be looked at
        whole.visible = false;
        whole.traverse((m) => (m.raycast = () => {}));
        stump.visible = true;
      }
      // the column runs from the bulb up to its reading on the scale
      const { bulb, foot, top } = THERMOMETER_ROD;
      const T = t.reads;
      if (T !== null) column.scale.y = bulb.y0 + 1 - foot + (foot - top) * thermometerAt(t.kind as ThermometerKind, T);
    }
    if (this.lamp) {
      // lit, its pane glows, and so does its button's cap, which is in
      const { pane, cap, out } = this.lamp;
      pane.emissiveIntensity = t.lit ? 1.5 : 0;
      cap.material.emissiveIntensity = t.lit ? 1.1 : 0;
      cap.position.z = t.lit ? out - 2.2 : out;
      this.drawScreen();
    }
    if (t.kind === 'strip' && this.screen) drawStrip(this.screen, t);
    if (t.kind === 'testpaper' && this.screen) drawTestPaper(this.screen, t);
    if (t.kind === 'bondpaper' && this.screen) drawBondPaper(this.screen, t);
    if (t.kind === 'column' && this.screen) drawColumn(this.screen, t);
    if (t.kind === 'meter' && this.screen) {
      const s = this.screen;
      const text = meterText(t.rate);
      if (s.key !== text) {
        s.key = text;
        const d = METER_BODY.display;
        s.ctx.setTransform(s.ppu, 0, 0, s.ppu, -d.x0 * s.ppu, -d.y0 * s.ppu);
        s.ctx.fillStyle = '#050603';
        s.ctx.fillRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
        // the digits at half the scale's size, to fit the little display
        const k = 0.5;
        s.ctx.setTransform(s.ppu * k, 0, 0, s.ppu * k, 0, 0);
        const w = (d.x1 - d.x0) / k;
        drawSevenSeg(s.ctx, text, w - 1, ((d.y1 - d.y0) / k - 13) / 2, METER_DIGITS, 'yellowgreen', 'rgba(154, 205, 50, 0.08)', s.ppu * k);
        s.tex.needsUpdate = true;
      }
    }
    if (t.kind === 'receptacle') this.updateStation(clock);
  }

  /**
   * Draw a stopcock at the tip of each spout that has one fitted there (see Tool.cocks), and none at the others: its
   * foot is the spout's, for the crosshair, since it hides most of the spout's own tip, and the rest of it a part of
   * its own.
   */
  private updateCocks(): void {
    const { t } = this;
    const sh = t.shape;
    t.cocks.forEach((c, j) => {
      const want = c;
      const was = this.cocks[j];
      if (was && was.c !== want) {
        was.v.dispose();
        this.cocks[j] = null;
      }
      if (want && !this.cocks[j]) {
        const picks = {
          cock: { kind: 'tool', t, part: 'cock', k: j } as const,
          turns: { kind: 'tool', t, part: 'cock', k: j, turns: true } as const,
        };
        const v = new CockView(this.art, this.pickables, picks);
        v.group.position.copy(v3(sh.spouts[j], sh.spoutY, plumbZ(t)));
        this.cocks[j] = { v, c: want };
      }
      if (want) this.cocks[j]!.v.set(want);
    });
  }

  private updateStation(clock: number): void {
    const { t } = this;
    const { supply } = t;
    const held = t.tanks[1].n[supply.species];
    // the plate's print: the reservoir is of whatever the station is fitted for
    const pl = this.plate!;
    if (pl.supply !== supply) {
      if (pl.label) {
        pl.label.removeFromParent();
        pl.label.geometry.dispose();
        const m = pl.label.material as THREE.MeshBasicMaterial;
        m.map?.dispose();
        m.dispose();
      }
      pl.supply = supply;
      pl.label = printed(this.art, `${supply.name} reservoir`, ...pl.at, 11);
    }
    // the gauge: the reservoir's target, against the goal; what's still wanted flashes, a second on and half off
    const blink = clock % 1.5 < 1;
    gaugeSegments(held, supply.goal, supply.cap).forEach((st, i) => {
      const lit = st === 'held' || (st === 'wanted' && blink);
      const color = lit ? SEGMENT_COLORS[st] : SEGMENT_COLORS.off;
      this.segments[i].color.set(color);
      this.segments[i].emissive.set(lit ? color : 0x000000);
    });
    drawDiverter(this.diverter!, t.gate, t.sinceFlow < DIVERTER_HOLD);
    drawNeedle(this.needle!, t.needle);
    // the screen: the cryostabilizer in the reservoir / what's needed, in litres
    phosphor(this.screen!, STATION.screen, `${litresOf(held).toFixed(2)} L / ${supply.goalL.toFixed(2)} L`);
  }

  dispose(): void {
    this.root.removeFromParent();
    disposeGeometry(this.root);
    for (const { fm } of this.fluids) fm.dispose();
    this.screen?.tex.dispose();
    this.needle?.tex.dispose();
    this.changeover?.lamp.dispose();
    this.changeover?.glow.material.dispose();
    this.lamp?.pane.dispose();
    this.lamp?.cap.material.dispose();
    this.lamp?.tex.dispose();
    this.lamp?.screen.dispose();
    // its own, and metal (see metal in textures.ts), which lets it go
    this.wire?.dispose();
  }
}

/** Show a line of text on a green-on-black screen covering `sc`, in the tool's frame, if it isn't already. */
function phosphor(s: Screen, sc: { x0: number; x1: number; y0: number; y1: number }, text: string): void {
    if (s.key !== text) {
      s.key = text;
      s.ctx.setTransform(s.ppu, 0, 0, s.ppu, -sc.x0 * s.ppu, -sc.y0 * s.ppu);
      s.ctx.fillStyle = '#040a06';
      s.ctx.fillRect(sc.x0, sc.y0, sc.x1 - sc.x0, sc.y1 - sc.y0);
      s.ctx.fillStyle = s.ctx.shadowColor = `rgba(${PHOSPHOR}, 0.9)`;
      s.ctx.shadowBlur = 2 * s.ppu;
      s.ctx.font = '8.5px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
      s.ctx.textAlign = 'center';
      s.ctx.textBaseline = 'middle';
      s.ctx.fillText(text, (sc.x0 + sc.x1) / 2, (sc.y0 + sc.y1) / 2 + 0.5);
      s.ctx.shadowBlur = 0;
      s.ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
      for (let y = sc.y0; y < sc.y1; y += 1.5) s.ctx.fillRect(sc.x0, y, sc.x1 - sc.x0, 0.6);
      s.tex.needsUpdate = true;
    }
}

/* ---------------- scales ---------------- */

class ScaleView {
  readonly root = new THREE.Group();
  private display: Screen;
  private key: THREE.Mesh;
  private note: Label;

  constructor(
    readonly sc: Scale,
    scene: THREE.Object3D,
    pickables: Map<THREE.Object3D, Pick>,
  ) {
    const { platform: pl, body, display: d, tare, depth } = SCALE_SHAPE;
    pickables.set(block(this.root, panelMat, body.x0, body.x1, 4, body.y1, -depth + 4, depth - 4, 2.5), { kind: 'scale', sc, part: 'body' });
    pickables.set(block(this.root, pipeMat, pl.x0, pl.x1, 0, 5, -depth, depth, 1.5), { kind: 'scale', sc, part: 'body' });
    const z = depth - 4;
    block(this.root, darkMat, d.x0, d.x1, d.y0, d.y1, z, z + 0.5);
    this.display = new Screen(this.root, d.x0, d.x1, d.y0, d.y1, z + 0.6, 6);
    this.key = block(this.root, keyMats.up, tare.x0, tare.x1, tare.y0, tare.y1, z, z + 4);
    pickables.set(this.key, { kind: 'scale', sc, part: 'tare' });
    this.note = new Label(this.root, new THREE.Vector3(0, NOTE_Y, 0));
    scene.add(this.root);
  }

  update(pressed: boolean, hot: Pick | null): void {
    const { sc } = this;
    // just above its platform, or above any flasks standing on it, and their notes
    this.note.place(new THREE.Vector3(0, sc.load.length ? FLASK_H + NOTE_Y + 13 : NOTE_Y, 0));
    this.note.set(sc.note);
    this.root.position.set(sc.pose.x, sc.pose.y, sc.pose.z);
    this.root.rotation.y = sc.pose.yaw;
    const g = sc.reading();
    const text = g === null ? 'OUEr' : String(g);
    const s = this.display;
    if (s.key !== text) {
      s.key = text;
      const d = SCALE_SHAPE.display;
      s.ctx.setTransform(s.ppu, 0, 0, s.ppu, -d.x0 * s.ppu, -d.y0 * s.ppu);
      s.ctx.fillStyle = '#050603';
      s.ctx.fillRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
      drawSevenSeg(s.ctx, text, d.x1 - 4, d.y0 + 3.5, 6, 'yellowgreen', 'rgba(154, 205, 50, 0.08)', s.ppu);
      s.tex.needsUpdate = true;
    }
    const isHot = hot?.kind === 'scale' && hot.sc === sc && hot.part === 'tare';
    const z = SCALE_SHAPE.depth - 4;
    this.key.material = pressed ? keyMats.down : isHot ? keyMats.hot : keyMats.up;
    this.key.position.z = z + (pressed ? 0.6 : 2);
  }

  dispose(): void {
    this.root.removeFromParent();
    disposeGeometry(this.root);
    this.display.tex.dispose();
  }
}

/* ---------------- hoses ---------------- */

const nozzleGeom = new THREE.CylinderGeometry(4, 3, NOZZLE_H, 12).translate(0, NOZZLE_H / 2, 0);

/**
 * A hose pulled out of a spout or a faucet: a translucent tube drooping from the spout down to its nozzle, showing
 * what's running through it. Neither is hit, like a clamp stand, so the crosshair goes through them to what's behind,
 * and neither is outlined (C takes a hose by its spout or nozzle, by nearness, see GameEngine.hoseAim); only a
 * stopcock on its end is. Its nozzle is in the way of a sniff, though (see View.clearance).
 */
class HoseView {
  private outlet = new THREE.Group();
  /** The stopcock drawn under its nozzle, if one's on its end, and the one it was drawn for. */
  private cock: { v: CockView; c: Cock } | null = null;
  readonly tube: THREE.Mesh;
  readonly nozzle: THREE.Mesh;
  private core: THREE.Mesh;
  private coreMat = new THREE.MeshBasicMaterial();
  private key = '';

  constructor(
    readonly h: Hose,
    scene: THREE.Object3D,
    private pickables: Map<THREE.Object3D, Pick>,
  ) {
    const nozzle = (this.nozzle = new THREE.Mesh(nozzleGeom, pipeMat));
    nozzle.castShadow = true;
    this.outlet.add(nozzle);
    this.tube = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0x7c8883, transparent: true, opacity: 0.45, roughness: 0.3, depthWrite: false }));
    this.core = new THREE.Mesh(new THREE.BufferGeometry(), this.coreMat);
    scene.add(this.outlet, this.tube, this.core);
  }

  update(from: Vec3, fluid: Fluid | null, cock: Cock | null): void {
    const { h } = this;
    this.outlet.position.set(h.outlet.x, h.outlet.y, h.outlet.z);
    // a stopcock on its end hangs under the nozzle, facing the way the nozzle does; its foot is the nozzle's
    if (this.cock && this.cock.c !== cock) {
      this.cock.v.dispose();
      this.cock = null;
    }
    if (cock && !this.cock) {
      const picks = { cock: { kind: 'hose', h, cock: true } as const, turns: { kind: 'hose', h, cock: true, turns: true } as const };
      this.cock = { v: new CockView(this.outlet, this.pickables, picks), c: cock };
    }
    if (this.cock) {
      this.cock.v.group.rotation.y = h.turn;
      this.cock.v.set(this.cock.c);
    }
    const key = [from.x, from.y, from.z, h.outlet.x, h.outlet.y, h.outlet.z].map((x) => x.toFixed(1)).join();
    if (key !== this.key) {
      this.key = key;
      // drooping below the spout, and coming down into the nozzle from above
      const a = new THREE.Vector3(from.x, from.y + 2, from.z);
      const b = new THREE.Vector3(h.outlet.x, h.outlet.y + NOZZLE_H, h.outlet.z);
      const droop = 70;
      const curve = new THREE.CubicBezierCurve3(a, a.clone().setY(a.y - droop), b.clone().setY(b.y + droop), b);
      this.tube.geometry.dispose();
      this.core.geometry.dispose();
      this.tube.geometry = new THREE.TubeGeometry(curve, 40, 3.5, 8);
      this.core.geometry = new THREE.TubeGeometry(curve, 40, 2, 6);
    }
    // the tube as opaque as the player would have it (see FITTINGS.hose): short of solid it's see-through, and like
    // glass casts no shadow on the shadow lamp's screen (see Exposer); solid, it does
    const tube = this.tube.material as THREE.MeshStandardMaterial;
    const a = FITTINGS.hose;
    this.tube.visible = a > 0;
    if (tube.opacity !== a) {
      const clear = a < 1;
      if (tube.transparent !== clear) {
        tube.transparent = clear;
        tube.depthWrite = !clear;
        tube.needsUpdate = true;
      }
      tube.opacity = a;
    }
    const rgb = fluid && fluid.N > 0 ? fluidRGB(fluid) : null;
    this.core.visible = !!rgb;
    if (rgb && fluid) {
      this.coreMat.color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
      fluidOpacity(this.coreMat, fluid);
    }
  }

  dispose(): void {
    this.cock?.v.dispose();
    for (const o of [this.outlet, this.tube, this.core]) o.removeFromParent();
    this.tube.geometry.dispose();
    this.core.geometry.dispose();
  }
}

/* ---------------- stands ---------------- */

/**
 * A clamp stand (see Stand): a base plate, a steel rod up from it, and a clamp out to what it holds. It isn't hit (see
 * View.pick), so the crosshair goes through it to what's behind, but it's in the way of a sniff (see View.clearance).
 */
class StandView {
  readonly group = new THREE.Group();
  readonly parts: THREE.Mesh[];
  private base: THREE.Mesh;
  private rod: THREE.Mesh;
  private boss: THREE.Mesh;
  private arm: THREE.Mesh;
  private jaw: THREE.Mesh;

  constructor(scene: THREE.Object3D) {
    const { hx, hz, h } = STAND_BASE;
    this.base = new THREE.Mesh(new RoundedBoxGeometry(2 * hx, h, 2 * hz, 3, Math.min(3, h / 2)), darkMat);
    this.rod = new THREE.Mesh(unitCylinder, rodMat);
    this.boss = new THREE.Mesh(new RoundedBoxGeometry(9, 12, 9, 2, 1.5), darkMat);
    this.arm = new THREE.Mesh(unitBox, rodMat);
    this.jaw = new THREE.Mesh(new THREE.BoxGeometry(12, 9, 4), darkMat);
    this.parts = [this.base, this.rod, this.boss, this.arm, this.jaw];
    for (const m of this.parts) m.castShadow = m.receiveShadow = true;
    this.group.add(...this.parts);
    scene.add(this.group);
  }

  /**
   * Stand it with its base on a surface `y` high: its rod STAND_ROD tall, or if the player would rather (see
   * FITTINGS.tall), only SHORT_ROD over its clamp; and its clamp wherever it holds.
   */
  update(s: Stand, y: number): void {
    const h = STAND_BASE.h;
    this.group.position.set(s.x, 0, s.z);
    this.group.rotation.y = s.yaw;
    this.base.position.y = y + h / 2;
    const top = FITTINGS.tall ? y + STAND_ROD : Math.max(y + h + 1, s.clampY + SHORT_ROD);
    this.rod.position.y = (y + h + top) / 2;
    this.rod.scale.set(2.4, top - y - h, 2.4);
    this.boss.position.y = s.clampY;
    // the clamp's arm reaches forward, along what it holds' own z, to it
    const len = Math.max(1, Math.hypot(s.to.x - s.x, s.to.z - s.z));
    this.arm.position.set(0, s.clampY, len / 2);
    this.arm.scale.set(2.6, 2.6, len);
    this.jaw.position.set(0, s.clampY, len);
  }
}

/* ---------------- ghosts ---------------- */

/**
 * The layer a ghost is drawn on (see GhostView), apart from everything else: only the frame's main render draws it,
 * so it casts no shadow, nothing's shadow lamp light is stopped by it (see Exposer, which goes by layer 0), and it
 * hides no guide.
 */
const GHOST_LAYER = 7;
/** The outline round a ghost that can't be set down (see GhostView.outline): the red of a footprint that can't go. */
const GHOST_RED = '#e0604c';
/** How a ghost looks (see GhostView): how much of each of its materials' opacity it keeps, and its red where it can't go. */
export const GHOST: { opacity: number; least: number; red: number; redMix: number; glow: number; tint: number | null; tintMix: number } = {
  opacity: 0.55, least: 0.28, red: 0xe0604c, redMix: 0.75, glow: 0x5a686c,
  // a pale cyan it's all tinted toward, so it's told from the real thing (null for its own colors; for trying looks
  // out, from the console in a dev build)
  tint: 0xbfe8ff, tintMix: 0.6,
};

/**
 * A ghost of what's being moved (see Frame.ghost): a new, empty one of it, drawn as it would be, but see-through,
 * with nothing in it, and red where it can't be set down; not in the world (see GHOST_LAYER), and nothing to aim at.
 */
class GhostView {
  private holder = new THREE.Group();
  private key = '';
  private tool?: { t: Tool; v: ToolView };
  private scale?: { sc: Scale; v: ScaleView; flasks: FlaskView[] };
  private stands: StandView[] = [];
  /** Each material of the ghost's, as the copies it's drawn with, as it can go and as it can't; and back. */
  private copies = new Map<THREE.Material, { ok: THREE.Material; bad: THREE.Material }>();
  private originals = new Map<THREE.Material, THREE.Material>();
  private red: boolean | null = null;

  /** Its meshes, to outline (see View.render), and whether it can't rest, for the outline's red; none if it's hidden. */
  outline(): { meshes: THREE.Object3D[]; red: boolean } {
    const meshes: THREE.Object3D[] = [];
    if (this.holder.visible) this.holder.traverseVisible((o) => (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) && meshes.push(o));
    return { meshes, red: !!this.red };
  }

  constructor(scene: THREE.Scene) {
    scene.add(this.holder);
  }

  update(g: Frame['ghost'], clock: number, energies: readonly number[]): void {
    const key = (!g ? '' : g.tool ? `tool ${g.tool.kind}` : `scale ${g.scale!.load.length}`) + ` ${JSON.stringify(GHOST)}`;
    if (key !== this.key) this.build(g, key);
    this.holder.visible = !!g;
    if (!g) return;
    const none = new Set<Vessel>();
    if (this.tool) {
      const { t, v } = this.tool;
      t.pose = g.pose;
      t.valves.splice(0, t.valves.length, ...g.tool!.valves);
      // with the stopcocks it has at its spouts' tips (and so none it doesn't), as they're set
      g.tool!.cocks.forEach((c, j) => {
        const mine = t.cocks[j];
        if (!c) t.cocks[j] = null;
        else if (mine) Object.assign(mine, { valve: c.valve, angle: c.angle });
        else t.cocks[j] = { valve: c.valve, angle: c.angle };
      });
      v.update(clock, energies, none);
    }
    if (this.scale) {
      const { sc, v, flasks } = this.scale;
      sc.pose = g.pose;
      // reading just what the scale itself does, with what's on it (see Scale.reading)
      sc.tare = g.scale!.tare;
      sc.load.splice(0, sc.load.length, ...g.scale!.load);
      v.update(false, null);
      flasks.forEach((fv, i) => {
        fv.f.pose = onScale(sc, g.scale!.load[i].dx, g.scale!.load[i].dz);
        fv.update(none);
      });
    }
    while (this.stands.length < g.stands.length) this.stands.push(new StandView(this.holder));
    this.stands.forEach((v, i) => {
      const st = g.stands[i];
      v.group.visible = !!st && FITTINGS.stands;
      if (st) v.update(st.s, st.y);
    });
    this.red = !g.ok;
    this.ghostly();
  }

  /** Make a new ghost of what's moved now, if anything is, in place of the last. */
  private build(g: Frame['ghost'], key: string): void {
    this.key = key;
    for (const { ok, bad } of this.copies.values()) for (const c of [ok, bad]) c.dispose();
    this.copies.clear();
    this.originals.clear();
    this.tool?.v.dispose();
    this.scale?.v.dispose();
    for (const f of this.scale?.flasks ?? []) f.dispose();
    this.tool = this.scale = undefined;
    const none = new Map<THREE.Object3D, Pick>();
    if (g?.tool) {
      const t = new Tool(g.tool.kind, -1);
      this.tool = { t, v: new ToolView(t, this.holder, none) };
    } else if (g?.scale) {
      const sc = new Scale();
      this.scale = { sc, v: new ScaleView(sc, this.holder, none), flasks: g.scale.load.map(() => new FlaskView(new Flask(CAP), this.holder, none)) };
    }
  }

  /**
   * Put everything of the ghost's on its own layer, unlit by nothing and casting nothing, its labels hidden, each
   * material swapped for its ghost's (made the first time it's met): see-through, and red if it can't go.
   */
  private ghostly(): void {
    const copy = (m: THREE.Material, red: boolean): THREE.Material => {
      const c = m.clone();
      // a metal's ghost keeps up with the shine setting too (see metal in textures.ts), till it's disposed
      if (m.userData.metal) metal(c as THREE.MeshStandardMaterial);
      c.transparent = true;
      c.opacity = Math.max(GHOST.least, m.opacity * GHOST.opacity);
      c.depthWrite = false;
      if (c instanceof THREE.MeshPhysicalMaterial) c.transmission = 0;
      // (a little light of its own, so it shows against the dark as well as the light)
      (c as THREE.Material & { emissive?: THREE.Color }).emissive?.set(GHOST.glow);
      if (GHOST.tint !== null && !red) {
        (c as THREE.Material & { color?: THREE.Color }).color?.lerp(new THREE.Color(GHOST.tint), GHOST.tintMix);
        (c as THREE.Material & { emissive?: THREE.Color }).emissive?.set(GHOST.tint).multiplyScalar(0.35);
      }
      if (red) {
        (c as THREE.Material & { color?: THREE.Color }).color?.lerp(new THREE.Color(GHOST.red), GHOST.redMix);
        (c as THREE.Material & { emissive?: THREE.Color }).emissive?.set(GHOST.red).multiplyScalar(0.25);
      }
      this.originals.set(c, m);
      return c;
    };
    const ghostOf = (m: THREE.Material): THREE.Material => {
      const o = this.originals.get(m) ?? m;
      let got = this.copies.get(o);
      if (!got) this.copies.set(o, (got = { ok: copy(o, false), bad: copy(o, true) }));
      return this.red ? got.bad : got.ok;
    };
    this.holder.traverse((o) => {
      o.layers.set(GHOST_LAYER);
      o.castShadow = o.receiveShadow = false;
      if (o instanceof THREE.Sprite || o.userData.bent) o.visible = false;
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        const mesh = o as THREE.Mesh;
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(ghostOf) : ghostOf(mesh.material);
      }
    });
  }
}

/* ---------------- the room ---------------- */

/** How thick the hull is round the porthole (see porthole for its size and shape). */
const PORT_DEPTH = 40;

/**
 * The stars, all round the ship, far enough off that they don't move as the player walks: seen only through the
 * porthole. Kept centered on the eye (see View.render), like a sky. Most are tiny and dim, fewer middling, and a few
 * bright, each a little warm or cool, never strongly colored.
 */
function starField(): THREE.Group {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // tints a star can lean toward: blue-white, white, yellow-white, orange-white
  const tints = [[0.8, 0.88, 1], [1, 1, 1], [1, 0.95, 0.82], [1, 0.86, 0.72]];
  const layer = (count: number, size: number, dim: number, bright: number) => {
    const pos: number[] = [];
    const col: number[] = [];
    for (let i = 0; i < count; i++) {
      // evenly over the sphere
      const y = 2 * rnd() - 1;
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y) * STAR_R;
      pos.push(r * Math.cos(a), y * STAR_R, r * Math.sin(a));
      // dimmer far more often than brighter
      const b = dim + (bright - dim) * rnd() ** 2.5;
      const t = tints[Math.floor(rnd() * tints.length)];
      const k = rnd() * 0.7;
      col.push(...t.map((c) => b * (1 - k + k * c)));
    }
    return new THREE.Points(
      new THREE.BufferGeometry()
        .setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
        .setAttribute('color', new THREE.Float32BufferAttribute(col, 3)),
      new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true }),
    );
  };
  const sky = new THREE.Group();
  sky.add(layer(16000, 1, 0.12, 0.45), layer(3500, 1.4, 0.3, 0.75), layer(350, 2, 0.55, 1));
  sky.add(milkyWay(rnd));
  return sky;
}

/** How wide the Milky Way is, as the spread of its stars about its middle, in radians. */
const BAND_SPREAD = 0.13;
/**
 * How far the Milky Way's middle passes from straight out of the porthole, in radians (50°). The stars turn about that
 * line, so it stays this far off: in view only from up close to the porthole, round its edge, never across its middle.
 */
const BAND_OFF = 0.87;

/**
 * The Milky Way: a band of countless faint stars, clumped along its length, over a soft glow with a darker lane of
 * dust down its middle, round the sky, passing BAND_OFF from straight out of the porthole.
 */
function milkyWay(rnd: () => number): THREE.Group {
  // how bright the band is at a longitude: uneven, from a few waves of random phase
  const waves = [1, 2, 3, 5, 8].map((k) => ({ k, p: rnd() * Math.PI * 2, a: 1 / k }));
  const clump = (lon: number) => 0.5 + 0.5 * Math.sin(waves.reduce((t, w) => t + w.a * Math.sin(w.k * lon + w.p), 0) * 1.6);
  const band = new THREE.Group();
  // its stars, thickest along its middle
  const pos: number[] = [];
  const col: number[] = [];
  while (pos.length < 30000 * 3) {
    const lon = rnd() * Math.PI * 2;
    if (rnd() > 0.25 + 0.75 * clump(lon)) continue;
    const lat = BAND_SPREAD * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    const r = Math.cos(lat) * STAR_R;
    pos.push(r * Math.cos(lon), Math.sin(lat) * STAR_R, r * Math.sin(lon));
    const b = 0.07 + 0.25 * rnd() ** 2;
    col.push(b, b * 0.97, b * (0.9 + 0.15 * rnd()));
  }
  band.add(
    new THREE.Points(
      new THREE.BufferGeometry()
        .setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
        .setAttribute('color', new THREE.Float32BufferAttribute(col, 3)),
      new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, vertexColors: true }),
    ),
  );
  // its glow, painted round a sphere just inside the stars: longitude across, latitude down
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(c.width, c.height);
  for (let y = 0; y < c.height; y++) {
    // the canvas covers latitudes from −4 to 4 spreads
    const lat = ((y + 0.5) / c.height - 0.5) * 8 * BAND_SPREAD;
    for (let x = 0; x < c.width; x++) {
      const lon = ((x + 0.5) / c.width) * Math.PI * 2;
      const glow = Math.exp(-((lat / (1.3 * BAND_SPREAD)) ** 2)) * (0.35 + 0.65 * clump(lon));
      // the dust lane wanders a little off the middle
      const lane = 1 - 0.55 * Math.exp(-(((lat - 0.03 * Math.sin(3 * lon + 1)) / (0.25 * BAND_SPREAD)) ** 2)) * clump(lon + 1);
      const v = glow * lane;
      const i = (y * c.width + x) * 4;
      img.data[i] = 255 * v * 0.92;
      img.data[i + 1] = 255 * v * 0.9;
      img.data[i + 2] = 255 * v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const cover = 8 * BAND_SPREAD;
  const glow = new THREE.Mesh(
    // just the strip of sphere the canvas covers, either side of the band's middle
    new THREE.SphereGeometry(STAR_R * 1.01, 96, 16, 0, Math.PI * 2, Math.PI / 2 - cover / 2, cover),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide }),
  );
  glow.renderOrder = -1;
  band.add(glow);
  // tipped toward the left wall, so that its middle passes BAND_OFF from the porthole's axis (−x), whichever way the
  // stars have turned about it
  band.rotation.z = -BAND_OFF;
  return band;
}
/** How far off the stars are drawn: inside the camera's reach, outside the room's. */
const STAR_R = 6000;

/**
 * A wall w long and as tall as the room, standing on its middle, facing +z; with a hole in it if `hole` is given, in
 * the wall's own units from its middle.
 */
function wallMesh(w: number, hole?: THREE.Path): THREE.Mesh {
  const H = ROOM.y1;
  let geom: THREE.BufferGeometry;
  if (hole) {
    const shape = new THREE.Shape().moveTo(-w / 2, -H / 2).lineTo(w / 2, -H / 2).lineTo(w / 2, H / 2).lineTo(-w / 2, H / 2).lineTo(-w / 2, -H / 2);
    shape.holes.push(hole);
    geom = new THREE.ShapeGeometry(shape, 24);
  } else geom = new THREE.PlaneGeometry(w, H, 1, 1);
  // three panels from floor to ceiling, from the wall's left end
  const m = new THREE.Mesh(planeUV(geom, 'walls', -w / 2, -H / 2), wallMat());
  m.receiveShadow = true;
  return m;
}

/** The walls' paneling, shared by every wall. */
const wallMat = (() => {
  let m: THREE.MeshStandardMaterial | null = null;
  return () => (m ??= surfaceMat('walls', { metalness: 0.15, normalScale: new THREE.Vector2(0.9, 0.9) }));
})();

/** A rectangle w by h centered on (x, y), as a path. */
function rectPath<P extends THREE.Path = THREE.Path>(x: number, y: number, w: number, h: number, path?: P): P {
  const p = path ?? (new THREE.Path() as P);
  p.moveTo(x - w / 2, y - h / 2);
  p.lineTo(x + w / 2, y - h / 2);
  p.lineTo(x + w / 2, y + h / 2);
  p.lineTo(x - w / 2, y + h / 2);
  p.lineTo(x - w / 2, y - h / 2);
  return p;
}

/** A rounded rectangle w by h, with corners of radius c, centered on (x, y), drawn into `path`. */
function roundRect<P extends THREE.Path>(path: P, x: number, y: number, w: number, h: number, c: number): P {
  const [hw, hh] = [w / 2, h / 2];
  const r = Math.max(0, Math.min(c, hw, hh));
  path.moveTo(x + hw, y - hh + r);
  path.lineTo(x + hw, y + hh - r);
  path.absarc(x + hw - r, y + hh - r, r, 0, Math.PI / 2, false);
  path.lineTo(x - hw + r, y + hh);
  path.absarc(x - hw + r, y + hh - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x - hw, y - hh + r);
  path.absarc(x - hw + r, y - hh + r, r, Math.PI, (3 * Math.PI) / 2, false);
  path.lineTo(x + hw - r, y - hh);
  path.absarc(x + hw - r, y - hh + r, r, (3 * Math.PI) / 2, Math.PI * 2, false);
  return path;
}

/** The porthole's outline grown by d all round, centered on (0, y). */
function portOutline<P extends THREE.Path>(path: P, p: Porthole, y: number, d: number): P {
  return roundRect(path, 0, y, p.w + 2 * d, p.h + 2 * d, p.c + d);
}

/**
 * The left wall, with a porthole through it onto the stars (see starField) taking up `frac` of it (see porthole): a
 * frame round it, and the hull's thickness behind.
 */
function buildPort(frac: number): THREE.Group {
  const H = ROOM.y1;
  const p = porthole(frac);
  const g = new THREE.Group();
  // turned to face in, the wall's own x runs toward −z
  g.position.set(ROOM.x0, 0, (ROOM.z0 + ROOM.z1) / 2);
  g.rotation.y = Math.PI / 2;
  const w = wallMesh(PORT_WALL.w, portOutline(new THREE.Path(), p, p.cy - H / 2, 0));
  w.position.y = H / 2;
  g.add(w);
  const band = (d0: number, d1: number, depth: number, z: number, mat: THREE.Material, bevel: boolean) => {
    const shape = portOutline(new THREE.Shape(), p, p.cy, d1);
    shape.holes.push(portOutline(new THREE.Path(), p, p.cy, d0));
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel,
      bevelThickness: 4,
      bevelSize: 4,
      bevelSegments: 2,
      curveSegments: 24,
    });
    const m = new THREE.Mesh(geom, mat);
    m.position.z = z;
    g.add(m);
  };
  band(-6, 10, 6, -3, darkMat, true);
  band(0, 4, PORT_DEPTH, -PORT_DEPTH - 1, metal(new THREE.MeshStandardMaterial({ color: 0x2a302e, metalness: 0.5, roughness: 0.6 })), false);
  return g;
}

/** A ceiling fixture's diffuser: bright, with a row of louvers across it and a soft falloff to its edges. */
function diffuserTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 104;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 52, 10, 128, 52, 150);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, '#d9e4e0');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 104);
  ctx.fillStyle = 'rgba(70, 82, 80, 0.55)';
  for (let x = 16; x < 256; x += 20) ctx.fillRect(x, 0, 3, 104);
  ctx.fillRect(0, 50, 256, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A cabinet door's pull: a bar on two posts, standing out from a face at (x, y, z) whose outward normal is (nx, 0, nz). */
function pull(scene: THREE.Object3D, x: number, y: number, z: number, nx: number, nz: number): void {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = Math.atan2(nx, nz);
  const bar = new THREE.Mesh(unitCylinder, rodMat);
  bar.scale.set(2.6, 70, 2.6);
  bar.rotation.z = Math.PI / 2;
  bar.position.z = 9;
  g.add(bar);
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(unitCylinder, rodMat);
    post.scale.set(2.2, 9, 2.2);
    post.rotation.x = Math.PI / 2;
    post.position.set(s * 28, 0, 4.5);
    g.add(post);
  }
  scene.add(g);
}

function buildRoom(scene: THREE.Scene): { beacon: THREE.PointLight; lamp: THREE.Mesh } {
  const W = ROOM.x1 - ROOM.x0;
  const Dp = ROOM.z1 - ROOM.z0;
  const H = ROOM.y1;
  const cx = (ROOM.x0 + ROOM.x1) / 2;
  const cz = (ROOM.z0 + ROOM.z1) / 2;
  // the deck's plates run from the room's back left corner
  const floor = new THREE.Mesh(planeUV(new THREE.PlaneGeometry(W, Dp), 'deck', -W / 2, -Dp / 2), surfaceMat('deck', { metalness: 0.55 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cx, 0, cz);
  floor.receiveShadow = true;
  scene.add(floor);
  // lit from below by the fixtures' light coming back off everything, which nothing here models, so it glows a little
  const ceil = new THREE.Mesh(
    planeUV(new THREE.PlaneGeometry(W, Dp), 'ceiling', -W / 2, -Dp / 2),
    surfaceMat('ceiling', { emissive: 0x6c7472, glowMap: true, metalness: 0.2 }),
  );
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(cx, H, cz);
  scene.add(ceil);
  const wall = (w: number, x: number, z: number, ry: number) => {
    const m = wallMesh(w);
    m.position.set(x, H / 2, z);
    m.rotation.y = ry;
    scene.add(m);
  };
  wall(W, cx, ROOM.z0, 0);
  // the front wall has the airlock's doorway in it (see AirlockView); turned to face in, its own x runs toward −x
  const front = wallMesh(W, rectPath(cx - AIRLOCK.x, AIRLOCK.door.h / 2 - H / 2 + 0.25, AIRLOCK.door.w, AIRLOCK.door.h - 0.5));
  front.position.set(cx, H / 2, ROOM.z1);
  front.rotation.y = Math.PI;
  scene.add(front);
  // the left wall, with the porthole through it, is built apart (see buildPort)
  // the right wall, with a hole for the supply station's block (see ToolView.buildStation); turned to face in,
  // its own x runs toward +z
  const { block: bk, out } = STATION;
  const [a, b] = [toWorld(STATION_POSE, { x: bk.x0, y: -bk.y1, z: -out }), toWorld(STATION_POSE, { x: bk.x1, y: -bk.y0, z: -out })];
  const right = wallMesh(Dp, rectPath((a.z + b.z) / 2 - cz, (a.y + b.y) / 2 - H / 2, Math.abs(b.z - a.z), b.y - a.y));
  right.position.set(ROOM.x1, H / 2, cz);
  right.rotation.y = -Math.PI / 2;
  scene.add(right);
  // ceiling light fixtures: a dark frame round a glowing diffuser behind louvers
  const frameMat = metal(new THREE.MeshStandardMaterial({ color: 0x2c3231, metalness: 0.6, roughness: 0.45 }));
  const diffuser = new THREE.MeshBasicMaterial({ map: diffuserTexture(), toneMapped: false });
  for (let x = ROOM.x0 + 300; x < ROOM.x1; x += 500)
    for (let z = 350; z < ROOM.z1; z += 600) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(240, 8, 110), frameMat);
      f.position.set(x, H - 4, z);
      scene.add(f);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(220, 90), diffuser);
      p.rotation.x = Math.PI / 2;
      p.position.set(x, H - 8.5, z);
      scene.add(p);
    }
  // a dark rubber kick strip along the foot of every wall, but across the airlock's doorway
  const kickMat = new THREE.MeshStandardMaterial({ color: 0x1e2322, roughness: 0.8, metalness: 0.1 });
  const KICK = 48;
  const strip = (x0: number, x1: number, z0: number, z1: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, KICK, z1 - z0), kickMat);
    m.position.set((x0 + x1) / 2, KICK / 2, (z0 + z1) / 2);
    m.receiveShadow = true;
    scene.add(m);
  };
  const doorX = [AIRLOCK.x - AIRLOCK.door.w / 2, AIRLOCK.x + AIRLOCK.door.w / 2];
  strip(ROOM.x0, ROOM.x0 + 3, ROOM.z0, ROOM.z1);
  strip(ROOM.x1 - 3, ROOM.x1, ROOM.z0, ROOM.z1);
  strip(ROOM.x0, ROOM.x1, ROOM.z0, ROOM.z0 + 3);
  strip(ROOM.x0, doorX[0], ROOM.z1 - 3, ROOM.z1);
  strip(doorX[1], ROOM.x1, ROOM.z1 - 3, ROOM.z1);
  // the sink counters along the back wall and under the faucets, and the islands out in the room: whatever falls past
  // everything ends up on one of them, or on the floor
  const steel = surfaceMat('brushedSteel', { metalness: 0.85 });
  const doors = surfaceMat('cabinet', { metalness: 0.3 });
  const top = surfaceMat('epoxy', { metalness: 0.05 });
  const drain = surfaceMat('grate', { metalness: 0.7 });
  for (const c of COUNTERS) {
    const w = c.x1 - c.x0;
    const d = c.z1 - c.z0;
    const [x, z] = [(c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2];
    // a dark toe kick, set in under it
    const kick = new THREE.Mesh(new THREE.BoxGeometry(w - 60, KICK, d - 60), kickMat);
    kick.position.set(x, KICK / 2, z);
    scene.add(kick);
    // a cabinet, set in a little at the foot, under a dark epoxy top (the islands) or a steel one with a drain grate
    // in it (the sink counters)
    // (the shadow lamp's bench is built as the islands are, with no faucet)
    const dark = c.island || c.lamp;
    const th = dark ? 24 : 30;
    // the sink counters run into the walls, so only their fronts need setting in
    const inset = dark ? 12 : 6;
    const [bw, bd, bh] = [w - 2 * inset, d - 2 * inset, LIFT - th - KICK];
    // a whole number of doors along each face, from the kick to the top
    const [nx, nz] = [Math.max(1, Math.round(bw / 250)), Math.max(1, Math.round(bd / 250))];
    const body = new THREE.Mesh(boxUV(new THREE.BoxGeometry(bw, bh, bd), 'cabinet', { x: bw / nx, y: bh, z: bd / nz }), doors);
    body.position.set(x, KICK + bh / 2, z);
    const slab = dark
      ? new THREE.Mesh(boxUV(new THREE.BoxGeometry(w, th, d), 'epoxy'), top)
      : new THREE.Mesh(boxUV(new THREE.BoxGeometry(w, th, d), 'brushedSteel'), steel);
    slab.position.set(x, LIFT - th / 2, z);
    for (const m of [body, slab]) {
      m.receiveShadow = m.castShadow = true;
      scene.add(m);
    }
    // a pull near the top of each door, on every side that's out in the room
    const hy = KICK + bh - 34;
    const faces: [number, number][] =
      c.island ? [[0, -1], [0, 1], [-1, 0], [1, 0]]
      // (the lamp's bench is in the front left corner)
      : c.lamp ? [[0, -1], [1, 0]]
      : c.z0 === ROOM.z0 && c.x1 < ROOM.x1 ? [[0, 1]]
      : [[-1, 0]];
    for (const [fx, fz] of faces) {
      if (fz) for (let i = 0; i < nx; i++) pull(scene, x - bw / 2 + (i + 0.5) * (bw / nx), hy, z + fz * (bd / 2), 0, fz);
      else for (let i = 0; i < nz; i++) pull(scene, x + fx * (bw / 2), hy, z - bd / 2 + (i + 0.5) * (bd / nz), fx, 0);
    }
    if (dark) continue;
    const g = new THREE.Mesh(planeUV(new THREE.PlaneGeometry(w - 16, d - 16), 'grate', 0, 0), drain);
    g.rotation.x = -Math.PI / 2;
    g.position.set(x, LIFT + GRATE_LIFT, z);
    g.receiveShadow = true;
    scene.add(g);
  }
  // an emergency beacon over the door, turning slowly
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 10), new THREE.MeshStandardMaterial({ color: 0x5a1010, emissive: 0xff2010, emissiveIntensity: 0.6 }));
  lamp.position.set(cx, H - 120, ROOM.z1 - 16);
  scene.add(lamp);
  const beacon = new THREE.PointLight(0xff2a14, 0, 2600, 1.4);
  beacon.position.copy(lamp.position).add(new THREE.Vector3(0, 0, -30));
  scene.add(beacon);
  return { beacon, lamp };
}

/** How far in front of the player's eyes, in the pod, the message projected on its front is, and how wide. */
const MESSAGE_AT = 44;
const MESSAGE_W = 58;
/** The message's canvas: how wide, its margins, and how far its OK button is from its bottom right. */
const MSG_PX = 1280;
const MSG_PAD = 44;
const OK_PX = { w: 170, h: 64 };

/** Text wrapped to fit `w` pixels in the canvas's current font, by words; explicit newlines and indents kept. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, w: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const indent = /^ */.exec(para)![0];
    let line = indent;
    for (const word of para.slice(indent.length).split(' ')) {
      const next = line.trim() ? `${line} ${word}` : line + word;
      if (line.trim() && ctx.measureText(next).width > w) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

/**
 * The notice (see intro/notice.ts) as light projected on the inside of the pod's front: pale blue text on a faint
 * glow, with room at the bottom right for the OK button, which is its own mesh. Returns the canvas, laid out to fit.
 */
function messageCanvas(blocks: readonly Block[]): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const sans = (wt: number, px: number) => `${wt} ${px}px "Schibsted Grotesk", sans-serif`;
  const mono = (px: number) => `${px}px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
  const inner = MSG_PX - 2 * MSG_PAD;
  type Line = { text: string; font: string; color: string; y: number };
  const lines: Line[] = [];
  const rules: number[] = [];
  const boxes: { y0: number; y1: number }[] = [];
  let y = MSG_PAD;
  for (const b of blocks) {
    if (b.kind === 'hr') {
      y += 16;
      rules.push(y);
      y += 18;
      continue;
    }
    if (b.kind === 'list') {
      y += 30;
      continue;
    }
    const [font, size, color, gap] =
      b.kind === 'brand' ? [sans(600, 24), 24, '#8cc4ff', 14]
      : b.kind === 'h' ? [sans(600, 38), 38, '#f2f8ff', 8]
      : b.kind === 'pre' ? [mono(21), 21, '#cfe7ff', 12]
      : b.kind === 'small' ? [sans(400, 19), 19, '#a9c6e6', 8]
      : [sans(400, 25), 25, '#dcecff', 8];
    ctx.font = font;
    const pad = b.kind === 'pre' ? 14 : 0;
    const y0 = y;
    y += pad;
    for (const t of wrapText(ctx, b.text, inner - 2 * pad)) {
      lines.push({ text: t, font, color, y: y + size * 0.8 });
      y += size * 1.38;
    }
    y += pad;
    if (b.kind === 'pre') boxes.push({ y0, y1: y });
    y += gap;
  }
  y += OK_PX.h + MSG_PAD;
  c.width = MSG_PX;
  c.height = Math.ceil(y);
  // a faint glow where the light falls, brighter at the middle
  const g = ctx.createRadialGradient(c.width / 2, c.height / 2, 0, c.width / 2, c.height / 2, c.height * 0.75);
  g.addColorStop(0, 'rgba(40, 110, 200, 0.30)');
  g.addColorStop(1, 'rgba(20, 70, 150, 0.16)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(0, 0, c.width, c.height, 28);
  ctx.fill();
  ctx.strokeStyle = 'rgba(140, 196, 255, 0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = 'rgba(120, 180, 255, 0.14)';
  for (const bx of boxes) {
    ctx.beginPath();
    ctx.roundRect(MSG_PAD, bx.y0, inner, bx.y1 - bx.y0, 10);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(140, 196, 255, 0.35)';
  for (const r of rules) ctx.fillRect(MSG_PAD, r, inner, 2);
  ctx.textBaseline = 'alphabetic';
  for (const l of lines) {
    ctx.font = l.font;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, l.font.includes('monospace') ? MSG_PAD + 14 : MSG_PAD, l.y);
  }
  return c;
}

/** The OK button's face, lit brighter when the crosshair is on it. */
function okTexture(hot: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = OK_PX.w;
  c.height = OK_PX.h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = hot ? 'rgba(110, 180, 255, 0.85)' : 'rgba(60, 130, 230, 0.6)';
  ctx.beginPath();
  ctx.roundRect(2, 2, c.width - 4, c.height - 4, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(200, 228, 255, 0.9)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 32px "Schibsted Grotesk", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('OK', c.width / 2, c.height / 2 + 1);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** How the airlock looks just now (see AirlockView.update). */
export interface AirlockLook {
  /** How far open the doors are, 0 to 1. */
  door: number;
  /** How far up the pod's front has slid, 0 (shut) to 1. */
  front: number;
  /** How far the room's lights are shut out by the pod, 1 while it's shut: only its emergency lights show inside. */
  dark: number;
  /** Whether the message shows on the inside of its front, with its OK button. */
  message: boolean;
  /** Whether the crosshair is on the OK button. */
  okHot: boolean;
  /**
   * What the message says: the notice that wakes the player, with the litres on board of each of SUPPLIES; or, once
   * there's enough, the one welcoming them to Mu Ceti.
   */
  notice: { arrival: true } | { arrival: false; litres: readonly number[] };
  /** Whether the green lamp over the doorway is lit: it flashes while the doors stand open to sleep. */
  lamp: boolean;
  /** Whether the pod is in the white void of Mu Ceti, at the end, with nothing of the lab to be seen (see ARRIVAL). */
  arrival: boolean;
}

/**
 * The airlock (see airlock.ts): its chamber behind the front wall, the doorway's sides, the two doors that slide
 * apart into the wall, and the standing cryopod at the back, with the message projected inside its front, in front of the face of
 * whoever's in it. The doorway itself is a hole in the room's front wall (see buildRoom).
 */
class AirlockView {
  private doors: THREE.Mesh[] = [];
  private front = new THREE.Group();
  private message!: THREE.Mesh;
  private ok: THREE.Mesh;
  /** The pod, which the message hangs in, and what the message says now (see setMessage). */
  private pod: THREE.Group;
  private said = '';
  private okTex = [okTexture(false), okTexture(true)];
  private lamp: THREE.MeshStandardMaterial;
  private lampGlow: THREE.Sprite;
  private eye: number;
  private last: AirlockLook | null = null;

  constructor(scene: THREE.Scene, pickables: Map<THREE.Object3D, Pick>, eye: number) {
    const { x, w, d, h, wall, door } = AIRLOCK;
    const z1 = ROOM.z1;
    const g = new THREE.Group();
    const plain = metal(new THREE.MeshStandardMaterial({ color: 0x737a78, roughness: 0.42, metalness: 0.6 }));
    const hidden = new THREE.MeshBasicMaterial({ visible: false });
    // the chamber, seen from inside: plain gray metal, on the lab's deck; its front is the wall with the doorway, below
    const [walls, floor] = [metal(plain.clone()), surfaceMat('deck', { metalness: 0.55, side: THREE.BackSide })];
    walls.side = THREE.BackSide;
    const room = new THREE.Mesh(boxUV(new THREE.BoxGeometry(w, h, d), 'walls', { z: 440 }), [walls, walls, walls, floor, walls, hidden]);
    room.position.set(x, h / 2, z1 + wall + d / 2);
    g.add(room);
    const shape = rectPath(0, h / 2, w, h, new THREE.Shape());
    shape.holes.push(rectPath(0, door.h / 2 + 0.25, door.w, door.h - 0.5));
    const inside = new THREE.Mesh(new THREE.ShapeGeometry(shape), plain);
    inside.position.set(x, 0, z1 + wall);
    g.add(inside);
    // red lights in its ceiling: lenses and their glow (not lights, which would cost every surface in the lab)
    const red = new THREE.MeshStandardMaterial({ color: 0x3a0a08, emissive: 0xff2a1a, emissiveIntensity: 1.4 });
    for (const side of [-1, 1]) {
      const at = new THREE.Vector3(x + side * (w / 4), h - 3, z1 + wall + d / 2);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(46, 6, 22), red);
      lens.position.copy(at);
      g.add(lens);
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glowTexture(2), color: 0xff2a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
      );
      glow.scale.set(160, 160, 1);
      glow.position.copy(at).add(new THREE.Vector3(0, -12, 0));
      g.add(glow);
    }
    // the doorway's sides and top, through the wall's thickness: planes only, with nothing lying in either wall's face
    const jambMat = metal(darkMat.clone());
    jambMat.side = THREE.DoubleSide;
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(wall, door.h).rotateY(Math.PI / 2), jambMat);
      m.position.set(x + (side * door.w) / 2, door.h / 2, z1 + wall / 2);
      g.add(m);
    }
    const lintel = new THREE.Mesh(new THREE.PlaneGeometry(door.w, wall).rotateX(Math.PI / 2), jambMat);
    lintel.position.set(x, door.h, z1 + wall / 2);
    g.add(lintel);
    // and its sill, the deck through the wall's thickness, between the lab's floor and the chamber's, so nothing shows
    // through under the doors
    const sill = new THREE.Mesh(planeUV(new THREE.PlaneGeometry(door.w, wall), 'deck', -door.w / 2, -wall / 2), surfaceMat('deck', { metalness: 0.55 }));
    sill.rotation.x = -Math.PI / 2;
    sill.position.set(x, 0, z1 + wall / 2);
    sill.receiveShadow = true;
    g.add(sill);
    // the doors, each half the doorway, sliding apart into the wall, with a dark gasket down the edge where they meet;
    // and another pair, just like them, across the chamber's far end, always shut, to the outside
    const doorMat = metal(new THREE.MeshPhysicalMaterial({ color: 0xa3ada9, roughness: 0.45, metalness: 0.35, clearcoat: 0.3 }));
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.6 });
    const gasketMat = new THREE.MeshStandardMaterial({ color: 0x141817, roughness: 0.85 });
    const half = (side: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(door.w / 2, door.h, 12), doorMat);
      m.userData.side = side;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(door.w / 2 - 2, 26, 14), stripeMat);
      stripe.position.y = -door.h / 2 + 120;
      m.add(stripe);
      const gasket = new THREE.Mesh(new THREE.BoxGeometry(1.5, door.h, 13), gasketMat);
      gasket.position.x = (-side * door.w) / 4 + side * 0.75;
      m.add(gasket);
      return m;
    };
    for (const side of [-1, 1]) {
      const m = half(side);
      m.position.set(x, door.h / 2, z1 + wall / 2);
      this.doors.push(m);
      g.add(m);
      const far = half(side);
      far.position.set(x + (side * door.w) / 4, door.h / 2, z1 + wall + d - 6);
      g.add(far);
    }
    // the green lamp over the doorway, on the lab's side: a lens in a dark housing, and a glow round it (a glow, not a
    // light, since every light in the scene costs every surface it might fall on)
    const housing = new THREE.Mesh(new THREE.BoxGeometry(70, 30, 12), darkMat);
    housing.position.set(x, door.h + 70, z1 - 6);
    g.add(housing);
    this.lamp = new THREE.MeshStandardMaterial({ color: 0x15361c, emissive: 0x3dff6a, emissiveIntensity: 0 });
    const lens = new THREE.Mesh(new THREE.BoxGeometry(56, 18, 4), this.lamp);
    lens.position.set(x, door.h + 70, z1 - 13);
    g.add(lens);
    this.lampGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture(2), color: 0x3dff6a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.lampGlow.scale.set(220, 220, 1);
    this.lampGlow.position.set(x, door.h + 70, z1 - 20);
    g.add(this.lampGlow);
    // the pod: a plinth, a metal shell, its body round all but its door, under a whole dome, and its door: POD.arc of
    // the body's round, facing the lab, hinged on its edge toward +x, swinging out
    const shell = metal(new THREE.MeshStandardMaterial({ color: 0x8c9692, roughness: 0.45, metalness: 0.35, side: THREE.DoubleSide }));
    const pod = new THREE.Group();
    pod.position.set(POD.x, 0, POD.z);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(POD.r + 10, POD.r + 14, POD.base, 48), darkMat);
    plinth.position.y = POD.base / 2;
    pod.add(plinth);
    const body = POD.top - POD.base;
    // three.js puts theta 0 at +z, and the door faces the lab, −z: theta π
    const [d0, d1] = [Math.PI - POD.arc / 2, Math.PI + POD.arc / 2];
    const back = new THREE.Mesh(new THREE.CylinderGeometry(POD.r + 2, POD.r + 2, body, 48, 1, true, d1, 2 * Math.PI - POD.arc), shell);
    back.position.y = POD.base + body / 2;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(POD.r + 2, 48, 16, 0, 2 * Math.PI, 0, Math.PI / 2), shell);
    dome.position.y = POD.top;
    pod.add(back, dome);
    const band = new THREE.Mesh(new THREE.TorusGeometry(POD.r + 3, 3, 8, 48).rotateX(Math.PI / 2), darkMat);
    band.position.y = POD.top;
    pod.add(band);
    const hinge = new THREE.Vector3(POD.r * Math.sin(d0), 0, POD.r * Math.cos(d0));
    const leaf = new THREE.Mesh(new THREE.CylinderGeometry(POD.r, POD.r, body, 16, 1, true, d0, POD.arc), shell);
    leaf.castShadow = true;
    leaf.position.set(-hinge.x, POD.base + body / 2, -hinge.z);
    this.front.position.copy(hinge);
    this.front.add(leaf);
    pod.add(this.front);
    // two dim emergency lights in the pod's ceiling, either side, a little in front of the face: the only light while
    // it's shut (see View.render)
    for (const side of [-1, 1]) {
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(3, 12, 8),
        new THREE.MeshStandardMaterial({ color: 0x5a3010, emissive: 0xff9a3c, emissiveIntensity: 0.8 }),
      );
      const at = new THREE.Vector3(side * 36, POD.top + 25, -40);
      bulb.position.copy(at);
      pod.add(bulb);
      const light = new THREE.PointLight(0xff9a3c, 300, 300, 2);
      light.position.copy(at).add(new THREE.Vector3(0, -8, 0));
      pod.add(light);
    }
    // the message, projected on the inside of the front, in front of the face, facing in (see setMessage), with its OK
    // button
    this.pod = pod;
    this.eye = eye;
    const unit = MESSAGE_W / MSG_PX;
    this.ok = new THREE.Mesh(
      new THREE.PlaneGeometry(OK_PX.w * unit, OK_PX.h * unit),
      new THREE.MeshBasicMaterial({ map: this.okTex[0], transparent: true, depthWrite: false, toneMapped: false }),
    );
    pod.add(this.ok);
    pickables.set(this.ok, { kind: 'wake' });
    this.setMessage(notice());
    // the pod is all that's left at Mu Ceti (see View.renderArrival)
    pod.traverse((o) => o.layers.enable(VOID_LAYER));
    g.add(pod);
    scene.add(g);
  }

  /** Project these blocks as the message, its OK button at its bottom right. */
  private setMessage(blocks: readonly Block[]): void {
    if (this.message) {
      this.message.removeFromParent();
      this.message.geometry.dispose();
      const m = this.message.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
    }
    const tex = new THREE.CanvasTexture(messageCanvas(blocks));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const img = tex.image as HTMLCanvasElement;
    const mh = (MESSAGE_W * img.height) / img.width;
    const msgMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
    this.message = new THREE.Mesh(new THREE.PlaneGeometry(MESSAGE_W, mh), msgMat);
    // it hangs a little low, so the eyes start on its heading and look down to OK; a short one, at the eyes
    const cy = this.eye + Math.min(27, 2 + mh / 2) - mh / 2;
    this.message.position.set(0, cy, -MESSAGE_AT);
    this.message.layers.set(this.ok.layers.mask === 1 ? 0 : 1);
    this.pod.add(this.message);
    const unit = MESSAGE_W / MSG_PX;
    this.ok.position.set(MESSAGE_W / 2 - (MSG_PAD + OK_PX.w / 2) * unit, cy - mh / 2 + (MSG_PAD + OK_PX.h / 2) * unit, -MESSAGE_AT + 0.3);
  }

  update(a: AirlockLook): void {
    const said = a.notice.arrival ? 'arrival' : a.notice.litres.map((l) => l.toFixed(2)).join(' ');
    if (said !== this.said) {
      this.said = said;
      this.setMessage(a.notice.arrival ? arrival() : notice(a.notice.litres));
    }
    const l = this.last;
    if (l && l.door === a.door && l.front === a.front && l.dark === a.dark && l.message === a.message && l.okHot === a.okHot && l.lamp === a.lamp) return;
    this.last = { ...a };
    this.lamp.emissiveIntensity = a.lamp ? 1.6 : 0;
    this.lampGlow.visible = a.lamp;
    const { x, door } = AIRLOCK;
    for (const m of this.doors) m.position.x = x + m.userData.side * (door.w / 4 + a.door * (door.w / 2 + 6));
    // its door swings out on its hinge
    this.front.rotation.y = -a.front * POD.swing;
    // off its layer it's neither drawn nor hit by the crosshair
    for (const m of [this.message, this.ok]) m.layers.set(a.message ? 0 : 1);
    (this.ok.material as THREE.MeshBasicMaterial).map = this.okTex[a.okHot ? 1 : 0];
  }
}

/** How high the middle of the alarms' silence button's plate is: about chest height. */
const ALARM_Y = 480;

/** The face of the silence button's plate: hazard stripes round the edge, and what it's for. */
function alarmPlateTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 220;
  c.height = 300;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d9b42a';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#1b1d1c';
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, c.width, c.height);
  ctx.rect(16, 16, c.width - 32, c.height - 32);
  ctx.clip('evenodd');
  for (let x = -c.height; x < c.width; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, c.height);
    ctx.lineTo(x + 14, c.height);
    ctx.lineTo(x + 14 + c.height, 0);
    ctx.lineTo(x + c.height, 0);
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = '#3a403e';
  ctx.fillRect(16, 16, c.width - 32, c.height - 32);
  ctx.fillStyle = '#e7ebe6';
  ctx.font = '600 30px "Schibsted Grotesk", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ALARM', c.width / 2, 52);
  ctx.fillText('SILENCE', c.width / 2, c.height - 48);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * The alarms' silence button, on the wall under the beacon at chest height: a plate with a big red button, which
 * stays pushed in while the alarms are silenced, and a lamp over it that glows amber while they are.
 */
class AlarmButton {
  private button: THREE.Mesh;
  private lamp: THREE.MeshStandardMaterial;
  private off: boolean | null = null;

  constructor(scene: THREE.Scene, pickables: Map<THREE.Object3D, Pick>) {
    const g = new THREE.Group();
    // on the front wall, facing into the room
    g.position.set((ROOM.x0 + ROOM.x1) / 2, ALARM_Y, ROOM.z1);
    g.rotation.y = Math.PI;
    const face = new THREE.MeshStandardMaterial({ map: alarmPlateTexture(), roughness: 0.6, metalness: 0.2 });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(110, 150, 8).translate(0, 0, 4), [darkMat, darkMat, darkMat, darkMat, face, darkMat]);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(27, 29, 6, 32).rotateX(Math.PI / 2).translate(0, 0, 11), darkMat);
    this.button = new THREE.Mesh(
      new THREE.CylinderGeometry(21, 22, 14, 32).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xb3221a, roughness: 0.35, metalness: 0.05 }),
    );
    this.lamp = new THREE.MeshStandardMaterial({ color: 0x6b5520, emissive: 0xffa21a, emissiveIntensity: 0 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 10), this.lamp);
    lamp.position.set(0, 34, 9);
    for (const m of [plate, collar, this.button, lamp]) {
      m.castShadow = m.receiveShadow = true;
      g.add(m);
      pickables.set(m, { kind: 'alarm' });
    }
    scene.add(g);
  }

  update(off: boolean): void {
    if (off === this.off) return;
    this.off = off;
    this.button.position.z = off ? 12 : 18;
    this.lamp.emissiveIntensity = off ? 1.6 : 0;
  }
}

/** The blinds button's face: a dark plate with BLINDS under where the button goes, small and muted. */
function blindsPlateTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 120;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#3b4240';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#9aa4a0';
  ctx.font = '500 17px "Schibsted Grotesk", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('BLINDS', c.width / 2, c.height - 26);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * The porthole's blinds: a plain little button on the wall beside it, at chest height, which stays pushed in while
 * they're shut; and the blinds themselves, solid black across the porthole, just behind its frame.
 */
class BlindsButton {
  private button: THREE.Mesh;
  private blind: THREE.Mesh;
  private shut: boolean | null = null;

  constructor(scene: THREE.Scene, pickables: Map<THREE.Object3D, Pick>) {
    const p = porthole(PORT_FRAC);
    // in the porthole's frame (see buildPort): x along the wall toward −z, y up, z out into the room
    const g = new THREE.Group();
    g.position.set(ROOM.x0, 0, (ROOM.z0 + ROOM.z1) / 2);
    g.rotation.y = Math.PI / 2;
    this.blind = new THREE.Mesh(new THREE.ShapeGeometry(portOutline(new THREE.Shape(), p, p.cy, 2), 24), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    this.blind.position.z = -1.5;
    g.add(this.blind);
    // to the right of the porthole as you face it
    const at = new THREE.Group();
    at.position.set(p.w / 2 + 90, ALARM_Y, 0);
    const face = new THREE.MeshStandardMaterial({ map: blindsPlateTexture(), roughness: 0.7, metalness: 0.2 });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(42, 56, 4).translate(0, 0, 2), [darkMat, darkMat, darkMat, darkMat, face, darkMat]);
    this.button = new THREE.Mesh(
      new THREE.CylinderGeometry(8, 8.5, 6, 24).rotateX(Math.PI / 2),
      metal(new THREE.MeshStandardMaterial({ color: 0x8a948f, roughness: 0.5, metalness: 0.3 })),
    );
    this.button.position.y = 6;
    for (const m of [plate, this.button]) {
      m.castShadow = m.receiveShadow = true;
      at.add(m);
      pickables.set(m, { kind: 'blinds' });
    }
    g.add(at);
    scene.add(g);
  }

  update(shut: boolean): void {
    if (shut === this.shut) return;
    this.shut = shut;
    this.blind.visible = shut;
    this.button.position.z = shut ? 5 : 7;
  }
}

/** A tile of the mitts' quilting (see MittsView), as a color map, and as a bump map: puffed up between its stitches. */
function quiltTexture(bump: boolean): THREE.CanvasTexture {
  const N = 64;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d')!;
  if (bump) {
    // each diamond puffed up in its middle, down at its stitches
    const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N * 0.55);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#808080');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, N, N);
  } else {
    ctx.fillStyle = '#a39887';
    ctx.fillRect(0, 0, N, N);
    // a little weave
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = `rgba(${Math.random() < 0.5 ? '255, 250, 240' : '40, 32, 24'}, 0.06)`;
      ctx.fillRect(Math.random() * N, Math.random() * N, 2, 1);
    }
  }
  // the stitches, corner to corner, so the tiles make diamonds
  ctx.strokeStyle = bump ? '#202020' : 'rgba(70, 60, 48, 0.55)';
  ctx.lineWidth = bump ? 4 : 2;
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of [[0, 0, N, N], [N, 0, 0, N], [-N / 2, N / 2, N / 2, -N / 2], [N / 2, N * 1.5, N * 1.5, N / 2], [N / 2, -N / 2, N * 1.5, N / 2], [-N / 2, N / 2, N / 2, N * 1.5]]) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  if (!bump) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  // (a diamond to every 22 units of mitt: the extruded mitt's faces are mapped in world units)
  t.repeat.set(1 / 22, 1 / 22);
  return t;
}

/**
 * A heat-proof mitt's outline, as it hangs, cuff up: in world units, x across (its thumb out to +x), y up from its top,
 * which the cuff covers, down to its fingertips about 100 below.
 */
function mittShape(): THREE.Shape {
  const m = new THREE.Shape();
  m.moveTo(-19, 0);
  m.lineTo(19, 0);
  m.lineTo(20.5, -30);
  // the thumb, out to the side and down
  m.quadraticCurveTo(29, -33, 33, -46);
  m.quadraticCurveTo(36, -59, 28, -61);
  m.quadraticCurveTo(24, -61.5, 22, -55);
  // and round the fingers
  m.lineTo(22, -76);
  m.absarc(0, -76, 22, 0, Math.PI, true);
  m.lineTo(-21, -40);
  m.lineTo(-19, 0);
  return m;
}

/**
 * The heat-proof mitts, on the outer face of the equipment cabinet's right end, a pace in from its front (past the
 * back counter, so nothing stands in front of them), at chest height: two small steel hooks on a plate, and a pair
 * of padded mitts hanging from them by loops at their cuffs, quilted gray-tan with darker cuffs, the near one overlapping
 * the far a little, each a little askew. Worn, the mitts are neither drawn nor hit, and the bare hooks are what's
 * clicked to hang them back up. Hooks, plate and mitts are all one thing for the crosshair (`{ kind: 'mitts' }`); none of
 * it is in anything's way, flat against the cabinet.
 */
class MittsView {
  private pair = new THREE.Group();
  private worn: boolean | null = null;

  constructor(scene: THREE.Scene, pickables: Map<THREE.Object3D, Pick>) {
    const g = new THREE.Group();
    // facing +x, into the room: in g, x runs along the cabinet's end toward its back, y up, z out from it
    g.position.set(CABINET.x1, 0, CABINET.z1 - 60);
    g.rotation.y = Math.PI / 2;
    const pick = (m: THREE.Mesh) => {
      m.castShadow = m.receiveShadow = true;
      pickables.set(m, { kind: 'mitts' });
      return m;
    };
    // the plate, and two hooks out from it, each turning up at its end, the right one longer, so the mitt on it hangs
    // over the left one's a little
    const TOP = 610;
    const HOOK_Y = TOP - 11;
    const steel = metal(new THREE.MeshStandardMaterial({ color: 0xa3aba8, metalness: 0.85, roughness: 0.32 }));
    const plate = pick(new THREE.Mesh(new RoundedBoxGeometry(62, 22, 3, 2, 1.2), steel));
    plate.position.set(0, TOP - 11, 1.5);
    g.add(plate);
    // (each mitt: where its hook is across the plate, how far out it hangs, how askew, and which hand it is)
    const MITTS = [
      { x: -15, z: 8, lean: -0.05, hand: -1 },
      { x: 15, z: 21, lean: 0.08, hand: 1 },
    ];
    for (const { x, z } of MITTS) {
      const reach = z + 4;
      const arm = pick(new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, reach - 3, 12).rotateX(Math.PI / 2), steel));
      arm.position.set(x, HOOK_Y, (3 + reach) / 2);
      const tip = pick(new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 7, 12), steel));
      tip.position.set(x, HOOK_Y + 3, reach);
      const knob = pick(new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 8), steel));
      knob.position.set(x, HOOK_Y + 6.5, reach);
      g.add(arm, tip, knob);
    }

    // the mitts, each hanging from its loop on its hook
    const cloth = new THREE.MeshStandardMaterial({ map: quiltTexture(false), bumpMap: quiltTexture(true), bumpScale: 1.5, roughness: 0.95, metalness: 0 });
    const cuffMat = new THREE.MeshStandardMaterial({ color: 0x5a4f44, roughness: 0.9, metalness: 0 });
    const loopMat = new THREE.MeshStandardMaterial({ color: 0x3e3730, roughness: 0.85, metalness: 0 });
    const body = new THREE.ExtrudeGeometry(mittShape(), { depth: 7, bevelEnabled: true, bevelThickness: 2.5, bevelSize: 2.5, bevelSegments: 3, curveSegments: 18 });
    body.translate(0, -8, -3.5);
    // (over the top of the mitt, bevel and all)
    const cuff = new RoundedBoxGeometry(46, 23, 14, 3, 5);
    cuff.translate(0, -15.5, 0);
    const loop = new THREE.TorusGeometry(5, 1.1, 8, 20);
    for (const { x, z, lean, hand } of MITTS) {
      const m = new THREE.Group();
      // (hung from where its loop meets its hook)
      m.position.set(x, HOOK_Y - 1.5, z);
      m.rotation.z = lean;
      const b = pick(new THREE.Mesh(body, cloth));
      b.scale.x = hand;
      m.add(b, pick(new THREE.Mesh(cuff, cuffMat)), pick(new THREE.Mesh(loop, loopMat)));
      this.pair.add(m);
    }
    g.add(this.pair);
    scene.add(g);
  }

  update(worn: boolean): void {
    if (worn === this.worn) return;
    this.worn = worn;
    // (worn, off their hook: neither drawn, nor outlined, nor hit)
    this.pair.visible = !worn;
    this.pair.traverse((o) => (worn ? o.layers.set(1) : o.layers.set(0)));
  }
}

/**
 * The faucets: a manifold along a wall, with each of its faucets a pipe out over the counter; and on each island, a
 * chrome riser up from the counter with a pipe out over it. Each turns down at an elbow to its spout, with its valve
 * on that drop: a handwheel of its color (the solvent's clear, see View.update).
 */
function buildFaucets(
  scene: THREE.Scene,
  faucets: readonly FaucetSpot[],
  pickables: Map<THREE.Object3D, Pick>,
): { mats: THREE.MeshPhysicalMaterial[]; bars: THREE.MeshPhysicalMaterial[]; notes: Label[]; levers: THREE.Group[] } {
  if (!faucets.length) return { mats: [], bars: [], notes: [], levers: [] };
  const g = new THREE.Group();
  const at = (p: Vec3) => new THREE.Vector3(p.x, p.y, p.z);
  const onWall = faucets.filter((fa) => !fa.base);
  const out = onWall.length
    ? new THREE.Vector3(onWall[0].spout.x - onWall[0].wall.x, 0, onWall[0].spout.z - onWall[0].wall.z).normalize()
    : new THREE.Vector3();
  if (onWall.length) {
    const first = at(onWall[0].wall);
    const last = at(onWall[onWall.length - 1].wall);
    const along = last.clone().sub(first).normalize().multiplyScalar(60);
    rod(g, chromeMat, first.clone().sub(along), last.clone().add(along), 6);
    // the manifold's end caps, and brackets holding it to the wall
    for (const [end, s] of [[first, -1], [last, 1]] as const) {
      const cap = new THREE.Mesh(unitSphere, chromeMat);
      cap.position.copy(end).addScaledVector(along, s);
      cap.scale.setScalar(6);
      g.add(cap);
      const foot = end.clone().addScaledVector(along, s * 0.5);
      rod(g, darkMat, foot.clone().addScaledVector(out, -12), foot, 3);
      const plate = new THREE.Mesh(unitCylinder, darkMat);
      plate.position.copy(foot).addScaledVector(out, -12);
      plate.scale.set(12, 3, 12);
      plate.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), out);
      g.add(plate);
    }
  }
  const notes: Label[] = [];
  const levers: THREE.Group[] = [];
  const bars: THREE.MeshPhysicalMaterial[] = [];
  const mats = faucets.map(({ wall, spout, base }, i) => {
    const elbow = new THREE.Vector3(spout.x, wall.y, spout.z);
    pickables.set(rod(g, chromeMat, at(wall), elbow, 3.5), { kind: 'faucet', i });
    pickables.set(rod(g, chromeMat, elbow, new THREE.Vector3(spout.x, spout.y + 6, spout.z), 3), { kind: 'faucet', i, spout: true });
    if (base) {
      // a riser up from a flange on the counter, rounded over at its top
      pickables.set(rod(g, chromeMat, at(base), at(wall), 6), { kind: 'faucet', i });
      const flange = new THREE.Mesh(unitCylinder, chromeMat);
      flange.position.set(base.x, base.y + 1.5, base.z);
      flange.scale.set(16, 3, 16);
      g.add(flange);
      pickables.set(flange, { kind: 'faucet', i });
      const top = new THREE.Mesh(unitSphere, chromeMat);
      top.position.copy(at(wall));
      top.scale.setScalar(6);
      g.add(top);
      pickables.set(top, { kind: 'faucet', i });
    } else {
      // a collar where it leaves the manifold
      const collar = new THREE.Mesh(unitCylinder, chromeMat);
      collar.position.copy(at(wall)).addScaledVector(out, 7);
      collar.scale.set(5, 6, 5);
      collar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), out);
      g.add(collar);
      pickables.set(collar, { kind: 'faucet', i });
    }
    notes.push(new Label(g, elbow.clone().setY(elbow.y + 16 + LABEL_H / 2)));
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(5, 4, 7, 16), chromeMat);
    tip.position.set(spout.x, spout.y + 3.5, spout.z);
    g.add(tip);
    pickables.set(tip, { kind: 'faucet', i, spout: true });
    // the elbow, plain chrome like the rest of the pipe
    const joint = new THREE.Mesh(unitSphere, chromeMat);
    joint.position.copy(elbow);
    joint.scale.setScalar(3.5);
    g.add(joint);
    pickables.set(joint, { kind: 'faucet', i });
    // its valve on the drop, facing the way the pipe reaches out: a handwheel in its fluid's color (see View.update),
    // its bar contrasting with it, on a short dark hub out from the drop
    const mat = new THREE.MeshPhysicalMaterial({ roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
    const bar = new THREE.MeshPhysicalMaterial({ roughness: 0.35, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2 });
    const valve = new THREE.Group();
    const pose = faucetValvePose({ spout, wall });
    valve.position.copy(at(pose));
    valve.rotation.y = pose.yaw;
    const stand = FAUCET_VALVE.pipe + VALVE_WHEEL.gap;
    const hub = rod(valve, darkMat, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, stand + 0.2), 2.2);
    pickables.set(hub, { kind: 'faucet', i, valve: true });
    const wheel = handwheel(mat, mat, bar);
    wheel.position.z = stand;
    valve.add(wheel);
    wheel.traverse((m) => m instanceof THREE.Mesh && pickables.set(m, { kind: 'faucet', i, valve: true }));
    g.add(valve);
    levers.push(wheel);
    bars.push(bar);
    return mat;
  });
  scene.add(g);
  return { mats, bars, notes, levers };
}

/* ---------------- the view ---------------- */

/**
 * The part a pick is on, to outline just that: one of a tool's tanks, valves or spouts, the rest of a tool for its
 * body, a flask, a scale. A spout and the hose pulled out of it are one part, nozzle too, and so are a faucet's
 * spout and its hose; its valve (its handwheel, with the hub it's on) is a part too, and the pipe from the wall
 * stands for the whole faucet. The supply station, built into the
 * wall, is outlined a part at a time as ever: its funnel, its reservoir's window, or one of its two faucets (its
 * spout's pipe, with its valve); its plate, nothing. Of the shadow lamp, which stays where it is too, only its button
 * is. Null for nothing.
 */
function partOf(p: Pick): unknown {
  switch (p.kind) {
    case 'flask': return p.f;
    case 'tool': {
      const { t } = p;
      if (p.part === 'button') return `tool ${t.id} button`;
      if (t.kind === 'shadowlamp') return null;
      if (p.part === 'tank') return `tool ${t.id} tank ${p.k}`;
      // (a spout is the tool's: the left button there picks the tool up, and C pulls hoses out wherever the crosshair is)
      if (p.part === 'spout') return t.shape.fixed ? null : t;
      if (p.part === 'cock') return `tool ${t.id} cock ${p.k}`;
      if (p.part === 'valve') return `tool ${t.id} valve ${p.k}`;
      return t.shape.fixed ? null : t;
    }
    case 'scale': return p.sc;
    case 'hose': {
      const m = p.h.on;
      // (only a stopcock on its end is hit, a part of its own, as one at the spout's tip is)
      if (p.cock) return 'tool' in m ? `tool ${m.tool.id} end ${m.spout}` : `faucet ${m.faucet} end`;
      return null;
    }
    // (its spout is just the faucet: the left button does nothing on either)
    case 'faucet': return p.valve ? `faucet ${p.i} valve` : p.cock ? `faucet ${p.i} cock` : `faucet ${p.i}`;
    default: return p.kind;
  }
}

/**
 * The whole thing a pick's mesh is part of, outlined faintly round the part: a tool for any of its parts, a faucet for
 * its valve or spout. Nothing for the station or the shadow lamp, which are part of the room; and nothing for a hose,
 * which isn't part of its tool's own shape, so outlining the tool doesn't take its hoses in.
 */
function thingOf(p: Pick): unknown {
  switch (p.kind) {
    case 'flask': return p.f;
    case 'tool': return p.t.shape.fixed ? null : p.t;
    case 'scale': return p.sc;
    case 'hose': return null;
    case 'faucet': return `faucet ${p.i}`;
    default: return p.kind;
  }
}

/** The whole thing round what the crosshair is on: what thingOf says, but for a hose, what it runs from. */
function wholeOf(p: Pick): unknown {
  if (p.kind !== 'hose') return thingOf(p);
  const m = p.h.on;
  return 'tool' in m ? (m.tool.shape.fixed ? null : m.tool) : `faucet ${m.faucet}`;
}

const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/* ---------------- the equipment cabinet ---------------- */

/** The cabinet's painted steel, outside and in, and its darker back panel. */
const cabinetMat = metal(new THREE.MeshStandardMaterial({ color: 0xb4bdb9, metalness: 0.35, roughness: 0.55 }));
const cabinetBackMat = metal(new THREE.MeshStandardMaterial({ color: 0x4d5653, metalness: 0.3, roughness: 0.7 }));

/**
 * A view of a new one of a kind, empty and shut, in `scene`, where a new one starts: what the cabinet's stock and the
 * equipment wheels' icons are drawn from.
 */
function specimen(k: Stocked, scene: THREE.Object3D): THREE.Object3D {
  const none = new Map<THREE.Object3D, Pick>();
  let root: THREE.Object3D;
  if (k === 'flask') {
    const v = new FlaskView(new Flask(CAP), scene, none);
    v.update(new Set());
    root = v.root;
  } else if (k === 'scale') {
    const v = new ScaleView(new Scale(), scene, none);
    v.update(false, null);
    root = v.root;
  } else if (k === 'stopcock') {
    // shut, as it's put away
    const v = new CockView(scene, null, null);
    v.set({ valve: 0 });
    root = v.group;
  } else {
    const v = new ToolView(new Tool(k, -1), scene, none);
    v.update(0, [], new Set());
    root = v.root;
  }
  root.updateMatrixWorld(true);
  return root;
}

/**
 * What's drawn of a view of a new one of a kind, in its own frame, for the cabinet (see CabinetView): the faces of its
 * meshes, by material, and its edges' lines, by material. A mesh with a material for each group of its faces (an open
 * box's glass, a flask's) is split by them, leaving out those whose material isn't drawn (an open box's top). Its
 * labels are left out, and so is what's on a layer of its own (a clear fluid's bent copy of what's behind it); nothing
 * else drawn may be, so anything a view of it ever draws that the cabinet can't is an error here, not a gap on a shelf.
 */
function stockParts(k: Stocked, root: THREE.Object3D) {
  type Parts = Map<THREE.Material, THREE.BufferGeometry[]>;
  const faces: Parts = new Map();
  const edges: Parts = new Map();
  const add = (parts: Parts, mat: THREE.Material, geom: THREE.BufferGeometry) => parts.set(mat, [...(parts.get(mat) ?? []), geom]);
  root.traverseVisible((o) => {
    if (o instanceof THREE.Sprite || !o.layers.isEnabled(0) || o.userData.bent) return;
    if (o instanceof THREE.LineSegments && !Array.isArray(o.material)) {
      const geom = new THREE.BufferGeometry().setAttribute('position', o.geometry.attributes.position.clone());
      if (o.geometry.index) geom.setIndex(o.geometry.index.clone());
      add(edges, o.material, (geom.index ? geom.toNonIndexed() : geom).applyMatrix4(o.matrixWorld));
      return;
    }
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh) {
      if ((o as THREE.Mesh).isMesh || o instanceof THREE.Line || o instanceof THREE.Points)
        throw new Error(`The cabinet can't draw a ${o.type} of a ${k}`);
      return;
    }
    const geom = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    for (const name of Object.keys(geom.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) geom.deleteAttribute(name);
    const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
    if (!Array.isArray(o.material)) {
      geom.clearGroups();
      if (o.material.visible) add(faces, o.material, geom);
      return;
    }
    if (geom.groups.length === 0) throw new Error(`A ${k} has a mesh with a material for each group, but no groups`);
    const n = geom.attributes.position.count;
    for (const { start, count, materialIndex } of geom.groups) {
      const mat = mats[materialIndex ?? 0];
      if (!mat) throw new Error(`A ${k} has a mesh with a group for a material it hasn't`);
      if (!mat.visible) continue;
      const part = new THREE.BufferGeometry();
      const end = Math.min(n, start + count);
      for (const [name, a] of Object.entries(geom.attributes)) {
        const at = a as THREE.BufferAttribute;
        part.setAttribute(name, new THREE.BufferAttribute(at.array.slice(start * at.itemSize, end * at.itemSize), at.itemSize, at.normalized));
      }
      add(faces, mat, part);
    }
  });
  return { faces, edges };
}

/** Geometries made one, for the cabinet's `k`; it throws if they can't be, rather than leave any of them out. */
function merged(k: Stocked, set: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (set.length === 1) return set[0];
  const geom = mergeGeometries(set);
  if (!geom) throw new Error(`The cabinet can't make a ${k}'s meshes one`);
  return geom;
}

/**
 * The equipment cabinet (see cabinet.ts): open steel shelving on a dark plinth, and what stands on its shelves. Each
 * kind is drawn from one view of a new one of it, made once, whose meshes are drawn again in each filled slot as an
 * instanced mesh: there are over a hundred things in it, and none of them changes while it's there.
 */
class CabinetView {
  /** Each kind's meshes, as instanced meshes, with where each mesh is in the kind's own frame. */
  private kinds = new Map<
    Stocked,
    {
      meshes: { im: THREE.InstancedMesh; rel: THREE.Matrix4 }[];
      /** Its edges' lines, through every filled slot, and what they are in its own frame (see update). */
      lines: { obj: THREE.LineSegments; src: Float32Array }[];
      drawn: number[];
      proxy: THREE.Group;
    }
  >();
  /** What the stock was when last drawn, to redraw only when it changes. */
  private key = '';

  constructor(scene: THREE.Scene, pickables: Map<THREE.Object3D, Pick>) {
    const C = CABINET;
    const B = CABINET_BUILD;
    const g = new THREE.Group();
    const box = (mat: THREE.Material, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      m.receiveShadow = m.castShadow = true;
      g.add(m);
      pickables.set(m, { kind: 'cabinet' });
      return m;
    };
    const kick = new THREE.MeshStandardMaterial({ color: 0x1e2322, roughness: 0.8, metalness: 0.1 });
    // a plinth set in a little at the foot, under a panel to the first shelf
    box(kick, C.x0, C.x1, 0, 48, C.z0, C.z1 - 10);
    box(cabinetMat, C.x0, C.x1, 48, C.base, C.z0, C.z1);
    box(cabinetBackMat, C.x0, C.x1, C.base, C.y1, C.z0, C.z0 + B.back);
    box(cabinetMat, C.x0, C.x1, C.y1 - B.top / 2, C.y1, C.z0, C.z1);
    // the uprights: one at each end and one between each two bays
    const ends = [C.x0, ...C.bays.map((b) => b.x1)];
    for (const x of ends) box(cabinetMat, x, x + B.side, C.base, C.y1 - B.top / 2, C.z0, C.z1);
    // the shelves, each under what stands on it (the first is the plinth's top)
    for (const sh of C.shelves) if (sh.y > C.base) box(cabinetMat, sh.x0, sh.x1, sh.y - B.board, sh.y, C.z0 + B.back, C.z1 - 2);
    // its open front, never drawn, to aim what's held at to put it in (see View.pick)
    const front = new THREE.Mesh(new THREE.PlaneGeometry(C.x1 - C.x0, C.y1 - C.base), new THREE.MeshBasicMaterial());
    front.position.set((C.x0 + C.x1) / 2, (C.base + C.y1) / 2, C.z1);
    front.visible = false;
    g.add(front);
    pickables.set(front, { kind: 'cabinet', front: true });
    scene.add(g);

    // what stands on the shelves, each kind drawn from a view of a new one
    const proto = new THREE.Scene();
    for (const k of Object.keys(C.slots) as Stocked[]) {
      const { faces, edges } = stockParts(k, specimen(k, proto));
      const slots = C.slots[k];
      const proxy = new THREE.Group();
      const meshes: { im: THREE.InstancedMesh; rel: THREE.Matrix4 }[] = [];
      for (const [mat, geoms] of faces) {
        // geometries can be made one only if they have the same attributes
        const sets = new Map<string, THREE.BufferGeometry[]>();
        for (const geom of geoms) {
          const key = Object.keys(geom.attributes).sort().join();
          sets.set(key, [...(sets.get(key) ?? []), geom]);
        }
        for (const set of sets.values()) {
          const geom = merged(k, set);
          const im = new THREE.InstancedMesh(geom, mat, slots.length);
          im.frustumCulled = false;
          im.count = 0;
          g.add(im);
          pickables.set(im, { kind: 'stock', item: k, slot: -1 });
          meshes.push({ im, rel: new THREE.Matrix4() });
          // the same, for outlining one of them alone: drawn only into the outline's mask (see Outliner)
          const m = new THREE.Mesh(geom, mat);
          m.layers.disableAll();
          proxy.add(m);
        }
      }
      // the edges of its glass, which can't be instanced: one set of lines for each material, through every filled slot
      const lines = [...edges].map(([mat, geoms]) => {
        const obj = new THREE.LineSegments(new THREE.BufferGeometry(), mat);
        obj.frustumCulled = false;
        g.add(obj);
        return { obj, src: merged(k, geoms).attributes.position.array as Float32Array };
      });
      scene.add(proxy);
      this.kinds.set(k, { meshes, lines, drawn: [], proxy });
    }
  }

  /** Draw what's in the cabinet, if it's changed since it was last drawn. */
  update(stock: Stock): void {
    const key = JSON.stringify(stock);
    if (key === this.key) return;
    this.key = key;
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    for (const [k, kind] of this.kinds) {
      kind.drawn = stock[k].flatMap((filled, i) => (filled ? [i] : []));
      const places = kind.drawn.map((slot) => {
        const p = CABINET.slots[k][slot];
        return new THREE.Matrix4().makeRotationY(p.yaw).setPosition(p.x, p.y, p.z);
      });
      for (const { im, rel } of kind.meshes) {
        places.forEach((place, j) => im.setMatrixAt(j, m.multiplyMatrices(place, rel)));
        im.count = places.length;
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
      }
      for (const { obj, src } of kind.lines) {
        const pos = new Float32Array(src.length * places.length);
        places.forEach((place, j) => {
          for (let i = 0; i < src.length; i += 3) {
            v.fromArray(src, i).applyMatrix4(place).toArray(pos, j * src.length + i);
          }
        });
        obj.geometry.dispose();
        obj.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
      }
    }
  }

  /** Which slot the `instance`th drawn one of a kind is in. */
  slotOf(k: Stocked, instance: number): number {
    return this.kinds.get(k)?.drawn[instance] ?? -1;
  }

  /** The meshes of the one in a kind's slot, for its outline. */
  outline(k: Stocked, slot: number): THREE.Object3D[] {
    const v = this.kinds.get(k);
    const p = CABINET.slots[k][slot];
    if (!v || !p) return [];
    v.proxy.position.set(p.x, p.y, p.z);
    v.proxy.rotation.y = p.yaw;
    v.proxy.updateMatrixWorld(true);
    return v.proxy.children;
  }
}

/* ---------------- the equipment wheels' icons ---------------- */

/**
 * How an icon's thing is seen: from in front, `yaw` round to its right and `pitch` above it, in radians, with nothing
 * behind it, filling the icon but for a `margin`; lit from overhead and a little in front, by `sun`'s direction.
 * Something over `long` across is seen from further round, `longYaw`, more along it than across it, or it would be a
 * thin line across the middle of its picture. Glass and its edges are drawn less clear than they are in the lab
 * (`glass` and `edge`, their opacities), or with no room behind them and so small, they'd hardly show.
 */
const ICON_VIEW = {
  yaw: 0.5, pitch: 0.32, margin: 0.04, long: 300, longYaw: 1.0, sun: new THREE.Vector3(-0.45, 1, 0.7), glass: 0.3, edge: 0.85,
};
/**
 * The kinds that aren't seen whole and upright. A thermometer is so long and thin that its scale's numbers, all that
 * tells the fine one from the wide one, would be lost: so it lies aslant (`roll`, in radians, anticlockwise), and only
 * its lower end is in the picture (`only`, heights in its flat frame, y down from its top): its bulb and the first two
 * numbers of its scale, the rest running off the corner. A sheet of test paper or bond paper lies flat, so from an icon's usual
 * height it would be all but edge on: it's seen from well above instead (`pitch`, and `yaw`, in place of ICON_VIEW's),
 * so that what's printed on it shows.
 */
const ICON_POSES: Partial<Record<Stocked, { roll?: number; only?: { y0: number; y1: number }; yaw?: number; pitch?: number }>> = {
  thermometer: { roll: -Math.PI / 4, only: { y0: THERMOMETER_ROD.foot - 22, y1: THERMOMETER_ROD.h } },
  thermometerWide: { roll: -Math.PI / 4, only: { y0: THERMOMETER_ROD.foot - 22, y1: THERMOMETER_ROD.h } },
  testpaper: { yaw: 0.3, pitch: 0.95 },
  bondpaper: { yaw: 0.3, pitch: 0.95 },
};

/** A little picture of each kind of thing the equipment wheels make, each on a canvas of its own (see IconStudio). */
export type Icons = Partial<Record<Stocked, HTMLCanvasElement>>;

/**
 * The equipment wheels' icons (see wheel.ts): each a little picture of a new one of its kind, drawn by the same code
 * that draws it in the lab (see specimen), so they're never out of date. Each is alone against nothing, seen
 * from in front and a little above, in the room's own kind of light and reflecting the room as it does in the lab.
 * They're drawn at the size they're shown (WHEEL.icon), `scale` device pixels to each of its, so that fine lines
 * stay whole.
 */
class IconStudio {
  private scene = new THREE.Scene();
  private things = new Map<Stocked, THREE.Object3D>();
  private camera = new THREE.OrthographicCamera();
  private px: number;
  /** The picture as lit, in linear light with what's see-through still see-through, and then as a plain image. */
  private lit: THREE.WebGLRenderTarget;
  private out: THREE.WebGLRenderTarget;
  /**
   * Makes the lit picture a plain image. What glass reflects is added in full over what's behind it, however clear
   * the glass (see glassMat), so with nothing behind it, it's made as opaque as it's bright, or it would all but vanish.
   */
  private develop = new THREE.ShaderMaterial({
    uniforms: { lit: { value: null } },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */ `
      uniform sampler2D lit;
      varying vec2 vUv;
      vec3 encode(vec3 v) { return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); }
      void main() {
        vec4 c = max(texture2D(lit, vUv), 0.0);
        float a = min(1.0, max(c.a, max(c.r, max(c.g, c.b))));
        gl_FragColor = vec4(encode(min(c.rgb / max(a, 1e-4), 1.0)), a);
      }`,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  });
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.develop);
  private quadScene = new THREE.Scene().add(this.quad);
  private quadCamera = new THREE.Camera();

  constructor(scale: number) {
    this.px = Math.round(WHEEL.icon.size * scale);
    this.lit = new THREE.WebGLRenderTarget(this.px, this.px, { type: THREE.HalfFloatType, samples: 4 });
    this.out = new THREE.WebGLRenderTarget(this.px, this.px);
    this.develop.uniforms.lit.value = this.lit.texture;
    this.quad.frustumCulled = false;
    this.scene.add(new THREE.HemisphereLight(0xe4eef0, 0x4a4440, 1.5));
    const sun = new THREE.DirectionalLight(0xf4f8ff, 1.3);
    sun.position.copy(ICON_VIEW.sun);
    this.scene.add(sun);
    for (const k of Object.keys(STOCK) as Stocked[]) {
      const root = specimen(k, this.scene);
      root.visible = false;
      this.things.set(k, root);
    }
  }

  /** Point the camera at a kind's thing, from where an icon's is seen (see ICON_VIEW), so that it just fills the picture. */
  private frame(k: Stocked, root: THREE.Object3D): void {
    const { margin } = ICON_VIEW;
    const pose = ICON_POSES[k];
    const pitch = pose?.pitch ?? ICON_VIEW.pitch;
    const cam = this.camera;
    // the boxes round its meshes, each in the mesh's own frame, and the box round them all, in the room
    const all = new THREE.Box3();
    let boxes: { box: THREE.Box3; at: THREE.Matrix4 }[] = [];
    root.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh) || !o.layers.isEnabled(0) || o.userData.bent) return;
      const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
      if (!mats.some((m) => m.visible)) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const box = o.geometry.boundingBox!;
      if (box.isEmpty()) return;
      boxes.push({ box, at: o.matrixWorld });
      all.union(box.clone().applyMatrix4(o.matrixWorld));
    });
    // far enough off to be clear of all of it
    const whole = all.getSize(new THREE.Vector3());
    const far = whole.length() + 10;
    const yaw = pose?.yaw ?? (whole.x > ICON_VIEW.long ? ICON_VIEW.longYaw : ICON_VIEW.yaw);
    // only part of it: that much of the box round it all, instead (a specimen stands where its flat frame starts)
    if (pose?.only) {
      all.max.y = Math.min(all.max.y, -pose.only.y0);
      all.min.y = Math.max(all.min.y, -pose.only.y1);
      boxes = [{ box: all, at: new THREE.Matrix4() }];
    }
    const mid = all.getCenter(new THREE.Vector3());
    cam.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(far).add(mid);
    cam.up.set(0, 1, 0);
    cam.lookAt(mid);
    if (pose?.roll) cam.rotateZ(pose.roll);
    cam.updateMatrixWorld(true);
    // as seen: every corner of every box, in the camera's frame
    const seen = new THREE.Box3();
    const p = new THREE.Vector3();
    for (const { box, at } of boxes)
      for (let i = 0; i < 8; i++) {
        p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
        seen.expandByPoint(p.applyMatrix4(at).applyMatrix4(cam.matrixWorldInverse));
      }
    const size = seen.getSize(new THREE.Vector3());
    const c = seen.getCenter(new THREE.Vector3());
    const half = Math.max(size.x, size.y) / 2 / (1 - 2 * margin);
    cam.left = c.x - half;
    cam.right = c.x + half;
    cam.top = c.y + half;
    cam.bottom = c.y - half;
    // the whole thing, in front of and behind what's framed
    cam.near = 0.1;
    cam.far = 2 * far;
    cam.updateProjectionMatrix();
  }

  /**
   * Draw every kind's icon with `renderer`, reflecting `environment`, each on a new canvas of its own. The renderer
   * is left drawing to the screen again, as it was.
   */
  render(renderer: THREE.WebGLRenderer, environment: THREE.Texture | null): Icons {
    const icons: Icons = {};
    const n = this.px;
    const clear = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    const [glass, edge] = [glassMat.opacity, edgeMat.opacity];
    renderer.setClearColor(0x000000, 0);
    for (const m of GLASSES) m.opacity = ICON_VIEW.glass;
    edgeMat.opacity = ICON_VIEW.edge;
    this.scene.environment = environment;
    const pixels = new Uint8Array(n * n * 4);
    for (const [k, root] of this.things) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = n;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const image = ctx.createImageData(n, n);
      root.visible = true;
      this.frame(k, root);
      renderer.setRenderTarget(this.lit);
      renderer.render(this.scene, this.camera);
      renderer.setRenderTarget(this.out);
      renderer.render(this.quadScene, this.quadCamera);
      root.visible = false;
      renderer.readRenderTargetPixels(this.out, 0, 0, n, n, pixels);
      // read from the bottom row up
      for (let y = 0; y < n; y++) image.data.set(pixels.subarray(y * n * 4, (y + 1) * n * 4), (n - 1 - y) * n * 4);
      ctx.putImageData(image, 0, 0);
      icons[k] = canvas;
    }
    this.scene.environment = null;
    for (const m of GLASSES) m.opacity = glass;
    edgeMat.opacity = edge;
    renderer.setRenderTarget(null);
    renderer.setClearColor(clear, clearAlpha);
    return icons;
  }

  dispose(): void {
    this.lit.dispose();
    this.out.dispose();
    this.develop.dispose();
    this.quad.geometry.dispose();
  }
}

/**
 * An outline round some of what the crosshair is on (see OUTLINE in outline.ts), drawn over the finished frame. Its
 * silhouette, the whole of it whatever's in front, goes into a mask; then each pixel finds how far it is from the
 * mask, along its row and then down its column (the nearest along each row first, so the second pass gets the true
 * distance), and the pixels within the outline's width of it are painted, the outermost blended for a smooth edge.
 */
class Outliner {
  private mask = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private rows = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private silhouette = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
  /** Along each row: how many pixels off the nearest masked pixel is, over 255; 0 in the mask, 1 for none in reach. */
  private across = new THREE.ShaderMaterial({
    uniforms: { mask: { value: null }, texel: { value: new THREE.Vector2() }, reach: { value: 1 } },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */ `
      uniform sampler2D mask;
      uniform vec2 texel;
      uniform int reach;
      varying vec2 vUv;
      bool on(float dx) { return texture2D(mask, vUv + vec2(dx * texel.x, 0.0)).r > 0.5; }
      void main() {
        float d = 255.0;
        if (on(0.0)) d = 0.0;
        else for (int i = 1; i <= reach; i++) if (on(float(i)) || on(-float(i))) { d = float(i); break; }
        gl_FragColor = vec4(d / 255.0, 0.0, 0.0, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  /** Down each column: the distance to the mask, and the outline's color as far out as its width, at its opacity. */
  private down = new THREE.ShaderMaterial({
    uniforms: {
      rows: { value: null }, texel: { value: new THREE.Vector2() }, reach: { value: 1 }, width: { value: 1 },
      color: { value: new THREE.Color() }, opacity: { value: 1 },
    },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */ `
      uniform sampler2D rows;
      uniform vec2 texel;
      uniform int reach;
      uniform float width;
      uniform vec3 color;
      uniform float opacity;
      varying vec2 vUv;
      void main() {
        float best = 1e4;
        for (int j = -reach; j <= reach; j++) {
          float h = texture2D(rows, vUv + vec2(0.0, float(j) * texel.y)).r * 255.0;
          if (h < 254.5) best = min(best, length(vec2(h, float(j))));
        }
        float a = clamp(width + 0.5 - best, 0.0, 1.0);
        if (best < 0.5 || a <= 0.0) discard;
        gl_FragColor = vec4(color, a * opacity);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.across);
  private quadScene = new THREE.Scene().add(this.quad);
  private quadCamera = new THREE.Camera();
  private size = new THREE.Vector2();
  private clear = new THREE.Color();

  constructor() {
    this.quad.frustumCulled = false;
  }

  /** Outline `meshes` over what `renderer` last drew of `scene`, at `opacity`, in `color`. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, meshes: THREE.Object3D[], opacity = 1, color: string = OUTLINE.color): void {
    const width = OUTLINE.width * renderer.getPixelRatio();
    if (width <= 0 || opacity <= 0 || !meshes.length) return;
    const reach = Math.min(254, Math.ceil(width + 0.5));
    const { x: w, y: h } = renderer.getDrawingBufferSize(this.size);
    if (this.mask.width !== w || this.mask.height !== h) {
      this.mask.setSize(w, h);
      this.rows.setSize(w, h);
    }

    // the silhouette, alone on a layer of its own, with no background, shadows or lights
    for (const m of meshes) m.layers.enable(OUTLINE_LAYER);
    const bg = scene.background;
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    scene.background = null;
    scene.overrideMaterial = this.silhouette;
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0x000000, 0);
    camera.layers.set(OUTLINE_LAYER);
    renderer.setRenderTarget(this.mask);
    renderer.render(scene, camera);
    camera.layers.set(0);
    scene.overrideMaterial = null;
    scene.background = bg;
    renderer.shadowMap.autoUpdate = true;
    for (const m of meshes) m.layers.disable(OUTLINE_LAYER);

    const texel = new THREE.Vector2(1 / w, 1 / h);
    const a = this.across.uniforms;
    a.mask.value = this.mask.texture;
    a.texel.value = texel;
    a.reach.value = reach;
    this.quad.material = this.across;
    renderer.setRenderTarget(this.rows);
    renderer.render(this.quadScene, this.quadCamera);

    const u = this.down.uniforms;
    u.rows.value = this.rows.texture;
    u.texel.value = texel;
    u.reach.value = reach;
    u.width.value = width;
    (u.color.value as THREE.Color).set(color);
    u.opacity.value = opacity;
    this.quad.material = this.down;
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    renderer.render(this.quadScene, this.quadCamera);
    renderer.autoClear = true;
    renderer.setClearColor(this.clear, clearAlpha);
  }

  dispose(): void {
    this.mask.dispose();
    this.rows.dispose();
  }
}

/* ---------------- the shadow lamp's light ---------------- */

/**
 * How the shadow lamp's light is worked out (see Exposer): how many sim seconds of it, at most, go by one look along
 * the beam (`per`), so the more its screen has to catch up by at once, the more ways through it it's looked along,
 * between `min` and `max` a frame. And, only where the graphics card can't keep the pictures it needs to measure the light's
 * way through fluid (see Exposer's `float`): how long each body of fluid in the way is taken to be instead, in world
 * units (`flat`), and the most dimming, as a power of e, that all the fluid in the way of one cell can then come to
 * (`most`).
 */
const EXPOSURE = { per: 0.008, min: 2, max: 24, flat: 40, most: 8 };

/** The nth number, from 1, of the van der Corput sequence in a base: evenly spread over 0 to 1, however many are taken. */
function corput(n: number, base: number): number {
  let [x, f] = [0, 1 / base];
  for (; n > 0; n = Math.floor(n / base), f /= base) x += (n % base) * f;
  return x;
}

/** Which way round each solid's faces are wound (see winding), worked out once. */
const windings = new WeakMap<THREE.BufferGeometry, number>();

/**
 * Which way round a closed solid's triangles are wound: 1 if their fronts face out of it, as three.js's own solids'
 * do, or −1 if they face into it, as a lathed outline's can, by which way its outline runs. By the sign of its volume.
 */
function winding(g: THREE.BufferGeometry): number {
  let w = windings.get(g);
  if (w !== undefined) return w;
  const p = g.attributes.position;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let vol = 0;
  const n = g.index ? g.index.count : p.count;
  const at = (i: number) => (g.index ? g.index.getX(i) : i);
  for (let i = 0; i + 2 < n; i += 3) {
    a.fromBufferAttribute(p, at(i));
    b.fromBufferAttribute(p, at(i + 1));
    c.fromBufferAttribute(p, at(i + 2));
    vol += a.dot(b.cross(c));
  }
  w = vol < 0 ? -1 : 1;
  windings.set(g, w);
  return w;
}

/**
 * What of the shadow lamp's light reaches each cell of its screen (see LAMP and SCREEN), past whatever
 * stands between them: worked out from what's drawn, so that what casts a shadow is just what's seen, with no model of
 * its own of what's where.
 *
 * The lamp's light is a beam, its rays all but parallel (see LAMP.spread). So the scene is drawn as seen looking
 * along the channel from the lamp's window, with no perspective, every line of sight running the same way, onto a
 * picture that is exactly the screen, with a pixel to each of its cells: whatever's
 * drawn over a pixel is in the way of the ray to that cell. Only what's in the beam, between the window and the screen,
 * is drawn, in place of each thing a stand-in of the same shape drawn in a plain material: everything opaque counts as
 * in the way, all the way; glass, and whatever else is see-through, isn't drawn at all, so the light goes straight
 * through it, neither dimmed nor bent, and nor are labels, lines or the lamp itself (its walls stand clear of the
 * beam, and its screen is what the light falls on).
 *
 * Fluid dims the light by how many of its molecules have a ring in them and how far through it the light goes (see
 * lampLight), whatever it looks like to the eye. Whatever draws fluid says so (see Shade), and its stand-in is drawn
 * so as to measure that way through it: each face of the fluid's solid adds to its pixel how far along the line of
 * sight it is, the far side of the solid as it is and the near side taken away, so a pair leaves the length between
 * them, times how strongly that fluid dims; and all the fluids in the way add up. A fluid's solid is drawn cut off at
 * the fluid's surface, with nothing drawn across the cut (see FluidMesh), so a line of sight through the surface would
 * meet one face without its pair. So every face's distance is measured from where its line of
 * sight crosses the level of the surface (no further off than the solid reaches, which only matters to lines that
 * never cross it within it, whose faces come in pairs anyway): for a pair that changes nothing, and a face without one
 * is paired with the surface. Where pictures can't hold such numbers (see `float`), each body of fluid in the way
 * counts as EXPOSURE.flat long instead, however far through it the light goes.
 *
 * That's done several times, each looking a little off straight along the channel, as far as the beam's rays stray,
 * and through its cells a little off their middles, and averaged: so a shadow's
 * edge is soft, the softer the further from the screen what casts it is, since the lamp isn't a point, and smooth,
 * though the cells are coarse. The ways it looks are a fixed sequence, carried on from frame to frame, so what's lit
 * over several frames is lit along more of them.
 *
 * It lights nothing: it only says where the lamp's light falls, for the screen to fluoresce by (see Tool.fluoresce).
 */
class Exposer {
  private n = SCREEN.cells;
  /**
   * Seen one way along the beam: in green, how many opaque things are in the way of each cell; in red, how much
   * the fluid in the way dims the light to it, as a power of e (over EXPOSURE.most, if not `float`).
   */
  private seen: THREE.WebGLRenderTarget;
  /** The light reaching each cell, in red, added up over the ways looked along. */
  private sum: THREE.WebGLRenderTarget;
  /** That, as two bytes a cell, to read back. */
  private out: THREE.WebGLRenderTarget;
  private camera = new THREE.OrthographicCamera();
  /** The stand-ins for what's in the way, each where what it stands in for is. */
  private stage = new THREE.Scene();
  private standIns: THREE.Mesh[] = [];
  private used = 0;
  /** What everything opaque is drawn in: one more thing in the way, wherever it's drawn, with nothing hiding anything. */
  private solid = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 0.0); }`,
    side: THREE.DoubleSide, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  /** Which way every line of sight runs, in the room, for the fluids' stand-ins: the way the beam's being looked along. */
  private ray = { value: new THREE.Vector3() };
  /** Each fluid's stand-in's material (see fluid), by the mesh it stands in for. */
  private fluids = new WeakMap<THREE.Mesh, THREE.ShaderMaterial>();
  /**
   * Adds to the sum the light that got past what one look saw: none where anything opaque was in the way, else what
   * the fluid in the way let through.
   */
  private gather = new THREE.ShaderMaterial({
    uniforms: { seen: { value: null }, share: { value: 1 }, scale: { value: 1 } },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */ `
      uniform sampler2D seen;
      uniform float share;
      uniform float scale;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(seen, vUv);
        float light = c.g > 0.5 ? 0.0 : exp(-max(c.r * scale, 0.0));
        gl_FragColor = vec4(light * share, 0.0, 0.0, 0.0);
      }`,
    depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  /** Writes the sum out as sixteen bits a cell, in two bytes: red the high one, green the low. */
  private pack = new THREE.ShaderMaterial({
    uniforms: { sum: { value: null } },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */ `
      uniform sampler2D sum;
      varying vec2 vUv;
      void main() {
        float v = floor(clamp(texture2D(sum, vUv).r, 0.0, 1.0) * 65535.0 + 0.5);
        float hi = floor(v / 256.0);
        gl_FragColor = vec4(hi / 255.0, (v - hi * 256.0) / 255.0, 0.0, 1.0);
      }`,
    blending: THREE.NoBlending, depthTest: false, depthWrite: false,
  });
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.gather);
  private quadScene = new THREE.Scene().add(this.quad);
  private quadCamera = new THREE.Camera();
  private pixels: Uint8Array;
  private light: Float32Array;
  /** How many times it's looked along the beam, ever: where the sequence of ways to has got to. */
  private looks = 0;
  private clear = new THREE.Color();
  private ball = new THREE.Sphere();
  private beam = new THREE.Box3();

  /**
   * `float`: whether pictures can be kept as (half) floats, as they are where they can be: for the lengths of the
   * light's way through fluid, which are far too many and too fine for a byte, and for a finer average.
   */
  constructor(private float: boolean) {
    const n = this.n;
    const opts = { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const type = float ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.seen = new THREE.WebGLRenderTarget(n, n, { ...opts, type });
    this.sum = new THREE.WebGLRenderTarget(n, n, { ...opts, type });
    this.out = new THREE.WebGLRenderTarget(n, n, opts);
    this.pixels = new Uint8Array(4 * n * n);
    this.light = new Float32Array(n * n);
    this.quad.frustumCulled = false;
    this.stage.matrixWorldAutoUpdate = false;
    this.gather.uniforms.seen.value = this.seen.texture;
    this.gather.uniforms.scale.value = float ? 1 : EXPOSURE.most;
    this.pack.uniforms.sum.value = this.sum.texture;
  }

  /**
   * A material for a fluid's stand-in (see Exposer): each face adds how strongly the fluid dims (`dim`, a power of e a
   * world unit) times how far along its pixel's line of sight it is, past where that line crosses the fluid's surface
   * (at height `level`), the solid's far faces as they are and its near ones taken away (`turn` says which are which,
   * see winding); nothing above the surface is drawn. Both are measured along the line from level with the solid's
   * middle (`mid`), and the crossing is taken no further from there than the solid reaches (`reach`). Without `float`,
   * each far face adds `dim` times EXPOSURE.flat instead, as a share of EXPOSURE.most.
   */
  private fluid(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        ray: this.ray, dim: { value: 0 }, level: { value: 0 }, mid: { value: new THREE.Vector3() }, reach: { value: 0 },
        turn: { value: 1 },
      },
      defines: this.float ? {} : { FLAT: (EXPOSURE.flat / EXPOSURE.most).toFixed(4) },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 ray;
        uniform float dim;
        uniform float level;
        uniform vec3 mid;
        uniform float reach;
        uniform float turn;
        varying vec3 vWorld;
        void main() {
          if (vWorld.y > level) discard;
          float away = (gl_FrontFacing ? -1.0 : 1.0) * turn;
          #ifdef FLAT
            gl_FragColor = vec4(away > 0.0 ? dim * FLAT : 0.0, 0.0, 0.0, 0.0);
          #else
            // how far along this pixel's line of sight the face is, and where that line crosses the level of the
            // surface: the same line for every face drawn over the pixel
            float along = dot(vWorld - mid, ray);
            float surface = abs(ray.y) > 1e-7 ? along + (level - vWorld.y) / ray.y : 0.0;
            gl_FragColor = vec4(away * dim * (along - clamp(surface, -reach, reach)), 0.0, 0.0, 0.0);
          #endif
        }`,
      side: THREE.DoubleSide, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
  }

  /**
   * How much of `lamp`'s light reaches each cell of its screen, as `scene` stands (drawn already this
   * frame, so everything's where it is): from 0 to 1 a cell, in the order of Tool.glow; for `owed` sim seconds of it,
   * which only sets how many ways along the beam it's worked out from. What's under `own` (the lamp's own drawing)
   * casts no shadow. What's returned is good until the next call. The renderer is left drawing to the canvas, as it
   * was.
   */
  expose(renderer: THREE.WebGLRenderer, scene: THREE.Scene, lamp: Tool, own: THREE.Object3D, owed: number): Float32Array {
    const { n, camera } = this;
    const { channel: ch, window: win, spread } = LAMP;
    const half = win.r;
    const pose = lamp.pose;
    // from the middle of the window, looking straight along the channel at the screen, which is `far` off
    const from = toWorld(pose, { x: ch.x0, y: -win.y, z: 0 });
    const far = ch.x1 - ch.x0;
    camera.position.set(from.x, from.y, from.z);
    camera.rotation.set(0, pose.yaw - Math.PI / 2, 0);
    camera.updateMatrixWorld();
    const right = new THREE.Vector3(1, 0, 0).applyEuler(camera.rotation);
    const ahead = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);

    // what's in the way: whatever's drawn in the beam between the window and the screen, a stand-in for each
    const reach = half + spread * far;
    this.beam.makeEmpty();
    for (const d of [0, far])
      for (const sx of [-reach, reach])
        for (const sy of [-reach, reach])
          this.beam.expandByPoint(new THREE.Vector3(from.x, from.y + sy, from.z).addScaledVector(ahead, d).addScaledVector(right, sx));
    this.used = 0;
    const visit = (o: THREE.Object3D): void => {
      if (!o.visible || o === own) return;
      if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && o.layers.isEnabled(0)) this.take(o);
      for (const c of o.children) visit(c);
    };
    visit(scene);
    for (let i = this.used; i < this.standIns.length; i++) this.standIns[i].visible = false;

    const count = Math.max(EXPOSURE.min, Math.min(EXPOSURE.max, Math.ceil(owed / EXPOSURE.per)));
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.sum);
    renderer.clear();
    this.gather.uniforms.share.value = 1 / count;
    const cell = (2 * half) / n;
    for (let k = 0; k < count; k++) {
      // which way this look runs, as a slope off straight along the channel, somewhere within how far the beam's
      // rays stray, and how far off its cells' middles it is
      const i = ++this.looks;
      const r = spread * Math.sqrt(corput(i, 2));
      const a = 2 * Math.PI * corput(i, 3);
      const [sx, sy] = [r * Math.cos(a), r * Math.sin(a)];
      const [jx, jy] = [(corput(i, 5) - 0.5) * cell, (corput(i, 7) - 0.5) * cell];
      // no perspective: each point is drawn where the line through it that way meets the screen, and the picture is
      // the screen, whichever way it's looked along
      camera.projectionMatrix.set(
        1 / half, 0, sx / half, (far * sx - jx) / half,
        0, 1 / half, sy / half, (far * sy - jy) / half,
        0, 0, -2 / far, -1,
        0, 0, 0, 1,
      );
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      this.ray.value.copy(ahead).addScaledVector(right, sx);
      this.ray.value.y += sy;
      this.ray.value.normalize();
      renderer.setRenderTarget(this.seen);
      renderer.render(this.stage, camera);
      this.quad.material = this.gather;
      renderer.setRenderTarget(this.sum);
      renderer.autoClear = false;
      renderer.render(this.quadScene, this.quadCamera);
      renderer.autoClear = true;
    }
    this.quad.material = this.pack;
    renderer.setRenderTarget(this.out);
    renderer.render(this.quadScene, this.quadCamera);
    renderer.readRenderTargetPixels(this.out, 0, 0, n, n, this.pixels);
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clear, clearAlpha);
    // (as the lamp sees it, left to right and bottom to top, which is the way the screen's cells run)
    const { pixels, light } = this;
    for (let i = 0; i < n * n; i++) light[i] = (pixels[4 * i] * 256 + pixels[4 * i + 1]) / 65535;
    return light;
  }

  /** Stand a stand-in for mesh `o` on the stage, if it's in the beam and in the light's way. */
  private take(o: THREE.Mesh): void {
    const g = o.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    this.ball.copy(g.boundingSphere!).applyMatrix4(o.matrixWorld);
    if (!this.beam.intersectsSphere(this.ball)) return;
    const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
    // fluid dims the light, by its rings; one with none lets it all through, however it looks
    const wet = mats[0].userData.shade as Shade | undefined;
    let mat: THREE.Material = this.solid;
    if (wet) {
      if (!mats[0].visible || !(wet.ring > 0)) return;
      let fm = this.fluids.get(o);
      if (!fm) this.fluids.set(o, (fm = this.fluid()));
      const u = fm.uniforms;
      u.dim.value = LAMP.dim * wet.ring;
      u.level.value = Math.min(wet.level, 1e9);
      (u.mid.value as THREE.Vector3).copy(this.ball.center);
      u.reach.value = this.ball.radius;
      u.turn.value = winding(g);
      mat = fm;
    } else {
      // glass, and whatever else is see-through, lets the light straight through
      const opaque = (m: THREE.Material) => m.visible && m.colorWrite && !m.transparent;
      if (!mats.some(opaque)) return;
    }
    let m = this.standIns[this.used];
    if (!m) {
      m = new THREE.Mesh(g, mat);
      m.matrixAutoUpdate = false;
      this.stage.add(m);
      this.standIns.push(m);
    }
    this.used++;
    m.geometry = g;
    m.material = mat;
    m.matrixWorld.copy(o.matrixWorld);
    m.visible = true;
  }

  dispose(): void {
    for (const t of [this.seen, this.sum, this.out]) t.dispose();
    for (const m of [this.solid, this.gather, this.pack]) m.dispose();
    this.quad.geometry.dispose();
  }
}

/** How long the shine setting must be still before what reflects the metal is drawn again (see View.refinish), in real ms. */
const REFINISH_MS = 400;

/** The keys' hints in the lab (see KeyHint): their letters are never less than `minPx` CSS pixels tall on the screen. */
const KEY_HINT = { minPx: 12 };
/** The hints' dark edge, and their light, as the key caps on the display; and the light of a key that's held. */
const HINT_INK = { dark: '#1b2320', light: '#eef0eb', lit: '#ffffff' };

/**
 * A hint of what a key would do, drawn in the lab where it'd do it: a picture on a canvas, on a plane in the scene of
 * hints (see View.hints), which is drawn over the finished frame, unlit and through everything, so nothing hides it,
 * and which is nothing to aim at, to outline, to cast a shadow or to stop the shadow lamp's light. The picture is
 * drawn in units of the plane (`box`, x right and y up from where it's put, `px` pixels to a unit), by `paint`, for a
 * state (which key's held, say), again only when that changes, and again once the key caps' typeface has come. Far
 * off it's drawn bigger, so that its letters (`cap` tall, in its units) are never less than KEY_HINT.minPx tall on
 * the screen; never smaller than it is.
 */
class KeyHint {
  private canvas = document.createElement('canvas');
  private tex = new THREE.CanvasTexture(this.canvas);
  private mesh: THREE.Mesh;
  /** The state it was last drawn for. */
  private state: number | null = null;

  constructor(
    scene: THREE.Scene,
    private box: { x0: number; x1: number; y0: number; y1: number; px: number; cap: number },
    private paint: (c: CanvasRenderingContext2D, state: number) => void,
  ) {
    const { x0, x1, y0, y1, px } = box;
    this.canvas.width = Math.round((x1 - x0) * px);
    this.canvas.height = Math.round((y1 - y0) * px);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const geom = new THREE.PlaneGeometry(x1 - x0, y1 - y0).translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
    const mat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.visible = false;
    scene.add(this.mesh);
    document.fonts?.load(`600 ${px}px "Schibsted Grotesk"`).then(() => {
      if (this.state !== null) this.draw(this.state);
    }, () => {});
  }

  private draw(state: number): void {
    this.state = state;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    const { x0, y1, px } = this.box;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(px, 0, 0, -px, -x0 * px, y1 * px);
    c.globalAlpha = 1;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    this.paint(c, state);
    this.tex.needsUpdate = true;
  }

  /** Hide it. */
  hide(): void {
    this.mesh.visible = false;
  }

  /**
   * Put it at `at`, facing `yaw`, `size` world units to a unit of its picture (or bigger, far off), drawn for `state`;
   * raised by `lift` units of its picture, and moved `shift` of them to its right, so that it's the point of it
   * (−shift, −lift) that's at `at`, which it grows away from.
   */
  show(at: Vec3, yaw: number, size: number, state: number, camera: THREE.PerspectiveCamera, cssH: number, lift = 0, shift = 0): void {
    if (state !== this.state) this.draw(state);
    const p = new THREE.Vector3(at.x, at.y, at.z);
    // how many CSS pixels a unit is there, and how big it must be drawn for its letters to be tall enough
    const px = cssH / (2 * camera.position.distanceTo(p) * Math.tan((camera.fov * Math.PI) / 360));
    const grow = Math.max(1, KEY_HINT.minPx / (this.box.cap * size * px));
    this.mesh.visible = true;
    // (its right, turned to face `yaw`, is (cos yaw, 0, −sin yaw))
    const k = size * grow;
    this.mesh.position.copy(p).add(new THREE.Vector3(shift * k * Math.cos(yaw), lift * k, -shift * k * Math.sin(yaw)));
    this.mesh.rotation.set(0, yaw, 0);
    this.mesh.scale.setScalar(size * grow);
  }

  get visible(): boolean {
    return this.mesh.visible;
  }
}

/** Draw a key's letter, `k`, centered at (x, y) in a picture's units (y up), its caps `cap` tall. */
function keyLetter(c: CanvasRenderingContext2D, k: string, x: number, y: number, cap: number, ink: string, edge = 0): void {
  c.save();
  c.translate(x, y);
  c.scale(1, -1);
  c.font = `600 ${cap / 0.72}px "Schibsted Grotesk", sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  if (edge) {
    c.lineJoin = 'round';
    c.lineWidth = 2 * edge;
    c.strokeStyle = HINT_INK.dark;
    c.strokeText(k, 0, 0);
  }
  c.fillStyle = ink;
  c.fillText(k, 0, 0);
  c.restore();
}

/**
 * The arrow of Q and E over the top of the handwheel or dial they'd turn (see Frame.turnHint), as a KeyHint: a
 * double-headed arrow curving round its rim from about 11 o'clock to 1 o'clock, a little outside it, with Q at its
 * left end and E at its right (or, mirrored, the other way round), all in the handwheel's own face, upright as it's seen, light with a dark edge so it
 * reads on anything (even a stopcock's collar, right over its handwheel), the side of the key held lit and the other
 * faint. Its picture is in units of the radius its arc runs at, from the valve's middle: the arc's ends `ends` radians
 * either side of straight up, its line `line` wide with an edge `edge` round it, its arrowheads `head` long, and its
 * letters' middles `letter` out from the arc's ends.
 */
const TURN_ARROW = { ends: Math.PI / 6, line: 0.09, edge: 0.05, head: 0.22, letter: 0.33 };

function turnHint(scene: THREE.Scene): KeyHint {
  const L = TURN_ARROW;
  const ink = (side: number, lit: number) => (lit === side ? HINT_INK.lit : HINT_INK.light);
  return new KeyHint(scene, { x0: -1.32, x1: 1.32, y0: 0.4, y1: 1.32, px: 220, cap: 0.3 }, (c, state) => {
    // (mirrored, Q's at the right end and E's at the left: see Frame.turnHint)
    const mirror = state > 1.5;
    const lit = mirror ? -(state - 3) : state;
    const at = (a: number, r = 1) => [r * Math.sin(a), r * Math.cos(a)] as const;
    const back = L.head * 0.85;
    // the arc, short of its ends, and each end's arrowhead, its tip on the arc a little past the end
    const shape = (side: -1 | 1) => {
      c.beginPath();
      c.arc(0, 0, 1, Math.PI / 2, Math.PI / 2 - side * (L.ends - back), side > 0);
      const tip = at(side * (L.ends + 0.04));
      const a = side * (L.ends - back);
      const [l, r] = [at(a, 1 - L.head * 0.55), at(a, 1 + L.head * 0.55)];
      c.moveTo(tip[0], tip[1]);
      c.lineTo(l[0], l[1]);
      c.lineTo(r[0], r[1]);
      c.closePath();
    };
    // the faint side first, if one is, so the lit one is over it where they meet
    const sides = lit > 0 ? ([-1, 1] as const) : ([1, -1] as const);
    // the dark edge of the whole arrow, then its light line over it, so no edge crosses the line where the halves meet
    for (const side of sides) {
      c.globalAlpha = lit && lit !== side ? 0.45 : 1;
      shape(side);
      c.lineWidth = L.line + 2 * L.edge;
      c.strokeStyle = c.fillStyle = HINT_INK.dark;
      c.stroke();
      c.fill();
    }
    for (const side of sides) {
      c.globalAlpha = lit && lit !== side ? 0.45 : 1;
      shape(side);
      c.lineWidth = L.line;
      c.strokeStyle = c.fillStyle = ink(side, lit);
      c.stroke();
      c.fill();
      const [x, y] = at(side * L.ends);
      keyLetter(c, side < 0 !== mirror ? 'Q' : 'E', x + side * L.letter, y - 0.04, 0.3, ink(side, lit), L.edge);
    }
    c.globalAlpha = 1;
  });
}

/**
 * C's hint (see Frame.hoseHint), as a KeyHint, in world units from the outlet C would take hold of a hose by (a
 * spout's, or a set-down nozzle's), hanging from it; or, where a nozzle in hand would be set down, standing on it, the
 * middle of its banded end there: on the right, a little hose hanging from the outlet as if fitted there (`hose`: its collar `collar` wide at
 * the top, a tube `tube` wide coming down, bending in an S `bend` to the right and down again, `drop` long in all,
 * with a band round it `band` from its end, for the nozzle), drawn light with a dark edge, as the arrow of Q and E
 * is; on its left, a key cap (`cap`: `w` by `h`, its corners rounded `r`, `gap` clear of the hose) with a C on it,
 * as the display's key caps are, light with a dark border and letter. It stands upright, turned to face the eyes.
 */
const HOSE_HINT = {
  hose: { collar: 6, tube: 3.4, bend: 8, drop: 28, band: 3.5, edge: 0.8 },
  cap: { w: 13, h: 16, r: 2.5, gap: 4, letter: 7.5, border: 1.1 },
};

function hoseHint(scene: THREE.Scene): KeyHint {
  const { hose: H, cap: K } = HOSE_HINT;
  const x0 = -(K.w + K.gap + H.collar / 2 + 1);
  return new KeyHint(scene, { x0, x1: H.bend + H.collar / 2 + 1, y0: -H.drop - 1, y1: 1, px: 16, cap: K.letter }, (c) => {
    // the tube: down from the collar, an S to the right, and down again to its end
    const top = -3;
    const tube = () => {
      c.beginPath();
      c.moveTo(0, top);
      c.lineTo(0, top - 3);
      c.bezierCurveTo(0, top - 9, H.bend, -10, H.bend, -16);
      c.lineTo(H.bend, -H.drop);
    };
    c.lineCap = 'butt';
    tube();
    c.lineWidth = H.tube + 2 * H.edge;
    c.strokeStyle = HINT_INK.dark;
    c.stroke();
    tube();
    c.lineWidth = H.tube;
    c.strokeStyle = HINT_INK.light;
    c.stroke();
    // its end, and the band near it where the nozzle is
    const across = (y: number, w: number) => {
      c.beginPath();
      c.moveTo(H.bend - H.tube / 2 - H.edge, y);
      c.lineTo(H.bend + H.tube / 2 + H.edge, y);
      c.lineWidth = w;
      c.stroke();
    };
    c.strokeStyle = HINT_INK.dark;
    across(-H.drop, H.edge * 1.6);
    across(-H.drop + H.band, H.edge * 1.2);
    // the collar at the top, its top at the outlet
    c.fillStyle = HINT_INK.light;
    c.lineWidth = H.edge;
    c.beginPath();
    c.rect(-H.collar / 2, top, H.collar, -top);
    c.fill();
    c.stroke();
    // the key cap, beside the hose's upper half
    keyCap(c, 'C', -(H.collar / 2 + K.gap + K.w), -(H.drop / 2) - K.h / 2 + 4);
  });
}

/** A key cap with letter `k` on it, its lower left corner at (x, y), as the display's key caps are (see HOSE_HINT.cap). */
function keyCap(c: CanvasRenderingContext2D, k: string, x: number, y: number): void {
  const K = HOSE_HINT.cap;
  c.beginPath();
  c.roundRect(x, y, K.w, K.h, K.r);
  c.fillStyle = HINT_INK.light;
  c.fill();
  c.lineWidth = K.border;
  c.strokeStyle = HINT_INK.dark;
  c.stroke();
  keyLetter(c, k, x + K.w / 2, y + K.h / 2, K.letter, HINT_INK.dark);
}

/**
 * E's hint over the mouth a flask in hand would be poured into (see Frame.pourHint), as a KeyHint, in world units from
 * the lip of a little flask tipped to pour, which is `over` above the middle of that mouth: an Erlenmeyer's outline
 * (its neck `neck` wide and `neckH` tall, its base `base` wide, its corners rounded `r`, `h` below its mouth, with a
 * rim `rim` proud of the mouth), tipped `tilt` radians about its lip so its body is to the right, drawn light with a
 * dark edge as the hose of C's hint is, and what's in it gray, lying level up to the lip; from the lip a stream falls
 * `stream`, with a drop under it, to just over the mouth. On its left, a key cap with an E on it, as C's. It stands
 * upright, turned to face the eyes.
 */
const POUR_HINT = { over: 18, tilt: (75 * Math.PI) / 180, neck: 5.5, neckH: 8, base: 19, h: 24, r: 2.5, rim: 0.9, stream: 10, edge: 0.8, fluid: '#8a9a94' };

function pourHint(scene: THREE.Scene): KeyHint {
  const P = POUR_HINT;
  const K = HOSE_HINT.cap;
  // the flask, upright, its mouth's pouring corner at the origin and its body below
  const flask = (c: CanvasRenderingContext2D) => {
    const mid = P.neck / 2;
    const [l, r] = [mid - P.base / 2, mid + P.base / 2];
    c.beginPath();
    c.moveTo(-P.rim, 0);
    c.lineTo(0, -P.rim);
    c.lineTo(0, -P.neckH);
    c.arcTo(l, -P.h, mid, -P.h, P.r);
    c.arcTo(r, -P.h, P.neck, -P.neckH, P.r);
    c.lineTo(P.neck, -P.neckH);
    c.lineTo(P.neck, -P.rim);
    c.lineTo(P.neck + P.rim, 0);
    c.closePath();
  };
  return new KeyHint(scene, { x0: -(K.w + 8), x1: 30, y0: -(P.stream + 6), y1: K.h + 2, px: 16, cap: K.letter }, (c) => {
    // the stream, and a drop under it
    c.beginPath();
    c.moveTo(0, -0.5);
    c.lineTo(0, -P.stream);
    c.lineWidth = 1.6 + 2 * P.edge;
    c.strokeStyle = HINT_INK.dark;
    c.stroke();
    c.lineWidth = 1.6;
    c.strokeStyle = HINT_INK.light;
    c.stroke();
    c.beginPath();
    c.arc(0, -P.stream - 2.8, 1.3, 0, 2 * Math.PI);
    c.fillStyle = HINT_INK.light;
    c.fill();
    c.lineWidth = P.edge;
    c.strokeStyle = HINT_INK.dark;
    c.stroke();
    // the flask, tipped about its lip, with what's in it lying level up to the lip
    c.save();
    c.rotate(P.tilt);
    flask(c);
    c.fillStyle = HINT_INK.light;
    c.fill();
    c.clip();
    c.rotate(-P.tilt);
    c.fillStyle = P.fluid;
    c.fillRect(-40, -40, 80, 40);
    c.restore();
    c.save();
    c.rotate(P.tilt);
    flask(c);
    c.lineWidth = 2 * P.edge;
    c.strokeStyle = HINT_INK.dark;
    c.stroke();
    c.restore();
    // the key cap, to the left
    keyCap(c, 'E', -(K.w + 6), -2);
  });
}

/**
 * E's hint by the open top a strip or a thermometer in hand would be dipped into (see Frame.dipHint), as a KeyHint, in
 * world units from the middle of that mouth, which the dipper itself hovers over: so it's all to the left of it,
 * `clear` of the mouth's middle and `up` above it. On the right, a little picture of dipping: a wavy line `wave` wide
 * for a fluid's surface, a dipper standing in it, `tall` from its foot below the line, and an arrow down beside it;
 * the dipper is a thermometer (state 0: a stem `stem` wide on a bulb of radius `bulb`) or a strip (state 1: `strip`
 * wide, square-ended), drawn light with a dark edge as the other hints' pictures are. On its left, a key cap with an
 * E on it, as C's. It stands upright, turned to face the eyes.
 */
const DIP_HINT = { clear: 7, up: 5, wave: 19, tall: 19, stem: 2, bulb: 2.5, strip: 4.2, edge: 0.8 };

function dipHint(scene: THREE.Scene): KeyHint {
  const D = DIP_HINT;
  const K = HOSE_HINT.cap;
  // the picture's right and left edges, the dipper's middle, the arrow's, and the height of the fluid's surface
  const x1 = -D.clear;
  const x0 = x1 - D.wave;
  const dx = x0 + 6.5;
  const ax = x1 - 4.5;
  const y = D.up + 5.5;
  const top = y - 4 + D.tall;
  /** Stroke the path just made light with a dark edge, `w` wide. */
  const line = (c: CanvasRenderingContext2D, w: number) => {
    c.lineWidth = w + 2 * D.edge;
    c.strokeStyle = HINT_INK.dark;
    c.stroke();
    c.lineWidth = w;
    c.strokeStyle = HINT_INK.light;
    c.stroke();
  };
  return new KeyHint(scene, { x0: x0 - K.gap - K.w - 2, x1: x1 + 2, y0: D.up - 2, y1: top + 3, px: 16, cap: K.letter }, (c, state) => {
    // the fluid's surface: two waves
    c.beginPath();
    c.moveTo(x0, y);
    for (let i = 0; i < 2; i++) {
      const a = x0 + (i * D.wave) / 2;
      c.bezierCurveTo(a + D.wave / 8, y + 2.6, a + (3 * D.wave) / 8, y - 2.6, a + D.wave / 2, y);
    }
    line(c, 1.5);
    // the dipper, its foot under the surface
    c.beginPath();
    if (state === 1) c.rect(dx - D.strip / 2, y - 4, D.strip, D.tall);
    else {
      c.roundRect(dx - D.stem / 2, y - 3, D.stem, D.tall - 1, D.stem / 2);
      c.moveTo(dx + D.bulb, y - 4 + D.bulb);
      c.arc(dx, y - 4 + D.bulb, D.bulb, 0, 2 * Math.PI);
    }
    c.lineWidth = 2 * D.edge;
    c.strokeStyle = HINT_INK.dark;
    c.stroke();
    c.fillStyle = HINT_INK.light;
    c.fill();
    // the arrow down, to the surface
    c.beginPath();
    c.moveTo(ax, top - 1);
    c.lineTo(ax, y + 4);
    c.moveTo(ax - 3, y + 7.5);
    c.lineTo(ax, y + 4);
    c.lineTo(ax + 3, y + 7.5);
    line(c, 1.5);
    // the key cap, to the left, beside the picture's upper part
    keyCap(c, 'E', x0 - K.gap - K.w, top - K.h);
  });
}

/** Draws the lab with Three.js, from the player's eyes, and says what's under the crosshair. */
export class View {
  /** The field of view is 90°, top to bottom, until the player zooms in (see look). */
  readonly camera = new THREE.PerspectiveCamera(90, 1, 2, 8000);
  private renderer: THREE.WebGLRenderer;
  /** What the white void of Mu Ceti is drawn with (see renderArrival), once it's needed. */
  private void?: ReturnType<View['buildVoid']>;
  private scene = new THREE.Scene();
  private pickables = new Map<THREE.Object3D, Pick>();
  private flasks = new Map<Flask, FlaskView>();
  private tools = new Map<Tool, ToolView>();
  private scales = new Map<Scale, ScaleView>();
  private hoses = new Map<Hose, HoseView>();
  private stands: StandView[] = [];
  /** What's left of each smashed flask (see Frame.wrecks), by the engine's own wreck. */
  private wrecks = new Map<object, WreckView>();
  private ghost: GhostView;
  /** The stopcock in hand, if there is one (see Frame.loose), and the one it was drawn for. */
  private loose: { v: CockView; c: Cock } | null = null;
  private faucetMats: THREE.MeshStandardMaterial[] = [];
  /** Each faucet's valve's bar, black or white to show on its handwheel's color (see BAR_DARK_ABOVE). */
  private faucetBars: THREE.MeshStandardMaterial[] = [];
  private faucetNotes: Label[] = [];
  /** Each faucet's valve's handwheel, turned to its setting (see buildFaucets). */
  private faucetWheels: THREE.Group[] = [];
  /** The stopcock drawn at each faucet's tip, if one's fitted there, and the one it was drawn for. */
  private faucetCocks: ({ v: CockView; c: Cock } | null)[] = [];
  private streams: THREE.Mesh[] = [];
  private guides: THREE.Mesh[] = [];
  private rims: { g: THREE.Group; mat: THREE.MeshBasicMaterial; sides: THREE.Mesh[]; ring: THREE.Mesh }[] = [];
  private drops: THREE.Mesh[] = [];
  private beacon: { beacon: THREE.PointLight; lamp: THREE.Mesh };
  private alarmButton: AlarmButton;
  private blindsButton: BlindsButton;
  private mitts: MittsView;
  private airlock: AirlockView;
  private cabinet: CabinetView;
  /** The room's lights, and how bright each is, to be dimmed while the cryopod is shut (see AirlockLook.dark). */
  private roomLights: { light: THREE.Light; base: number }[] = [];
  private raycaster = new THREE.Raycaster();
  private outliner = new Outliner();
  /** The keys' hints in the lab (see KeyHint), in a scene of their own, drawn over the finished frame. */
  private hints = new THREE.Scene();
  private turnHint = turnHint(this.hints);
  private hoseHint = hoseHint(this.hints);
  private pourHint = pourHint(this.hints);
  private dipHint = dipHint(this.hints);
  /** Works out where the shadow lamp's light falls (see Exposer), once it's first needed. */
  private exposer?: Exposer;
  private studio = new IconStudio(Math.min(2, window.devicePixelRatio || 1));
  /** The equipment wheels' icons (see IconStudio): drawn again, on new canvases, whenever what they reflect is. */
  private drawnIcons: Icons = {};
  /** Draws again what metal and glass reflect, and the icons with it (see the constructor). */
  private reflect: () => void;
  /** The metal's shine last applied (see FINISH), and when it last changed, in real ms, while the reflections wait. */
  private shone = FINISH.shine;
  private shineAt: number | null = null;
  private clock = 0;
  private stars = starField();

  /** `eye` is how high the player's eyes are standing, for the message inside the cryopod. */
  constructor(canvas: HTMLCanvasElement, faucets: readonly FaucetSpot[], eye: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.camera.rotation.order = 'YXZ';
    this.scene.background = new THREE.Color(0x010206);
    this.scene.add(this.stars);
    const sky = new THREE.HemisphereLight(0xe4eef0, 0x4a4440, 1.5);
    this.scene.add(sky);
    // the ceiling panels, as one light from overhead, so what hangs casts its shadow on the counter and floor
    const sun = new THREE.DirectionalLight(0xf4f8ff, 1.3);
    const [cx, cz] = [(ROOM.x0 + ROOM.x1) / 2, (ROOM.z0 + ROOM.z1) / 2];
    sun.position.set(cx - 50, ROOM.y1 + 1500, cz + 200);
    sun.target.position.set(cx, 0, cz);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    const half = Math.max(ROOM.x1 - ROOM.x0, ROOM.z1 - ROOM.z0) / 2 + 100;
    sc.left = -half;
    sc.right = half;
    sc.top = half;
    sc.bottom = -half;
    sc.near = 500;
    sc.far = 4500;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun, sun.target);
    this.roomLights = [sky, sun].map((light) => ({ light, base: light.intensity }));
    this.beacon = buildRoom(this.scene);
    this.scene.add(buildPort(PORT_FRAC));
    this.alarmButton = new AlarmButton(this.scene, this.pickables);
    this.blindsButton = new BlindsButton(this.scene, this.pickables);
    this.mitts = new MittsView(this.scene, this.pickables);
    this.airlock = new AirlockView(this.scene, this.pickables, eye);
    this.cabinet = new CabinetView(this.scene, this.pickables);
    this.ghost = new GhostView(this.scene);
    // what metal and glass reflect: the room itself, seen from its middle at eye height, before anything's in it, and
    // again once its surfaces have their textures (see textures.ts)
    const reflect = (this.reflect = () => {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const was = this.scene.environment;
      this.scene.environment = pmrem.fromScene(this.scene, 0.02, 10, 8000, { size: 256, position: new THREE.Vector3(cx, eye, cz) }).texture;
      was?.dispose();
      pmrem.dispose();
      this.drawnIcons = this.studio.render(this.renderer, this.scene.environment);
    });
    // every metal already has the stored shine, from when it was made (see metal in textures.ts)
    reflect();
    whenSurfaced(reflect);
    const fs = buildFaucets(this.scene, faucets, this.pickables);
    this.faucetMats = fs.mats;
    this.faucetBars = fs.bars;
    this.faucetNotes = fs.notes;
    this.faucetWheels = fs.levers;
  }

  /**
   * Bring the metal to the shine setting if it's changed (see FINISH): its roughness at once, and what reflects it, the
   * room's reflections and the icons, once the setting's been still for REFINISH_MS of real time, not on every step of
   * a slider being dragged, since drawing them again is slow. It's a preview of a setting, not part of the world.
   */
  private refinish(): void {
    const now = performance.now();
    if (FINISH.shine !== this.shone) {
      this.shone = FINISH.shine;
      applyShine(this.shone);
      this.shineAt = now;
    } else if (this.shineAt !== null && now - this.shineAt >= REFINISH_MS) {
      this.shineAt = null;
      this.reflect();
    }
  }

  /** A little picture of each kind of thing the equipment wheels make (see IconStudio). */
  icons(): Readonly<Icons> {
    return this.drawnIcons;
  }

  resize(w: number, h: number, dpr: number): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** Keep a view for each of `items`, made with `make`, and drop views of things that are gone. */
  private sync<K, V extends { dispose(): void }>(map: Map<K, V>, items: readonly K[], make: (k: K) => V): void {
    const live = new Set(items);
    for (const [k, v] of map)
      if (!live.has(k)) {
        v.dispose();
        map.delete(k);
        for (const [o, p] of this.pickables) if (Object.values(p).includes(k)) this.pickables.delete(o);
      }
    for (const k of items) if (!map.has(k)) map.set(k, make(k));
  }

  /**
   * Put the camera at the player's eyes, looking their way, with a field of view of `fov` degrees, top to bottom
   * (as it was, if it's not given).
   */
  look(eye: Vec3, yaw: number, pitch: number, fov = this.camera.fov): void {
    if (this.camera.fov !== fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.set(eye.x, eye.y, eye.z);
    // the stars are too far off to move as the player does
    this.stars.position.copy(this.camera.position);
    this.camera.rotation.set(pitch, yaw, 0);
    this.camera.updateMatrixWorld();
  }

  render(fr: Frame): void {
    this.clock += fr.dt;
    const { scene, pickables } = this;
    this.refinish();
    this.look(fr.eye, fr.yaw, fr.pitch);
    this.stars.rotation.x = fr.spin;

    this.sync(this.flasks, fr.flasks, (f) => new FlaskView(f, scene, pickables));
    this.sync(this.tools, fr.tools, (t) => new ToolView(t, scene, pickables));
    this.sync(this.scales, fr.scales, (s) => new ScaleView(s, scene, pickables));
    this.sync(this.hoses, fr.hoses.map((x) => x.h), (h) => new HoseView(h, scene, pickables));
    // the vessels guides end at flash
    const targets = new Set(fr.guides.map((g) => g.v));
    flashMat.opacity = FLASH.lo + (FLASH.hi - FLASH.lo) * (0.5 - 0.5 * Math.cos(2 * Math.PI * FLASH.hz * this.clock));
    for (const v of this.flasks.values()) v.update(targets, fr.toss?.f === v.f ? fr.toss : null);
    this.updateWrecks(fr);
    for (const v of this.tools.values()) v.update(fr.clock, fr.energies, targets);
    for (const v of this.scales.values()) v.update(fr.tarePress === v.sc, fr.hot);
    for (const { h, from, fluid, cock } of fr.hoses) this.hoses.get(h)!.update(from, fluid, cock);
    fr.faucets.forEach((fa, i) => {
      const rgb = fluidRGB(fa.output);
      const mat = this.faucetMats[i];
      if (rgb && mat) {
        setRGB(mat.color, rgb);
        // a handwheel for a clear fluid is clear too, like glossy acrylic, but never so clear it's hard to see
        mat.opacity = Math.max(KNOB_ALPHA, fluidAlpha(fa.output));
        if (mat.transparent !== mat.opacity < 1) {
          mat.transparent = mat.opacity < 1;
          mat.needsUpdate = true;
        }
        // its bar black, or white on a dark one, so it shows on every color
        const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
        this.faucetBars[i]?.color.setHex(lum > BAR_DARK_ABOVE ? BAR_DARK : BAR_LIGHT);
      }
      this.faucetNotes[i]?.set(fa.note);
      // at the angle it's been turned to (see settleAngle), upright open, as a tool's plain valve
      const wheel = this.faucetWheels[i];
      if (wheel) wheel.rotation.z = -settleAngle('valve', fa.angle, fa.valve);
      // a stopcock at its tip hangs from it, facing as its valve does; its foot is the faucet's spout
      const want = fa.cock;
      const was = this.faucetCocks[i];
      if (was && was.c !== want) {
        was.v.dispose();
        this.faucetCocks[i] = null;
      }
      if (want && !this.faucetCocks[i]) {
        const picks = {
          cock: { kind: 'faucet', i, cock: true } as const, turns: { kind: 'faucet', i, cock: true, turns: true } as const,
        };
        const v = new CockView(scene, pickables, picks);
        v.group.position.set(fa.spout.x, fa.spout.y, fa.spout.z);
        v.group.rotation.y = faucetValvePose(fa).yaw;
        this.faucetCocks[i] = { v, c: want };
      }
      if (want) this.faucetCocks[i]!.v.set(want);
    });

    this.updateStands(fr);
    this.ghost.update(fr.ghost, fr.clock, fr.energies);
    this.updateLoose(fr);
    this.updateHints(fr);
    this.updateStreams(fr);
    this.updateGuides(fr);

    this.alarmButton.update(fr.alarmsOff);
    this.blindsButton.update(fr.blindsShut);
    this.mitts.update(fr.mitts);
    this.airlock.update(fr.airlock);
    this.cabinet.update(fr.stock);
    // the beacon turns slowly, on sim time like everything else in the lab
    const pulse = 0.5 + 0.5 * Math.sin(fr.clock * 2.4);
    const lit = 1 - fr.airlock.dark;
    for (const { light, base } of this.roomLights) light.intensity = base * lit;
    scene.environmentIntensity = lit;
    this.beacon.beacon.intensity = 9000 * pulse * pulse * lit;
    (this.beacon.lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.3 + 1.2 * pulse;

    if (fr.airlock.arrival) {
      this.renderArrival(fr.airlock.front);
      return;
    }
    // the views behind see-through fluids, bent (see bentMat), are on a layer of their own, drawn only here
    this.renderer.getDrawingBufferSize(refractScreen.value);
    this.renderer.transmissionResolutionScale = REFRACT.scale;
    this.camera.layers.enable(REFRACT_LAYER);
    this.camera.layers.enable(GHOST_LAYER);
    this.renderer.render(scene, this.camera);
    this.camera.layers.disable(REFRACT_LAYER);
    this.camera.layers.disable(GHOST_LAYER);
    this.renderGuides();
    this.renderOutline(fr.hot);
    // what's moved by a ghost is outlined there, always, red if it can't go, its destination crisp against anything
    const ghost = this.ghost.outline();
    if (ghost.meshes.length) this.outliner.render(this.renderer, scene, this.camera, ghost.meshes, 1, ghost.red ? GHOST_RED : OUTLINE.color);
    // and so is a stopcock in hand where it would go on, red if there's no room for it there
    const loose = fr.loose && this.loose && fr.loose.ok !== null ? this.loose.v.group.children : [];
    if (loose.length) this.outliner.render(this.renderer, scene, this.camera, loose, 1, fr.loose!.ok ? OUTLINE.color : GHOST_RED);
    // and over it all, the keys' hints
    this.renderHints();
    this.shine();
  }

  /**
   * The keys' hints (see KeyHint): the arrow of Q and E over a handwheel or dial they'd turn, in its face (see
   * Frame.turnHint), and C's at the outlet of the spout whose hose it'd pull out, turned to face the eyes (see
   * Frame.hoseHint).
   */
  private updateHints(fr: Frame): void {
    const cssH = this.renderer.domElement.clientHeight;
    const t = fr.turnHint;
    // (its state: which side's lit, and, mirrored, which way round it is)
    if (t) this.turnHint.show(t.at, t.yaw, t.r, t.lit + (t.mirror ? 3 : 0), this.camera, cssH);
    else this.turnHint.hide();
    const h = fr.hoseHint;
    const eye = this.camera.position;
    if (h) {
      // at an outlet, the picture hangs from it, its collar's top there; where a nozzle in hand would be set down, it
      // stands on it, the middle of its banded end there (which is `bend` to the right of its collar)
      const { drop, bend } = HOSE_HINT.hose;
      this.hoseHint.show(h.at, Math.atan2(eye.x - h.at.x, eye.z - h.at.z), 1, 0, this.camera, cssH, h.stand ? drop : 0, h.stand ? -bend : 0);
    } else this.hoseHint.hide();
    const m = fr.pourHint;
    // (far off, it grows up and away from the mouth, its stream still ending just over it)
    if (m) this.pourHint.show(m, Math.atan2(eye.x - m.x, eye.z - m.z), 1, 0, this.camera, cssH, POUR_HINT.over);
    else this.pourHint.hide();
    const d = fr.dipHint;
    if (d) this.dipHint.show(d.at, Math.atan2(eye.x - d.at.x, eye.z - d.at.z), 1, d.strip ? 1 : 0, this.camera, cssH);
    else this.dipHint.hide();
  }

  /**
   * What's left of each smashed flask (see WreckView): a picture of its own for each, painted as it's first seen,
   * each with its own pieces (seeded by where it lies), and let go of once it's faded.
   */
  private updateWrecks(fr: Frame): void {
    const live = new Set(fr.wrecks.map((w) => w.key));
    for (const [k, v] of this.wrecks)
      if (!live.has(k)) {
        v.dispose();
        this.wrecks.delete(k);
      }
    for (const w of fr.wrecks) {
      let v = this.wrecks.get(w.key);
      if (!v) this.wrecks.set(w.key, (v = new WreckView(this.scene, w.fluid, Math.round(w.at.x * 7919 + w.at.z * 104729 + w.yaw * 1e4))));
      v.update(w.at, w.yaw, w.fade);
    }
  }

  /** Draw the keys' hints over the finished frame, if any are up. */
  private renderHints(): void {
    if (!this.turnHint.visible && !this.hoseHint.visible && !this.pourHint.visible && !this.dipHint.visible) return;
    const { renderer } = this;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.render(this.hints, this.camera);
    renderer.shadowMap.autoUpdate = true;
    renderer.autoClear = true;
  }

  /** The stopcock in hand (see Frame.loose), where it's held or would go on; nothing to aim at. */
  private updateLoose(fr: Frame): void {
    const l = fr.loose;
    if (this.loose && this.loose.c !== l?.cock) {
      this.loose.v.dispose();
      this.loose = null;
    }
    if (!l) return;
    this.loose ??= { v: new CockView(this.scene, null, null), c: l.cock };
    const g = this.loose.v.group;
    g.position.set(l.pose.x, l.pose.y, l.pose.z);
    g.rotation.y = l.pose.yaw;
    this.loose.v.set(l.cock);
  }

  /**
   * The shadow lamp's screen catches up, by the sim seconds it's owed (see Tool.owed), with as much of the lamp's
   * light as gets past whatever stands in the way just now (see Exposer); or, with the lamp out, with the dark.
   */
  private shine(): void {
    for (const [lamp, v] of this.tools) {
      if (lamp.kind !== 'shadowlamp' || !(lamp.owed > 0)) continue;
      if (!lamp.lit) {
        lamp.fluoresce(null);
        continue;
      }
      const ext = this.renderer.extensions;
      this.exposer ??= new Exposer(ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'));
      lamp.fluoresce(this.exposer.expose(this.renderer, this.scene, lamp, v.root, lamp.owed));
    }
  }

  /**
   * The pod in the white void of Mu Ceti, and nothing else (see ARRIVAL): it's drawn on a layer of its own, inside a
   * sphere far brighter than white, lit by white light from out in front and all round, pouring in as far as its front
   * is `open`, with what's brighter than the bloom's threshold bleeding over everything, and toned down to the screen.
   */
  private renderArrival(open: number): void {
    const { renderer, scene, camera } = this;
    const v = (this.void ??= this.buildVoid());
    v.sky.material.color.setScalar(ARRIVAL.void);
    v.sun.intensity = ARRIVAL.light * open;
    v.fill.intensity = ARRIVAL.ambient * open;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (size.x !== v.size.x || size.y !== v.size.y) {
      v.size.copy(size);
      v.composer.setPixelRatio(1);
      v.composer.setSize(size.x, size.y);
    }
    Object.assign(v.bloom, { strength: ARRIVAL.bloom, radius: ARRIVAL.radius, threshold: ARRIVAL.threshold });
    const [bg, env, envI] = [scene.background, scene.environment, scene.environmentIntensity];
    scene.background = null;
    scene.environment = v.env;
    scene.environmentIntensity = open;
    camera.layers.set(VOID_LAYER);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = ARRIVAL.exposure;
    v.composer.render();
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    camera.layers.set(0);
    [scene.background, scene.environment, scene.environmentIntensity] = [bg, env, envI];
  }

  /** What renderArrival draws with, made the first time it's needed. */
  private buildVoid() {
    const { renderer, scene, camera } = this;
    const at = new THREE.Vector3(POD.x, 600, POD.z);
    const onVoid = <T extends THREE.Object3D>(o: T): T => {
      o.layers.set(VOID_LAYER);
      scene.add(o);
      return o;
    };
    // the void: a sphere round the pod, seen from inside, brighter than white
    const sky = onVoid(
      new THREE.Mesh(new THREE.SphereGeometry(6000, 32, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, depthWrite: false })),
    );
    sky.position.copy(at);
    // the light pouring in from out in front, and from all round
    const sun = onVoid(new THREE.DirectionalLight(0xffffff, 0));
    sun.position.set(at.x, at.y + 300, at.z - 3000);
    sun.target.position.copy(at);
    scene.add(sun.target);
    const fill = onVoid(new THREE.HemisphereLight(0xffffff, 0xffffff, 0));
    // what its metal reflects: white all round
    const white = new THREE.Scene();
    white.background = new THREE.Color(0xffffff);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(white).texture;
    pmrem.dispose();
    const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), ARRIVAL.bloom, ARRIVAL.radius, ARRIVAL.threshold);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    return { sky, sun, fill, env, composer, bloom, size: new THREE.Vector2() };
  }

  /**
   * The guides' streams, over the frame just drawn, hidden behind anything in front of them, glass included. Glass
   * and everything else see-through is drawn without marking how near it is, so first it's drawn again marking only
   * that (no color, no shadows), and then the guides, which are on a layer of their own.
   */
  private renderGuides(): void {
    if (!this.guides.some((m) => m.visible)) return;
    const { renderer, scene, camera } = this;
    const hidden: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (!o.visible || !(o instanceof THREE.Mesh || o instanceof THREE.Sprite || o instanceof THREE.Line || o instanceof THREE.Points)) return;
      // opaque things marked their depth already; sprites (labels) and lines don't hide anything
      const see = o instanceof THREE.Mesh && !Array.isArray(o.material) && o.material.transparent;
      if (!see) {
        o.visible = false;
        hidden.push(o);
      }
    });
    // a colored background would clear the frame on each draw, whatever autoClear says
    const bg = scene.background;
    scene.background = null;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    scene.overrideMaterial = depthOnly;
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    for (const o of hidden) o.visible = true;
    camera.layers.set(GUIDE_LAYER);
    renderer.render(scene, camera);
    camera.layers.set(0);
    renderer.shadowMap.autoUpdate = true;
    renderer.autoClear = true;
    scene.background = bg;
  }

  /**
   * The outlines round what the crosshair is on (see Outliner): at full strength round the part of it (see partOf),
   * and first, faintly, round the whole thing it's part of (see thingOf) with that part, so no faint line cuts across
   * a hose that's out. A part whose key is a whole thing (a tool's body) takes all of it in. Clamp stands, which aren't
   * hit, are never outlined.
   */
  private renderOutline(hot: Pick | null): void {
    if (!hot) return;
    if (hot.kind === 'stock') {
      this.outliner.render(this.renderer, this.scene, this.camera, this.cabinet.outline(hot.item, hot.slot));
      return;
    }
    const focus = partOf(hot);
    if (focus === null) return;
    const whole = wholeOf(hot);
    const members = this.pickables;
    const part: THREE.Object3D[] = [];
    const all: THREE.Object3D[] = [];
    for (const [o, p] of members) {
      const thing = thingOf(p);
      const inPart = partOf(p) === focus || thing === focus;
      if (inPart) part.push(o);
      if (inPart || (whole !== null && thing === whole)) all.push(o);
    }
    if (whole !== null && whole !== focus) this.outliner.render(this.renderer, this.scene, this.camera, all, OUTLINE.faint);
    this.outliner.render(this.renderer, this.scene, this.camera, part);
  }

  /**
   * Every stand, its base on whatever's under it: a counter, or the floor under something held out over it; or none,
   * if the player would rather not see them (see FITTINGS).
   */
  private updateStands(fr: Frame): void {
    while (this.stands.length < fr.stands.length) this.stands.push(new StandView(this.scene));
    this.stands.forEach((v, i) => {
      const s = fr.stands[i];
      v.group.visible = !!s && FITTINGS.stands;
      if (s) v.update(s, groundAt(s.x, s.z));
    });
  }

  private updateGuides(fr: Frame): void {
    while (this.guides.length < fr.guides.length) {
      // each its own copy of the stripes, since each repeats them over its own length
      const mat = new THREE.MeshBasicMaterial({ color: 0xb4bcb8, transparent: true, depthWrite: false, alphaMap: dashTexture.clone() });
      const m = new THREE.Mesh(unitCylinder, mat);
      m.layers.set(GUIDE_LAYER);
      this.scene.add(m);
      this.guides.push(m);
    }
    this.guides.forEach((m, i) => {
      const g = fr.guides[i];
      m.visible = !!g;
      if (!g) return;
      const look = GUIDE_LOOKS[g.look];
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(look.color);
      mat.opacity = look.stream;
      const len = Math.max(0.1, g.from.y - g.toY);
      m.position.set(g.from.x, g.from.y - len / 2, g.from.z);
      m.scale.set(GUIDE_R, len, GUIDE_R);
      // dashes counted from the top, where it's from, so they stay put as its length changes
      const reps = len / (GUIDE_DASH.on + GUIDE_DASH.off);
      mat.alphaMap!.repeat.set(1, reps);
      mat.alphaMap!.offset.set(0, Math.ceil(reps) - reps);
    });
    // each mouth a guide ends at, outlined once, in the look of the strongest guide into it
    const mouths = new Map<string, Frame['guides'][number]['mouth'] & { look: keyof typeof GUIDE_LOOKS }>();
    for (const f of fr.footprints) mouths.set(`f${f.x},${f.y},${f.z}`, { ...f, look: f.ok ? 'place' : 'bad' });
    for (const g of fr.guides) {
      const m = g.mouth;
      const key = `${m.x},${m.y},${m.z}`;
      const was = mouths.get(key);
      mouths.set(key, { ...m, look: was && LOOK_RANK[was.look] > LOOK_RANK[g.look] ? was.look : g.look });
    }
    const want = [...mouths.values()];
    while (this.rims.length < want.length) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xdfe6e2, transparent: true, depthWrite: false });
      const sides = [0, 1, 2, 3].map(() => new THREE.Mesh(unitBox, mat));
      const ring = new THREE.Mesh(unitRing, mat);
      const g = new THREE.Group();
      g.add(...sides, ring);
      for (const sd of [...sides, ring]) sd.renderOrder = 5;
      this.scene.add(g);
      this.rims.push({ g, mat, sides, ring });
    }
    this.rims.forEach(({ g, mat, sides, ring }, i) => {
      const m = want[i];
      g.visible = !!m;
      if (!m) return;
      mat.color.setHex(GUIDE_LOOKS[m.look].edge);
      mat.opacity = GUIDE_LOOKS[m.look].rim;
      g.position.set(m.x, m.y + 0.6, m.z);
      g.rotation.y = m.yaw;
      // a square mouth is a round one (a flask's, a funnel's), so it gets a ring, unless it says it's square (a
      // sheet of test paper); a tank's gets a frame
      const round = m.hx === m.hz && !m.square;
      ring.visible = round;
      for (const sd of sides) sd.visible = !round;
      ring.scale.setScalar(m.hx + RIM_W / 2);
      // a frame RIM_W wide just outside the mouth's edges
      const w = RIM_W;
      const [ax, az] = [m.hx + w / 2, m.hz + w / 2];
      sides[0].position.set(0, 0, az);
      sides[1].position.set(0, 0, -az);
      sides[0].scale.set(2 * ax + w, 0.8, w);
      sides[1].scale.set(2 * ax + w, 0.8, w);
      sides[2].position.set(ax, 0, 0);
      sides[3].position.set(-ax, 0, 0);
      sides[2].scale.set(w, 0.8, 2 * az - w);
      sides[3].scale.set(w, 0.8, 2 * az - w);
    });
  }

  private updateStreams(fr: Frame): void {
    while (this.streams.length < fr.streams.length) {
      const m = new THREE.Mesh(unitCylinder, new THREE.MeshBasicMaterial({ transparent: true }));
      this.scene.add(m);
      this.streams.push(m);
    }
    this.streams.forEach((m, i) => {
      const s = fr.streams[i];
      m.visible = !!s;
      if (!s) return;
      const rgb = fluidRGB(s.fluid);
      if (!rgb) {
        m.visible = false;
        return;
      }
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
      mat.opacity = fluidAlpha(s.fluid);
      shade(mat, s.fluid);
      const r = (STREAM_WIDTH * Math.sqrt(s.flow)) / 2;
      const len = Math.max(0.1, s.from.y - s.toY);
      m.position.set(s.from.x, s.from.y - len / 2, s.from.z);
      m.scale.set(r, len, r);
    });
    while (this.drops.length < fr.drops.length) {
      const m = new THREE.Mesh(unitSphere, new THREE.MeshBasicMaterial({ transparent: true }));
      this.scene.add(m);
      this.drops.push(m);
    }
    this.drops.forEach((m, i) => {
      const d = fr.drops[i];
      const rgb = d && d.v.N > 0 ? fluidRGB(d.v) : null;
      m.visible = !!rgb;
      if (!rgb) return;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
      mat.opacity = fluidAlpha(d.v);
      shade(mat, d.v);
      const r = DROP_R * Math.cbrt(d.v.N / DROP_R_ATOMS);
      // a hanging drop swells from the outlet's tip; a falling one is centered where it is
      m.position.set(d.at.x, d.hanging ? d.at.y - r : d.at.y, d.at.z);
      m.scale.setScalar(r);
    });
  }

  /**
   * What's under the crosshair (or under (ndcX, ndcY)), within `reach`, skipping anything belonging to `skip`;
   * with where it was hit.
   */
  pick(reach: number, skip: object | null, ndcX = 0, ndcY = 0): (Pick & { point: Vec3; distance: number }) | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    this.raycaster.far = reach;
    const hits = this.raycaster
      .intersectObjects([...this.pickables.keys()], false)
      .map((h) => ({ h, p: this.pickables.get(h.object)! }))
      .filter(({ p }) => p && !(skip && Object.values(p).includes(skip)))
      // the cabinet's open front only while something's held (see CabinetView)
      .filter(({ p }) => !(p.kind === 'cabinet' && p.front && !skip));
    if (!hits.length) return null;
    // a tool's hull is hit before its parts: take the part the ray goes on to hit just behind, if there is one
    let best = hits[0];
    if (best.p.kind === 'tool' && best.p.part === 'body') {
      const t = best.p.t;
      const part = hits.find(({ h, p }) => p.kind === 'tool' && p.t === t && p.part !== 'body' && h.distance - best.h.distance < 60);
      if (part) best = part;
    }
    const { point, distance } = best.h;
    // one of the things in the cabinet: which, of those drawn by the one mesh
    if (best.p.kind === 'stock') {
      const slot = this.cabinet.slotOf(best.p.item, best.h.instanceId ?? -1);
      if (slot < 0) return null;
      return { ...best.p, slot, point: { x: point.x, y: point.y, z: point.z }, distance };
    }
    return { ...best.p, point: { x: point.x, y: point.y, z: point.z }, distance };
  }

  /**
   * Whether something the crosshair could be on (see pick; not a clamp stand, nor a hose's tube or nozzle) is between
   * `from` and `to`, nearer than `to`, but for what `own` says is the thing `to` is part of, which never hides it, see
   * through or not.
   */
  blocked(from: Vec3, to: Vec3, own: (p: Pick) => boolean): boolean {
    const d = new THREE.Vector3(to.x - from.x, to.y - from.y, to.z - from.z);
    const len = d.length();
    if (len < 1e-6) return false;
    this.raycaster.set(new THREE.Vector3(from.x, from.y, from.z), d.divideScalar(len));
    this.raycaster.far = len - 0.5;
    for (const hit of this.raycaster.intersectObjects([...this.pickables.keys()], false)) {
      const p = this.pickables.get(hit.object);
      if (p && p.kind !== 'cabinet' && !own(p)) return true;
      if (p?.kind === 'cabinet' && !p.front) return true;
    }
    return false;
  }

  /**
   * How far from `from`, along the unit vector `dir`, the first thing drawn that the crosshair could be on is (see
   * pick), or a clamp stand or a hose's nozzle; Infinity if there's nothing within `reach`.
   */
  clearance(from: Vec3, dir: Vec3, reach: number): number {
    this.raycaster.set(new THREE.Vector3(from.x, from.y, from.z), new THREE.Vector3(dir.x, dir.y, dir.z));
    this.raycaster.far = reach;
    const stands = this.stands.filter((v) => v.group.visible).flatMap((v) => v.parts);
    const nozzles = [...this.hoses.values()].map((v) => v.nozzle);
    const hit = this.raycaster.intersectObjects([...this.pickables.keys(), ...stands, ...nozzles], false)[0];
    return hit ? hit.distance : Infinity;
  }

  /** Where a point in the room is on the canvas, in CSS pixels; null if it's behind the player. */
  project(p: Vec3, w: number, h: number): { x: number; y: number } | null {
    const v = new THREE.Vector3(p.x, p.y, p.z).project(this.camera);
    if (v.z > 1) return null;
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  }

  /** A ray from the eye through (ndcX, ndcY). */
  ray(ndcX: number, ndcY: number): { o: Vec3; d: Vec3 } {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const { origin: o, direction: d } = this.raycaster.ray;
    return { o: { x: o.x, y: o.y, z: o.z }, d: { x: d.x, y: d.y, z: d.z } };
  }

  /** A point in the room relative to the player's head: x right, y up, z behind. */
  toHead(p: Vec3): Vec3 {
    const v = new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(this.camera.matrixWorldInverse);
    return { x: v.x, y: v.y, z: v.z };
  }

  dispose(): void {
    this.outliner.dispose();
    this.exposer?.dispose();
    this.studio.dispose();
    this.renderer.dispose();
  }
}

