import * as THREE from 'three';
import { PHYSICS_CONSTANTS } from '../physics';
import {
  clearMovementIntent,
  findActorById,
  isActorFacingPoint,
  NpcBrainState,
  shortestAngleDiff,
  updateAimToward,
} from './npcBrainState';
import { NpcNavigationSystem } from './npcNavigation';
import { PedActor } from './pedActor';

/**
 * Handles non-combat NPC behavioral states:
 * - Scared / Cornered flight, vaulting, and ladder escape
 * - Confronting staredowns
 * - Wary backing-off
 * - Calm sidewalk roaming & idle pauses
 */
export class NpcBehaviorSystem {
  private readonly state: NpcBrainState;
  private readonly nav: NpcNavigationSystem;

  constructor(state: NpcBrainState, nav: NpcNavigationSystem) {
    this.state = state;
    this.nav = nav;
  }

  public updateScaredBehavior(dt: number, threat: PedActor): void {
    const { state, nav } = this;
    const { actor } = state;
    const mv = actor.movement;
    const awayX = mv.pos.x - threat.movement.pos.x;
    const awayZ = mv.pos.z - threat.movement.pos.z;
    const dist = Math.hypot(awayX, awayZ);

    // Safe if far away or safely perched high above ground-bound threat
    if (dist > 16.5 || (mv.pos.y - threat.movement.pos.y > 4.2 && dist > 4.5)) {
      actor.combat.setAttackModeHeld(false);
      mv.releaseSprint();
      clearMovementIntent(actor);
      nav.syncTacticalCrouch(false);
      state.escapeClimbTimer = 0;
      state.escapeClimbLadderIndex = -1;
      actor.aiStatusLabel = 'HIDING';
      return;
    }

    const nx = dist > 1e-4 ? awayX / dist : Math.sin(mv.currentRotation);
    const nz = dist > 1e-4 ? awayZ / dist : Math.cos(mv.currentRotation);

    if (state.escapeClimbTimer <= 0) {
      nav.findBestEscapeRoute(threat, nx, nz);
    }

    // Use watchtower ladder to climb to high safety if selected
    if (state.escapeClimbTimer > 0 && state.escapeClimbLadderIndex >= 0) {
      const ladder = state.physics.world.ladders?.[state.escapeClimbLadderIndex];
      if (ladder && mv.pos.y < ladder.topY - 1.2) {
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'CLIMBING AWAY';
        nav.tryMountLadderNear(ladder, 'up', dt);
        return;
      }
      state.escapeClimbLadderIndex = -1;
      state.escapeClimbTimer = 0;
    }

    // Check if retreat directly behind is blocked
    const backBlocked = state.physics.probePathObstacle(
      mv.pos,
      nx,
      nz,
      1.15,
      PHYSICS_CONSTANTS.STAND_HEIGHT,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      state.pathHitOut,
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
        nav.steerToward(vaultX, vaultZ, true, true, dt, false, true);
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
        const probe = state.physics.probePathObstacle(
          mv.pos,
          tx,
          tz,
          2.2,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          state.pathHitOut,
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
        nav.steerToward(escX, escZ, true, true, dt, false, true);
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
        state.attackCooldown <= 0 &&
        mv.stamina >= 40 &&
        actor.combat.punchTimer <= 0.02;
      nav.syncTacticalCrouch(false);
      const threatYaw = Math.atan2(
        threat.movement.pos.x - mv.pos.x,
        threat.movement.pos.z - mv.pos.z
      );
      actor.intent.refYaw = threatYaw;
      actor.intent.aimYaw = threatYaw;
      actor.intent.walkHeld = false;
      actor.intent.moveZ = -0.25;
      actor.intent.moveX = state.strafeSign * 0.85;
      updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.3, threat.movement.pos.z);

      if (wantCounterKick && !mv.crouching) {
        actor.combat.handleKickAttackPressed(actor.createCombatContext());
        state.attackCooldown = 1.6;
      }
      return;
    }

    actor.aiMood = 'SCARED';
    actor.combat.setAttackModeHeld(false);

    if (state.escapeClimbTimer > 0 && state.escapeClimbLadderIndex < 0) {
      const toClimbDist = Math.hypot(
        state.escapeClimbPointX - mv.pos.x,
        state.escapeClimbPointZ - mv.pos.z
      );
      if (toClimbDist < 0.72) {
        state.escapeClimbTimer = 0;
      } else {
        actor.aiStatusLabel = 'CLIMBING AWAY';
        nav.steerToward(
          state.escapeClimbPointX,
          state.escapeClimbPointZ,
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
      nav.tryTriggerParkourDiveRoll(nx, nz)
    ) {
      actor.aiStatusLabel = 'DIVING AWAY';
      return;
    }

    actor.aiStatusLabel = 'FLEEING';
    const runTargetX = THREE.MathUtils.clamp(mv.pos.x + nx * 9.5, -34, 34);
    const runTargetZ = THREE.MathUtils.clamp(mv.pos.z + nz * 9.5, -34, 34);
    nav.steerToward(runTargetX, runTargetZ, dist < 14.0, true, dt, false, true);
  }

  public updateConfrontBehavior(dt: number, threat: PedActor): void {
    const { state, nav } = this;
    const { actor } = state;
    const mv = actor.movement;
    mv.releaseSprint();
    nav.syncTacticalCrouch(false);
    clearMovementIntent(actor);

    const dx = threat.movement.pos.x - mv.pos.x;
    const dz = threat.movement.pos.z - mv.pos.z;
    const threatDist = Math.hypot(dx, threat.movement.pos.y - mv.pos.y, dz);
    if (threatDist > 1e-3) {
      const targetYaw = Math.atan2(dx, dz);
      const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
      mv.currentRotation += diff * Math.min(1, dt * 8.0);
      actor.intent.refYaw = mv.currentRotation;
      updateAimToward(
        state,
        threat.movement.pos.x,
        threat.movement.pos.y + 1.35,
        threat.movement.pos.z
      );
    }

    actor.combat.setAttackModeHeld(true);
    if (
      !actor.gestureType &&
      actor.combat.punchTimer <= 0 &&
      threatDist < 4.5 &&
      Math.random() < dt * 0.45
    ) {
      actor.triggerGesture(
        actor.personality === 'proud' ? 'CHEST_THUMP' : 'POINT',
        0.85,
        0.85
      );
    }
    if (threatDist < 1.35) {
      actor.intent.walkHeld = true;
      actor.intent.moveZ = -0.35;
      actor.intent.moveX = state.strafeSign * 0.25;
    }
  }

  public updateWaryBehavior(dt: number, threat: PedActor, _playerDist: number): void {
    const { state, nav } = this;
    const { actor } = state;
    const mv = actor.movement;
    mv.releaseSprint();

    const dx = threat.movement.pos.x - mv.pos.x;
    const dz = threat.movement.pos.z - mv.pos.z;
    const distXZ = Math.hypot(dx, dz);

    const isObeying =
      actor.obeyingPlayer ||
      actor.obeyTimer > 0 ||
      actor.aiStatusLabel === 'OBEYING' ||
      actor.aiStatusLabel === 'FOLLOWING' ||
      actor.aiStatusLabel === 'SITTING' ||
      actor.aiStatusLabel === 'HANDS UP';

    if (isObeying) {
      actor.combat.setAttackModeHeld(false);
      if (actor.obeyOrder === 'FOLLOW') {
        nav.syncTacticalCrouch(false);
        const pYaw = threat.movement.currentRotation;
        const sideSign = actor.id.charCodeAt(actor.id.length - 1) % 2 === 0 ? 1 : -1;
        const followX = threat.movement.pos.x - Math.sin(pYaw) * 2.15 - Math.cos(pYaw) * sideSign * 0.85;
        const followZ = threat.movement.pos.z - Math.cos(pYaw) * 2.15 + Math.sin(pYaw) * sideSign * 0.85;
        const fdx = followX - mv.pos.x;
        const fdz = followZ - mv.pos.z;
        const fDist = Math.hypot(fdx, fdz);
        if (fDist > 1.25 && distXZ > 1.85) {
          nav.steerToward(followX, followZ, distXZ > 7.5, false, dt, distXZ < 3.4);
          return;
        }
        clearMovementIntent(actor);
        if (distXZ > 1e-3) {
          const targetYaw = Math.atan2(dx, dz);
          const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
          mv.currentRotation += diff * Math.min(1, dt * 6.5);
          actor.intent.refYaw = mv.currentRotation;
          updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.35, threat.movement.pos.z);
        }
        return;
      }

      if (actor.obeyOrder === 'SIT') {
        clearMovementIntent(actor);
        mv.setCrouchWanted(true);
        if (distXZ > 1e-3) {
          const targetYaw = Math.atan2(dx, dz);
          const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
          mv.currentRotation += diff * Math.min(1, dt * 5.0);
          actor.intent.refYaw = mv.currentRotation;
          updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.15, threat.movement.pos.z);
        }
        if (actor.gestureType !== 'SIT_DOWN' || actor.gestureTimer <= 0.16) {
          actor.triggerGesture('SIT_DOWN', 1.35, 0.96);
        }
        return;
      }

      nav.syncTacticalCrouch(false);
      if (distXZ > 1e-3) {
        const targetYaw = Math.atan2(dx, dz);
        const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
        mv.currentRotation += diff * Math.min(1, dt * 7.5);
        actor.intent.refYaw = mv.currentRotation;
        updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.35, threat.movement.pos.z);
      }
      if (
        (actor.gestureType !== 'HANDS_UP' && actor.gestureType !== 'CALM_PALMS') ||
        actor.gestureTimer <= 0.14
      ) {
        actor.triggerGesture('HANDS_UP', 1.35, 0.94);
      }
      if (distXZ < 2.3 && distXZ > 1e-3) {
        const backX = -dx / distXZ;
        const backZ = -dz / distXZ;
        const cliff = mv.grounded && nav.isCliffAhead(mv.pos, backX, backZ, 0.9);
        const wall = state.physics.probePathObstacle(
          mv.pos,
          backX,
          backZ,
          0.75,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          state.pathHitOut,
          0.04
        );
        actor.intent.walkHeld = true;
        actor.intent.moveZ = cliff || (wall.hit && wall.dist < 0.55) ? 0 : -0.68;
        actor.intent.moveX = 0;
        return;
      }
      clearMovementIntent(actor);
      return;
    }

    nav.syncTacticalCrouch(false);
    const isPostFightWatching =
      actor.aiStatusLabel === 'WATCHING YOU' ||
      actor.aiStatusLabel === 'TRYING TO DEFUSE' ||
      actor.aiStatusLabel === 'COOLING OFF';
    const watchRange = isPostFightWatching ? 12.5 : 4.5;

    if (distXZ < watchRange && distXZ > 1e-3) {
      const targetYaw = Math.atan2(dx, dz);
      const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
      const turnRate = isPostFightWatching ? 10.5 : 6.0;
      mv.currentRotation += diff * Math.min(1, dt * turnRate);
      actor.intent.refYaw = mv.currentRotation;
      updateAimToward(
        state,
        threat.movement.pos.x,
        threat.movement.pos.y + 1.35,
        threat.movement.pos.z
      );

      // Step back slowly if threat steps too close while wary (checking cliff & obstacle safety)
      const backStepDist = isPostFightWatching ? 3.8 : 2.75;
      if (distXZ < backStepDist) {
        const backX = -dx / distXZ;
        const backZ = -dz / distXZ;
        const cliff = mv.grounded && nav.isCliffAhead(mv.pos, backX, backZ, 0.9);
        const wall = state.physics.probePathObstacle(
          mv.pos,
          backX,
          backZ,
          0.75,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          state.pathHitOut,
          0.04
        );
        const threatTargetingMe =
          isPostFightWatching ||
          threat.combat.punchTimer > 0 ||
          threat.aiTargetActorId === actor.id ||
          (threat.combat.attackModeActive &&
            (threat.combat.lockedTargetDummy
              ? threat.combat.lockedTargetDummy.id === actor.id
              : isActorFacingPoint(threat, mv.pos.x, mv.pos.z, 0.88)));
        actor.combat.setAttackModeHeld(threatTargetingMe);
        actor.intent.walkHeld = true;
        actor.intent.moveZ = cliff || (wall.hit && wall.dist < 0.55) ? 0 : -0.75;
        actor.intent.moveX = state.strafeSign * 0.28;
        return;
      }
    }

    actor.combat.setAttackModeHeld(isPostFightWatching && distXZ < 4.2);
    clearMovementIntent(actor);
  }

  public sampleSidewalkRoamCandidate(useSidewalk: boolean): { x: number; z: number } {
    const mv = this.state.actor.movement;
    if (!useSidewalk) {
      const north = mv.pos.z < 0;
      return {
        x: THREE.MathUtils.clamp(-24 + Math.random() * 38, -28, 14),
        z: north ? -7.2 - Math.random() * 2.4 : 7.2 + Math.random() * 2.4,
      };
    }

    // North sidewalk: z in [-10.4, -6.5], x in [-28, 16.5] (skipping swinging door posts x in [0.8, 4.2])
    // South sidewalk: z in [6.6, 10.3], x in [-28, 13.5]
    let pickNorth = Math.random() < 0.5;
    if (mv.pos.z <= -4.0) {
      pickNorth = Math.random() < 0.96;
    } else if (mv.pos.z >= 4.0) {
      pickNorth = Math.random() < 0.04;
    } else {
      pickNorth = mv.pos.z < 0;
    }

    if (pickNorth) {
      let tx = -28 + Math.random() * 44.5;
      if (tx >= 0.8 && tx <= 4.2) {
        tx = tx < 2.5 ? 0.2 : 4.8;
      }
      const tz = -10.3 + Math.random() * 3.5;
      return { x: tx, z: tz };
    }

    const tx = -28 + Math.random() * 41.5;
    const tz = 6.8 + Math.random() * 3.4;
    return { x: tx, z: tz };
  }

  private isSidewalkPointClear(tx: number, tz: number): boolean {
    const { state, nav } = this;
    if (nav.isNearSweeperHazard(tx, tz, 2.2)) return false;
    state.physics.getFloorHeightUnder(
      tx,
      tz,
      0.65,
      0.25,
      state.floorProbeOut,
      state.actor.dummy
    );
    const floorY = state.floorProbeOut.y;
    if (floorY > 0.35) return false;
    // Check torso/body height cleanly ABOVE floor slab (floorY + 0.95 +/- 0.45 => [floorY + 0.50, floorY + 1.40])
    return !state.physics.isPointBlockedByCollider(tx, floorY + 0.95, tz, 0.45);
  }

  public pickRoamPointAwayFrom(awayX: number, awayZ: number, minAwayDist: number): void {
    const { state } = this;
    const mv = state.actor.movement;
    const sidewalkChance = 0.98;

    const north = mv.pos.z < 0;
    let bestX = THREE.MathUtils.clamp(mv.pos.x + (mv.pos.x > awayX ? 7.5 : -7.5), -27, 13);
    let bestZ = north ? -8.4 : 8.4;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < 20; attempt++) {
      const cand = this.sampleSidewalkRoamCandidate(Math.random() < sidewalkChance);
      const tx = cand.x;
      const tz = cand.z;
      if (!this.isSidewalkPointClear(tx, tz)) continue;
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

    state.roamTargetX = bestX;
    state.roamTargetZ = bestZ;
    state.wanderTimer = 7.0 + Math.random() * 4.0;
    state.roamPauseTimer = 0;
    state.roamInitialized = true;
  }

  public pickSafeRoamPoint(): void {
    const { state } = this;
    const mv = state.actor.movement;

    for (let attempt = 0; attempt < 24; attempt++) {
      const cand = this.sampleSidewalkRoamCandidate(true);
      const tx = cand.x;
      const tz = cand.z;
      const moveDist = Math.hypot(tx - mv.pos.x, tz - mv.pos.z);
      if (moveDist < 4.5 || moveDist > 19.0) continue;
      if (!this.isSidewalkPointClear(tx, tz)) continue;
      state.roamTargetX = tx;
      state.roamTargetZ = tz;
      state.wanderTimer = 7.0 + Math.random() * 5.0;
      state.roamInitialized = true;
      return;
    }

    const north = mv.pos.z < 0;
    const shift = mv.pos.x > 0 ? -8.0 : 8.0;
    state.roamTargetX = THREE.MathUtils.clamp(mv.pos.x + shift, -27, 13);
    state.roamTargetZ = north ? -8.4 : 8.4;
    state.wanderTimer = 6.0;
    state.roamInitialized = true;
  }

  public updateCalmIdle(
    dt: number,
    player: PedActor,
    allActors?: readonly PedActor[],
    actorById?: ReadonlyMap<string, PedActor>
  ): void {
    const { state, nav } = this;
    const { actor } = state;
    const mv = actor.movement;
    mv.releaseSprint();
    actor.combat.setAttackModeHeld(false);

    if (actor.socialFocusTimer > 0) {
      const focusTarget =
        (actor.socialFocusTargetId && allActors
          ? findActorById(actor.socialFocusTargetId, allActors, actorById)
          : null) ?? player;
      if (focusTarget && !focusTarget.movement.wasted) {
        const fDx = focusTarget.movement.pos.x - mv.pos.x;
        const fDz = focusTarget.movement.pos.z - mv.pos.z;
        const fDist = Math.hypot(fDx, fDz);
        if (fDist < 7.2 && fDist > 1e-3) {
          nav.syncTacticalCrouch(false);
          clearMovementIntent(actor);
          const desiredYaw = Math.atan2(fDx, fDz);
          const diff = shortestAngleDiff(mv.currentRotation, desiredYaw);
          mv.currentRotation += diff * Math.min(1, dt * 6.5);
          actor.intent.refYaw = mv.currentRotation;
          actor.intent.aimYaw = mv.currentRotation;
          updateAimToward(
            state,
            focusTarget.movement.pos.x,
            focusTarget.movement.pos.y + 1.38,
            focusTarget.movement.pos.z
          );
          return;
        }
      }
    }

    if (!state.roamInitialized) {
      this.pickSafeRoamPoint();
    }

    if (state.roamPauseTimer > 0) {
      state.roamPauseTimer = Math.max(0, state.roamPauseTimer - dt);
      nav.syncTacticalCrouch(false);
      clearMovementIntent(actor);
      return;
    }

    state.wanderTimer -= dt;
    const toTargetDist = Math.hypot(state.roamTargetX - mv.pos.x, state.roamTargetZ - mv.pos.z);

    if (toTargetDist < 1.05 || state.wanderTimer <= 0) {
      state.roamPauseTimer = 0.35 + Math.random() * 1.1;
      this.pickSafeRoamPoint();
      clearMovementIntent(actor);
      return;
    }

    nav.steerToward(state.roamTargetX, state.roamTargetZ, false, false, dt, true);
  }
}
