import * as THREE from 'three';

/**
 * Shared frame-level locomotion/aim intent consumed identically by
 * player input adapters and NPC AI brains.
 */
export interface CharacterControlIntent {
  /** Strafe axis relative to refYaw: -1 left, +1 right */
  moveX: number;
  /** Forward/back axis relative to refYaw: +1 forward, -1 backward */
  moveZ: number;
  /** World yaw defining movement basis (camera yaw for player, nav yaw for NPC) */
  refYaw: number;
  /** World yaw for head look / combat engagement */
  aimYaw: number;
  /** World pitch for look / targeting */
  aimPitch: number;
  /** Ray origin for target lock & camera/sensor scoring */
  aimOrigin: THREE.Vector3;
  /** Normalized ray direction for target lock */
  aimDir: THREE.Vector3;
  /** True when player holds look-behind (always false for NPCs) */
  lookBehind: boolean;
  /** Walk modifier held */
  walkHeld: boolean;
  /** Sprint modifier held */
  sprintHeld: boolean;
}

export type PedRole = 'player' | 'fighter_npc' | 'parkour_npc';

export function createDefaultControlIntent(): CharacterControlIntent {
  return {
    moveX: 0,
    moveZ: 0,
    refYaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    aimOrigin: new THREE.Vector3(),
    aimDir: new THREE.Vector3(0, 0, 1),
    lookBehind: false,
    walkHeld: false,
    sprintHeld: false,
  };
}
