import * as THREE from 'three';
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

  // 1. Extended Ground Terrain + Hills
  addMesh(new THREE.PlaneGeometry(340, 340), grassMat, group, 0, 0, 0, false, true, -Math.PI / 2);
  for (const [hx, hz, hw, hh, hd] of [
    [-95, -90, 55, 22, 42],
    [-25, -110, 80, 28, 45],
    [65, -102, 75, 24, 48],
    [110, -20, 48, 19, 85],
    [-115, 25, 46, 17, 92],
    [15, 115, 95, 21, 44],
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

  // 2. Ganton Cul-de-Sac Asphalt Road + 50m Sprint Straightaway
  addMesh(new THREE.PlaneGeometry(66, 11), asphaltMat, group, -19, 0.02, 0, false, true, -Math.PI / 2);
  addMesh(new THREE.CircleGeometry(14.5, 28), culDeSacMat, group, 22, 0.022, 0, false, true, -Math.PI / 2);
  const yellowStripeGeo = new THREE.PlaneGeometry(2.4, 0.22);
  for (let x = -46; x <= 12; x += 5) {
    addMesh(yellowStripeGeo, paintYellowMat, group, x, 0.044, 0, false, false, -Math.PI / 2);
  }
  const whiteMarkerGeo = new THREE.PlaneGeometry(0.28, 3.2);
  for (let i = 0; i <= 4; i++) {
    addMesh(whiteMarkerGeo, paintWhiteMat, group, -40 + i * 10, 0.046, -3.2, false, false, -Math.PI / 2);
  }

  // 3-6. Sidewalks, Backyard Fences & Low Brick Walls, and Stepped Parkour Crates
  const staticBoxes: [number, number, number, number, number, number, THREE.Material, boolean, SurfaceType][] = [
    [-14, 0, -8.5, 72, 0.14, 6.0, concreteMat, false, 'concrete'],
    [-14, 0, 8.5, 72, 0.14, 6.0, concreteMat, false, 'concrete'],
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

  // 10. Perimeter Boundary Walls
  const bound = 48;
  const wallH = 1.4;
  addBoxCollider(0, 0, -bound, bound * 2, wallH, 1.2, brickMat, false, 'concrete');
  addBoxCollider(0, 0, bound, bound * 2, wallH, 1.2, brickMat, false, 'concrete');
  addBoxCollider(-bound, 0, 0, 1.2, wallH, bound * 2, brickMat, false, 'concrete');
  addBoxCollider(bound, 0, 0, 1.2, wallH, bound * 2, brickMat, false, 'concrete');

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
    if (distCul <= 14.5 || (x >= -52 && x <= 24 && Math.abs(z) <= 5.5)) {
      return 'asphalt';
    }
    if (x >= -50 && x <= 22 && (Math.abs(z + 8.5) <= 3.0 || Math.abs(z - 8.5) <= 3.0)) {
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
    addLocalCol(-benchW * 0.5, benchW * 0.5, seatH, seatH + 0.44, -0.29, -0.18, false);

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

  addParkBench('bench_north_1', -14.5, 0.14, -10.6, 0);
  addParkBench('bench_north_2', -6.5, 0.14, -10.6, 0);
  addParkBench('bench_north_3', 12.5, 0.14, -10.6, 0);
  addParkBench('bench_south_1', -17.5, 0.14, 10.6, Math.PI);
  addParkBench('bench_south_2', 4.0, 0.14, 10.6, Math.PI);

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
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      extraTextures.forEach((t) => t.dispose());
    },
  };
}
