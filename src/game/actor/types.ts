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

export type PedRole = 'player' | 'fighter_npc' | 'civilian_npc';

export type NpcTemperament = 'aggressive' | 'balanced' | 'timid';

export type NpcCombatSkillTier = 'NOVICE' | 'SCRAPPER' | 'SKILLED' | 'VETERAN';

export function getCombatSkillTier(skill: number): NpcCombatSkillTier {
  if (skill < 0.36) return 'NOVICE';
  if (skill < 0.60) return 'SCRAPPER';
  if (skill < 0.82) return 'SKILLED';
  return 'VETERAN';
}

export type NpcMood =
  | 'CALM'
  | 'WARY'
  | 'CONFRONTING'
  | 'COMBAT'
  | 'SCARED'
  | 'CORNERED';

export interface PlayerReputationState {
  unprovokedHits: number;
  knockoutsCaused: number;
  shovesAndBarges: number;
  lastViolenceTime: number;
  lastViolencePos: THREE.Vector3;
  lastAttackerId: string | null;
  lastVictimId: string | null;
  lastVictimGroupId: string | null;
  lastPlayerAttackerId: string | null;
  lastPlayerAttackedTime: number;
  lastPlayerTargetId: string | null;
  lastPlayerTargetTime: number;
  conflictInstigatorId: string | null;
  conflictVictimId: string | null;
  conflictTime: number;
  instigatorIsPlayer: boolean;
}

export function createPlayerReputationState(): PlayerReputationState {
  return {
    unprovokedHits: 0,
    knockoutsCaused: 0,
    shovesAndBarges: 0,
    lastViolenceTime: -999,
    lastViolencePos: new THREE.Vector3(),
    lastAttackerId: null,
    lastVictimId: null,
    lastVictimGroupId: null,
    lastPlayerAttackerId: null,
    lastPlayerAttackedTime: -999,
    lastPlayerTargetId: null,
    lastPlayerTargetTime: -999,
    conflictInstigatorId: null,
    conflictVictimId: null,
    conflictTime: -999,
    instigatorIsPlayer: false,
  };
}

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
