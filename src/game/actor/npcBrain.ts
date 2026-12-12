import * as THREE from 'three';
import { PathObstacleHit, PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { isLegStrikeType, LadderVolume, PunchStrikeType, SurfaceType } from '../types';
import { PedActor } from './pedActor';
import { PlayerReputationState } from './types';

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
 * Supports scoped faction/friend defense, dynamic fear vs aggression based on
 * temperament, physique comparison, and player reputation/actions, and smooth
 * swinging-door portal steering.
 */
export class NpcAiBrain {
  public readonly actor: PedActor;
  private readonly physics: PhysicsEngine;

  private aggroTimer = 0;
  private scaredTimer = 0;
  private waryTimer = 0;
  private confrontTimer = 0;
  private confrontHostileTimer = 0;
  private shoveAnnoyance = 0;
  private easeUpTimer = 0;
  private combatElapsedTimer = 0;
  private noExchangeTimer = 0;
  private npcFrictionTimer = 0;
  private npcFrictionTargetId: string | null = null;
  private npcConflictCooldown = 3.5;
  private readonly bumpCooldownByActor = new Map<string, number>();
  private threatActorId: string | null = null;

  private lastKnownDamageSeq = 0;
  private lastKnownImpulseSeq = 0;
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
  private escapeClimbPointX = 0;
  private escapeClimbPointZ = 0;
  private escapeClimbTimer = 0;
  private escapeClimbLadderIndex = -1;
  private steerBiasSign: 1 | -1 = 1;
  private steerBiasTimer = 0;
  private smoothSteerDirX = 0;
  private smoothSteerDirZ = 0;
  private wanderDirX = 0;
  private wanderDirZ = 0;
  private wanderTimer = 0;
  private roamTargetX = 0;
  private roamTargetZ = 0;
  private roamInitialized = false;
  private roamPauseTimer = 0;

  private stuckCheckTimer = 0;
  private readonly stuckCheckPos = new THREE.Vector3();
  private readonly aimTargetPos = new THREE.Vector3();
  private readonly doorNavOut = {
    active: false,
    x: 0,
    z: 0,
    insideDoorway: false,
  };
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
    this.lastKnownImpulseSeq = actor.impulseReceivedSeq;
    this.stuckCheckPos.copy(actor.movement.pos);
    this.npcConflictCooldown = 3.0 + Math.random() * 4.5;
  }

  public reset(): void {
    this.aggroTimer = 0;
    this.scaredTimer = 0;
    this.waryTimer = 0;
    this.confrontTimer = 0;
    this.confrontHostileTimer = 0;
    this.shoveAnnoyance = 0;
    this.easeUpTimer = 0;
    this.combatElapsedTimer = 0;
    this.noExchangeTimer = 0;
    this.npcFrictionTimer = 0;
    this.npcFrictionTargetId = null;
    this.npcConflictCooldown = 3.0 + Math.random() * 4.5;
    this.bumpCooldownByActor.clear();
    this.threatActorId = null;
    this.lastKnownDamageSeq = this.actor.damageReceivedSeq;
    this.lastKnownImpulseSeq = this.actor.impulseReceivedSeq;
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
    this.escapeClimbTimer = 0;
    this.escapeClimbLadderIndex = -1;
    this.steerBiasTimer = 0;
    this.smoothSteerDirX = 0;
    this.smoothSteerDirZ = 0;
    this.wanderDirX = 0;
    this.wanderDirZ = 0;
    this.wanderTimer = 0;
    this.roamTargetX = this.actor.spawnPos.x;
    this.roamTargetZ = this.actor.spawnPos.z;
    this.roamInitialized = false;
    this.roamPauseTimer = 0.5 + Math.random() * 1.4;
    this.stuckCheckTimer = 0;
    this.stuckCheckPos.copy(this.actor.movement.pos);
    this.actor.aiMood = 'CALM';
    this.actor.aiStatusLabel = '';
    this.actor.aiTargetActorId = null;
  }

  public update(
    dt: number,
    player: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    worldTime: number
  ): void {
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
    if (this.shoveAnnoyance > 0) this.shoveAnnoyance = Math.max(0, this.shoveAnnoyance - dt * 0.25);
    if (this.easeUpTimer > 0) this.easeUpTimer = Math.max(0, this.easeUpTimer - dt);
    if (this.npcConflictCooldown > 0) {
      this.npcConflictCooldown = Math.max(0, this.npcConflictCooldown - dt);
    }
    if (this.escapeClimbTimer > 0) {
      this.escapeClimbTimer = Math.max(0, this.escapeClimbTimer - dt);
    }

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

    // Knocked-out NPCs drop all combat aggro and revive calmly to stand down instead of restarting the fight
    if (mv.wasted) {
      this.clearMovementIntent();
      actor.combat.setAttackModeHeld(false);
      mv.releaseSprint();
      this.aggroTimer = 0;
      this.scaredTimer = 0;
      this.waryTimer = 0;
      this.confrontTimer = 0;
      this.confrontHostileTimer = 0;
      this.shoveAnnoyance = 0;
      this.npcFrictionTimer = 0;
      this.npcFrictionTargetId = null;
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      this.comboFollowupsLeft = 0;
      this.threatActorId = null;
      actor.aiMood = 'CALM';
      actor.aiTargetActorId = null;
      actor.aiStatusLabel = 'KO';
      if (mv.wastedTimer >= 4.0) {
        actor.reviveInPlace();
        this.easeUpTimer = 12.0;
        this.npcConflictCooldown = 16.0;
        this.conservingStamina = false;
        this.attackCooldown = 1.4;
        this.pickRoamPointAwayFrom(mv.pos.x, mv.pos.z, 7.5);
        actor.aiMood = 'CALM';
        actor.aiStatusLabel = 'DONE FIGHTING';
      }
      return;
    }

    const pDx = player.movement.pos.x - mv.pos.x;
    const pDy = player.movement.pos.y - mv.pos.y;
    const pDz = player.movement.pos.z - mv.pos.z;
    const playerDist = Math.hypot(pDx, pDy, pDz);

    // 1. Direct strike received -> ONLY the attacked NPC (and their nearby friends) react
    if (actor.damageReceivedSeq !== this.lastKnownDamageSeq) {
      this.lastKnownDamageSeq = actor.damageReceivedSeq;
      const attacker = this.findActorById(actor.lastAttackerDummyId, allActors) ?? player;
      if (attacker !== actor && !attacker.movement.wasted) {
        this.reactToDirectAttack(attacker, allActors, reputation);
      }
    }

    // 2. Physical shove / bump / slammed door / tackle / ragdoll collision from ANY non-friendly actor
    if (actor.impulseReceivedSeq !== this.lastKnownImpulseSeq) {
      this.lastKnownImpulseSeq = actor.impulseReceivedSeq;
      const shover = this.findLikelyImpulseSource(allActors);
      if (shover) {
        this.reactToShove(shover, allActors, reputation);
      }
    }

    // 2b. Standing shoulder-check / close-quarters bump between non-friendly actors
    this.checkStandingShoulderBumps(allActors, reputation, worldTime);

    // 3. Friend / Group Ally defense: ONLY teammates in the same groupId back up an attacked friend or CJ
    this.checkGroupFriendReaction(allActors, player, reputation, worldTime);

    // 4. Bystander, intimidation & NPC-vs-NPC anger reactions
    this.evaluateEnvironmentalReactions(dt, allActors, reputation, worldTime);

    if (this.aggroTimer > 0) this.aggroTimer = Math.max(0, this.aggroTimer - dt);
    if (this.scaredTimer > 0) this.scaredTimer = Math.max(0, this.scaredTimer - dt);
    if (this.waryTimer > 0) this.waryTimer = Math.max(0, this.waryTimer - dt);

    // Clear combat & ease up when opponent is knocked out or already backed down
    const threatActor = this.findActorById(this.threatActorId, allActors);
    const wasInCombat = this.aggroTimer > 0;
    if (!threatActor || threatActor.movement.wasted || (wasInCombat && threatActor.postKoPeaceTimer > 8.0)) {
      if (wasInCombat && threatActor) {
        this.enterEaseUp(threatActor.movement.pos.x, threatActor.movement.pos.z, 8.5, 'EASING UP');
      } else {
        this.aggroTimer = 0;
        this.confrontTimer = 0;
        this.confrontHostileTimer = 0;
        this.combatElapsedTimer = 0;
        this.noExchangeTimer = 0;
        this.npcFrictionTimer = 0;
        this.npcFrictionTargetId = null;
        if (this.scaredTimer > 1.5) this.scaredTimer = 1.5;
      }
    }

    // Wait out ragdoll / get-up
    if (mv.ragdollState.active) {
      this.clearMovementIntent();
      actor.combat.setAttackModeHeld(false);
      mv.releaseSprint();
      return;
    }

    // Determine active priority state: COMBAT > SCARED > CONFRONTING > WARY > PATROL/IDLE
    const liveThreat = this.findActorById(this.threatActorId, allActors);
    const combatTarget = this.pickCombatTarget(allActors);
    if (combatTarget) {
      actor.aiMood = 'COMBAT';
      actor.aiTargetActorId = combatTarget.id;
      if (!actor.aiStatusLabel || actor.aiStatusLabel === 'WARY' || actor.aiStatusLabel === 'CONFRONTING' || actor.aiStatusLabel === 'BEEFING') {
        actor.aiStatusLabel = actor.timesKnockedOut > 0 && actor.temperament === 'aggressive' ? 'ENRAGED' : 'HOSTILE';
      }
    } else if (this.scaredTimer > 0 && liveThreat) {
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      actor.aiTargetActorId = liveThreat.id;
      if (actor.aiMood !== 'CORNERED') {
        actor.aiMood = 'SCARED';
      }
      if (!actor.aiStatusLabel || actor.aiStatusLabel === 'HOSTILE') {
        actor.aiStatusLabel = 'SCARED';
      }
    } else if (this.confrontHostileTimer > 0 && liveThreat && !liveThreat.movement.wasted) {
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      actor.aiMood = 'CONFRONTING';
      actor.aiTargetActorId = liveThreat.id;
      if (!actor.aiStatusLabel || actor.aiStatusLabel === 'CALM') {
        actor.aiStatusLabel = liveThreat.id === player.id ? 'CONFRONTING' : 'BEEFING';
      }
    } else if (this.waryTimer > 0 && liveThreat && !liveThreat.movement.wasted) {
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      actor.aiMood = 'WARY';
      actor.aiTargetActorId = liveThreat.id;
      if (!actor.aiStatusLabel || actor.aiStatusLabel === 'HOSTILE' || actor.aiStatusLabel === 'CONFRONTING') {
        actor.aiStatusLabel =
          liveThreat.id === player.id && reputation.knockoutsCaused >= 2 ? 'INTIMIDATED' : 'WARY';
      }
    } else {
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      actor.aiMood = 'CALM';
      actor.aiTargetActorId = null;
      actor.aiStatusLabel =
        actor.postKoPeaceTimer > 8.0
          ? 'DONE FIGHTING'
          : this.easeUpTimer > 0
          ? 'EASING UP'
          : '';
    }

    if (mv.activeLadder) {
      this.updateActiveLadderClimb(combatTarget, actor.aiMood === 'SCARED' ? liveThreat : null);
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

    if (combatTarget) {
      this.updateCombatAndPursuit(dt, combatTarget);
    } else if (actor.aiMood === 'SCARED' && liveThreat) {
      this.updateScaredBehavior(dt, liveThreat);
    } else if (actor.aiMood === 'CONFRONTING' && liveThreat) {
      this.updateConfrontBehavior(dt, liveThreat);
    } else if (actor.aiMood === 'WARY' && liveThreat) {
      this.updateWaryBehavior(dt, liveThreat, playerDist);
    } else if (actor.role === 'parkour_npc' && this.easeUpTimer <= 0 && actor.postKoPeaceTimer <= 8.0) {
      this.updateParkourPatrol(dt);
    } else {
      this.updateCalmIdle(dt, player);
    }
  }

  private findActorById(id: string | null, allActors: readonly PedActor[]): PedActor | null {
    if (!id) return null;
    for (let i = 0; i < allActors.length; i++) {
      if (allActors[i].id === id) return allActors[i];
    }
    return null;
  }

  private isFriendlyActor(other: PedActor): boolean {
    if (other === this.actor) return true;
    return Boolean(this.actor.groupId && other.groupId === this.actor.groupId);
  }

  private countNearbyGroupAllies(allActors: readonly PedActor[], maxDist = 14): number {
    let count = 0;
    const selfPos = this.actor.movement.pos;
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (other === this.actor || other.movement.wasted) continue;
      if (other.groupId !== this.actor.groupId) continue;
      const d = other.movement.pos.distanceTo(selfPos);
      if (d <= maxDist) count++;
    }
    return count;
  }

  private computeFearScore(
    threat: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState
  ): number {
    const { actor } = this;
    const hpRatio = THREE.MathUtils.clamp(
      actor.movement.health / Math.max(1, actor.movement.maxHealth),
      0,
      1
    );
    const muscleDiff = (threat.settings.muscle - actor.settings.muscle) / 100;
    const allies = this.countNearbyGroupAllies(allActors, 14);

    let fear = 0.5 - actor.bravery * 0.72;
    fear += muscleDiff * 0.36;
    fear += (1 - hpRatio) * 0.42;
    fear += Math.min(0.42, actor.timesKnockedOut * 0.24);
    if (threat.id === 'player_cj') {
      fear += Math.min(0.32, reputation.knockoutsCaused * 0.14 + reputation.unprovokedHits * 0.04);
    }
    fear -= allies * 0.18;
    return THREE.MathUtils.clamp(fear, 0, 1);
  }

  private enterEaseUp(awayX: number, awayZ: number, duration: number, label: string): void {
    const { actor } = this;
    this.aggroTimer = 0;
    this.confrontTimer = 0;
    this.confrontHostileTimer = 0;
    this.shoveAnnoyance = 0;
    this.npcFrictionTimer = 0;
    this.npcFrictionTargetId = null;
    this.combatElapsedTimer = 0;
    this.noExchangeTimer = 0;
    this.comboFollowupsLeft = 0;
    this.threatActorId = null;
    this.easeUpTimer = Math.max(this.easeUpTimer, duration);
    this.npcConflictCooldown = Math.max(this.npcConflictCooldown, duration + 6.0);
    actor.combat.setAttackModeHeld(false);
    actor.movement.releaseSprint();
    actor.aiMood = 'CALM';
    actor.aiTargetActorId = null;
    actor.aiStatusLabel = label;
    this.pickRoamPointAwayFrom(awayX, awayZ, 6.5);
  }

  private findLikelyImpulseSource(allActors: readonly PedActor[]): PedActor | null {
    const selfPos = this.actor.movement.pos;
    let best: PedActor | null = null;
    let bestDist = 3.15;
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (other === this.actor || other.movement.wasted || this.isFriendlyActor(other)) continue;
      const dist = other.movement.pos.distanceTo(selfPos);
      if (dist >= bestDist) continue;
      const activeBump =
        other.combat.punchTimer > 0 ||
        other.movement.doorBargeTimer > 0 ||
        other.movement.lastResolvedSpeed > 2.25 ||
        other.movement.ragdollState.active;
      if (activeBump) {
        bestDist = dist;
        best = other;
      }
    }
    return best;
  }

  private checkStandingShoulderBumps(
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    worldTime: number
  ): void {
    const { actor } = this;
    const mv = actor.movement;
    if (
      actor.aiMood === 'COMBAT' ||
      this.easeUpTimer > 0 ||
      actor.postKoPeaceTimer > 0 ||
      mv.ragdollState.active ||
      !mv.grounded
    ) {
      return;
    }

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (
        other === actor ||
        this.isFriendlyActor(other) ||
        other.movement.wasted ||
        other.movement.ragdollState.active ||
        other.postKoPeaceTimer > 0
      ) {
        continue;
      }

      const dy = Math.abs(other.movement.pos.y - mv.pos.y);
      if (dy > 1.0) continue;
      const distXZ = Math.hypot(other.movement.pos.x - mv.pos.x, other.movement.pos.z - mv.pos.z);
      if (distXZ > 0.94) continue;
      if (mv.lastResolvedSpeed < 1.35 && other.movement.lastResolvedSpeed < 1.35) continue;

      const nextAllowed = this.bumpCooldownByActor.get(other.id) ?? 0;
      if (worldTime < nextAllowed) continue;
      this.bumpCooldownByActor.set(other.id, worldTime + 1.35);
      this.reactToShove(other, allActors, reputation);
      return;
    }
  }

  private reactToDirectAttack(
    attacker: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState
  ): void {
    if (this.isFriendlyActor(attacker)) return;
    const { actor } = this;

    // If this NPC was already knocked out recently, don't keep fighting — disengage/escape!
    if (actor.postKoPeaceTimer > 0 && actor.timesKnockedOut >= 1) {
      this.aggroTimer = 0;
      this.confrontTimer = 0;
      this.confrontHostileTimer = 0;
      this.threatActorId = attacker.id;
      this.scaredTimer = Math.max(this.scaredTimer, 9.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'DONE FIGHTING';
      actor.aiTargetActorId = attacker.id;
      return;
    }

    this.easeUpTimer = 0;
    this.npcFrictionTimer = 0;
    this.npcFrictionTargetId = null;
    this.threatActorId = attacker.id;
    const fear = this.computeFearScore(attacker, allActors, reputation);
    const hpRatio = actor.movement.health / Math.max(1, actor.movement.maxHealth);

    const shouldFlee =
      actor.temperament === 'timid'
        ? fear > 0.35 || hpRatio < 0.85
        : actor.temperament === 'balanced'
        ? (hpRatio < 0.24 && fear > 0.62) || (actor.timesKnockedOut >= 2 && fear > 0.58)
        : hpRatio < 0.15 && fear > 0.76;

    if (shouldFlee) {
      this.aggroTimer = 0;
      this.scaredTimer = 11.0;
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'FLEEING';
      actor.aiTargetActorId = attacker.id;
    } else {
      this.scaredTimer = 0;
      this.aggroTimer = actor.temperament === 'aggressive' ? 15.0 : 12.5;
      this.guardHoldTimer = 0.68;
      actor.aiMood = 'COMBAT';
      actor.aiStatusLabel =
        actor.timesKnockedOut > 0 && actor.temperament === 'aggressive' ? 'ENRAGED' : 'HOSTILE';
      actor.aiTargetActorId = attacker.id;
    }
  }

  private reactToShove(
    shover: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState
  ): void {
    if (this.isFriendlyActor(shover)) return;
    const { actor } = this;
    if (actor.aiMood === 'COMBAT') return;

    if (actor.postKoPeaceTimer > 0) {
      this.threatActorId = shover.id;
      this.scaredTimer = Math.max(this.scaredTimer, 6.0);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'BACKING OFF';
      return;
    }

    this.shoveAnnoyance += 1.0;
    this.threatActorId = shover.id;
    const fear = this.computeFearScore(shover, allActors, reputation);

    if (actor.temperament === 'timid' || fear > 0.68) {
      this.easeUpTimer = 0;
      this.scaredTimer = Math.max(this.scaredTimer, 7.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'STARTLED';
    } else if (actor.temperament === 'aggressive') {
      if (this.shoveAnnoyance >= 1.55) {
        this.easeUpTimer = 0;
        this.aggroTimer = 12.0;
        this.guardHoldTimer = 0.55;
        actor.aiMood = 'COMBAT';
        actor.aiStatusLabel = 'HOSTILE';
        actor.aiTargetActorId = shover.id;
      } else {
        this.easeUpTimer = 0;
        this.confrontHostileTimer = Math.max(this.confrontHostileTimer, 2.4);
        actor.aiMood = 'CONFRONTING';
        actor.aiStatusLabel = shover.id === 'player_cj' ? 'CONFRONTING' : 'BEEFING';
      }
    } else {
      if (this.shoveAnnoyance >= 2.15) {
        this.easeUpTimer = 0;
        this.aggroTimer = 10.5;
        this.guardHoldTimer = 0.5;
        actor.aiMood = 'COMBAT';
        actor.aiStatusLabel = 'HOSTILE';
        actor.aiTargetActorId = shover.id;
      } else {
        this.waryTimer = Math.max(this.waryTimer, 4.5);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'ANNOYED';
      }
    }
  }

  private engageAllyBackup(target: PedActor, statusLabel: string): void {
    const { actor } = this;
    this.easeUpTimer = 0;
    this.scaredTimer = 0;
    this.waryTimer = 0;
    this.confrontTimer = 0;
    this.confrontHostileTimer = 0;
    this.threatActorId = target.id;
    this.aggroTimer = Math.max(this.aggroTimer, 13.0);
    this.guardHoldTimer = Math.max(
      this.guardHoldTimer,
      THREE.MathUtils.lerp(0.26, 0.65, actor.combatSkill)
    );
    actor.aiMood = 'COMBAT';
    actor.aiStatusLabel = statusLabel;
    actor.aiTargetActorId = target.id;
  }

  private checkGroupFriendReaction(
    allActors: readonly PedActor[],
    player: PedActor,
    reputation: PlayerReputationState,
    worldTime: number
  ): void {
    const { actor } = this;
    if (actor.aiMood === 'COMBAT' || this.easeUpTimer > 0 || actor.postKoPeaceTimer > 0) return;

    const selfPos = actor.movement.pos;
    const nowPerf = performance.now() * 0.001;

    // Grove homies defend CJ and gang up on active enemies whenever CJ gets attacked OR attacks someone
    if (actor.groupId === 'player_grove') {
      const groveBackupRange = 42.0;

      // 1. Any enemy actively targeting CJ or another Grove homie
      for (let i = 0; i < allActors.length; i++) {
        const other = allActors[i];
        if (this.isFriendlyActor(other) || other.movement.wasted || other.postKoPeaceTimer > 0) continue;
        if (other.movement.pos.distanceTo(selfPos) > groveBackupRange) continue;
        const targetingGrove =
          other.aiMood === 'COMBAT' &&
          (other.aiTargetActorId === player.id ||
            (other.aiTargetActorId !== null &&
              this.findActorById(other.aiTargetActorId, allActors)?.groupId === actor.groupId));
        if (targetingGrove) {
          this.engageAllyBackup(other, 'DEFENDING CJ');
          return;
        }
      }

      // 2. CJ was recently struck or knocked by an active enemy
      const playerAttackedRecently =
        nowPerf - player.lastHitTimestamp < 4.5 ||
        worldTime - reputation.lastPlayerAttackedTime < 5.5;
      if (playerAttackedRecently) {
        const attackerId = player.lastAttackerDummyId ?? reputation.lastPlayerAttackerId;
        const attacker = this.findActorById(attackerId, allActors);
        if (
          attacker &&
          !attacker.movement.wasted &&
          attacker.postKoPeaceTimer <= 0 &&
          !this.isFriendlyActor(attacker) &&
          attacker.movement.pos.distanceTo(selfPos) <= groveBackupRange
        ) {
          this.engageAllyBackup(attacker, 'DEFENDING CJ');
          return;
        }
      }

      // 3. CJ is actively fighting or just hit a non-KO'd target
      const cjActivelyFighting =
        player.combat.attackModeActive ||
        player.combat.punchTimer > 0 ||
        worldTime - reputation.lastPlayerTargetTime < 3.6;
      if (cjActivelyFighting) {
        const targetId = reputation.lastPlayerTargetId ?? reputation.lastVictimId;
        const target = this.findActorById(targetId, allActors);
        if (
          target &&
          !target.movement.wasted &&
          target.postKoPeaceTimer <= 0 &&
          !this.isFriendlyActor(target) &&
          target.movement.pos.distanceTo(selfPos) <= groveBackupRange
        ) {
          this.engageAllyBackup(target, 'BACKING CJ UP');
          return;
        }
      }

      if (player.combat.punchTimer > 0 && player.combat.lockedTargetDummy) {
        const lockedTarget = this.findActorById(player.combat.lockedTargetDummy.id, allActors);
        if (
          lockedTarget &&
          !lockedTarget.movement.wasted &&
          lockedTarget.postKoPeaceTimer <= 0 &&
          !this.isFriendlyActor(lockedTarget) &&
          lockedTarget.movement.pos.distanceTo(selfPos) <= groveBackupRange
        ) {
          this.engageAllyBackup(lockedTarget, 'BACKING CJ UP');
          return;
        }
      }
    }

    const allyBackupRange =
      actor.groupId === 'player_grove' || actor.groupId === 'ballas_crew' ? 38.0 : 22.0;

    for (let i = 0; i < allActors.length; i++) {
      const friend = allActors[i];
      if (friend === actor || friend.groupId !== actor.groupId) continue;
      if (friend.movement.wasted || friend.postKoPeaceTimer > 0) continue;

      const friendDist = friend.movement.pos.distanceTo(selfPos);
      if (friendDist > allyBackupRange) continue;

      const friendHitRecently =
        nowPerf - friend.lastHitTimestamp < 4.5 &&
        friend.lastAttackerDummyId !== null;
      const friendInCombat = friend.aiMood === 'COMBAT' && friend.aiTargetActorId !== null;

      if (friendInCombat || friendHitRecently) {
        const targetId = friend.aiTargetActorId ?? friend.lastAttackerDummyId;
        const attacker = this.findActorById(targetId, allActors);
        if (
          !attacker ||
          attacker.movement.wasted ||
          attacker.postKoPeaceTimer > 0 ||
          this.isFriendlyActor(attacker)
        ) {
          continue;
        }

        this.threatActorId = attacker.id;
        if (actor.temperament === 'timid') {
          this.scaredTimer = Math.max(this.scaredTimer, 9.5);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = 'SCARED';
        } else {
          this.engageAllyBackup(
            attacker,
            friend.id === player.id ? 'DEFENDING CJ' : 'GANGING UP'
          );
        }
        return;
      }
    }
  }

  private evaluateEnvironmentalReactions(
    dt: number,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    worldTime: number
  ): void {
    const { actor } = this;
    if (actor.aiMood === 'COMBAT' || this.easeUpTimer > 0 || actor.postKoPeaceTimer > 0) {
      this.confrontTimer = 0;
      this.npcFrictionTimer = 0;
      return;
    }

    const mv = actor.movement;

    // 1. Witnessing a nearby fight (from CJ OR another NPC)
    const fightNearby =
      worldTime - reputation.lastViolenceTime < 5.5 &&
      mv.pos.distanceTo(reputation.lastViolencePos) < 13.5 &&
      reputation.lastVictimId !== actor.id &&
      reputation.lastVictimGroupId !== actor.groupId;

    if (fightNearby) {
      const attacker = this.findActorById(reputation.lastAttackerId, allActors);
      if (attacker && !attacker.movement.wasted && attacker.postKoPeaceTimer <= 0 && !this.isFriendlyActor(attacker)) {
        this.threatActorId = attacker.id;
        if (actor.temperament === 'timid') {
          this.scaredTimer = Math.max(this.scaredTimer, 8.5);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = 'FLEEING';
        } else if (actor.temperament === 'balanced' && actor.role !== 'parkour_npc') {
          this.waryTimer = Math.max(this.waryTimer, 6.0);
          actor.aiStatusLabel =
            attacker.id === 'player_cj' && reputation.knockoutsCaused >= 2 ? 'INTIMIDATED' : 'WARY';
        }
      }
    }

    // 2. Scan nearest provocative non-friendly actor (player OR another NPC)
    let bestProvoker: PedActor | null = null;
    let bestProvokerDist = 7.5;
    let bestScore = -Infinity;

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (
        other === actor ||
        this.isFriendlyActor(other) ||
        other.movement.wasted ||
        other.postKoPeaceTimer > 0
      ) {
        continue;
      }

      const d = other.movement.pos.distanceTo(mv.pos);
      if (d > 7.5) continue;

      const guardingAtMe =
        d < 5.8 &&
        (other.combat.attackModeActive || other.combat.punchTimer > 0) &&
        this.isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.45);
      const chargingAtMe =
        d < 6.2 &&
        other.movement.lastResolvedSpeed > 4.6 &&
        this.isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.65);
      const activeHostile = other.aiMood === 'COMBAT' && d < 4.5;
      const beefingWithMe =
        other.aiMood === 'CONFRONTING' && other.aiTargetActorId === actor.id && d < 3.6;

      let score = 7.5 - d;
      if (guardingAtMe) score += 5.0;
      if (chargingAtMe) score += 3.5;
      if (activeHostile) score += 4.5;
      if (beefingWithMe) score += 4.0;
      if (other.id !== 'player_cj' && actor.groupId !== other.groupId) {
        const isRivalGang =
          (actor.groupId === 'player_grove' && other.groupId === 'ballas_crew') ||
          (actor.groupId === 'ballas_crew' && other.groupId === 'player_grove');
        if (isRivalGang && d < 3.6) score += 2.2;
      }

      if (score > bestScore) {
        bestScore = score;
        bestProvoker = other;
        bestProvokerDist = d;
      }
    }

    if (!bestProvoker) {
      this.confrontTimer = Math.max(0, this.confrontTimer - dt * 1.4);
      this.npcFrictionTimer = Math.max(0, this.npcFrictionTimer - dt * 1.2);
      if (this.confrontHostileTimer > 0) {
        this.confrontHostileTimer = Math.max(0, this.confrontHostileTimer - dt);
      }
      return;
    }

    const otherGuardingAtMe =
      bestProvokerDist < 5.8 &&
      (bestProvoker.combat.attackModeActive || bestProvoker.combat.punchTimer > 0) &&
      this.isActorFacingPoint(bestProvoker, mv.pos.x, mv.pos.z, 0.45);

    const otherChargingAtMe =
      bestProvokerDist < 6.2 &&
      bestProvoker.movement.lastResolvedSpeed > 4.6 &&
      this.isActorFacingPoint(bestProvoker, mv.pos.x, mv.pos.z, 0.65);

    const muscleDiff = (bestProvoker.settings.muscle - actor.settings.muscle) / 100;
    const fear = this.computeFearScore(bestProvoker, allActors, reputation);

    if (actor.temperament === 'timid') {
      const intimidatingAura =
        (bestProvokerDist < 7.2 &&
          (muscleDiff > 0.28 || (bestProvoker.id === 'player_cj' && reputation.knockoutsCaused >= 1)) &&
          bestProvoker.combat.attackModeActive) ||
        (bestProvokerDist < 4.5 && otherGuardingAtMe) ||
        (bestProvokerDist < 5.4 && otherChargingAtMe) ||
        (bestProvokerDist < 3.4 && bestProvoker.aiMood === 'COMBAT');

      if (
        intimidatingAura ||
        (bestProvoker.id === 'player_cj' && bestProvokerDist < 4.2 && fear > 0.65 && reputation.unprovokedHits >= 2)
      ) {
        this.threatActorId = bestProvoker.id;
        this.scaredTimer = Math.max(this.scaredTimer, 7.5);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = muscleDiff > 0.25 ? 'INTIMIDATED' : 'SCARED';
      }
    } else if (actor.temperament === 'balanced') {
      const npcBeefingAtMe =
        bestProvoker.id !== 'player_cj' &&
        this.npcConflictCooldown <= 0 &&
        bestProvoker.aiMood === 'CONFRONTING' &&
        bestProvoker.aiTargetActorId === actor.id &&
        bestProvokerDist < 2.9;

      if (npcBeefingAtMe && actor.bravery >= 0.62) {
        this.threatActorId = bestProvoker.id;
        this.confrontHostileTimer = Math.max(this.confrontHostileTimer, 1.4);
        actor.aiStatusLabel = 'BEEFING';
        this.npcFrictionTimer =
          this.npcFrictionTargetId === bestProvoker.id ? this.npcFrictionTimer + dt : dt;
        this.npcFrictionTargetId = bestProvoker.id;
        if (this.npcFrictionTimer >= 2.4) {
          this.aggroTimer = 11.0;
          this.guardHoldTimer = 0.55;
          this.npcFrictionTimer = 0;
          this.confrontHostileTimer = 0;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'HOSTILE';
          actor.aiTargetActorId = bestProvoker.id;
        }
      } else if (
        bestProvokerDist < 6.0 &&
        (otherGuardingAtMe ||
          bestProvoker.aiMood === 'COMBAT' ||
          (bestProvoker.id === 'player_cj' && reputation.knockoutsCaused >= 2))
      ) {
        this.threatActorId = bestProvoker.id;
        this.waryTimer = Math.max(this.waryTimer, 3.8);
        if (bestProvokerDist < 2.1 && otherGuardingAtMe && fear > 0.58) {
          this.scaredTimer = Math.max(this.scaredTimer, 5.5);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = 'INTIMIDATED';
        }
      }
    } else if (actor.temperament === 'aggressive') {
      const pressingFace = bestProvokerDist < 2.35 && otherGuardingAtMe;
      const isRivalGang =
        (actor.groupId === 'player_grove' && bestProvoker.groupId === 'ballas_crew') ||
        (actor.groupId === 'ballas_crew' && bestProvoker.groupId === 'player_grove');
      const npcFrictionClose =
        bestProvoker.id !== 'player_cj' &&
        this.npcConflictCooldown <= 0 &&
        bestProvoker.temperament !== 'timid' &&
        ((isRivalGang && bestProvokerDist < 3.4) ||
          (bestProvoker.aiMood === 'CONFRONTING' && bestProvoker.aiTargetActorId === actor.id && bestProvokerDist < 3.3) ||
          bestProvokerDist < 2.25);

      if (pressingFace) {
        this.threatActorId = bestProvoker.id;
        this.confrontTimer += dt;
        this.confrontHostileTimer = 1.6;
        actor.aiStatusLabel = bestProvoker.id === 'player_cj' ? 'CONFRONTING' : 'BEEFING';
        if (this.confrontTimer >= 2.0) {
          this.aggroTimer = 12.0;
          this.guardHoldTimer = 0.6;
          this.confrontTimer = 0;
          this.confrontHostileTimer = 0;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'HOSTILE';
          actor.aiTargetActorId = bestProvoker.id;
        }
      } else if (npcFrictionClose) {
        this.threatActorId = bestProvoker.id;
        if (this.npcFrictionTargetId !== bestProvoker.id) {
          this.npcFrictionTargetId = bestProvoker.id;
          this.npcFrictionTimer = 0;
        }
        const escalateRate =
          bestProvoker.aiMood === 'CONFRONTING' || isRivalGang ? 1.35 : 0.9;
        this.npcFrictionTimer += dt * escalateRate;
        if (this.npcFrictionTimer >= 0.85) {
          this.confrontHostileTimer = 1.6;
          actor.aiStatusLabel = 'BEEFING';
        }
        if (this.npcFrictionTimer >= 2.55) {
          this.aggroTimer = 12.0;
          this.guardHoldTimer = 0.6;
          this.npcFrictionTimer = 0;
          this.confrontTimer = 0;
          this.confrontHostileTimer = 0;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'HOSTILE';
          actor.aiTargetActorId = bestProvoker.id;
        }
      } else {
        this.confrontTimer = Math.max(0, this.confrontTimer - dt * 1.4);
        this.npcFrictionTimer = Math.max(0, this.npcFrictionTimer - dt * 1.1);
        if (this.confrontHostileTimer > 0) {
          this.confrontHostileTimer = Math.max(0, this.confrontHostileTimer - dt);
        }
      }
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

  private pickCombatTarget(allActors: readonly PedActor[]): PedActor | null {
    if (this.aggroTimer <= 0 || !this.threatActorId) return null;
    const candidate = this.findActorById(this.threatActorId, allActors);
    if (!candidate || candidate.movement.wasted || this.isFriendlyActor(candidate)) return null;

    const selfPos = this.actor.movement.pos;
    const dist = candidate.movement.pos.distanceTo(selfPos);
    const maxRange =
      this.actor.groupId === 'player_grove' || this.actor.groupId === 'ballas_crew'
        ? 42
        : this.actor.temperament === 'aggressive'
        ? 26
        : 20;
    return dist < maxRange ? candidate : null;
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

    const skill = actor.combatSkill;
    mv.queueJump(false);
    this.rollCooldown =
      THREE.MathUtils.lerp(3.1, 1.05, skill) +
      Math.random() * THREE.MathUtils.lerp(1.1, 0.45, skill);
    this.counterWindowTimer = skill >= 0.34 ? THREE.MathUtils.lerp(0.28, 0.85, skill) : 0;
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

  private updateActiveLadderClimb(combatTarget: PedActor | null, fleeFrom: PedActor | null): void {
    const mv = this.actor.movement;
    const ladder = mv.activeLadder;
    if (!ladder) return;

    this.actor.combat.setAttackModeHeld(false);
    this.actor.intent.moveX = 0;
    this.actor.intent.walkHeld = false;
    this.actor.intent.refYaw = ladder.facingYaw;
    this.actor.intent.aimYaw = ladder.facingYaw;

    let wantUp = true;
    if (combatTarget) {
      wantUp = combatTarget.movement.pos.y >= mv.pos.y - 1.2;
    } else if (fleeFrom) {
      wantUp = fleeFrom.movement.pos.y <= mv.pos.y + 1.0;
    } else if (this.activeLadderGoalDir) {
      wantUp = this.activeLadderGoalDir === 'up';
    }

    this.actor.intent.moveZ = wantUp ? 1 : -1;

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
    if (pos.y <= 1.2) return false;
    this.physics.getFloorHeightUnder(
      pos.x + dirX * probeDist,
      pos.z + dirZ * probeDist,
      pos.y,
      0.5,
      this.floorProbeOut,
      this.actor.dummy
    );
    return this.floorProbeOut.y < pos.y - 1.45;
  }

  /**
   * Routes NPCs cleanly through swinging door openings by aligning onto the doorway center
   * before pushing through, preventing corner/jamb snagging.
   */
  private resolveDoorPortalWaypoint(
    pos: THREE.Vector3,
    goalX: number,
    goalZ: number
  ): { active: boolean; x: number; z: number; insideDoorway: boolean } {
    this.doorNavOut.active = false;
    this.doorNavOut.x = goalX;
    this.doorNavOut.z = goalZ;
    this.doorNavOut.insideDoorway = false;

    const doors = this.physics.world.doors;
    for (let i = 0; i < doors.length; i++) {
      const door = doors[i];
      if (pos.y < door.baseY - 0.5 || pos.y > door.baseY + door.height + 0.2) continue;

      const midX = door.hingeX + door.closedDirX * (door.width * 0.58);
      const midZ = door.hingeZ + door.closedDirZ * (door.width * 0.58);
      const dnX = door.closedDirZ;
      const dnZ = -door.closedDirX;

      const npcRelX = pos.x - midX;
      const npcRelZ = pos.z - midZ;
      const sNpc = npcRelX * dnX + npcRelZ * dnZ;
      const latNpc = npcRelX * door.closedDirX + npcRelZ * door.closedDirZ;

      const goalRelX = goalX - midX;
      const goalRelZ = goalZ - midZ;
      const sGoal = goalRelX * dnX + goalRelZ * dnZ;

      const crossesPlane = (sNpc > 0.10 && sGoal < -0.10) || (sNpc < -0.10 && sGoal > 0.10);
      const distToMid = Math.hypot(npcRelX, npcRelZ);
      if (!crossesPlane && distToMid > 1.35) continue;
      if (distToMid > 7.5) continue;

      // Interpolate lateral coordinate along door plane at crossing
      const denom = sNpc - sGoal;
      const tCross = Math.abs(denom) > 1e-4 ? THREE.MathUtils.clamp(sNpc / denom, 0, 1) : 0.5;
      const crossX = pos.x + (goalX - pos.x) * tCross;
      const crossZ = pos.z + (goalZ - pos.z) * tCross;
      const latCross = (crossX - midX) * door.closedDirX + (crossZ - midZ) * door.closedDirZ;
      if (Math.abs(latCross) > door.width * 0.95 + 1.15 && distToMid > 1.45) continue;

      const side = sNpc >= 0 ? 1 : -1;
      if (Math.abs(sNpc) > 0.30 && Math.abs(latNpc) > 0.20) {
        // Line up cleanly in front of door center before stepping through so posts never snag
        this.doorNavOut.active = true;
        this.doorNavOut.x = midX + dnX * side * 0.85;
        this.doorNavOut.z = midZ + dnZ * side * 0.85;
        this.doorNavOut.insideDoorway = false;
        return this.doorNavOut;
      }

      if (Math.abs(sNpc) <= 0.95 && Math.abs(sGoal) > 0.20) {
        // Drive cleanly through the doorway center onto the opposite threshold at jog speed
        this.doorNavOut.active = true;
        this.doorNavOut.x = midX - dnX * side * 1.12;
        this.doorNavOut.z = midZ - dnZ * side * 1.12;
        this.doorNavOut.insideDoorway = true;
        return this.doorNavOut;
      }
    }

    return this.doorNavOut;
  }

  private steerToward(
    targetX: number,
    targetZ: number,
    wantSprint: boolean,
    allowClimbJump: boolean,
    dt: number,
    forceWalk = false,
    preferClimbOver = false
  ): void {
    const mv = this.actor.movement;
    const portal = this.resolveDoorPortalWaypoint(mv.pos, targetX, targetZ);
    const navX = portal.active ? portal.x : targetX;
    const navZ = portal.active ? portal.z : targetZ;
    const effectiveForceWalk = forceWalk && !portal.insideDoorway;

    const dx = navX - mv.pos.x;
    const dz = navZ - mv.pos.z;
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
    const centerHitValid = centerHit.hit && !(portal.insideDoorway && centerHit.dist > 0.36);
    const centerDist = centerHit.dist;
    const centerRelTop = centerHit.maxBoxY - mv.pos.y;
    const centerRelBot = centerHit.minBoxY - mv.pos.y;
    const centerClimbableStep =
      centerHitValid &&
      allowClimbJump &&
      centerHit.climbable &&
      centerRelBot <= 0.85 &&
      centerRelTop >= 0.34 &&
      centerRelTop <= 2.12 &&
      !this.physics.isPointBlockedByCollider(
        mv.pos.x + goalX * (centerDist + 0.48),
        centerHit.maxBoxY + 0.95,
        mv.pos.z + goalZ * (centerDist + 0.48),
        0.14
      );

    let edgeAhead = mv.grounded && this.isCliffAhead(mv.pos, goalX, goalZ, Math.min(1.05, dist));
    const fwdDotGoal =
      Math.sin(mv.currentRotation) * goalX + Math.cos(mv.currentRotation) * goalZ;

    // Stuck recovery: flip wall detour side cleanly or vault/climb reachable ledges
    this.stuckCheckTimer += dt;
    if (this.stuckCheckTimer >= 1.0) {
      const moved = Math.hypot(
        mv.pos.x - this.stuckCheckPos.x,
        mv.pos.z - this.stuckCheckPos.z
      );
      this.stuckCheckPos.copy(mv.pos);
      this.stuckCheckTimer = 0;
      if (moved < 0.26 && mv.grounded && mv.climbTimer <= 0) {
        this.steerBiasSign = this.steerBiasSign === 1 ? -1 : 1;
        this.steerBiasTimer = 1.8;
        if (centerClimbableStep && centerDist < 0.95 && fwdDotGoal > 0.55 && this.jumpCooldown <= 0) {
          this.jumpCooldown = 0.70;
          mv.queueJump(false);
        }
      }
    }

    let obstacleCloseSlowdown = false;
    const commitClimbApproach =
      centerClimbableStep &&
      !edgeAhead &&
      !portal.active &&
      (preferClimbOver ? centerDist <= 2.1 : centerDist <= 0.92);

    if (commitClimbApproach) {
      const triggerRange = wantSprint ? 1.05 : 0.78;
      if (
        centerDist <= triggerRange &&
        fwdDotGoal > 0.65 &&
        this.jumpCooldown <= 0 &&
        mv.grounded &&
        (mv.stamina >= 15 || centerDist <= 0.85)
      ) {
        this.jumpCooldown = 0.68;
        mv.queueJump(false);
      }
    } else if (centerHitValid || edgeAhead) {
      obstacleCloseSlowdown = centerHitValid && centerDist < 1.35;

      if (this.steerBiasTimer <= 0 && centerHitValid) {
        this.steerBiasTimer = 1.45;
        const dotTan = goalX * -centerHit.nz + goalZ * centerHit.nx;
        this.steerBiasSign = dotTan >= 0 ? 1 : -1;
      }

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
          mv.grounded && this.isCliffAhead(mv.pos, wx, wz, Math.min(1.05, clearance)) ? 3.8 : 0;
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
        dirX = -centerHit.nz * this.steerBiasSign;
        dirZ = centerHit.nx * this.steerBiasSign;
      }
    }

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
      const fwdDotDir = Math.sin(mv.currentRotation) * dirX + Math.cos(mv.currentRotation) * dirZ;
      const canJumpStep =
        allowClimbJump &&
        !portal.active &&
        !edgeAhead &&
        fwdDotDir > 0.62 &&
        relBot <= 0.85 &&
        relTop >= 0.36 &&
        relTop <= 2.08 &&
        !this.physics.isPointBlockedByCollider(
          mv.pos.x + dirX * 0.58,
          block.maxBoxY + 0.95,
          mv.pos.z + dirZ * 0.58,
          0.14
        );
      if (canJumpStep && this.jumpCooldown <= 0 && mv.grounded) {
        this.jumpCooldown = 0.68;
        mv.queueJump(false);
      } else if (!(canJumpStep && (commitClimbApproach || mv.jumpLaunchPending))) {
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

    const canSprintNow =
      wantSprint &&
      !effectiveForceWalk &&
      !portal.active &&
      !edgeAhead &&
      !obstacleCloseSlowdown &&
      !this.conservingStamina &&
      mv.stamina >= 76 &&
      mv.exhaustedTimer <= 0 &&
      mv.pos.y < 3.5;

    const shouldWalk =
      effectiveForceWalk ||
      edgeAhead ||
      (this.conservingStamina && mv.stamina < 48);

    const desiredYaw = Math.atan2(this.smoothSteerDirX, this.smoothSteerDirZ);
    this.actor.intent.refYaw = desiredYaw;
    this.actor.intent.moveX = 0;
    this.actor.intent.moveZ =
      edgeAhead && dist > 1.2 ? 0.45 : obstacleCloseSlowdown ? 0.82 : portal.insideDoorway ? 0.95 : 1;
    this.actor.intent.walkHeld = shouldWalk;
    this.actor.intent.sprintHeld = canSprintNow;
    this.updateAimToward(navX, mv.pos.y + 1.4, navZ);

    if (canSprintNow && !mv.crouching) {
      mv.pressSprint(false, false);
    } else {
      mv.releaseSprint();
    }
  }

  private findBestEscapeRoute(threat: PedActor, awayX: number, awayZ: number): void {
    const mv = this.actor.movement;
    this.escapeClimbLadderIndex = -1;

    // 1. If close to a watchtower ladder on an escape path, climb up to safety
    const ladders = this.physics.world.ladders;
    if (ladders && mv.pos.y < 3.0) {
      let bestLIdx = -1;
      let bestLScore = -Infinity;
      for (let i = 0; i < ladders.length; i++) {
        const l = ladders[i];
        const lDx = l.rungX - mv.pos.x;
        const lDz = l.rungZ - mv.pos.z;
        const lDist = Math.hypot(lDx, lDz);
        if (lDist > 7.5) continue;
        const tDist = Math.hypot(l.rungX - threat.movement.pos.x, l.rungZ - threat.movement.pos.z);
        if (tDist + 1.2 < lDist) continue;
        const dotAway = (lDx / Math.max(0.5, lDist)) * awayX + (lDz / Math.max(0.5, lDist)) * awayZ;
        const score = (dotAway + 0.6) * 2.0 - lDist * 0.25;
        if (score > bestLScore) {
          bestLScore = score;
          bestLIdx = i;
        }
      }
      if (bestLIdx >= 0) {
        this.escapeClimbLadderIndex = bestLIdx;
        this.escapeClimbTimer = 3.2;
        return;
      }
    }

    // 2. Scan nearby climbable fences, low brick walls, and stepped crates to vault/climb away
    let bestScore = -Infinity;
    let bestGoalX = 0;
    let bestGoalZ = 0;

    const colliders = this.physics.world.colliders;
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i];
      if (!box.climbable || box.isStairStep) continue;
      if (box.minY >= mv.pos.y + 0.84 && box.maxY - box.minY <= 0.78) continue;

      const relTop = box.maxY - mv.pos.y;
      if (relTop < 0.42 || relTop > 2.08) continue;

      const cx = THREE.MathUtils.clamp(mv.pos.x, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(mv.pos.z, box.minZ, box.maxZ);
      const toBoxX = cx - mv.pos.x;
      const toBoxZ = cz - mv.pos.z;
      const boxDist = Math.hypot(toBoxX, toBoxZ);
      if (boxDist < 0.25 || boxDist > 8.5) continue;

      const dirX = toBoxX / boxDist;
      const dirZ = toBoxZ / boxDist;
      const awayDot = dirX * awayX + dirZ * awayZ;
      if (awayDot < -0.15) continue;

      if (this.isNearSweeperHazard(cx, cz, 2.2)) continue;
      if (!this.physics.hasOverheadClearance(cx, box.maxY, cz, PHYSICS_CONSTANTS.STAND_HEIGHT)) {
        continue;
      }

      const spanX = box.maxX - box.minX;
      const spanZ = box.maxZ - box.minZ;
      const isThinBarrier = Math.min(spanX, spanZ) <= 0.62;
      const score =
        awayDot * 3.0 +
        (isThinBarrier ? 1.8 : 1.1) +
        THREE.MathUtils.clamp(relTop, 0.4, 1.8) * 0.7 -
        boxDist * 0.32;

      if (score > bestScore) {
        bestScore = score;
        if (isThinBarrier) {
          // Aim past thin wall/fence so steerToward vaults straight over onto the far side
          bestGoalX = THREE.MathUtils.clamp(cx + dirX * 1.45, -34, 34);
          bestGoalZ = THREE.MathUtils.clamp(cz + dirZ * 1.45, -34, 34);
        } else {
          // Aim onto elevated crate/platform
          bestGoalX = THREE.MathUtils.clamp((box.minX + box.maxX) * 0.5, -34, 34);
          bestGoalZ = THREE.MathUtils.clamp((box.minZ + box.maxZ) * 0.5, -34, 34);
        }
      }
    }

    if (bestScore > -Infinity) {
      this.escapeClimbPointX = bestGoalX;
      this.escapeClimbPointZ = bestGoalZ;
      this.escapeClimbTimer = 2.6;
    }
  }

  private updateScaredBehavior(dt: number, threat: PedActor): void {
    const { actor } = this;
    const mv = actor.movement;
    const awayX = mv.pos.x - threat.movement.pos.x;
    const awayZ = mv.pos.z - threat.movement.pos.z;
    const dist = Math.hypot(awayX, awayZ);

    // Safe if far away or safely perched high above ground-bound threat
    if (dist > 16.5 || (mv.pos.y - threat.movement.pos.y > 4.2 && dist > 4.5)) {
      actor.combat.setAttackModeHeld(false);
      mv.releaseSprint();
      this.clearMovementIntent();
      this.escapeClimbTimer = 0;
      this.escapeClimbLadderIndex = -1;
      actor.aiStatusLabel = 'HIDING';
      return;
    }

    const nx = dist > 1e-4 ? awayX / dist : Math.sin(mv.currentRotation);
    const nz = dist > 1e-4 ? awayZ / dist : Math.cos(mv.currentRotation);

    if (this.escapeClimbTimer <= 0) {
      this.findBestEscapeRoute(threat, nx, nz);
    }

    // Use watchtower ladder to climb to high safety if selected
    if (this.escapeClimbTimer > 0 && this.escapeClimbLadderIndex >= 0) {
      const ladder = this.physics.world.ladders?.[this.escapeClimbLadderIndex];
      if (ladder && mv.pos.y < ladder.topY - 1.2) {
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'CLIMBING AWAY';
        this.tryMountLadderNear(ladder, 'up', dt);
        return;
      }
      this.escapeClimbLadderIndex = -1;
      this.escapeClimbTimer = 0;
    }

    // Check if retreat directly behind is blocked
    const backBlocked = this.physics.probePathObstacle(
      mv.pos,
      nx,
      nz,
      1.15,
      PHYSICS_CONSTANTS.STAND_HEIGHT,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      this.pathHitOut,
      0.05
    );

    if (backBlocked.hit && backBlocked.dist < 0.85 && dist < 3.0) {
      const relTop = backBlocked.maxBoxY - mv.pos.y;
      if (backBlocked.climbable && relTop >= 0.34 && relTop <= 2.12) {
        // Climb/vault straight over the fence or crate blocking escape instead of getting cornered
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'VAULTING AWAY';
        actor.combat.setAttackModeHeld(false);
        const vaultX = THREE.MathUtils.clamp(mv.pos.x + nx * 2.4, -34, 34);
        const vaultZ = THREE.MathUtils.clamp(mv.pos.z + nz * 2.4, -34, 34);
        this.steerToward(vaultX, vaultZ, true, true, dt, false, true);
        return;
      }

      // Check angled open escape lanes before giving up and entering CORNERED
      let altX = 0;
      let altZ = 0;
      let altClear = 0;
      const altAngles = [0.85, -0.85, 1.45, -1.45, 2.05, -2.05];
      for (let i = 0; i < altAngles.length; i++) {
        const c = Math.cos(altAngles[i]);
        const s = Math.sin(altAngles[i]);
        const tx = nx * c - nz * s;
        const tz = nx * s + nz * c;
        const probe = this.physics.probePathObstacle(
          mv.pos,
          tx,
          tz,
          2.2,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          this.pathHitOut,
          0.05
        );
        const clr = probe.hit ? probe.dist : 2.2;
        if (clr > altClear) {
          altClear = clr;
          altX = tx;
          altZ = tz;
        }
      }

      if (altClear >= 1.35) {
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'FLEEING';
        actor.combat.setAttackModeHeld(false);
        const escX = THREE.MathUtils.clamp(mv.pos.x + altX * 7.5, -34, 34);
        const escZ = THREE.MathUtils.clamp(mv.pos.z + altZ * 7.5, -34, 34);
        this.steerToward(escX, escZ, true, true, dt, false, true);
        return;
      }

      // Truly cornered: face threat defensively and slip laterally
      actor.aiMood = 'CORNERED';
      actor.aiStatusLabel = 'CORNERED';
      mv.releaseSprint();
      actor.combat.setAttackModeHeld(true);
      const threatYaw = Math.atan2(
        threat.movement.pos.x - mv.pos.x,
        threat.movement.pos.z - mv.pos.z
      );
      actor.intent.refYaw = threatYaw;
      actor.intent.aimYaw = threatYaw;
      actor.intent.walkHeld = false;
      actor.intent.moveZ = -0.25;
      actor.intent.moveX = this.strafeSign * 0.85;
      this.updateAimToward(threat.movement.pos.x, threat.movement.pos.y + 1.3, threat.movement.pos.z);

      if (
        actor.temperament === 'balanced' &&
        dist < 1.65 &&
        this.attackCooldown <= 0 &&
        mv.stamina >= 40 &&
        actor.combat.punchTimer <= 0.02
      ) {
        actor.combat.handleKickAttackPressed(actor.createCombatContext());
        this.attackCooldown = 1.6;
      }
      return;
    }

    actor.aiMood = 'SCARED';
    actor.combat.setAttackModeHeld(false);

    if (this.escapeClimbTimer > 0 && this.escapeClimbLadderIndex < 0) {
      const toClimbDist = Math.hypot(
        this.escapeClimbPointX - mv.pos.x,
        this.escapeClimbPointZ - mv.pos.z
      );
      if (toClimbDist < 0.72) {
        this.escapeClimbTimer = 0;
      } else {
        actor.aiStatusLabel = 'CLIMBING AWAY';
        this.steerToward(
          this.escapeClimbPointX,
          this.escapeClimbPointZ,
          true,
          true,
          dt,
          false,
          true
        );
        return;
      }
    }

    if (
      dist < 5.0 &&
      mv.lastResolvedSpeed > 3.2 &&
      Math.random() < dt * 0.9 &&
      this.tryTriggerParkourDiveRoll(nx, nz)
    ) {
      actor.aiStatusLabel = 'DIVING AWAY';
      return;
    }

    actor.aiStatusLabel = 'FLEEING';
    const runTargetX = THREE.MathUtils.clamp(mv.pos.x + nx * 9.5, -34, 34);
    const runTargetZ = THREE.MathUtils.clamp(mv.pos.z + nz * 9.5, -34, 34);
    this.steerToward(runTargetX, runTargetZ, dist < 14.0, true, dt, false, true);
  }

  private updateConfrontBehavior(dt: number, threat: PedActor): void {
    const { actor } = this;
    const mv = actor.movement;
    mv.releaseSprint();
    this.clearMovementIntent();

    const dx = threat.movement.pos.x - mv.pos.x;
    const dz = threat.movement.pos.z - mv.pos.z;
    const threatDist = Math.hypot(dx, threat.movement.pos.y - mv.pos.y, dz);
    if (threatDist > 1e-3) {
      const targetYaw = Math.atan2(dx, dz);
      const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
      mv.currentRotation += diff * Math.min(1, dt * 8.0);
      actor.intent.refYaw = mv.currentRotation;
      this.updateAimToward(
        threat.movement.pos.x,
        threat.movement.pos.y + 1.35,
        threat.movement.pos.z
      );
    }

    actor.combat.setAttackModeHeld(true);
    if (threatDist < 1.35) {
      actor.intent.walkHeld = true;
      actor.intent.moveZ = -0.35;
      actor.intent.moveX = this.strafeSign * 0.25;
    }
  }

  private updateWaryBehavior(dt: number, threat: PedActor, playerDist: number): void {
    const { actor } = this;
    const mv = actor.movement;
    mv.releaseSprint();

    const dx = threat.movement.pos.x - mv.pos.x;
    const dz = threat.movement.pos.z - mv.pos.z;
    const distXZ = Math.hypot(dx, dz);

    if (distXZ < 4.5 && distXZ > 1e-3) {
      const targetYaw = Math.atan2(dx, dz);
      const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
      mv.currentRotation += diff * Math.min(1, dt * 6.0);
      actor.intent.refYaw = mv.currentRotation;
      this.updateAimToward(
        threat.movement.pos.x,
        threat.movement.pos.y + 1.35,
        threat.movement.pos.z
      );

      // Step back slowly if threat steps too close while wary (checking cliff & obstacle safety)
      if (distXZ < 2.75) {
        const backX = -dx / distXZ;
        const backZ = -dz / distXZ;
        const cliff = mv.grounded && this.isCliffAhead(mv.pos, backX, backZ, 0.9);
        const wall = this.physics.probePathObstacle(
          mv.pos,
          backX,
          backZ,
          0.75,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          this.pathHitOut,
          0.04
        );
        actor.combat.setAttackModeHeld(threat.combat.attackModeActive);
        actor.intent.walkHeld = true;
        actor.intent.moveZ = cliff || (wall.hit && wall.dist < 0.55) ? 0 : -0.75;
        actor.intent.moveX = this.strafeSign * 0.28;
        return;
      }
    }

    actor.combat.setAttackModeHeld(false);
    this.clearMovementIntent();
    if (playerDist > 12 && actor.role === 'parkour_npc') {
      this.updateParkourPatrol(dt);
    }
  }

  private isNearSweeperHazard(x: number, z: number, margin = 2.8): boolean {
    const sweepers = this.physics.world.sweepers;
    if (!sweepers) return false;
    for (let i = 0; i < sweepers.length; i++) {
      const sw = sweepers[i];
      const maxR = sw.armLength + margin;
      const dx = x - sw.x;
      const dz = z - sw.z;
      if (dx * dx + dz * dz < maxR * maxR) return true;
    }
    return false;
  }

  private pickRoamPointAwayFrom(awayX: number, awayZ: number, minAwayDist: number): void {
    const mv = this.actor.movement;
    const isGang =
      this.actor.groupId === 'player_grove' || this.actor.groupId === 'ballas_crew';
    const minX = isGang ? -19 : -22;
    const maxX = isGang ? 20 : 22;
    const minZ = isGang ? -10 : -12;
    const maxZ = isGang ? 9.5 : 11;

    let bestX = this.actor.spawnPos.x;
    let bestZ = this.actor.spawnPos.z;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < 12; attempt++) {
      const tx = THREE.MathUtils.clamp(minX + Math.random() * (maxX - minX), -24, 24);
      const tz = THREE.MathUtils.clamp(minZ + Math.random() * (maxZ - minZ), -13, 12);
      if (this.isNearSweeperHazard(tx, tz, 2.2)) continue;
      if (this.physics.isPointBlockedByCollider(tx, 0.6, tz, 0.55)) continue;
      const awayDist = Math.hypot(tx - awayX, tz - awayZ);
      const moveDist = Math.hypot(tx - mv.pos.x, tz - mv.pos.z);
      if (moveDist < 3.0) continue;
      const score = awayDist + (awayDist >= minAwayDist ? 4.0 : 0) - Math.abs(moveDist - 7.5) * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestX = tx;
        bestZ = tz;
      }
    }

    this.roamTargetX = bestX;
    this.roamTargetZ = bestZ;
    this.wanderTimer = 6.5 + Math.random() * 3.5;
    this.roamPauseTimer = 0;
    this.roamInitialized = true;
  }

  private pickSafeRoamPoint(): void {
    const mv = this.actor.movement;
    const isGang =
      this.actor.groupId === 'player_grove' || this.actor.groupId === 'ballas_crew';
    const minX = isGang ? -19 : this.actor.spawnPos.x - 8;
    const maxX = isGang ? 20 : this.actor.spawnPos.x + 8;
    const minZ = isGang ? -10 : this.actor.spawnPos.z - 8;
    const maxZ = isGang ? 9.5 : this.actor.spawnPos.z + 8;

    for (let attempt = 0; attempt < 10; attempt++) {
      const tx = THREE.MathUtils.clamp(
        minX + Math.random() * (maxX - minX),
        -24,
        24
      );
      const tz = THREE.MathUtils.clamp(
        minZ + Math.random() * (maxZ - minZ),
        -13,
        12
      );
      if (Math.hypot(tx - mv.pos.x, tz - mv.pos.z) < 3.2) continue;
      if (this.isNearSweeperHazard(tx, tz, 2.2)) continue;
      if (this.physics.isPointBlockedByCollider(tx, 0.6, tz, 0.55)) continue;
      this.roamTargetX = tx;
      this.roamTargetZ = tz;
      this.wanderTimer = 5.5 + Math.random() * 4.5;
      this.roamInitialized = true;
      return;
    }

    this.roamTargetX = this.actor.spawnPos.x;
    this.roamTargetZ = this.actor.spawnPos.z;
    this.wanderTimer = 4.0;
    this.roamInitialized = true;
  }

  private updateCalmIdle(dt: number, _player: PedActor): void {
    const mv = this.actor.movement;
    mv.releaseSprint();
    this.actor.combat.setAttackModeHeld(false);

    if (!this.roamInitialized) {
      this.pickSafeRoamPoint();
    }

    if (this.roamPauseTimer > 0) {
      this.roamPauseTimer = Math.max(0, this.roamPauseTimer - dt);
      this.clearMovementIntent();
      return;
    }

    this.wanderTimer -= dt;
    const toTargetDist = Math.hypot(this.roamTargetX - mv.pos.x, this.roamTargetZ - mv.pos.z);

    if (toTargetDist < 1.1 || this.wanderTimer <= 0) {
      this.roamPauseTimer = 0.8 + Math.random() * 1.9;
      this.pickSafeRoamPoint();
      this.clearMovementIntent();
      return;
    }

    this.steerToward(this.roamTargetX, this.roamTargetZ, false, false, dt, true);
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

    this.combatElapsedTimer += dt;
    if (actor.combat.punchTimer > 0 || target.combat.punchTimer > 0 || distXZ < 2.15) {
      this.noExchangeTimer = 0;
    } else {
      this.noExchangeTimer += dt;
    }

    // Ease up naturally if opponent flees far, stalls out, gets exhausted/badly hurt, or brawl runs long
    const selfHpRatio = mv.health / Math.max(1, mv.maxHealth);
    const targetHpRatio = tMv.health / Math.max(1, tMv.maxHealth);
    const opponentFleeing =
      (target.aiMood === 'SCARED' || target.aiMood === 'CORNERED') && distXZ > 5.4;
    const stalemate = this.noExchangeTimer >= 5.2 && distXZ > 2.65;
    const decidedOrTired =
      this.combatElapsedTimer >= 12.5 &&
      (actor.temperament !== 'aggressive' ||
        selfHpRatio < 0.36 ||
        targetHpRatio < 0.25 ||
        mv.exhaustedTimer > 0 ||
        tMv.exhaustedTimer > 0);
    const prolongedBrawl = this.combatElapsedTimer >= 18.5;

    if (opponentFleeing || stalemate || decidedOrTired || prolongedBrawl) {
      this.enterEaseUp(tMv.pos.x, tMv.pos.z, 9.0, 'EASING UP');
      return;
    }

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

    // 2. Respect downed/ragdolled opponent: wait cleanly without walking off ledges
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

      const fwdX = Math.sin(targetYaw);
      const fwdZ = Math.cos(targetYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const worldFootX = fwdX * footZ + rightX * footX;
      const worldFootZ = fwdZ * footZ + rightZ * footX;
      const wfLen = Math.hypot(worldFootX, worldFootZ);
      if (wfLen > 0.05) {
        const wnx = worldFootX / wfLen;
        const wnz = worldFootZ / wfLen;
        const cliff = mv.grounded && this.isCliffAhead(mv.pos, wnx, wnz, 0.9);
        const footHit = this.physics.probePathObstacle(
          mv.pos,
          wnx,
          wnz,
          0.75,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          this.pathHitOut,
          0.04
        );
        if (cliff || (footHit.hit && footHit.dist < 0.52)) {
          this.strafeSign = this.strafeSign === 1 ? -1 : 1;
          footZ = Math.max(0, footZ);
          footX = cliff ? 0 : this.strafeSign * 0.35;
        }
      }
      actor.intent.moveZ = footZ;
      actor.intent.moveX = footX;
      return;
    }

    const skill = actor.combatSkill;

    // 3. Read incoming strikes at mid/close range -> dodge roll or guard based on combatSkill
    const incomingStrike =
      target.combat.punchTimer > 0 &&
      target.combat.getPunchProgress() < 0.58 &&
      distXZ < 2.85 &&
      this.isActorFacingPoint(target, mv.pos.x, mv.pos.z, 0.25);

    if (incomingStrike && this.lastReactedPlayerStrikeId !== target.combat.combatStrikeId) {
      this.lastReactedPlayerStrikeId = target.combat.combatStrikeId;
      const heavy = isHeavyStrike(target.combat.punchType);
      const rollChance = heavy
        ? THREE.MathUtils.lerp(0.10, 0.66, skill)
        : THREE.MathUtils.lerp(0.05, 0.42, skill);
      const minRollStamina = heavy ? 34 : 70;

      if (mv.stamina >= minRollStamina && Math.random() < rollChance) {
        const fwdX = Math.sin(targetYaw);
        const fwdZ = Math.cos(targetYaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const sideSign = Math.random() < 0.5 ? 1 : -1;

        const rolled =
          this.tryTriggerCombatRoll(rightX * sideSign, rightZ * sideSign, targetYaw, minRollStamina) ||
          this.tryTriggerCombatRoll(-rightX * sideSign, -rightZ * sideSign, targetYaw, minRollStamina) ||
          this.tryTriggerCombatRoll(-fwdX, -fwdZ, targetYaw, minRollStamina);

        if (rolled) {
          return;
        }
      }

      this.guardHoldTimer = heavy
        ? THREE.MathUtils.lerp(0.22, 0.72, skill)
        : THREE.MathUtils.lerp(0.16, 0.54, skill);
      this.counterWindowTimer = skill >= 0.32 ? THREE.MathUtils.lerp(0.24, 0.82, skill) : 0;
    }

    // 4. Chase target when outside close melee range (with skilled flank/closing roll)
    if (distXZ > 2.55) {
      if (
        skill >= 0.45 &&
        distXZ <= 3.35 &&
        !this.conservingStamina &&
        mv.stamina >= 120 &&
        this.rollCooldown <= 0 &&
        Math.random() < THREE.MathUtils.lerp(0.01, 0.08, skill)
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
      this.steerToward(tMv.pos.x, tMv.pos.z, distXZ > 4.2, true, dt);
      return;
    }

    // 5. Close-quarters melee engagement & stamina management
    mv.releaseSprint();
    actor.intent.refYaw = targetYaw;
    actor.intent.aimYaw = targetYaw;

    const recoveringStamina = mv.exhaustedTimer > 0 || mv.stamina < 44;
    const lowStaminaThreshold = THREE.MathUtils.lerp(68, 118, skill);
    const lowStaminaMode = this.conservingStamina || mv.stamina < lowStaminaThreshold;

    const guardEngageDist = THREE.MathUtils.lerp(1.75, 2.55, skill);
    const shouldHoldGuard =
      distXZ < guardEngageDist ||
      this.guardHoldTimer > 0 ||
      (incomingStrike && skill >= 0.28) ||
      recoveringStamina;
    actor.combat.setAttackModeHeld(shouldHoldGuard);

    // Tactical footwork with smooth deadband + slight per-actor spacing spread so groups surround cleanly
    const idSeed = actor.id.charCodeAt(actor.id.length - 1);
    const spacingBias = ((idSeed % 3) - 1) * 0.14;
    const desiredDist = recoveringStamina ? 2.25 : 1.24 + spacingBias;
    actor.intent.walkHeld = recoveringStamina;

    let moveZ = 0;
    let moveX = this.strafeSign * (recoveringStamina ? 0.30 : THREE.MathUtils.lerp(0.28, 0.56, skill));
    if (distXZ > desiredDist + 0.26) {
      moveZ = recoveringStamina ? 0.45 : 0.85;
      moveX = this.strafeSign * 0.32;
    } else if (distXZ < desiredDist - 0.30) {
      moveZ = -0.68;
      moveX = this.strafeSign * 0.50;
    }

    const cFwdX = Math.sin(targetYaw);
    const cFwdZ = Math.cos(targetYaw);
    const cRightX = -cFwdZ;
    const cRightZ = cFwdX;
    const worldStrafeX = cFwdX * moveZ + cRightX * moveX;
    const worldStrafeZ = cFwdZ * moveZ + cRightZ * moveX;
    const wsLen = Math.hypot(worldStrafeX, worldStrafeZ);
    if (wsLen > 0.05) {
      const wnx = worldStrafeX / wsLen;
      const wnz = worldStrafeZ / wsLen;
      const cliff = mv.grounded && this.isCliffAhead(mv.pos, wnx, wnz, 0.85);
      const footHit = this.physics.probePathObstacle(
        mv.pos,
        wnx,
        wnz,
        0.75,
        PHYSICS_CONSTANTS.STAND_HEIGHT,
        PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
        this.pathHitOut,
        0.04
      );
      if (cliff || (footHit.hit && footHit.dist < 0.50)) {
        this.strafeSign = this.strafeSign === 1 ? -1 : 1;
        this.strafeFlipTimer = 1.4;
        moveZ = moveZ < 0 ? 0.15 : moveZ;
        moveX = cliff ? 0 : this.strafeSign * 0.55;
      }
    }

    actor.intent.moveZ = moveZ;
    actor.intent.moveX = moveX;

    if (
      skill >= 0.38 &&
      !incomingStrike &&
      !recoveringStamina &&
      !lowStaminaMode &&
      mv.stamina >= 135 &&
      this.rollCooldown <= 0 &&
      distXZ > 1.75 &&
      distXZ <= 2.45 &&
      actor.combat.punchTimer <= 0 &&
      Math.random() < dt * THREE.MathUtils.lerp(0.12, 0.72, skill)
    ) {
      if (this.tryTriggerCombatRoll(cRightX * this.strafeSign, cRightZ * this.strafeSign, targetYaw, 125)) {
        return;
      }
    }

    if (recoveringStamina) {
      this.comboFollowupsLeft = 0;
      return;
    }
    if (mv.hitStaggerTimer > 0.05 || (incomingStrike && this.guardHoldTimer > 0.08)) {
      return;
    }

    const canCounter =
      skill >= 0.32 && this.counterWindowTimer > 0 && target.combat.punchTimer <= 0.08;
    const canStrikeNow =
      (this.attackCooldown <= 0 || canCounter) &&
      distXZ <= 1.78 &&
      mv.grounded &&
      mv.landHardTimer <= 0 &&
      mv.hitStaggerTimer <= 0.02 &&
      mv.stamina >= 30 &&
      actor.combat.punchTimer <= 0.02;

    if (canStrikeNow) {
      const cCtx = actor.createCombatContext();
      this.counterWindowTimer = 0;

      const canUseKick = !lowStaminaMode && mv.stamina >= 92;
      const kickMidChance = THREE.MathUtils.lerp(0.10, 0.42, skill);
      const kickGuardBreakChance = THREE.MathUtils.lerp(0.05, 0.36, skill);
      const useKick =
        canUseKick &&
        ((distXZ > 1.15 && Math.random() < kickMidChance) ||
          (target.combat.attackModeActive && Math.random() < kickGuardBreakChance));

      if (useKick) {
        actor.combat.handleKickAttackPressed(cCtx);
        this.comboFollowupsLeft = 0;
        this.attackCooldown = THREE.MathUtils.lerp(1.32, 0.72, skill) + Math.random() * 0.42;
      } else {
        actor.combat.handlePrimaryAttackPressed(cCtx);
        const baseCd = THREE.MathUtils.lerp(1.06, 0.40, skill);
        const jitterCd = THREE.MathUtils.lerp(0.58, 0.24, skill);
        if (lowStaminaMode) {
          this.comboFollowupsLeft = 0;
          this.attackCooldown = baseCd * 1.15 + Math.random() * jitterCd;
        } else if (this.comboFollowupsLeft > 0) {
          this.comboFollowupsLeft--;
          this.attackCooldown = THREE.MathUtils.lerp(0.36, 0.19, skill) + Math.random() * 0.10;
        } else {
          const comboChance = skill < 0.32 ? 0.12 : THREE.MathUtils.lerp(0.28, 0.84, skill);
          this.comboFollowupsLeft =
            mv.stamina >= 110 && Math.random() < comboChance
              ? skill >= 0.78 && Math.random() < 0.55
                ? 2
                : 1
              : 0;
          this.attackCooldown =
            this.comboFollowupsLeft > 0
              ? THREE.MathUtils.lerp(0.34, 0.21, skill)
              : baseCd + Math.random() * jitterCd;
        }
      }
    }
  }
}
