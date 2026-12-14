import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ProceduralTextureSet } from './textures';
import {
  FightingDummy,
  LadderVolume,
  SurfaceType,
  SwingingDoor,
  WorldBench,
  WorldBoxCollider,
  WorldSweeper,
} from './types';

export interface WorldEnvironment {
  group: THREE.Group;
  colliders: WorldBoxCollider[];
  ladders: LadderVolume[];
  doors: SwingingDoor[];
  dummies: FightingDummy[];
  sweepers: WorldSweeper[];
  benches: WorldBench[];
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType;
  dispose: () => void;
}

export function createSanAndreasWorld(
  textures: ProceduralTextureSet
): WorldEnvironment {
  const group = new THREE.Group();
  const colliders: WorldBoxCollider[] = [];
  const ladders: LadderVolume[] = [];
  const doors: SwingingDoor[] = [];
  const dummies: FightingDummy[] = [];
  const sweepers: WorldSweeper[] = [];
  const benches: WorldBench[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const geometrySet = new Set<THREE.BufferGeometry>();
  const sharedGeos = new Map<string, THREE.BufferGeometry>();
  const materials: THREE.Material[] = [];
  const extraTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    if (!geometrySet.has(g)) {
      geometrySet.add(g);
      geometries.push(g);
    }
    return g;
  };
  const sharedGeo = <T extends THREE.BufferGeometry>(key: string, create: () => T): T => {
    let g = sharedGeos.get(key) as T | undefined;
    if (!g) {
      g = trackGeo(create());
      sharedGeos.set(key, g);
    }
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => (materials.push(m), m);
  const trackTex = <T extends THREE.Texture>(t: T): T => (extraTextures.push(t), t);
  const mat = (opts: THREE.MeshStandardMaterialParameters) => trackMat(new THREE.MeshStandardMaterial(opts));
  const addMesh = (
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    parent: THREE.Object3D = group,
    x = 0,
    y = 0,
    z = 0,
    cast = true,
    receive = true,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(trackGeo(geo), material);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  };
  const addCol = (
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    climbable = false,
    surface: SurfaceType = 'concrete'
  ) => colliders.push({ minX, maxX, minY, maxY, minZ, maxZ, climbable, surface });

  // Materials
  const polyOffset = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
  const grassMat = mat({ map: textures.grass, roughness: 0.94, metalness: 0.0 });
  const asphaltMat = mat({ map: textures.asphalt, roughness: 0.88, metalness: 0.04 });
  const culDeSacMat = mat({ map: textures.asphalt, roughness: 0.88, metalness: 0.04, ...polyOffset });
  const concreteMat = mat({ map: textures.concrete, roughness: 0.84, metalness: 0.02 });
  const woodMat = mat({ map: textures.wood, roughness: 0.86, metalness: 0.0 });
  const brownTileMat = mat({ map: textures.brownTile, roughness: 0.84, metalness: 0.02 });
  const crateMat = mat({ map: textures.crate, roughness: 0.78, metalness: 0.04 });
  const brickMat = mat({ color: 0x8f4938, roughness: 0.88, metalness: 0.02 });
  const steelMat = mat({ color: 0x3b4248, roughness: 0.44, metalness: 0.68 });
  const ladderRungMat = mat({ color: 0xd0a236, roughness: 0.42, metalness: 0.45 });
  const paintYellowMat = mat({ color: 0xdeb13c, roughness: 0.78, ...polyOffset });
  const paintWhiteMat = mat({ color: 0xe9e6dc, roughness: 0.78, ...polyOffset });
  const palmTrunkMat = mat({ color: 0x6f5741, roughness: 0.92, flatShading: true });
  const palmFrondMat = mat({ color: 0x3b6c30, roughness: 0.76, side: THREE.DoubleSide, flatShading: true });
  const hillMat = mat({ color: 0x766c55, roughness: 0.96, flatShading: true });

  // Helper to add a visual box + exact 1:1 physics AABB collider
  const addBoxCollider = (
    cx: number,
    baseY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    m: THREE.Material,
    climbable = true,
    surface: SurfaceType = 'concrete'
  ): THREE.Mesh => {
    const mesh = addMesh(new THREE.BoxGeometry(w, h, d), m, group, cx, baseY + h / 2, cz, true, true);
    addCol(cx - w / 2, cx + w / 2, baseY, baseY + h, cz - d / 2, cz + d / 2, climbable, surface);
    return mesh;
  };

  // 1. Extended 3x Ground Terrain + Distant Horizon Hills
  addMesh(new THREE.PlaneGeometry(680, 680), grassMat, group, 0, 0, 0, false, true, -Math.PI / 2);
  for (const [hx, hz, hw, hh, hd] of [
    [-210, -195, 110, 42, 84],
    [-40, -225, 150, 52, 92],
    [155, -210, 140, 46, 94],
    [225, -35, 92, 38, 165],
    [-225, 45, 88, 34, 175],
    [25, 225, 180, 42, 88],
    [-165, 200, 115, 36, 86],
    [195, 185, 120, 40, 92],
  ]) {
    addMesh(
      new THREE.ConeGeometry(Math.max(hw, hd) * 0.68, hh, 7),
      hillMat,
      group,
      hx,
      hh * 0.42,
      hz,
      false,
      false
    ).scale.set(1.2, 1, 0.9);
  }

  // 2. Expanded 3x City Asphalt Road Grid (Central E-W Blvd, West/East N-S Avenues, North/South Ring Roads)
  // Central East-West Avenue (Aleja Graniczna: z in [-5.5, 5.5], x in [-136, 136])
  addMesh(new THREE.PlaneGeometry(272, 11), asphaltMat, group, 0, 0.02, 0, false, true, -Math.PI / 2);
  addMesh(new THREE.CircleGeometry(14.5, 28), culDeSacMat, group, 22, 0.022, 0, false, true, -Math.PI / 2);
  // West N-S Avenue (x in [-63, -53], z in [-134, 134]) & East N-S Avenue (x in [59, 69], z in [-134, 134])
  addMesh(new THREE.PlaneGeometry(10, 268), asphaltMat, group, -58, 0.021, 0, false, true, -Math.PI / 2);
  addMesh(new THREE.PlaneGeometry(10, 268), asphaltMat, group, 64, 0.021, 0, false, true, -Math.PI / 2);
  // North Ring Road (Widzewska: z in [-95, -85], x in [-136, 136]) & South Ring Road (Poleska: z in [85, 95], x in [-136, 136])
  addMesh(new THREE.PlaneGeometry(272, 10), asphaltMat, group, 0, 0.022, -90, false, true, -Math.PI / 2);
  addMesh(new THREE.PlaneGeometry(272, 10), asphaltMat, group, 0, 0.022, 90, false, true, -Math.PI / 2);

  const yellowStripeGeo = sharedGeo('road_stripe_ew', () => new THREE.PlaneGeometry(2.4, 0.22));
  const yellowStripeNsGeo = sharedGeo('road_stripe_ns', () => new THREE.PlaneGeometry(0.22, 2.4));
  for (let x = -130; x <= 130; x += 6) {
    if ((x >= -64 && x <= -52) || (x >= 58 && x <= 70) || (x >= 10 && x <= 34)) continue;
    addMesh(yellowStripeGeo, paintYellowMat, group, x, 0.044, 0, false, false, -Math.PI / 2);
  }
  for (let x = -130; x <= 130; x += 6) {
    if ((x >= -64 && x <= -52) || (x >= 58 && x <= 70)) continue;
    addMesh(yellowStripeGeo, paintYellowMat, group, x, 0.044, -90, false, false, -Math.PI / 2);
    addMesh(yellowStripeGeo, paintYellowMat, group, x, 0.044, 90, false, false, -Math.PI / 2);
  }
  for (let z = -128; z <= 128; z += 6) {
    if (Math.abs(z) <= 7 || Math.abs(z + 90) <= 6.5 || Math.abs(z - 90) <= 6.5) continue;
    addMesh(yellowStripeNsGeo, paintYellowMat, group, -58, 0.044, z, false, false, -Math.PI / 2);
    addMesh(yellowStripeNsGeo, paintYellowMat, group, 64, 0.044, z, false, false, -Math.PI / 2);
  }
  const whiteMarkerGeo = sharedGeo('road_white_mark', () => new THREE.PlaneGeometry(0.28, 3.2));
  for (let i = 0; i <= 4; i++) {
    addMesh(whiteMarkerGeo, paintWhiteMat, group, -40 + i * 10, 0.046, -3.2, false, false, -Math.PI / 2);
  }

  // 3-6. Sidewalks, Backyard Fences & Low Brick Walls, and Stepped Parkour Crates
  const staticBoxes: [number, number, number, number, number, number, THREE.Material, boolean, SurfaceType][] = [
    // Central North & South Sidewalks split cleanly at West Ave (-63..-53) and East Ave (59..69)
    [-101.5, 0, -8.5, 73, 0.14, 6.0, concreteMat, false, 'concrete'],
    [-101.5, 0, 8.5, 73, 0.14, 6.0, concreteMat, false, 'concrete'],
    [-18.0, 0, -8.5, 70, 0.14, 6.0, concreteMat, false, 'concrete'],
    [-18.0, 0, 8.5, 70, 0.14, 6.0, concreteMat, false, 'concrete'],
    [39.0, 0, -8.5, 22, 0.14, 6.0, concreteMat, false, 'concrete'],
    [39.0, 0, 8.5, 22, 0.14, 6.0, concreteMat, false, 'concrete'],
    [103.5, 0, -8.5, 69, 0.14, 6.0, concreteMat, false, 'concrete'],
    [103.5, 0, 8.5, 69, 0.14, 6.0, concreteMat, false, 'concrete'],
    // N-S Avenue Sidewalks (West Ave & East Ave)
    [-65.0, 0, -48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    [-51.0, 0, -48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    [-65.0, 0, 48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    [-51.0, 0, 48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    [57.0, 0, -48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    [71.0, 0, -48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    [57.0, 0, 48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    [71.0, 0, 48.25, 4.0, 0.14, 73.5, concreteMat, false, 'concrete'],
    // North & South Ring Road Sidewalks
    [-101.5, 0, -83.0, 69, 0.14, 4.0, concreteMat, false, 'concrete'],
    [3.0, 0, -83.0, 108, 0.14, 4.0, concreteMat, false, 'concrete'],
    [103.5, 0, -83.0, 65, 0.14, 4.0, concreteMat, false, 'concrete'],
    [0, 0, -97.0, 272, 0.14, 4.0, concreteMat, false, 'concrete'],
    [-101.5, 0, 83.0, 69, 0.14, 4.0, concreteMat, false, 'concrete'],
    [3.0, 0, 83.0, 108, 0.14, 4.0, concreteMat, false, 'concrete'],
    [103.5, 0, 83.0, 65, 0.14, 4.0, concreteMat, false, 'concrete'],
    [0, 0, 97.0, 272, 0.14, 4.0, concreteMat, false, 'concrete'],
    // Classic central backyard fences, brick walls & parkour crates
    [-26, 0.14, -13.5, 8.5, 1.35, 0.28, woodMat, true, 'wood'],
    [-4, 0.14, -13.5, 5.2, 1.35, 0.28, woodMat, true, 'wood'],
    [18, 0.14, -13.5, 6.5, 0.85, 0.36, brickMat, true, 'concrete'],
    [10, 0.14, 12.2, 11.0, 1.15, 0.36, brickMat, true, 'concrete'],
    [-34, 0.14, -11.5, 2.4, 0.6, 2.4, crateMat, true, 'wood'],
    [-34, 0.14, -14.2, 2.4, 1.35, 2.4, crateMat, true, 'wood'],
    [-34, 0.14, -17.0, 2.6, 2.1, 2.6, crateMat, true, 'wood'],
    [-34, 0.14, -20.2, 3.2, 3.1, 3.2, concreteMat, true, 'concrete'],
    [16.0, 0.02, 5.2, 1.8, 0.78, 1.8, crateMat, true, 'wood'],
    [19.3, 0.02, 5.2, 1.8, 1.44, 1.8, crateMat, true, 'wood'],
    [23.2, 0.02, 5.2, 2.0, 2.02, 2.0, crateMat, true, 'wood'],
  ];
  for (const b of staticBoxes) addBoxCollider(...b);

  // 6b. Multi-Directional Locomotion & Ragdoll Test Staircases
  const buildStaircase = (
    centerX: number,
    startZ: number,
    baseY: number,
    width: number,
    stepCount: number,
    rise: number,
    run: number,
    treadMat: THREE.Material,
    dirZ: -1 | 1 = -1,
    landingDepth = 2.0,
    openLandingBack = false
  ) => {
    const topH = stepCount * rise;
    const endZ = startZ + dirZ * stepCount * run;
    const stairMinZ = Math.min(startZ, endZ);
    const stairMaxZ = Math.max(startZ, endZ);
    const rampMeta = {
      minX: centerX - width * 0.5,
      maxX: centerX + width * 0.5,
      minZ: stairMinZ,
      maxZ: stairMaxZ,
      startY: baseY + Math.min(0.035, rise * 0.15),
      endY: baseY + topH,
    };
    for (let i = 0; i < stepCount; i++) {
      const h = (i + 1) * rise;
      const cz = startZ + dirZ * (i + 0.5) * run;
      addBoxCollider(centerX, baseY, cz, width, h, run, treadMat, true, 'concrete');
      const stepCollider = colliders[colliders.length - 1];
      stepCollider.isStairStep = true;
      if (i === 0) {
        stepCollider.stairRamp = rampMeta;
      }
    }
    const landingZ = endZ + dirZ * landingDepth * 0.5;
    addBoxCollider(centerX, baseY, landingZ, width, topH, landingDepth, treadMat, true, 'concrete');

    const totalRun = stepCount * run + landingDepth;
    const curbCenterZ = startZ + dirZ * totalRun * 0.5;
    const curbMinZ = Math.min(startZ, startZ + dirZ * totalRun);
    const curbMaxZ = Math.max(startZ, startZ + dirZ * totalRun);
    for (const side of [-1, 1]) {
      const curbX = centerX + side * (width * 0.5 + 0.09);
      addMesh(new THREE.BoxGeometry(0.16, topH + 0.14, totalRun), concreteMat, group, curbX, baseY + (topH + 0.14) * 0.5, curbCenterZ);
      addCol(curbX - 0.08, curbX + 0.08, baseY, baseY + topH + 0.14, curbMinZ, curbMaxZ, true, 'concrete');
    }
    if (!openLandingBack) {
      // Optional visual stop-curb only omitted when open plunge balcony is requested
    }
  };

  // Staircase 1: Normal steps (11 x 0.14m rise, 0.34m run -> 1.68m height)
  buildStaircase(4.2, -11.5, 0.14, 2.6, 11, 0.14, 0.34, concreteMat, -1);
  // Staircase 2: Bigger steps (6 x 0.28m rise, 0.56m run -> 1.82m height)
  buildStaircase(9.4, -11.5, 0.14, 2.8, 6, 0.28, 0.56, woodMat, -1);

  // 6c. Ragdoll Stunt & Physics Test Park
  // (A) 22-Step Grand Concrete Ragdoll Staircase + Open 4.1m Plunge Balcony & Lower Crash Crates (South Yard)
  buildStaircase(-6.0, 11.5, 0.14, 3.8, 22, 0.18, 0.36, concreteMat, 1, 3.0, true);
  // Side concrete step-up / lower crash rails & landing crates behind the Grand Staircase plunge
  addBoxCollider(-6.0, 0.0, 25.0, 4.4, 0.85, 0.36, brickMat, true, 'concrete');
  addBoxCollider(-6.0, 0.0, 28.2, 2.8, 1.45, 2.4, crateMat, true, 'wood');
  // Tiered Drop-Off Ledge Stack (1.6m / 3.0m / 4.6m) next to the Grand Staircase
  addBoxCollider(-13.5, 0.0, 14.5, 3.2, 1.55, 3.2, crateMat, true, 'wood');
  addBoxCollider(-13.5, 0.0, 18.2, 3.4, 3.0, 3.4, concreteMat, true, 'concrete');
  addBoxCollider(-13.5, 0.0, 22.4, 3.8, 4.6, 3.8, concreteMat, true, 'concrete');
  addBoxCollider(-13.5, 0.0, 27.6, 3.6, 0.65, 0.32, woodMat, true, 'wood');

  // (B) North-West Ragdoll Stunt Pad: Low-Trip Hurdle Lane (LOW_TRIP) & Overhead Clotheline Beams (UPPER_BONK)
  addBoxCollider(-14.0, 0, -18.5, 21.0, 0.14, 9.0, concreteMat, false, 'concrete');
  for (const [hx, hHeight, hMat] of [
    [-20.0, 0.38, woodMat],
    [-16.0, 0.58, brickMat],
    [-12.0, 0.78, woodMat],
    [-8.0, 0.98, brickMat],
  ] as const) {
    addBoxCollider(hx, 0.14, -15.5, 0.24, hHeight, 3.4, hMat, true, 'concrete');
  }
  for (const [bx, clearY] of [
    [-19.0, 1.32],
    [-14.5, 1.48],
    [-10.0, 1.64],
  ] as const) {
    const beamH = 0.34;
    const totalColH = clearY + beamH;
    addBoxCollider(bx, 0.14, -22.3, 0.32, totalColH, 0.32, steelMat, false, 'concrete');
    addBoxCollider(bx, 0.14, -18.7, 0.32, totalColH, 0.32, steelMat, false, 'concrete');
    addBoxCollider(bx, 0.14 + clearY, -20.5, 0.38, beamH, 3.92, ladderRungMat, true, 'concrete');
  }

  // (C) South-East Sweeper Gauntlet Concrete Pad (hosts Ankle & Chest/Head Sweepers)
  addBoxCollider(19.5, 0, 17.5, 16.5, 0.022, 9.5, concreteMat, false, 'concrete');

  // 7. Crouch-Only Low-Clearance Underpass Tunnel
  const tunnelX = -24;
  const tunnelZ = 14.5;
  addBoxCollider(tunnelX - 2.2, 0.14, tunnelZ, 0.7, 1.32, 5.0, brickMat, false, 'concrete');
  addBoxCollider(tunnelX + 2.2, 0.14, tunnelZ, 0.7, 1.32, 5.0, brickMat, false, 'concrete');
  addBoxCollider(tunnelX, 1.46, tunnelZ, 5.26, 0.55, 5.14, concreteMat, true, 'concrete');

  // 8. Twin 3x-Height Ganton Lookout Watchtowers with Precision Steel/Wood Ladders
  const towerPadY = 0.14;
  const deckBaseY = 13.96; // 3x original height (4.74m -> 14.22m deck top)
  const deckThick = 0.26;
  const deckTopY = deckBaseY + deckThick; // 14.22m

  const buildWatchtower = (towerX: number, towerZ: number, eastJumpGap: boolean) => {
    addBoxCollider(towerX, 0, towerZ, 4.2, towerPadY, 4.2, concreteMat, false, 'concrete');
    for (const sx of [-1.68, 1.68]) {
      for (const sz of [-1.68, 1.68]) {
        addBoxCollider(towerX + sx, towerPadY, towerZ + sz, 0.3, deckBaseY - towerPadY, 0.3, steelMat, false, 'concrete');
      }
    }

    const span = deckBaseY - towerPadY;
    const braceGeo = sharedGeo('wt_brace', () => new THREE.BoxGeometry(5.15, 0.11, 0.11));
    const tieZGeo = sharedGeo('wt_tie_z', () => new THREE.BoxGeometry(0.14, 0.16, 3.36));
    const tieXGeo = sharedGeo('wt_tie_x', () => new THREE.BoxGeometry(3.36, 0.16, 0.14));
    for (let t = 0; t < 3; t++) {
      const cy = towerPadY + span * ((t * 2 + 1) / 6);
      const flip = t % 2 === 0 ? 1 : -1;
      addMesh(braceGeo, steelMat, group, towerX + 1.68, cy, towerZ, true, false, 0, Math.PI / 2, 0.84 * flip);
      addMesh(braceGeo, steelMat, group, towerX, cy, towerZ - 1.68, true, false, 0, 0, 0.84 * flip);
      addMesh(braceGeo, steelMat, group, towerX, cy, towerZ + 1.68, true, false, 0, 0, -0.84 * flip);
      if (t < 2) {
        const tieY = towerPadY + span * ((t + 1) / 3);
        addMesh(tieZGeo, steelMat, group, towerX + 1.68, tieY, towerZ);
        addMesh(tieXGeo, steelMat, group, towerX, tieY, towerZ - 1.68);
        addMesh(tieXGeo, steelMat, group, towerX, tieY, towerZ + 1.68);
      }
    }

    addBoxCollider(towerX, deckBaseY, towerZ, 3.9, deckThick, 3.9, woodMat, true, 'wood');
    addBoxCollider(towerX, deckTopY, towerZ - 1.85, 3.9, 1.08, 0.2, steelMat, false, 'concrete');
    addBoxCollider(towerX - 1.85, deckTopY, towerZ - 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
    addBoxCollider(towerX - 1.85, deckTopY, towerZ + 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
    if (eastJumpGap) {
      addBoxCollider(towerX + 1.85, deckTopY, towerZ - 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
      addBoxCollider(towerX + 1.85, deckTopY, towerZ + 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
    } else {
      addBoxCollider(towerX + 1.85, deckTopY, towerZ, 0.2, 1.08, 3.9, steelMat, false, 'concrete');
    }

    const rungX = towerX - 2.08;
    const rungZ = towerZ;
    const railHalfWidth = 0.24;
    const railHeight = deckTopY - towerPadY + 0.76;
    const rungYs: number[] = [];
    for (let ry = 0.34; ry <= deckTopY + 0.04; ry += 0.34) rungYs.push(Number(ry.toFixed(3)));

    const railGeo = sharedGeo('wt_rail', () => new THREE.CylinderGeometry(0.028, 0.028, railHeight, 8));
    const bracketGeo = sharedGeo('wt_bracket', () => new THREE.BoxGeometry(0.18, 0.06, 0.06));
    const rungGeo = sharedGeo('wt_rung', () => new THREE.CylinderGeometry(0.019, 0.019, railHalfWidth * 2, 8));
    for (const side of [-1, 1]) {
      const rz = rungZ + side * railHalfWidth;
      addMesh(railGeo, steelMat, group, rungX, towerPadY + railHeight / 2, rz, true, false);
      for (let by = 2.4; by <= deckTopY - 0.1; by += 2.35) {
        addMesh(bracketGeo, steelMat, group, rungX + 0.08, by, rz, false, false);
      }
      addMesh(bracketGeo, steelMat, group, rungX + 0.08, deckTopY - 0.12, rz, false, false);
      addCol(rungX - 0.032, rungX + 0.032, deckTopY, towerPadY + railHeight, rz - 0.032, rz + 0.032);
    }
    for (const ry of rungYs) {
      addMesh(rungGeo, ladderRungMat, group, rungX, ry, rungZ, true, false, Math.PI / 2);
    }
    addCol(rungX - 0.042, rungX + 0.042, towerPadY, deckTopY, rungZ - railHalfWidth - 0.032, rungZ + railHalfWidth + 0.032);

    ladders.push({ rungX, rungZ, outX: -1, outZ: 0, facingYaw: Math.PI / 2, railHalfWidth, baseY: towerPadY, topY: deckTopY, rungYs });
  };

  buildWatchtower(29.5, 2.5, true);
  buildWatchtower(37.4, 2.5, false);

  // 8b. Set-Distance Parkour & Roll Course (z = -31.0, exact 2.0m / 3.5m / 5.0m / 6.0m gaps + 1.15m Roll Gate)
  {
    const cz = -31.0;
    const deckH = 0.62;
    const deckW = 4.0;

    const addDistanceMarker = (x: number, y: number, z: number, title: string, sub: string) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 96;
      const ctx2d = c.getContext('2d');
      if (ctx2d) {
        ctx2d.fillStyle = '#181a1f';
        ctx2d.fillRect(0, 0, 256, 96);
        ctx2d.strokeStyle = '#deb13c';
        ctx2d.lineWidth = 4;
        ctx2d.strokeRect(4, 4, 248, 88);
        ctx2d.fillStyle = '#f5f5f4';
        ctx2d.font = '700 30px "Oswald", sans-serif';
        ctx2d.textAlign = 'center';
        ctx2d.fillText(title, 128, 44);
        ctx2d.fillStyle = '#7ce07d';
        ctx2d.font = '600 18px "JetBrains Mono", monospace';
        ctx2d.fillText(sub, 128, 74);
      }
      const tex = trackTex(new THREE.CanvasTexture(c));
      tex.colorSpace = THREE.SRGBColorSpace;
      const signMat = mat({ map: tex, roughness: 0.6, metalness: 0.05 });
      addMesh(sharedGeo('marker_post', () => new THREE.BoxGeometry(0.12, 1.15, 0.12)), steelMat, group, x, y + 0.575, z);
      addMesh(sharedGeo('marker_board', () => new THREE.BoxGeometry(1.5, 0.56, 0.06)), signMat, group, x, y + 1.38, z);
    };

    const courseStripeGeo = new THREE.PlaneGeometry(0.24, deckW - 0.2);

    // Entry step-up + Approach Runway (x: -26.0 .. -20.0)
    addBoxCollider(-26.9, 0, cz, 1.8, 0.30, 2.6, woodMat, true, 'wood');
    addBoxCollider(-23.0, 0, cz, 6.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintWhiteMat, group, -20.15, deckH + 0.008, cz, false, false, -Math.PI / 2);

    // Gap 1: 2.00m Walk Jump (-20.0 .. -18.0) -> Platform 2 (-18.0 .. -13.0)
    addBoxCollider(-15.5, 0, cz, 5.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, -17.85, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addMesh(courseStripeGeo, paintWhiteMat, group, -13.15, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(-19.0, 0, cz - 2.9, '2.0m GAP', 'WALK JUMP');

    // Gap 2: 3.50m Run Jump (-13.0 .. -9.5) -> Platform 3 (-9.5 .. -3.5)
    addBoxCollider(-6.5, 0, cz, 6.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, -9.35, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addMesh(courseStripeGeo, paintWhiteMat, group, -3.65, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(-11.25, 0, cz - 2.9, '3.5m GAP', 'RUN JUMP');

    // Gap 3: 5.00m Sprint Jump (-3.5 .. +1.5) -> Platform 4 (+1.5 .. +8.5)
    addBoxCollider(5.0, 0, cz, 7.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, 1.65, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addMesh(courseStripeGeo, paintWhiteMat, group, 8.35, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(-1.0, 0, cz - 2.9, '5.0m GAP', 'SPRINT JUMP');

    // 1.15m Roll-Under Gate mounted on Platform 4 (x = 5.0)
    const gateClear = 1.15;
    const beamThick = 0.34;
    addBoxCollider(5.0, deckH, cz - 1.75, 0.32, gateClear + beamThick, 0.32, steelMat, false, 'concrete');
    addBoxCollider(5.0, deckH, cz + 1.75, 0.32, gateClear + beamThick, 0.32, steelMat, false, 'concrete');
    addBoxCollider(5.0, deckH + gateClear, cz, 0.38, beamThick, 3.82, ladderRungMat, true, 'concrete');
    addDistanceMarker(5.0, deckH, cz - 2.75, '1.15m GATE', 'ROLL UNDER (C)');

    // Gap 4: 6.00m Hyper Tap-Sprint / Dive-Roll (+8.5 .. +14.5) -> Platform 5 (+14.5 .. +20.5)
    addBoxCollider(17.5, 0, cz, 6.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, 14.65, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(11.5, 0, cz - 2.9, '6.0m GAP', 'TAP-SPRINT / DIVE');

    // Tiered Roll-Drop Ledges east of Platform 5 (1.6m / 2.6m / 3.6m)
    addBoxCollider(22.0, 0, cz, 1.8, 0.85, 2.8, crateMat, true, 'wood');
    addBoxCollider(24.5, 0, cz, 2.8, 1.60, 4.0, crateMat, true, 'wood');
    addBoxCollider(27.6, 0, cz, 2.8, 2.60, 4.0, concreteMat, true, 'concrete');
    addBoxCollider(30.8, 0, cz, 3.0, 3.60, 4.0, concreteMat, true, 'concrete');
    addDistanceMarker(27.6, 0, cz - 2.9, 'ROLL DROPS', '1.6 / 2.6 / 3.6m');
  }

  // 9. Multi-Part Los Santos Palm Trees
  for (const [tx, tz, height, leanAngle, rotY] of [
    [-22, -6.5, 8.2, 0.18, 0.4],
    [-2, -6.5, 8.8, 0.14, 1.9],
    [16, -9.8, 9.2, 0.22, 2.7],
    [31, 9.5, 8.5, 0.16, -0.8],
    [-36, 7.0, 9.0, 0.19, 0.9],
    [-8, 6.8, 8.4, 0.15, -2.1],
  ]) {
    const palm = new THREE.Group();
    palm.position.set(tx, 0.14, tz);
    palm.rotation.y = rotY;
    group.add(palm);

    const sinY = Math.sin(rotY);
    const cosY = Math.cos(rotY);
    const segs = 6;
    const segH = height / segs;
    let curY = 0;
    let curZ = 0;
    for (let i = 0; i < segs; i++) {
      const rBot = 0.24 - i * 0.022;
      const rTop = 0.215 - i * 0.022;
      const tilt = leanAngle * ((i + 0.5) / segs);
      curZ += Math.sin(tilt) * segH * 0.45;
      addMesh(new THREE.CylinderGeometry(rTop, rBot, segH + 0.08, 7), palmTrunkMat, palm, 0, curY + segH * 0.5, curZ, true, false, tilt);
      const wx = tx + sinY * curZ;
      const wz = tz + cosY * curZ;
      const rMid = (rBot + rTop) * 0.5;
      addCol(wx - rMid, wx + rMid, i === 0 ? 0 : 0.14 + curY, 0.14 + curY + segH, wz - rMid, wz + rMid, false, 'wood');
      curY += segH;
    }

    const crown = new THREE.Group();
    crown.position.set(0, curY, curZ);
    palm.add(crown);
    const frondGeo = sharedGeo('palm_frond', () => new THREE.ConeGeometry(0.55, 3.2, 4));
    for (let f = 0; f < 7; f++) {
      const frondPivot = new THREE.Group();
      frondPivot.rotation.y = (f / 7) * Math.PI * 2;
      frondPivot.rotation.x = 0.42 + (f % 2) * 0.18;
      addMesh(frondGeo, palmFrondMat, frondPivot, 0, 0, 1.65, true, false, Math.PI / 2).scale.set(0.9, 1, 0.16);
      crown.add(frondPivot);
    }

    const crownWX = tx + sinY * curZ;
    const crownWY = 0.14 + curY;
    const crownWZ = tz + cosY * curZ;
    addCol(crownWX - 1.35, crownWX + 1.35, crownWY - 0.34, crownWY + 0.14, crownWZ - 1.35, crownWZ + 1.35, false, 'wood');
    addCol(crownWX - 0.55, crownWX + 0.55, crownWY + 0.14, crownWY + 0.38, crownWZ - 0.55, crownWZ + 0.55, false, 'wood');
  }

  // 10. Perimeter Boundary Walls (3x city: 280x280m)
  const bound = 140;
  const wallH = 2.4;
  addBoxCollider(0, 0, -bound, bound * 2, wallH, 1.4, brickMat, false, 'concrete');
  addBoxCollider(0, 0, bound, bound * 2, wallH, 1.4, brickMat, false, 'concrete');
  addBoxCollider(-bound, 0, 0, 1.4, wallH, bound * 2, brickMat, false, 'concrete');
  addBoxCollider(bound, 0, 0, 1.4, wallH, bound * 2, brickMat, false, 'concrete');

  // 11. Simple Brown Tile Swinging Test Door on North Sidewalk (near spawn)
  {
    const doorX = 2.5;
    const doorCenterZ = -8.2;
    const baseY = 0.14;
    const doorWidth = 1.20;
    const doorHeight = 2.16;
    const doorThick = 0.08;

    // Minimal concrete posts & header to anchor the test doorway
    addBoxCollider(doorX, baseY, doorCenterZ - 0.78, 0.24, 2.36, 0.36, concreteMat, false, 'concrete');
    addBoxCollider(doorX, baseY, doorCenterZ + 0.78, 0.24, 2.36, 0.36, concreteMat, false, 'concrete');
    addBoxCollider(doorX, baseY + 2.18, doorCenterZ, 0.28, 0.20, 1.92, concreteMat, false, 'concrete');

    const hingeX = doorX;
    const hingeZ = doorCenterZ - 0.60;
    const doorPivot = new THREE.Group();
    doorPivot.userData.dynamic = true;
    doorPivot.position.set(hingeX, baseY, hingeZ);
    group.add(doorPivot);

    // Plain brown tile door slab extending along +Z from hinge (0 .. doorWidth)
    const leafGeo = trackGeo(new THREE.BoxGeometry(doorThick, doorHeight - 0.02, doorWidth));
    const leafMesh = new THREE.Mesh(leafGeo, brownTileMat);
    leafMesh.position.set(0, doorHeight * 0.5 + 0.01, doorWidth * 0.5);
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    doorPivot.add(leafMesh);

    doors.push({
      pivot: doorPivot,
      hingeX,
      hingeZ,
      baseY,
      width: doorWidth,
      height: doorHeight,
      thickness: doorThick,
      closedDirX: 0,
      closedDirZ: 1,
      angle: 0,
      angularVel: 0,
      minAngle: -Math.PI * 0.68,
      maxAngle: Math.PI * 0.68,
    });
  }

  const getBaseSurfaceAt = (x: number, z: number): SurfaceType => {
    const distCul = Math.hypot(x - 22, z);
    if (
      distCul <= 14.5 ||
      (Math.abs(x) <= 136 && (Math.abs(z) <= 5.5 || Math.abs(z + 90) <= 5.0 || Math.abs(z - 90) <= 5.0)) ||
      (Math.abs(z) <= 134 && ((x >= -63 && x <= -53) || (x >= 59 && x <= 69)))
    ) {
      return 'asphalt';
    }
    if (
      (Math.abs(x) <= 138 && (Math.abs(z + 8.5) <= 3.0 || Math.abs(z - 8.5) <= 3.0 || Math.abs(z + 90) <= 9.0 || Math.abs(z - 90) <= 9.0)) ||
      (Math.abs(z) <= 134 && ((x >= -67 && x <= -49) || (x >= 55 && x <= 73)))
    ) {
      return 'concrete';
    }
    return 'grass';
  };

  // 15. Multi-Height Motorized Ragdoll Sweeper Gauntlet (Ankle, Waist, and Chest/Head Heights)
  const padRedMat = mat({ color: 0xc22b2b, roughness: 0.45, metalness: 0.08 });
  const hazardRingMat = mat({ color: 0xd9a82b, roughness: 0.85, ...polyOffset });
  const buildSweeperMachine = (
    id: string,
    swX: number,
    swZ: number,
    swBaseY: number,
    armLength: number,
    armHeight: number,
    angularSpeed: number
  ) => {
    const postRadius = 0.38;
    const armRadius = 0.11;
    const postHeight = Math.max(0.96, armHeight + 0.24);

    const sweeperGroup = new THREE.Group();
    sweeperGroup.position.set(swX, swBaseY, swZ);
    group.add(sweeperGroup);

    addMesh(new THREE.RingGeometry(armLength - 0.14, armLength + 0.06, 40), hazardRingMat, sweeperGroup, 0, 0.008, 0, false, true, -Math.PI / 2);
    addMesh(new THREE.CylinderGeometry(0.56, 0.64, 0.14, 16), steelMat, sweeperGroup, 0, 0.07, 0);
    addMesh(new THREE.CylinderGeometry(postRadius, postRadius + 0.06, postHeight, 16), steelMat, sweeperGroup, 0, postHeight * 0.5 + 0.08, 0);
    addMesh(new THREE.CylinderGeometry(postRadius + 0.02, postRadius + 0.02, 0.14, 16), ladderRungMat, sweeperGroup, 0, 0.34, 0, false, false);
    addCol(swX - postRadius, swX + postRadius, swBaseY, swBaseY + postHeight + 0.16, swZ - postRadius, swZ + postRadius);

    const armPivot = new THREE.Group();
    armPivot.userData.dynamic = true;
    armPivot.position.y = armHeight;
    sweeperGroup.add(armPivot);
    addMesh(new THREE.CylinderGeometry(postRadius + 0.05, postRadius + 0.05, 0.24, 16), ladderRungMat, armPivot, 0, 0, 0, true, false);

    const coreLength = armLength - 0.15;
    addMesh(new THREE.CylinderGeometry(0.045, 0.045, coreLength, 10), steelMat, armPivot, coreLength * 0.5, 0, 0, true, false, 0, 0, -Math.PI / 2);
    const padLen = armLength - postRadius - 0.22;
    addMesh(new THREE.CapsuleGeometry(armRadius, padLen, 6, 12), padRedMat, armPivot, postRadius + 0.16 + padLen * 0.5, 0, 0, true, true, 0, 0, -Math.PI / 2);
    addMesh(new THREE.BoxGeometry(0.46, 0.24, 0.28), steelMat, armPivot, -(postRadius + 0.25), 0, 0, true, false);

    sweepers.push({
      id,
      x: swX,
      baseY: swBaseY,
      z: swZ,
      postRadius,
      armLength,
      armHeight,
      armRadius,
      angle: 0,
      angularSpeed,
      pivot: armPivot,
      cooldown: 0,
    });
  };

  buildSweeperMachine('sweeper_machine_1', 13.5, 0.0, 0.022, 2.85, 0.72, 1.95);
  buildSweeperMachine('sweeper_ankle_2', 15.8, 17.5, 0.022, 2.65, 0.34, -2.35);
  buildSweeperMachine('sweeper_high_3', 23.0, 17.5, 0.022, 2.65, 1.24, 2.45);

  // 16. Sidewalk Wooden & Steel Sitting Benches (usable by player [E] & NPCs via dialogue order)
  const addParkBench = (
    id: string,
    bx: number,
    baseY: number,
    bz: number,
    facingYaw: number
  ) => {
    const benchW = 1.76;
    const benchD = 0.54;
    const seatH = 0.44;

    const benchGroup = new THREE.Group();
    benchGroup.position.set(bx, baseY, bz);
    benchGroup.rotation.y = facingYaw;
    group.add(benchGroup);

    // Steel side frames / legs
    for (const sx of [-0.74, 0.74]) {
      addMesh(sharedGeo('bench_leg', () => new THREE.BoxGeometry(0.06, seatH - 0.02, 0.42)), steelMat, benchGroup, sx, (seatH - 0.02) * 0.5, 0);
      addMesh(sharedGeo('bench_back_post', () => new THREE.BoxGeometry(0.05, 0.48, 0.05)), steelMat, benchGroup, sx, seatH + 0.22, -0.22, true, true, -0.14, 0, 0);
      addMesh(sharedGeo('bench_armrest', () => new THREE.BoxGeometry(0.065, 0.045, 0.44)), steelMat, benchGroup, sx, seatH + 0.17, -0.02);
      addMesh(sharedGeo('bench_arm_post', () => new THREE.BoxGeometry(0.045, 0.16, 0.045)), steelMat, benchGroup, sx, seatH + 0.08, 0.16);
    }

    // Wooden seat slats
    const seatSlatGeo = sharedGeo('bench_seat_slat', () => new THREE.BoxGeometry(benchW, 0.045, 0.11));
    for (const sz of [-0.14, 0.0, 0.14]) {
      addMesh(seatSlatGeo, woodMat, benchGroup, 0, seatH - 0.015, sz);
    }

    // Wooden backrest slats
    const backSlatGeo = sharedGeo('bench_back_slat', () => new THREE.BoxGeometry(benchW, 0.12, 0.045));
    addMesh(backSlatGeo, woodMat, benchGroup, 0, seatH + 0.18, -0.21, true, true, -0.14, 0, 0);
    addMesh(backSlatGeo, woodMat, benchGroup, 0, seatH + 0.34, -0.235, true, true, -0.14, 0, 0);

    // World AABB colliders (seat base + angled backrest)
    const sinY = Math.sin(facingYaw);
    const cosY = Math.cos(facingYaw);
    const toWorldXZ = (lx: number, lz: number): [number, number] => [
      bx + lx * cosY + lz * sinY,
      bz - lx * sinY + lz * cosY,
    ];
    const addLocalCol = (lxMin: number, lxMax: number, yMin: number, yMax: number, lzMin: number, lzMax: number, climbable: boolean) => {
      const [wx1, wz1] = toWorldXZ(lxMin, lzMin);
      const [wx2, wz2] = toWorldXZ(lxMax, lzMax);
      addCol(
        Math.min(wx1, wx2),
        Math.max(wx1, wx2),
        baseY + yMin,
        baseY + yMax,
        Math.min(wz1, wz2),
        Math.max(wz1, wz2),
        climbable,
        'wood'
      );
    };

    addLocalCol(-benchW * 0.5, benchW * 0.5, 0, seatH, -0.24, 0.20, true);
    addLocalCol(-benchW * 0.5, benchW * 0.5, seatH, seatH + 0.46, -0.30, -0.17, false);
    addLocalCol(-benchW * 0.5, -benchW * 0.5 + 0.08, seatH, seatH + 0.20, -0.24, 0.20, false);
    addLocalCol(benchW * 0.5 - 0.08, benchW * 0.5, seatH, seatH + 0.20, -0.24, 0.20, false);

    const seats = [-0.42, 0.42].map((lx) => {
      const [worldX, worldZ] = toWorldXZ(lx, 0.05);
      const [approachX, approachZ] = toWorldXZ(lx, 0.62);
      return {
        worldX,
        worldZ,
        approachX,
        approachZ,
        occupantId: null,
      };
    });

    benches.push({
      id,
      x: bx,
      baseY,
      z: bz,
      seatY: baseY + seatH,
      facingYaw,
      width: benchW,
      depth: benchD,
      seats,
    });
  };

  // District Benches across North RTS & South ŁKS
  addParkBench('bench_north_1', -14.5, 0.14, -10.6, 0);
  addParkBench('bench_north_2', -6.5, 0.14, -10.6, 0);
  addParkBench('bench_north_3', 12.5, 0.14, -10.6, 0);
  addParkBench('bench_north_west', -86.0, 0.14, -10.6, 0);
  addParkBench('bench_north_east', 92.0, 0.14, -10.6, 0);
  addParkBench('bench_north_ring', -22.0, 0.14, -84.2, Math.PI);

  addParkBench('bench_south_1', -17.5, 0.14, 10.6, Math.PI);
  addParkBench('bench_south_2', 4.0, 0.14, 10.6, Math.PI);
  addParkBench('bench_south_west', -88.0, 0.14, 10.6, Math.PI);
  addParkBench('bench_south_park_1', -95.0, 0.14, 42.0, 0);
  addParkBench('bench_south_park_2', -87.0, 0.14, 52.0, Math.PI);
  addParkBench('bench_south_east', 94.0, 0.14, 10.6, Math.PI);
  addParkBench('bench_south_ring', 16.0, 0.14, 84.2, 0);

  // 17. Two-Sided Turf Split (North z < 0 = RTS | South z > 0 = ŁKS), 3x City Districts & Polish Slang Graffiti
  const rtsRedMat = mat({ color: 0xc8102e, roughness: 0.72, metalness: 0.04 });
  const lksRedMat = mat({ color: 0xd61f26, roughness: 0.72, metalness: 0.04 });
  const clubWhiteMat = mat({ color: 0xf4f4f6, roughness: 0.76, metalness: 0.02 });
  const stuccoMat = mat({ map: textures.stucco, color: 0xd4c2a8, roughness: 0.88, metalness: 0.02 });
  const warmPlasterMat = mat({ map: textures.stucco, color: 0xc29e82, roughness: 0.9, metalness: 0.02 });
  const coolPlasterMat = mat({ map: textures.stucco, color: 0xb7bcc4, roughness: 0.88, metalness: 0.02 });
  const slatePlasterMat = mat({ map: textures.stucco, color: 0x868c96, roughness: 0.9, metalness: 0.02 });
  const roofTrimMat = mat({ color: 0x2c3038, roughness: 0.76, metalness: 0.18 });
  const glassDarkMat = mat({ color: 0x1c2733, roughness: 0.22, metalness: 0.65 });
  const dumpsterGreenMat = mat({ color: 0x2b4a3a, roughness: 0.68, metalness: 0.25 });
  const hydrantRedMat = mat({ color: 0xb91c1c, roughness: 0.48, metalness: 0.28 });
  const planterSoilMat = mat({ color: 0x3b2d22, roughness: 0.96 });
  const lampGlowMat = mat({ color: 0xfff1c9, emissive: 0xffd98a, emissiveIntensity: 0.65, roughness: 0.3 });

  const rtsMuralMats = textures.rtsGraffitis.map((tex) =>
    mat({ map: tex, roughness: 0.86, metalness: 0.02, ...polyOffset })
  );
  const lksMuralMats = textures.lksGraffitis.map((tex) =>
    mat({ map: tex, roughness: 0.86, metalness: 0.02, ...polyOffset })
  );
  const slangMuralMats = textures.slangGraffitis.map((tex) =>
    mat({ map: tex, roughness: 0.86, metalness: 0.02, ...polyOffset })
  );

  // 17a. Crosswalk Zebra Stripes & Full-City Turf Curb Split
  const crosswalkGeo = sharedGeo('crosswalk_bar', () => new THREE.PlaneGeometry(1.75, 0.56));
  for (const cx of [-96, -68, -48, -16.5, -0.5, 53, 75, 104]) {
    for (let cz = -4.5; cz <= 4.5; cz += 1.28) {
      addMesh(crosswalkGeo, paintWhiteMat, group, cx, 0.046, cz, false, true, -Math.PI / 2);
    }
  }
  const crosswalkNsGeo = sharedGeo('crosswalk_bar_ns', () => new THREE.PlaneGeometry(0.56, 1.75));
  for (const aveX of [-58, 64]) {
    for (const cz of [-13, 13, -79, -101, 79, 101]) {
      for (let ox = -3.8; ox <= 3.8; ox += 1.28) {
        addMesh(crosswalkNsGeo, paintWhiteMat, group, aveX + ox, 0.046, cz, false, true, -Math.PI / 2);
      }
    }
  }

  const curbStripeGeo = sharedGeo('curb_stripe', () => new THREE.BoxGeometry(2.2, 0.05, 0.28));
  for (let cx = -134; cx <= 134; cx += 2.2) {
    if ((cx >= -63.5 && cx <= -52.5) || (cx >= 58.5 && cx <= 69.5)) continue;
    const idx = Math.round((cx + 134) / 2.2);
    // North curb (RTS: Red-White-Red)
    addMesh(curbStripeGeo, idx % 3 === 1 ? clubWhiteMat : rtsRedMat, group, cx, 0.138, -5.64, false, true);
    // South curb (ŁKS: White-Red-White)
    addMesh(curbStripeGeo, idx % 3 === 1 ? lksRedMat : clubWhiteMat, group, cx, 0.138, 5.64, false, true);
  }

  // Reusable Wall Ladder Helper for climbable city rooftops
  const buildWallLadder = (
    lx: number,
    lz: number,
    baseY: number,
    topY: number,
    outX: -1 | 0 | 1,
    outZ: -1 | 0 | 1
  ) => {
    const railHalfWidth = 0.24;
    const railHeight = topY - baseY + 0.72;
    const facingYaw = Math.atan2(-outX, -outZ);
    const rungYs: number[] = [];
    for (let ry = baseY + 0.34; ry <= topY + 0.04; ry += 0.34) rungYs.push(Number(ry.toFixed(3)));
    const railGeo = sharedGeo(`bld_rail_${railHeight.toFixed(2)}`, () => new THREE.CylinderGeometry(0.028, 0.028, railHeight, 8));
    const rungGeo = sharedGeo('wt_rung', () => new THREE.CylinderGeometry(0.019, 0.019, railHalfWidth * 2, 8));
    for (const side of [-1, 1]) {
      const rx = lx + outZ * side * railHalfWidth;
      const rz = lz - outX * side * railHalfWidth;
      addMesh(railGeo, steelMat, group, rx, baseY + railHeight * 0.5, rz, true, false);
    }
    for (const ry of rungYs) {
      addMesh(
        rungGeo,
        ladderRungMat,
        group,
        lx,
        ry,
        lz,
        true,
        false,
        outZ !== 0 ? 0 : Math.PI / 2,
        0,
        outZ !== 0 ? Math.PI / 2 : 0
      );
    }
    addCol(
      lx - (outZ !== 0 ? railHalfWidth : 0.04),
      lx + (outZ !== 0 ? railHalfWidth : 0.04),
      baseY,
      topY,
      lz - (outX !== 0 ? railHalfWidth : 0.04),
      lz + (outX !== 0 ? railHalfWidth : 0.04),
      false,
      'concrete'
    );
    ladders.push({
      rungX: lx,
      rungZ: lz,
      outX,
      outZ,
      facingYaw,
      railHalfWidth,
      baseY,
      topY,
      rungYs,
    });
  };

  // 17b. Urban Buildings with Windows, Rooftop Units, Ladders & Street Graffitis
  const buildUrbanBuilding = (
    bx: number,
    baseY: number,
    bz: number,
    w: number,
    h: number,
    d: number,
    wallMat: THREE.Material,
    faceDir: 1 | -1, // 1 = faces +Z, -1 = faces -Z
    muralMat: THREE.Material,
    awningMat: THREE.Material,
    opts?: { backMuralMat?: THREE.Material; ladderSide?: 'front' | 'back' | 'none' }
  ) => {
    addBoxCollider(bx, baseY, bz, w, h, d, wallMat, true, 'concrete');
    addMesh(new THREE.BoxGeometry(w + 0.16, 0.24, d + 0.16), roofTrimMat, group, bx, baseY + h + 0.08, bz, true, true);
    addBoxCollider(bx - w * 0.2, baseY + h + 0.12, bz, 1.3, 0.72, 1.1, steelMat, true, 'concrete');

    const frontZ = bz + faceDir * (d * 0.5 + 0.02);
    const winW = Math.min(1.15, w * 0.16);
    for (const wxOff of [-w * 0.28, 0, w * 0.28]) {
      addMesh(new THREE.BoxGeometry(winW, 1.15, 0.08), glassDarkMat, group, bx + wxOff, baseY + h - 1.25, frontZ, false, true);
      addMesh(new THREE.BoxGeometry(winW + 0.12, 0.1, 0.12), roofTrimMat, group, bx + wxOff, baseY + h - 1.85, frontZ, false, true);
    }
    addMesh(
      new THREE.BoxGeometry(w * 0.44, 0.14, 0.95),
      awningMat,
      group,
      bx - w * 0.22,
      baseY + 2.45,
      bz + faceDir * (d * 0.5 + 0.44),
      true,
      true,
      faceDir * 0.18,
      0,
      0
    );

    const muralW = Math.min(6.4, w * 0.84);
    const muralH = muralW * 0.5;
    addMesh(
      new THREE.PlaneGeometry(muralW, muralH),
      muralMat,
      group,
      bx + w * 0.06,
      baseY + muralH * 0.5 + 0.22,
      bz + faceDir * (d * 0.5 + 0.03),
      false,
      true,
      0,
      faceDir > 0 ? 0 : Math.PI,
      0
    );

    if (opts?.backMuralMat) {
      addMesh(
        new THREE.PlaneGeometry(muralW, muralH),
        opts.backMuralMat,
        group,
        bx,
        baseY + muralH * 0.5 + 0.22,
        bz - faceDir * (d * 0.5 + 0.03),
        false,
        true,
        0,
        faceDir > 0 ? Math.PI : 0,
        0
      );
    }
    if (opts?.ladderSide && opts.ladderSide !== 'none') {
      const sideSign = opts.ladderSide === 'front' ? faceDir : -faceDir;
      const lz = bz + sideSign * (d * 0.5 + 0.24);
      buildWallLadder(bx - w * 0.34, lz, baseY, baseY + h, 0, sideSign > 0 ? 1 : -1);
    }
  };

  const addGraffitiWall = (
    wx: number,
    baseY: number,
    wz: number,
    w: number,
    h: number,
    muralMat: THREE.Material,
    rotY = 0,
    doubleSidedMat?: THREE.Material
  ) => {
    const isZ = Math.abs(Math.sin(rotY)) > 0.7;
    addBoxCollider(wx, baseY, wz, isZ ? 0.48 : w, h, isZ ? w : 0.48, slatePlasterMat, true, 'concrete');
    const mw = Math.min(w - 0.5, 6.4);
    const mh = Math.min(h - 0.35, mw * 0.5);
    const nx = Math.sin(rotY);
    const nz = Math.cos(rotY);
    addMesh(new THREE.PlaneGeometry(mw, mh), muralMat, group, wx + nx * 0.27, baseY + mh * 0.5 + 0.16, wz + nz * 0.27, false, true, 0, rotY, 0);
    if (doubleSidedMat) {
      addMesh(new THREE.PlaneGeometry(mw, mh), doubleSidedMat, group, wx - nx * 0.27, baseY + mh * 0.5 + 0.16, wz - nz * 0.27, false, true, 0, rotY + Math.PI, 0);
    }
  };

  // --- Central Core Buildings & Murals ---
  buildUrbanBuilding(-39.5, 0.14, -15.6, 6.6, 5.6, 5.4, stuccoMat, 1, rtsMuralMats[0], rtsRedMat, {
    backMuralMat: slangMuralMats[0],
    ladderSide: 'back',
  });
  buildUrbanBuilding(18.5, 0.14, -17.2, 6.8, 5.2, 5.2, warmPlasterMat, 1, rtsMuralMats[1], rtsRedMat, {
    backMuralMat: rtsMuralMats[2],
  });
  addGraffitiWall(-14.0, 0.14, -25.6, 7.6, 3.4, rtsMuralMats[1], 0, slangMuralMats[2]);

  buildUrbanBuilding(-34.5, 0.14, 15.8, 7.0, 5.6, 5.4, stuccoMat, -1, lksMuralMats[0], lksRedMat, {
    backMuralMat: lksMuralMats[2],
    ladderSide: 'back',
  });
  buildUrbanBuilding(4.2, 0.14, 16.4, 6.8, 5.4, 5.2, warmPlasterMat, -1, lksMuralMats[1], clubWhiteMat, {
    backMuralMat: slangMuralMats[1],
  });
  addBoxCollider(-24.0, 2.01, 12.15, 5.0, 2.35, 0.36, stuccoMat, true, 'concrete');
  addMesh(new THREE.PlaneGeometry(4.6, 2.2), lksMuralMats[0], group, -24.0, 3.18, 11.94, false, true, 0, Math.PI, 0);

  // --- NW RTS District (Widzew West Block: x in [-126, -70], z in [-78, -14]) ---
  buildUrbanBuilding(-79.0, 0.14, -17.5, 9.2, 6.2, 6.4, warmPlasterMat, 1, rtsMuralMats[2], rtsRedMat, {
    backMuralMat: slangMuralMats[0],
    ladderSide: 'back',
  });
  buildUrbanBuilding(-98.0, 0.14, -17.5, 9.6, 7.4, 6.4, coolPlasterMat, 1, rtsMuralMats[3], rtsRedMat, {
    backMuralMat: rtsMuralMats[0],
  });
  buildUrbanBuilding(-116.0, 0.14, -20.0, 8.8, 5.8, 7.0, stuccoMat, 1, slangMuralMats[2], rtsRedMat, {
    backMuralMat: rtsMuralMats[1],
    ladderSide: 'front',
  });
  // NW Skate / Parkour Yard
  addBoxCollider(-96.0, 0, -48.0, 34.0, 0.14, 24.0, concreteMat, false, 'concrete');
  addBoxCollider(-105.0, 0.14, -44.0, 5.2, 0.95, 5.2, concreteMat, true, 'concrete');
  addBoxCollider(-96.0, 0.14, -44.0, 5.2, 1.85, 5.2, brickMat, true, 'concrete');
  addBoxCollider(-87.0, 0.14, -44.0, 5.4, 2.85, 5.4, concreteMat, true, 'concrete');
  addBoxCollider(-87.0, 0.14, -53.0, 6.2, 4.10, 5.8, warmPlasterMat, true, 'concrete');
  addGraffitiWall(-97.0, 0.14, -58.8, 14.0, 3.4, rtsMuralMats[3], 0, slangMuralMats[3]);
  buildUrbanBuilding(-82.0, 0.14, -71.0, 11.0, 8.2, 7.2, slatePlasterMat, 1, rtsMuralMats[0], rtsRedMat, {
    backMuralMat: rtsMuralMats[2],
    ladderSide: 'front',
  });
  buildUrbanBuilding(-108.0, 0.14, -71.0, 11.0, 6.6, 7.2, stuccoMat, 1, slangMuralMats[1], rtsRedMat, {
    backMuralMat: rtsMuralMats[3],
  });

  // --- North-Central RTS Block (z in [-78, -42], behind Parkour Course) ---
  buildUrbanBuilding(-32.0, 0.14, -52.0, 11.5, 7.2, 7.6, coolPlasterMat, 1, rtsMuralMats[2], rtsRedMat, {
    backMuralMat: slangMuralMats[0],
    ladderSide: 'front',
  });
  buildUrbanBuilding(-12.0, 0.14, -54.0, 12.0, 8.8, 8.0, warmPlasterMat, 1, rtsMuralMats[3], rtsRedMat, {
    backMuralMat: rtsMuralMats[1],
  });
  buildUrbanBuilding(10.0, 0.14, -52.0, 11.5, 6.4, 7.6, stuccoMat, 1, slangMuralMats[3], rtsRedMat, {
    backMuralMat: rtsMuralMats[0],
    ladderSide: 'back',
  });
  buildUrbanBuilding(34.0, 0.14, -56.0, 11.0, 7.6, 7.6, slatePlasterMat, 1, rtsMuralMats[1], rtsRedMat, {
    backMuralMat: slangMuralMats[2],
  });
  addGraffitiWall(-1.0, 0.14, -70.0, 14.0, 3.6, rtsMuralMats[0], 0, slangMuralMats[1]);

  // --- NE RTS Bazaar & Alley District (x in [76, 128], z in [-78, -14]) ---
  buildUrbanBuilding(84.0, 0.14, -17.5, 9.6, 5.8, 6.2, stuccoMat, 1, rtsMuralMats[1], rtsRedMat, {
    backMuralMat: slangMuralMats[1],
    ladderSide: 'back',
  });
  buildUrbanBuilding(105.0, 0.14, -17.5, 10.2, 6.8, 6.2, coolPlasterMat, 1, rtsMuralMats[3], rtsRedMat, {
    backMuralMat: rtsMuralMats[2],
  });
  buildUrbanBuilding(90.0, 0.14, -46.0, 10.4, 7.2, 7.4, warmPlasterMat, 1, slangMuralMats[0], rtsRedMat, {
    backMuralMat: rtsMuralMats[0],
    ladderSide: 'front',
  });
  buildUrbanBuilding(114.0, 0.14, -48.0, 10.0, 5.4, 7.4, slatePlasterMat, 1, rtsMuralMats[2], rtsRedMat, {
    backMuralMat: slangMuralMats[3],
  });
  addGraffitiWall(102.0, 0.14, -67.0, 12.0, 3.4, rtsMuralMats[2], 0, slangMuralMats[2]);

  // --- Far-North RTS Ring Skyline (z in [-126, -104]) ---
  for (const [fx, fw, fh, mi] of [
    [-106, 14, 7.8, 0],
    [-80, 12, 6.4, 2],
    [-34, 15, 8.6, 1],
    [-6, 13, 6.8, 3],
    [24, 14, 7.4, 0],
    [90, 14, 8.0, 2],
    [116, 12, 6.2, 1],
  ] as const) {
    buildUrbanBuilding(fx, 0.14, -110.0, fw, fh, 7.6, mi % 2 === 0 ? coolPlasterMat : warmPlasterMat, 1, rtsMuralMats[mi], rtsRedMat);
  }

  // --- SW ŁKS Polesie Park & White-Red-White Skwer (x in [-126, -70], z in [14, 78]) ---
  buildUrbanBuilding(-82.0, 0.14, 17.5, 9.6, 5.8, 6.4, coolPlasterMat, -1, lksMuralMats[2], clubWhiteMat, {
    backMuralMat: lksMuralMats[1],
    ladderSide: 'back',
  });
  buildUrbanBuilding(-105.0, 0.14, 17.5, 10.2, 6.8, 6.4, stuccoMat, -1, lksMuralMats[3], lksRedMat, {
    backMuralMat: slangMuralMats[0],
  });
  // Polesie Concrete Courtyard & White-Red-White Pavilion
  addBoxCollider(-94.0, 0, 48.0, 34.0, 0.14, 26.0, concreteMat, false, 'concrete');
  addBoxCollider(-106.0, 0.14, 46.0, 4.4, 1.15, 4.4, crateMat, true, 'wood');
  addBoxCollider(-100.0, 0.14, 46.0, 4.8, 2.25, 4.8, concreteMat, true, 'concrete');
  addBoxCollider(-92.0, 0.14, 58.0, 9.0, 0.35, 9.0, concreteMat, true, 'concrete');
  addGraffitiWall(-94.0, 0.14, 66.0, 14.0, 3.6, lksMuralMats[1], Math.PI, lksMuralMats[3]);
  addGraffitiWall(-76.0, 0.14, 48.0, 11.0, 3.2, lksMuralMats[2], -Math.PI / 2, slangMuralMats[1]);
  buildUrbanBuilding(-112.0, 0.14, 71.0, 11.5, 6.6, 7.2, warmPlasterMat, -1, lksMuralMats[0], lksRedMat, {
    backMuralMat: slangMuralMats[3],
    ladderSide: 'front',
  });

  // --- South-Central ŁKS Śródmieście Courtyard & Kamienice (x in [-46, 50], z in [38, 78]) ---
  buildUrbanBuilding(-32.0, 0.14, 52.0, 11.0, 6.6, 7.6, stuccoMat, -1, lksMuralMats[3], clubWhiteMat, {
    backMuralMat: slangMuralMats[0],
    ladderSide: 'front',
  });
  buildUrbanBuilding(-10.0, 0.14, 54.0, 11.5, 8.2, 7.6, coolPlasterMat, -1, lksMuralMats[1], lksRedMat, {
    backMuralMat: lksMuralMats[0],
  });
  buildUrbanBuilding(14.0, 0.14, 52.0, 11.5, 7.0, 7.6, warmPlasterMat, -1, slangMuralMats[1], clubWhiteMat, {
    backMuralMat: lksMuralMats[2],
    ladderSide: 'back',
  });
  buildUrbanBuilding(36.0, 0.14, 56.0, 10.5, 6.2, 7.2, slatePlasterMat, -1, lksMuralMats[2], lksRedMat, {
    backMuralMat: slangMuralMats[2],
  });
  addGraffitiWall(2.0, 0.14, 70.0, 14.0, 3.6, lksMuralMats[3], Math.PI, slangMuralMats[3]);

  // --- SE ŁKS Rooftop Parkour Run (x in [76, 128], z in [14, 78]) ---
  // Entry crates leading onto a multi-rooftop White-Red-White parkour chain!
  addBoxCollider(79.5, 0.14, 21.0, 2.4, 1.35, 2.4, crateMat, true, 'wood');
  addBoxCollider(82.4, 0.14, 21.0, 2.6, 2.25, 2.6, crateMat, true, 'wood');
  buildUrbanBuilding(89.0, 0.14, 22.0, 8.5, 3.3, 8.5, stuccoMat, -1, lksMuralMats[2], clubWhiteMat, {
    backMuralMat: slangMuralMats[2],
  });
  buildUrbanBuilding(100.5, 0.14, 22.0, 8.5, 4.9, 8.5, coolPlasterMat, -1, lksMuralMats[3], lksRedMat, {
    backMuralMat: lksMuralMats[0],
  });
  buildUrbanBuilding(100.5, 0.14, 34.0, 8.5, 6.5, 8.5, warmPlasterMat, -1, slangMuralMats[0], clubWhiteMat, {
    backMuralMat: lksMuralMats[1],
    ladderSide: 'back',
  });
  buildUrbanBuilding(89.0, 0.14, 36.0, 8.5, 5.2, 8.5, slatePlasterMat, -1, lksMuralMats[1], lksRedMat, {
    backMuralMat: slangMuralMats[3],
  });
  buildUrbanBuilding(114.0, 0.14, 56.0, 10.5, 7.4, 8.0, stuccoMat, -1, lksMuralMats[0], lksRedMat, {
    backMuralMat: slangMuralMats[1],
    ladderSide: 'front',
  });
  addGraffitiWall(88.0, 0.14, 65.0, 12.0, 3.4, lksMuralMats[2], Math.PI, slangMuralMats[0]);

  // --- Far-South ŁKS Ring Skyline (z in [104, 126]) ---
  for (const [fx, fw, fh, mi] of [
    [-108, 14, 7.6, 0],
    [-82, 12, 6.2, 2],
    [-34, 15, 8.4, 1],
    [-4, 13, 6.8, 3],
    [26, 14, 7.2, 0],
    [88, 14, 7.8, 3],
    [116, 12, 6.4, 1],
  ] as const) {
    buildUrbanBuilding(fx, 0.14, 110.0, fw, fh, 7.6, mi % 2 === 0 ? stuccoMat : coolPlasterMat, -1, lksMuralMats[mi], mi % 2 === 0 ? lksRedMat : clubWhiteMat);
  }

  // 17c. ŁKS & RTS Bus / Tram Shelters
  const buildTransitShelter = (sx: number, sz: number, faceSign: 1 | -1, trimMat: THREE.Material, bandMat: THREE.Material) => {
    const sy = 0.14;
    addBoxCollider(sx - 1.45, sy, sz, 0.12, 2.35, 0.12, steelMat, false, 'concrete');
    addBoxCollider(sx + 1.45, sy, sz, 0.12, 2.35, 0.12, steelMat, false, 'concrete');
    addBoxCollider(sx, sy, sz + faceSign * 0.38, 3.0, 2.25, 0.1, glassDarkMat, false, 'concrete');
    addBoxCollider(sx, sy + 2.32, sz - faceSign * 0.1, 3.25, 0.14, 1.35, roofTrimMat, true, 'concrete');
    addMesh(new THREE.BoxGeometry(3.25, 0.12, 0.08), trimMat, group, sx, sy + 2.34, sz - faceSign * 0.78);
    addMesh(new THREE.BoxGeometry(2.8, 0.06, 0.08), bandMat, group, sx, sy + 2.42, sz - faceSign * 0.78);
  };
  buildTransitShelter(10.2, 10.6, 1, lksRedMat, clubWhiteMat);
  buildTransitShelter(-84.0, 10.6, 1, lksRedMat, clubWhiteMat);
  buildTransitShelter(-28.0, -10.6, -1, rtsRedMat, clubWhiteMat);
  buildTransitShelter(94.0, -10.6, -1, rtsRedMat, clubWhiteMat);

  // 17d. Streetlamps, Dumpsters, Turf Bollards, Fire Hydrants, Planters & Trash Bins across 3x City
  const poleGeo = sharedGeo('lamp_pole', () => new THREE.CylinderGeometry(0.065, 0.09, 4.6, 10));
  const armGeo = sharedGeo('lamp_arm', () => new THREE.BoxGeometry(0.08, 0.08, 1.15));
  const headGeo = sharedGeo('lamp_head', () => new THREE.BoxGeometry(0.24, 0.1, 0.42));
  for (const lx of [-118, -94, -74, -44, -32, -19, -8, 1, 14, 44, 78, 102, 122]) {
    for (const side of [-1, 1] as const) {
      const lz = side * 5.85;
      addMesh(poleGeo, steelMat, group, lx, 2.44, lz);
      addMesh(armGeo, steelMat, group, lx, 4.66, lz - side * 0.52);
      addMesh(headGeo, lampGlowMat, group, lx, 4.58, lz - side * 0.98, false, false);
      addCol(lx - 0.11, lx + 0.11, 0.14, 4.7, lz - 0.11, lz + 0.11, false, 'concrete');
    }
  }

  const addDumpster = (dx: number, dy: number, dz: number, rotY = 0) => {
    const dg = new THREE.Group();
    dg.position.set(dx, dy, dz);
    dg.rotation.y = rotY;
    group.add(dg);
    addMesh(sharedGeo('dump_body', () => new THREE.BoxGeometry(1.9, 1.08, 1.18)), dumpsterGreenMat, dg, 0, 0.54, 0);
    addMesh(sharedGeo('dump_lid', () => new THREE.BoxGeometry(1.96, 0.1, 1.24)), roofTrimMat, dg, 0, 1.12, 0);
    const halfX = Math.abs(Math.cos(rotY)) * 0.95 + Math.abs(Math.sin(rotY)) * 0.59;
    const halfZ = Math.abs(Math.sin(rotY)) * 0.95 + Math.abs(Math.cos(rotY)) * 0.59;
    addCol(dx - halfX, dx + halfX, dy, dy + 1.18, dz - halfZ, dz + halfZ, true, 'concrete');
  };
  addDumpster(-38.8, 0.14, -9.8, 0);
  addDumpster(-40.8, 0.14, 9.8, 0);
  addDumpster(-73.5, 0.14, -22.5, Math.PI / 2);
  addDumpster(76.5, 0.14, -22.5, Math.PI / 2);
  addDumpster(-74.5, 0.14, 22.5, Math.PI / 2);
  addDumpster(76.5, 0.14, 31.0, Math.PI / 2);

  const addPlanter = (px: number, py: number, pz: number) => {
    addBoxCollider(px, py, pz, 1.15, 0.48, 1.15, concreteMat, true, 'concrete');
    addMesh(sharedGeo('planter_soil', () => new THREE.BoxGeometry(0.95, 0.06, 0.95)), planterSoilMat, group, px, py + 0.48, pz, false, true);
    addMesh(sharedGeo('planter_bush', () => new THREE.DodecahedronGeometry(0.46, 0)), palmFrondMat, group, px, py + 0.72, pz);
  };
  for (const [px, pz] of [
    [-11.2, -10.8],
    [0.4, -10.8],
    [-11.2, 10.8],
    [-0.8, 10.8],
    [-90.0, -10.8],
    [84.0, -10.8],
    [-92.0, 10.8],
    [82.0, 10.8],
    [-98.0, 41.0],
    [-86.0, 56.0],
  ]) {
    addPlanter(px, 0.14, pz);
  }

  const addBollard = (bx: number, bz: number, primary: THREE.Material, band: THREE.Material) => {
    addMesh(sharedGeo('bollard_base', () => new THREE.CylinderGeometry(0.11, 0.12, 0.78, 10)), primary, group, bx, 0.53, bz);
    addMesh(sharedGeo('bollard_band', () => new THREE.CylinderGeometry(0.114, 0.114, 0.18, 10)), band, group, bx, 0.72, bz, false, false);
    addCol(bx - 0.12, bx + 0.12, 0.14, 0.92, bz - 0.12, bz + 0.12, false, 'concrete');
  };
  for (const bx of [-86, -48, -2.2, 4.8, 15.2, 52, 76, 106]) {
    addBollard(bx, -5.85, rtsRedMat, clubWhiteMat);
  }
  for (const bx of [-86, -48, -2.2, 4.8, 12.6, 52, 76, 106]) {
    addBollard(bx, 5.85, clubWhiteMat, lksRedMat);
  }

  for (const [hx, hz] of [
    [-108.0, -6.1],
    [-21.5, -6.1],
    [88.0, -6.1],
    [-108.0, 6.1],
    [-21.5, 6.1],
    [88.0, 6.1],
  ]) {
    addMesh(sharedGeo('hydrant_body', () => new THREE.CylinderGeometry(0.11, 0.13, 0.66, 10)), hydrantRedMat, group, hx, 0.47, hz);
    addMesh(sharedGeo('hydrant_cap', () => new THREE.CylinderGeometry(0.14, 0.14, 0.1, 10)), hydrantRedMat, group, hx, 0.82, hz);
    addCol(hx - 0.14, hx + 0.14, 0.14, 0.87, hz - 0.14, hz + 0.14, false, 'concrete');
  }

  for (const [tx, tz] of [
    [-76.0, -10.6],
    [-13.1, -10.6],
    [13.9, -10.6],
    [82.0, -10.6],
    [-78.0, 10.6],
    [-16.1, 10.6],
    [5.4, 10.6],
    [80.0, 10.6],
  ]) {
    addMesh(sharedGeo('trash_bin', () => new THREE.CylinderGeometry(0.22, 0.2, 0.68, 12)), steelMat, group, tx, 0.48, tz);
    addCol(tx - 0.23, tx + 0.23, 0.14, 0.82, tz - 0.23, tz + 0.23, true, 'concrete');
  }

  // 18. Merge static world meshes into 64m spatial chunk batches to slash draw calls without changing visuals or physics
  group.updateMatrixWorld(true);
  const dynamicMeshes = new Set<THREE.Mesh>();
  const markDynamic = (obj: THREE.Object3D) => {
    if (obj instanceof THREE.Mesh) dynamicMeshes.add(obj);
    for (let i = 0; i < obj.children.length; i++) markDynamic(obj.children[i]);
  };
  const findDynamicRoots = (obj: THREE.Object3D) => {
    if (obj.userData.dynamic) {
      markDynamic(obj);
      return;
    }
    for (let i = 0; i < obj.children.length; i++) findDynamicRoots(obj.children[i]);
  };
  findDynamicRoots(group);

  const staticMeshes: THREE.Mesh[] = [];
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !dynamicMeshes.has(obj) && !Array.isArray(obj.material)) {
      staticMeshes.push(obj);
    }
  });

  const matIds = new Map<THREE.Material, number>();
  const getMatId = (m: THREE.Material): number => {
    let id = matIds.get(m);
    if (id === undefined) {
      id = matIds.size;
      matIds.set(m, id);
    }
    return id;
  };

  interface BatchBucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    geos: THREE.BufferGeometry[];
  }
  const buckets = new Map<string, BatchBucket>();
  const worldBoxTmp = new THREE.Box3();
  const worldCenterTmp = new THREE.Vector3();
  const worldSizeTmp = new THREE.Vector3();
  const mergedGeos: THREE.BufferGeometry[] = [];
  const staticGeosUsed = new Set<THREE.BufferGeometry>();

  for (let i = 0; i < staticMeshes.length; i++) {
    const m = staticMeshes[i];
    const singleMat = m.material as THREE.Material;
    const srcGeo = m.geometry;
    staticGeosUsed.add(srcGeo);
    const cloned = srcGeo.clone();
    cloned.applyMatrix4(m.matrixWorld);
    cloned.computeBoundingBox();
    const bb = cloned.boundingBox ?? worldBoxTmp.setFromBufferAttribute(cloned.getAttribute('position') as THREE.BufferAttribute);
    bb.getCenter(worldCenterTmp);
    bb.getSize(worldSizeTmp);
    const isGlobal = worldSizeTmp.x > 48 || worldSizeTmp.z > 48;
    const chunkKey = isGlobal
      ? 'global'
      : `${Math.floor(worldCenterTmp.x / 64)}_${Math.floor(worldCenterTmp.z / 64)}`;
    const hasIndex = cloned.index !== null ? 1 : 0;
    const key = `${chunkKey}|${getMatId(singleMat)}|${m.castShadow ? 1 : 0}|${m.receiveShadow ? 1 : 0}|${hasIndex}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: singleMat,
        castShadow: m.castShadow,
        receiveShadow: m.receiveShadow,
        geos: [],
      };
      buckets.set(key, bucket);
    }
    bucket.geos.push(cloned);
    m.parent?.remove(m);
  }

  for (const bucket of buckets.values()) {
    const merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (bucket.geos.length > 1) {
      for (let i = 0; i < bucket.geos.length; i++) bucket.geos[i].dispose();
    }
    if (!merged) continue;
    mergedGeos.push(merged);
    const batchMesh = new THREE.Mesh(merged, bucket.material);
    batchMesh.castShadow = bucket.castShadow;
    batchMesh.receiveShadow = bucket.receiveShadow;
    group.add(batchMesh);
  }

  // Prune empty static helper groups (palms, benches, dumpsters) left after mesh batching
  for (let i = group.children.length - 1; i >= 0; i--) {
    const child = group.children[i];
    if (child instanceof THREE.Group && !child.userData.dynamic && child.children.length === 0) {
      group.remove(child);
    }
  }

  // Dispose replaced unmerged static geometries while preserving dynamic geometries
  const dynamicGeos = new Set<THREE.BufferGeometry>();
  for (const dm of dynamicMeshes) dynamicGeos.add(dm.geometry);
  for (const sg of staticGeosUsed) {
    if (!dynamicGeos.has(sg)) sg.dispose();
  }
  const finalGeos: THREE.BufferGeometry[] = [...dynamicGeos, ...mergedGeos];

  return {
    group,
    colliders,
    ladders,
    doors,
    dummies,
    sweepers,
    benches,
    getBaseSurfaceAt,
    dispose: () => {
      dummies.forEach((d) => d.dispose());
      finalGeos.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      extraTextures.forEach((t) => t.dispose());
    },
  };
}
