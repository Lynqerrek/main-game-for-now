import * as THREE from 'three';
import { PHYSICS_CONSTANTS } from '../physics';
import { LadderVolume } from '../types';
import {
  clearMovementIntent,
  DoorNavProbeOut,
  NpcBrainState,
  shortestAngleDiff,
  updateAimToward,
} from './npcBrainState';
import { PedActor } from './pedActor';

/**
 * Handles NPC spatial navigation, obstacle/actor avoidance steering,
 * swinging-door portal alignment, tactical crouch/sweeper ducking,
 * ladder climbing/mounting, parkour dive rolls, and escape route selection.
 */
export class NpcNavigationSystem {
  private readonly state: NpcBrainState;

  constructor(state: NpcBrainState) {
    this.state = state;
  }

  public hasLowCeilingHere(): boolean {
    const mv = this.state.actor.movement;
    return !this.state.physics.hasOverheadClearance(
      mv.pos.x,
      mv.pos.y,
      mv.pos.z,
      PHYSICS_CONSTANTS.STAND_HEIGHT
    );
  }

  public shouldDuckIncomingSweeper(pos: THREE.Vector3): boolean {
    const sweepers = this.state.physics.world.sweepers;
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

  public shouldCrouchForLowPath(dirX: number, dirZ: number, probeDist: number): boolean {
    const mv = this.state.actor.movement;
    const standHit = this.state.physics.probePathObstacle(
      mv.pos,
      dirX,
      dirZ,
      probeDist,
      PHYSICS_CONSTANTS.STAND_HEIGHT,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      this.state.crouchPathHitOut,
      0.06
    );
    if (!standHit.hit) return false;
    if (standHit.minBoxY - mv.pos.y < PHYSICS_CONSTANTS.CROUCH_HEIGHT + 0.04) return false;

    const standHitDist = standHit.dist;
    const crouchHit = this.state.physics.probePathObstacle(
      mv.pos,
      dirX,
      dirZ,
      probeDist,
      PHYSICS_CONSTANTS.CROUCH_HEIGHT,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      this.state.crouchPathHitOut,
      0.06
    );
    return !crouchHit.hit || crouchHit.dist > standHitDist + 0.25;
  }

  public syncTacticalCrouch(tacticalCrouch: boolean): void {
    const mv = this.state.actor.movement;
    const want =
      tacticalCrouch ||
      this.hasLowCeilingHere() ||
      this.shouldDuckIncomingSweeper(mv.pos);
    mv.setCrouchWanted(want);
  }

  public isSafeRollFloor(
    startX: number,
    startY: number,
    startZ: number,
    dirX: number,
    dirZ: number
  ): boolean {
    const stepDists = [1.2, 2.35];
    for (let i = 0; i < stepDists.length; i++) {
      const d = stepDists[i];
      this.state.physics.getFloorHeightUnder(
        startX + dirX * d,
        startZ + dirZ * d,
        startY,
        0.5,
        this.state.floorProbeOut,
        this.state.actor.dummy
      );
      if (this.state.floorProbeOut.y < startY - 1.45) {
        return false;
      }
    }
    return true;
  }

  public tryTriggerParkourDiveRoll(dirX: number, dirZ: number): boolean {
    const { state } = this;
    const { actor } = state;
    const mv = actor.movement;

    if (
      state.diveCooldown > 0 ||
      state.conservingStamina ||
      !mv.grounded ||
      mv.crouching ||
      mv.activeLadder ||
      mv.climbTimer > 0 ||
      mv.ragdollState.active ||
      mv.landHardTimer > 0 ||
      mv.exhaustedTimer > 0 ||
      mv.stamina < 90 ||
      mv.pos.y > 3.2
    ) {
      return false;
    }

    const diveYaw = Math.atan2(dirX, dirZ);
    if (state.physics.isDiveBlockedAhead(mv.pos, diveYaw)) {
      return false;
    }
    if (
      !state.physics.hasOverheadClearance(
        mv.pos.x,
        mv.pos.y,
        mv.pos.z,
        PHYSICS_CONSTANTS.STAND_HEIGHT
      )
    ) {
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
    state.diveCooldown = 3.2;
    return true;
  }

  public updateActiveLadderClimb(combatTarget: PedActor | null, fleeFrom: PedActor | null): void {
    const { state } = this;
    const mv = state.actor.movement;
    const ladder = mv.activeLadder;
    if (!ladder) return;

    state.actor.combat.setAttackModeHeld(false);
    state.actor.intent.moveX = 0;
    state.actor.intent.walkHeld = false;
    state.actor.intent.refYaw = ladder.facingYaw;
    state.actor.intent.aimYaw = ladder.facingYaw;

    let wantUp = true;
    if (combatTarget) {
      wantUp = combatTarget.movement.pos.y >= mv.pos.y - 1.2;
    } else if (fleeFrom) {
      wantUp = fleeFrom.movement.pos.y <= mv.pos.y + 1.0;
    } else if (state.activeLadderGoalDir) {
      wantUp = state.activeLadderGoalDir === 'up';
    }

    state.actor.intent.moveZ = wantUp ? 1 : -1;

    const span = Math.abs(ladder.topY - ladder.baseY);
    const awayFromEnds = mv.pos.y > ladder.baseY + 1.4 && mv.pos.y < ladder.topY - 1.4;
    if (!state.conservingStamina && mv.stamina >= 68 && span > 4.0 && awayFromEnds) {
      mv.holdSprint();
    } else {
      mv.releaseSprint();
    }
  }

  public findNearestLadder(x: number, z: number): LadderVolume | null {
    const ladders = this.state.physics.world.ladders;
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

  public tryMountLadderNear(
    ladder: LadderVolume,
    direction: 'up' | 'down',
    dt: number
  ): boolean {
    const { state } = this;
    if (state.actor.handsTied) return false;
    const mv = state.actor.movement;
    state.actor.combat.setAttackModeHeld(false);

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
      state.activeLadderGoalDir = direction;
      clearMovementIntent(state.actor);
      mv.releaseSprint();

      const desiredMountYaw =
        direction === 'up'
          ? ladder.facingYaw
          : Math.atan2(ladder.outX, ladder.outZ);

      const diff = shortestAngleDiff(mv.currentRotation, desiredMountYaw);
      mv.currentRotation += diff * Math.min(1, dt * 12.0);
      state.actor.intent.refYaw = desiredMountYaw;
      state.actor.intent.aimYaw = desiredMountYaw;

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
        !state.actor.combat.attackModeActive
      ) {
        if (state.ladderMountCooldown <= 0) {
          state.ladderMountCooldown = 0.25;
          mv.queueSpaceMount();
        }
      }
      return true;
    }

    const approachSlow = direction === 'down' && distXZ < 1.8;
    const wantSprint =
      direction === 'up' &&
      !state.conservingStamina &&
      mv.stamina >= 54 &&
      distXZ > 3.6 &&
      Math.abs(mv.pos.y - targetY) < 2.0;
    const allowClimbJump = direction === 'up' && distXZ > 1.8;

    this.steerToward(mountX, mountZ, wantSprint, allowClimbJump, dt, approachSlow);
    return false;
  }

  public isCliffAhead(
    pos: THREE.Vector3,
    dirX: number,
    dirZ: number,
    probeDist: number
  ): boolean {
    if (pos.y <= 1.2) return false;
    this.state.physics.getFloorHeightUnder(
      pos.x + dirX * probeDist,
      pos.z + dirZ * probeDist,
      pos.y,
      0.5,
      this.state.floorProbeOut,
      this.state.actor.dummy
    );
    return this.state.floorProbeOut.y < pos.y - 1.45;
  }

  public isNearSweeperHazard(x: number, z: number, margin = 2.8): boolean {
    const sweepers = this.state.physics.world.sweepers;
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

  /**
   * Routes NPCs cleanly through swinging door openings by aligning onto the doorway center
   * before pushing through, preventing corner/jamb snagging.
   */
  public resolveDoorPortalWaypoint(
    pos: THREE.Vector3,
    goalX: number,
    goalZ: number
  ): DoorNavProbeOut {
    const { doorNavOut } = this.state;
    doorNavOut.active = false;
    doorNavOut.x = goalX;
    doorNavOut.z = goalZ;
    doorNavOut.insideDoorway = false;

    const doors = this.state.physics.world.doors;
    for (let i = 0; i < doors.length; i++) {
      const door = doors[i];
      if (pos.y < door.baseY - 0.5 || pos.y > door.baseY + door.height + 0.2) continue;

      const midX = door.hingeX + door.closedDirX * (door.width * 0.50);
      const midZ = door.hingeZ + door.closedDirZ * (door.width * 0.50);
      const dnX = door.closedDirZ;
      const dnZ = -door.closedDirX;

      const npcRelX = pos.x - midX;
      const npcRelZ = pos.z - midZ;
      const sNpc = npcRelX * dnX + npcRelZ * dnZ;
      const latNpc = npcRelX * door.closedDirX + npcRelZ * door.closedDirZ;

      const goalRelX = goalX - midX;
      const goalRelZ = goalZ - midZ;
      const sGoal = goalRelX * dnX + goalRelZ * dnZ;

      const crossesPlane = (sNpc > 0.08 && sGoal < -0.08) || (sNpc < -0.08 && sGoal > 0.08);
      const distToMid = Math.hypot(npcRelX, npcRelZ);
      if (!crossesPlane && distToMid > 1.45) continue;
      if (distToMid > 7.5) continue;

      // Interpolate lateral coordinate along door plane at crossing
      const denom = sNpc - sGoal;
      const tCross = Math.abs(denom) > 1e-4 ? THREE.MathUtils.clamp(sNpc / denom, 0, 1) : 0.5;
      const crossX = pos.x + (goalX - pos.x) * tCross;
      const crossZ = pos.z + (goalZ - pos.z) * tCross;
      const latCross = (crossX - midX) * door.closedDirX + (crossZ - midZ) * door.closedDirZ;
      if (Math.abs(latCross) > door.width * 0.58 + 0.24 && distToMid > 1.25) continue;
      if (!crossesPlane && Math.abs(latNpc) > door.width * 0.72) continue;

      const side = Math.abs(sGoal) > 0.25 ? (sGoal >= 0 ? -1 : 1) : (sNpc >= 0 ? 1 : -1);
      const alignedWithDoor = Math.abs(latNpc) <= 0.34;
      if (!alignedWithDoor && Math.abs(sNpc) > 0.20) {
        // Line up cleanly in front of door center before stepping through so posts never snag
        doorNavOut.active = true;
        doorNavOut.x = midX + dnX * side * 0.92;
        doorNavOut.z = midZ + dnZ * side * 0.92;
        doorNavOut.insideDoorway = false;
        return doorNavOut;
      }

      if (Math.abs(sNpc) <= 1.15 && Math.abs(sGoal) > 0.15) {
        // Drive cleanly through the doorway center onto the opposite threshold at jog speed
        doorNavOut.active = true;
        doorNavOut.x = midX - dnX * side * 1.25;
        doorNavOut.z = midZ - dnZ * side * 1.25;
        doorNavOut.insideDoorway = true;
        return doorNavOut;
      }
    }

    return doorNavOut;
  }

  public steerToward(
    targetX: number,
    targetZ: number,
    wantSprint: boolean,
    allowClimbJump: boolean,
    dt: number,
    forceWalk = false,
    preferClimbOver = false,
    forceCrouch = false
  ): void {
    const { state } = this;
    const mv = state.actor.movement;
    const portal = this.resolveDoorPortalWaypoint(mv.pos, targetX, targetZ);
    const navX = portal.active ? portal.x : targetX;
    const navZ = portal.active ? portal.z : targetZ;
    const effectiveForceWalk = forceWalk && !portal.insideDoorway;

    const dx = navX - mv.pos.x;
    const dz = navZ - mv.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.08) {
      clearMovementIntent(state.actor);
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
      Math.min(1.0, Math.max(0.6, dist))
    );
    const wantCrouchNow =
      forceCrouch ||
      duckForLowPath ||
      this.shouldDuckIncomingSweeper(mv.pos) ||
      this.hasLowCeilingHere();
    mv.setCrouchWanted(wantCrouchNow);

    const activeH =
      wantCrouchNow || mv.crouching
        ? PHYSICS_CONSTANTS.CROUCH_HEIGHT
        : PHYSICS_CONSTANTS.STAND_HEIGHT;
    const probeRange = Math.min(2.35, Math.max(0.85, dist));
    const centerHit = state.physics.probePathObstacle(
      mv.pos,
      goalX,
      goalZ,
      probeRange,
      activeH,
      PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
      state.pathHitOut,
      0.06
    );
    const centerHitValid = centerHit.hit && !portal.insideDoorway;
    const centerDist = centerHit.dist;
    const centerRelTop = centerHit.maxBoxY - mv.pos.y;
    const centerRelBot = centerHit.minBoxY - mv.pos.y;
    const centerClimbableStep =
      centerHitValid &&
      !state.actor.handsTied &&
      allowClimbJump &&
      !wantCrouchNow &&
      !mv.crouching &&
      centerHit.climbable &&
      centerRelBot <= 0.85 &&
      centerRelTop >= 0.34 &&
      centerRelTop <= 2.12 &&
      !state.physics.isPointBlockedByCollider(
        mv.pos.x + goalX * (centerDist + 0.48),
        centerHit.maxBoxY + 0.95,
        mv.pos.z + goalZ * (centerDist + 0.48),
        0.14
      );

    let edgeAhead = mv.grounded && this.isCliffAhead(mv.pos, goalX, goalZ, Math.min(1.05, dist));
    const fwdDotGoal =
      Math.sin(mv.currentRotation) * goalX + Math.cos(mv.currentRotation) * goalZ;

    // Stuck recovery: flip wall detour side cleanly or vault/climb reachable ledges
    state.stuckCheckTimer += dt;
    if (state.stuckCheckTimer >= 1.0) {
      const moved = Math.hypot(
        mv.pos.x - state.stuckCheckPos.x,
        mv.pos.z - state.stuckCheckPos.z
      );
      state.stuckCheckPos.copy(mv.pos);
      state.stuckCheckTimer = 0;
      if (moved < 0.26 && mv.grounded && mv.climbTimer <= 0) {
        state.steerBiasSign = state.steerBiasSign === 1 ? -1 : 1;
        state.steerBiasTimer = 1.8;
        if (centerClimbableStep && centerDist < 0.95 && fwdDotGoal > 0.55 && state.jumpCooldown <= 0) {
          state.jumpCooldown = 0.70;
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
        state.jumpCooldown <= 0 &&
        mv.grounded &&
        (mv.stamina >= 15 || centerDist <= 0.85)
      ) {
        state.jumpCooldown = 0.68;
        mv.queueJump(false);
      }
    } else if (centerHitValid || edgeAhead) {
      obstacleCloseSlowdown = centerHitValid && centerDist < 1.35;

      if (state.steerBiasTimer <= 0 && centerHitValid) {
        state.steerBiasTimer = 1.45;
        const dotTan = goalX * -centerHit.nz + goalZ * centerHit.nx;
        state.steerBiasSign = dotTan >= 0 ? 1 : -1;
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

        const wHit = state.physics.probePathObstacle(
          mv.pos,
          wx,
          wz,
          probeRange,
          activeH,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          state.pathHitOut,
          0.05
        );
        const clearance = wHit.hit ? wHit.dist : probeRange;
        if (clearance < 0.34) continue;

        const cliffPen =
          mv.grounded && this.isCliffAhead(mv.pos, wx, wz, Math.min(1.05, clearance)) ? 3.8 : 0;
        const sameSideBonus = Math.sign(ang) === state.steerBiasSign ? 0.36 : 0;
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
        dirX = -centerHit.nz * state.steerBiasSign;
        dirZ = centerHit.nx * state.steerBiasSign;
      }
    }

    // Actor-vs-Actor / Dummy Avoidance Steering so NPCs smoothly pass around each other
    const dummies = state.physics.world.dummies;
    const combatTargetId = state.actor.aiMood === 'COMBAT' ? state.actor.aiTargetActorId : null;
    let avoidSumX = 0;
    let avoidSumZ = 0;
    let actorCloseAhead = false;
    const lookAheadActor = 2.4;

    for (let i = 0; i < dummies.length; i++) {
      const other = dummies[i];
      if (other === state.actor.dummy) continue;
      if (other.health <= 0) continue;
      if (other.baseY + other.height < mv.pos.y || other.baseY > mv.pos.y + activeH) continue;

      const rx = other.x - mv.pos.x;
      const rz = other.z - mv.pos.z;
      const rDistSq = rx * rx + rz * rz;
      if (rDistSq < 0.0016 || rDistSq > lookAheadActor * lookAheadActor) continue;
      const rDist = Math.sqrt(rDistSq);
      if (combatTargetId && other.id === combatTargetId && rDist < 3.1) continue;

      const avoidRadius = state.actor.dummy.radius + other.radius + 0.56;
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
          : state.actor.id < other.id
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
        const avoidWall = state.physics.probePathObstacle(
          mv.pos,
          ax,
          az,
          0.95,
          activeH,
          PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED,
          state.pathHitOut,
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

    const block = state.physics.getWallBlockInfo(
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
        !state.actor.handsTied &&
        allowClimbJump &&
        !wantCrouchNow &&
        !mv.crouching &&
        !portal.active &&
        !edgeAhead &&
        fwdDotDir > 0.62 &&
        relBot <= 0.85 &&
        relTop >= 0.36 &&
        relTop <= 2.08 &&
        !state.physics.isPointBlockedByCollider(
          mv.pos.x + dirX * 0.58,
          block.maxBoxY + 0.95,
          mv.pos.z + dirZ * 0.58,
          0.14
        );
      if (canJumpStep && state.jumpCooldown <= 0 && mv.grounded) {
        state.jumpCooldown = 0.68;
        mv.queueJump(false);
      } else if (!(canJumpStep && (commitClimbApproach || mv.jumpLaunchPending))) {
        const tanX = -block.nz * state.steerBiasSign;
        const tanZ = block.nx * state.steerBiasSign;
        dirX = block.nx * 0.18 + tanX * 0.96;
        dirZ = block.nz * 0.18 + tanZ * 0.96;
        const nLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= nLen;
        dirZ /= nLen;
        obstacleCloseSlowdown = true;
      }
    }

    if (state.smoothSteerDirX === 0 && state.smoothSteerDirZ === 0) {
      state.smoothSteerDirX = dirX;
      state.smoothSteerDirZ = dirZ;
    } else {
      const blend = 1 - Math.exp(-9.5 * dt);
      state.smoothSteerDirX += (dirX - state.smoothSteerDirX) * blend;
      state.smoothSteerDirZ += (dirZ - state.smoothSteerDirZ) * blend;
      const sLen = Math.hypot(state.smoothSteerDirX, state.smoothSteerDirZ);
      if (sLen > 1e-4) {
        state.smoothSteerDirX /= sLen;
        state.smoothSteerDirZ /= sLen;
      } else {
        state.smoothSteerDirX = dirX;
        state.smoothSteerDirZ = dirZ;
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
      !state.conservingStamina &&
      mv.stamina >= 50 &&
      mv.exhaustedTimer <= 0 &&
      mv.pos.y < 3.5;

    const shouldWalk =
      effectiveForceWalk ||
      edgeAhead ||
      (state.conservingStamina && mv.stamina < 32);

    const desiredYaw = Math.atan2(state.smoothSteerDirX, state.smoothSteerDirZ);
    state.actor.intent.refYaw = desiredYaw;
    state.actor.intent.moveX = 0;
    state.actor.intent.moveZ =
      edgeAhead && dist > 1.2 ? 0.45 : obstacleCloseSlowdown ? 0.82 : portal.insideDoorway ? 1 : 1;
    state.actor.intent.walkHeld = shouldWalk;
    state.actor.intent.sprintHeld = canSprintNow;
    updateAimToward(state, navX, mv.pos.y + 1.4, navZ);

    if (canSprintNow && !wantCrouchNow && !mv.crouching) {
      mv.holdSprint();
    } else {
      mv.releaseSprint();
    }
  }

  public findBestEscapeRoute(threat: PedActor, awayX: number, awayZ: number): void {
    const { state } = this;
    const mv = state.actor.movement;
    state.escapeClimbLadderIndex = -1;
    if (state.actor.handsTied) {
      state.escapeClimbTimer = 0;
      return;
    }

    // 1. If close to a watchtower ladder on an escape path, climb up to safety
    const ladders = state.physics.world.ladders;
    if (ladders && mv.pos.y < 3.0) {
      let bestLIdx = -1;
      let bestLScore = -Infinity;
      for (let i = 0; i < ladders.length; i++) {
        const l = ladders[i];
        const lDx = l.rungX - mv.pos.x;
        const lDz = l.rungZ - mv.pos.z;
        const lDist = Math.hypot(lDx, lDz);
        if (lDist > 7.5) continue;
        const tDist = Math.hypot(
          l.rungX - threat.movement.pos.x,
          l.rungZ - threat.movement.pos.z
        );
        if (tDist + 1.2 < lDist) continue;
        const dotAway =
          (lDx / Math.max(0.5, lDist)) * awayX + (lDz / Math.max(0.5, lDist)) * awayZ;
        const score = (dotAway + 0.6) * 2.0 - lDist * 0.25;
        if (score > bestLScore) {
          bestLScore = score;
          bestLIdx = i;
        }
      }
      if (bestLIdx >= 0) {
        state.escapeClimbLadderIndex = bestLIdx;
        state.escapeClimbTimer = 3.2;
        return;
      }
    }

    // 2. Scan nearby climbable fences, low brick walls, and stepped crates to vault/climb away
    let bestScore = -Infinity;
    let bestGoalX = 0;
    let bestGoalZ = 0;

    const colliders = state.physics.world.colliders;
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
      if (!state.physics.hasOverheadClearance(cx, box.maxY, cz, PHYSICS_CONSTANTS.STAND_HEIGHT)) {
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
      state.escapeClimbPointX = bestGoalX;
      state.escapeClimbPointZ = bestGoalZ;
      state.escapeClimbTimer = 2.6;
    }
  }
}
