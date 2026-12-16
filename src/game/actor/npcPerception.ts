import * as THREE from 'three';
import { NpcBehaviorSystem } from './npcBehaviors';
import {
  findActorById,
  isActorFacingPoint,
  isFriendlyActor,
  isRivalGang,
  isTargetDisengaged,
  NpcBrainState,
  NpcFrameShared,
} from './npcBrainState';
import { PedActor } from './pedActor';
import { PlayerReputationState } from './types';

/**
 * Handles NPC threat perception, fear scoring, direct/ragdoll/shove reactions,
 * bystander witness & friction escalation, group/crew defense, and target spreading.
 */
export class NpcPerceptionSystem {
  private readonly state: NpcBrainState;
  private readonly behaviors: NpcBehaviorSystem;
  private readonly tmpHostiles: PedActor[] = [];
  private readonly tmpSeenIds = new Set<string>();
  private readonly tmpHostileGroups = new Set<string>();

  constructor(state: NpcBrainState, behaviors: NpcBehaviorSystem) {
    this.state = state;
    this.behaviors = behaviors;
  }

  public countNearbyGroupAllies(allActors: readonly PedActor[], maxDist = 14): number {
    const { actor } = this.state;
    let count = 0;
    const selfPos = actor.movement.pos;
    const maxDistSq = maxDist * maxDist;
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (other === actor || other.groupId !== actor.groupId || other.movement.wasted) continue;
      const oPos = other.movement.pos;
      const dx = oPos.x - selfPos.x;
      const dy = oPos.y - selfPos.y;
      const dz = oPos.z - selfPos.z;
      if (dx * dx + dy * dy + dz * dz <= maxDistSq) count++;
    }
    return count;
  }

  public computeFearScore(
    threat: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState
  ): number {
    const { actor } = this.state;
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

  public enterEaseUp(
    awayX: number,
    awayZ: number,
    duration: number,
    label: string,
    disengagedTargetId?: string,
    worldTime?: number
  ): void {
    const { state } = this;
    const { actor } = state;
    if (disengagedTargetId && worldTime !== undefined) {
      state.disengagedTargetUntil.set(disengagedTargetId, worldTime + 18.0);
    }
    state.aggroTimer = 0;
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
    state.easeUpTimer = Math.max(state.easeUpTimer, duration);
    state.npcConflictCooldown = Math.max(state.npcConflictCooldown, duration + 10.0);
    actor.combat.setAttackModeHeld(false);
    actor.movement.releaseSprint();
    actor.aiMood = 'CALM';
    actor.aiTargetActorId = null;
    actor.aiStatusLabel = label;
    this.behaviors.pickRoamPointAwayFrom(awayX, awayZ, 7.0);
  }

  public findLikelyImpulseSource(
    allActors: readonly PedActor[],
    isRagdoll = false
  ): PedActor | null {
    const { actor } = this.state;
    const selfPos = actor.movement.pos;
    const impX = actor.lastImpulseDirX;
    const impZ = actor.lastImpulseDirZ;
    const impLen = Math.hypot(impX, impZ);
    let best: PedActor | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (other === actor || other.movement.wasted || isFriendlyActor(actor, other)) continue;
      if (Math.abs(other.movement.pos.y - selfPos.y) > 2.0) continue;
      const dx = selfPos.x - other.movement.pos.x;
      const dz = selfPos.z - other.movement.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist >= 3.25) continue;

      const nx = dist > 1e-3 ? dx / dist : 0;
      const nz = dist > 1e-3 ? dz / dist : 0;
      const otherIntoMe = other.movement.vel.x * nx + other.movement.vel.z * nz;
      const meIntoOther = -(actor.movement.vel.x * nx + actor.movement.vel.z * nz);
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

  public checkStandingShoulderBumps(
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    worldTime: number
  ): void {
    const { state } = this;
    const { actor } = state;
    const mv = actor.movement;
    if (
      actor.aiMood === 'COMBAT' ||
      state.easeUpTimer > 0 ||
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
        other.role !== 'player' ||
        isFriendlyActor(actor, other) ||
        other.movement.wasted ||
        other.movement.ragdollState.active ||
        other.postKoPeaceTimer > 0
      ) {
        continue;
      }

      const otherSpd = other.movement.lastResolvedSpeed;
      const otherBarging = other.movement.doorBargeTimer > 0;
      if (!otherBarging && otherSpd < 3.85) continue;

      const dy = Math.abs(other.movement.pos.y - mv.pos.y);
      if (dy > 1.0) continue;
      const dx = mv.pos.x - other.movement.pos.x;
      const dz = mv.pos.z - other.movement.pos.z;
      const distXZSq = dx * dx + dz * dz;
      if (distXZSq > 0.6084) continue;

      const distXZ = Math.sqrt(distXZSq);
      const invDist = distXZ > 1e-3 ? 1 / distXZ : 0;
      const nDx = dx * invDist;
      const nDz = dz * invDist;
      const otherIntoSpeed = other.movement.vel.x * nDx + other.movement.vel.z * nDz;
      const myIntoSpeed = -(mv.vel.x * nDx + mv.vel.z * nDz);
      if (!otherBarging) {
        if (otherIntoSpeed < 2.85) continue;
        if (myIntoSpeed > 0.65 || otherIntoSpeed <= myIntoSpeed + 0.85) continue;
      }

      const nextAllowed = state.bumpCooldownByActor.get(other.id) ?? 0;
      if (worldTime < nextAllowed) continue;
      state.bumpCooldownByActor.set(other.id, worldTime + 2.2);
      this.reactToShove(other, allActors, reputation, Math.max(1.8, otherSpd * 0.55));
      return;
    }
  }

  public reactToDirectAttack(
    attacker: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    wasKnockedDown = false,
    worldTime = -999
  ): void {
    const { state } = this;
    const { actor } = state;
    if (isFriendlyActor(actor, attacker)) return;

    if (
      attacker.role === 'player' &&
      (worldTime < actor.defusedAfterFightUntil ||
        actor.truceWatchTimer > 0 ||
        actor.aiStatusLabel === 'WATCHING YOU' ||
        actor.aiStatusLabel === 'TRYING TO DEFUSE')
    ) {
      actor.defusedAfterFightUntil = -999;
      actor.truceWatchTimer = 0;
      actor.betrayedTruceUntil = worldTime + 22.0;
      actor.postFightDefusesUsed = Math.min(2, actor.postFightDefusesUsed + 1);
      actor.obeyTimer = 0;
      actor.obeyingPlayer = false;
      actor.obeyOrder = 'NONE';
      state.easeUpTimer = 0;
      state.scaredTimer = 0;
      state.waryTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.aggroTimer = 22.0;
      state.guardHoldTimer = 0.95;
      state.attackCooldown = 0.08;
      state.threatActorId = attacker.id;
      actor.aiMood = 'COMBAT';
      actor.aiStatusLabel = 'BETRAYED';
      actor.aiTargetActorId = attacker.id;
      if (!actor.movement.ragdollState.active && actor.bubbleTimer <= 0) {
        actor.say('Cheap shot!! You called peace and swung?!', 'hostile', 2.6);
        actor.triggerGesture('THREATEN_FINGER', 1.0, 1.0);
      }
      return;
    }

    // Keep focus on player while actively dueling up close, but still respond when an ally engages or knocks us down
    if (attacker.role !== 'player') {
      const cj = findActorById('player_cj', allActors);
      const cjDist =
        cj && !cj.movement.wasted ? cj.movement.pos.distanceTo(actor.movement.pos) : Infinity;
      const duelingCj =
        state.aggroTimer > 0 &&
        state.threatActorId === 'player_cj' &&
        cjDist < 4.5 &&
        !wasKnockedDown;
      if (duelingCj) return;
    }

    // Tied or post-KO obeying captives stay captive instead of breaking free to sprint away
    if (actor.handsTied || (actor.obeyingPlayer && actor.postKoPeaceTimer > 0 && actor.timesKnockedOut >= 1)) {
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      if (actor.obeyingPlayer) {
        state.scaredTimer = 0;
        state.waryTimer = Math.max(state.waryTimer, 2.5);
        state.threatActorId = 'player_cj';
        actor.obeyTimer = Math.max(actor.obeyTimer, 999);
        if (!actor.handsTied) actor.obeyHandsUp = true;
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = actor.handsTied ? 'TIED UP' : 'OBEYING';
        actor.aiTargetActorId = 'player_cj';
        if (actor.bubbleTimer <= 0) {
          actor.say(
            actor.handsTied ? "Please! My hands are tied!" : "Ow—alright, I'm not moving!",
            'scared',
            2.2
          );
        }
      } else {
        state.threatActorId = attacker.id;
        state.scaredTimer = Math.max(state.scaredTimer, 8.0);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'TIED UP';
        actor.aiTargetActorId = attacker.id;
      }
      return;
    }

    // If this NPC was already knocked out recently, don't keep fighting — disengage/escape!
    if (actor.postKoPeaceTimer > 0 && actor.timesKnockedOut >= 1) {
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.threatActorId = attacker.id;
      state.scaredTimer = Math.max(state.scaredTimer, 10.0);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'DONE FIGHTING';
      actor.aiTargetActorId = attacker.id;
      return;
    }

    state.easeUpTimer = 0;
    state.npcFrictionTimer = 0;
    state.npcFrictionTargetId = null;
    state.threatActorId = attacker.id;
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
      state.aggroTimer = 0;
      state.scaredTimer = 10.5;
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = wasKnockedDown ? 'PANICKED' : 'FLEEING';
      actor.aiTargetActorId = attacker.id;
    } else {
      state.scaredTimer = 0;
      state.aggroTimer = actor.temperament === 'aggressive' ? 14.5 : 12.0;
      state.guardHoldTimer = 0.68;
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

  public reactToRagdoll(
    causer: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    worldTime = -999
  ): void {
    const { state } = this;
    const { actor } = state;
    if (isFriendlyActor(actor, causer)) return;

    if (
      causer.role === 'player' &&
      (worldTime < actor.defusedAfterFightUntil ||
        actor.truceWatchTimer > 0 ||
        actor.aiStatusLabel === 'WATCHING YOU' ||
        actor.aiStatusLabel === 'TRYING TO DEFUSE')
    ) {
      actor.defusedAfterFightUntil = -999;
      actor.truceWatchTimer = 0;
      actor.betrayedTruceUntil = worldTime + 22.0;
      actor.postFightDefusesUsed = Math.min(2, actor.postFightDefusesUsed + 1);
      actor.obeyTimer = 0;
      actor.obeyingPlayer = false;
      actor.obeyOrder = 'NONE';
      state.easeUpTimer = 0;
      state.scaredTimer = 0;
      state.waryTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.aggroTimer = 22.0;
      state.guardHoldTimer = 0.95;
      state.attackCooldown = 0.08;
      state.threatActorId = causer.id;
      actor.aiMood = 'COMBAT';
      actor.aiStatusLabel = 'BETRAYED';
      actor.aiTargetActorId = causer.id;
      return;
    }

    if (causer.role !== 'player') {
      const cj = findActorById('player_cj', allActors);
      const cjDist =
        cj && !cj.movement.wasted ? cj.movement.pos.distanceTo(actor.movement.pos) : Infinity;
      if (state.aggroTimer > 0 && state.threatActorId === 'player_cj' && cjDist < 3.0) {
        return;
      }
    }

    if (actor.handsTied || (actor.obeyingPlayer && actor.postKoPeaceTimer > 0 && actor.timesKnockedOut >= 1)) {
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      if (actor.obeyingPlayer) {
        state.scaredTimer = 0;
        state.waryTimer = Math.max(state.waryTimer, 2.5);
        state.threatActorId = 'player_cj';
        actor.obeyTimer = Math.max(actor.obeyTimer, 999);
        if (!actor.handsTied) actor.obeyHandsUp = true;
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = actor.handsTied ? 'TIED UP' : 'OBEYING';
        actor.aiTargetActorId = 'player_cj';
      } else {
        state.threatActorId = causer.id;
        state.scaredTimer = Math.max(state.scaredTimer, 8.0);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'TIED UP';
        actor.aiTargetActorId = causer.id;
      }
      return;
    }

    if (actor.postKoPeaceTimer > 0 && actor.timesKnockedOut >= 1) {
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.threatActorId = causer.id;
      state.scaredTimer = Math.max(state.scaredTimer, 10.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'DONE FIGHTING';
      actor.aiTargetActorId = causer.id;
      return;
    }

    state.easeUpTimer = 0;
    state.npcFrictionTimer = 0;
    state.npcFrictionTargetId = null;
    state.threatActorId = causer.id;
    const fear = this.computeFearScore(causer, allActors, reputation);
    const hpRatio = actor.movement.health / Math.max(1, actor.movement.maxHealth);

    const shouldFlee =
      actor.temperament === 'timid'
        ? !(actor.timesKnockedOut === 0 && hpRatio > 0.72 && fear < 0.44 && Math.random() < 0.25)
        : actor.temperament === 'balanced'
        ? fear > 0.66 || hpRatio < 0.30 || actor.timesKnockedOut >= 1
        : hpRatio < 0.20 && fear > 0.78;

    if (shouldFlee) {
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.scaredTimer = Math.max(state.scaredTimer, 10.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = actor.temperament === 'timid' ? 'PANICKED' : 'FLEEING';
      actor.aiTargetActorId = causer.id;
    } else {
      state.scaredTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.aggroTimer = Math.max(
        state.aggroTimer,
        actor.temperament === 'aggressive' ? 14.0 : 12.0
      );
      state.guardHoldTimer = 0.65;
      actor.aiMood = 'COMBAT';
      actor.aiStatusLabel =
        actor.temperament === 'aggressive' && actor.role !== 'civilian_npc' ? 'ENRAGED' : 'MAD';
      actor.aiTargetActorId = causer.id;
    }
  }

  public reactToShove(
    shover: PedActor,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    strength = 2.0,
    worldTime = -999
  ): void {
    const { state } = this;
    const { actor } = state;
    if (shover.role !== 'player' || isFriendlyActor(actor, shover)) return;
    if (actor.aiMood === 'COMBAT') return;

    if (
      (worldTime < actor.defusedAfterFightUntil ||
        actor.truceWatchTimer > 0 ||
        actor.aiStatusLabel === 'WATCHING YOU') &&
      strength >= 1.5
    ) {
      actor.defusedAfterFightUntil = -999;
      actor.truceWatchTimer = 0;
      actor.betrayedTruceUntil = worldTime + 22.0;
      actor.postFightDefusesUsed = Math.min(2, actor.postFightDefusesUsed + 1);
      actor.obeyTimer = 0;
      actor.obeyingPlayer = false;
      actor.obeyOrder = 'NONE';
      state.easeUpTimer = 0;
      state.scaredTimer = 0;
      state.waryTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.aggroTimer = 22.0;
      state.guardHoldTimer = 0.95;
      state.attackCooldown = 0.08;
      state.threatActorId = shover.id;
      actor.aiMood = 'COMBAT';
      actor.aiStatusLabel = 'BETRAYED';
      actor.aiTargetActorId = shover.id;
      if (actor.bubbleTimer <= 0) {
        actor.say('Thought we called peace?! Watch this!', 'hostile', 2.4);
      }
      return;
    }

    if (actor.handsTied || actor.obeyingPlayer) {
      state.aggroTimer = 0;
      if (actor.obeyingPlayer) {
        state.scaredTimer = 0;
        state.waryTimer = Math.max(state.waryTimer, 2.0);
        state.threatActorId = shover.id;
        actor.aiMood = 'WARY';
      } else {
        state.threatActorId = shover.id;
        state.scaredTimer = Math.max(state.scaredTimer, 5.5);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'TIED UP';
      }
      return;
    }

    if (actor.postKoPeaceTimer > 0) {
      state.threatActorId = shover.id;
      state.scaredTimer = Math.max(state.scaredTimer, 5.5);
      actor.aiMood = 'SCARED';
      actor.aiStatusLabel = 'BACKING OFF';
      return;
    }

    const annoyanceGain = strength >= 2.6 ? 1.0 : 0.6;
    state.shoveAnnoyance += annoyanceGain;
    state.threatActorId = shover.id;
    const fear = this.computeFearScore(shover, allActors, reputation);

    if (actor.temperament === 'timid' || fear > 0.72) {
      if (strength >= 3.25 || state.shoveAnnoyance >= 1.25) {
        state.easeUpTimer = 0;
        state.scaredTimer = Math.max(state.scaredTimer, 5.5);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'STARTLED';
        if (actor.bubbleTimer <= 0) {
          actor.say('Whoa! Watch out!', 'scared', 2.2);
          actor.triggerGesture('HANDS_UP', 0.9, 0.9);
        }
      } else {
        state.waryTimer = Math.max(state.waryTimer, 2.8);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'STARTLED';
        if (actor.bubbleTimer <= 0) {
          actor.say('Hey, easy there!', 'neutral', 2.0);
          actor.triggerGesture('SHRUG', 0.85, 0.85);
        }
      }
    } else if (actor.temperament === 'aggressive') {
      if (state.shoveAnnoyance >= 2.1) {
        state.easeUpTimer = 0;
        state.aggroTimer = 12.0;
        state.guardHoldTimer = 0.55;
        actor.aiMood = 'COMBAT';
        actor.aiStatusLabel = actor.role === 'civilian_npc' ? 'MAD' : 'HOSTILE';
        actor.aiTargetActorId = shover.id;
        if (actor.bubbleTimer <= 0) {
          actor.say('Alright, you asked for it!', 'hostile', 2.2);
        }
      } else if (state.shoveAnnoyance >= 1.05) {
        state.easeUpTimer = 0;
        state.confrontHostileTimer = Math.max(state.confrontHostileTimer, 2.6);
        actor.aiMood = 'CONFRONTING';
        actor.aiStatusLabel = shover.id === 'player_cj' ? 'CONFRONTING' : 'BEEFING';
        if (actor.bubbleTimer <= 0) {
          actor.say('Watch where you bumping, fool!', 'hostile', 2.2);
          actor.triggerGesture('POINT', 0.9, 0.9);
        }
      } else {
        state.waryTimer = Math.max(state.waryTimer, 3.0);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'ANNOYED';
        if (actor.bubbleTimer <= 0) {
          actor.say('Watch it!', 'neutral', 1.9);
          actor.triggerGesture('DISMISS', 0.8, 0.85);
        }
      }
    } else {
      const fightThreshold = THREE.MathUtils.lerp(2.75, 1.85, actor.bravery);
      if (state.shoveAnnoyance >= fightThreshold) {
        state.easeUpTimer = 0;
        state.aggroTimer = 11.0;
        state.guardHoldTimer = 0.52;
        actor.aiMood = 'COMBAT';
        actor.aiStatusLabel = 'MAD';
        actor.aiTargetActorId = shover.id;
        if (actor.bubbleTimer <= 0) {
          actor.say('Quit pushing me!', 'hostile', 2.2);
        }
      } else if (actor.bravery >= 0.55 && state.shoveAnnoyance >= 1.15) {
        state.easeUpTimer = 0;
        state.confrontHostileTimer = Math.max(state.confrontHostileTimer, 2.4);
        actor.aiMood = 'CONFRONTING';
        actor.aiStatusLabel = 'MAD';
        if (actor.bubbleTimer <= 0) {
          actor.say('Hey, back up a step!', 'hostile', 2.1);
          actor.triggerGesture('POINT', 0.9, 0.85);
        }
      } else {
        state.waryTimer = Math.max(state.waryTimer, 4.0);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'ANNOYED';
        if (actor.bubbleTimer <= 0) {
          actor.say('Whoa, watch your step.', 'neutral', 1.9);
          actor.triggerGesture('CALM_PALMS', 0.85, 0.8);
        }
      }
    }
  }

  public countFriendlyAttackersOn(
    targetId: string,
    allActors: readonly PedActor[],
    player: PedActor,
    excludeSelf = true,
    nowPerf = performance.now() * 0.001
  ): number {
    const { actor } = this.state;
    const groupId = actor.groupId;
    if (!groupId) return 0;
    let count = 0;
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (excludeSelf && other === actor) continue;
      if (
        other.groupId !== groupId ||
        other.movement.wasted ||
        other.carriedByActorId !== null ||
        other.postKoPeaceTimer > 0 ||
        other.obeyingPlayer ||
        other.handsTied
      ) {
        continue;
      }
      if (other.id === player.id) {
        const playerEngaged =
          (player.combat.attackModeActive || player.combat.punchTimer > 0) &&
          (player.combat.lockedTargetDummy?.id === targetId ||
            (player.lastAttackerDummyId === targetId &&
              nowPerf - player.lastHitTimestamp < 3.5));
        if (playerEngaged) count++;
      } else if (other.aiMood === 'COMBAT' && other.aiTargetActorId === targetId) {
        count++;
      }
    }
    return count;
  }

  public countCloserMeleeAttackers(
    target: PedActor,
    allActors: readonly PedActor[],
    player: PedActor
  ): number {
    const { actor } = this.state;
    const groupId = actor.groupId;
    if (!groupId) return 0;
    const tPos = target.movement.pos;
    const selfDist = tPos.distanceTo(actor.movement.pos);
    let count = 0;

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (other === actor || other.groupId !== groupId) continue;
      if (
        other.movement.wasted ||
        other.carriedByActorId !== null ||
        other.postKoPeaceTimer > 0 ||
        other.obeyingPlayer ||
        other.handsTied
      ) {
        continue;
      }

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

  public pickSpreadEnemyCandidate(
    candidates: readonly PedActor[],
    allActors: readonly PedActor[],
    player: PedActor,
    worldTime: number,
    nowPerf = performance.now() * 0.001
  ): PedActor | null {
    const { state } = this;
    const { actor } = state;
    const selfPos = actor.movement.pos;
    let best: PedActor | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (
        c.movement.wasted ||
        c.carriedByActorId !== null ||
        (c.handsTied && c.aiMood !== 'COMBAT') ||
        isFriendlyActor(actor, c) ||
        (c.postKoPeaceTimer > 0 && c.aiMood !== 'COMBAT' && c.combat.punchTimer <= 0)
      ) {
        continue;
      }

      const attackers = this.countFriendlyAttackersOn(c.id, allActors, player, true, nowPerf);
      const dist = c.movement.pos.distanceTo(selfPos);
      let score = -dist * 0.55;

      if (c.id === player.id) {
        score += attackers === 0 ? 6.0 : attackers === 1 ? 1.5 : -6.0;
      }
      if (attackers === 0) {
        score += 9.5;
      } else if (attackers === 1) {
        score += 2.5;
      } else {
        score -= 9.0 * (attackers - 1);
      }

      if (c.aiMood === 'COMBAT' && c.aiTargetActorId === actor.id) {
        score += 7.5;
      }
      if (c.id === actor.lastAttackerDummyId && nowPerf - actor.lastHitTimestamp < 4.5) {
        score += 6.0;
      }
      if (c.id === state.threatActorId && attackers <= 1) {
        score += 2.5;
      }

      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  public collectCrewHostiles(
    allActors: readonly PedActor[],
    player: PedActor,
    _reputation: PlayerReputationState,
    worldTime: number,
    maxRange: number,
    shared?: NpcFrameShared
  ): PedActor[] {
    const { state } = this;
    const { actor } = state;
    const selfPos = actor.movement.pos;
    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const actorById = shared?.actorById;
    const hostiles = this.tmpHostiles;
    const seen = this.tmpSeenIds;
    hostiles.length = 0;
    seen.clear();
    const maxRangeSq = maxRange * maxRange;
    const addHostile = (cand: PedActor | null, forceActive = false): void => {
      if (
        !cand ||
        seen.has(cand.id) ||
        cand.movement.wasted ||
        cand.carriedByActorId !== null ||
        (cand.handsTied && cand.aiMood !== 'COMBAT') ||
        isFriendlyActor(actor, cand)
      ) {
        return;
      }
      const activelyFighting =
        forceActive ||
        cand.aiMood === 'COMBAT' ||
        cand.aiMood === 'CONFRONTING' ||
        cand.combat.punchTimer > 0;
      if (cand.postKoPeaceTimer > 0 && !activelyFighting) {
        return;
      }
      if (!activelyFighting && isTargetDisengaged(state, cand.id, worldTime)) {
        return;
      }
      const cPos = cand.movement.pos;
      const dx = cPos.x - selfPos.x;
      const dy = cPos.y - selfPos.y;
      const dz = cPos.z - selfPos.z;
      if (dx * dx + dy * dy + dz * dz > maxRangeSq) return;
      seen.add(cand.id);
      hostiles.push(cand);
    };

    // 1. Enemies actively fighting/confronting/striking any free ally in our group
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (isFriendlyActor(actor, other) || other.movement.wasted || other.carriedByActorId !== null) {
        continue;
      }
      if (
        other.aiMood === 'COMBAT' ||
        other.aiMood === 'CONFRONTING' ||
        other.combat.punchTimer > 0
      ) {
        const tgt = other.aiTargetActorId
          ? findActorById(other.aiTargetActorId, allActors, actorById)
          : null;
        if (tgt && tgt.groupId === actor.groupId && !tgt.obeyingPlayer && !tgt.handsTied) {
          addHostile(other, true);
        }
      }
    }

    // 2. Enemies hit by or hitting any non-captive friendly teammate recently
    for (let i = 0; i < allActors.length; i++) {
      const friend = allActors[i];
      if (
        friend.groupId !== actor.groupId ||
        friend.movement.wasted ||
        friend.obeyingPlayer ||
        friend.handsTied
      ) {
        continue;
      }
      const fPos = friend.movement.pos;
      const dx = fPos.x - selfPos.x;
      const dy = fPos.y - selfPos.y;
      const dz = fPos.z - selfPos.z;
      if (dx * dx + dy * dy + dz * dz > maxRangeSq) continue;

      if (friend.aiMood === 'COMBAT' && friend.aiTargetActorId) {
        addHostile(findActorById(friend.aiTargetActorId, allActors, actorById), true);
      }
      const friendHitOrRagdolled =
        nowPerf - friend.lastHitTimestamp < 6.0 ||
        nowPerf - friend.lastKnockdownTimestamp < 6.0 ||
        friend.movement.ragdollState.active;
      if (friendHitOrRagdolled && friend.lastAttackerDummyId) {
        addHostile(findActorById(friend.lastAttackerDummyId, allActors, actorById), true);
      }
    }

    // 3. For ŁKS homies, help CJ whenever CJ is fighting or attacked nearby, plus any rival attacking ŁKS
    if (actor.groupId === 'player_lks' && !player.movement.wasted) {
      const pDx = player.movement.pos.x - selfPos.x;
      const pDy = player.movement.pos.y - selfPos.y;
      const pDz = player.movement.pos.z - selfPos.z;
      const playerClose = pDx * pDx + pDy * pDy + pDz * pDz <= 32.0 * 32.0;

      if (playerClose) {
        if (player.combat.punchTimer > 0) {
          if (player.combat.lockedTargetDummy) {
            addHostile(findActorById(player.combat.lockedTargetDummy.id, allActors, actorById), true);
          } else {
            const pFwdX = Math.sin(player.movement.currentRotation);
            const pFwdZ = Math.cos(player.movement.currentRotation);
            let swingTarget: PedActor | null = null;
            let bestSwingScore = -Infinity;
            for (let i = 0; i < allActors.length; i++) {
              const cand = allActors[i];
              if (
                cand === player ||
                cand.movement.wasted ||
                cand.carriedByActorId !== null ||
                isFriendlyActor(actor, cand)
              ) {
                continue;
              }
              const cdx = cand.movement.pos.x - player.movement.pos.x;
              const cdy = Math.abs(cand.movement.pos.y - player.movement.pos.y);
              const cdz = cand.movement.pos.z - player.movement.pos.z;
              if (cdy > 1.8) continue;
              const cDist = Math.hypot(cdx, cdz);
              if (cDist > 2.75) continue;
              const dot = cDist > 1e-3 ? (cdx * pFwdX + cdz * pFwdZ) / cDist : 1;
              if (dot < 0.25 && cDist > 1.25) continue;
              const s =
                (3.0 - cDist) +
                dot * 1.4 +
                (cand.obeyingPlayer || cand.handsTied ? 1.5 : 0);
              if (s > bestSwingScore) {
                bestSwingScore = s;
                swingTarget = cand;
              }
            }
            if (swingTarget) {
              addHostile(swingTarget, true);
            }
          }
        }
        if (
          _reputation.lastPlayerTargetId &&
          worldTime - _reputation.lastPlayerTargetTime < 8.0
        ) {
          addHostile(findActorById(_reputation.lastPlayerTargetId, allActors, actorById), true);
        }
        for (let i = 0; i < allActors.length; i++) {
          const cand = allActors[i];
          if (
            cand !== player &&
            !cand.movement.wasted &&
            cand.carriedByActorId === null &&
            !cand.handsTied &&
            !isFriendlyActor(actor, cand) &&
            cand.lastAttackerDummyId === player.id &&
            nowPerf - cand.lastHitTimestamp < 8.0 &&
            cand.movement.pos.distanceToSquared(player.movement.pos) <= 20.0 * 20.0
          ) {
            addHostile(cand, true);
          }
        }
        if (
          _reputation.lastPlayerAttackerId &&
          worldTime - _reputation.lastPlayerAttackedTime < 6.5
        ) {
          addHostile(findActorById(_reputation.lastPlayerAttackerId, allActors, actorById), true);
        }
        if (
          player.lastAttackerDummyId &&
          (player.movement.ragdollState.active ||
            nowPerf - player.lastHitTimestamp < 5.0 ||
            nowPerf - player.lastKnockdownTimestamp < 5.0)
        ) {
          addHostile(findActorById(player.lastAttackerDummyId, allActors, actorById), true);
        }
      }
      for (let i = 0; i < allActors.length; i++) {
        const other = allActors[i];
        if (other.groupId !== 'rts_crew') continue;
        const targetActor = other.aiTargetActorId
          ? findActorById(other.aiTargetActorId, allActors, actorById)
          : null;
        if (
          (other.aiMood === 'COMBAT' || other.aiMood === 'CONFRONTING' || other.combat.punchTimer > 0) &&
          targetActor?.groupId === 'player_lks' &&
          !targetActor.obeyingPlayer &&
          !targetActor.handsTied
        ) {
          addHostile(other, true);
        }
      }
    }

    // 4. For RTS crew, back up any attacked teammate against ŁKS homies, CJ, or aggressive pedestrians
    if (actor.groupId === 'rts_crew') {
      for (let i = 0; i < allActors.length; i++) {
        const other = allActors[i];
        if (other.groupId === 'rts_crew' || other.movement.wasted) continue;
        if (other.id === player.id) {
          const lockedTarget = other.combat.lockedTargetDummy
            ? findActorById(other.combat.lockedTargetDummy.id, allActors, actorById)
            : null;
          const playerThreateningRts =
            (other.combat.punchTimer > 0 &&
              (!lockedTarget ||
                (lockedTarget.groupId === 'rts_crew' &&
                  !lockedTarget.obeyingPlayer &&
                  !lockedTarget.handsTied))) ||
            (other.combat.attackModeActive &&
              lockedTarget?.groupId === 'rts_crew' &&
              !lockedTarget.obeyingPlayer &&
              !lockedTarget.handsTied);
          if (playerThreateningRts && other.movement.pos.distanceToSquared(selfPos) <= 100.0) {
            addHostile(other, true);
          }
          continue;
        }
        if (
          other.groupId === 'player_lks' &&
          (other.aiMood === 'COMBAT' ||
            other.aiMood === 'CONFRONTING' ||
            other.combat.punchTimer > 0)
        ) {
          addHostile(other, true);
        }
      }
    }

    return hostiles;
  }

  public maybeRebalanceCombatTarget(
    currentTarget: PedActor,
    allActors: readonly PedActor[],
    player: PedActor,
    reputation: PlayerReputationState,
    worldTime: number,
    shared?: NpcFrameShared
  ): void {
    const { state } = this;
    const { actor } = state;
    if (!actor.groupId || state.aggroTimer <= 0) return;

    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const selfPos = actor.movement.pos;
    const curDist = currentTarget.movement.pos.distanceTo(selfPos);
    const isPlayerGrove = actor.groupId === 'player_lks';

    // If CJ recently traded punches up close with this enemy, keep them focused on CJ
    if (
      !isPlayerGrove &&
      currentTarget.id === player.id &&
      curDist < 4.2 &&
      worldTime - actor.lastHitByPlayerTime < 4.0
    ) {
      return;
    }

    const attackersOnCurrent = this.countFriendlyAttackersOn(
      currentTarget.id,
      allActors,
      player,
      true,
      nowPerf
    );
    const hostiles = this.collectCrewHostiles(
      allActors,
      player,
      reputation,
      worldTime,
      isPlayerGrove ? 75.0 : 20.0,
      shared
    );
    if (hostiles.length <= 1) return;

    let bestAlt: PedActor | null = null;
    let bestAltScore = -Infinity;

    for (let i = 0; i < hostiles.length; i++) {
      const cand = hostiles[i];
      if (cand === currentTarget) continue;
      const altAttackers = this.countFriendlyAttackersOn(cand.id, allActors, player, true, nowPerf);
      const altDist = cand.movement.pos.distanceTo(selfPos);
      const attackingMe =
        (cand.aiMood === 'COMBAT' && cand.aiTargetActorId === actor.id && altDist < 4.2) ||
        (actor.lastAttackerDummyId === cand.id && nowPerf - actor.lastHitTimestamp < 3.5);

      // Only switch if someone else is hitting us directly OR current target is crowded while an unengaged threat is nearby
      const shouldSwitchForSpread =
        attackersOnCurrent >= 1 &&
        altAttackers === 0 &&
        altDist < Math.max(8.5, curDist + 3.5);

      if (!attackingMe && !shouldSwitchForSpread) continue;

      let score = -altDist * 0.55;
      if (attackingMe) score += 9.0;
      if (altAttackers === 0) score += 7.5;
      if (!isPlayerGrove && cand.id === player.id && altAttackers === 0) score += 3.5;

      if (score > bestAltScore) {
        bestAltScore = score;
        bestAlt = cand;
      }
    }

    if (bestAlt) {
      state.threatActorId = bestAlt.id;
      actor.aiTargetActorId = bestAlt.id;
    }
  }

  public engageAllyBackup(target: PedActor, statusLabel: string): void {
    const { state } = this;
    const { actor } = state;
    state.easeUpTimer = 0;
    state.scaredTimer = 0;
    state.waryTimer = 0;
    state.confrontTimer = 0;
    state.confrontHostileTimer = 0;
    state.threatActorId = target.id;
    state.aggroTimer = Math.max(state.aggroTimer, 13.0);
    state.guardHoldTimer = Math.max(
      state.guardHoldTimer,
      THREE.MathUtils.lerp(0.26, 0.65, actor.combatSkill)
    );
    actor.aiMood = 'COMBAT';
    actor.aiStatusLabel = statusLabel;
    actor.aiTargetActorId = target.id;
  }

  public checkGroupFriendReaction(
    allActors: readonly PedActor[],
    player: PedActor,
    reputation: PlayerReputationState,
    worldTime: number,
    shared?: NpcFrameShared
  ): void {
    const { state } = this;
    const { actor } = state;
    const isPlayerGrove = actor.groupId === 'player_lks';
    const isBallas = actor.groupId === 'rts_crew';
    if (!isPlayerGrove && !isBallas) return;
    if (actor.obeyingPlayer || actor.handsTied || actor.movement.wasted) return;
    if (actor.aiMood === 'COMBAT') return;

    // If CJ is just holding guard (not punching), homies stay aware/on-guard toward CJ's target without starting a fight
    if (
      isPlayerGrove &&
      !player.movement.wasted &&
      player.combat.attackModeActive &&
      player.combat.punchTimer <= 0 &&
      state.easeUpTimer <= 0 &&
      player.movement.pos.distanceTo(actor.movement.pos) < 12.0
    ) {
      const locked = player.combat.lockedTargetDummy
        ? findActorById(player.combat.lockedTargetDummy.id, allActors, shared?.actorById)
        : null;
      if (
        locked &&
        !locked.movement.wasted &&
        locked.carriedByActorId === null &&
        locked.postKoPeaceTimer <= 0 &&
        !isFriendlyActor(actor, locked) &&
        locked.movement.pos.distanceTo(actor.movement.pos) < 12.0
      ) {
        state.threatActorId = locked.id;
        state.waryTimer = Math.max(state.waryTimer, 1.2);
        actor.aiStatusLabel = 'ON GUARD';
      }
    }

    const hostiles = this.collectCrewHostiles(
      allActors,
      player,
      reputation,
      worldTime,
      isPlayerGrove ? 75.0 : 35.0,
      shared
    );
    if (hostiles.length === 0) return;

    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const chosen = this.pickSpreadEnemyCandidate(hostiles, allActors, player, worldTime, nowPerf);
    if (!chosen) return;

    actor.postKoPeaceTimer = 0;
    this.engageAllyBackup(chosen, isPlayerGrove ? 'BACKING YOU' : 'GANGING UP');
    if (shared) shared.anyGroupActivity = true;
  }

  public evaluateEnvironmentalReactions(
    dt: number,
    allActors: readonly PedActor[],
    reputation: PlayerReputationState,
    worldTime: number,
    shared?: NpcFrameShared
  ): void {
    const { state } = this;
    const { actor } = state;
    if (
      actor.obeyingPlayer ||
      actor.handsTied ||
      actor.aiMood === 'COMBAT' ||
      state.easeUpTimer > 0 ||
      actor.postKoPeaceTimer > 0
    ) {
      state.confrontTimer = 0;
      state.npcFrictionTimer = 0;
      return;
    }

    const mv = actor.movement;
    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const actorById = shared?.actorById;

    // 1. Witnessing a conflict nearby -> realistic hesitation delay + max-1 intervener cap
    const witnessRange = actor.temperament === 'timid' ? 8.5 : 13.0;
    let fightNearby = false;
    let violenceDistSq = Infinity;
    if (
      worldTime - reputation.lastViolenceTime < 5.0 &&
      reputation.lastAttackerId !== actor.id &&
      reputation.lastVictimId !== actor.id &&
      actor.groupId !== 'rts_crew' &&
      actor.groupId !== 'player_lks'
    ) {
      const vdx = mv.pos.x - reputation.lastViolencePos.x;
      const vdy = mv.pos.y - reputation.lastViolencePos.y;
      const vdz = mv.pos.z - reputation.lastViolencePos.z;
      violenceDistSq = vdx * vdx + vdy * vdy + vdz * vdz;
      fightNearby = violenceDistSq < witnessRange * witnessRange;
    }

    if (fightNearby) {
      const attacker = findActorById(reputation.lastAttackerId, allActors, actorById);
      const victim = findActorById(reputation.lastVictimId, allActors, actorById);
      const playerActor = findActorById('player_cj', allActors, actorById);
      const victimRagdolled = Boolean(
        victim &&
          (victim.movement.ragdollState.active ||
            victim.movement.wasted ||
            nowPerf - victim.lastKnockdownTimestamp < 4.5)
      );

      if (
        reputation.conflictTime > 0 &&
        state.lastEvaluatedConflictTime !== reputation.conflictTime &&
        playerActor &&
        !playerActor.movement.wasted
      ) {
        // First notice of a fight: IRL people pause, look, and hesitate before reacting
        if (state.witnessConflictTime !== reputation.conflictTime) {
          state.witnessConflictTime = reputation.conflictTime;
          state.witnessDelayTimer =
            actor.temperament === 'timid'
              ? 0.65 + Math.random() * 0.65
              : 2.1 + Math.random() * 2.2;
          state.threatActorId = reputation.lastAttackerId || playerActor.id;
          state.waryTimer = Math.max(state.waryTimer, state.witnessDelayTimer + 1.0);
          actor.aiMood = 'WARY';
          actor.aiStatusLabel = 'WATCHING';
        }

        if (state.witnessDelayTimer > 0) {
          state.witnessDelayTimer = Math.max(0, state.witnessDelayTimer - dt);
          state.waryTimer = Math.max(state.waryTimer, 1.4);
          return;
        }

        state.lastEvaluatedConflictTime = reputation.conflictTime;

        // If the scuffle already calmed down while hesitating, stay out of it
        if (worldTime - reputation.lastViolenceTime > 4.2) {
          state.waryTimer = Math.max(state.waryTimer, 2.5);
          actor.aiStatusLabel = 'WARY';
          return;
        }

        if (actor.temperament === 'timid') {
          const scareSource =
            attacker && !attacker.movement.wasted && !isFriendlyActor(actor, attacker)
              ? attacker
              : victim && !victim.movement.wasted
              ? victim
              : null;
          if (scareSource && !isTargetDisengaged(state, scareSource.id, worldTime)) {
            state.threatActorId = scareSource.id;
            state.scaredTimer = Math.max(state.scaredTimer, victimRagdolled ? 8.5 : 6.2);
            actor.aiMood = 'SCARED';
            actor.aiStatusLabel = victimRagdolled ? 'PANICKED' : 'FLEEING';
          }
          return;
        }

        let enemyOfPlayer: PedActor | null = null;
        if (reputation.lastAttackerId === playerActor.id && victim && victim !== actor) {
          enemyOfPlayer = victim;
        } else if (reputation.lastVictimId === playerActor.id && attacker && attacker !== actor) {
          enemyOfPlayer = attacker;
        } else if (
          reputation.conflictInstigatorId &&
          reputation.conflictInstigatorId !== playerActor.id
        ) {
          enemyOfPlayer = findActorById(reputation.conflictInstigatorId, allActors, actorById);
        } else if (
          reputation.conflictVictimId &&
          reputation.conflictVictimId !== playerActor.id
        ) {
          enemyOfPlayer = findActorById(reputation.conflictVictimId, allActors, actorById);
        }
        if (enemyOfPlayer && enemyOfPlayer.carriedByActorId !== null) {
          enemyOfPlayer = null;
        }

        let activeCivilianAgainstPlayer = 0;
        let activeCivilianHelpers = 0;
        let activeEnemiesOnPlayer = 0;
        for (let i = 0; i < allActors.length; i++) {
          const other = allActors[i];
          if (other === actor || other.movement.wasted || other.postKoPeaceTimer > 0) continue;
          if (
            (other.aiMood === 'COMBAT' || other.aiMood === 'CONFRONTING') &&
            other.aiTargetActorId === playerActor.id
          ) {
            activeEnemiesOnPlayer++;
            if (other.role === 'civilian_npc') {
              activeCivilianAgainstPlayer++;
            }
          }
          if (
            other.role === 'civilian_npc' &&
            other.aiMood === 'COMBAT' &&
            (other.aiStatusLabel === 'HELPING YOU' || other.aiStatusLabel === 'BACKING YOU')
          ) {
            activeCivilianHelpers++;
          }
        }

        const playerStarted = reputation.instigatorIsPlayer;
        const isBallasInvolved =
          victim?.groupId === 'rts_crew' ||
          attacker?.groupId === 'rts_crew' ||
          enemyOfPlayer?.groupId === 'rts_crew';

        if (!playerStarted) {
          // NPC attacked CJ first -> after watching a moment, at most 1 brave/friendly bystander may step in to help CJ
          if (
            activeCivilianHelpers === 0 &&
            enemyOfPlayer &&
            enemyOfPlayer !== actor &&
            !enemyOfPlayer.movement.wasted &&
            enemyOfPlayer.postKoPeaceTimer <= 0 &&
            actor.bravery >= 0.52 &&
            actor.playerAffinity >= 0.10 &&
            !isTargetDisengaged(state, enemyOfPlayer.id, worldTime)
          ) {
            this.engageAllyBackup(enemyOfPlayer, 'HELPING YOU');
            if (shared) shared.anyGroupActivity = true;
            return;
          } else {
            state.threatActorId = enemyOfPlayer?.id ?? playerActor.id;
            state.waryTimer = Math.max(state.waryTimer, 4.0);
            actor.aiStatusLabel = 'WARY';
          }
        } else {
          // CJ started it -> punch #1 only gets wary watching; only prolonged escalation or knockdown/KO draws at most 1 bystander
          const severeEscalation =
            reputation.unprovokedHits >= 3 ||
            victimRagdolled ||
            activeEnemiesOnPlayer >= 2;

          if (
            activeCivilianHelpers === 0 &&
            (isBallasInvolved || activeEnemiesOnPlayer >= 2) &&
            enemyOfPlayer &&
            enemyOfPlayer !== actor &&
            !enemyOfPlayer.movement.wasted &&
            enemyOfPlayer.postKoPeaceTimer <= 0 &&
            (actor.playerAffinity >= 0.55 || (actor.playerAffinity >= 0.25 && isBallasInvolved)) &&
            actor.bravery >= 0.50 &&
            !isTargetDisengaged(state, enemyOfPlayer.id, worldTime)
          ) {
            this.engageAllyBackup(enemyOfPlayer, 'BACKING YOU');
            if (shared) shared.anyGroupActivity = true;
            return;
          } else if (
            !isBallasInvolved &&
            severeEscalation &&
            activeCivilianAgainstPlayer === 0 &&
            violenceDistSq < 100.0 &&
            actor.bravery >= 0.66 &&
            actor.playerAffinity <= 0.10 &&
            !isTargetDisengaged(state, playerActor.id, worldTime)
          ) {
            this.engageAllyBackup(playerActor, 'AGAINST YOU');
            if (shared) shared.anyGroupActivity = true;
            return;
          } else {
            const fear = this.computeFearScore(playerActor, allActors, reputation);
            state.threatActorId = playerActor.id;
            if (victimRagdolled && fear > 0.62 && violenceDistSq < 49.0) {
              state.scaredTimer = Math.max(state.scaredTimer, 6.0);
              actor.aiMood = 'SCARED';
              actor.aiStatusLabel = 'STARTLED';
            } else {
              state.waryTimer = Math.max(state.waryTimer, 4.5);
              actor.aiStatusLabel = reputation.knockoutsCaused >= 2 ? 'INTIMIDATED' : 'WARY';
            }
          }
        }
      }
    }

    // 2. Scan for an ACTUALLY provocative or threatening non-friendly actor (never passive walk-bys!)
    let bestProvoker: PedActor | null = null;
    let bestProvokerDist = 6.0;
    let bestScore = -Infinity;
    const isNotTimid = actor.temperament !== 'timid';

    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (
        other === actor ||
        (other.role !== 'player' && !isRivalGang(actor, other)) ||
        isFriendlyActor(actor, other) ||
        other.movement.wasted ||
        other.carriedByActorId !== null ||
        other.postKoPeaceTimer > 0
      ) {
        continue;
      }

      const oPos = other.movement.pos;
      const dx = oPos.x - mv.pos.x;
      const dy = oPos.y - mv.pos.y;
      const dz = oPos.z - mv.pos.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > 30.25) continue;

      const maybeGuard =
        other.combat.punchTimer > 0 ||
        (other.combat.attackModeActive && other.combat.predictiveGuardTimer <= 0);
      const maybeHostile = other.aiMood === 'COMBAT';
      const maybeBeef = other.aiMood === 'CONFRONTING' && other.aiTargetActorId === actor.id;
      const maybePersonal = isNotTimid && dSq < 2.7225;

      if (!maybeGuard && !maybeHostile && !maybeBeef && !maybePersonal) {
        continue;
      }
      if (isTargetDisengaged(state, other.id, worldTime)) {
        continue;
      }

      const d = Math.sqrt(dSq);

      const guardingAtMe =
        d < 4.1 &&
        maybeGuard &&
        (other.combat.lockedTargetDummy
          ? other.combat.lockedTargetDummy.id === actor.id
          : isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.88));

      const activeHostile =
        maybeHostile && (other.aiTargetActorId === actor.id || d < 2.9);
      const beefingWithMe =
        maybeBeef && d < 3.0;
      const inPersonalSpace =
        maybePersonal &&
        isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.55) &&
        isActorFacingPoint(actor, oPos.x, oPos.z, 0.55);

      if (!guardingAtMe && !activeHostile && !beefingWithMe && !inPersonalSpace) {
        continue;
      }

      let score = 5.5 - d;
      if (guardingAtMe) score += 5.0;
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
      state.confrontTimer = Math.max(0, state.confrontTimer - dt * 1.6);
      state.npcFrictionTimer = Math.max(0, state.npcFrictionTimer - dt * 1.4);
      if (state.confrontHostileTimer > 0) {
        state.confrontHostileTimer = Math.max(0, state.confrontHostileTimer - dt);
      }
      return;
    }

    const otherGuardingAtMe =
      bestProvokerDist < 4.1 &&
      (bestProvoker.combat.attackModeActive || bestProvoker.combat.punchTimer > 0) &&
      (bestProvoker.combat.lockedTargetDummy
        ? bestProvoker.combat.lockedTargetDummy.id === actor.id
        : isActorFacingPoint(bestProvoker, mv.pos.x, mv.pos.z, 0.88));

    const muscleDiff = (bestProvoker.settings.muscle - actor.settings.muscle) / 100;
    const fear = this.computeFearScore(bestProvoker, allActors, reputation);

    const isRival = isRivalGang(actor, bestProvoker);

    if (actor.temperament === 'timid') {
      // Timid pedestrians stay calm/wary when CJ runs up, talks, or holds guard at dialogue range,
      // and flee only if punched, actively attacked, or directly crowded while guarding
      const directThreat =
        bestProvoker.combat.punchTimer > 0 ||
        bestProvoker.aiMood === 'COMBAT' ||
        (otherGuardingAtMe && bestProvokerDist < 1.45);

      if (directThreat) {
        state.threatActorId = bestProvoker.id;
        state.scaredTimer = Math.max(state.scaredTimer, 6.0);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = muscleDiff > 0.25 ? 'INTIMIDATED' : 'SCARED';
      } else if (otherGuardingAtMe) {
        state.threatActorId = bestProvoker.id;
        state.waryTimer = Math.max(state.waryTimer, 2.5);
        if (!actor.aiStatusLabel) actor.aiStatusLabel = 'WARY';
      }
    } else if (actor.temperament === 'balanced') {
      if (isRival && bestProvokerDist < 3.4) {
        state.threatActorId = bestProvoker.id;
        state.confrontTimer += dt;
        state.confrontHostileTimer = 1.6;
        actor.aiStatusLabel = bestProvoker.role === 'player' ? 'CONFRONTING' : 'BEEFING';
        const rivalAggressive =
          bestProvoker.aiMood === 'COMBAT' ||
          bestProvoker.combat.punchTimer > 0 ||
          state.confrontTimer >= 2.2;
        if (rivalAggressive) {
          state.aggroTimer = 11.0;
          state.guardHoldTimer = 0.55;
          state.confrontTimer = 0;
          state.confrontHostileTimer = 0;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'HOSTILE';
          actor.aiTargetActorId = bestProvoker.id;
        }
      } else if (
        bestProvokerDist < 4.6 &&
        (otherGuardingAtMe || bestProvoker.aiMood === 'COMBAT')
      ) {
        state.threatActorId = bestProvoker.id;
        state.waryTimer = Math.max(state.waryTimer, 3.2);
        if (!isRival && bestProvokerDist < 1.95 && otherGuardingAtMe && fear > 0.60) {
          state.scaredTimer = Math.max(state.scaredTimer, 5.0);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = 'INTIMIDATED';
        }
      }
    } else if (actor.temperament === 'aggressive') {
      const activeAggression =
        bestProvoker.combat.punchTimer > 0 ||
        bestProvoker.aiMood === 'COMBAT' ||
        (isRival && bestProvoker.aiMood === 'CONFRONTING');
      const pressingFace =
        (bestProvokerDist < 2.25 && otherGuardingAtMe && activeAggression) ||
        (isRival && bestProvokerDist < 2.8 && (otherGuardingAtMe || activeAggression));

      if (pressingFace) {
        state.threatActorId = bestProvoker.id;
        state.confrontTimer += dt;
        state.confrontHostileTimer = 1.6;
        actor.aiStatusLabel = bestProvoker.role === 'player' ? 'CONFRONTING' : 'BEEFING';
        const escalateTime = isRival ? 1.6 : 3.0;
        if (state.confrontTimer >= escalateTime) {
          state.aggroTimer = 12.0;
          state.guardHoldTimer = 0.6;
          state.confrontTimer = 0;
          state.confrontHostileTimer = 0;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'HOSTILE';
          actor.aiTargetActorId = bestProvoker.id;
        }
      } else {
        state.confrontTimer = Math.max(0, state.confrontTimer - dt * 1.5);
        state.npcFrictionTimer = Math.max(0, state.npcFrictionTimer - dt * 1.2);
        if (state.confrontHostileTimer > 0) {
          state.confrontHostileTimer = Math.max(0, state.confrontHostileTimer - dt);
        }
        // Merely holding guard makes aggressive NPCs aware/wary, not angry/hostile
        if (bestProvokerDist < 4.6 && otherGuardingAtMe) {
          state.threatActorId = bestProvoker.id;
          state.waryTimer = Math.max(state.waryTimer, 2.5);
          if (!actor.aiStatusLabel || actor.aiStatusLabel === 'CONFRONTING') {
            actor.aiStatusLabel = 'WARY';
          }
        }
      }
    }
  }

  public pickCombatTarget(
    allActors: readonly PedActor[],
    actorById?: ReadonlyMap<string, PedActor>
  ): PedActor | null {
    const { state } = this;
    const { actor } = state;
    if (state.aggroTimer <= 0 || !state.threatActorId) return null;
    const candidate = findActorById(state.threatActorId, allActors, actorById);
    if (
      !candidate ||
      candidate.movement.wasted ||
      candidate.carriedByActorId !== null ||
      isFriendlyActor(actor, candidate)
    ) {
      return null;
    }

    const selfPos = actor.movement.pos;
    const cPos = candidate.movement.pos;
    const dx = cPos.x - selfPos.x;
    const dy = cPos.y - selfPos.y;
    const dz = cPos.z - selfPos.z;
    const maxRange =
      actor.groupId === 'player_lks' ? 75.0 : actor.groupId === 'rts_crew' ? 35.0 : 25.0;
    return dx * dx + dy * dy + dz * dz < maxRange * maxRange ? candidate : null;
  }
}
