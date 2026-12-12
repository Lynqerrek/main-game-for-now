import * as THREE from 'three';
import { PathObstacleHit, PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { isLegStrikeType, LadderVolume, PunchStrikeType, SurfaceType } from '../types';
import { PedActor } from './pedActor';

interface PatrolWaypoint {
  x: number;
  y: number;
  z: number;
  sprint?: boolean;
  diveRoll?: boolean;
  waitSec?: number;
  climbLadderIndex?: number;
  climbDirection?: 'up' | 'down';
}

const PARKOUR_ROUTE: readonly PatrolWaypoint[] = [
  // Pass through swinging saloon door on North Sidewalk (west -> east)
  { x: 1.1, y: 0.14, z: -8.2, sprint: false },
  { x: 4.9, y: 0.14, z: -8.2, sprint: true },
  // Climb up crate step-ups near East cul-de-sac
  { x: 14.3, y: 0.02, z: 5.2, sprint: true, diveRoll: true },
  { x: 16.0, y: 0.80, z: 5.2, sprint: false },
  { x: 19.3, y: 1.46, z: 5.2, sprint: false },
  { x: 23.2, y: 2.04, z: 5.2, sprint: false, waitSec: 0.5 },
  // Drop down toward Watchtower 1 ladder base & climb to lookout deck
  { x: 27.0, y: 0.14, z: 2.5, sprint: true, climbLadderIndex: 0, climbDirection: 'up' },
  { x: 29.8, y: 14.22, z: 2.5, sprint: false, waitSec: 1.6 },
  // Walk back to Watchtower 1 ladder top opening & climb down
  { x: 27.84, y: 14.22, z: 2.5, sprint: false, climbLadderIndex: 0, climbDirection: 'down' },
  // Vault over low brick wall & sprint/roll back through swinging door
  { x: 18.0, y: 0.14, z: -11.6, sprint: true },
  { x: 18.0, y: 0.14, z: -15.4, sprint: true },
  { x: 11.2, y: 0.14, z: -12.0, sprint: true, diveRoll: true },
  { x: 4.9, y: 0.14, z: -8.2, sprint: false },
  { x: -1.6, y: 0.14, z: -8.2, sprint: true, waitSec: 0.4 },
];

function shortestAngleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

function isHeavyStrike(strike: PunchStrikeType): boolean {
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

/**
 * Autonomous AI brain driving NPC PedActors strictly through the shared
 * CharacterControlIntent and MovementEngine/CombatEngine action APIs.
 */
export class NpcAiBrain {
  public readonly actor: PedActor;
  private readonly physics: PhysicsEngine;

  private aggroTimer = 0;
  private lastKnownDamageSeq = 0;
  private lastKnownPlayerStrikeId = 0;
  private lastReactedPlayerStrikeId = 0;

  private attackCooldown = 0.6;
  private guardHoldTimer = 0;
  private rollCooldown = 0;
  private counterWindowTimer = 0;
  private strafeSign: 1 | -1 = 1;
  private strafeFlipTimer = 1.6;
  private comboFollowupsLeft = 0;
  private conservingStamina = false;

  private waypointIndex = 0;
  private waypointTimer = 0;
  private waypointWaitTimer = 0;
  private jumpCooldown = 0;
  private diveCooldown = 0;
  private ladderMountCooldown = 0;
  private activeLadderGoalDir: 'up' | 'down' | null = null;
  private steerBiasSign: 1 | -1 = 1;
  private steerBiasTimer = 0;
  private smoothSteerDirX = 0;
  private smoothSteerDirZ = 0;

  private stuckCheckTimer = 0;
  private readonly stuckCheckPos = new THREE.Vector3();
  private readonly aimTargetPos = new THREE.Vector3();
  private readonly floorProbeOut: { y: number; surface: SurfaceType } = {
    y: 0,
    surface: 'asphalt',
  };
  private readonly pathHitOut: PathObstacleHit = {
    hit: false,
    dist: 0,
    nx: 0,
    nz: 0,
    maxBoxY: 0,
    minBoxY: 0,
    climbable: false,
  };

  constructor(actor: PedActor, physics: PhysicsEngine) {
    this.actor = actor;
    this.physics = physics;
    this.lastKnownDamageSeq = actor.damageReceivedSeq;
    this.stuckCheckPos.copy(actor.movement.pos);
  }

  public reset(): void {
    this.aggroTimer = 0;
    this.lastKnownDamageSeq = this.actor.damageReceivedSeq;
    this.lastKnownPlayerStrikeId = 0;
    this.lastReactedPlayerStrikeId = 0;
    this.attackCooldown = 0.55;
    this.guardHoldTimer = 0;
    this.rollCooldown = 0;
    this.counterWindowTimer = 0;
    this.comboFollowupsLeft = 0;
    this.conservingStamina = false;
    this.waypointIndex = 0;
    this.waypointTimer = 0;
    this.waypointWaitTimer = 0;
    this.jumpCooldown = 0;
    this.diveCooldown = 0;
    this.ladderMountCooldown = 0;
    this.activeLadderGoalDir = null;
    this.steerBiasTimer = 0;
    this.smoothSteerDirX = 0;
    this.smoothSteerDirZ = 0;
    this.stuckCheckTimer = 0;
    this.stuckCheckPos.copy(this.actor.movement.pos);
  }

  public update(dt: number, player: PedActor, allActors: readonly PedActor[]): void {
    const { actor } = this;
    const mv = actor.movement;

    if (this.attackCooldown > 0) this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.guardHoldTimer > 0) this.guardHoldTimer = Math.max(0, this.guardHoldTimer - dt);
    if (this.rollCooldown > 0) this.rollCooldown = Math.max(0, this.rollCooldown - dt);
    if (this.counterWindowTimer > 0) {
      this.counterWindowTimer = Math.max(0, this.counterWindowTimer - dt);
    }
    if (this.jumpCooldown > 0) this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    if (this.diveCooldown > 0) this.diveCooldown = Math.max(0, this.diveCooldown - dt);
    if (this.ladderMountCooldown > 0) {
      this.ladderMountCooldown = Math.max(0, this.ladderMountCooldown - dt);
    }
    if (this.steerBiasTimer > 0) this.steerBiasTimer = Math.max(0, this.steerBiasTimer - dt);

    this.strafeFlipTimer -= dt;
    if (this.strafeFlipTimer <= 0) {
      this.strafeFlipTimer = 1.2 + Math.random() * 1.3;
      this.strafeSign = Math.random() < 0.5 ? 1 : -1;
    }

    // Stamina conservation hysteresis (prevents gasping/exhaustion loops)
    if (mv.exhaustedTimer > 0 || mv.stamina < 65) {
      this.conservingStamina = true;
    } else if (mv.stamina >= 145 && mv.exhaustedTimer <= 0) {
      this.conservingStamina = false;
    }

    // Revive KO'd NPCs cleanly after lying down for 4.0 seconds
    if (mv.wasted) {
      this.clearMovementIntent();
      actor.combat.setAttackModeHeld(false);
      mv.releaseSprint();
      if (mv.wastedTimer >= 4.0) {
        actor.reviveInPlace();
        this.aggroTimer = 0;
        this.conservingStamina = false;
        this.attackCooldown = 1.0;
      }
      return;
    }

    // Detect incoming hits -> provoke aggro immediately
    if (actor.damageReceivedSeq !== this.lastKnownDamageSeq) {
      this.lastKnownDamageSeq = actor.damageReceivedSeq;
      this.aggroTimer = 14.0;
      this.guardHoldTimer = 0.65;
    }

    // Detect player initiating an attack nearby -> bot responds when player attacks
    const playerStrikeChanged = player.combat.combatStrikeId !== this.lastKnownPlayerStrikeId;
    if (playerStrikeChanged) {
      this.lastKnownPlayerStrikeId = player.combat.combatStrikeId;
    }

    const pDx = player.movement.pos.x - mv.pos.x;
    const pDy = player.movement.pos.y - mv.pos.y;
    const pDz = player.movement.pos.z - mv.pos.z;
    const playerDist = Math.hypot(pDx, pDy, pDz);

    if (
      !player.movement.wasted &&
      (playerStrikeChanged || player.combat.punchTimer > 0)
    ) {
      const engageRange = actor.role === 'fighter_npc' ? 6.4 : 2.6;
      if (playerDist <= engageRange) {
        if (actor.role === 'fighter_npc' || this.isActorFacingPoint(player, mv.pos.x, mv.pos.z, 0.25)) {
          this.aggroTimer = Math.max(this.aggroTimer, actor.role === 'fighter_npc' ? 12.0 : 10.0);
        }
      }
    }

    if (this.aggroTimer > 0) {
      this.aggroTimer = Math.max(0, this.aggroTimer - dt);
    }

    // Wait out ragdoll / get-up / scripted climb
    if (mv.ragdollState.active) {
      this.clearMovementIntent();
      actor.combat.setAttackModeHeld(false);
      mv.releaseSprint();
      return;
    }

    const target = this.pickTarget(player, allActors);

    if (mv.activeLadder) {
      this.updateActiveLadderClimb(target);
      return;
    }

    if (mv.climbTimer > 0) {
      actor.intent.moveX = 0;
      actor.intent.moveZ = 1;
      actor.intent.walkHeld = false;
      actor.intent.refYaw = mv.currentRotation;
      actor.intent.aimYaw = mv.currentRotation;
      return;
    }

    if (target) {
      this.updateCombatAndPursuit(dt, target);
    } else if (actor.role === 'parkour_npc') {
      this.updateParkourPatrol(dt);
    } else {
      this.updateFighterIdle(dt, player);
    }
  }

  private isActorFacingPoint(actor: PedActor, wx: number, wz: number, minDot: number): boolean {
    const dx = wx - actor.movement.pos.x;
    const dz = wz - actor.movement.pos.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return true;
    const fwdX = Math.sin(actor.movement.currentRotation);
    const fwdZ = Math.cos(actor.movement.currentRotation);
    return (dx / len) * fwdX + (dz / len) * fwdZ >= minDot;
  }

  private pickTarget(player: PedActor, _allActors: readonly PedActor[]): PedActor | null {
    const selfPos = this.actor.movement.pos;
    if (player.movement.wasted) return null;

    const dx = player.movement.pos.x - selfPos.x;
    const dy = player.movement.pos.y - selfPos.y;
    const dz = player.movement.pos.z - selfPos.z;
    const dist = Math.hypot(dx, dy, dz);

    // Only fight when provoked by a player attack or incoming hit
    if (this.aggroTimer > 0) {
      const maxRange = this.actor.role === 'fighter_npc' ? 24 : 18;
      if (dist < maxRange) {
        return player;
      }
    }
    return null;
  }

  private clearMovementIntent(): void {
    const { intent } = this.actor;
    intent.moveX = 0;
    intent.moveZ = 0;
    intent.walkHeld = false;
    intent.sprintHeld = false;
  }

  private updateAimToward(worldX: number, worldY: number, worldZ: number): void {
    const selfPos = this.actor.movement.pos;
    const dx = worldX - selfPos.x;
    const dz = worldZ - selfPos.z;
    const yaw = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : this.actor.movement.currentRotation;
    const { intent } = this.actor;
    intent.aimYaw = yaw;
    intent.aimPitch = 0;
    intent.aimOrigin.set(selfPos.x, selfPos.y + 1.55, selfPos.z);
    this.aimTargetPos.set(worldX, worldY, worldZ);
    intent.aimDir.subVectors(this.aimTargetPos, intent.aimOrigin);
    if (intent.aimDir.lengthSq() < 1e-6) {
      intent.aimDir.set(Math.sin(yaw), 0, Math.cos(yaw));
    } else {
      intent.aimDir.normalize();
    }
  }

  private isSafeRollFloor(startX: number, startY: number, startZ: number, dirX: number, dirZ: number): boolean {
    const stepDists = [1.2, 2.35];
    for (let i = 0; i < stepDists.length; i++) {
      const d = stepDists[i];
      this.physics.getFloorHeightUnder(
        startX + dirX * d,
        startZ + dirZ * d,
        startY,
        0.5,
        this.floorProbeOut,
        this.actor.dummy
      );
      if (this.floorProbeOut.y < startY - 1.45) {
        return false;
      }
    }
    return true;
  }

  private tryTriggerCombatRoll(
    worldDirX: number,
    worldDirZ: number,
    facingYaw: number,
    minStaminaRequired: number
  ): boolean {
    const { actor } = this;
    const mv = actor.movement;

    if (
      this.rollCooldown > 0 ||
      !mv.grounded ||
      mv.rollJumpQueued ||
      mv.jumpLaunchPending ||
      mv.activeLadder ||
      mv.climbTimer > 0 ||
      mv.ragdollState.active ||
      mv.wallSlamTimer > 0 ||
      mv.landHardTimer > 0 ||
      mv.doorBargeTimer > 0 ||
      mv.wasted ||
      mv.exhaustedTimer > 0 ||
      mv.stamina < minStaminaRequired
    ) {
      return false;
    }

    const rLen = Math.hypot(worldDirX, worldDirZ);
    if (rLen < 1e-4) return false;
    const rx = worldDirX / rLen;
    const rz = worldDirZ / rLen;
    const rollYaw = Math.atan2(rx, rz);

    if (this.physics.isDiveBlockedAhead(mv.pos, rollYaw)) {
      return false;
    }
    if (!this.isSafeRollFloor(mv.pos.x, mv.pos.y, mv.pos.z, rx, rz)) {
      return false;
    }

    const fwdX = Math.sin(facingYaw);
    const fwdZ = Math.cos(facingYaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    actor.combat.setAttackModeHeld(true);
    mv.releaseSprint();
    actor.intent.refYaw = facingYaw;
    actor.intent.aimYaw = facingYaw;
    actor.intent.walkHeld = false;
    actor.intent.sprintHeld = false;
    actor.intent.moveZ = rx * fwdX + rz * fwdZ;
    actor.intent.moveX = rx * rightX + rz * rightZ;

    mv.queueJump(false);
    this.rollCooldown = 1.65 + Math.random() * 0.75;
    this.counterWindowTimer = 0.72;
    this.comboFollowupsLeft = 0;
    return true;
  }

  private tryTriggerParkourDiveRoll(dirX: number, dirZ: number): boolean {
    const { actor } = this;
    const mv = actor.movement;

    if (
      this.diveCooldown > 0 ||
      this.conservingStamina ||
      !mv.grounded ||
      mv.crouching ||
      mv.activeLadder ||
      mv.climbTimer > 0 ||
      mv.ragdollState.active ||
      mv.landHardTimer > 0 ||
      mv.exhaustedTimer > 0 ||
      mv.stamina < 135 ||
      mv.pos.y > 3.2
    ) {
      return false;
    }

    const diveYaw = Math.atan2(dirX, dirZ);
    if (this.physics.isDiveBlockedAhead(mv.pos, diveYaw)) {
      return false;
    }
    if (!this.physics.hasOverheadClearance(mv.pos.x, mv.pos.y, mv.pos.z, PHYSICS_CONSTANTS.STAND_HEIGHT)) {
      return false;
    }
    if (!this.isSafeRollFloor(mv.pos.x, mv.pos.y, mv.pos.z, dirX, dirZ)) {
      return false;
    }

    actor.combat.setAttackModeHeld(false);
    actor.intent.refYaw = diveYaw;
    actor.intent.aimYaw = diveYaw;
    actor.intent.moveX = 0;
    actor.intent.moveZ = 1;
    actor.intent.walkHeld = false;

    mv.queueJump(false);
    mv.queueCrouchDiveOrDrop(false);
    this.diveCooldown = 3.2;
    return true;
  }

  private updateActiveLadderClimb(target: PedActor | null): void {
    const mv = this.actor.movement;
    const ladder = mv.activeLadder;
    if (!ladder) return;

    this.actor.combat.setAttackModeHeld(false);
    this.actor.intent.moveX = 0;
    this.actor.intent.walkHeld = false;
    this.actor.intent.refYaw = ladder.facingYaw;
    this.actor.intent.aimYaw = ladder.facingYaw;

    let wantUp = true;
    if (target) {
      wantUp = target.movement.pos.y >= mv.pos.y - 1.2;
    } else if (this.activeLadderGoalDir) {
      wantUp = this.activeLadderGoalDir === 'up';
    }

    this.actor.intent.moveZ = wantUp ? 1 : -1;

    // Manage stamina carefully on long ladders: only slide/fast-climb with healthy stamina
    const span = Math.abs(ladder.topY - ladder.baseY);
    const awayFromEnds = mv.pos.y > ladder.baseY + 1.4 && mv.pos.y < ladder.topY - 1.4;
    if (!this.conservingStamina && mv.stamina >= 100 && span > 4.0 && awayFromEnds) {
      mv.pressSprint(false, true);
    } else {
      mv.releaseSprint();
    }
  }

  private findNearestLadder(x: number, z: number): LadderVolume | null {
    const ladders = this.physics.world.ladders;
    if (!ladders || ladders.length === 0) return null;
    let best: LadderVolume | null = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < ladders.length; i++) {
      const l = ladders[i];
      const dx = l.rungX - x;
      const dz = l.rungZ - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = l;
      }
    }
    return best;
  }

  private tryMountLadderNear(
    ladder: LadderVolume,
    direction: 'up' | 'down',
    dt: number
  ): boolean {
    const mv = this.actor.movement;
    this.actor.combat.setAttackModeHeld(false);

    // Exact alignment with LadderController.tryMountLadderWithSpace pockets:
    // - UP pocket: outDist in [0.0, 0.78], latDist <= 0.35, facing toward rungs (ladder.facingYaw)
    // - DOWN pocket: outDist in [-0.72, -0.02], latDist <= 0.35, facing OUTWARD (Math.atan2(outX, outZ))
    const mountOffset = direction === 'up' ? 0.42 : -0.42;
    const mountX = ladder.rungX + ladder.outX * mountOffset;
    const mountZ = ladder.rungZ + ladder.outZ * mountOffset;
    const targetY = direction === 'up' ? ladder.baseY : ladder.topY;

    const relX = mv.pos.x - ladder.rungX;
    const relZ = mv.pos.z - ladder.rungZ;
    const outDist = relX * ladder.outX + relZ * ladder.outZ;
    const latDist = Math.abs(relX * -ladder.outZ + relZ * ladder.outX);
    const distXZ = Math.hypot(mountX - mv.pos.x, mountZ - mv.pos.z);

    const inMountPocket =
      direction === 'up'
        ? Math.abs(mv.pos.y - ladder.baseY) < 0.85 &&
          outDist >= 0.05 &&
          outDist <= 0.72 &&
          latDist <= 0.30
        : Math.abs(mv.pos.y - ladder.topY) <= 0.25 &&
          outDist >= -0.68 &&
          outDist <= -0.04 &&
          latDist <= 0.30;

    if (inMountPocket) {
      this.activeLadderGoalDir = direction;
      this.clearMovementIntent();
      mv.releaseSprint();

      const desiredMountYaw =
        direction === 'up'
          ? ladder.facingYaw
          : Math.atan2(ladder.outX, ladder.outZ);

      const diff = shortestAngleDiff(mv.currentRotation, desiredMountYaw);
      mv.currentRotation += diff * Math.min(1, dt * 12.0);
      this.actor.intent.refYaw = desiredMountYaw;
      this.actor.intent.aimYaw = desiredMountYaw;

      const fwdX = Math.sin(mv.currentRotation);
      const fwdZ = Math.cos(mv.currentRotation);
      const facingLadderDot = fwdX * -ladder.outX + fwdZ * -ladder.outZ;
      const facingReady =
        direction === 'up' ? facingLadderDot > 0.35 : facingLadderDot < -0.35;

      if (
        facingReady &&
        mv.grounded &&
        mv.lastResolvedSpeed < 2.2 &&
        mv.ladderCooldownTimer <= 0 &&
        mv.landHardTimer <= 0 &&
        !this.actor.combat.attackModeActive
      ) {
        if (this.ladderMountCooldown <= 0) {
          this.ladderMountCooldown = 0.25;
          mv.queueSpaceMount();
        }
      }
      return true;
    }

    // Approach mount pocket carefully so we never run/jump off the top deck opening
    const approachSlow = direction === 'down' && distXZ < 1.8;
    const wantSprint =
      direction === 'up' &&
      !this.conservingStamina &&
      mv.stamina >= 80 &&
      distXZ > 3.6 &&
      Math.abs(mv.pos.y - targetY) < 2.0;
    const allowClimbJump = direction === 'up' && distXZ > 1.8;

    this.steerToward(mountX, mountZ, wantSprint, allowClimbJump, dt, approachSlow);
    return false;
  }

  private isCliffAhead(pos: THREE.Vector3, dirX: number, dirZ: number, probeDist: number): boolean {
    if (pos.y <= 2.5) return false;
    this.physics.getFloorHeightUnder(
      pos.x + dirX * probeDist,
      pos.z + dirZ * probeDist,
      pos.y,
      0.5,
      this.floorProbeOut,
      this.actor.dummy
    );
    return this.floorProbeOut.y < pos.y - 1.8;
  }

  private steerToward(
    targetX: number,
    targetZ: number,
    wantSprint: boolean,
    allowClimbJump: boolean,
    dt: number,
    forceWalk = false
  ): void {
    const mv = this.actor.movement;
    const dx = targetX - mv.pos.x;
    const dz = targetZ - mv.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.08) {
      this.clearMovementIntent();
      mv.releaseSprint();
      return;
    }

    const goalX = dx / dist;
    const goalZ = dz / dist;
    let dirX = goalX;
    let dirZ = goalZ;

    const activeH = mv.crouching
      ? PHYSICS_CONSTANTS.CROUCH_HEIGHT
      : PHYSICS_CONSTANTS.STAND_HEIGHT;
    const probeRange = Math.min(2.35, Math.max(0.85, dist));
    const centerHit = this.physics.probePathObstacle(
      mv.pos,
      goalX,
      goalZ,
      probeRange,
      activeH,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      this.pathHitOut,
      0.06
    );
    const centerHitValid = centerHit.hit;
    const centerDist = centerHit.dist;
    const centerRelTop = centerHit.maxBoxY - mv.pos.y;
    const centerRelBot = centerHit.minBoxY - mv.pos.y;
    const centerClimbableStep =
      centerHitValid &&
      allowClimbJump &&
      centerHit.climbable &&
      centerRelBot <= 0.85 &&
      centerRelTop >= 0.34 &&
      centerRelTop <= 1.88;

    // Edge safety on elevated platforms
    let edgeAhead = mv.grounded && this.isCliffAhead(mv.pos, goalX, goalZ, Math.min(1.05, dist));

    // Stuck recovery: flip wall detour side cleanly; never jump blindly into unclimbable tall walls
    this.stuckCheckTimer += dt;
    if (this.stuckCheckTimer >= 1.1) {
      const moved = Math.hypot(
        mv.pos.x - this.stuckCheckPos.x,
        mv.pos.z - this.stuckCheckPos.z
      );
      this.stuckCheckPos.copy(mv.pos);
      this.stuckCheckTimer = 0;
      if (moved < 0.28 && mv.grounded && mv.climbTimer <= 0) {
        this.steerBiasSign = this.steerBiasSign === 1 ? -1 : 1;
        this.steerBiasTimer = 1.8;
        if (centerClimbableStep && centerDist < 0.85 && this.jumpCooldown <= 0 && mv.stamina >= 40) {
          this.jumpCooldown = 0.75;
          mv.queueJump(false);
        }
      }
    }

    let obstacleCloseSlowdown = false;
    if (centerClimbableStep && centerDist <= 0.72 && !edgeAhead) {
      // Genuine parkour crate/low wall right in front -> climb/vault onto it cleanly
      if (this.jumpCooldown <= 0 && mv.grounded && mv.stamina >= 40) {
        this.jumpCooldown = 0.70;
        mv.queueJump(false);
      }
    } else if (centerHitValid || edgeAhead) {
      obstacleCloseSlowdown = centerHitValid && centerDist < 1.35;

      // Latch tangent bias around blocking tall walls so NPCs never ping-pong at corners
      if (this.steerBiasTimer <= 0 && centerHitValid) {
        this.steerBiasTimer = 1.45;
        const dotTan = goalX * -centerHit.nz + goalZ * centerHit.nx;
        this.steerBiasSign = dotTan >= 0 ? 1 : -1;
      }

      // Evaluate 7 candidate whisker angles around goal direction and pick clearest non-blocking detour
      const anglesRad = [0.46, -0.46, 0.96, -0.96, 1.48, -1.48, 2.05, -2.05];
      let bestScore = -Infinity;
      let bestDirX = goalX;
      let bestDirZ = goalZ;

      for (let i = 0; i < anglesRad.length; i++) {
        const ang = anglesRad[i];
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const wx = goalX * c - goalZ * s;
        const wz = goalX * s + goalZ * c;

        const wHit = this.physics.probePathObstacle(
          mv.pos,
          wx,
          wz,
          probeRange,
          activeH,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          this.pathHitOut,
          0.05
        );
        const clearance = wHit.hit ? wHit.dist : probeRange;
        if (clearance < 0.34) continue;

        const cliffPen =
          mv.grounded && this.isCliffAhead(mv.pos, wx, wz, Math.min(1.05, clearance)) ? 3.5 : 0;
        const sameSideBonus = Math.sign(ang) === this.steerBiasSign ? 0.36 : 0;
        const alignBonus = Math.cos(ang) * 1.15;
        const score = clearance * 2.1 + alignBonus + sameSideBonus - cliffPen;

        if (score > bestScore) {
          bestScore = score;
          bestDirX = wx;
          bestDirZ = wz;
        }
      }

      if (bestScore > -Infinity) {
        dirX = bestDirX;
        dirZ = bestDirZ;
        edgeAhead = mv.grounded && this.isCliffAhead(mv.pos, dirX, dirZ, 0.95);
      } else if (centerHitValid) {
        // Fallback wall tangent slide
        dirX = -centerHit.nz * this.steerBiasSign;
        dirZ = centerHit.nx * this.steerBiasSign;
      }
    }

    // Immediate tight contact fallback if already grazing a box corner
    const block = this.physics.getWallBlockInfo(
      mv.pos,
      dirX,
      dirZ,
      activeH,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED
    );
    if (block.hasContact) {
      const relTop = block.maxBoxY - mv.pos.y;
      const relBot = block.minBoxY - mv.pos.y;
      const canJumpStep =
        allowClimbJump &&
        !edgeAhead &&
        mv.stamina >= 40 &&
        relBot <= 0.85 &&
        relTop >= 0.36 &&
        relTop <= 1.52 &&
        !this.physics.isPointBlockedByCollider(
          mv.pos.x + dirX * 0.65,
          mv.pos.y + 1.85,
          mv.pos.z + dirZ * 0.65,
          0.14
        );
      if (canJumpStep && this.jumpCooldown <= 0 && mv.grounded) {
        this.jumpCooldown = 0.70;
        mv.queueJump(false);
      } else {
        const tanX = -block.nz * this.steerBiasSign;
        const tanZ = block.nx * this.steerBiasSign;
        dirX = block.nx * 0.18 + tanX * 0.96;
        dirZ = block.nz * 0.18 + tanZ * 0.96;
        const nLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= nLen;
        dirZ /= nLen;
        obstacleCloseSlowdown = true;
      }
    }

    // Smooth steering direction so NPCs arc naturally around corners without snapping/jittering
    if (this.smoothSteerDirX === 0 && this.smoothSteerDirZ === 0) {
      this.smoothSteerDirX = dirX;
      this.smoothSteerDirZ = dirZ;
    } else {
      const blend = 1 - Math.exp(-9.5 * dt);
      this.smoothSteerDirX += (dirX - this.smoothSteerDirX) * blend;
      this.smoothSteerDirZ += (dirZ - this.smoothSteerDirZ) * blend;
      const sLen = Math.hypot(this.smoothSteerDirX, this.smoothSteerDirZ);
      if (sLen > 1e-4) {
        this.smoothSteerDirX /= sLen;
        this.smoothSteerDirZ /= sLen;
      } else {
        this.smoothSteerDirX = dirX;
        this.smoothSteerDirZ = dirZ;
      }
    }

    // Stamina-managed locomotion: never sprint near obstacles, walls, or high ledges
    const canSprintNow =
      wantSprint &&
      !forceWalk &&
      !edgeAhead &&
      !obstacleCloseSlowdown &&
      !this.conservingStamina &&
      mv.stamina >= 76 &&
      mv.exhaustedTimer <= 0 &&
      mv.pos.y < 3.5;

    const shouldWalk =
      forceWalk ||
      edgeAhead ||
      (this.conservingStamina && mv.stamina < 48);

    const desiredYaw = Math.atan2(this.smoothSteerDirX, this.smoothSteerDirZ);
    this.actor.intent.refYaw = desiredYaw;
    this.actor.intent.moveX = 0;
    this.actor.intent.moveZ = edgeAhead && dist > 1.2 ? 0.45 : obstacleCloseSlowdown ? 0.78 : 1;
    this.actor.intent.walkHeld = shouldWalk;
    this.actor.intent.sprintHeld = canSprintNow;
    this.updateAimToward(targetX, mv.pos.y + 1.4, targetZ);

    if (canSprintNow && !mv.crouching) {
      mv.pressSprint(false, false);
    } else {
      mv.releaseSprint();
    }
  }

  private updateFighterIdle(dt: number, player: PedActor): void {
    const mv = this.actor.movement;
    mv.releaseSprint();

    const homeDx = this.actor.spawnPos.x - mv.pos.x;
    const homeDz = this.actor.spawnPos.z - mv.pos.z;
    const homeDist = Math.hypot(homeDx, homeDz);

    if (homeDist > 1.8) {
      this.actor.combat.setAttackModeHeld(false);
      this.steerToward(this.actor.spawnPos.x, this.actor.spawnPos.z, homeDist > 5, true, dt);
      return;
    }

    this.clearMovementIntent();
    const dx = player.movement.pos.x - mv.pos.x;
    const dz = player.movement.pos.z - mv.pos.z;
    const dist = Math.hypot(dx, dz);

    // Mirror a non-aggressive defensive guard only if player squares up close; wait for player to swing first
    const mirrorGuard = dist < 2.8 && player.combat.attackModeActive && !player.movement.ragdollState.active;
    this.actor.combat.setAttackModeHeld(mirrorGuard);

    if (dist < 14 && dist > 1e-3) {
      const targetYaw = Math.atan2(dx, dz);
      const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
      mv.currentRotation += diff * Math.min(1, dt * 4.5);
      this.actor.intent.refYaw = mv.currentRotation;
      this.updateAimToward(
        player.movement.pos.x,
        player.movement.pos.y + 1.4,
        player.movement.pos.z
      );
    }
  }

  private updateParkourPatrol(dt: number): void {
    const mv = this.actor.movement;
    this.actor.combat.setAttackModeHeld(false);

    if (this.waypointWaitTimer > 0) {
      this.waypointWaitTimer = Math.max(0, this.waypointWaitTimer - dt);
      this.clearMovementIntent();
      mv.releaseSprint();
      return;
    }

    const wp = PARKOUR_ROUTE[this.waypointIndex];
    this.waypointTimer += dt;

    if (wp.climbLadderIndex !== undefined && wp.climbDirection) {
      const ladder = this.physics.world.ladders?.[wp.climbLadderIndex];
      if (ladder) {
        const goalY = wp.climbDirection === 'up' ? ladder.topY : ladder.baseY;
        if (Math.abs(mv.pos.y - goalY) < 1.25) {
          this.advanceWaypoint();
          return;
        }
        // Abort downward climb waypoint if already fell off deck
        if (wp.climbDirection === 'down' && mv.pos.y < ladder.topY - 2.0) {
          this.advanceWaypoint();
          return;
        }
        if (this.waypointTimer > 22.0) {
          this.advanceWaypoint();
          return;
        }
        this.tryMountLadderNear(ladder, wp.climbDirection, dt);
        return;
      }
    }

    const dx = wp.x - mv.pos.x;
    const dy = wp.y - mv.pos.y;
    const dz = wp.z - mv.pos.z;
    const distXZ = Math.hypot(dx, dz);

    if (distXZ < 0.85 && Math.abs(dy) < 1.35) {
      this.waypointWaitTimer = wp.waitSec ?? 0;
      this.advanceWaypoint();
      return;
    }

    if (this.waypointTimer > 12.0) {
      this.advanceWaypoint();
      return;
    }

    if (
      wp.diveRoll &&
      distXZ > 3.0 &&
      distXZ < 6.4 &&
      Math.abs(dy) < 0.6 &&
      mv.lastResolvedSpeed > 3.0
    ) {
      const len = distXZ || 1;
      if (this.tryTriggerParkourDiveRoll(dx / len, dz / len)) {
        return;
      }
    }

    this.steerToward(wp.x, wp.z, Boolean(wp.sprint && distXZ > 2.2), true, dt);
  }

  private advanceWaypoint(): void {
    this.waypointIndex = (this.waypointIndex + 1) % PARKOUR_ROUTE.length;
    this.waypointTimer = 0;
    this.activeLadderGoalDir = null;
  }

  private updateCombatAndPursuit(dt: number, target: PedActor): void {
    const { actor } = this;
    const mv = actor.movement;
    const tMv = target.movement;

    const dx = tMv.pos.x - mv.pos.x;
    const dy = tMv.pos.y - mv.pos.y;
    const dz = tMv.pos.z - mv.pos.z;
    const distXZ = Math.hypot(dx, dz);
    const targetYaw = distXZ > 1e-3 ? Math.atan2(dx, dz) : mv.currentRotation;

    this.updateAimToward(tMv.pos.x, tMv.pos.y + 1.25, tMv.pos.z);

    // 1. Vertical navigation: climb ladder up/down if target is on a watchtower or below
    if (dy > 2.4) {
      const ladder = this.findNearestLadder(tMv.pos.x, tMv.pos.z);
      if (ladder) {
        this.tryMountLadderNear(ladder, 'up', dt);
        return;
      }
    } else if (dy < -2.2 && mv.pos.y > 2.6) {
      const ladder = this.findNearestLadder(mv.pos.x, mv.pos.z);
      if (ladder) {
        this.tryMountLadderNear(ladder, 'down', dt);
        return;
      }
    }

    const targetIsDown = tMv.ragdollState.active || tMv.wasted;

    // 2. Respect downed/ragdolled player: never stomp or strike while player is on the ground!
    if (targetIsDown) {
      mv.releaseSprint();
      this.comboFollowupsLeft = 0;
      this.attackCooldown = Math.max(this.attackCooldown, 0.55);
      actor.combat.setAttackModeHeld(distXZ < 3.6);
      actor.intent.refYaw = targetYaw;
      actor.intent.aimYaw = targetYaw;
      actor.intent.walkHeld = true;

      let footZ = 0;
      let footX = this.strafeSign * 0.32;
      if (distXZ < 1.85) {
        footZ = -0.75;
        footX = this.strafeSign * 0.35;
      } else if (distXZ > 2.8) {
        footZ = 0.55;
        footX = 0;
      }

      // Prevent backing into walls while waiting for player recovery
      const fwdX = Math.sin(targetYaw);
      const fwdZ = Math.cos(targetYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const worldFootX = fwdX * footZ + rightX * footX;
      const worldFootZ = fwdZ * footZ + rightZ * footX;
      const wfLen = Math.hypot(worldFootX, worldFootZ);
      if (wfLen > 0.05) {
        const footHit = this.physics.probePathObstacle(
          mv.pos,
          worldFootX / wfLen,
          worldFootZ / wfLen,
          0.75,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          this.pathHitOut,
          0.04
        );
        if (footHit.hit && footHit.dist < 0.52) {
          this.strafeSign = this.strafeSign === 1 ? -1 : 1;
          footZ = Math.max(0, footZ);
          footX = this.strafeSign * 0.42;
        }
      }
      actor.intent.moveZ = footZ;
      actor.intent.moveX = footX;
      return;
    }

    // 3. Read incoming player strikes at mid/close range -> dodge roll or guard!
    const incomingStrike =
      target.combat.punchTimer > 0 &&
      target.combat.getPunchProgress() < 0.58 &&
      distXZ < 2.85 &&
      this.isActorFacingPoint(target, mv.pos.x, mv.pos.z, 0.25);

    if (incomingStrike && this.lastReactedPlayerStrikeId !== target.combat.combatStrikeId) {
      this.lastReactedPlayerStrikeId = target.combat.combatStrikeId;
      const heavy = isHeavyStrike(target.combat.punchType);
      const rollChance = heavy ? 0.52 : 0.28;
      const minRollStamina = heavy ? 34 : 70;

      if (mv.stamina >= minRollStamina && Math.random() < rollChance) {
        const fwdX = Math.sin(targetYaw);
        const fwdZ = Math.cos(targetYaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const sideSign = Math.random() < 0.5 ? 1 : -1;

        // Try lateral dodge first, then opposite lateral, then backstep roll
        const rolled =
          this.tryTriggerCombatRoll(rightX * sideSign, rightZ * sideSign, targetYaw, minRollStamina) ||
          this.tryTriggerCombatRoll(-rightX * sideSign, -rightZ * sideSign, targetYaw, minRollStamina) ||
          this.tryTriggerCombatRoll(-fwdX, -fwdZ, targetYaw, minRollStamina);

        if (rolled) {
          return;
        }
      }

      // Otherwise snap up guard to absorb/slip the strike
      this.guardHoldTimer = heavy ? 0.52 : 0.40;
      this.counterWindowTimer = 0.62;
    }

    // 4. Chase target when outside close melee range (with optional flank/closing roll)
    if (distXZ > 2.55) {
      if (
        distXZ <= 3.35 &&
        !this.conservingStamina &&
        mv.stamina >= 120 &&
        this.rollCooldown <= 0 &&
        Math.random() < 0.04
      ) {
        const fwdX = Math.sin(targetYaw);
        const fwdZ = Math.cos(targetYaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const flankX = fwdX * 0.72 + rightX * this.strafeSign * 0.68;
        const flankZ = fwdZ * 0.72 + rightZ * this.strafeSign * 0.68;
        if (this.tryTriggerCombatRoll(flankX, flankZ, targetYaw, 115)) {
          return;
        }
      }

      actor.combat.setAttackModeHeld(false);
      this.steerToward(tMv.pos.x, tMv.pos.z, distXZ > 4.4, true, dt);
      return;
    }

    // 5. Close-quarters melee engagement & stamina management
    mv.releaseSprint();
    actor.intent.refYaw = targetYaw;
    actor.intent.aimYaw = targetYaw;

    const recoveringStamina = mv.exhaustedTimer > 0 || mv.stamina < 44;
    const lowStaminaMode = this.conservingStamina || mv.stamina < 105;

    const shouldHoldGuard =
      distXZ < 2.35 ||
      this.guardHoldTimer > 0 ||
      incomingStrike ||
      recoveringStamina;
    actor.combat.setAttackModeHeld(shouldHoldGuard);

    // Tactical footwork: back off slightly to catch breath if stamina is low, with wall checks
    const desiredDist = recoveringStamina ? 2.25 : 1.20;
    actor.intent.walkHeld = recoveringStamina;

    let moveZ = 0;
    let moveX = this.strafeSign * (recoveringStamina ? 0.32 : 0.54);
    if (distXZ > desiredDist + 0.25) {
      moveZ = recoveringStamina ? 0.45 : 0.85;
      moveX = this.strafeSign * 0.35;
    } else if (distXZ < desiredDist - 0.32) {
      moveZ = -0.68;
      moveX = this.strafeSign * 0.55;
    }

    const cFwdX = Math.sin(targetYaw);
    const cFwdZ = Math.cos(targetYaw);
    const cRightX = -cFwdZ;
    const cRightZ = cFwdX;
    const worldStrafeX = cFwdX * moveZ + cRightX * moveX;
    const worldStrafeZ = cFwdZ * moveZ + cRightZ * moveX;
    const wsLen = Math.hypot(worldStrafeX, worldStrafeZ);
    if (wsLen > 0.05) {
      const footHit = this.physics.probePathObstacle(
        mv.pos,
        worldStrafeX / wsLen,
        worldStrafeZ / wsLen,
        0.75,
        PHYSICS_CONSTANTS.STAND_HEIGHT,
        PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
        this.pathHitOut,
        0.04
      );
      if (footHit.hit && footHit.dist < 0.50) {
        // Flip lateral strafe direction and stop backing into wall
        this.strafeSign = this.strafeSign === 1 ? -1 : 1;
        this.strafeFlipTimer = 1.4;
        moveZ = moveZ < 0 ? 0.15 : moveZ;
        moveX = this.strafeSign * 0.62;
      }
    }

    actor.intent.moveZ = moveZ;
    actor.intent.moveX = moveX;

    // Proactive flank roll during neutral close-mid exchange when stamina is healthy
    if (
      !incomingStrike &&
      !recoveringStamina &&
      !lowStaminaMode &&
      mv.stamina >= 135 &&
      this.rollCooldown <= 0 &&
      distXZ > 1.75 &&
      distXZ <= 2.45 &&
      actor.combat.punchTimer <= 0 &&
      Math.random() < dt * 0.45
    ) {
      if (this.tryTriggerCombatRoll(cRightX * this.strafeSign, cRightZ * this.strafeSign, targetYaw, 125)) {
        return;
      }
    }

    // Pause attacks while recovering breath, recoiling from a blocked hit, or blocking an opponent's swing
    if (recoveringStamina) {
      this.comboFollowupsLeft = 0;
      return;
    }
    if (mv.hitStaggerTimer > 0.05 || (incomingStrike && this.guardHoldTimer > 0.08)) {
      return;
    }

    const canStrikeNow =
      (this.attackCooldown <= 0 || (this.counterWindowTimer > 0 && target.combat.punchTimer <= 0.08)) &&
      distXZ <= 1.75 &&
      mv.grounded &&
      mv.landHardTimer <= 0 &&
      mv.hitStaggerTimer <= 0.02 &&
      mv.stamina >= 30 &&
      actor.combat.punchTimer <= 0.02;

    if (canStrikeNow) {
      const cCtx = actor.createCombatContext();
      this.counterWindowTimer = 0;

      // Save stamina on kicks unless healthy enough to break guard or close distance
      const canUseKick = !lowStaminaMode && mv.stamina >= 92;
      const useKick =
        canUseKick &&
        ((distXZ > 1.15 && Math.random() < 0.30) ||
          (target.combat.attackModeActive && Math.random() < 0.20));

      if (useKick) {
        actor.combat.handleKickAttackPressed(cCtx);
        this.comboFollowupsLeft = 0;
        this.attackCooldown = 0.92 + Math.random() * 0.48;
      } else {
        actor.combat.handlePrimaryAttackPressed(cCtx);
        if (lowStaminaMode) {
          // Single efficient punch when managing lower stamina
          this.comboFollowupsLeft = 0;
          this.attackCooldown = 0.78 + Math.random() * 0.42;
        } else if (this.comboFollowupsLeft > 0) {
          this.comboFollowupsLeft--;
          this.attackCooldown = 0.24 + Math.random() * 0.12;
        } else {
          this.comboFollowupsLeft = mv.stamina >= 110 && Math.random() < 0.56 ? 1 : 0;
          this.attackCooldown =
            this.comboFollowupsLeft > 0
              ? 0.26
              : 0.68 + Math.random() * 0.48;
        }
      }
    }
  }
}
