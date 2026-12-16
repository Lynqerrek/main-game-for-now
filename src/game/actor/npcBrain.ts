import { PhysicsEngine } from '../physics';
import { SocialOutcome } from './dialogueSystem';
import { NpcBehaviorSystem } from './npcBehaviors';
import {
  clearAmbientBenchGoal,
  clearMovementIntent,
  createNpcBrainState,
  findActorById,
  isFriendlyActor,
  NpcBrainState,
  NpcFrameShared,
  resetNpcBrainState,
} from './npcBrainState';
import { NpcCombatAiSystem } from './npcCombatAi';
import { NpcNavigationSystem } from './npcNavigation';
import { NpcPerceptionSystem } from './npcPerception';
import { PedActor } from './pedActor';
import { PlayerReputationState } from './types';

/**
 * Autonomous AI brain driving NPC PedActors strictly through the shared
 * CharacterControlIntent and MovementEngine/CombatEngine action APIs.
 * Coordinates modular subsystems:
 * - NpcPerceptionSystem (threat/fear scoring, reactions, group defense & target spreading)
 * - NpcNavigationSystem (obstacle/actor avoidance, door portals, crouch, ladders, escape routes)
 * - NpcBehaviorSystem (scared/cornered flight, confronting, wary, calm sidewalk roaming)
 * - NpcCombatAiSystem (melee combat tactics, dodge rolls, guard/crouch counters, combos)
 */
export class NpcAiBrain {
  public readonly actor: PedActor;
  private readonly state: NpcBrainState;
  private readonly nav: NpcNavigationSystem;
  private readonly behaviors: NpcBehaviorSystem;
  private readonly perception: NpcPerceptionSystem;
  private readonly combatAi: NpcCombatAiSystem;

  constructor(actor: PedActor, physics: PhysicsEngine) {
    this.actor = actor;
    this.state = createNpcBrainState(actor, physics);
    this.nav = new NpcNavigationSystem(this.state);
    this.behaviors = new NpcBehaviorSystem(this.state, this.nav);
    this.perception = new NpcPerceptionSystem(this.state, this.behaviors);
    this.combatAi = new NpcCombatAiSystem(this.state, this.nav, this.perception);
  }

  public reset(): void {
    resetNpcBrainState(this.state);
  }

  public standDownFromTarget(
    targetId: string,
    worldTime: number,
    sayLine = true
  ): void {
    const { state } = this;
    const { actor } = state;
    if (targetId && targetId !== '*') {
      state.disengagedTargetUntil.set(targetId, worldTime + 15.0);
    }
    const matchesTarget =
      targetId === '*' ||
      state.threatActorId === targetId ||
      actor.aiTargetActorId === targetId;

    if (!matchesTarget) return;

    if (actor.aiTargetActorId) {
      state.disengagedTargetUntil.set(actor.aiTargetActorId, worldTime + 15.0);
    }
    state.aggroTimer = 0;
    state.scaredTimer = 0;
    state.waryTimer = 0;
    state.confrontTimer = 0;
    state.confrontHostileTimer = 0;
    state.shoveAnnoyance = 0;
    state.npcFrictionTimer = 0;
    state.npcFrictionTargetId = null;
    state.threatActorId = null;
    state.easeUpTimer = Math.max(state.easeUpTimer, 6.5);
    actor.combat.setAttackModeHeld(false);
    actor.movement.releaseSprint();
    actor.aiMood = 'CALM';
    actor.aiTargetActorId = null;
    actor.aiStatusLabel = 'STANDING DOWN';
    actor.obeyingPlayer = false;
    actor.obeyOrder = 'NONE';
    actor.obeyMoveMode = 'NONE';
    actor.obeyHandsUp = false;
    actor.obeyUnderThreat = false;
    actor.unwatchedCaptiveTimer = 0;
    actor.obeyTimer = 0;
    actor.sittingBenchId = null;
    actor.sittingSeatIdx = -1;
    actor.movement.releaseBenchSeat(true);
    actor.losingDefuseAttempted = false;

    if (sayLine && !actor.movement.wasted && actor.bubbleTimer <= 0) {
      actor.say(
        actor.groupId === 'player_lks'
          ? 'Alright, standing down.'
          : 'Alright, calling it off.',
        'calm',
        2.3
      );
      actor.triggerGesture('CALM_PALMS', 0.95, 0.9);
    }
  }

  public applySocialDialogueOutcome(
    outcome: SocialOutcome,
    player: PedActor,
    worldTime: number
  ): void {
    const { state } = this;
    const { actor } = state;

    if (outcome.nextMood === 'CALM') {
      state.aggroTimer = 0;
      state.scaredTimer = 0;
      state.waryTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.shoveAnnoyance = 0;
      state.npcFrictionTimer = 0;
      state.npcFrictionTargetId = null;
      state.threatActorId = null;
      state.easeUpTimer = Math.max(state.easeUpTimer, outcome.duration);
      state.disengagedTargetUntil.set(player.id, worldTime + 12.0);
      if (outcome.standDownTargetId && outcome.standDownTargetId !== '*') {
        state.disengagedTargetUntil.set(outcome.standDownTargetId, worldTime + 15.0);
      }
      actor.combat.setAttackModeHeld(false);
      actor.aiMood = 'CALM';
      actor.aiTargetActorId = null;
      actor.aiStatusLabel = outcome.statusLabel;
      actor.obeyTimer = 0;
      actor.obeyingPlayer = false;
      actor.obeyOrder = 'NONE';
      actor.obeyMoveMode = 'NONE';
      actor.obeyHandsUp = false;
      actor.obeyUnderThreat = false;
      actor.unwatchedCaptiveTimer = 0;
      actor.sittingBenchId = null;
      actor.sittingSeatIdx = -1;
      actor.movement.releaseBenchSeat(true);
      actor.movement.setCrouchWanted(false);
      actor.losingDefuseAttempted = false;
      if (
        outcome.statusLabel === 'FREE TO GO' ||
        outcome.statusLabel === 'WALKING AWAY' ||
        actor.handsTied
      ) {
        this.behaviors.pickRoamPointAwayFrom(player.movement.pos.x, player.movement.pos.z, 11.5);
        state.roamPauseTimer = 0;
      }
    } else if (outcome.nextMood === 'WARY') {
      state.aggroTimer = 0;
      state.scaredTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.easeUpTimer = outcome.statusLabel === 'WATCHING YOU' ? 0 : Math.max(state.easeUpTimer, 2.5);
      state.waryTimer = Math.max(state.waryTimer, outcome.duration);
      state.threatActorId = player.id;
      actor.combat.setAttackModeHeld(false);
      actor.aiMood = 'WARY';
      actor.aiTargetActorId = player.id;
      actor.aiStatusLabel = outcome.statusLabel;
      if (outcome.statusLabel === 'OBEYING') {
        actor.obeyingPlayer = true;
        if (actor.obeyMoveMode === 'NONE') {
          actor.obeyMoveMode = 'STAND';
        }
        if (actor.obeyOrder === 'NONE') {
          actor.obeyOrder = 'STAND';
        }
        actor.obeyTimer = Math.max(actor.obeyTimer, outcome.duration);
      } else if (outcome.statusLabel !== 'WATCHING YOU') {
        actor.obeyingPlayer = false;
        actor.obeyOrder = 'NONE';
        actor.obeyMoveMode = 'NONE';
        actor.obeyHandsUp = false;
        actor.obeyUnderThreat = false;
        actor.unwatchedCaptiveTimer = 0;
        actor.obeyTimer = 0;
        actor.sittingBenchId = null;
        actor.sittingSeatIdx = -1;
        actor.movement.releaseBenchSeat(true);
      }
    } else if (outcome.nextMood === 'CONFRONTING') {
      state.easeUpTimer = 0;
      state.aggroTimer = 0;
      state.scaredTimer = 0;
      state.waryTimer = 0;
      actor.obeyTimer = 0;
      actor.obeyingPlayer = false;
      actor.obeyOrder = 'NONE';
      actor.obeyMoveMode = 'NONE';
      actor.obeyHandsUp = false;
      actor.obeyUnderThreat = false;
      actor.unwatchedCaptiveTimer = 0;
      actor.sittingBenchId = null;
      actor.sittingSeatIdx = -1;
      actor.movement.releaseBenchSeat(true);
      actor.movement.setCrouchWanted(false);
      state.confrontHostileTimer = Math.max(state.confrontHostileTimer, outcome.duration);
      state.threatActorId = player.id;
      actor.aiMood = 'CONFRONTING';
      actor.aiTargetActorId = player.id;
      actor.aiStatusLabel = outcome.statusLabel;
    } else if (outcome.nextMood === 'SCARED') {
      state.easeUpTimer = 0;
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      actor.obeyTimer = 0;
      actor.obeyingPlayer = false;
      actor.obeyOrder = 'NONE';
      actor.obeyMoveMode = 'NONE';
      actor.obeyHandsUp = false;
      actor.obeyUnderThreat = false;
      actor.unwatchedCaptiveTimer = 0;
      actor.sittingBenchId = null;
      actor.sittingSeatIdx = -1;
      actor.movement.releaseBenchSeat(true);
      actor.movement.setCrouchWanted(false);
      state.scaredTimer = Math.max(state.scaredTimer, outcome.duration);
      state.threatActorId = player.id;
      actor.combat.setAttackModeHeld(false);
      actor.aiMood = 'SCARED';
      actor.aiTargetActorId = player.id;
      actor.aiStatusLabel = outcome.statusLabel;
    } else if (outcome.nextMood === 'COMBAT') {
      state.disengagedTargetUntil.delete(player.id);
      state.easeUpTimer = 0;
      state.scaredTimer = 0;
      state.waryTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      actor.obeyTimer = 0;
      actor.obeyingPlayer = false;
      actor.obeyOrder = 'NONE';
      actor.obeyMoveMode = 'NONE';
      actor.obeyHandsUp = false;
      actor.obeyUnderThreat = false;
      actor.unwatchedCaptiveTimer = 0;
      actor.sittingBenchId = null;
      actor.sittingSeatIdx = -1;
      actor.movement.releaseBenchSeat(true);
      actor.movement.setCrouchWanted(false);
      state.aggroTimer = Math.max(state.aggroTimer, outcome.duration);
      state.guardHoldTimer = Math.max(state.guardHoldTimer, 0.55);
      state.threatActorId = player.id;
      actor.aiMood = 'COMBAT';
      actor.aiTargetActorId = player.id;
      actor.aiStatusLabel = outcome.statusLabel;
    }
  }

  public update(
    dt: number,
    player: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    worldTime: number,
    shared?: NpcFrameShared
  ): void {
    const { state, nav, behaviors, perception, combatAi } = this;
    const { actor } = state;
    const mv = actor.movement;
    const actorById = shared?.actorById;

    if (state.attackCooldown > 0) state.attackCooldown = Math.max(0, state.attackCooldown - dt);
    if (state.guardHoldTimer > 0) state.guardHoldTimer = Math.max(0, state.guardHoldTimer - dt);
    if (state.rollCooldown > 0) state.rollCooldown = Math.max(0, state.rollCooldown - dt);
    if (state.counterWindowTimer > 0) {
      state.counterWindowTimer = Math.max(0, state.counterWindowTimer - dt);
    }
    if (state.jumpCooldown > 0) state.jumpCooldown = Math.max(0, state.jumpCooldown - dt);
    if (state.diveCooldown > 0) state.diveCooldown = Math.max(0, state.diveCooldown - dt);
    if (state.crouchHoldTimer > 0) state.crouchHoldTimer = Math.max(0, state.crouchHoldTimer - dt);
    if (state.crouchCooldown > 0) state.crouchCooldown = Math.max(0, state.crouchCooldown - dt);
    if (state.ladderMountCooldown > 0) {
      state.ladderMountCooldown = Math.max(0, state.ladderMountCooldown - dt);
    }
    if (state.steerBiasTimer > 0) state.steerBiasTimer = Math.max(0, state.steerBiasTimer - dt);
    if (state.shoveAnnoyance > 0) state.shoveAnnoyance = Math.max(0, state.shoveAnnoyance - dt * 0.42);
    if (state.easeUpTimer > 0) state.easeUpTimer = Math.max(0, state.easeUpTimer - dt);
    if (state.npcConflictCooldown > 0) {
      state.npcConflictCooldown = Math.max(0, state.npcConflictCooldown - dt);
    }
    if (state.escapeClimbTimer > 0) {
      state.escapeClimbTimer = Math.max(0, state.escapeClimbTimer - dt);
    }
    if (state.targetReevalTimer > 0) {
      state.targetReevalTimer = Math.max(0, state.targetReevalTimer - dt);
    }

    state.strafeFlipTimer -= dt;
    if (state.strafeFlipTimer <= 0) {
      state.strafeFlipTimer = 1.2 + Math.random() * 1.3;
      state.strafeSign = Math.random() < 0.5 ? 1 : -1;
    }

    // Stamina conservation hysteresis (scaled for 230 max stamina)
    if (mv.exhaustedTimer > 0 || mv.stamina < 44) {
      state.conservingStamina = true;
    } else if (mv.stamina >= 98 && mv.exhaustedTimer <= 0) {
      state.conservingStamina = false;
    }

    // While carried over the player's shoulder, freeze autonomous locomotion/combat/revives cleanly
    if (actor.carriedByActorId !== null) {
      clearMovementIntent(actor);
      actor.combat.setAttackModeHeld(false);
      mv.setCrouchWanted(false);
      mv.releaseSprint();
      state.aggroTimer = 0;
      state.scaredTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.combatElapsedTimer = 0;
      state.noExchangeTimer = 0;
      state.unreachableTimer = 0;
      state.comboFollowupsLeft = 0;
      state.threatActorId = null;
      actor.aiTargetActorId = null;
      actor.aiMood = actor.handsTied || actor.obeyingPlayer ? 'WARY' : 'CALM';
      actor.aiStatusLabel = actor.movement.wasted
        ? actor.handsTied
          ? 'KO · TIED'
          : 'KO'
        : actor.handsTied
        ? 'CARRIED · TIED'
        : 'CARRIED';
      return;
    }

    // Knocked-out NPCs drop combat aggro; captives keep remembering captivity and rope restraints upon reviving
    if (mv.wasted) {
      clearMovementIntent(actor);
      actor.combat.setAttackModeHeld(false);
      mv.setCrouchWanted(false);
      state.crouchHoldTimer = 0;
      mv.releaseSprint();
      state.aggroTimer = 0;
      state.scaredTimer = 0;
      state.waryTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.shoveAnnoyance = 0;
      state.npcFrictionTimer = 0;
      state.npcFrictionTargetId = null;
      state.combatElapsedTimer = 0;
      state.noExchangeTimer = 0;
      state.unreachableTimer = 0;
      state.comboFollowupsLeft = 0;
      state.threatActorId = null;
      const wasCaptive = actor.handsTied || actor.obeyingPlayer;
      actor.unwatchedCaptiveTimer = 0;
      if (!wasCaptive) {
        actor.obeyingPlayer = false;
        actor.obeyOrder = 'NONE';
        actor.obeyMoveMode = 'NONE';
        actor.obeyHandsUp = false;
        actor.obeyUnderThreat = false;
        actor.obeyTimer = 0;
      }
      clearAmbientBenchGoal(state, false);
      actor.truceWatchTimer = 0;
      actor.aiMood = wasCaptive ? 'WARY' : 'CALM';
      actor.aiTargetActorId = wasCaptive ? player.id : null;
      actor.aiStatusLabel = actor.handsTied ? 'KO · TIED' : 'KO';
      if (mv.wastedTimer >= 12.0) {
        actor.reviveInPlace();
        state.npcConflictCooldown = 20.0;
        state.conservingStamina = false;
        state.attackCooldown = 1.4;
        if (wasCaptive) {
          state.easeUpTimer = 0;
          state.aggroTimer = 0;
          state.scaredTimer = 0;
          state.confrontTimer = 0;
          state.confrontHostileTimer = 0;
          state.waryTimer = Math.max(state.waryTimer, 2.5);
          state.threatActorId = player.id;
          state.roamInitialized = false;
          actor.obeyingPlayer = true;
          actor.obeyUnderThreat = true;
          actor.obeyTimer = Math.max(actor.obeyTimer, 999);
          if (actor.obeyOrder === 'NONE') actor.obeyOrder = 'STAND';
          if (actor.obeyMoveMode === 'NONE') actor.obeyMoveMode = 'STAND';
          if (actor.handsTied) {
            actor.setHandsTied(true);
            actor.obeyHandsUp = false;
          }
          actor.aiMood = 'WARY';
          actor.aiTargetActorId = player.id;
          actor.aiStatusLabel = actor.handsTied ? 'TIED UP' : 'OBEYING';
          if (actor.bubbleTimer <= 0) {
            actor.say(
              actor.handsTied
                ? "Ugh... I'm still tied up... don't kill me again!"
                : "Alright, alright... I'm not running, just stop hitting me!",
              'scared',
              2.6
            );
          }
        } else {
          state.easeUpTimer = 14.0;
          behaviors.pickRoamPointAwayFrom(mv.pos.x, mv.pos.z, 7.5);
          actor.aiMood = 'CALM';
          actor.aiStatusLabel = 'DONE FIGHTING';
        }
      }
      return;
    }

    const pDx = player.movement.pos.x - mv.pos.x;
    const pDy = player.movement.pos.y - mv.pos.y;
    const pDz = player.movement.pos.z - mv.pos.z;
    const playerDist = Math.hypot(pDx, pDy, pDz);

    // 1. Direct strike received -> CJ always pulls aggro; helper NPC hits only pull aggro if not already fighting CJ
    if (actor.damageReceivedSeq !== state.lastKnownDamageSeq) {
      state.lastKnownDamageSeq = actor.damageReceivedSeq;
      const wasKnocked = actor.lastKnockdownSeq !== state.lastKnownKnockdownSeq;
      if (wasKnocked) {
        state.lastKnownKnockdownSeq = actor.lastKnockdownSeq;
      }
      const attacker = actor.lastAttackerDummyId
        ? findActorById(actor.lastAttackerDummyId, allActors, actorById)
        : player;
      if (attacker && !attacker.movement.wasted && !isFriendlyActor(actor, attacker)) {
        if (attacker.role === 'player') {
          actor.lastHitByPlayerTime = worldTime;
          state.disengagedTargetUntil.delete(attacker.id);
          perception.reactToDirectAttack(attacker, allActors, reputation, wasKnocked, worldTime);
        } else {
          const activelyDuelingCj =
            state.aggroTimer > 0 &&
            state.threatActorId === player.id &&
            !player.movement.wasted &&
            playerDist < 4.5 &&
            worldTime - actor.lastHitByPlayerTime < 4.5;
          if (!activelyDuelingCj || (wasKnocked && playerDist >= 3.0)) {
            state.disengagedTargetUntil.delete(attacker.id);
            perception.reactToDirectAttack(attacker, allActors, reputation, wasKnocked, worldTime);
          }
        }
      }
    }

    // 2. Physical shove / tackle / jump-on / ragdoll collision
    if (actor.impulseReceivedSeq !== state.lastKnownImpulseSeq) {
      state.lastKnownImpulseSeq = actor.impulseReceivedSeq;
      const wasKnocked =
        actor.lastKnockdownSeq !== state.lastKnownKnockdownSeq || actor.lastImpulseKnocked;
      if (wasKnocked) {
        state.lastKnownKnockdownSeq = actor.lastKnockdownSeq;
      }
      const shover = actor.lastAttackerDummyId
        ? findActorById(actor.lastAttackerDummyId, allActors, actorById)
        : perception.findLikelyImpulseSource(allActors, wasKnocked);
      if (shover && !shover.movement.wasted && !isFriendlyActor(actor, shover)) {
        if (shover.role === 'player') {
          if (wasKnocked) {
            actor.lastHitByPlayerTime = worldTime;
            state.disengagedTargetUntil.delete(shover.id);
            perception.reactToRagdoll(shover, allActors, reputation, worldTime);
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
              if (actor.lastImpulseStrength >= 1.75) {
                actor.lastHitByPlayerTime = worldTime;
              }
              perception.reactToShove(shover, allActors, reputation, actor.lastImpulseStrength, worldTime);
            }
          }
        } else if (wasKnocked) {
          const activelyDuelingCj =
            state.aggroTimer > 0 &&
            state.threatActorId === player.id &&
            !player.movement.wasted &&
            playerDist < 3.0 &&
            worldTime - actor.lastHitByPlayerTime < 4.5;
          if (!activelyDuelingCj) {
            state.disengagedTargetUntil.delete(shover.id);
            perception.reactToRagdoll(shover, allActors, reputation, worldTime);
          }
        }
      }
    } else if (actor.lastKnockdownSeq !== state.lastKnownKnockdownSeq) {
      state.lastKnownKnockdownSeq = actor.lastKnockdownSeq;
      const causer = actor.lastAttackerDummyId
        ? findActorById(actor.lastAttackerDummyId, allActors, actorById)
        : perception.findLikelyImpulseSource(allActors, true);
      if (causer && !causer.movement.wasted && !isFriendlyActor(actor, causer)) {
        if (causer.role === 'player') {
          actor.lastHitByPlayerTime = worldTime;
          state.disengagedTargetUntil.delete(causer.id);
          perception.reactToRagdoll(causer, allActors, reputation, worldTime);
        } else {
          const activelyDuelingCj =
            state.aggroTimer > 0 &&
            state.threatActorId === player.id &&
            !player.movement.wasted &&
            playerDist < 3.0 &&
            worldTime - actor.lastHitByPlayerTime < 4.5;
          if (!activelyDuelingCj) {
            state.disengagedTargetUntil.delete(causer.id);
            perception.reactToRagdoll(causer, allActors, reputation, worldTime);
          }
        }
      }
    }

    // 2b. High-speed collision shoulder-check from the player
    perception.checkStandingShoulderBumps(allActors, reputation, worldTime);
    if (shared && (actor.aiMood === 'COMBAT' || mv.ragdollState.active)) {
      shared.anyGroupActivity = true;
    }

    // 3. Friend / Group Ally defense against player threats
    perception.checkGroupFriendReaction(allActors, player, reputation, worldTime, shared);

    // 4. Bystander & intimidation reactions to the player
    perception.evaluateEnvironmentalReactions(dt, allActors, reputation, worldTime, shared);
    if (shared && actor.aiMood === 'COMBAT') {
      shared.anyGroupActivity = true;
    }

    if (state.aggroTimer > 0) state.aggroTimer = Math.max(0, state.aggroTimer - dt);
    if (state.scaredTimer > 0) {
      let scaredDecay = dt;
      if (state.threatActorId) {
        const threatCheck = findActorById(state.threatActorId, allActors, actorById);
        if (threatCheck && !threatCheck.movement.wasted) {
          const tDist = threatCheck.movement.pos.distanceTo(mv.pos);
          const threatChasing =
            threatCheck.aiTargetActorId === actor.id ||
            (tDist < 9.0 &&
              (threatCheck.combat.attackModeActive || threatCheck.combat.punchTimer > 0));
          if (tDist > 10.5 && !threatChasing) {
            scaredDecay = dt * 2.1;
          }
        }
      }
      state.scaredTimer = Math.max(0, state.scaredTimer - scaredDecay);
    }
    if (state.waryTimer > 0) state.waryTimer = Math.max(0, state.waryTimer - dt);

    // Clear combat & ease up when opponent is knocked out or already backed down
    const threatActor = findActorById(state.threatActorId, allActors, actorById);
    const wasInCombat = state.aggroTimer > 0;
    const nowPerfEase = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const playerTargetingThreat =
      actor.groupId === 'player_lks' &&
      !player.movement.wasted &&
      Boolean(threatActor) &&
      ((reputation.lastPlayerTargetId === threatActor!.id &&
        worldTime - reputation.lastPlayerTargetTime < 8.0) ||
        (player.combat.punchTimer > 0 &&
          player.combat.lockedTargetDummy?.id === threatActor!.id) ||
        (threatActor!.lastAttackerDummyId === player.id &&
          nowPerfEase - threatActor!.lastHitTimestamp < 8.0));
    if (
      !threatActor ||
      threatActor.movement.wasted ||
      threatActor.carriedByActorId !== null ||
      (wasInCombat && threatActor.postKoPeaceTimer > 8.0 && !playerTargetingThreat)
    ) {
      if (wasInCombat && threatActor) {
        perception.enterEaseUp(threatActor.movement.pos.x, threatActor.movement.pos.z, 9.0, 'EASING UP');
      } else {
        state.aggroTimer = 0;
        state.confrontTimer = 0;
        state.confrontHostileTimer = 0;
        state.combatElapsedTimer = 0;
        state.noExchangeTimer = 0;
        state.unreachableTimer = 0;
        state.npcFrictionTimer = 0;
        state.npcFrictionTargetId = null;
        if (state.scaredTimer > 1.5) state.scaredTimer = 1.5;
      }
    }

    // Periodically rebalance target onto an unengaged hostile enemy so teammates don't all pile on 1 guy
    if (state.aggroTimer > 0 && state.targetReevalTimer <= 0 && threatActor) {
      state.targetReevalTimer = 0.85;
      perception.maybeRebalanceCombatTarget(
        threatActor,
        allActors,
        player,
        reputation,
        worldTime,
        shared
      );
    }

    // Wait out ragdoll / get-up
    if (mv.ragdollState.active) {
      clearAmbientBenchGoal(state, false);
      clearMovementIntent(actor);
      actor.combat.setAttackModeHeld(false);
      mv.setCrouchWanted(false);
      state.crouchHoldTimer = 0;
      mv.releaseSprint();
      return;
    }

    // Determine active priority state: COMBAT > SCARED > CONFRONTING > WARY > PATROL/IDLE
    if (actor.handsTied && state.aggroTimer > 0) {
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      if (!actor.obeyingPlayer) {
        state.scaredTimer = Math.max(state.scaredTimer, 6.0);
      }
      actor.combat.setAttackModeHeld(false);
    }
    let combatTarget = actor.handsTied ? null : perception.pickCombatTarget(allActors, actorById);
    let liveThreat = findActorById(state.threatActorId, allActors, actorById);
    // Captive break-free / ambush when player gets ragdolled, attacked by someone else, or looks away
    if (actor.obeyingPlayer && actor.obeyUnderThreat && !combatTarget && state.scaredTimer <= 0) {
      const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
      const playerAttackedByOther = Boolean(
        player.lastAttackerDummyId &&
          player.lastAttackerDummyId !== actor.id &&
          nowPerf - player.lastHitTimestamp < 2.2
      );
      const playerCompromised =
        !player.movement.wasted && (player.movement.ragdollState.active || playerAttackedByOther);

      let captiveBreaksFree = false;
      let ambushReason = false;

      if (playerCompromised) {
        captiveBreaksFree = true;
        ambushReason = true;
      } else if (!player.movement.wasted) {
        const distXZ = Math.hypot(pDx, pDz);
        const aimLen = Math.hypot(player.intent.aimDir.x, player.intent.aimDir.z) || 1;
        const camLookDot =
          distXZ > 1e-4
            ? ((-pDx * player.intent.aimDir.x - pDz * player.intent.aimDir.z) /
                (distXZ * aimLen))
            : 1;
        const bodyFwdX = Math.sin(player.movement.currentRotation);
        const bodyFwdZ = Math.cos(player.movement.currentRotation);
        const bodyLookDot =
          distXZ > 1e-4 ? (-pDx * bodyFwdX - pDz * bodyFwdZ) / distXZ : 1;
        const playerWatching =
          distXZ < 1.25 ||
          (player.combat.attackModeHeld && camLookDot > 0.32) ||
          camLookDot > 0.30 ||
          bodyLookDot > 0.40;

        if (!playerWatching) {
          actor.unwatchedCaptiveTimer += dt * (actor.handsTied ? 0.25 : 1.0);
          if (actor.unwatchedCaptiveTimer >= actor.unwatchedEscapeThreshold) {
            captiveBreaksFree = true;
            ambushReason = false;
          }
        } else {
          actor.unwatchedCaptiveTimer = Math.max(0, actor.unwatchedCaptiveTimer - dt * 1.8);
        }
      }

      if (captiveBreaksFree) {
        actor.obeyingPlayer = false;
        actor.obeyOrder = 'NONE';
        actor.obeyMoveMode = 'NONE';
        actor.obeyHandsUp = false;
        actor.obeyUnderThreat = false;
        actor.unwatchedCaptiveTimer = 0;
        actor.obeyTimer = 0;
        actor.sittingBenchId = null;
        actor.sittingSeatIdx = -1;
        mv.releaseBenchSeat(true);
        mv.setCrouchWanted(false);

        const canAmbush =
          !actor.handsTied &&
          (actor.temperament === 'aggressive' ||
            actor.personality === 'proud' ||
            (actor.personality === 'grumpy' && Math.random() < 0.72) ||
            (ambushReason && actor.temperament === 'balanced' && actor.bravery >= 0.5 && Math.random() < 0.5)) &&
          mv.health > mv.maxHealth * 0.35 &&
          playerDist < 8.5;

        if (canAmbush) {
          state.easeUpTimer = 0;
          state.scaredTimer = 0;
          state.waryTimer = 0;
          state.aggroTimer = 14.0;
          state.guardHoldTimer = 0.45;
          state.threatActorId = player.id;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'AMBUSHING';
          actor.aiTargetActorId = player.id;
          actor.say(
            ambushReason ? "You're open—now you're mine!" : "Shouldn't have turned your back!",
            'hostile',
            2.4
          );
          combatTarget = player;
        } else {
          state.aggroTimer = 0;
          state.waryTimer = 0;
          state.scaredTimer = 9.0;
          state.threatActorId = player.id;
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = 'ESCAPING';
          actor.aiTargetActorId = player.id;
          actor.say(
            ambushReason ? "Now's my chance—I'm out!" : "I'm outta here!",
            'scared',
            2.3
          );
        }
      }
    }

    if (actor.obeyingPlayer) {
      const isFollowing = actor.obeyMoveMode === 'FOLLOW' || actor.obeyOrder === 'FOLLOW';
      const isSitting = actor.obeyMoveMode === 'SIT' || actor.obeyOrder === 'SIT';
      const hasHandsUp = actor.obeyHandsUp || actor.obeyOrder === 'HANDS_UP';
      const releaseDist = actor.handsTied ? Infinity : isFollowing ? 26.0 : 15.5;
      if (combatTarget || state.scaredTimer > 0 || player.movement.wasted || playerDist > releaseDist) {
        actor.obeyingPlayer = false;
        actor.obeyOrder = 'NONE';
        actor.obeyMoveMode = 'NONE';
        actor.obeyHandsUp = false;
        actor.obeyUnderThreat = false;
        actor.unwatchedCaptiveTimer = 0;
        actor.obeyTimer = 0;
        actor.sittingBenchId = null;
        actor.sittingSeatIdx = -1;
        mv.releaseBenchSeat(true);
        mv.setCrouchWanted(false);
        if (!combatTarget && state.scaredTimer <= 0) {
          state.waryTimer = 0;
          state.threatActorId = null;
          liveThreat = null;
          actor.aiMood = 'CALM';
          actor.aiStatusLabel = actor.handsTied ? 'TIED UP' : 'FREE TO GO';
          behaviors.pickRoamPointAwayFrom(player.movement.pos.x, player.movement.pos.z, 10.5);
          state.roamPauseTimer = 0;
        }
      } else {
        state.waryTimer = Math.max(state.waryTimer, 0.5);
        state.threatActorId = player.id;
        liveThreat = player;
        if (actor.handsTied) {
          if (isFollowing) {
            actor.aiStatusLabel = 'FOLLOWING · TIED';
          } else if (isSitting) {
            actor.aiStatusLabel = 'SITTING · TIED';
          } else {
            actor.aiStatusLabel = 'TIED UP';
          }
        } else if (isFollowing && hasHandsUp) {
          actor.aiStatusLabel = 'FOLLOWING · HANDS UP';
        } else if (isSitting && hasHandsUp) {
          actor.aiStatusLabel = 'SITTING · HANDS UP';
        } else if (isFollowing) {
          actor.aiStatusLabel = 'FOLLOWING';
        } else if (isSitting) {
          actor.aiStatusLabel = 'SITTING';
        } else if (hasHandsUp) {
          actor.aiStatusLabel = 'HANDS UP';
        } else {
          actor.aiStatusLabel = 'OBEYING';
        }
      }
    } else if (!combatTarget && actor.obeyTimer > 0 && state.scaredTimer <= 0) {
      state.waryTimer = Math.max(state.waryTimer, 0.25);
      if (!state.threatActorId) state.threatActorId = player.id;
      actor.aiStatusLabel = 'OBEYING';
    } else if (
      !combatTarget &&
      worldTime < actor.defusedAfterFightUntil &&
      playerDist < 12.5 &&
      !player.movement.wasted &&
      state.scaredTimer <= 0
    ) {
      state.waryTimer = Math.max(state.waryTimer, 0.5);
      state.threatActorId = player.id;
      liveThreat = player;
      actor.aiStatusLabel = 'WATCHING YOU';
    }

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
    } else if (state.scaredTimer > 0 && liveThreat) {
      state.combatElapsedTimer = 0;
      state.noExchangeTimer = 0;
      state.unreachableTimer = 0;
      actor.aiTargetActorId = liveThreat.id;
      if (actor.aiMood !== 'CORNERED') {
        actor.aiMood = 'SCARED';
      }
      if (!actor.aiStatusLabel || actor.aiStatusLabel === 'HOSTILE') {
        actor.aiStatusLabel = 'SCARED';
      }
    } else if (
      state.confrontHostileTimer > 0 &&
      liveThreat &&
      !liveThreat.movement.wasted &&
      liveThreat.carriedByActorId === null
    ) {
      state.combatElapsedTimer = 0;
      state.noExchangeTimer = 0;
      state.unreachableTimer = 0;
      actor.aiMood = 'CONFRONTING';
      actor.aiTargetActorId = liveThreat.id;
      if (!actor.aiStatusLabel || actor.aiStatusLabel === 'CALM') {
        actor.aiStatusLabel = liveThreat.id === player.id ? 'CONFRONTING' : 'BEEFING';
      }
    } else if (
      state.waryTimer > 0 &&
      liveThreat &&
      !liveThreat.movement.wasted &&
      liveThreat.carriedByActorId === null
    ) {
      state.combatElapsedTimer = 0;
      state.noExchangeTimer = 0;
      state.unreachableTimer = 0;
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
      state.combatElapsedTimer = 0;
      state.noExchangeTimer = 0;
      state.unreachableTimer = 0;
      actor.aiMood = 'CALM';
      actor.aiTargetActorId = null;
      if (actor.aiStatusLabel === 'FREE TO GO' || actor.aiStatusLabel === 'WALKING AWAY') {
        if (state.easeUpTimer <= 0) {
          actor.aiStatusLabel = actor.handsTied ? 'TIED UP' : '';
        }
      } else {
        actor.aiStatusLabel = actor.handsTied
          ? 'TIED UP'
          : actor.postKoPeaceTimer > 8.0
          ? 'DONE FIGHTING'
          : state.easeUpTimer > 0
          ? 'EASING UP'
          : '';
      }
    }

    if (mv.activeLadder) {
      nav.updateActiveLadderClimb(combatTarget, actor.aiMood === 'SCARED' ? liveThreat : null);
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

    if (actor.aiMood !== 'CALM' && state.ambientBenchId !== null) {
      clearAmbientBenchGoal(state, true);
    }

    if (combatTarget) {
      combatAi.updateCombatAndPursuit(dt, combatTarget, allActors, player, worldTime, shared);
    } else if (actor.aiMood === 'SCARED' && liveThreat) {
      behaviors.updateScaredBehavior(dt, liveThreat);
    } else if (actor.aiMood === 'CONFRONTING' && liveThreat) {
      behaviors.updateConfrontBehavior(dt, liveThreat);
    } else if (actor.aiMood === 'WARY' && liveThreat) {
      behaviors.updateWaryBehavior(dt, liveThreat, playerDist);
    } else {
      behaviors.updateCalmIdle(dt, player, allActors, actorById);
    }
  }
}
