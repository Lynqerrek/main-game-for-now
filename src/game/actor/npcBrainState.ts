import * as THREE from 'three';
import { PathObstacleHit, PhysicsEngine } from '../physics';
import { isLegStrikeType, PunchStrikeType, SurfaceType } from '../types';
import { PedActor } from './pedActor';

export function shortestAngleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

export function isHeavyStrike(strike: PunchStrikeType): boolean {
  return (
    isLegStrikeType(strike) ||
    strike === 'RIGHT_OVERHAND' ||
    strike === 'LEFT_OVERHAND' ||
    strike === 'RIGHT_UPPERCUT' ||
    strike === 'LEFT_UPPERCUT' ||
    strike === 'RIGHT_HOOK' ||
    strike === 'LEFT_HOOK' ||
    strike === 'RIGHT_DOWN_BACKFIST' ||
    strike === 'LEFT_DOWN_BACKFIST'
  );
}

export interface DoorNavProbeOut {
  active: boolean;
  x: number;
  z: number;
  insideDoorway: boolean;
}

export interface FloorProbeOut {
  y: number;
  surface: SurfaceType;
}

export interface NpcBrainState {
  readonly actor: PedActor;
  readonly physics: PhysicsEngine;

  aggroTimer: number;
  scaredTimer: number;
  waryTimer: number;
  confrontTimer: number;
  confrontHostileTimer: number;
  shoveAnnoyance: number;
  easeUpTimer: number;
  combatElapsedTimer: number;
  noExchangeTimer: number;
  unreachableTimer: number;
  targetReevalTimer: number;
  npcFrictionTimer: number;
  npcFrictionTargetId: string | null;
  npcConflictCooldown: number;
  lastEvaluatedConflictTime: number;
  witnessConflictTime: number;
  witnessDelayTimer: number;
  readonly bumpCooldownByActor: Map<string, number>;
  readonly disengagedTargetUntil: Map<string, number>;
  threatActorId: string | null;

  lastKnownDamageSeq: number;
  lastKnownImpulseSeq: number;
  lastKnownKnockdownSeq: number;
  lastReactedPlayerStrikeId: number;

  attackCooldown: number;
  guardHoldTimer: number;
  rollCooldown: number;
  counterWindowTimer: number;
  strafeSign: 1 | -1;
  strafeFlipTimer: number;
  comboFollowupsLeft: number;
  conservingStamina: boolean;

  jumpCooldown: number;
  diveCooldown: number;
  crouchHoldTimer: number;
  crouchCooldown: number;
  ladderMountCooldown: number;
  activeLadderGoalDir: 'up' | 'down' | null;
  escapeClimbPointX: number;
  escapeClimbPointZ: number;
  escapeClimbTimer: number;
  escapeClimbLadderIndex: number;
  steerBiasSign: 1 | -1;
  steerBiasTimer: number;
  smoothSteerDirX: number;
  smoothSteerDirZ: number;
  wanderDirX: number;
  wanderDirZ: number;
  wanderTimer: number;
  roamTargetX: number;
  roamTargetZ: number;
  roamInitialized: boolean;
  roamPauseTimer: number;
  ambientBenchId: string | null;
  ambientSeatIdx: number;
  ambientBenchTimer: number;
  ambientBenchCooldown: number;
  homieBenchDecisionKey: string;

  stuckCheckTimer: number;
  readonly stuckCheckPos: THREE.Vector3;
  readonly aimTargetPos: THREE.Vector3;
  readonly doorNavOut: DoorNavProbeOut;
  readonly floorProbeOut: FloorProbeOut;
  readonly pathHitOut: PathObstacleHit;
  readonly crouchPathHitOut: PathObstacleHit;
}

export function createNpcBrainState(actor: PedActor, physics: PhysicsEngine): NpcBrainState {
  const stuckCheckPos = new THREE.Vector3();
  stuckCheckPos.copy(actor.movement.pos);

  return {
    actor,
    physics,

    aggroTimer: 0,
    scaredTimer: 0,
    waryTimer: 0,
    confrontTimer: 0,
    confrontHostileTimer: 0,
    shoveAnnoyance: 0,
    easeUpTimer: 0,
    combatElapsedTimer: 0,
    noExchangeTimer: 0,
    unreachableTimer: 0,
    targetReevalTimer: 0,
    npcFrictionTimer: 0,
    npcFrictionTargetId: null,
    npcConflictCooldown: 8.0 + Math.random() * 8.0,
    lastEvaluatedConflictTime: -999,
    witnessConflictTime: -999,
    witnessDelayTimer: 0,
    bumpCooldownByActor: new Map<string, number>(),
    disengagedTargetUntil: new Map<string, number>(),
    threatActorId: null,

    lastKnownDamageSeq: actor.damageReceivedSeq,
    lastKnownImpulseSeq: actor.impulseReceivedSeq,
    lastKnownKnockdownSeq: actor.lastKnockdownSeq,
    lastReactedPlayerStrikeId: 0,

    attackCooldown: 0.6,
    guardHoldTimer: 0,
    rollCooldown: 0,
    counterWindowTimer: 0,
    strafeSign: 1,
    strafeFlipTimer: 1.6,
    comboFollowupsLeft: 0,
    conservingStamina: false,

    jumpCooldown: 0,
    diveCooldown: 0,
    crouchHoldTimer: 0,
    crouchCooldown: 0,
    ladderMountCooldown: 0,
    activeLadderGoalDir: null,
    escapeClimbPointX: 0,
    escapeClimbPointZ: 0,
    escapeClimbTimer: 0,
    escapeClimbLadderIndex: -1,
    steerBiasSign: 1,
    steerBiasTimer: 0,
    smoothSteerDirX: 0,
    smoothSteerDirZ: 0,
    wanderDirX: 0,
    wanderDirZ: 0,
    wanderTimer: 0,
    roamTargetX: 0,
    roamTargetZ: 0,
    roamInitialized: false,
    roamPauseTimer: 0,
    ambientBenchId: null,
    ambientSeatIdx: -1,
    ambientBenchTimer: 0,
    ambientBenchCooldown: 4.0 + Math.random() * 14.0,
    homieBenchDecisionKey: '',

    stuckCheckTimer: 0,
    stuckCheckPos,
    aimTargetPos: new THREE.Vector3(),
    doorNavOut: {
      active: false,
      x: 0,
      z: 0,
      insideDoorway: false,
    },
    floorProbeOut: {
      y: 0,
      surface: 'asphalt',
    },
    pathHitOut: {
      hit: false,
      dist: 0,
      nx: 0,
      nz: 0,
      maxBoxY: 0,
      minBoxY: 0,
      climbable: false,
    },
    crouchPathHitOut: {
      hit: false,
      dist: 0,
      nx: 0,
      nz: 0,
      maxBoxY: 0,
      minBoxY: 0,
      climbable: false,
    },
  };
}

export function resetNpcBrainState(state: NpcBrainState): void {
  state.aggroTimer = 0;
  state.scaredTimer = 0;
  state.waryTimer = 0;
  state.confrontTimer = 0;
  state.confrontHostileTimer = 0;
  state.shoveAnnoyance = 0;
  state.easeUpTimer = 0;
  state.combatElapsedTimer = 0;
  state.noExchangeTimer = 0;
  state.unreachableTimer = 0;
  state.targetReevalTimer = 0;
  state.npcFrictionTimer = 0;
  state.npcFrictionTargetId = null;
  state.npcConflictCooldown = 8.0 + Math.random() * 8.0;
  state.lastEvaluatedConflictTime = -999;
  state.witnessConflictTime = -999;
  state.witnessDelayTimer = 0;
  state.bumpCooldownByActor.clear();
  state.disengagedTargetUntil.clear();
  state.threatActorId = null;
  state.lastKnownDamageSeq = state.actor.damageReceivedSeq;
  state.lastKnownImpulseSeq = state.actor.impulseReceivedSeq;
  state.lastKnownKnockdownSeq = state.actor.lastKnockdownSeq;
  state.lastReactedPlayerStrikeId = 0;
  state.attackCooldown = 0.55;
  state.guardHoldTimer = 0;
  state.rollCooldown = 0;
  state.counterWindowTimer = 0;
  state.comboFollowupsLeft = 0;
  state.conservingStamina = false;
  state.jumpCooldown = 0;
  state.diveCooldown = 0;
  state.crouchHoldTimer = 0;
  state.crouchCooldown = 0;
  state.ladderMountCooldown = 0;
  state.activeLadderGoalDir = null;
  state.escapeClimbTimer = 0;
  state.escapeClimbLadderIndex = -1;
  state.steerBiasTimer = 0;
  state.smoothSteerDirX = 0;
  state.smoothSteerDirZ = 0;
  state.wanderDirX = 0;
  state.wanderDirZ = 0;
  state.wanderTimer = 0;
  state.roamTargetX = state.actor.spawnPos.x;
  state.roamTargetZ = state.actor.spawnPos.z;
  state.roamInitialized = false;
  state.roamPauseTimer = 0.5 + Math.random() * 1.4;
  state.ambientBenchId = null;
  state.ambientSeatIdx = -1;
  state.ambientBenchTimer = 0;
  state.ambientBenchCooldown = 4.0 + Math.random() * 14.0;
  state.homieBenchDecisionKey = '';
  state.stuckCheckTimer = 0;
  state.stuckCheckPos.copy(state.actor.movement.pos);
  state.actor.movement.setCrouchWanted(false);
  state.actor.aiMood = 'CALM';
  state.actor.aiStatusLabel = '';
  state.actor.aiTargetActorId = null;
}

export function clearAmbientBenchGoal(state: NpcBrainState, snapToApproach = true): void {
  const mv = state.actor.movement;
  if (state.ambientBenchId !== null) {
    const benches = state.physics.world.benches ?? [];
    for (let i = 0; i < benches.length; i++) {
      const b = benches[i];
      if (b.id !== state.ambientBenchId) continue;
      const seat = b.seats[state.ambientSeatIdx];
      if (seat && seat.occupantId === state.actor.id) {
        seat.occupantId = null;
      }
      break;
    }
    state.ambientBenchId = null;
    state.ambientSeatIdx = -1;
    state.ambientBenchTimer = 0;
  }
  if (mv.sittingBenchId !== null) {
    mv.releaseBenchSeat(snapToApproach);
  }
  if (state.actor.sittingBenchId !== null) {
    state.actor.sittingBenchId = null;
    state.actor.sittingSeatIdx = -1;
  }
}

export interface NpcFrameShared {
  readonly actorById: ReadonlyMap<string, PedActor>;
  readonly nowPerfSec: number;
  anyGroupActivity: boolean;
}

export function findActorById(
  id: string | null,
  allActors: readonly PedActor[],
  actorById?: ReadonlyMap<string, PedActor>
): PedActor | null {
  if (!id) return null;
  if (actorById) {
    return actorById.get(id) ?? null;
  }
  for (let i = 0; i < allActors.length; i++) {
    if (allActors[i].id === id) return allActors[i];
  }
  return null;
}

export function isFriendlyActor(self: PedActor, other: PedActor): boolean {
  if (other === self) return true;
  return Boolean(self.groupId && other.groupId === self.groupId);
}

export function isRivalGang(a: PedActor, b: PedActor): boolean {
  return (
    (a.groupId === 'player_lks' && b.groupId === 'rts_crew') ||
    (a.groupId === 'rts_crew' && b.groupId === 'player_lks')
  );
}

export function isActorFacingPoint(
  actor: PedActor,
  wx: number,
  wz: number,
  minDot: number
): boolean {
  const dx = wx - actor.movement.pos.x;
  const dz = wz - actor.movement.pos.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return true;
  const fwdX = Math.sin(actor.movement.currentRotation);
  const fwdZ = Math.cos(actor.movement.currentRotation);
  return (dx / len) * fwdX + (dz / len) * fwdZ >= minDot;
}

export function isTargetDisengaged(
  state: NpcBrainState,
  targetId: string,
  worldTime: number
): boolean {
  const until = state.disengagedTargetUntil.get(targetId);
  return until !== undefined && worldTime < until;
}

export function clearMovementIntent(actor: PedActor): void {
  const { intent } = actor;
  intent.moveX = 0;
  intent.moveZ = 0;
  intent.walkHeld = false;
  intent.sprintHeld = false;
}

export function updateAimToward(
  state: NpcBrainState,
  worldX: number,
  worldY: number,
  worldZ: number
): void {
  const selfPos = state.actor.movement.pos;
  const dx = worldX - selfPos.x;
  const dz = worldZ - selfPos.z;
  const horiz = Math.hypot(dx, dz);
  const yaw = horiz > 1e-4 ? Math.atan2(dx, dz) : state.actor.movement.currentRotation;
  const eyeY = selfPos.y + (state.actor.movement.crouching ? 1.05 : 1.54);
  const pitch = THREE.MathUtils.clamp(-Math.atan2(worldY - eyeY, Math.max(0.25, horiz)), -0.48, 0.48);
  const { intent } = state.actor;
  intent.aimYaw = yaw;
  intent.aimPitch = pitch;
  intent.aimOrigin.set(selfPos.x, eyeY, selfPos.z);
  state.aimTargetPos.set(worldX, worldY, worldZ);
  intent.aimDir.subVectors(state.aimTargetPos, intent.aimOrigin);
  if (intent.aimDir.lengthSq() < 1e-6) {
    intent.aimDir.set(Math.sin(yaw), 0, Math.cos(yaw));
  } else {
    intent.aimDir.normalize();
  }
}
