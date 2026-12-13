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
  } = input;

  const canReachDoor =
    doorBargeProgress <= 0 &&
    anim.combatGuardBlend < 0.05 &&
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
