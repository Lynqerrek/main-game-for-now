import * as THREE from 'three';
import { PHYSICS_CONSTANTS } from '../physics';
import { COMBAT_TRASH_TALK, LOSING_DEFUSE_LINES, pickDialogueLine } from './dialogueSystem';
import {
  isActorFacingPoint,
  isHeavyStrike,
  isRivalGang,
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

    if (target.carriedByActorId !== null || tMv.wasted) {
      perception.enterEaseUp(tMv.pos.x, tMv.pos.z, 8.0, 'EASING UP');
      return;
    }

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
    const targetRunningAway = distXZ > 10.5 && radialAwaySpeed > 3.0;
    const playerDist = player.movement.pos.distanceTo(mv.pos);
    const isHelpingPlayer =
      actor.aiStatusLabel === 'HELPING YOU' ||
      actor.aiStatusLabel === 'BACKING YOU' ||
      actor.aiStatusLabel === 'BACKING CJ';

    if (distXZ <= 11.5 || realExchange) {
      state.aggroTimer = Math.max(state.aggroTimer, 10.0);
    } else if (!targetRunningAway && distXZ <= 19.0) {
      state.aggroTimer = Math.max(state.aggroTimer, 6.0);
    }

    const hasReachableLadder =
      dy > 2.4
        ? Boolean(nav.findNearestLadder(tMv.pos.x, tMv.pos.z))
        : dy < -2.2 && mv.pos.y > 2.6
        ? Boolean(nav.findNearestLadder(mv.pos.x, mv.pos.z))
        : false;

    const targetUnreachableNow =
      (Math.abs(dy) > 3.2 && !mv.activeLadder && !hasReachableLadder) ||
      distXZ > 19.5 ||
      targetRunningAway ||
      (target.aiMood === 'SCARED' && distXZ > 7.5);
    if (targetUnreachableNow) {
      state.unreachableTimer +=
        dt * (distXZ > 20.0 || targetRunningAway ? 1.35 : 0.90);
    } else {
      state.unreachableTimer = Math.max(0, state.unreachableTimer - dt * 1.5);
    }

    const isGangMember = actor.groupId === 'player_lks' || actor.groupId === 'rts_crew';
    let allyInActiveFight = false;
    if (actor.groupId === 'rts_crew') {
      for (let i = 0; i < allActors.length; i++) {
        const ally = allActors[i];
        if (
          ally === actor ||
          ally.groupId !== actor.groupId ||
          ally.movement.wasted ||
          ally.obeyingPlayer ||
          ally.handsTied
        ) {
          continue;
        }
        if (ally.aiMood === 'COMBAT' && ally.aiTargetActorId === target.id) {
          allyInActiveFight = true;
          break;
        }
      }
    }
    const playerStillBeatingTarget =
      actor.groupId === 'player_lks' &&
      !player.movement.wasted &&
      ((player.combat.punchTimer > 0 && player.combat.lockedTargetDummy?.id === target.id) ||
        (target.lastAttackerDummyId === player.id && nowPerf - target.lastHitTimestamp < 7.5) ||
        ((target.obeyingPlayer || target.handsTied) &&
          player.movement.pos.distanceToSquared(tMv.pos) <= 14.0 * 14.0));
    const opponentFleeing =
      (target.aiMood === 'SCARED' || target.aiMood === 'CORNERED') &&
      distXZ > (playerStillBeatingTarget ? 22.0 : 6.5);
    const playerLeftHelpFight =
      isHelpingPlayer &&
      actor.groupId !== 'player_lks' &&
      !allyInActiveFight &&
      (player.movement.wasted || playerDist > 16.0);
    const hardLeash =
      actor.groupId === 'player_lks'
        ? distXZ > 72.0
        : actor.groupId === 'rts_crew'
        ? distXZ > 36.0
        : distXZ > 24.0;
    const stalemate =
      !isGangMember &&
      distXZ > 9.5 &&
      state.noExchangeTimer >= 14.0;
    const unreachable =
      (!isGangMember && state.unreachableTimer >= 2.5) ||
      (actor.groupId === 'rts_crew' && !allyInActiveFight && state.unreachableTimer >= 4.0) ||
      hardLeash;

    if (playerLeftHelpFight || opponentFleeing || stalemate || unreachable) {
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

    const targetIsDown =
      tMv.ragdollState.active || tMv.wasted || target.carriedByActorId !== null || target.handsTied;
    const hpRatio = mv.health / Math.max(1, mv.maxHealth);
    const targetHpRatio = tMv.health / Math.max(1, tMv.maxHealth);

    // Losing NPCs try to defuse & back down instead of always fighting blindly to KO,
    // except rival gangs (ŁKS vs RTS) who never ask each other for a friendly truce
    const isLosingBadly =
      !actor.losingDefuseAttempted &&
      !targetIsDown &&
      actor.groupId !== 'player_lks' &&
      !isRivalGang(actor, target) &&
      ((actor.role === 'civilian_npc' && hpRatio < 0.38 && targetHpRatio > hpRatio + 0.16) ||
        (actor.groupId !== 'rts_crew' && hpRatio < 0.32) ||
        (hpRatio < 0.20 && targetHpRatio > 0.42));

    if (isLosingBadly) {
      actor.losingDefuseAttempted = true;
      actor.truceWatchTimer = Math.max(actor.truceWatchTimer, 10.0);
      actor.combat.setAttackModeHeld(distXZ < 4.0);
      mv.releaseSprint();
      actor.say(pickDialogueLine(LOSING_DEFUSE_LINES[actor.personality]), 'calm', 2.9);
      actor.triggerGesture(
        actor.personality === 'nervous' ? 'HANDS_UP' : 'CALM_PALMS',
        1.1,
        1.0
      );
      state.aggroTimer = 0;
      state.confrontTimer = 0;
      state.confrontHostileTimer = 0;
      state.easeUpTimer = Math.max(state.easeUpTimer, 7.5);
      state.disengagedTargetUntil.set(target.id, worldTime + 15.0);
      state.waryTimer = Math.max(state.waryTimer, 4.5);
      state.threatActorId = target.id;
      actor.aiMood = 'WARY';
      actor.aiTargetActorId = target.id;
      actor.aiStatusLabel = 'TRYING TO DEFUSE';
      return;
    }

    // Combat trash talk during active exchanges
    if (actor.combatTrashTalkCooldown > 0) {
      actor.combatTrashTalkCooldown = Math.max(0, actor.combatTrashTalkCooldown - dt);
    } else if (actor.bubbleTimer <= 0 && distXZ < 5.5 && !targetIsDown) {
      actor.combatTrashTalkCooldown = 4.2 + Math.random() * 4.5;
      actor.say(pickDialogueLine(COMBAT_TRASH_TALK[actor.personality]), 'hostile', 2.2);
    }

    updateAimToward(state, tMv.pos.x, tMv.pos.y + 1.25, tMv.pos.z);

    // 1. Vertical navigation: climb ladder up/down if target is on a watchtower or below
    if (!actor.handsTied) {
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
    }

    // 2. Respect downed/ragdolled opponent: recover stamina with guard down until they begin getting up
    if (targetIsDown) {
      mv.releaseSprint();
      nav.syncTacticalCrouch(false);
      state.comboFollowupsLeft = 0;
      state.attackCooldown = Math.max(state.attackCooldown, 0.55);
      const targetGettingUp = !tMv.wasted && target.ragdoll.mode === 'GET_UP';
      actor.combat.setAttackModeHeld(targetGettingUp && distXZ < 2.8);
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
      actor.combat.setAttackModeHeld(distXZ < 2.3 && isActorFacingPoint(target, mv.pos.x, mv.pos.z, 0.35));
      actor.intent.refYaw = targetYaw;
      actor.intent.aimYaw = targetYaw;
      actor.intent.walkHeld = true;
      let periZ = 0;
      if (distXZ < 2.55) periZ = -0.7;
      else if (distXZ > 3.55) periZ = 0.65;
      actor.intent.moveZ = periZ;
      actor.intent.moveX = state.strafeSign * 0.62;
      return;
    }

    const skill = actor.combatSkill;
    const targetFacingMe = isActorFacingPoint(target, mv.pos.x, mv.pos.z, 0.25);
    const targetPunchProg = target.combat.punchTimer > 0 ? target.combat.getPunchProgress() : 0;

    // 3. Read incoming strikes at mid/close range -> dodge roll or guard based on combatSkill, and punish whiffs
    const incomingStrike =
      target.combat.punchTimer > 0 &&
      targetPunchProg < 0.58 &&
      distXZ < 2.85 &&
      targetFacingMe;

    const whiffedOrRecovering =
      target.combat.punchTimer > 0 &&
      distXZ < 2.35 &&
      (targetPunchProg >= 0.56 || !targetFacingMe);
    if (whiffedOrRecovering && skill >= 0.30) {
      state.counterWindowTimer = Math.max(
        state.counterWindowTimer,
        THREE.MathUtils.lerp(0.28, 0.78, skill)
      );
    }

    if (incomingStrike && state.lastReactedPlayerStrikeId !== target.combat.combatStrikeId) {
      state.lastReactedPlayerStrikeId = target.combat.combatStrikeId;
      const heavy = isHeavyStrike(target.combat.punchType);
      const rollChance = heavy
        ? THREE.MathUtils.lerp(0.14, 0.70, skill)
        : THREE.MathUtils.lerp(0.06, 0.45, skill);
      const minRollStamina = heavy ? 24 : 46;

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
        ? THREE.MathUtils.lerp(0.26, 0.74, skill)
        : THREE.MathUtils.lerp(0.18, 0.56, skill);
      state.counterWindowTimer = skill >= 0.30 ? THREE.MathUtils.lerp(0.28, 0.85, skill) : 0;
    }

    // 4. Chase target when outside close melee range OR on a different ledge/crate elevation
    if (distXZ > 2.55 || Math.abs(dy) > 0.65) {
      state.crouchHoldTimer = 0;
      if (
        Math.abs(dy) <= 0.65 &&
        skill >= 0.45 &&
        distXZ <= 3.35 &&
        !state.conservingStamina &&
        mv.stamina >= 80 &&
        state.rollCooldown <= 0 &&
        Math.random() < THREE.MathUtils.lerp(0.01, 0.08, skill)
      ) {
        const fwdX = Math.sin(targetYaw);
        const fwdZ = Math.cos(targetYaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const flankX = fwdX * 0.72 + rightX * state.strafeSign * 0.68;
        const flankZ = fwdZ * 0.72 + rightZ * state.strafeSign * 0.68;
        if (this.tryTriggerCombatRoll(flankX, flankZ, targetYaw, 76)) {
          return;
        }
      }

      actor.combat.setAttackModeHeld(false);
      nav.steerToward(tMv.pos.x, tMv.pos.z, distXZ > 4.2, true, dt, false, dy > 0.55);
      return;
    }

    // 5. Close-quarters melee engagement & smart stamina/guard discipline
    mv.releaseSprint();
    state.crouchHoldTimer = 0;
    nav.syncTacticalCrouch(false);
    actor.intent.refYaw = targetYaw;
    actor.intent.aimYaw = targetYaw;

    const recoveringStamina = mv.exhaustedTimer > 0 || mv.stamina < 30;
    const lowStaminaThreshold = THREE.MathUtils.lerp(45, 78, skill);
    const lowStaminaMode = state.conservingStamina || mv.stamina < lowStaminaThreshold;

    const targetBlocking =
      target.combat.attackModeActive && target.combat.punchTimer <= 0.02 && targetFacingMe;
    const targetVulnerable =
      !targetFacingMe ||
      tMv.hitStaggerTimer > 0.03 ||
      tMv.exhaustedTimer > 0 ||
      whiffedOrRecovering;

    // Only hold guard when defending an active threat; drop guard to move faster & regen stamina when target is open/turned
    const guardEngageDist = THREE.MathUtils.lerp(1.55, 2.25, skill);
    const shouldHoldGuard =
      !targetVulnerable &&
      (state.guardHoldTimer > 0 ||
        (incomingStrike && skill >= 0.25) ||
        (!recoveringStamina &&
          targetFacingMe &&
          (distXZ < 1.32 ||
            (distXZ < guardEngageDist &&
              (target.combat.attackModeActive || target.combat.punchTimer > 0)))) ||
        (recoveringStamina &&
          distXZ < 1.95 &&
          targetFacingMe &&
          (target.combat.punchTimer > 0 || tMv.lastResolvedSpeed > 2.4)));
    actor.combat.setAttackModeHeld(shouldHoldGuard);

    // Tactical footwork: flank around blocks, spread out if teammate is already close
    const idSeed = actor.id.charCodeAt(actor.id.length - 1);
    const spacingBias = ((idSeed % 3) - 1) * 0.14;
    const desiredDist = recoveringStamina
      ? 2.35
      : targetBlocking
      ? 1.36 + spacingBias
      : 1.22 + spacingBias;

    const flankDrive = targetBlocking
      ? THREE.MathUtils.lerp(0.50, 0.84, skill)
      : closerMeleeCount === 1
      ? THREE.MathUtils.lerp(0.42, 0.72, skill)
      : THREE.MathUtils.lerp(0.28, 0.56, skill);

    let moveZ = 0;
    let moveX = state.strafeSign * (recoveringStamina ? 0.34 : flankDrive);
    if (distXZ > desiredDist + 0.26) {
      moveZ = recoveringStamina ? 0.40 : 0.88;
      moveX = state.strafeSign * (targetBlocking ? 0.52 : 0.32);
    } else if (distXZ < desiredDist - 0.30) {
      moveZ = -0.68;
      moveX = state.strafeSign * 0.55;
    }
    actor.intent.walkHeld = recoveringStamina || moveZ < -0.05;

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
      if (cliff || (footHit.hit && footHit.dist < 0.55)) {
        state.strafeSign = state.strafeSign === 1 ? -1 : 1;
        state.strafeFlipTimer = 1.4;
        // Never backpedal into a wall or off a ledge; circle laterally or step forward
        moveZ = moveZ < 0 ? 0.14 : moveZ;
        moveX = cliff ? 0 : state.strafeSign * 0.78;
      }
    }

    actor.intent.moveZ = moveZ;
    actor.intent.moveX = moveX;

    if (
      skill >= 0.38 &&
      !incomingStrike &&
      !recoveringStamina &&
      !lowStaminaMode &&
      mv.stamina >= 90 &&
      state.rollCooldown <= 0 &&
      distXZ > 1.75 &&
      distXZ <= 2.45 &&
      actor.combat.punchTimer <= 0 &&
      Math.random() < dt * THREE.MathUtils.lerp(0.14, targetBlocking ? 0.95 : 0.72, skill)
    ) {
      if (this.tryTriggerCombatRoll(cRightX * state.strafeSign, cRightZ * state.strafeSign, targetYaw, 84)) {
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
      skill >= 0.30 && state.counterWindowTimer > 0 && target.combat.punchTimer <= 0.14;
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

      const canUseKick = !mv.crouching && !lowStaminaMode && mv.stamina >= 58;
      const kickMidChance = THREE.MathUtils.lerp(0.12, 0.44, skill);
      const kickGuardBreakChance = THREE.MathUtils.lerp(0.22, 0.72, skill);
      const useKick =
        canUseKick &&
        ((distXZ > 1.15 && Math.random() < kickMidChance) ||
          (targetBlocking && Math.random() < kickGuardBreakChance));

      if (useKick) {
        actor.combat.handleKickAttackPressed(cCtx);
        state.comboFollowupsLeft = 0;
        state.attackCooldown = THREE.MathUtils.lerp(1.25, 0.66, skill) + Math.random() * 0.36;
      } else {
        // Don't mindlessly throw light punches into a solid block when low on stamina; wait a beat for flanking/kick
        if (targetBlocking && lowStaminaMode && Math.random() < 0.65) {
          state.attackCooldown = 0.35;
          return;
        }
        actor.combat.handlePrimaryAttackPressed(cCtx);
        const baseCd = THREE.MathUtils.lerp(1.02, 0.38, skill);
        const jitterCd = THREE.MathUtils.lerp(0.54, 0.22, skill);
        if (lowStaminaMode) {
          state.comboFollowupsLeft = 0;
          state.attackCooldown = baseCd * 1.15 + Math.random() * jitterCd;
        } else if (state.comboFollowupsLeft > 0) {
          state.comboFollowupsLeft--;
          state.attackCooldown = THREE.MathUtils.lerp(0.35, 0.18, skill) + Math.random() * 0.10;
        } else {
          const comboChance =
            skill < 0.32
              ? 0.14
              : targetVulnerable
              ? THREE.MathUtils.lerp(0.45, 0.92, skill)
              : THREE.MathUtils.lerp(0.28, 0.84, skill);
          state.comboFollowupsLeft =
            mv.stamina >= 74 && Math.random() < comboChance
              ? skill >= 0.78 && Math.random() < 0.58
                ? 2
                : 1
              : 0;
          state.attackCooldown =
            state.comboFollowupsLeft > 0
              ? THREE.MathUtils.lerp(0.32, 0.19, skill)
              : baseCd + Math.random() * jitterCd;
        }
      }
    }
  }
}
