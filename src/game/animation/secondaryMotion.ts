import * as THREE from 'three';
import { type DoorReachFrameContext } from '../ik';
import { AnimFrameContext, AnimPoseInput, AnimRuntimeState, TARGET } from './types';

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
    (!input.carryPhase || input.carryPhase === 'NONE') &&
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
    (!input.carryPhase || input.carryPhase === 'NONE') &&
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

export function evaluateCarriedBodyPose(
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): void {
  const {
    state,
    dt,
    carryWalkPhase = anim.idleTime * 2.4,
    handsTied = false,
    carryPhase = 'CARRY',
    carryActionProgress = 1,
    velX = 0,
    velZ = 0,
    verticalSpeed = 0,
    yawRate = 0,
  } = input;
  anim.carriedBodyBlend = THREE.MathUtils.damp(anim.carriedBodyBlend, 1, 26.0, dt);
  ctx.useDirectRagdollHeight = true;
  ctx.useDirectRagdollOrientation = true;
  ctx.footIkMode = 'NONE';
  ctx.blendLambda = carryPhase === 'THROW' || carryPhase === 'PICKUP' ? 28.0 : 22.0;

  TARGET.rollPivotY = 0;
  TARGET.rollPivotX = 0;
  TARGET.rollPivotYRot = 0;
  TARGET.rollPivotZ = 0;
  TARGET.pelvisX = 0;
  TARGET.pelvisY = 0;
  TARGET.pelvisYaw = 0;
  TARGET.pelvisPitch = 0;
  TARGET.pelvisRoll = 0;

  const onLadder = state === 'LADDER_CLIMB';
  const carrySpd = onLadder ? Math.abs(verticalSpeed) * 1.4 : Math.hypot(velX, velZ);
  const strideAmp = THREE.MathUtils.clamp(0.36 + carrySpd * 0.28, 0.28, 1.2);
  const turnSwing = THREE.MathUtils.clamp(yawRate * 0.062, -0.26, 0.26);
  const sway = Math.sin(carryWalkPhase) * strideAmp;
  const swayLag = Math.sin(carryWalkPhase - 0.55) * strideAmp;
  const swayAlt = Math.cos(carryWalkPhase) * strideAmp;
  const bounce = Math.sin(carryWalkPhase * 2) * (0.016 + carrySpd * 0.01);

  let spinePitch = (onLadder ? 0.56 : 0.50) + sway * 0.04 + bounce;
  let spineYaw = 0.05 + turnSwing * 0.48;
  let chestPitch = (onLadder ? 0.62 : 0.54) + swayAlt * 0.046 + bounce * 1.25;
  let chestYaw = 0.08 + turnSwing * 0.80;
  let chestRoll = -0.07 + turnSwing * 0.62;
  let headPitch = (onLadder ? 0.36 : 0.30) + swayLag * 0.065;
  let headYaw = 0.24 + swayAlt * 0.045 + turnSwing * 0.92;

  let lShX = (onLadder ? -0.52 : -0.40) + swayLag * 0.075;
  let lShZ = 0.14;
  let lElbX = onLadder ? -0.26 : -0.34;
  let rShX = (onLadder ? -0.46 : -0.32) - swayLag * 0.075;
  let rShZ = -0.14;
  let rElbX = onLadder ? -0.30 : -0.40;

  let lHipX = (onLadder ? -1.36 : -1.28) + sway * 0.062;
  let lKneeX = (onLadder ? 0.82 : 0.58) - swayLag * 0.065;
  let lFootX = 0.32 + bounce * 1.8;
  let rHipX = (onLadder ? -1.28 : -1.20) - sway * 0.062;
  let rKneeX = (onLadder ? 0.88 : 0.66) + swayLag * 0.065;
  let rFootX = 0.36 - bounce * 1.8;

  if (carryPhase === 'PICKUP') {
    const foldT = THREE.MathUtils.smoothstep(carryActionProgress, 0.24, 0.86);
    spinePitch = THREE.MathUtils.lerp(0.14, spinePitch, foldT);
    chestPitch = THREE.MathUtils.lerp(0.16, chestPitch, foldT);
    headPitch = THREE.MathUtils.lerp(0.08, headPitch, foldT);
    lHipX = THREE.MathUtils.lerp(-0.34, lHipX, foldT);
    rHipX = THREE.MathUtils.lerp(-0.28, rHipX, foldT);
    lKneeX = THREE.MathUtils.lerp(0.32, lKneeX, foldT);
    rKneeX = THREE.MathUtils.lerp(0.26, rKneeX, foldT);
  } else if (carryPhase === 'DROP') {
    const uncurl = THREE.MathUtils.smoothstep(carryActionProgress, 0.06, 0.62);
    spinePitch = THREE.MathUtils.lerp(spinePitch, 0.22, uncurl);
    chestPitch = THREE.MathUtils.lerp(chestPitch, 0.24, uncurl);
    lHipX = THREE.MathUtils.lerp(lHipX, -0.58, uncurl);
    rHipX = THREE.MathUtils.lerp(rHipX, -0.52, uncurl);
    lKneeX = THREE.MathUtils.lerp(lKneeX, 0.42, uncurl);
    rKneeX = THREE.MathUtils.lerp(rKneeX, 0.46, uncurl);
  } else if (carryPhase === 'THROW') {
    const heaveT = THREE.MathUtils.smoothstep(carryActionProgress, 0.20, 0.46);
    spinePitch = THREE.MathUtils.lerp(spinePitch, 0.22, heaveT);
    chestPitch = THREE.MathUtils.lerp(chestPitch, 0.26, heaveT);
    chestYaw = THREE.MathUtils.lerp(chestYaw, -0.18, heaveT);
    lHipX = THREE.MathUtils.lerp(lHipX, -0.78, heaveT);
    rHipX = THREE.MathUtils.lerp(rHipX, -0.68, heaveT);
    lKneeX = THREE.MathUtils.lerp(lKneeX, 0.34, heaveT);
    rKneeX = THREE.MathUtils.lerp(rKneeX, 0.40, heaveT);
    lShX = THREE.MathUtils.lerp(lShX, -0.72, heaveT);
    rShX = THREE.MathUtils.lerp(rShX, -0.64, heaveT);
  }

  TARGET.spinePitch = spinePitch;
  TARGET.spineYaw = spineYaw;
  TARGET.chestPitch = chestPitch;
  TARGET.chestYaw = chestYaw;
  TARGET.chestRoll = chestRoll;
  TARGET.headPitch = headPitch;
  TARGET.headYaw = headYaw;

  if (!handsTied) {
    TARGET.lShoulderX = lShX;
    TARGET.lShoulderZ = lShZ;
    TARGET.lElbowX = lElbX;
    TARGET.lHandX = 0.08;
    TARGET.rShoulderX = rShX;
    TARGET.rShoulderZ = rShZ;
    TARGET.rElbowX = rElbX;
    TARGET.rHandX = 0.08;
  }

  TARGET.lHipX = lHipX;
  TARGET.lHipY = 0.04;
  TARGET.lHipZ = 0.06 + turnSwing * 0.22;
  TARGET.lKneeX = lKneeX;
  TARGET.lFootX = lFootX;

  TARGET.rHipX = rHipX;
  TARGET.rHipY = -0.04;
  TARGET.rHipZ = -0.05 + turnSwing * 0.22;
  TARGET.rKneeX = rKneeX;
  TARGET.rFootX = rFootX;
}

export function applyCarryPoseOverlay(
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): { activeWeight: number; disableFootIk: boolean } {
  const phase = input.carryPhase ?? 'NONE';
  const p = THREE.MathUtils.clamp(input.carryActionProgress ?? 0, 0, 1);
  const dt = input.dt;

  const targetBlend =
    phase === 'NONE'
      ? 0
      : phase === 'THROW'
      ? Math.max(0, 1 - THREE.MathUtils.smoothstep(p, 0.68, 1.0))
      : phase === 'DROP'
      ? Math.max(0, 1 - THREE.MathUtils.smoothstep(p, 0.64, 1.0))
      : 1;
  anim.carryBlend = THREE.MathUtils.damp(
    anim.carryBlend,
    targetBlend,
    phase === 'PICKUP' ? 20.0 : phase === 'THROW' || phase === 'DROP' ? 26.0 : 12.0,
    dt
  );

  if (anim.carryBlend < 0.004 && phase === 'NONE') {
    anim.carryBlend = 0;
    return { activeWeight: 0, disableFootIk: false };
  }

  const cw = anim.carryBlend;
  const walkAmt = ctx.horizSpeed > 0.25 ? Math.min(1, ctx.horizSpeed / 2.2) : 0.14;
  const strideWave = Math.sin(anim.gaitPhase) * (0.065 * walkAmt);
  const strideBob = Math.abs(Math.sin(anim.gaitPhase)) * (0.022 * walkAmt);
  let disableFootIk = false;

  // Base steady RDR2 over-left-shoulder fireman carry pose
  const steadyPelvisYOff = -0.052 - strideBob;
  const steadyPelvisRollOff = -0.036;
  const steadySpinePitchOff = 0.14;
  const steadyChestPitchOff = 0.18;
  const steadyChestRollOff = 0.15;
  const steadyHeadYawOff = -0.10;
  const steadyHeadPitchOff = 0.06;
  const steadyLShoulderX = -1.20 + strideWave * 0.72;
  const steadyLShoulderZ = 0.17;
  const steadyLElbowX = -1.70;
  const steadyLHandX = 0.14;
  const steadyRShoulderX = -0.18 - strideWave * 1.65;
  const steadyRShoulderZ = -0.22;
  const steadyRElbowX = -0.48 + strideWave * 1.1;
  const steadyRHandX = 0.04;

  // On a ladder: keep left arm locked around the carried legs while right arm & feet climb cleanly
  if (input.state === 'LADDER_CLIMB' && !input.carriedOverShoulder) {
    TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -1.24, cw);
    TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, 0.16, cw);
    TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -1.72, cw);
    TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, 0.14, cw);
    TARGET.headYaw += -0.07 * cw;
    return { activeWeight: cw, disableFootIk: false };
  }

  if (phase === 'PICKUP') {
    // 0..0.34: Deep squat & wrap arms under body; 0.34..0.74: Leg-drive deadlift heave; 0.74..1.0: Shoulder settle dip
    ctx.blendLambda = Math.max(ctx.blendLambda, 20);
    if (p < 0.34) {
      disableFootIk = true;
      const q = Math.sin((p / 0.34) * (Math.PI * 0.5));
      TARGET.pelvisY -= 0.44 * q;
      TARGET.spinePitch += 0.50 * q;
      TARGET.chestPitch += 0.56 * q;
      TARGET.chestRoll += -0.06 * q;
      TARGET.headPitch += 0.32 * q;
      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -1.06, q * 0.88);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -0.90, q * 0.88);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.54, q * 0.88);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.38, q * 0.88);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -1.36, q);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -1.24, q);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.06, q);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.06, q);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.54, q);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.58, q);
    } else if (p < 0.74) {
      const h = THREE.MathUtils.smoothstep(p, 0.34, 0.74);
      disableFootIk = true;
      TARGET.pelvisY += THREE.MathUtils.lerp(-0.44, -0.11, h);
      TARGET.pelvisRoll += steadyPelvisRollOff * h * 0.6;
      TARGET.spinePitch += THREE.MathUtils.lerp(0.50, 0.25, h);
      TARGET.chestPitch += THREE.MathUtils.lerp(0.56, 0.29, h);
      TARGET.chestRoll += THREE.MathUtils.lerp(-0.06, 0.17, h);
      TARGET.headPitch += THREE.MathUtils.lerp(0.32, 0.10, h);
      TARGET.headYaw += steadyHeadYawOff * h;
      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -1.06, (1 - h) * 0.82);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -0.90, (1 - h) * 0.82);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.54, (1 - h) * 0.82);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.38, (1 - h) * 0.82);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, THREE.MathUtils.lerp(-1.36, -1.48, h), cw);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, THREE.MathUtils.lerp(-1.24, -1.05, h), cw);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, THREE.MathUtils.lerp(-0.06, 0.18, h), cw);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, THREE.MathUtils.lerp(0.06, -0.10, h), cw);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, THREE.MathUtils.lerp(-0.54, -1.78, h), cw);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, THREE.MathUtils.lerp(-0.58, -1.35, h), cw);
    } else {
      const s = THREE.MathUtils.smoothstep(p, 0.74, 1.0);
      const shoulderThudDip = Math.sin(s * Math.PI) * 0.032;
      disableFootIk = p < 0.82;
      TARGET.pelvisY += THREE.MathUtils.lerp(-0.11, steadyPelvisYOff, s) - shoulderThudDip;
      TARGET.pelvisRoll += steadyPelvisRollOff * (0.6 + 0.4 * s);
      TARGET.spinePitch += THREE.MathUtils.lerp(0.25, steadySpinePitchOff, s) + shoulderThudDip * 0.8;
      TARGET.chestPitch += THREE.MathUtils.lerp(0.29, steadyChestPitchOff, s) + shoulderThudDip;
      TARGET.chestRoll += THREE.MathUtils.lerp(0.17, steadyChestRollOff, s);
      TARGET.headPitch += THREE.MathUtils.lerp(0.10, steadyHeadPitchOff, s);
      TARGET.headYaw += steadyHeadYawOff;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, THREE.MathUtils.lerp(-1.48, steadyLShoulderX, s), cw);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, THREE.MathUtils.lerp(-1.05, steadyRShoulderX, s), cw);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, THREE.MathUtils.lerp(0.18, steadyLShoulderZ, s), cw);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, THREE.MathUtils.lerp(-0.10, steadyRShoulderZ, s), cw);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, THREE.MathUtils.lerp(-1.78, steadyLElbowX, s), cw);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, THREE.MathUtils.lerp(-1.35, steadyRElbowX, s), cw);
      TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, steadyLHandX * s, cw);
      TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, steadyRHandX * s, cw);
    }
    return { activeWeight: cw, disableFootIk };
  }

  if (phase === 'DROP') {
    // 0..0.64: Squat and lower body off left shoulder smoothly; 0.64..1.0: Straighten back up
    ctx.blendLambda = Math.max(ctx.blendLambda, 22);
    disableFootIk = p < 0.72;
    if (p < 0.64) {
      const d = THREE.MathUtils.smoothstep(p, 0, 0.64);
      TARGET.pelvisY += THREE.MathUtils.lerp(steadyPelvisYOff, -0.32, d);
      TARGET.pelvisRoll += steadyPelvisRollOff * (1 - d);
      TARGET.spinePitch += THREE.MathUtils.lerp(steadySpinePitchOff, 0.36, d);
      TARGET.chestPitch += THREE.MathUtils.lerp(steadyChestPitchOff, 0.42, d);
      TARGET.chestYaw += -0.14 * d;
      TARGET.chestRoll += THREE.MathUtils.lerp(steadyChestRollOff, -0.04, d);
      TARGET.headPitch += THREE.MathUtils.lerp(steadyHeadPitchOff, 0.24, d);
      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -0.82, d * 0.8);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -0.74, d * 0.8);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.24, d * 0.8);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.14, d * 0.8);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, THREE.MathUtils.lerp(steadyLShoulderX, -1.10, d), cw);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, THREE.MathUtils.lerp(steadyRShoulderX, -0.96, d), cw);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, THREE.MathUtils.lerp(steadyLElbowX, -0.58, d), cw);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, THREE.MathUtils.lerp(steadyRElbowX, -0.62, d), cw);
    } else {
      const u = 1 - THREE.MathUtils.smoothstep(p, 0.64, 1.0);
      TARGET.pelvisY += -0.32 * u;
      TARGET.spinePitch += 0.36 * u;
      TARGET.chestPitch += 0.42 * u;
      TARGET.chestYaw += -0.14 * u;
      TARGET.headPitch += 0.24 * u;
      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -0.82, u * 0.8);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -0.74, u * 0.8);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.24, u * 0.8);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.14, u * 0.8);
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -1.10, u);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.96, u);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.58, u);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.62, u);
    }
    return { activeWeight: cw, disableFootIk };
  }

  if (phase === 'THROW') {
    // 0..0.24: Load weight & bring right hand under torso; 0.24..0.52: Explosive forward heave off shoulder; 0.52..1.0: Follow-through
    ctx.blendLambda = Math.max(ctx.blendLambda, 28);
    if (p < 0.24) {
      const c = p / 0.24;
      const coil = c * c * (3 - 2 * c);
      TARGET.pelvisY += THREE.MathUtils.lerp(steadyPelvisYOff, -0.09, coil) * cw;
      TARGET.spinePitch += THREE.MathUtils.lerp(steadySpinePitchOff, 0.03, coil) * cw;
      TARGET.chestPitch += THREE.MathUtils.lerp(steadyChestPitchOff, 0.04, coil) * cw;
      TARGET.chestYaw += -0.26 * coil * cw;
      TARGET.chestRoll += THREE.MathUtils.lerp(steadyChestRollOff, 0.18, coil) * cw;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, THREE.MathUtils.lerp(steadyLShoulderX, -1.24, coil), cw);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, THREE.MathUtils.lerp(steadyLShoulderZ, 0.20, coil), cw);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, THREE.MathUtils.lerp(steadyLElbowX, -1.52, coil), cw);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, THREE.MathUtils.lerp(steadyRShoulderX, -0.96, coil), cw);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, THREE.MathUtils.lerp(steadyRShoulderZ, -0.04, coil), cw);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, THREE.MathUtils.lerp(steadyRElbowX, -1.32, coil), cw);
    } else if (p < 0.52) {
      const h = (p - 0.24) / 0.28;
      const heave = Math.sin(h * Math.PI * 0.5);
      TARGET.pelvisY += THREE.MathUtils.lerp(-0.09, -0.02, heave) * cw;
      TARGET.spinePitch += 0.26 * heave * cw;
      TARGET.chestPitch += 0.36 * heave * cw;
      TARGET.chestYaw += THREE.MathUtils.lerp(-0.26, 0.34, heave) * cw;
      TARGET.chestRoll += THREE.MathUtils.lerp(0.18, -0.08, heave) * cw;
      TARGET.headPitch += 0.14 * heave * cw;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, THREE.MathUtils.lerp(-1.24, -2.14, heave), cw);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, THREE.MathUtils.lerp(0.20, 0.28, heave), cw);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, THREE.MathUtils.lerp(-1.52, -0.28, heave), cw);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, THREE.MathUtils.lerp(-0.96, -1.86, heave), cw);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, THREE.MathUtils.lerp(-0.04, -0.18, heave), cw);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, THREE.MathUtils.lerp(-1.32, -0.24, heave), cw);
    } else {
      const s = 1 - THREE.MathUtils.smoothstep(p, 0.52, 1.0);
      TARGET.spinePitch += 0.26 * s;
      TARGET.chestPitch += 0.36 * s;
      TARGET.chestYaw += 0.34 * s;
      TARGET.chestRoll += -0.08 * s;
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -2.14, s);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, 0.28, s);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -0.28, s);
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -1.86, s);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, -0.18, s);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -0.24, s);
    }
    return { activeWeight: cw, disableFootIk: false };
  }

  // Steady CARRY
  TARGET.pelvisY += steadyPelvisYOff * cw;
  TARGET.pelvisRoll += steadyPelvisRollOff * cw;
  TARGET.spinePitch += steadySpinePitchOff * cw;
  TARGET.chestPitch += steadyChestPitchOff * cw;
  TARGET.chestRoll += steadyChestRollOff * cw;
  TARGET.headYaw += steadyHeadYawOff * cw;
  TARGET.headPitch += steadyHeadPitchOff * cw;
  TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, steadyLShoulderX, cw);
  TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, steadyLShoulderZ, cw);
  TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, steadyLElbowX, cw);
  TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, steadyLHandX, cw);
  TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, steadyRShoulderX, cw);
  TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, steadyRShoulderZ, cw);
  TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, steadyRElbowX, cw);
  TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, steadyRHandX, cw);
  return { activeWeight: cw, disableFootIk: false };
}

