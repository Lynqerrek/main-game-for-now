import * as THREE from 'three';
import { PHYSICS_CONSTANTS } from '../physics';
import { PlayerJoints } from '../playerModel';
import { FightingDummy, SurfaceType, WorldBoxCollider } from '../types';
import { ActiveHumanoidRagdoll } from './activeHumanoidRagdoll';
import {
  ActiveRagdollOptions,
  GroundHeightSampler,
  LimpEntryStyle,
  normalizeAngleRad,
  PlayerRagdollState,
  PlayerRagdollStepCallbacks,
  PlayerRagdollStepResult,
  RAGDOLL_RECOVER_DURATION,
  shortestAngleDiffRad,
} from './types';

/**
 * Unified Ragdoll Engine service accessed by gameplay controllers and world entities.
 * Creates/manages ActiveHumanoidRagdoll instances and drives player fall/get-up state.
 */
export class RagdollEngine {
  private readonly instances = new Set<ActiveHumanoidRagdoll>();
  private readonly instanceList: ActiveHumanoidRagdoll[] = [];
  private readonly pelvisTmp = new THREE.Vector3();
  private readonly cylinderHitNextTime = new WeakMap<FightingDummy, number>();

  public readonly playerState: PlayerRagdollState = this.createRagdollState();

  public createRagdollState(): PlayerRagdollState {
    return {
      active: false,
      onGround: false,
      airTime: 0,
      recoverTimer: 0,
      recoverDuration: RAGDOLL_RECOVER_DURATION,
      impactSpeed: 0,
      startY: 0,
      dirX: 1,
      dirZ: 0,
      damageArmed: false,
      impactDamageCooldown: 0,
      impactFxCooldown: 0,
      lastImpactFloorY: 0,
      airborneSinceImpactTime: 0,
      peakDownSpeed: 0,
    };
  }

  public createHumanoidRagdoll(
    joints: PlayerJoints,
    spawnX: number,
    spawnZ: number,
    spawnYaw: number,
    sampleGround: GroundHeightSampler,
    colliders: WorldBoxCollider[],
    options?: ActiveRagdollOptions
  ): ActiveHumanoidRagdoll {
    const ragdoll = new ActiveHumanoidRagdoll(
      joints,
      spawnX,
      spawnZ,
      spawnYaw,
      sampleGround,
      colliders,
      options
    );
    this.instances.add(ragdoll);
    this.instanceList.push(ragdoll);
    return ragdoll;
  }

  public unregisterHumanoidRagdoll(ragdoll: ActiveHumanoidRagdoll): void {
    if (this.instances.delete(ragdoll)) {
      const idx = this.instanceList.indexOf(ragdoll);
      if (idx !== -1) this.instanceList.splice(idx, 1);
    }
  }

  private readonly pelvisTmpB = new THREE.Vector3();

  public resolveAllInterRagdollCollisions(iterations = 4): void {
    const list = this.instanceList;
    let activeCount = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].mode !== 'CALM') activeCount++;
    }
    if (activeCount < 2) return;

    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.mode === 'CALM') continue;
      a.getPelvisPosition(this.pelvisTmp);
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.mode === 'CALM') continue;
        b.getPelvisPosition(this.pelvisTmpB);
        const dx = this.pelvisTmp.x - this.pelvisTmpB.x;
        const dy = this.pelvisTmp.y - this.pelvisTmpB.y;
        const dz = this.pelvisTmp.z - this.pelvisTmpB.z;
        if (dx * dx + dz * dz > 20.25 || Math.abs(dy) > 3.2) continue;
        ActiveHumanoidRagdoll.resolvePairCollisions(a, b, iterations);
      }
    }
  }

  public resetPlayerState(playerRagdoll?: ActiveHumanoidRagdoll): void {
    this.resetActorState(this.playerState, playerRagdoll);
  }

  public resetActorState(ragState: PlayerRagdollState, actorRagdoll?: ActiveHumanoidRagdoll): void {
    if (actorRagdoll) {
      actorRagdoll.reset();
      actorRagdoll.restoreProceduralRigFrame();
    }
    ragState.active = false;
    ragState.onGround = false;
    ragState.airTime = 0;
    ragState.recoverTimer = 0;
    ragState.recoverDuration = RAGDOLL_RECOVER_DURATION;
    ragState.impactSpeed = 0;
    ragState.startY = 0;
    ragState.damageArmed = false;
    ragState.impactDamageCooldown = 0;
    ragState.impactFxCooldown = 0;
    ragState.lastImpactFloorY = 0;
    ragState.airborneSinceImpactTime = 0;
    ragState.peakDownSpeed = 0;
  }

  public startPlayerFall(
    playerRagdoll: ActiveHumanoidRagdoll,
    joints: PlayerJoints,
    pos: THREE.Vector3,
    currentRotation: number,
    dirX: number,
    dirZ: number,
    fallVelX: number,
    fallVelY: number,
    fallVelZ: number,
    wasted: boolean,
    damageAlreadyApplied: boolean,
    wallSlam = false,
    diveTackle = false,
    style: LimpEntryStyle = 'STANDARD',
    obstacleRelTop = 1.0,
    sweepVel?: { x: number; y: number; z: number }
  ): void {
    this.startActorFall(
      this.playerState,
      playerRagdoll,
      joints,
      pos,
      currentRotation,
      dirX,
      dirZ,
      fallVelX,
      fallVelY,
      fallVelZ,
      wasted,
      damageAlreadyApplied,
      wallSlam,
      diveTackle,
      style,
      obstacleRelTop,
      sweepVel
    );
  }

  public startActorFall(
    ragState: PlayerRagdollState,
    actorRagdoll: ActiveHumanoidRagdoll,
    joints: PlayerJoints,
    pos: THREE.Vector3,
    currentRotation: number,
    dirX: number,
    dirZ: number,
    fallVelX: number,
    fallVelY: number,
    fallVelZ: number,
    wasted: boolean,
    damageAlreadyApplied: boolean,
    wallSlam = false,
    diveTackle = false,
    style: LimpEntryStyle = 'STANDARD',
    obstacleRelTop = 1.0,
    sweepVel?: { x: number; y: number; z: number },
    preserveRootTransform = false
  ): void {
    const len = Math.hypot(dirX, dirZ);
    const nx = len > 1e-4 ? dirX / len : Math.sin(currentRotation);
    const nz = len > 1e-4 ? dirZ / len : Math.cos(currentRotation);

    ragState.dirX = nx;
    ragState.dirZ = nz;
    ragState.active = true;
    ragState.onGround = false;
    ragState.airTime = 0.35;
    ragState.recoverTimer = 0;
    ragState.recoverDuration = RAGDOLL_RECOVER_DURATION;
    ragState.impactSpeed = 0;
    ragState.startY = pos.y;
    ragState.damageArmed = !damageAlreadyApplied;
    ragState.impactDamageCooldown = damageAlreadyApplied ? 0.28 : 0;
    ragState.impactFxCooldown = damageAlreadyApplied ? 0.16 : 0;
    ragState.lastImpactFloorY = pos.y;
    ragState.airborneSinceImpactTime = damageAlreadyApplied ? 0 : 0.35;
    ragState.peakDownSpeed = damageAlreadyApplied ? 0 : Math.max(0, -fallVelY);

    if (!preserveRootTransform) {
      joints.root.position.set(pos.x, pos.y, pos.z);
      joints.root.rotation.y = currentRotation;
    }
    actorRagdoll.enterLimpFromLiveRig(
      fallVelX,
      fallVelY,
      fallVelZ,
      nx,
      nz,
      currentRotation,
      !wasted,
      wallSlam,
      diveTackle,
      style,
      obstacleRelTop,
      sweepVel
    );
    this.resolveAllInterRagdollCollisions(4);
  }

  public stepPlayerFall(
    playerRagdoll: ActiveHumanoidRagdoll,
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    rotationRef: { currentRotation: number; surface: SurfaceType; grounded: boolean },
    dummies: FightingDummy[],
    wasted: boolean,
    callbacks: PlayerRagdollStepCallbacks,
    excludeDummy?: FightingDummy | null
  ): PlayerRagdollStepResult {
    return this.stepActorFall(
      this.playerState,
      playerRagdoll,
      dt,
      pos,
      vel,
      rotationRef,
      dummies,
      wasted,
      callbacks,
      excludeDummy
    );
  }

  public stepActorFall(
    ragState: PlayerRagdollState,
    actorRagdoll: ActiveHumanoidRagdoll,
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    rotationRef: { currentRotation: number; surface: SurfaceType; grounded: boolean },
    dummies: FightingDummy[],
    wasted: boolean,
    callbacks: PlayerRagdollStepCallbacks,
    excludeDummy?: FightingDummy | null
  ): PlayerRagdollStepResult {
    actorRagdoll.allowAutoGetUp = !wasted;
    const nowSec = performance.now() * 0.001;

    actorRagdoll.getPelvisPosition(this.pelvisTmp);
    const pelX = this.pelvisTmp.x;
    const pelY = this.pelvisTmp.y;
    const pelZ = this.pelvisTmp.z;

    let hadDummyPush = false;
    for (let i = 0; i < dummies.length; i++) {
      const dummy = dummies[i];
      if (dummy === excludeDummy) continue;
      if (dummy.health <= 0 && !dummy.getActiveRagdoll?.()) continue;
      if (
        Math.abs(dummy.x - pelX) > 2.6 + dummy.radius ||
        Math.abs(dummy.z - pelZ) > 2.6 + dummy.radius ||
        pelY < dummy.baseY - 1.8 ||
        pelY > dummy.baseY + dummy.height + 1.8
      ) {
        continue;
      }
      // Active ragdoll dummies collide via true 17-segment rigid-body collisions in resolveAllInterRagdollCollisions().
      const dummyRag = dummy.getActiveRagdoll?.();
      if (dummyRag && dummyRag.mode !== 'CALM') {
        continue;
      }
      const isHumanStance = dummy.kind === 'human';
      const push = actorRagdoll.resolveCylinderObstacle(
        dummy.x,
        dummy.z,
        dummy.radius,
        dummy.baseY,
        dummy.baseY + dummy.height,
        isHumanStance ? 0.5 : 0
      );
      if (push) {
        hadDummyPush = true;
        const pLen = Math.hypot(push.pushX, push.pushZ) || 1;
        const pnx = push.pushX / pLen;
        const pnz = push.pushZ / pLen;
        const spd = Math.max(0.8, push.speed);
        if (isHumanStance && dummy.applyExternalNudge) {
          dummy.applyExternalNudge(
            push.pushX * 0.55,
            push.pushZ * 0.55,
            pnx * spd * 0.45,
            pnz * spd * 0.45
          );
        }
        const hitStrength = isHumanStance
          ? push.speed >= 3.1
            ? THREE.MathUtils.clamp(push.speed * 1.15, 3.4, 7.2)
            : 0
          : push.speed >= 1.6
          ? THREE.MathUtils.clamp(push.speed * 0.72, 1.5, 4.8)
          : 0;
        if (hitStrength > 0) {
          const nextAllowed = this.cylinderHitNextTime.get(dummy) ?? 0;
          if (nowSec >= nextAllowed) {
            this.cylinderHitNextTime.set(dummy, nowSec + 0.35);
            if (dummy.applyHitImpulse) {
              dummy.applyHitImpulse(pnx * hitStrength, pnz * hitStrength, hitStrength, false, 0.25);
            } else {
              dummy.tiltVelX += pnx * hitStrength;
              dummy.tiltVelZ += pnz * hitStrength;
            }
          }
        }
      }
    }
    if (hadDummyPush) {
      actorRagdoll.reconcilePostExternalPush();
    }

    actorRagdoll.step(dt);
    actorRagdoll.getPelvisPosition(this.pelvisTmp);
    actorRagdoll.getCenterOfMassVelocity(vel);

    const ragFloor = callbacks.getFloorHeightUnder(
      this.pelvisTmp.x,
      this.pelvisTmp.z,
      this.pelvisTmp.y + 0.35
    );
    rotationRef.surface = ragFloor.surface;
    const pelClearance = this.pelvisTmp.y - ragFloor.y;
    const isLimp = actorRagdoll.mode === 'LIMP';
    const ragClearanceGrounded = actorRagdoll.isGrounded() && pelClearance <= 0.78;
    const ragIsAirborne = isLimp && !actorRagdoll.isGrounded() && pelClearance > 0.65;

    if (ragState.impactDamageCooldown > 0) {
      ragState.impactDamageCooldown = Math.max(0, ragState.impactDamageCooldown - dt);
    }
    if (ragState.impactFxCooldown > 0) {
      ragState.impactFxCooldown = Math.max(0, ragState.impactFxCooldown - dt);
    }

    if (isLimp && (ragIsAirborne || vel.y < -2.8)) {
      ragState.airborneSinceImpactTime += dt;
      ragState.peakDownSpeed = Math.max(ragState.peakDownSpeed, -vel.y);
    } else if (!isLimp) {
      ragState.airborneSinceImpactTime = 0;
      ragState.peakDownSpeed = 0;
    }

    const peakSlap = actorRagdoll.consumeImpactPeakSpeed();
    const groundedDownSpeed = isLimp && ragClearanceGrounded ? ragState.peakDownSpeed : 0;
    const totalImpactSpeed = isLimp ? Math.max(peakSlap, groundedDownSpeed) : 0;

    if (isLimp && totalImpactSpeed > PHYSICS_CONSTANTS.FALL_SAFE_SPEED && ragState.impactDamageCooldown <= 0) {
      callbacks.onFallDamage(totalImpactSpeed, ragFloor.surface);
      ragState.impactDamageCooldown = 0.28;
      ragState.lastImpactFloorY = ragFloor.y;
      ragState.airborneSinceImpactTime = 0;
      ragState.peakDownSpeed = 0;
    }

    // Re-read wasted status right after damage so lethal hits abort GET_UP immediately instead of leaving actor standing
    const wastedNow = callbacks.isWasted ? callbacks.isWasted() : wasted;
    actorRagdoll.allowAutoGetUp = !wastedNow;

    if (
      isLimp &&
      totalImpactSpeed > 4.2 &&
      (!ragState.onGround || totalImpactSpeed > 7.5) &&
      ragState.impactFxCooldown <= 0
    ) {
      const slapScale = THREE.MathUtils.clamp((totalImpactSpeed - 2.0) / 7.5, 0.55, 1.35);
      callbacks.onFloorImpact(this.pelvisTmp.x, ragFloor.y, this.pelvisTmp.z, slapScale);
      ragState.impactFxCooldown = 0.16;
    }

    if (ragClearanceGrounded) {
      ragState.airborneSinceImpactTime = 0;
      ragState.peakDownSpeed = 0;
    }

    ragState.onGround =
      actorRagdoll.isGrounded() &&
      (actorRagdoll.mode === 'GET_UP' || pelClearance < 0.56);
    rotationRef.grounded = ragState.onGround;

    // Track pelvis smoothly without jarring height snaps when transitioning from ground LIMP into GET_UP
    const targetStandOffset = actorRagdoll.isGetUpLowRoof() ? 0.43 : 0.88;
    const getUpAnchorOffset =
      actorRagdoll.mode === 'GET_UP'
        ? THREE.MathUtils.lerp(
            0.28,
            targetStandOffset,
            THREE.MathUtils.smoothstep(actorRagdoll.getGetUpProgress(), 0.0, 0.72)
          )
        : 0.28;
    const targetAnchorY = Math.max(ragFloor.y, this.pelvisTmp.y - getUpAnchorOffset);
    pos.x = this.pelvisTmp.x;
    pos.z = this.pelvisTmp.z;
    pos.y = THREE.MathUtils.damp(pos.y, targetAnchorY, 14, dt);

    if (actorRagdoll.mode === 'GET_UP') {
      const yawDiff = shortestAngleDiffRad(rotationRef.currentRotation, actorRagdoll.getCurrentYaw());
      rotationRef.currentRotation = normalizeAngleRad(
        rotationRef.currentRotation + yawDiff * Math.min(1, 10 * dt)
      );
    }

    if (!ragState.onGround) {
      ragState.airTime += dt;
    } else if (!wastedNow && actorRagdoll.hasFinishedRecovery()) {
      const recoveryIk = actorRagdoll.getRecoveryIkState(ragFloor.y);
      ragState.active = false;
      ragState.onGround = false;
      ragState.airTime = 0;
      ragState.recoverTimer = 0;
      ragState.impactSpeed = 0;
      ragState.damageArmed = true;
      ragState.impactDamageCooldown = 0;
      ragState.impactFxCooldown = 0;
      ragState.airborneSinceImpactTime = 0;
      ragState.peakDownSpeed = 0;
      const recoveredYaw = normalizeAngleRad(actorRagdoll.getCurrentYaw());
      actorRagdoll.mode = 'CALM';
      actorRagdoll.restoreProceduralRigFrame(true, ragFloor.y);
      callbacks.onRecovered(
        this.pelvisTmp.x,
        ragFloor.y,
        this.pelvisTmp.z,
        recoveredYaw,
        recoveryIk
      );
      return 'RECOVERED';
    }

    return 'ACTIVE';
  }
}
