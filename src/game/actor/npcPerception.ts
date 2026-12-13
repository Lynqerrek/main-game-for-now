import * as THREE from 'three';
import { NpcBehaviorSystem } from './npcBehaviors';
import {
  findActorById,
  isActorFacingPoint,
  isFriendlyActor,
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
    wasKnockedDown = false
  ): void {
    const { state } = this;
    const { actor } = state;
    if (isFriendlyActor(actor, attacker)) return;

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
    reputation: PlayerReputationState
  ): void {
    const { state } = this;
    const { actor } = state;
    if (isFriendlyActor(actor, causer)) return;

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
    strength = 2.0
  ): void {
    const { state } = this;
    const { actor } = state;
    if (isFriendlyActor(actor, shover)) return;
    if (actor.aiMood === 'COMBAT') return;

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
      if (strength >= 2.1 || state.shoveAnnoyance >= 1.1) {
        state.easeUpTimer = 0;
        state.scaredTimer = Math.max(state.scaredTimer, 5.5);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'STARTLED';
      } else {
        state.waryTimer = Math.max(state.waryTimer, 2.8);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'STARTLED';
      }
    } else if (actor.temperament === 'aggressive') {
      if (state.shoveAnnoyance >= 2.1) {
        state.easeUpTimer = 0;
        state.aggroTimer = 12.0;
        state.guardHoldTimer = 0.55;
        actor.aiMood = 'COMBAT';
        actor.aiStatusLabel = actor.role === 'civilian_npc' ? 'MAD' : 'HOSTILE';
        actor.aiTargetActorId = shover.id;
      } else if (state.shoveAnnoyance >= 1.05) {
        state.easeUpTimer = 0;
        state.confrontHostileTimer = Math.max(state.confrontHostileTimer, 2.6);
        actor.aiMood = 'CONFRONTING';
        actor.aiStatusLabel = shover.id === 'player_cj' ? 'CONFRONTING' : 'BEEFING';
      } else {
        state.waryTimer = Math.max(state.waryTimer, 3.0);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'ANNOYED';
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
      } else if (actor.bravery >= 0.55 && state.shoveAnnoyance >= 1.15) {
        state.easeUpTimer = 0;
        state.confrontHostileTimer = Math.max(state.confrontHostileTimer, 2.4);
        actor.aiMood = 'CONFRONTING';
        actor.aiStatusLabel = 'MAD';
      } else {
        state.waryTimer = Math.max(state.waryTimer, 4.0);
        actor.aiMood = 'WARY';
        actor.aiStatusLabel = 'ANNOYED';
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
      if (other.groupId !== groupId || other.movement.wasted || other.postKoPeaceTimer > 0) {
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
        c.postKoPeaceTimer > 0 ||
        isFriendlyActor(actor, c) ||
        isTargetDisengaged(state, c.id, worldTime)
      ) {
        continue;
      }

      const attackers = this.countFriendlyAttackersOn(c.id, allActors, player, true, nowPerf);
      const dist = c.movement.pos.distanceTo(selfPos);
      let score = -dist * 0.52;

      if (attackers === 0) {
        score += 16.0;
      } else if (attackers === 1) {
        score += 3.5;
      } else {
        score -= 18.0 * (attackers - 1);
      }

      if (c.aiMood === 'COMBAT' && c.aiTargetActorId === actor.id) {
        score += 6.5;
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
    reputation: PlayerReputationState,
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
    const isPlayerGrove = actor.groupId === 'player_grove';
    const addHostile = (cand: PedActor | null, forceCjPriority = false): void => {
      if (!cand || seen.has(cand.id) || cand.movement.wasted || isFriendlyActor(actor, cand)) {
        return;
      }
      if (forceCjPriority && isPlayerGrove) {
        state.disengagedTargetUntil.delete(cand.id);
      } else {
        if (cand.postKoPeaceTimer > 0) return;
        if (isTargetDisengaged(state, cand.id, worldTime)) return;
      }
      if (!forceCjPriority) {
        const cPos = cand.movement.pos;
        const dx = cPos.x - selfPos.x;
        const dy = cPos.y - selfPos.y;
        const dz = cPos.z - selfPos.z;
        if (dx * dx + dy * dy + dz * dz > maxRangeSq) return;
      }
      seen.add(cand.id);
      hostiles.push(cand);
    };

    // 1. Enemies actively fighting/targeting any ally in our group
    for (let i = 0; i < allActors.length; i++) {
      const other = allActors[i];
      if (isFriendlyActor(actor, other) || other.movement.wasted) {
        continue;
      }
      if (
        other.aiMood === 'COMBAT' &&
        other.aiTargetActorId !== null &&
        findActorById(other.aiTargetActorId, allActors, actorById)?.groupId === actor.groupId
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
      if (!isPlayerGrove) {
        const fPos = friend.movement.pos;
        const dx = fPos.x - selfPos.x;
        const dy = fPos.y - selfPos.y;
        const dz = fPos.z - selfPos.z;
        if (dx * dx + dy * dy + dz * dz > maxRangeSq) continue;
      }

      if (friend.aiMood === 'COMBAT' && friend.aiTargetActorId) {
        addHostile(findActorById(friend.aiTargetActorId, allActors, actorById));
      }
      const friendHitOrRagdolled =
        nowPerf - friend.lastHitTimestamp < 4.5 ||
        nowPerf - friend.lastKnockdownTimestamp < 4.5 ||
        friend.movement.ragdollState.active;
      if (friendHitOrRagdolled && friend.lastAttackerDummyId) {
        addHostile(
          findActorById(friend.lastAttackerDummyId, allActors, actorById),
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
          findActorById(
            player.lastAttackerDummyId ?? reputation.lastPlayerAttackerId,
            allActors,
            actorById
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
          addHostile(findActorById(reputation.lastPlayerTargetId, allActors, actorById), true);
        }
        if (
          worldTime - reputation.lastViolenceTime < 4.5 &&
          reputation.lastAttackerId === player.id &&
          reputation.lastVictimId
        ) {
          addHostile(findActorById(reputation.lastVictimId, allActors, actorById), true);
        }
        if (player.combat.lockedTargetDummy) {
          addHostile(findActorById(player.combat.lockedTargetDummy.id, allActors, actorById), true);
        }
      }
    }

    // 4. If our crew is already fighting someone from an enemy group (e.g. ballas_crew vs player_grove),
    // also include other nearby non-fleeing fighters of that hostile crew so teammates split targets!
    if (hostiles.length > 0) {
      const hostileGroups = this.tmpHostileGroups;
      hostileGroups.clear();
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
    if (actor.groupId !== 'player_grove' && actor.groupId !== 'ballas_crew') return;

    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const currentAttackers = this.countFriendlyAttackersOn(
      currentTarget.id,
      allActors,
      player,
      true,
      nowPerf
    );
    if (currentAttackers < 2) return;

    const hostiles = this.collectCrewHostiles(allActors, player, reputation, worldTime, 24.0, shared);
    if (hostiles.length <= 1) return;

    const better = this.pickSpreadEnemyCandidate(hostiles, allActors, player, worldTime, nowPerf);
    if (better && better.id !== currentTarget.id) {
      const betterAttackers = this.countFriendlyAttackersOn(
        better.id,
        allActors,
        player,
        true,
        nowPerf
      );
      if (betterAttackers < currentAttackers) {
        state.threatActorId = better.id;
        actor.aiTargetActorId = better.id;
        state.noExchangeTimer = 0;
        state.unreachableTimer = 0;
      }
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
    if (actor.postKoPeaceTimer > 0) return;

    const isPlayerGrove = actor.groupId === 'player_grove';
    if (actor.aiMood === 'COMBAT') return;
    if (state.easeUpTimer > 0 && !isPlayerGrove) return;
    if (shared && !shared.anyGroupActivity) return;

    const backupRange =
      isPlayerGrove ? 75.0 : actor.groupId === 'ballas_crew' ? 40.0 : 22.0;
    const hostiles = this.collectCrewHostiles(
      allActors,
      player,
      reputation,
      worldTime,
      backupRange,
      shared
    );
    if (hostiles.length === 0) return;

    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const chosen = this.pickSpreadEnemyCandidate(hostiles, allActors, player, worldTime, nowPerf);
    if (!chosen) return;

    if (actor.temperament === 'timid') {
      state.threatActorId = chosen.id;
      state.scaredTimer = Math.max(state.scaredTimer, 8.5);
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
    if (actor.aiMood === 'COMBAT' || state.easeUpTimer > 0 || actor.postKoPeaceTimer > 0) {
      state.confrontTimer = 0;
      state.npcFrictionTimer = 0;
      return;
    }

    const mv = actor.movement;
    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const actorById = shared?.actorById;

    // 1. Witnessing an actual fight or someone getting ragdolled nearby
    const witnessRange = actor.temperament === 'timid' ? 7.5 : 11.5;
    let fightNearby = false;
    let violenceDistSq = Infinity;
    if (
      worldTime - reputation.lastViolenceTime < 4.5 &&
      reputation.lastVictimId !== actor.id &&
      reputation.lastVictimGroupId !== actor.groupId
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
      if (
        attacker &&
        !attacker.movement.wasted &&
        attacker.postKoPeaceTimer <= 0 &&
        !isFriendlyActor(actor, attacker) &&
        !isTargetDisengaged(state, attacker.id, worldTime)
      ) {
        const victimRagdolled = Boolean(
          victim &&
            (victim.movement.ragdollState.active || nowPerf - victim.lastKnockdownTimestamp < 4.5)
        );
        state.threatActorId = attacker.id;
        if (actor.temperament === 'timid') {
          state.scaredTimer = Math.max(state.scaredTimer, victimRagdolled ? 8.5 : 6.2);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = victimRagdolled ? 'PANICKED' : 'FLEEING';
        } else if (actor.temperament === 'balanced') {
          const fear = this.computeFearScore(attacker, allActors, reputation);
          if (victimRagdolled && fear > 0.64 && violenceDistSq < 42.25) {
            state.scaredTimer = Math.max(state.scaredTimer, 6.0);
            actor.aiMood = 'SCARED';
            actor.aiStatusLabel = 'STARTLED';
          } else {
            state.waryTimer = Math.max(state.waryTimer, 4.5);
            actor.aiStatusLabel =
              attacker.id === 'player_cj' && reputation.knockoutsCaused >= 2
                ? 'INTIMIDATED'
                : 'WARY';
          }
        } else if (
          actor.temperament === 'aggressive' &&
          victimRagdolled &&
          violenceDistSq < 30.25
        ) {
          state.waryTimer = Math.max(state.waryTimer, 3.6);
          actor.aiStatusLabel = 'WARY';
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
        isFriendlyActor(actor, other) ||
        other.movement.wasted ||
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

      const maybeGuard = other.combat.attackModeActive || other.combat.punchTimer > 0;
      const maybeCharge = dSq < 7.5625 && other.movement.lastResolvedSpeed > 5.3;
      const maybeHostile = other.aiMood === 'COMBAT';
      const maybeBeef = other.aiMood === 'CONFRONTING' && other.aiTargetActorId === actor.id;
      const maybePersonal = isNotTimid && dSq < 2.7225;

      if (!maybeGuard && !maybeCharge && !maybeHostile && !maybeBeef && !maybePersonal) {
        continue;
      }
      if (isTargetDisengaged(state, other.id, worldTime)) {
        continue;
      }

      const d = Math.sqrt(dSq);

      const guardingAtMe =
        d < 4.1 &&
        maybeGuard &&
        isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.68);

      let chargingAtMe = false;
      if (maybeCharge) {
        const toMeX = -dx;
        const toMeZ = -dz;
        const toMeLen = Math.hypot(toMeX, toMeZ);
        const vLen = Math.hypot(other.movement.vel.x, other.movement.vel.z);
        const moveIntoDot =
          toMeLen > 1e-3 && vLen > 0.5
            ? (other.movement.vel.x / vLen) * (toMeX / toMeLen) +
              (other.movement.vel.z / vLen) * (toMeZ / toMeLen)
            : 0;
        chargingAtMe =
          moveIntoDot >= 0.78 && isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.85);
      }

      const activeHostile =
        maybeHostile && (other.aiTargetActorId === actor.id || d < 2.9);
      const beefingWithMe =
        maybeBeef && d < 3.0;
      const inPersonalSpace =
        maybePersonal &&
        isActorFacingPoint(other, mv.pos.x, mv.pos.z, 0.55) &&
        isActorFacingPoint(actor, oPos.x, oPos.z, 0.55);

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
      isActorFacingPoint(bestProvoker, mv.pos.x, mv.pos.z, 0.68);

    const muscleDiff = (bestProvoker.settings.muscle - actor.settings.muscle) / 100;
    const fear = this.computeFearScore(bestProvoker, allActors, reputation);

    if (actor.temperament === 'timid') {
      // Timid pedestrians ONLY flee if directly menaced, charged head-on, or right next to an active brawler
      const directThreat =
        otherGuardingAtMe ||
        bestProvokerDist < 2.75 ||
        (bestProvokerDist < 3.0 && bestProvoker.aiMood === 'COMBAT');

      if (directThreat) {
        state.threatActorId = bestProvoker.id;
        state.scaredTimer = Math.max(state.scaredTimer, 6.0);
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = muscleDiff > 0.25 ? 'INTIMIDATED' : 'SCARED';
      }
    } else if (actor.temperament === 'balanced') {
      const npcBeefingAtMe =
        bestProvoker.id !== 'player_cj' &&
        state.npcConflictCooldown <= 0 &&
        bestProvoker.aiMood === 'CONFRONTING' &&
        bestProvoker.aiTargetActorId === actor.id &&
        bestProvokerDist < 2.6;

      if (npcBeefingAtMe && actor.bravery >= 0.66) {
        state.threatActorId = bestProvoker.id;
        state.confrontHostileTimer = Math.max(state.confrontHostileTimer, 1.5);
        actor.aiStatusLabel = 'BEEFING';
        state.npcFrictionTimer =
          state.npcFrictionTargetId === bestProvoker.id ? state.npcFrictionTimer + dt : dt;
        state.npcFrictionTargetId = bestProvoker.id;
        if (state.npcFrictionTimer >= 3.4) {
          state.aggroTimer = 11.0;
          state.guardHoldTimer = 0.55;
          state.npcFrictionTimer = 0;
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
        if (bestProvokerDist < 1.95 && otherGuardingAtMe && fear > 0.60) {
          state.scaredTimer = Math.max(state.scaredTimer, 5.0);
          actor.aiMood = 'SCARED';
          actor.aiStatusLabel = 'INTIMIDATED';
        }
      }
    } else if (actor.temperament === 'aggressive') {
      const pressingFace = bestProvokerDist < 2.25 && otherGuardingAtMe;
      const inFaceStaredown =
        bestProvoker.id !== 'player_cj' &&
        bestProvokerDist < 1.65 &&
        isActorFacingPoint(bestProvoker, mv.pos.x, mv.pos.z, 0.55) &&
        isActorFacingPoint(actor, bestProvoker.movement.pos.x, bestProvoker.movement.pos.z, 0.55);
      const npcFrictionClose =
        bestProvoker.id !== 'player_cj' &&
        state.npcConflictCooldown <= 0 &&
        bestProvoker.temperament !== 'timid' &&
        ((bestProvoker.aiMood === 'CONFRONTING' &&
          bestProvoker.aiTargetActorId === actor.id &&
          bestProvokerDist < 2.8) ||
          inFaceStaredown);

      if (pressingFace) {
        state.threatActorId = bestProvoker.id;
        state.confrontTimer += dt;
        state.confrontHostileTimer = 1.6;
        actor.aiStatusLabel = bestProvoker.id === 'player_cj' ? 'CONFRONTING' : 'BEEFING';
        if (state.confrontTimer >= 3.0) {
          state.aggroTimer = 12.0;
          state.guardHoldTimer = 0.6;
          state.confrontTimer = 0;
          state.confrontHostileTimer = 0;
          actor.aiMood = 'COMBAT';
          actor.aiStatusLabel = 'HOSTILE';
          actor.aiTargetActorId = bestProvoker.id;
        }
      } else if (npcFrictionClose) {
        state.threatActorId = bestProvoker.id;
        if (state.npcFrictionTargetId !== bestProvoker.id) {
          state.npcFrictionTargetId = bestProvoker.id;
          state.npcFrictionTimer = 0;
        }
        const escalateRate = bestProvoker.aiMood === 'CONFRONTING' ? 1.1 : 0.75;
        state.npcFrictionTimer += dt * escalateRate;
        if (state.npcFrictionTimer >= 1.5) {
          state.confrontHostileTimer = 1.6;
          actor.aiStatusLabel = 'BEEFING';
        }
        if (state.npcFrictionTimer >= 3.85) {
          state.aggroTimer = 12.0;
          state.guardHoldTimer = 0.6;
          state.npcFrictionTimer = 0;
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
    if (!candidate || candidate.movement.wasted || isFriendlyActor(actor, candidate)) return null;

    const selfPos = actor.movement.pos;
    const cPos = candidate.movement.pos;
    const dx = cPos.x - selfPos.x;
    const dy = cPos.y - selfPos.y;
    const dz = cPos.z - selfPos.z;
    const maxRange =
      actor.groupId === 'player_grove'
        ? 75
        : actor.groupId === 'ballas_crew'
        ? 42
        : actor.temperament === 'aggressive'
        ? 26
        : 20;
    return dx * dx + dy * dy + dz * dz < maxRange * maxRange ? candidate : null;
  }
}
