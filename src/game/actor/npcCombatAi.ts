import * as THREE from 'three';
import { PHYSICS_CONSTANTS } from '../physics';
import {
  isActorFacingPoint,
  isHeavyStrike,
  NpcBrainState,
  updateAimToward,
} from './npcBrainState';
import { NpcNavigationSystem } from './npcNavigation';
import { NpcPerceptionSystem } from './npcPerception';
import { PedActor } from './pedActor';

/**
 * Handles NPC melee combat tactics, pursuit, defensive dodge rolls,
 * guard/crouch counters, stamina pacing, and combo/kick selection.
 */
export class NpcCombatAiSystem {
  private readonly state: NpcBrainState;
  private readonly nav: NpcNavigationSystem;
  private readonly perception: NpcPerceptionSystem;

  constructor(
    state: NpcBrainState,
    nav: NpcNavigationSystem,
    perception: NpcPerceptionSystem
  ) {
    this.state = state;
    this.nav = nav;
    this.perception = perception;
  }

  public tryTriggerCombatRoll(
    worldDirX: number,
    worldDirZ: number,
    facingYaw: number,
    minStaminaRequired: number
  ): boolean {
    const { state, nav } = this;
    const { actor } = state;
    const mv = actor.movement;

    if (
      state.rollCooldown > 0 ||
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

    if (state.physics.isDiveBlockedAhead(mv.pos, rollYaw)) {
      return false;
    }
    if (!nav.isSafeRollFloor(mv.pos.x, mv.pos.y, mv.pos.z, rx, rz)) {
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
    state.rollCooldown =
      THREE.MathUtils.lerp(3.1, 1.05, skill) +
      Math.random() * THREE.MathUtils.lerp(1.1, 0.45, skill);
    state.counterWindowTimer = skill >= 0.34 ? THREE.MathUtils.lerp(0.28, 0.85, skill) : 0;
    state.comboFollowupsLeft = 0;
    return true;
  }

  public updateCombatAndPursuit(
    dt: number,
    target: PedActor,
    allActors: readonly PedActor[],
    player: PedActor,
    worldTime: number,
    shared?: { nowPerfSec: number }
  ): void {
    const { state, nav, perception } = this;
    const { actor } = state;
    const mv = actor.movement;
    const tMv = target.movement;

    const dx = tMv.pos.x - mv.pos.x;
    const dy = tMv.pos.y - mv.pos.y;
    const dz = tMv.pos.z - mv.pos.z;
    const distXZ = Math.hypot(dx, dz);
    const targetYaw = distXZ > 1e-3 ? Math.atan2(dx, dz) : mv.currentRotation;

    state.combatElapsedTimer += dt;
    const nowPerf = shared ? shared.nowPerfSec : performance.now() * 0.001;
    const realExchange =
      actor.combat.punchTimer > 0.12 ||
      target.combat.punchTimer > 0.12 ||
      nowPerf - actor.lastHitTimestamp < 0.45 ||
      nowPerf - target.lastHitTimestamp < 0.45;
    if (realExchange) {
      state.noExchangeTimer = 0;
    } else {
      state.noExchangeTimer += dt;
    }

    const radialAwaySpeed =
      distXZ > 1e-3 ? (tMv.vel.x * dx + tMv.vel.z * dz) / distXZ : 0;
    const targetRunningAway = distXZ > 9.0 && radialAwaySpeed > 3.2;
    const playerDist = player.movement.pos.distanceTo(mv.pos);
    const isHelpingPlayer =
      actor.aiStatusLabel === 'HELPING YOU' || actor.aiStatusLabel === 'BACKING YOU';

    const targetUnreachableNow =
      (Math.abs(dy) > 2.8 && !mv.activeLadder) ||
      distXZ > 12.5 ||
      targetRunningAway ||
      (target.aiMood === 'SCARED' && distXZ > 6.2);
    if (targetUnreachableNow) {
      state.unreachableTimer +=
        dt * (distXZ > 13.0 || targetRunningAway ? 2.4 : 1.0);
    } else {
      state.unreachableTimer = Math.max(0, state.unreachableTimer - dt * 1.5);
    }

    const cjStillFightingTarget =
      isHelpingPlayer &&
      playerDist < 12.5 &&
      !player.movement.wasted &&
      !target.movement.wasted &&
      ((target.aiMood === 'COMBAT' && target.aiTargetActorId === player.id) ||
        (player.combat.lockedTargetDummy?.id === target.id &&
          (player.combat.attackModeActive || player.combat.punchTimer > 0)) ||
        (nowPerf - target.lastHitTimestamp < 4.0 && target.lastAttackerDummyId === player.id));

    // Disengage cleanly if target fled, player ran away, stalemate, or brawl ran too long
    const selfHpRatio = mv.health / Math.max(1, mv.maxHealth);
    const targetHpRatio = tMv.health / Math.max(1, tMv.maxHealth);
    const opponentFleeing =
      (target.aiMood === 'SCARED' || target.aiMood === 'CORNERED') && distXZ > 5.0;
    const playerLeftHelpFight =
      isHelpingPlayer && (player.movement.wasted || playerDist > 14.5);
    const hardLeash = distXZ > 17.5;
    const stalemate = !cjStillFightingTarget && state.noExchangeTimer >= 4.4;
    const unreachable = state.unreachableTimer >= 1.8 || hardLeash;
    const decidedOrTired =
      !cjStillFightingTarget &&
      state.combatElapsedTimer >= 9.2 &&
      (actor.temperament !== 'aggressive' ||
        selfHpRatio < 0.40 ||
        targetHpRatio < 0.25 ||
        mv.exhaustedTimer > 0 ||
        tMv.exhaustedTimer > 0);
    const prolongedBrawl = !cjStillFightingTarget && state.combatElapsedTimer >= 13.0;

    if (
      playerLeftHelpFight ||
      opponentFleeing ||
      stalemate ||
      unreachable ||
      decidedOrTired ||
      prolongedBrawl
    ) {
      perception.enterEaseUp(
        tMv.pos.x,
        tMv.pos.z,
        12.0,
        opponentFleeing || unreachable || playerLeftHelpFight ? 'EASING UP' : 'DISENGAGING',
        target.id,
        worldTime
      );
      return;
    }

    updateAimToward(state, tMv.pos.x, tMv.pos.y + 1.25, tMv.pos.z);

    // 1. Vertical navigation: climb ladder up/down if target is on a watchtower or below
    if (dy > 2.4) {
      const ladder = nav.findNearestLadder(tMv.pos.x, tMv.pos.z);
      if (ladder) {
        mv.setCrouchWanted(false);
        nav.tryMountLadderNear(ladder, 'up', dt);
        return;
      }
    } else if (dy < -2.2 && mv.pos.y > 2.6) {
      const ladder = nav.findNearestLadder(mv.pos.x, mv.pos.z);
      if (ladder) {
        mv.setCrouchWanted(false);
        nav.tryMountLadderNear(ladder, 'down', dt);
        return;
      }
    }

    const targetIsDown = tMv.ragdollState.active || tMv.wasted;

    // 2. Respect downed/ragdolled opponent: wait cleanly without walking off ledges
    if (targetIsDown) {
      mv.releaseSprint();
      nav.syncTacticalCrouch(false);
      state.comboFollowupsLeft = 0;
      state.attackCooldown = Math.max(state.attackCooldown, 0.55);
      actor.combat.setAttackModeHeld(distXZ < 3.6);
      actor.intent.refYaw = targetYaw;
      actor.intent.aimYaw = targetYaw;
      actor.intent.walkHeld = true;

      let footZ = 0;
      let footX = state.strafeSign * 0.32;
      if (distXZ < 1.85) {
        footZ = -0.75;
        footX = state.strafeSign * 0.35;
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
        const cliff = mv.grounded && nav.isCliffAhead(mv.pos, wnx, wnz, 0.9);
        const footHit = state.physics.probePathObstacle(
          mv.pos,
          wnx,
          wnz,
          0.75,
          PHYSICS_CONSTANTS.STAND_HEIGHT,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          state.pathHitOut,
          0.04
        );
        if (cliff || (footHit.hit && footHit.dist < 0.52)) {
          state.strafeSign = state.strafeSign === 1 ? -1 : 1;
          footZ = Math.max(0, footZ);
          footX = cliff ? 0 : state.strafeSign * 0.35;
        }
      }
      actor.intent.moveZ = footZ;
      actor.intent.moveX = footX;
      return;
    }

    // 2b. If 2+ closer teammates are already crowding this single target and they aren't focusing us,
    // hold a threatening perimeter orbit instead of 5 NPCs dogpiling into 1m radius
    const closerMeleeCount = perception.countCloserMeleeAttackers(target, allActors, player);
    if (closerMeleeCount >= 2 && target.aiTargetActorId !== actor.id && distXZ < 4.5) {
      mv.releaseSprint();
      nav.syncTacticalCrouch(false);
      actor.combat.setAttackModeHeld(true);
      actor.intent.refYaw = targetYaw;
      actor.intent.aimYaw = targetYaw;
      actor.intent.walkHeld = true;
      let periZ = 0;
      if (distXZ < 2.55) periZ = -0.7;
      else if (distXZ > 3.55) periZ = 0.65;
      actor.intent.moveZ = periZ;
      actor.intent.moveX = state.strafeSign * 0.55;
      return;
    }

    const skill = actor.combatSkill;

    // 3. Read incoming strikes at mid/close range -> dodge roll or guard based on combatSkill
    const incomingStrike =
      target.combat.punchTimer > 0 &&
      target.combat.getPunchProgress() < 0.58 &&
      distXZ < 2.85 &&
      isActorFacingPoint(target, mv.pos.x, mv.pos.z, 0.25);

    if (incomingStrike && state.lastReactedPlayerStrikeId !== target.combat.combatStrikeId) {
      state.lastReactedPlayerStrikeId = target.combat.combatStrikeId;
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

      state.guardHoldTimer = heavy
        ? THREE.MathUtils.lerp(0.22, 0.72, skill)
        : THREE.MathUtils.lerp(0.16, 0.54, skill);
      state.counterWindowTimer = skill >= 0.32 ? THREE.MathUtils.lerp(0.24, 0.82, skill) : 0;
    }

    // 4. Chase target when outside close melee range (with skilled flank/closing roll)
    if (distXZ > 2.55) {
      state.crouchHoldTimer = 0;
      if (
        skill >= 0.45 &&
        distXZ <= 3.35 &&
        !state.conservingStamina &&
        mv.stamina >= 120 &&
        state.rollCooldown <= 0 &&
        Math.random() < THREE.MathUtils.lerp(0.01, 0.08, skill)
      ) {
        const fwdX = Math.sin(targetYaw);
        const fwdZ = Math.cos(targetYaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const flankX = fwdX * 0.72 + rightX * state.strafeSign * 0.68;
        const flankZ = fwdZ * 0.72 + rightZ * state.strafeSign * 0.68;
        if (this.tryTriggerCombatRoll(flankX, flankZ, targetYaw, 115)) {
          return;
        }
      }

      actor.combat.setAttackModeHeld(false);
      nav.steerToward(tMv.pos.x, tMv.pos.z, distXZ > 4.2, true, dt);
      return;
    }

    // 5. Close-quarters melee engagement & stamina management
    mv.releaseSprint();
    state.crouchHoldTimer = 0;
    nav.syncTacticalCrouch(false);
    actor.intent.refYaw = targetYaw;
    actor.intent.aimYaw = targetYaw;

    const recoveringStamina = mv.exhaustedTimer > 0 || mv.stamina < 44;
    const lowStaminaThreshold = THREE.MathUtils.lerp(68, 118, skill);
    const lowStaminaMode = state.conservingStamina || mv.stamina < lowStaminaThreshold;

    const guardEngageDist = THREE.MathUtils.lerp(1.75, 2.55, skill);
    const shouldHoldGuard =
      distXZ < guardEngageDist ||
      state.guardHoldTimer > 0 ||
      (incomingStrike && skill >= 0.28) ||
      recoveringStamina;
    actor.combat.setAttackModeHeld(shouldHoldGuard);

    // Tactical footwork with smooth deadband + slight per-actor spacing spread so groups surround cleanly
    const idSeed = actor.id.charCodeAt(actor.id.length - 1);
    const spacingBias = ((idSeed % 3) - 1) * 0.14;
    const desiredDist = recoveringStamina ? 2.25 : 1.24 + spacingBias;
    actor.intent.walkHeld = recoveringStamina;

    let moveZ = 0;
    let moveX = state.strafeSign * (recoveringStamina ? 0.30 : THREE.MathUtils.lerp(0.28, 0.56, skill));
    if (distXZ > desiredDist + 0.26) {
      moveZ = recoveringStamina ? 0.45 : 0.85;
      moveX = state.strafeSign * 0.32;
    } else if (distXZ < desiredDist - 0.30) {
      moveZ = -0.68;
      moveX = state.strafeSign * 0.50;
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
      const cliff = mv.grounded && nav.isCliffAhead(mv.pos, wnx, wnz, 0.85);
      const footHit = state.physics.probePathObstacle(
        mv.pos,
        wnx,
        wnz,
        0.75,
        PHYSICS_CONSTANTS.STAND_HEIGHT,
        PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
        state.pathHitOut,
        0.04
      );
      if (cliff || (footHit.hit && footHit.dist < 0.50)) {
        state.strafeSign = state.strafeSign === 1 ? -1 : 1;
        state.strafeFlipTimer = 1.4;
        moveZ = moveZ < 0 ? 0.15 : moveZ;
        moveX = cliff ? 0 : state.strafeSign * 0.55;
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
      state.rollCooldown <= 0 &&
      distXZ > 1.75 &&
      distXZ <= 2.45 &&
      actor.combat.punchTimer <= 0 &&
      Math.random() < dt * THREE.MathUtils.lerp(0.12, 0.72, skill)
    ) {
      if (this.tryTriggerCombatRoll(cRightX * state.strafeSign, cRightZ * state.strafeSign, targetYaw, 125)) {
        return;
      }
    }

    if (recoveringStamina) {
      state.comboFollowupsLeft = 0;
      return;
    }
    if (mv.hitStaggerTimer > 0.05 || (incomingStrike && state.guardHoldTimer > 0.08)) {
      return;
    }

    const canCounter =
      skill >= 0.32 && state.counterWindowTimer > 0 && target.combat.punchTimer <= 0.08;
    const canStrikeNow =
      (state.attackCooldown <= 0 || canCounter) &&
      distXZ <= 1.78 &&
      mv.grounded &&
      mv.landHardTimer <= 0 &&
      mv.hitStaggerTimer <= 0.02 &&
      mv.stamina >= 30 &&
      actor.combat.punchTimer <= 0.02;

    if (canStrikeNow) {
      const cCtx = actor.createCombatContext();
      state.counterWindowTimer = 0;

      const canUseKick = !mv.crouching && !lowStaminaMode && mv.stamina >= 92;
      const kickMidChance = THREE.MathUtils.lerp(0.10, 0.42, skill);
      const kickGuardBreakChance = THREE.MathUtils.lerp(0.05, 0.36, skill);
      const useKick =
        canUseKick &&
        ((distXZ > 1.15 && Math.random() < kickMidChance) ||
          (target.combat.attackModeActive && Math.random() < kickGuardBreakChance));

      if (useKick) {
        actor.combat.handleKickAttackPressed(cCtx);
        state.comboFollowupsLeft = 0;
        state.attackCooldown = THREE.MathUtils.lerp(1.32, 0.72, skill) + Math.random() * 0.42;
      } else {
        actor.combat.handlePrimaryAttackPressed(cCtx);
        const baseCd = THREE.MathUtils.lerp(1.06, 0.40, skill);
        const jitterCd = THREE.MathUtils.lerp(0.58, 0.24, skill);
        if (lowStaminaMode) {
          state.comboFollowupsLeft = 0;
          state.attackCooldown = baseCd * 1.15 + Math.random() * jitterCd;
        } else if (state.comboFollowupsLeft > 0) {
          state.comboFollowupsLeft--;
          state.attackCooldown = THREE.MathUtils.lerp(0.36, 0.19, skill) + Math.random() * 0.10;
        } else {
          const comboChance = skill < 0.32 ? 0.12 : THREE.MathUtils.lerp(0.28, 0.84, skill);
          state.comboFollowupsLeft =
            mv.stamina >= 110 && Math.random() < comboChance
              ? skill >= 0.78 && Math.random() < 0.55
                ? 2
                : 1
              : 0;
          state.attackCooldown =
            state.comboFollowupsLeft > 0
              ? THREE.MathUtils.lerp(0.34, 0.21, skill)
              : baseCd + Math.random() * jitterCd;
        }
      }
    }
  }
}
