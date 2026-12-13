import * as THREE from 'three';
import { PathObstacleHit, PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { isLegStrikeType, LadderVolume, PunchStrikeType, SurfaceType } from '../types';
import { PedActor } from './pedActor';
import { PlayerReputationState } from './types';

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
  private unreachableTimer = 0;
  private targetReevalTimer = 0;
  private npcFrictionTimer = 0;
  private npcFrictionTargetId: string | null = null;
  private npcConflictCooldown = 8.0;
  private readonly bumpCooldownByActor = new Map<string, number>();
  private readonly disengagedTargetUntil = new Map<string, number>();
  private threatActorId: string | null = null;

  private lastKnownDamageSeq = 0;
  private lastKnownImpulseSeq = 0;
  private lastKnownKnockdownSeq = 0;
  private lastReactedPlayerStrikeId = 0;

  private attackCooldown = 0.6;
  private guardHoldTimer = 0;
  private rollCooldown = 0;
  private counterWindowTimer = 0;
  private strafeSign: 1 | -1 = 1;
  private strafeFlipTimer = 1.6;
  private comboFollowupsLeft = 0;
  private conservingStamina = false;

  private jumpCooldown = 0;
  private diveCooldown = 0;
  private crouchHoldTimer = 0;
  private crouchCooldown = 0;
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
  private readonly crouchPathHitOut: PathObstacleHit = {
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
    this.lastKnownKnockdownSeq = actor.lastKnockdownSeq;
    this.stuckCheckPos.copy(actor.movement.pos);
    this.npcConflictCooldown = 8.0 + Math.random() * 8.0;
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
    this.unreachableTimer = 0;
    this.targetReevalTimer = 0;
    this.npcFrictionTimer = 0;
    this.npcFrictionTargetId = null;
    this.npcConflictCooldown = 8.0 + Math.random() * 8.0;
    this.bumpCooldownByActor.clear();
    this.disengagedTargetUntil.clear();
    this.threatActorId = null;
    this.lastKnownDamageSeq = this.actor.damageReceivedSeq;
    this.lastKnownImpulseSeq = this.actor.impulseReceivedSeq;
    this.lastKnownKnockdownSeq = this.actor.lastKnockdownSeq;
    this.lastReactedPlayerStrikeId = 0;
    this.attackCooldown = 0.55;
    this.guardHoldTimer = 0;
    this.rollCooldown = 0;
    this.counterWindowTimer = 0;
    this.comboFollowupsLeft = 0;
    this.conservingStamina = false;
    this.jumpCooldown = 0;
    this.diveCooldown = 0;
    this.crouchHoldTimer = 0;
    this.crouchCooldown = 0;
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
    this.actor.movement.setCrouchWanted(false);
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
    if (this.crouchHoldTimer > 0) this.crouchHoldTimer = Math.max(0, this.crouchHoldTimer - dt);
    if (this.crouchCooldown > 0) this.crouchCooldown = Math.max(0, this.crouchCooldown - dt);
    if (this.ladderMountCooldown > 0) {
      this.ladderMountCooldown = Math.max(0, this.ladderMountCooldown - dt);
    }
    if (this.steerBiasTimer > 0) this.steerBiasTimer = Math.max(0, this.steerBiasTimer - dt);
    if (this.shoveAnnoyance > 0) this.shoveAnnoyance = Math.max(0, this.shoveAnnoyance - dt * 0.42);
    if (this.easeUpTimer > 0) this.easeUpTimer = Math.max(0, this.easeUpTimer - dt);
    if (this.npcConflictCooldown > 0) {
      this.npcConflictCooldown = Math.max(0, this.npcConflictCooldown - dt);
    }
    if (this.escapeClimbTimer > 0) {
      this.escapeClimbTimer = Math.max(0, this.escapeClimbTimer - dt);
    }
    if (this.targetReevalTimer > 0) {
      this.targetReevalTimer = Math.max(0, this.targetReevalTimer - dt);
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
      mv.setCrouchWanted(false);
      this.crouchHoldTimer = 0;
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
      this.unreachableTimer = 0;
      this.comboFollowupsLeft = 0;
      this.threatActorId = null;
      actor.aiMood = 'CALM';
      actor.aiTargetActorId = null;
      actor.aiStatusLabel = 'KO';
      if (mv.wastedTimer >= 4.0) {
        actor.reviveInPlace();
        this.easeUpTimer = 14.0;
        this.npcConflictCooldown = 20.0;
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
      const wasKnocked = actor.lastKnockdownSeq !== this.lastKnownKnockdownSeq;
      if (wasKnocked) {
        this.lastKnownKnockdownSeq = actor.lastKnockdownSeq;
      }
      const attacker = this.findActorById(actor.lastAttackerDummyId, allActors) ?? player;
      if (attacker !== actor && !attacker.movement.wasted) {
        this.disengagedTargetUntil.delete(attacker.id);
        this.reactToDirectAttack(attacker, allActors, reputation, wasKnocked);
      }
    }

    // 2. Physical shove / tackle / jump-on / ragdoll collision from ANY non-friendly actor
    if (actor.impulseReceivedSeq !== this.lastKnownImpulseSeq) {
      this.lastKnownImpulseSeq = actor.impulseReceivedSeq;
      const wasKnocked =
        actor.lastKnockdownSeq !== this.lastKnownKnockdownSeq || actor.lastImpulseKnocked;
      if (wasKnocked) {
        this.lastKnownKnockdownSeq = actor.lastKnockdownSeq;
      }
      const shover =
        this.findActorById(actor.lastAttackerDummyId, allActors) ??
        this.findLikelyImpulseSource(allActors, wasKnocked);
      if (shover && shover !== actor && !shover.movement.wasted) {
        if (wasKnocked) {
          this.disengagedTargetUntil.delete(shover.id);
          this.reactToRagdoll(shover, allActors, reputation);
        } else if (actor.lastImpulseStrength >= 1.25) {
          const toMeX = mv.pos.x - shover.movement.pos.x;
          const toMeZ = mv.pos.z - shover.movement.pos.z;
          const sDist = Math.hypot(toMeX, toMeZ);
          const sNx = sDist > 1e-3 ? toMeX / sDist : 0;
          const sNz = sDist > 1e-3 ? toMeZ / sDist : 0;
          const shoverIntoMe = shover.movement.vel.x * sNx + shover.movement.vel.z * sNz;
          const meIntoShover = -(mv.vel.x * sNx + mv.vel.z * sNz);
          const shoverAggressive =
            shover.combat.punchTimer > 0 ||
            shover.movement.doorBargeTimer > 0 ||
            !shover.movement.grounded ||
            shover.movement.landHardTimer > 0 ||
            shover.movement.ragdollState.active;
          if (shoverAggressive || (shoverIntoMe >= 1.85 && shoverIntoMe > meIntoShover + 0.45)) {
            this.reactToShove(shover, allActors, reputation, actor.lastImpulseStrength);
          }
        }
      }
    } else if (actor.lastKnockdownSeq !== this.lastKnownKnockdownSeq) {
      this.lastKnownKnockdownSeq = actor.lastKnockdownSeq;
      const causer =
        this.findActorById(actor.lastAttackerDummyId, allActors) ??
        this.findLikelyImpulseSource(allActors, true);
      if (causer && causer !== actor && !causer.movement.wasted) {
        this.disengagedTargetUntil.delete(causer.id);
        this.reactToRagdoll(causer, allActors, reputation);
      }
    }

    // 2b. High-speed collision shoulder-check between non-friendly actors
    this.checkStandingShoulderBumps(allActors, reputation, worldTime);

    // 3. Friend / Group Ally defense & target spreading
    this.checkGroupFriendReaction(allActors, player, reputation, worldTime);

    // 4. Bystander, intimidation & NPC-vs-NPC anger reactions
    this.evaluateEnvironmentalReactions(dt, allActors, reputation, worldTime);

    if (this.aggroTimer > 0) this.aggroTimer = Math.max(0, this.aggroTimer - dt);
    if (this.scaredTimer > 0) {
      let scaredDecay = dt;
      if (this.threatActorId) {
        const threatCheck = this.findActorById(this.threatActorId, allActors);
        if (threatCheck && !threatCheck.movement.wasted) {
          const tDist = threatCheck.movement.pos.distanceTo(mv.pos);
          const threatChasing =
            threatCheck.aiTargetActorId === actor.id ||
            (tDist < 9.0 &&
              (threatCheck.combat.attackModeActive ||
                threatCheck.combat.punchTimer > 0 ||
                (threatCheck.movement.lastResolvedSpeed > 3.6 &&
                  this.isActorFacingPoint(threatCheck, mv.pos.x, mv.pos.z, 0.72))));
          if (tDist > 10.5 && !threatChasing) {
            scaredDecay = dt * 2.1;
          }
        }
      }
      this.scaredTimer = Math.max(0, this.scaredTimer - scaredDecay);
    }
    if (this.waryTimer > 0) this.waryTimer = Math.max(0, this.waryTimer - dt);

    // Clear combat & ease up when opponent is knocked out or already backed down
    const threatActor = this.findActorById(this.threatActorId, allActors);
    const wasInCombat = this.aggroTimer > 0;
    if (!threatActor || threatActor.movement.wasted || (wasInCombat && threatActor.postKoPeaceTimer > 8.0)) {
      if (wasInCombat && threatActor) {
        this.enterEaseUp(threatActor.movement.pos.x, threatActor.movement.pos.z, 9.0, 'EASING UP');
      } else {
        this.aggroTimer = 0;
        this.confrontTimer = 0;
        this.confrontHostileTimer = 0;
        this.combatElapsedTimer = 0;
        this.noExchangeTimer = 0;
        this.unreachableTimer = 0;
        this.npcFrictionTimer = 0;
        this.npcFrictionTargetId = null;
        if (this.scaredTimer > 1.5) this.scaredTimer = 1.5;
      }
    }

    // Periodically rebalance target onto an unengaged hostile enemy so teammates don't all pile on 1 guy
    if (this.aggroTimer > 0 && this.targetReevalTimer <= 0 && threatActor) {
      this.targetReevalTimer = 0.85;
      this.maybeRebalanceCombatTarget(threatActor, allActors, player, reputation, worldTime);
    }

    // Wait out ragdoll / get-up
    if (mv.ragdollState.active) {
      this.clearMovementIntent();
      actor.combat.setAttackModeHeld(false);
      mv.setCrouchWanted(false);
      this.crouchHoldTimer = 0;
      mv.releaseSprint();
      return;
    }

    // Determine active priority state: COMBAT > SCARED > CONFRONTING > WARY > PATROL/IDLE
    const liveThreat = this.findActorById(this.threatActorId, allActors);
    const combatTarget = this.pickCombatTarget(allActors);
    if (combatTarget) {
      actor.aiMood = 'COMBAT';
      actor.aiTargetActorId = combatTarget.id;
      if (
        !actor.aiStatusLabel ||
        actor.aiStatusLabel === 'WARY' ||
        actor.aiStatusLabel === 'CONFRONTING' ||
        actor.aiStatusLabel === 'BEEFING'
      ) {
        actor.aiStatusLabel =
          actor.timesKnockedOut > 0 && actor.temperament === 'aggressive' ? 'ENRAGED' : 'HOSTILE';
      }
    } else if (this.scaredTimer > 0 && liveThreat) {
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      this.unreachableTimer = 0;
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
      this.unreachableTimer = 0;
      actor.aiMood = 'CONFRONTING';
      actor.aiTargetActorId = liveThreat.id;
      if (!actor.aiStatusLabel || actor.aiStatusLabel === 'CALM') {
        actor.aiStatusLabel = liveThreat.id === player.id ? 'CONFRONTING' : 'BEEFING';
      }
    } else if (this.waryTimer > 0 && liveThreat && !liveThreat.movement.wasted) {
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      this.unreachableTimer = 0;
      actor.aiMood = 'WARY';
      actor.aiTargetActorId = liveThreat.id;
      if (
        !actor.aiStatusLabel ||
        actor.aiStatusLabel === 'HOSTILE' ||
        actor.aiStatusLabel === 'CONFRONTING'
      ) {
        actor.aiStatusLabel =
          liveThreat.id === player.id && reputation.knockoutsCaused >= 2 ? 'INTIMIDATED' : 'WARY';
      }
    } else {
      this.combatElapsedTimer = 0;
      this.noExchangeTimer = 0;
      this.unreachableTimer = 0;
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
      this.updateCombatAndPursuit(dt, combatTarget, allActors, player, worldTime);
    } else if (actor.aiMood === 'SCARED' && liveThreat) {
      this.updateScaredBehavior(dt, liveThreat);
    } else if (actor.aiMood === 'CONFRONTING' && liveThreat) {
      this.updateConfrontBehavior(dt, liveThreat);
    } else if (actor.aiMood === 'WARY' && liveThreat) {
      this.updateWaryBehavior(dt, liveThreat, playerDist);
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

  private isTargetDisengaged(targetId: string, worldTime: number): boolean {
    const until = this.disengagedTargetUntil.get(targetId);
    return until !== undefined && worldTime < until;
  }

  private enterEaseUp(
    awayX: number,
    awayZ: number,
    duration: number,
    label: string,
    disengagedTargetId?: string,
    worldTime?: number
  ): void {
    const { actor } = this;
    if (disengagedTargetId && worldTime !== undefined) {
      this.disengagedTargetUntil.set(disengagedTargetId, worldTime + 18.0);
    }
    this.aggroTimer = 0;
    this.confrontTimer = 0;
    this.confrontHostileTimer = 0;
    this.shoveAnnoyance = 0;
    this.npcFrictionTimer = 0;
    this.npcFrictionTargetId = null;
    this.combatElapsedTimer = 0;
    this.noExchangeTimer = 0;
    this.unreachableTimer = 0;
    this.comboFollowupsLeft = 0;
    this.threatActorId = null;
    this.easeUpTimer = Math.max(this.easeUpTimer, duration);
    this.npcConflictCooldown = Math.max(this.npcConflictCooldown, duration + 10.0);
    actor.combat.setAttackModeHeld(false);
    actor.movement.releaseSprint();
    actor.aiMood = 'CALM';
    actor.aiTargetActorId = null;
    actor.aiStatusLabel = label;
    this.pickRoamPointAwayFrom(awayX, awayZ, 7.0);
  }

  private findLikelyImpulseSource(
    allActors: readonly PedActor[],
    isRagdoll = false
  ): PedActor | null {
    const selfPos = this.actor.movement.pos;
    const impX = this.actor.lastImpulseDirX;
    const impZ = this.actor.lastImpulseDirZ;
    const impLen = Math.hypot(impX, impZ);
    let best: PedActor | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (other === this.actor || other.movement.wasted || this.isFriendlyActor(other)) continue;
      if (Math.abs(other.movement.pos.y - selfPos.y) > 2.0) continue;
      const dx = selfPos.x - other.movement.pos.x;
      const dz = selfPos.z - other.movement.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist >= 3.25) continue;

      const nx = dist > 1e-3 ? dx / dist : 0;
      const nz = dist > 1e-3 ? dz / dist : 0;
      const otherIntoMe = other.movement.vel.x * nx + other.movement.vel.z * nz;
      const meIntoOther = -(this.actor.movement.vel.x * nx + this.actor.movement.vel.z * nz);
      const aggressiveMotion =
        other.combat.punchTimer > 0 ||
        other.movement.doorBargeTimer > 0 ||
        !other.movement.grounded ||
        other.movement.landHardTimer > 0 ||
        other.movement.ragdollState.active;
      const activeCharge = otherIntoMe >= 1.85 && otherIntoMe > meIntoOther + 0.4;

      if (!aggressiveMotion && !activeCharge && !(isRagdoll && dist < 1.95 && otherIntoMe >= 0.8)) {
        continue;
      }

      const align =
        impLen > 1e-3 && dist > 1e-3
          ? nx * (impX / impLen) + nz * (impZ / impLen)
          : 0;
      const score = (3.3 - dist) + align * 1.4 + (aggressiveMotion || activeCharge ? 1.4 : 0);
      if (score > bestScore) {
        bestScore = score;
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
      const dx = mv.pos.x - other.movement.pos.x;
      const dz = mv.pos.z - other.movement.pos.z;
      const distXZ = Math.hypot(dx, dz);
      if (distXZ > 0.78) continue;

      const otherSpd = other.movement.lastResolvedSpeed;
      const otherBarging = other.movement.doorBargeTimer > 0;
      const invDist = distXZ > 1e-3 ? 1 / distXZ : 0;
      const nDx = dx * invDist;
      const nDz = dz * invDist;
      const otherIntoSpeed = other.movement.vel.x * nDx + other.movement.vel.z * nDz;
      const myIntoSpeed = -(mv.vel.x * nDx + mv.vel.z * nDz);
      if (!otherBarging) {
        if (otherSpd < 3.85 || otherIntoSpeed < 2.85) continue;
        if (myIntoSpeed > 0.65 || otherIntoSpeed <= myIntoSpeed + 0.85) continue;
      }

      const nextAllowed = this.bumpCooldownByActor.get(other.id) ?? 0;
      if (worldTime < nextAllowed) continue;
      this.bumpCooldownByActor.set(other.id, worldTime + 2.2);
      this.reactToShove(other, allActors, reputation, Math.max(1.8, otherSpd * 0.55));
      return;
    }
  }

  private reactToDirectAttack(
    attacker: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    wasKnockedDown = false
  ): void {
    if (this.isFriendlyActor(attacker)) return;
    const { actor } = this;

    // If this NPC was already knocked out recently, don't keep fighting — disengage/escape!
    if (actor.postKoPeaceTimer > 0 && actor.timesKnockedOut >= 1) {
      this.aggroTimer = 0;
      this.confrontTimer = 0;
      this.confrontHostileTimer = 0;
      this.threatActorId = attacker.id;
      this.scaredTimer = Math.max(this.scaredTimer, 10.0);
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
        ? fear > 0.36 ||
          hpRatio < 0.72 ||
          wasKnockedDown ||
          (actor.bravery < 0.25 ? true : Math.random() > 0.28)
        : actor.temperament === 'balanced'
        ? (hpRatio < 0.26 && fear > 0.60) ||
          (actor.timesKnockedOut >= 2 && fear > 0.56) ||
          (wasKnockedDown && fear > 0.66 && hpRatio < 0.42)
        : hpRatio < 0.16 && fear > 0.78;

    if (shouldFlee) {
      this.aggroTimer = 0;
      this.scaredTimer = 10.5;
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = wasKnockedDown ? 'PANICKED' : 'FLEEING';
      actor.aiTargetActorId = attacker.id;
    } else {
      this.scaredTimer = 0;
      this.aggroTimer = actor.temperament === 'aggressive' ? 14.5 : 12.0;
      this.guardHoldTimer = 0.68;
      actor.aiMood = 'COMBAT';
      actor.aiStatusLabel =
        actor.role === 'civilian_npc' || wasKnockedDown
          ? 'MAD'
          : actor.timesKnockedOut > 0 && actor.temperament === 'aggressive'
          ? 'ENRAGED'
          : 'HOSTILE';
      actor.aiTargetActorId = attacker.id;
    }
  }

  private reactToRagdoll(
    causer: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState
  ): void {
    if (this.isFriendlyActor(causer)) return;
    const { actor } = this;

    if (actor.postKoPeaceTimer > 0 && actor.timesKnockedOut >= 1) {
      this.aggroTimer = 0;
      this.confrontTimer = 0;
      this.confrontHostileTimer = 0;
      this.threatActorId = causer.id;
      this.scaredTimer = Math.max(this.scaredTimer, 10.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'DONE FIGHTING';
      actor.aiTargetActorId = causer.id;
      return;
    }

    this.easeUpTimer = 0;
    this.npcFrictionTimer = 0;
    this.npcFrictionTargetId = null;
    this.threatActorId = causer.id;
    const fear = this.computeFearScore(causer, allActors, reputation);
    const hpRatio = actor.movement.health / Math.max(1, actor.movement.maxHealth);

    const shouldFlee =
      actor.temperament === 'timid'
        ? !(actor.timesKnockedOut === 0 && hpRatio > 0.72 && fear < 0.44 && Math.random() < 0.25)
        : actor.temperament === 'balanced'
        ? fear > 0.66 || hpRatio < 0.30 || actor.timesKnockedOut >= 1
        : hpRatio < 0.20 && fear > 0.78;

    if (shouldFlee) {
      this.aggroTimer = 0;
      this.confrontTimer = 0;
      this.confrontHostileTimer = 0;
      this.scaredTimer = Math.max(this.scaredTimer, 10.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = actor.temperament === 'timid' ? 'PANICKED' : 'FLEEING';
      actor.aiTargetActorId = causer.id;
    } else {
      this.scaredTimer = 0;
      this.confrontTimer = 0;
      this.confrontHostileTimer = 0;
      this.aggroTimer = Math.max(this.aggroTimer, actor.temperament === 'aggressive' ? 14.0 : 12.0);
      this.guardHoldTimer = 0.65;
      actor.aiMood = 'COMBAT';
      actor.aiStatusLabel = actor.temperament === 'aggressive' && actor.role !== 'civilian_npc' ? 'ENRAGED' : 'MAD';
      actor.aiTargetActorId = causer.id;
    }
  }

  private reactToShove(
    shover: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    strength = 2.0
  ): void {
    if (this.isFriendlyActor(shover)) return;
    const { actor } = this;
    if (actor.aiMood === 'COMBAT') return;

    if (actor.postKoPeaceTimer > 0) {
      this.threatActorId = shover.id;
      this.scaredTimer = Math.max(this.scaredTimer, 5.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'BACKING OFF';
      return;
    }

    const annoyanceGain = strength >= 2.6 ? 1.0 : 0.6;
    this.shoveAnnoyance += annoyanceGain;
    this.threatActorId = shover.id;
    const fear = this.computeFearScore(shover, allActors, reputation);

    if (actor.temperament === 'timid' || fear > 0.72) {
      if (strength >= 2.1 || this.shoveAnnoyance >= 1.1) {
        this.easeUpTimer = 0;
        this.scaredTimer = Math.max(this.scaredTimer, 5.5);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'STARTLED';
      } else {
        this.waryTimer = Math.max(this.waryTimer, 2.8);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'STARTLED';
      }
    } else if (actor.temperament === 'aggressive') {
      if (this.shoveAnnoyance >= 2.1) {
        this.easeUpTimer = 0;
        this.aggroTimer = 12.0;
        this.guardHoldTimer = 0.55;
        actor.aiMood = 'COMBAT';
        actor.aiStatusLabel = actor.role === 'civilian_npc' ? 'MAD' : 'HOSTILE';
        actor.aiTargetActorId = shover.id;
      } else if (this.shoveAnnoyance >= 1.05) {
        this.easeUpTimer = 0;
        this.confrontHostileTimer = Math.max(this.confrontHostileTimer, 2.6);
        actor.aiMood = 'CONFRONTING';
        actor.aiStatusLabel = shover.id === 'player_cj' ? 'CONFRONTING' : 'BEEFING';
      } else {
        this.waryTimer = Math.max(this.waryTimer, 3.0);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'ANNOYED';
      }
    } else {
      const fightThreshold = THREE.MathUtils.lerp(2.75, 1.85, actor.bravery);
      if (this.shoveAnnoyance >= fightThreshold) {
        this.easeUpTimer = 0;
        this.aggroTimer = 11.0;
        this.guardHoldTimer = 0.52;
        actor.aiMood = 'COMBAT';
        actor.aiStatusLabel = 'MAD';
        actor.aiTargetActorId = shover.id;
      } else if (actor.bravery >= 0.55 && this.shoveAnnoyance >= 1.15) {
        this.easeUpTimer = 0;
        this.confrontHostileTimer = Math.max(this.confrontHostileTimer, 2.4);
        actor.aiMood = 'CONFRONTING';
        actor.aiStatusLabel = 'MAD';
      } else {
        this.waryTimer = Math.max(this.waryTimer, 4.0);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'ANNOYED';
      }
    }
  }

  private countFriendlyAttackersOn(
    targetId: string,
    allActors: readonly PedActor[],
    player: PedActor,
    excludeSelf = true
  ): number {
    const groupId = this.actor.groupId;
    if (!groupId) return 0;
    let count = 0;
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (excludeSelf && other === this.actor) continue;
      if (other.groupId !== groupId || other.movement.wasted || other.postKoPeaceTimer > 0) {
        continue;
      }
      if (other.id === player.id) {
        const playerEngaged =
          (player.combat.attackModeActive || player.combat.punchTimer > 0) &&
          (player.combat.lockedTargetDummy?.id === targetId ||
            (player.lastAttackerDummyId === targetId &&
              performance.now() * 0.001 - player.lastHitTimestamp < 3.5));
        if (playerEngaged) count++;
      } else if (other.aiMood === 'COMBAT' && other.aiTargetActorId === targetId) {
        count++;
      }
    }
    return count;
  }

  private countCloserMeleeAttackers(
    target: PedActor,
    allActors: readonly PedActor[],
    player: PedActor
  ): number {
    const groupId = this.actor.groupId;
    if (!groupId) return 0;
    const tPos = target.movement.pos;
    const selfDist = tPos.distanceTo(this.actor.movement.pos);
    let count = 0;

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (other === this.actor || other.groupId !== groupId) continue;
      if (other.movement.wasted || other.postKoPeaceTimer > 0) continue;

      const d = other.movement.pos.distanceTo(tPos);
      if (other.id === player.id) {
        const playerEngaged =
          (player.combat.attackModeActive || player.combat.punchTimer > 0) &&
          (player.combat.lockedTargetDummy?.id === target.id || d < 2.6);
        if (playerEngaged && d < 2.8) count++;
      } else if (
        other.aiMood === 'COMBAT' &&
        other.aiTargetActorId === target.id &&
        (d < 2.6 || d + 0.15 < selfDist)
      ) {
        count++;
      }
    }
    return count;
  }

  private pickSpreadEnemyCandidate(
    candidates: readonly PedActor[],
    allActors: readonly PedActor[],
    player: PedActor,
    worldTime: number
  ): PedActor | null {
    const selfPos = this.actor.movement.pos;
    let best: PedActor | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (
        c.movement.wasted ||
        c.postKoPeaceTimer > 0 ||
        this.isFriendlyActor(c) ||
        this.isTargetDisengaged(c.id, worldTime)
      ) {
        continue;
      }

      const attackers = this.countFriendlyAttackersOn(c.id, allActors, player, true);
      const dist = c.movement.pos.distanceTo(selfPos);
      let score = -dist * 0.52;

      if (attackers === 0) {
        score += 16.0;
      } else if (attackers === 1) {
        score += 3.5;
      } else {
        score -= 18.0 * (attackers - 1);
      }

      if (c.aiMood === 'COMBAT' && c.aiTargetActorId === this.actor.id) {
        score += 6.5;
      }
      if (c.id === this.threatActorId && attackers <= 1) {
        score += 2.5;
      }

      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  private collectCrewHostiles(
    allActors: readonly PedActor[],
    player: PedActor,
    reputation: PlayerReputationState,
    worldTime: number,
    maxRange: number
  ): PedActor[] {
    const { actor } = this;
    const selfPos = actor.movement.pos;
    const nowPerf = performance.now() * 0.001;
    const hostiles: PedActor[] = [];
    const seen = new Set<string>();
    const isPlayerGrove = actor.groupId === 'player_grove';
    const addHostile = (cand: PedActor | null, forceCjPriority = false): void => {
      if (!cand || seen.has(cand.id) || cand.movement.wasted || this.isFriendlyActor(cand)) {
        return;
      }
      if (forceCjPriority && isPlayerGrove) {
        this.disengagedTargetUntil.delete(cand.id);
      } else {
        if (cand.postKoPeaceTimer > 0) return;
        if (this.isTargetDisengaged(cand.id, worldTime)) return;
      }
      if (!forceCjPriority && cand.movement.pos.distanceTo(selfPos) > maxRange) return;
      seen.add(cand.id);
      hostiles.push(cand);
    };

    // 1. Enemies actively fighting/targeting any ally in our group
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (this.isFriendlyActor(other) || other.movement.wasted) {
        continue;
      }
      if (
        other.aiMood === 'COMBAT' &&
        other.aiTargetActorId !== null &&
        this.findActorById(other.aiTargetActorId, allActors)?.groupId === actor.groupId
      ) {
        const targetingCj = other.aiTargetActorId === player.id;
        addHostile(other, targetingCj);
      }
    }

    // 2. Enemies hit by or hitting any friendly teammate recently (including ragdoll tackles)
    for (let i = 0; i < allActors.length; i++) {
      const friend = allActors[i];
      if (friend.groupId !== actor.groupId || friend.movement.wasted || friend.postKoPeaceTimer > 0) {
        continue;
      }
      if (!isPlayerGrove && friend.movement.pos.distanceTo(selfPos) > maxRange) continue;

      if (friend.aiMood === 'COMBAT' && friend.aiTargetActorId) {
        addHostile(this.findActorById(friend.aiTargetActorId, allActors));
      }
      const friendHitOrRagdolled =
        nowPerf - friend.lastHitTimestamp < 4.5 ||
        nowPerf - friend.lastKnockdownTimestamp < 4.5 ||
        friend.movement.ragdollState.active;
      if (friendHitOrRagdolled && friend.lastAttackerDummyId) {
        addHostile(
          this.findActorById(friend.lastAttackerDummyId, allActors),
          friend.id === player.id
        );
      }
    }

    // 3. For Grove homies, ALWAYS help CJ against ANY attacker or active target (Ballas, Bouncer, Peds, anyone)
    if (isPlayerGrove && !player.movement.wasted) {
      const playerAttackedRecently =
        nowPerf - player.lastHitTimestamp < 5.0 ||
        nowPerf - player.lastKnockdownTimestamp < 5.0 ||
        worldTime - reputation.lastPlayerAttackedTime < 6.0;
      if (playerAttackedRecently) {
        addHostile(
          this.findActorById(
            player.lastAttackerDummyId ?? reputation.lastPlayerAttackerId,
            allActors
          ),
          true
        );
      }

      const cjActivelyFighting =
        player.combat.attackModeActive ||
        player.combat.punchTimer > 0 ||
        worldTime - reputation.lastPlayerTargetTime < 4.5;
      if (cjActivelyFighting) {
        if (worldTime - reputation.lastPlayerTargetTime < 4.5 && reputation.lastPlayerTargetId) {
          addHostile(this.findActorById(reputation.lastPlayerTargetId, allActors), true);
        }
        if (worldTime - reputation.lastViolenceTime < 4.5 && reputation.lastAttackerId === player.id && reputation.lastVictimId) {
          addHostile(this.findActorById(reputation.lastVictimId, allActors), true);
        }
        if (player.combat.lockedTargetDummy) {
          addHostile(this.findActorById(player.combat.lockedTargetDummy.id, allActors), true);
        }
      }
    }

    // 4. If our crew is already fighting someone from an enemy group (e.g. ballas_crew vs player_grove),
    // also include other nearby non-fleeing fighters of that hostile crew so teammates split targets!
    if (hostiles.length > 0) {
      const hostileGroups = new Set<string>();
      for (let i = 0; i < hostiles.length; i++) {
        const g = hostiles[i].groupId;
        if (g === 'player_grove' || g === 'ballas_crew') {
          hostileGroups.add(g);
        }
      }
      if (hostileGroups.size > 0) {
        for (let i = 0; i < allActors.length; i++) {
          const other = allActors[i];
          if (
            hostileGroups.has(other.groupId) &&
            other.aiMood !== 'SCARED' &&
            other.aiMood !== 'CORNERED'
          ) {
            addHostile(other);
          }
        }
      }
    }

    return hostiles;
  }

  private maybeRebalanceCombatTarget(
    currentTarget: PedActor,
    allActors: readonly PedActor[],
    player: PedActor,
    reputation: PlayerReputationState,
    worldTime: number
  ): void {
    const { actor } = this;
    if (actor.groupId !== 'player_grove' && actor.groupId !== 'ballas_crew') return;

    const currentAttackers = this.countFriendlyAttackersOn(
      currentTarget.id,
      allActors,
      player,
      true
    );
    if (currentAttackers < 2) return;

    const hostiles = this.collectCrewHostiles(allActors, player, reputation, worldTime, 24.0);
    if (hostiles.length <= 1) return;

    const better = this.pickSpreadEnemyCandidate(hostiles, allActors, player, worldTime);
    if (better && better.id !== currentTarget.id) {
      const betterAttackers = this.countFriendlyAttackersOn(better.id, allActors, player, true);
      if (betterAttackers < currentAttackers) {
        this.threatActorId = better.id;
        actor.aiTargetActorId = better.id;
        this.noExchangeTimer = 0;
        this.unreachableTimer = 0;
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
    if (actor.postKoPeaceTimer > 0) return;

    const isPlayerGrove = actor.groupId === 'player_grove';
    if (actor.aiMood === 'COMBAT') return;
    if (this.easeUpTimer > 0 && !isPlayerGrove) return;

    const backupRange =
      isPlayerGrove ? 75.0 : actor.groupId === 'ballas_crew' ? 40.0 : 22.0;
    const hostiles = this.collectCrewHostiles(allActors, player, reputation, worldTime, backupRange);
    if (hostiles.length === 0) return;

    const chosen = this.pickSpreadEnemyCandidate(hostiles, allActors, player, worldTime);
    if (!chosen) return;

    if (actor.temperament === 'timid') {
      this.threatActorId = chosen.id;
      this.scaredTimer = Math.max(this.scaredTimer, 8.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'SCARED';
      return;
    }

    const label =
      isPlayerGrove
        ? chosen.aiTargetActorId === player.id
          ? 'DEFENDING CJ'
          : 'BACKING CJ UP'
        : 'GANGING UP';
    this.engageAllyBackup(chosen, label);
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
    const nowPerf = performance.now() * 0.001;

    // 1. Witnessing an actual fight or someone getting ragdolled nearby
    const witnessRange = actor.temperament === 'timid' ? 7.5 : 11.5;
    const fightNearby =
      worldTime - reputation.lastViolenceTime < 4.5 &&
      mv.pos.distanceTo(reputation.lastViolencePos) < witnessRange &&
      reputation.lastVictimId !== actor.id &&
      reputation.lastVictimGroupId !== actor.groupId;

    if (fightNearby) {
      const attacker = this.findActorById(reputation.lastAttackerId, allActors);
      const victim = this.findActorById(reputation.lastVictimId, allActors);
      if (
        attacker &&
        !attacker.movement.wasted &&
        attacker.postKoPeaceTimer <= 0 &&
        !this.isFriendlyActor(attacker) &&
        !this.isTargetDisengaged(attacker.id, worldTime)
      ) {
        const victimRagdolled = Boolean(
          victim &&
            (victim.movement.ragdollState.active || nowPerf - victim.lastKnockdownTimestamp < 4.5)
        );
        this.threatActorId = attacker.id;
        if (actor.temperament === 'timid') {
          this.scaredTimer = Math.max(this.scaredTimer, victimRagdolled ? 8.5 : 6.2);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = victimRagdolled ? 'PANICKED' : 'FLEEING';
        } else if (actor.temperament === 'balanced') {
          const fear = this.computeFearScore(attacker, allActors, reputation);
          if (
            victimRagdolled &&
            fear > 0.64 &&
            mv.pos.distanceTo(reputation.lastViolencePos) < 6.5
          ) {
            this.scaredTimer = Math.max(this.scaredTimer, 6.0);
            actor.aiMood = 'SCARED';
            actor.aiStatusLabel = 'STARTLED';
          } else {
            this.waryTimer = Math.max(this.waryTimer, 4.5);
            actor.aiStatusLabel =
              attacker.id === 'player_cj' && reputation.knockoutsCaused >= 2
                ? 'INTIMIDATED'
                : 'WARY';
          }
        } else if (
          actor.temperament === 'aggressive' &&
          victimRagdolled &&
          mv.pos.distanceTo(reputation.lastViolencePos) < 5.5
        ) {
          this.waryTimer = Math.max(this.waryTimer, 3.6);
          actor.aiStatusLabel = 'WARY';
        }
      }
    }

    // 2. Scan for an ACTUALLY provocative or threatening non-friendly actor (never passive walk-bys!)
    let bestProvoker: PedActor | null = null;
    let bestProvokerDist = 6.0;
    let bestScore = -Infinity;

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (
        other === actor ||
        this.isFriendlyActor(other) ||
        other.movement.wasted ||
        other.postKoPeaceTimer > 0 ||
        this.isTargetDisengaged(other.id, worldTime)
      ) {
        continue;
      }

      const d = other.movement.pos.distanceTo(mv.pos);
      if (d > 5.5) continue;

      const guardingAtMe =
        d < 4.1 &&
        (other.combat.attackModeActive || other.combat.punchTimer > 0) &&
        this.isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.68);

      let chargingAtMe = false;
      if (d < 2.75 && other.movement.lastResolvedSpeed > 5.3) {
        const toMeX = mv.pos.x - other.movement.pos.x;
        const toMeZ = mv.pos.z - other.movement.pos.z;
        const toMeLen = Math.hypot(toMeX, toMeZ);
        const vLen = Math.hypot(other.movement.vel.x, other.movement.vel.z);
        const moveIntoDot =
          toMeLen > 1e-3 && vLen > 0.5
            ? (other.movement.vel.x / vLen) * (toMeX / toMeLen) +
              (other.movement.vel.z / vLen) * (toMeZ / toMeLen)
            : 0;
        chargingAtMe =
          moveIntoDot >= 0.78 && this.isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.85);
      }

      const activeHostile =
        other.aiMood === 'COMBAT' && (other.aiTargetActorId === actor.id || d < 2.9);
      const beefingWithMe =
        other.aiMood === 'CONFRONTING' && other.aiTargetActorId === actor.id && d < 3.0;
      const inPersonalSpace =
        actor.temperament !== 'timid' &&
        d < 1.65 &&
        this.isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.55) &&
        this.isActorFacingPoint(actor, other.movement.pos.x, other.movement.pos.z, 0.55);

      if (!guardingAtMe && !chargingAtMe && !activeHostile && !beefingWithMe && !inPersonalSpace) {
        continue;
      }

      let score = 5.5 - d;
      if (guardingAtMe) score += 5.0;
      if (chargingAtMe) score += 3.5;
      if (activeHostile) score += 4.5;
      if (beefingWithMe) score += 4.0;
      if (inPersonalSpace) score += 1.5;

      if (score > bestScore) {
        bestScore = score;
        bestProvoker = other;
        bestProvokerDist = d;
      }
    }

    if (!bestProvoker) {
      this.confrontTimer = Math.max(0, this.confrontTimer - dt * 1.6);
      this.npcFrictionTimer = Math.max(0, this.npcFrictionTimer - dt * 1.4);
      if (this.confrontHostileTimer > 0) {
        this.confrontHostileTimer = Math.max(0, this.confrontHostileTimer - dt);
      }
      return;
    }

    const otherGuardingAtMe =
      bestProvokerDist < 4.1 &&
      (bestProvoker.combat.attackModeActive || bestProvoker.combat.punchTimer > 0) &&
      this.isActorFacingPoint(bestProvoker, mv.pos.x, mv.pos.z, 0.68);

    const muscleDiff = (bestProvoker.settings.muscle - actor.settings.muscle) / 100;
    const fear = this.computeFearScore(bestProvoker, allActors, reputation);

    if (actor.temperament === 'timid') {
      // Timid pedestrians ONLY flee if directly menaced, charged head-on, or right next to an active brawler
      const directThreat =
        otherGuardingAtMe ||
        bestProvokerDist < 2.75 ||
        (bestProvokerDist < 3.0 && bestProvoker.aiMood === 'COMBAT');

      if (directThreat) {
        this.threatActorId = bestProvoker.id;
        this.scaredTimer = Math.max(this.scaredTimer, 6.0);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = muscleDiff > 0.25 ? 'INTIMIDATED' : 'SCARED';
      }
    } else if (actor.temperament === 'balanced') {
      const npcBeefingAtMe =
        bestProvoker.id !== 'player_cj' &&
        this.npcConflictCooldown <= 0 &&
        bestProvoker.aiMood === 'CONFRONTING' &&
        bestProvoker.aiTargetActorId === actor.id &&
        bestProvokerDist < 2.6;

      if (npcBeefingAtMe && actor.bravery >= 0.66) {
        this.threatActorId = bestProvoker.id;
        this.confrontHostileTimer = Math.max(this.confrontHostileTimer, 1.5);
        actor.aiStatusLabel = 'BEEFING';
        this.npcFrictionTimer =
          this.npcFrictionTargetId === bestProvoker.id ? this.npcFrictionTimer + dt : dt;
        this.npcFrictionTargetId = bestProvoker.id;
        if (this.npcFrictionTimer >= 3.4) {
          this.aggroTimer = 11.0;
          this.guardHoldTimer = 0.55;
          this.npcFrictionTimer = 0;
          this.confrontHostileTimer = 0;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'HOSTILE';
          actor.aiTargetActorId = bestProvoker.id;
        }
      } else if (
        bestProvokerDist < 4.6 &&
        (otherGuardingAtMe || bestProvoker.aiMood === 'COMBAT')
      ) {
        this.threatActorId = bestProvoker.id;
        this.waryTimer = Math.max(this.waryTimer, 3.2);
        if (bestProvokerDist < 1.95 && otherGuardingAtMe && fear > 0.60) {
          this.scaredTimer = Math.max(this.scaredTimer, 5.0);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = 'INTIMIDATED';
        }
      }
    } else if (actor.temperament === 'aggressive') {
      const pressingFace = bestProvokerDist < 2.25 && otherGuardingAtMe;
      const inFaceStaredown =
        bestProvoker.id !== 'player_cj' &&
        bestProvokerDist < 1.65 &&
        this.isActorFacingPoint(bestProvoker, mv.pos.x, mv.pos.z, 0.55) &&
        this.isActorFacingPoint(actor, bestProvoker.movement.pos.x, bestProvoker.movement.pos.z, 0.55);
      const npcFrictionClose =
        bestProvoker.id !== 'player_cj' &&
        this.npcConflictCooldown <= 0 &&
        bestProvoker.temperament !== 'timid' &&
        ((bestProvoker.aiMood === 'CONFRONTING' &&
          bestProvoker.aiTargetActorId === actor.id &&
          bestProvokerDist < 2.8) ||
          inFaceStaredown);

      if (pressingFace) {
        this.threatActorId = bestProvoker.id;
        this.confrontTimer += dt;
        this.confrontHostileTimer = 1.6;
        actor.aiStatusLabel = bestProvoker.id === 'player_cj' ? 'CONFRONTING' : 'BEEFING';
        if (this.confrontTimer >= 3.0) {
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
          bestProvoker.aiMood === 'CONFRONTING' ? 1.1 : 0.75;
        this.npcFrictionTimer += dt * escalateRate;
        if (this.npcFrictionTimer >= 1.5) {
          this.confrontHostileTimer = 1.6;
          actor.aiStatusLabel = 'BEEFING';
        }
        if (this.npcFrictionTimer >= 3.85) {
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
        this.confrontTimer = Math.max(0, this.confrontTimer - dt * 1.5);
        this.npcFrictionTimer = Math.max(0, this.npcFrictionTimer - dt * 1.2);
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
      this.actor.groupId === 'player_grove'
        ? 75
        : this.actor.groupId === 'ballas_crew'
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

  private hasLowCeilingHere(): boolean {
    const mv = this.actor.movement;
    return !this.physics.hasOverheadClearance(
      mv.pos.x,
      mv.pos.y,
      mv.pos.z,
      PHYSICS_CONSTANTS.STAND_HEIGHT
    );
  }

  private shouldDuckIncomingSweeper(pos: THREE.Vector3): boolean {
    const sweepers = this.physics.world.sweepers;
    if (!sweepers || sweepers.length === 0) return false;

    for (let i = 0; i < sweepers.length; i++) {
      const sw = sweepers[i];
      const armBottomRelY = sw.baseY + sw.armHeight - sw.armRadius - pos.y;
      if (
        armBottomRelY < PHYSICS_CONSTANTS.CROUCH_HEIGHT + 0.04 ||
        armBottomRelY > PHYSICS_CONSTANTS.STAND_HEIGHT + 0.14
      ) {
        continue;
      }

      const relX = pos.x - sw.x;
      const relZ = pos.z - sw.z;
      const maxHubDist = sw.armLength + 0.9;
      if (relX * relX + relZ * relZ > maxHubDist * maxHubDist) continue;

      const armDirX = Math.cos(sw.angle);
      const armDirZ = -Math.sin(sw.angle);
      const proj = THREE.MathUtils.clamp(
        relX * armDirX + relZ * armDirZ,
        sw.postRadius * 0.85,
        sw.armLength
      );
      const cx = sw.x + armDirX * proj;
      const cz = sw.z + armDirZ * proj;
      const distToArm = Math.hypot(pos.x - cx, pos.z - cz);
      if (distToArm < 1.95) {
        return true;
      }
    }
    return false;
  }

  private shouldCrouchForLowPath(dirX: number, dirZ: number, probeDist: number): boolean {
    const mv = this.actor.movement;
    const standHit = this.physics.probePathObstacle(
      mv.pos,
      dirX,
      dirZ,
      probeDist,
      PHYSICS_CONSTANTS.STAND_HEIGHT,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      this.crouchPathHitOut,
      0.06
    );
    if (!standHit.hit) return false;
    if (standHit.minBoxY - mv.pos.y < PHYSICS_CONSTANTS.CROUCH_HEIGHT + 0.04) return false;

    const standHitDist = standHit.dist;
    const crouchHit = this.physics.probePathObstacle(
      mv.pos,
      dirX,
      dirZ,
      probeDist,
      PHYSICS_CONSTANTS.CROUCH_HEIGHT,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      this.crouchPathHitOut,
      0.06
    );
    return !crouchHit.hit || crouchHit.dist > standHitDist + 0.25;
  }

  private syncTacticalCrouch(tacticalCrouch: boolean): void {
    const mv = this.actor.movement;
    const want =
      tacticalCrouch ||
      this.crouchHoldTimer > 0 ||
      this.hasLowCeilingHere() ||
      this.shouldDuckIncomingSweeper(mv.pos);
    mv.setCrouchWanted(want);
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

    const duckForLowPath = this.shouldCrouchForLowPath(
      goalX,
      goalZ,
      Math.min(2.2, Math.max(0.95, dist))
    );
    const wantCrouchNow =
      duckForLowPath ||
      this.shouldDuckIncomingSweeper(mv.pos) ||
      this.hasLowCeilingHere() ||
      this.crouchHoldTimer > 0;
    mv.setCrouchWanted(wantCrouchNow);

    const activeH =
      wantCrouchNow || mv.crouching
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
      !wantCrouchNow &&
      !mv.crouching &&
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

    // Actor-vs-Actor / Dummy Avoidance Steering so NPCs smoothly pass around each other
    const dummies = this.physics.world.dummies;
    const combatTargetId = this.actor.aiMood === 'COMBAT' ? this.actor.aiTargetActorId : null;
    let avoidSumX = 0;
    let avoidSumZ = 0;
    let actorCloseAhead = false;
    const lookAheadActor = 2.4;

    for (let i = 0; i < dummies.length; i++) {
      const other = dummies[i];
      if (other === this.actor.dummy) continue;
      if (other.health <= 0) continue;
      if (other.baseY + other.height < mv.pos.y || other.baseY > mv.pos.y + activeH) continue;

      const rx = other.x - mv.pos.x;
      const rz = other.z - mv.pos.z;
      const rDist = Math.hypot(rx, rz);
      if (rDist < 0.04 || rDist > lookAheadActor) continue;
      if (combatTargetId && other.id === combatTargetId && rDist < 3.1) continue;

      const avoidRadius = this.actor.dummy.radius + other.radius + 0.56;
      const fwdProj = rx * dirX + rz * dirZ;
      if (fwdProj < -0.22 || fwdProj > lookAheadActor) continue;

      const cross = rx * dirZ - rz * dirX;
      const perpDist = Math.abs(cross);
      if (perpDist >= avoidRadius) continue;

      if (rDist < 1.2 && fwdProj > 0.1) {
        actorCloseAhead = true;
      }

      const distFactor = 1 - rDist / lookAheadActor;
      const latFactor = 1 - perpDist / avoidRadius;
      const weight = distFactor * (0.65 + latFactor * 1.15);

      // Deterministic passing side so two oncoming NPCs always pass opposite shoulders
      const passSide =
        Math.abs(cross) > 0.09
          ? cross >= 0
            ? 1
            : -1
          : this.actor.id < other.id
          ? 1
          : -1;
      const latX = -dirZ * passSide;
      const latZ = dirX * passSide;
      const awayNx = -rx / rDist;
      const awayNz = -rz / rDist;

      avoidSumX += (latX * 0.82 + awayNx * 0.32) * weight;
      avoidSumZ += (latZ * 0.82 + awayNz * 0.32) * weight;
    }

    if (avoidSumX !== 0 || avoidSumZ !== 0) {
      const candX = dirX + avoidSumX * 1.15;
      const candZ = dirZ + avoidSumZ * 1.15;
      const cLen = Math.hypot(candX, candZ);
      if (cLen > 1e-4) {
        const ax = candX / cLen;
        const az = candZ / cLen;
        const avoidWall = this.physics.probePathObstacle(
          mv.pos,
          ax,
          az,
          0.95,
          activeH,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          this.pathHitOut,
          0.05
        );
        const avoidCliff = mv.grounded && this.isCliffAhead(mv.pos, ax, az, 0.95);
        if ((!avoidWall.hit || avoidWall.dist > 0.58) && !avoidCliff) {
          dirX = ax;
          dirZ = az;
          if (actorCloseAhead && effectiveForceWalk) {
            obstacleCloseSlowdown = true;
          }
        }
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
        !wantCrouchNow &&
        !mv.crouching &&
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
      !wantCrouchNow &&
      !mv.crouching &&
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

    if (canSprintNow && !wantCrouchNow && !mv.crouching) {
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
      this.syncTacticalCrouch(true);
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

      // Truly cornered: face threat defensively, crouch low, and slip laterally
      actor.aiMood = 'CORNERED';
      actor.aiStatusLabel = 'CORNERED';
      mv.releaseSprint();
      actor.combat.setAttackModeHeld(true);
      const wantCounterKick =
        actor.temperament === 'balanced' &&
        dist < 1.65 &&
        this.attackCooldown <= 0 &&
        mv.stamina >= 40 &&
        actor.combat.punchTimer <= 0.02;
      this.syncTacticalCrouch(!wantCounterKick);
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

      if (wantCounterKick && !mv.crouching) {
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
    this.syncTacticalCrouch(false);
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
    this.syncTacticalCrouch(false);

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

  private sampleSidewalkRoamCandidate(useSidewalk: boolean): { x: number; z: number } {
    const mv = this.actor.movement;
    if (!useSidewalk) {
      return {
        x: THREE.MathUtils.clamp(-22 + Math.random() * 41, -24, 21),
        z: THREE.MathUtils.clamp(-4.8 + Math.random() * 9.6, -5.2, 5.2),
      };
    }

    // North sidewalk: z in [-10.2, -6.8], x in [-30, 18] (skipping swinging door posts x in [1.2, 3.8])
    // South sidewalk: z in [6.9, 10.2], x in [-30, 13.5]
    let pickNorth = Math.random() < 0.5;
    if (mv.pos.z <= -4.5) {
      pickNorth = Math.random() < 0.78;
    } else if (mv.pos.z >= 4.5) {
      pickNorth = Math.random() < 0.22;
    } else {
      pickNorth = mv.pos.z < 0 ? Math.random() < 0.65 : Math.random() < 0.35;
    }

    if (pickNorth) {
      let tx = -30 + Math.random() * 48;
      if (tx >= 1.2 && tx <= 3.8) {
        tx = tx < 2.5 ? 0.6 : 4.4;
      }
      const tz = -10.2 + Math.random() * 3.4;
      return { x: tx, z: tz };
    }

    const tx = -30 + Math.random() * 43.5;
    const tz = 6.9 + Math.random() * 3.3;
    return { x: tx, z: tz };
  }

  private pickRoamPointAwayFrom(awayX: number, awayZ: number, minAwayDist: number): void {
    const mv = this.actor.movement;
    const sidewalkChance = this.actor.role === 'civilian_npc' ? 0.94 : 0.82;

    let bestX = this.actor.spawnPos.x;
    let bestZ = this.actor.spawnPos.z;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < 16; attempt++) {
      const cand = this.sampleSidewalkRoamCandidate(Math.random() < sidewalkChance);
      const tx = cand.x;
      const tz = cand.z;
      if (this.isNearSweeperHazard(tx, tz, 2.2)) continue;
      if (this.physics.isPointBlockedByCollider(tx, 0.65, tz, 0.58)) continue;
      const awayDist = Math.hypot(tx - awayX, tz - awayZ);
      const moveDist = Math.hypot(tx - mv.pos.x, tz - mv.pos.z);
      if (moveDist < 3.5) continue;
      const score = awayDist + (awayDist >= minAwayDist ? 4.0 : 0) - Math.abs(moveDist - 9.0) * 0.22;
      if (score > bestScore) {
        bestScore = score;
        bestX = tx;
        bestZ = tz;
      }
    }

    this.roamTargetX = bestX;
    this.roamTargetZ = bestZ;
    this.wanderTimer = 7.0 + Math.random() * 4.0;
    this.roamPauseTimer = 0;
    this.roamInitialized = true;
  }

  private pickSafeRoamPoint(): void {
    const mv = this.actor.movement;
    const sidewalkChance = this.actor.role === 'civilian_npc' ? 0.96 : 0.84;

    for (let attempt = 0; attempt < 18; attempt++) {
      const cand = this.sampleSidewalkRoamCandidate(Math.random() < sidewalkChance);
      const tx = cand.x;
      const tz = cand.z;
      const moveDist = Math.hypot(tx - mv.pos.x, tz - mv.pos.z);
      if (moveDist < 4.0 || moveDist > 20.0) continue;
      if (this.isNearSweeperHazard(tx, tz, 2.2)) continue;
      if (this.physics.isPointBlockedByCollider(tx, 0.65, tz, 0.58)) continue;
      this.roamTargetX = tx;
      this.roamTargetZ = tz;
      this.wanderTimer = 6.5 + Math.random() * 5.0;
      this.roamInitialized = true;
      return;
    }

    this.roamTargetX = this.actor.spawnPos.x;
    this.roamTargetZ = this.actor.spawnPos.z;
    this.wanderTimer = 4.5;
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
      this.syncTacticalCrouch(false);
      this.clearMovementIntent();
      return;
    }

    this.wanderTimer -= dt;
    const toTargetDist = Math.hypot(this.roamTargetX - mv.pos.x, this.roamTargetZ - mv.pos.z);

    if (toTargetDist < 1.1 || this.wanderTimer <= 0) {
      this.roamPauseTimer = 0.6 + Math.random() * 1.5;
      this.pickSafeRoamPoint();
      this.clearMovementIntent();
      return;
    }

    this.steerToward(this.roamTargetX, this.roamTargetZ, false, false, dt, true);
  }

  private updateCombatAndPursuit(
    dt: number,
    target: PedActor,
    allActors: readonly PedActor[],
    player: PedActor,
    worldTime: number
  ): void {
    const { actor } = this;
    const mv = actor.movement;
    const tMv = target.movement;

    const dx = tMv.pos.x - mv.pos.x;
    const dy = tMv.pos.y - mv.pos.y;
    const dz = tMv.pos.z - mv.pos.z;
    const distXZ = Math.hypot(dx, dz);
    const targetYaw = distXZ > 1e-3 ? Math.atan2(dx, dz) : mv.currentRotation;

    this.combatElapsedTimer += dt;
    const nowPerf = performance.now() * 0.001;
    const realExchange =
      actor.combat.punchTimer > 0.12 ||
      target.combat.punchTimer > 0.12 ||
      nowPerf - actor.lastHitTimestamp < 0.45 ||
      nowPerf - target.lastHitTimestamp < 0.45;
    if (realExchange) {
      this.noExchangeTimer = 0;
    } else {
      this.noExchangeTimer += dt;
    }

    const targetUnreachableNow =
      (Math.abs(dy) > 2.8 && !mv.activeLadder) ||
      distXZ > 15.0 ||
      (target.aiMood === 'SCARED' && distXZ > 6.2);
    if (targetUnreachableNow) {
      this.unreachableTimer += dt;
    } else {
      this.unreachableTimer = Math.max(0, this.unreachableTimer - dt * 1.5);
    }

    const cjStillFightingTarget =
      actor.groupId === 'player_grove' &&
      !player.movement.wasted &&
      !target.movement.wasted &&
      ((target.aiMood === 'COMBAT' && target.aiTargetActorId === player.id) ||
        (player.combat.lockedTargetDummy?.id === target.id &&
          (player.combat.attackModeActive || player.combat.punchTimer > 0)) ||
        (nowPerf - target.lastHitTimestamp < 4.0 && target.lastAttackerDummyId === player.id));

    // Disengage cleanly if pointless: target fled, stalemate with no hits, unreachable, or brawl ran too long
    const selfHpRatio = mv.health / Math.max(1, mv.maxHealth);
    const targetHpRatio = tMv.health / Math.max(1, tMv.maxHealth);
    const opponentFleeing =
      (target.aiMood === 'SCARED' || target.aiMood === 'CORNERED') && distXZ > 5.0;
    const stalemate = !cjStillFightingTarget && this.noExchangeTimer >= 4.4;
    const unreachable = this.unreachableTimer >= 4.2;
    const decidedOrTired =
      !cjStillFightingTarget &&
      this.combatElapsedTimer >= 9.2 &&
      (actor.temperament !== 'aggressive' ||
        selfHpRatio < 0.40 ||
        targetHpRatio < 0.25 ||
        mv.exhaustedTimer > 0 ||
        tMv.exhaustedTimer > 0);
    const prolongedBrawl = !cjStillFightingTarget && this.combatElapsedTimer >= 13.0;

    if (opponentFleeing || stalemate || unreachable || decidedOrTired || prolongedBrawl) {
      this.enterEaseUp(
        tMv.pos.x,
        tMv.pos.z,
        12.0,
        opponentFleeing ? 'EASING UP' : 'DISENGAGING',
        target.id,
        worldTime
      );
      return;
    }

    this.updateAimToward(tMv.pos.x, tMv.pos.y + 1.25, tMv.pos.z);

    // 1. Vertical navigation: climb ladder up/down if target is on a watchtower or below
    if (dy > 2.4) {
      const ladder = this.findNearestLadder(tMv.pos.x, tMv.pos.z);
      if (ladder) {
        mv.setCrouchWanted(false);
        this.tryMountLadderNear(ladder, 'up', dt);
        return;
      }
    } else if (dy < -2.2 && mv.pos.y > 2.6) {
      const ladder = this.findNearestLadder(mv.pos.x, mv.pos.z);
      if (ladder) {
        mv.setCrouchWanted(false);
        this.tryMountLadderNear(ladder, 'down', dt);
        return;
      }
    }

    const targetIsDown = tMv.ragdollState.active || tMv.wasted;

    // 2. Respect downed/ragdolled opponent: wait cleanly without walking off ledges
    if (targetIsDown) {
      mv.releaseSprint();
      this.syncTacticalCrouch(false);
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

    // 2b. If 2+ closer teammates are already crowding this single target and they aren't focusing us,
    // hold a threatening perimeter orbit instead of 5 NPCs dogpiling into 1m radius
    const closerMeleeCount = this.countCloserMeleeAttackers(target, allActors, player);
    if (closerMeleeCount >= 2 && target.aiTargetActorId !== actor.id && distXZ < 4.5) {
      mv.releaseSprint();
      this.syncTacticalCrouch(false);
      actor.combat.setAttackModeHeld(true);
      actor.intent.refYaw = targetYaw;
      actor.intent.aimYaw = targetYaw;
      actor.intent.walkHeld = true;
      let periZ = 0;
      if (distXZ < 2.55) periZ = -0.7;
      else if (distXZ > 3.55) periZ = 0.65;
      actor.intent.moveZ = periZ;
      actor.intent.moveX = this.strafeSign * 0.55;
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

      if (
        !isLegStrikeType(target.combat.punchType) &&
        distXZ < 2.25 &&
        skill >= 0.35 &&
        this.crouchCooldown <= 0 &&
        mv.grounded &&
        !mv.activeLadder &&
        Math.random() < THREE.MathUtils.lerp(0.18, 0.55, skill)
      ) {
        this.crouchHoldTimer = 0.48;
        this.crouchCooldown = 1.85;
        mv.setCrouchWanted(true);
      }

      this.guardHoldTimer = heavy
        ? THREE.MathUtils.lerp(0.22, 0.72, skill)
        : THREE.MathUtils.lerp(0.16, 0.54, skill);
      this.counterWindowTimer = skill >= 0.32 ? THREE.MathUtils.lerp(0.24, 0.82, skill) : 0;
    }

    // 4. Chase target when outside close melee range (with skilled flank/closing roll)
    if (distXZ > 2.55) {
      if (distXZ > 3.2) {
        this.crouchHoldTimer = 0;
      }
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
    const matchCrouch = tMv.crouching && distXZ < 2.2 && skill >= 0.25;
    this.syncTacticalCrouch(matchCrouch);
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

      const canUseKick = !mv.crouching && !lowStaminaMode && mv.stamina >= 92;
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
