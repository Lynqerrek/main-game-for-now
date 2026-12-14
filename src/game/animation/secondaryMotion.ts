import * as THREE from 'three';
import { type DoorReachFrameContext } from '../ik';
import { AnimPoseInput, AnimRuntimeState, TARGET } from './types';

export type { DoorReachFrameContext };

const _doorReachCtx: DoorReachFrameContext = { canReachDoor: false, doorReachActive: false };

export function applyDoorReachPoseOverlay(
  anim: AnimRuntimeState,
  input: AnimPoseInput
): DoorReachFrameContext {
  const {
    state,
    dt,
    doorReach,
    doorBargeProgress = 0,
    punchProgress = 0,
    handsTied = false,
  } = input;

  const canReachDoor =
    !handsTied &&
    doorBargeProgress <= 0 &&
    anim.combatGuardBlend < 0.05 &&
    anim.handsTiedBlend < 0.1 &&
    punchProgress <= 0 &&
    (state === 'IDLE' ||
      state === 'IDLE_QUIRK' ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'SPRINT' ||
      state === 'TAP_SPRINT' ||
      state === 'EXHAUSTED' ||
      state === 'EXHAUSTED_WALK' ||
      state === 'CROUCH_IDLE' ||
      state === 'CROUCH_WALK');

  const doorReachActive = Boolean(canReachDoor && doorReach && doorReach.weight > 0.01);
  if (doorReachActive && doorReach) {
    if (anim.doorReachWeight < 0.03) {
      anim.doorReachSide = doorReach.side;
    }
    const weightRate = doorReach.weight > anim.doorReachWeight ? 6.8 : 8.2;
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, doorReach.weight, weightRate, dt);
    TARGET.spinePitch += 0.075 * anim.doorReachWeight;
    TARGET.chestYaw += -anim.doorReachSide * 0.14 * anim.doorReachWeight;
  } else if (handsTied) {
    anim.doorReachWeight = 0;
    anim.doorHandInit = false;
  } else {
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, 0, 8.2, dt);
    if (anim.doorReachWeight < 0.004) anim.doorReachWeight = 0;
  }

  _doorReachCtx.canReachDoor = canReachDoor;
  _doorReachCtx.doorReachActive = doorReachActive;
  return _doorReachCtx;
}

export function cleanupDoorReachState(
  anim: AnimRuntimeState,
  canReachDoor: boolean
): void {
  if (!canReachDoor || anim.doorReachWeight <= 0.005) {
    anim.doorHandInit = false;
    if (!canReachDoor) anim.doorReachWeight = 0;
  }
}

/**
 * Procedural upper-body & head gesticulation overlay (wave, nod, calm palms,
 * shrug, point, threaten finger, chest thump, hands up, dismiss, dap-up handshake).
 * Returns the active blend weight (0..1) so combat guard arm IK can yield smoothly.
 */
export function applyDialogueGestureOverlay(
  anim: AnimRuntimeState,
  input: AnimPoseInput
): number {
  const {
    state,
    dt,
    gestureType = 'NONE',
    gestureProgress = 0,
    gestureStrength = 1,
    punchProgress = 0,
    doorBargeProgress = 0,
    persistentSit = false,
    sittingOnBench = false,
    persistentHandsUp = false,
    handsTied = false,
  } = input;

  const canObeyOverlay =
    punchProgress <= 0 &&
    doorBargeProgress <= 0 &&
    state !== 'RAGDOLL_FALL' &&
    state !== 'LAND_HARD' &&
    state !== 'WALL_SLAM';

  const canSitPose =
    canObeyOverlay &&
    (state === 'IDLE' || state === 'IDLE_QUIRK' || state === 'CROUCH_IDLE');
  anim.sitPoseBlend = THREE.MathUtils.damp(
    anim.sitPoseBlend,
    persistentSit && canSitPose ? 1 : 0,
    9.0,
    dt
  );

  const canTiedPose =
    state !== 'CLIMB' &&
    state !== 'CLIMB_VAULT' &&
    state !== 'LADDER_CLIMB';
  anim.handsTiedBlend = THREE.MathUtils.damp(
    anim.handsTiedBlend,
    handsTied && canTiedPose ? 1 : 0,
    handsTied ? 36.0 : 13.0,
    dt
  );
  if (handsTied) {
    anim.handsUpPoseBlend = 0;
    anim.gestureBlend = 0;
    anim.activeGesture = 'NONE';
  }

  const canHandsUpPose =
    canObeyOverlay &&
    !handsTied &&
    anim.handsTiedBlend < 0.15 &&
    anim.doorReachWeight < 0.15 &&
    state !== 'CLIMB' &&
    state !== 'CLIMB_VAULT' &&
    state !== 'LADDER_CLIMB';
  anim.handsUpPoseBlend = handsTied
    ? 0
    : THREE.MathUtils.damp(
        anim.handsUpPoseBlend,
        persistentHandsUp && canHandsUpPose ? 1 : 0,
        11.0,
        dt
      );

  const sitW = anim.sitPoseBlend;
  const handsW = anim.handsUpPoseBlend;
  const tiedW = anim.handsTiedBlend;
  if (sitW > 0.004) {
    if (sittingOnBench) {
      TARGET.pelvisY -= 0.36 * sitW;
      TARGET.spinePitch += 0.04 * sitW;
      TARGET.chestPitch += 0.04 * sitW;
      TARGET.headPitch += 0.06 * sitW;
      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -1.46, sitW);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -1.46, sitW);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.50, sitW);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.50, sitW);
      TARGET.lFootX = THREE.MathUtils.lerp(TARGET.lFootX, -0.05, sitW);
      TARGET.rFootX = THREE.MathUtils.lerp(TARGET.rFootX, -0.05, sitW);
    } else {
      TARGET.pelvisY -= 0.14 * sitW;
      TARGET.spinePitch += 0.14 * sitW;
      TARGET.chestPitch += 0.10 * sitW;
      TARGET.headPitch += 0.14 * sitW;
      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -1.36, sitW * 0.68);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -1.36, sitW * 0.68);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.98, sitW * 0.68);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.98, sitW * 0.68);
    }
    const lapArmW = sitW * Math.max(0, 1 - handsW) * Math.max(0, 1 - tiedW);
    if (lapArmW > 0.004) {
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.56, lapArmW);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.56, lapArmW);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.14, lapArmW);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.14, lapArmW);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.88, lapArmW);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.88, lapArmW);
    }
  }

  const canGesture =
    punchProgress <= 0 &&
    doorBargeProgress <= 0 &&
    !handsTied &&
    tiedW < 0.15 &&
    anim.doorReachWeight < 0.15 &&
    (state === 'IDLE' ||
      state === 'IDLE_QUIRK' ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'CROUCH_IDLE' ||
      state === 'CROUCH_WALK');

  const p = THREE.MathUtils.clamp(gestureProgress, 0, 1);
  const env =
    canGesture && gestureType !== 'NONE'
      ? Math.sin(Math.min(1, p / 0.18) * (Math.PI * 0.5)) *
        (1 - THREE.MathUtils.smoothstep(p, 0.72, 1.0)) *
        THREE.MathUtils.clamp(gestureStrength, 0.25, 1.25)
      : 0;

  if (canGesture && gestureType !== 'NONE') {
    anim.activeGesture = gestureType;
  }

  const rate = env > anim.gestureBlend ? 14.0 : 9.5;
  anim.gestureBlend = THREE.MathUtils.damp(anim.gestureBlend, env, rate, dt);
  if (anim.gestureBlend < 0.004) {
    anim.gestureBlend = 0;
    if (gestureType === 'NONE') anim.activeGesture = 'NONE';
    if (handsW > 0.004) {
      const idleTremor = Math.sin(anim.idleTime * 2.1) * 0.035;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -2.96 + idleTremor, handsW);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -2.96 - idleTremor, handsW);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, 0.14, handsW);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.14, handsW);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.14, handsW);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.14, handsW);
      TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, 0.08, handsW);
      TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, 0.08, handsW);
    }
    if (tiedW > 0.004) {
      const tug = Math.sin(anim.idleTime * 2.4) * 0.02;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, 0.62 + tug, tiedW);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, 0.62 - tug, tiedW);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.35, tiedW);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.35, tiedW);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.45, tiedW);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.45, tiedW);
      TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, 0.14, tiedW);
      TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, 0.14, tiedW);
      TARGET.chestPitch += 0.04 * tiedW;
    }
    return Math.max(handsW, tiedW, sitW * 0.5);
  }

  const w = anim.gestureBlend;
  const g = anim.activeGesture;
  const phase = p * Math.PI * 2;

  switch (g) {
    case 'WAVE': {
      const waveOsc = Math.sin(phase * 2.2);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -1.35 + waveOsc * 0.12, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.34 - waveOsc * 0.22, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -1.28 + waveOsc * 0.16, w);
      TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, 0.18, w);
      TARGET.chestYaw += 0.08 * w;
      TARGET.headPitch += 0.08 * Math.sin(phase * 1.4) * w;
      break;
    }

    case 'NOD': {
      const nodWave = Math.sin(phase * 2.0);
      TARGET.headPitch += (0.14 + Math.max(0, nodWave) * 0.18) * w;
      TARGET.chestPitch += 0.05 * w;
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.32, w * 0.75);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.78, w * 0.75);
      break;
    }

    case 'CALM_PALMS': {
      const press = Math.sin(phase * 2.0) * 0.16;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.76 + press, w);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.76 + press, w);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, 0.24, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.24, w);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.92 - press * 0.5, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.92 - press * 0.5, w);
      TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, -0.45, w);
      TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, -0.45, w);
      TARGET.chestPitch += 0.06 * w;
      TARGET.headPitch += 0.08 * Math.sin(phase) * w;
      break;
    }

    case 'SHRUG': {
      const lift = 0.5 + 0.5 * Math.sin(phase * 1.2);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.36, w);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.36, w);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, 0.34 + lift * 0.1, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.34 - lift * 0.1, w);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -1.18, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -1.18, w);
      TARGET.headPitch -= 0.10 * w;
      TARGET.headYaw += 0.16 * Math.sin(phase) * w;
      break;
    }

    case 'POINT':
    case 'THREATEN_FINGER': {
      const jab = Math.sin(phase * (g === 'THREATEN_FINGER' ? 2.6 : 1.8));
      const ext = g === 'THREATEN_FINGER' ? -1.42 : -1.18;
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, ext + jab * 0.14, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.06, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.26 + jab * 0.18, w);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.25, w * 0.65);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.75, w * 0.65);
      TARGET.chestYaw += 0.16 * w;
      TARGET.chestPitch += (g === 'THREATEN_FINGER' ? 0.12 : 0.07) * w;
      TARGET.headPitch += 0.06 * jab * w;
      break;
    }

    case 'CHEST_THUMP': {
      const beat = Math.abs(Math.sin(phase * 1.8));
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.95, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.18, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -1.62 + beat * 0.38, w);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.18, w * 0.6);
      TARGET.chestPitch -= 0.11 * w;
      TARGET.headPitch -= 0.07 * w;
      break;
    }

    case 'HANDS_UP': {
      const tremor = Math.sin(phase * 3.0) * 0.04;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -2.96 + tremor, w);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -2.96 - tremor, w);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, 0.14, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.14, w);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.14, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.14, w);
      TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, 0.08, w);
      TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, 0.08, w);
      TARGET.chestPitch -= 0.06 * w;
      TARGET.headPitch += 0.04 * w;
      break;
    }

    case 'SIT_DOWN': {
      TARGET.pelvisY -= 0.14 * w;
      TARGET.spinePitch += 0.16 * w;
      TARGET.chestPitch += 0.14 * w;
      TARGET.headPitch += 0.18 * w;
      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -1.35, w * 0.65);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -1.35, w * 0.65);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.98, w * 0.65);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.98, w * 0.65);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.58, w);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.58, w);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.14, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.14, w);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.88, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.88, w);
      break;
    }

    case 'DISMISS': {
      const flick = Math.sin(phase * 1.5);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.68, w);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.22 - flick * 0.28, w);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.58 + flick * 0.25, w);
      TARGET.headYaw += Math.sin(phase * 2.2) * 0.22 * w;
      TARGET.chestYaw -= 0.12 * w;
      break;
    }

    case 'HANDSHAKE': {
      const reach = Math.sin(Math.min(1, p) * Math.PI);
      const pump = Math.sin(phase * 2.4) * 0.12;
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -1.08 + pump, w * reach);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.08, w * reach);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.62 - pump, w * reach);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.38, w * 0.65);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.78, w * 0.65);
      TARGET.chestPitch += 0.10 * w;
      TARGET.headPitch += 0.12 * Math.sin(phase * 1.6) * w;
      break;
    }

    default:
      break;
  }

  if (handsW > 0.004) {
    const idleTremor = Math.sin(anim.idleTime * 2.1) * 0.035;
    TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -2.96 + idleTremor, handsW);
    TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -2.96 - idleTremor, handsW);
    TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, 0.14, handsW);
    TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.14, handsW);
    TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.14, handsW);
    TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.14, handsW);
    TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, 0.08, handsW);
    TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, 0.08, handsW);
  }

  if (tiedW > 0.004) {
    const tug = Math.sin(anim.idleTime * 2.4) * 0.02;
    TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, 0.62 + tug, tiedW);
    TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, 0.62 - tug, tiedW);
    TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.35, tiedW);
    TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.35, tiedW);
    TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.45, tiedW);
    TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.45, tiedW);
    TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, 0.14, tiedW);
    TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, 0.14, tiedW);
    TARGET.chestPitch += 0.04 * tiedW;
  }

  return Math.max(w, handsW, tiedW, sitW * 0.5);
}

