import * as THREE from 'three';
import { PHYSICS_CONSTANTS } from '../physics';
import {
  clearAmbientBenchGoal,
  clearMovementIntent,
  findActorById,
  isActorFacingPoint,
  NpcBrainState,
  shortestAngleDiff,
  updateAimToward,
} from './npcBrainState';
import { NpcNavigationSystem } from './npcNavigation';
import { PedActor } from './pedActor';

const SCARED_FLEE_LINES = [
  'Leave me alone!',
  'Get away from me!',
  "I don't want trouble!",
  'Stop chasing me!',
  'Back off, stay away!',
  'Somebody help!',
];

const SCARED_CORNERED_LINES = [
  'Please, leave me alone!',
  "Don't hit me!",
  'Stay back!',
  "I'm not fighting you!",
  'Get off me, please!',
];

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

  private maybeSpeakScaredLine(cornered: boolean): void {
    const { actor } = this.state;
    if (actor.scaredTalkCooldown > 0 || actor.bubbleTimer > 0.12) return;
    const pool = cornered ? SCARED_CORNERED_LINES : SCARED_FLEE_LINES;
    const line = pool[Math.floor(Math.random() * pool.length)];
    actor.say(line, 'scared', 2.25);
    actor.scaredTalkCooldown = cornered
      ? 2.4 + Math.random() * 1.6
      : 2.9 + Math.random() * 2.1;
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
    if (!actor.handsTied && state.escapeClimbTimer > 0 && state.escapeClimbLadderIndex >= 0) {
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
      if (!actor.handsTied && backBlocked.climbable && relTop >= 0.34 && relTop <= 2.12) {
        // Climb/vault straight over the fence or crate blocking escape instead of getting cornered
        actor.aiMood = 'SCARED';
        actor.aiStatusLabel = 'VAULTING AWAY';
        this.maybeSpeakScaredLine(false);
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
        this.maybeSpeakScaredLine(false);
        actor.combat.setAttackModeHeld(false);
        const escX = THREE.MathUtils.clamp(mv.pos.x + altX * 7.5, -34, 34);
        const escZ = THREE.MathUtils.clamp(mv.pos.z + altZ * 7.5, -34, 34);
        nav.steerToward(escX, escZ, true, true, dt, false, true);
        if (dist < 8.5) {
          updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.48, threat.movement.pos.z);
        }
        return;
      }

      // Truly cornered: face threat defensively, crouch low, and slip laterally
      actor.aiMood = 'CORNERED';
      actor.aiStatusLabel = 'CORNERED';
      this.maybeSpeakScaredLine(true);
      mv.releaseSprint();
      actor.combat.setAttackModeHeld(!actor.handsTied);
      const wantCounterKick =
        !actor.handsTied &&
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
      actor.intent.walkHeld = true;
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
    this.maybeSpeakScaredLine(false);

    if (!actor.handsTied && state.escapeClimbTimer > 0 && state.escapeClimbLadderIndex < 0) {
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
    if (dist < 8.5) {
      updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.48, threat.movement.pos.z);
    }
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

    actor.combat.setAttackModeHeld(!actor.handsTied);
    if (
      !actor.handsTied &&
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
      actor.obeyMoveMode !== 'NONE' ||
      actor.obeyHandsUp;

    if (isObeying) {
      actor.combat.setAttackModeHeld(false);
      if (
        actor.obeyingPlayer &&
        (actor.obeyUnderThreat || actor.handsTied) &&
        distXZ < 13.0 &&
        !mv.ragdollState.active &&
        !mv.wasted &&
        actor.bubbleTimer <= 0 &&
        actor.pendingReplyTimer <= 0 &&
        actor.captiveWaitTalkCooldown <= 0
      ) {
        const tiedWaitLines = [
          'How long am I gonna wait tied up like this?!',
          'My wrists hurt—how long do I wait?!',
          'You gonna untie me or keep me waiting all day?!',
          'Come on, how long am I supposed to wait with my hands tied?!',
        ];
        const untiedWaitLines = [
          'How long do I have to wait here?!',
          'What are we waiting for—are you letting me go or what?',
          'Come on, how long am I supposed to stay like this?',
          'Are you gonna do something or just leave me waiting?',
          'How much longer do I gotta wait?!',
        ];
        const pool = actor.handsTied ? tiedWaitLines : untiedWaitLines;
        actor.say(pool[Math.floor(Math.random() * pool.length)], 'scared', 2.6);
        actor.captiveWaitTalkCooldown = 7.5 + Math.random() * 5.0;
        if (!actor.obeyHandsUp && !actor.handsTied && actor.sittingBenchId === null) {
          actor.triggerGesture('SHRUG', 0.85, 0.85);
        }
      }
      const moveMode =
        actor.obeyMoveMode !== 'NONE'
          ? actor.obeyMoveMode
          : actor.obeyOrder === 'FOLLOW'
          ? 'FOLLOW'
          : actor.obeyOrder === 'SIT'
          ? 'SIT'
          : 'STAND';

      if (moveMode !== 'SIT' && mv.sittingBenchId !== null) {
        mv.releaseBenchSeat(true);
      }

      if (moveMode === 'FOLLOW') {
        const dyFollow = threat.movement.pos.y - mv.pos.y;
        if (!actor.handsTied && Math.abs(dyFollow) > 1.75) {
          const ladder = nav.findNearestLadder(mv.pos.x, mv.pos.z);
          if (ladder) {
            const ladderDist = Math.hypot(ladder.rungX - mv.pos.x, ladder.rungZ - mv.pos.z);
            const ladderHelps =
              dyFollow > 0
                ? mv.pos.y < ladder.topY - 0.8 && threat.movement.pos.y >= ladder.topY - 1.5
                : mv.pos.y > ladder.baseY + 0.8 && threat.movement.pos.y <= ladder.baseY + 1.5;
            if (ladderDist < 15.0 && ladderHelps && nav.tryMountLadderNear(ladder, dyFollow > 0 ? 'up' : 'down', dt)) {
              return;
            }
          }
        }

        const pYaw = threat.movement.currentRotation;
        const sideSign = actor.id.charCodeAt(actor.id.length - 1) % 2 === 0 ? 1 : -1;
        const followX = threat.movement.pos.x - Math.sin(pYaw) * 2.15 - Math.cos(pYaw) * sideSign * 0.85;
        const followZ = threat.movement.pos.z - Math.cos(pYaw) * 2.15 + Math.sin(pYaw) * sideSign * 0.85;
        const fdx = followX - mv.pos.x;
        const fdz = followZ - mv.pos.z;
        const fDist = Math.hypot(fdx, fdz);
        const mirrorCrouch = threat.movement.crouching && distXZ < 6.0;

        if (fDist > 1.25 && (distXZ > 1.85 || Math.abs(dyFollow) > 1.15)) {
          const wantSprint = distXZ > 5.8 || (threat.movement.sprintHeld && distXZ > 3.2);
          nav.steerToward(
            followX,
            followZ,
            wantSprint,
            true,
            dt,
            distXZ < 2.9,
            true,
            mirrorCrouch
          );
          updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + (threat.movement.crouching ? 1.0 : 1.48), threat.movement.pos.z);
          return;
        }
        clearMovementIntent(actor);
        mv.setCrouchWanted(mirrorCrouch);
        if (distXZ > 1e-3) {
          const targetYaw = Math.atan2(dx, dz);
          const diff = shortestAngleDiff(mv.currentRotation, targetYaw);
          if (Math.abs(diff) > 0.72) {
            mv.currentRotation += diff * Math.min(1, dt * 3.5);
          }
          actor.intent.refYaw = mv.currentRotation;
          updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + (threat.movement.crouching ? 1.0 : 1.48), threat.movement.pos.z);
        }
        return;
      }

      if (moveMode === 'SIT') {
        const benches = state.physics.world.benches;
        const targetBench =
          actor.sittingBenchId && benches
            ? benches.find((b) => b.id === actor.sittingBenchId)
            : undefined;
        const targetSeat =
          targetBench && actor.sittingSeatIdx >= 0
            ? targetBench.seats[actor.sittingSeatIdx]
            : undefined;
        const seatAvailable =
          Boolean(targetBench && targetSeat) &&
          (targetSeat!.occupantId === null || targetSeat!.occupantId === actor.id);

        if (targetBench && targetSeat && seatAvailable) {
          if (mv.sittingBenchId !== targetBench.id) {
            mv.setCrouchWanted(false);
            const distApp = Math.hypot(
              targetSeat.approachX - mv.pos.x,
              targetSeat.approachZ - mv.pos.z
            );
            const distSeat = Math.hypot(
              targetSeat.worldX - mv.pos.x,
              targetSeat.worldZ - mv.pos.z
            );
            if (
              (distApp <= 0.44 || distSeat <= 0.72) &&
              Math.abs(mv.pos.y - targetBench.baseY) <= 0.45
            ) {
              mv.sitOnBenchSeat(targetBench.id, actor.sittingSeatIdx);
              clearMovementIntent(actor);
            } else {
              nav.steerToward(
                targetSeat.approachX,
                targetSeat.approachZ,
                false,
                false,
                dt,
                true
              );
            }
          } else {
            clearMovementIntent(actor);
            mv.setCrouchWanted(false);
          }
          if (distXZ > 1e-3) {
            updateAimToward(
              state,
              threat.movement.pos.x,
              threat.movement.pos.y + 1.42,
              threat.movement.pos.z
            );
          }
          return;
        }

        if (mv.sittingBenchId !== null) {
          mv.releaseBenchSeat(true);
        }
        actor.sittingBenchId = null;
        actor.sittingSeatIdx = -1;
        clearMovementIntent(actor);
        mv.setCrouchWanted(true);
        actor.intent.refYaw = mv.currentRotation;
        if (distXZ > 1e-3 && distXZ < 7.0) {
          updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.42, threat.movement.pos.z);
        }
        return;
      }

      // STAND while obeying: hold exact spot & heading (no backing up or rotating)
      nav.syncTacticalCrouch(false);
      clearMovementIntent(actor);
      actor.intent.refYaw = mv.currentRotation;
      if (distXZ > 1e-3 && distXZ < 7.0) {
        updateAimToward(state, threat.movement.pos.x, threat.movement.pos.y + 1.48, threat.movement.pos.z);
      }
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
      if (isPostFightWatching) {
        mv.currentRotation += diff * Math.min(1, dt * 9.0);
      } else if (Math.abs(diff) > 0.62) {
        mv.currentRotation += diff * Math.min(1, dt * 2.8);
      }
      actor.intent.refYaw = mv.currentRotation;
      updateAimToward(
        state,
        threat.movement.pos.x,
        threat.movement.pos.y + 1.46,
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
        actor.combat.setAttackModeHeld(threatTargetingMe && !actor.handsTied);
        actor.intent.walkHeld = true;
        actor.intent.moveZ = cliff || (wall.hit && wall.dist < 0.55) ? 0 : -0.75;
        actor.intent.moveX = state.strafeSign * 0.28;
        return;
      }
    }

    actor.combat.setAttackModeHeld(isPostFightWatching && distXZ < 4.2 && !actor.handsTied);
    clearMovementIntent(actor);
  }

  public sampleSidewalkRoamCandidate(
    useSidewalk: boolean,
    forcedTurf?: 'NORTH_RTS' | 'SOUTH_LKS' | null
  ): { x: number; z: number } {
    const actor = this.state.actor;
    const mv = actor.movement;
    const turfBias: 'NORTH_RTS' | 'SOUTH_LKS' | null =
      forcedTurf !== undefined
        ? forcedTurf
        : actor.groupId === 'player_lks'
        ? 'SOUTH_LKS'
        : actor.groupId === 'rts_crew'
        ? 'NORTH_RTS'
        : null;

    let pickNorth: boolean;
    if (turfBias === 'SOUTH_LKS') {
      pickNorth = false;
    } else if (turfBias === 'NORTH_RTS') {
      pickNorth = true;
    } else if (mv.pos.z <= -4.0) {
      pickNorth = Math.random() < 0.90;
    } else if (mv.pos.z >= 4.0) {
      pickNorth = Math.random() < 0.10;
    } else {
      pickNorth = mv.pos.z < 0;
    }

    const snapOutOfAvenue = (rawX: number): number => {
      let x = THREE.MathUtils.clamp(rawX, -126, 126);
      if (x > -64.5 && x < -51.5) x = x < -58 ? -65.0 : -51.0;
      if (x > 57.5 && x < 70.5) x = x < 64 ? 57.0 : 71.0;
      return x;
    };

    if (!useSidewalk) {
      const rx = snapOutOfAvenue(
        THREE.MathUtils.clamp(mv.pos.x + (Math.random() - 0.5) * 32, -124, 124)
      );
      return {
        x: rx,
        z: pickNorth ? -7.2 - Math.random() * 2.6 : 7.2 + Math.random() * 2.6,
      };
    }

    // Bias toward local neighborhood within ~38m so NPCs patrol naturally instead of ping-ponging across 260m
    const localCenter = THREE.MathUtils.clamp(mv.pos.x, -116, 116);
    const zoneRoll = Math.random();

    if (pickNorth) {
      if (zoneRoll < 0.62) {
        // North Boulevard Sidewalk (RTS)
        let tx = snapOutOfAvenue(localCenter + (Math.random() - 0.5) * 64);
        if (tx >= 0.8 && tx <= 4.2) tx = tx < 2.5 ? 0.2 : 4.8;
        return { x: tx, z: -10.3 + Math.random() * 3.4 };
      }
      if (zoneRoll < 0.80) {
        // North-South Avenue Sidewalks on RTS side
        const aveChoices = [-65.0, -51.0, 57.0, 71.0];
        const ax = aveChoices[Math.floor(Math.random() * aveChoices.length)] + (Math.random() - 0.5) * 1.4;
        const az = -14.0 - Math.random() * 62.0;
        return { x: ax, z: az };
      }
      if (zoneRoll < 0.91 && mv.pos.x < -55) {
        // NW RTS Skate/Parkour Courtyard walk zone
        return {
          x: -112 + Math.random() * 36,
          z: -36 + Math.random() * 14,
        };
      }
      // North Ring Sidewalk
      const tx = snapOutOfAvenue(localCenter + (Math.random() - 0.5) * 68);
      return { x: tx, z: Math.random() < 0.5 ? -84.2 + Math.random() * 2.2 : -97.8 + Math.random() * 2.2 };
    }

    // South ŁKS Turf Sidewalks & Plazas
    if (zoneRoll < 0.58) {
      // South Boulevard Sidewalk (ŁKS)
      const tx = snapOutOfAvenue(localCenter + (Math.random() - 0.5) * 64);
      return { x: tx, z: 6.9 + Math.random() * 3.3 };
    }
    if (zoneRoll < 0.78) {
      // North-South Avenue Sidewalks on ŁKS side
      const aveChoices = [-65.0, -51.0, 57.0, 71.0];
      const ax = aveChoices[Math.floor(Math.random() * aveChoices.length)] + (Math.random() - 0.5) * 1.4;
      const az = 14.0 + Math.random() * 62.0;
      return { x: ax, z: az };
    }
    if (zoneRoll < 0.90) {
      // SW ŁKS Polesie Park Courtyard & South-Central Courtyard walkways
      if (mv.pos.x < -30 || Math.random() < 0.55) {
        return {
          x: -108 + Math.random() * 32,
          z: 36 + Math.random() * 26,
        };
      }
      return {
        x: -24 + Math.random() * 58,
        z: 34 + Math.random() * 10,
      };
    }
    // South Ring Sidewalk
    const tx = snapOutOfAvenue(localCenter + (Math.random() - 0.5) * 68);
    return { x: tx, z: Math.random() < 0.5 ? 82.0 + Math.random() * 2.2 : 95.8 + Math.random() * 2.2 };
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

    const north =
      state.actor.groupId === 'rts_crew'
        ? true
        : state.actor.groupId === 'player_lks'
        ? false
        : mv.pos.z < 0;
    let bestX = THREE.MathUtils.clamp(mv.pos.x + (mv.pos.x > awayX ? 8.5 : -8.5), -126, 126);
    let bestZ = north ? -8.4 : 8.4;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < 22; attempt++) {
      const cand = this.sampleSidewalkRoamCandidate(Math.random() < sidewalkChance);
      const tx = cand.x;
      const tz = cand.z;
      if (!this.isSidewalkPointClear(tx, tz)) continue;
      const awayDist = Math.hypot(tx - awayX, tz - awayZ);
      const moveDist = Math.hypot(tx - mv.pos.x, tz - mv.pos.z);
      if (moveDist < 3.5) continue;
      const score = awayDist + (awayDist >= minAwayDist ? 4.0 : 0) - Math.abs(moveDist - 12.0) * 0.20;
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
    const actor = state.actor;
    const mv = actor.movement;
    const needsTurfReturn =
      (actor.groupId === 'player_lks' && mv.pos.z < 5.0) ||
      (actor.groupId === 'rts_crew' && mv.pos.z > -5.0);
    const maxStepDist = needsTurfReturn ? 55.0 : 28.0;

    for (let attempt = 0; attempt < 28; attempt++) {
      const cand = this.sampleSidewalkRoamCandidate(true);
      const tx = cand.x;
      const tz = cand.z;
      const moveDist = Math.hypot(tx - mv.pos.x, tz - mv.pos.z);
      if (moveDist < 4.5 || moveDist > maxStepDist) continue;
      if (!this.isSidewalkPointClear(tx, tz)) continue;
      state.roamTargetX = tx;
      state.roamTargetZ = tz;
      state.wanderTimer = needsTurfReturn ? 12.0 : 7.0 + Math.random() * 5.0;
      state.roamInitialized = true;
      return;
    }

    const north =
      actor.groupId === 'rts_crew'
        ? true
        : actor.groupId === 'player_lks'
        ? false
        : mv.pos.z < 0;
    const shift = mv.pos.x > 0 ? -9.0 : 9.0;
    let fallbackX = THREE.MathUtils.clamp(mv.pos.x + shift, -126, 126);
    if (fallbackX > -64.5 && fallbackX < -51.5) fallbackX = -50.5;
    if (fallbackX > 57.5 && fallbackX < 70.5) fallbackX = 56.5;
    state.roamTargetX = fallbackX;
    state.roamTargetZ = north ? -8.4 : 8.4;
    state.wanderTimer = 8.0;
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
    if (state.ambientBenchCooldown > 0) {
      state.ambientBenchCooldown = Math.max(0, state.ambientBenchCooldown - dt);
    }

    const isPlayerHomie = Boolean(actor.groupId && actor.groupId === player.groupId);
    const benches = state.physics.world.benches ?? [];

    // Friendly homies sometimes (not always) walk over and sit right next to a seated player
    if (
      isPlayerHomie &&
      !player.movement.wasted &&
      player.movement.sittingBenchId !== null &&
      player.movement.sittingSeatIdx >= 0
    ) {
      const benchKey = `${player.movement.sittingBenchId}:${player.movement.sittingSeatIdx}`;
      if (state.homieBenchDecisionKey !== benchKey) {
        state.homieBenchDecisionKey = benchKey;
        const pDist = mv.pos.distanceTo(player.movement.pos);
        if (
          pDist <= 18.0 &&
          state.ambientBenchId === null &&
          mv.sittingBenchId === null &&
          Math.random() < 0.48
        ) {
          const adjIdx = player.movement.sittingSeatIdx === 0 ? 1 : 0;
          const playerBench = benches.find((b) => b.id === player.movement.sittingBenchId);
          const adjSeat = playerBench?.seats[adjIdx];
          if (playerBench && adjSeat && adjSeat.occupantId === null) {
            adjSeat.occupantId = actor.id;
            state.ambientBenchId = playerBench.id;
            state.ambientSeatIdx = adjIdx;
            state.ambientBenchTimer = 24.0 + Math.random() * 20.0;
            actor.aiStatusLabel = 'CHILLING';
          }
        }
      }
    } else if (state.homieBenchDecisionKey !== '') {
      // Player stood up -> homie finishes sitting shortly after instead of staying forever
      state.homieBenchDecisionKey = '';
      if (state.ambientBenchId !== null) {
        state.ambientBenchTimer = Math.min(state.ambientBenchTimer, 1.0 + Math.random() * 1.6);
      }
    }

    let hasHeadLookOverride = false;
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
          hasHeadLookOverride = true;
          updateAimToward(
            state,
            focusTarget.movement.pos.x,
            focusTarget.movement.pos.y + (focusTarget.movement.crouching ? 1.05 : 1.50),
            focusTarget.movement.pos.z
          );
          if (!actor.socialFocusPassiveOnly && state.ambientBenchId === null && mv.sittingBenchId === null) {
            nav.syncTacticalCrouch(false);
            clearMovementIntent(actor);
            const desiredYaw = Math.atan2(fDx, fDz);
            const diff = shortestAngleDiff(mv.currentRotation, desiredYaw);
            // Turn body gradually only when off-angle so head turns naturally first
            if (Math.abs(diff) > 0.72) {
              mv.currentRotation += diff * Math.min(1, dt * 3.6);
            }
            actor.intent.refYaw = mv.currentRotation;
            return;
          }
        }
      }
    }

    // Active ambient bench behavior (walking to reserved seat or resting seated)
    if (state.ambientBenchId !== null) {
      const bench = benches.find((b) => b.id === state.ambientBenchId);
      const seat = bench?.seats[state.ambientSeatIdx];
      const seatStillOurs = Boolean(
        bench &&
          seat &&
          (seat.occupantId === null || seat.occupantId === actor.id) &&
          state.ambientBenchTimer > 0
      );

      if (!seatStillOurs || !bench || !seat) {
        clearAmbientBenchGoal(state, true);
        state.ambientBenchCooldown = 24.0 + Math.random() * 22.0;
        if (actor.aiStatusLabel === 'CHILLING') actor.aiStatusLabel = '';
        this.pickSafeRoamPoint();
      } else {
        seat.occupantId = actor.id;
        if (mv.sittingBenchId === bench.id) {
          state.ambientBenchTimer = Math.max(0, state.ambientBenchTimer - dt);
          actor.sittingBenchId = bench.id;
          actor.sittingSeatIdx = state.ambientSeatIdx;
          actor.aiStatusLabel = 'CHILLING';
          mv.setCrouchWanted(false);
          clearMovementIntent(actor);
          if (!hasHeadLookOverride) {
            const pDist = mv.pos.distanceTo(player.movement.pos);
            if (!player.movement.wasted && pDist < 4.5) {
              updateAimToward(
                state,
                player.movement.pos.x,
                player.movement.pos.y + (player.movement.sittingBenchId ? 1.12 : 1.48),
                player.movement.pos.z
              );
            } else {
              actor.intent.aimYaw = mv.currentRotation;
              actor.intent.aimPitch = 0;
            }
          }
          return;
        }

        // Walk up to reserved bench approach point and sit
        const distApp = Math.hypot(seat.approachX - mv.pos.x, seat.approachZ - mv.pos.z);
        const distSeat = Math.hypot(seat.worldX - mv.pos.x, seat.worldZ - mv.pos.z);
        if ((distApp <= 0.46 || distSeat <= 0.78) && Math.abs(mv.pos.y - bench.baseY) <= 0.48) {
          if (mv.sitOnBenchSeat(bench.id, state.ambientSeatIdx)) {
            actor.sittingBenchId = bench.id;
            actor.sittingSeatIdx = state.ambientSeatIdx;
            actor.aiStatusLabel = 'CHILLING';
          }
          clearMovementIntent(actor);
          return;
        }

        // Timeout safety if path to bench gets interrupted for too long
        state.ambientBenchTimer = Math.max(0, state.ambientBenchTimer - dt * 0.45);
        nav.steerToward(seat.approachX, seat.approachZ, false, false, dt, true);
        return;
      }
    } else if (mv.sittingBenchId !== null) {
      mv.releaseBenchSeat(true);
      actor.sittingBenchId = null;
      actor.sittingSeatIdx = -1;
    }

    if (!hasHeadLookOverride) {
      actor.intent.aimYaw = mv.currentRotation;
      actor.intent.aimPitch = 0;
    }

    // Keep calm ŁKS on South turf & calm RTS on North turf unless fighting/following
    const wrongTurfGoal =
      (actor.groupId === 'player_lks' && (mv.pos.z < 2.0 || state.roamTargetZ < 5.5)) ||
      (actor.groupId === 'rts_crew' && (mv.pos.z > -2.0 || state.roamTargetZ > -5.5));
    if (!state.roamInitialized || wrongTurfGoal) {
      if (wrongTurfGoal) state.roamPauseTimer = 0;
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
      // Occasionally sit on a nearby free bench on home turf when finishing a sidewalk stroll
      if (state.ambientBenchCooldown <= 0 && actor.socialFocusTimer <= 0) {
        let totalBenchSeated = 0;
        for (let b = 0; b < benches.length; b++) {
          for (let s = 0; s < benches[b].seats.length; s++) {
            if (benches[b].seats[s].occupantId !== null) totalBenchSeated++;
          }
        }
        state.ambientBenchCooldown = 26.0 + Math.random() * 24.0;
        if (totalBenchSeated < 4 && Math.random() < 0.24) {
          const freeBench = mv.findNearestFreeBenchForPoint(mv.pos.x, mv.pos.y, mv.pos.z, 13.5);
          const benchOnHomeTurf =
            !freeBench ||
            (actor.groupId === 'player_lks'
              ? freeBench.bench.z > 2.0
              : actor.groupId === 'rts_crew'
              ? freeBench.bench.z < -2.0
              : true);
          if (freeBench && benchOnHomeTurf) {
            freeBench.seat.occupantId = actor.id;
            state.ambientBenchId = freeBench.bench.id;
            state.ambientSeatIdx = freeBench.seatIdx;
            state.ambientBenchTimer = 11.0 + Math.random() * 9.0;
            clearMovementIntent(actor);
            return;
          }
        }
      }

      state.roamPauseTimer = 0.35 + Math.random() * 1.1;
      this.pickSafeRoamPoint();
      clearMovementIntent(actor);
      return;
    }

    nav.steerToward(state.roamTargetX, state.roamTargetZ, false, false, dt, true);
  }
}
