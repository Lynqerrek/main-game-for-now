import * as THREE from 'three';
import { PhysicsEngine } from '../physics';
import {
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  isLegStrikeType,
  PunchStrikeType,
} from '../types';
import { GuardAndSlipController } from './guardAndSlip';
import { ImpactEvaluator } from './impactEvaluator';
import { StrikeExecutionController } from './strikeExecution';
import { StrikeSelector } from './strikeSelector';
import { TargetLockController } from './targetLock';
import {
  canEnterCombatMode as checkCanEnterCombatMode,
  CombatContext,
  CombatModeCheckContext,
  CombatRuntimeState,
  createHitBodyPartPoints,
} from './types';

/**
 * Unified Melee Combat Engine.
 * Coordinates specialized combat subsystems: Guard & Slip, Soft-Lock Targeting,
 * Directional Strike Selection, Strike Execution, and Multi-Part Impact Evaluation.
 */
export class CombatEngine implements CombatRuntimeState {
  private readonly physics: PhysicsEngine;

  private readonly guardAndSlip: GuardAndSlipController;
  private readonly targetLock: TargetLockController;
  private readonly strikeSelector: StrikeSelector;
  private readonly impactEvaluator: ImpactEvaluator;
  private readonly strikeExecution: StrikeExecutionController;

  // Guard & Strike State
  public attackModeHeld = false;
  public attackModeActive = false;
  public predictiveGuardTimer = 0;
  public requireExplicitCombatForGuard = false;
  public inCombatContext = false;
  public punchedWhileHeld = false;
  public recentCombatActionTimer = 0;
  public punchTimer = 0;
  public punchDuration = 0.34;
  public punchType: PunchStrikeType = 'RIGHT_CROSS';
  public punchQueued = false;
  public punchQueuedKind: 'punch' | 'kick' = 'punch';
  public punchHitApplied = false;
  public punchComboWindowTimer = 0;
  public punchComboStep = 0;
  public punchOpenerCycle = 0;
  public kickOpenerCycle = 0;
  public punchLungeVelX = 0;
  public punchLungeVelZ = 0;
  public combatStrikeId = 0;
  public combatStanceSign: 1 | -1 = 1;
  public punchesInCurrentStance = 0;
  public combatImpactSeq = 0;
  public combatImpactSide: 1 | -1 = -1;
  public combatImpactDirWorld = new THREE.Vector3();
  public combatImpactStrength = 0;
  public combatBlockSeq = 0;
  public combatBlockTimer = 0;
  public combatBlockDuration = 0.40;
  public combatBlockSide: 1 | -1 = 1;
  public combatBlockHigh = true;
  public lockedTargetDummy: FightingDummy | null = null;
  public predictiveThreatDummy: FightingDummy | null = null;
  public lockedTargetPart: HitBodyPart = 'HEAD';
  public lockedTargetWorld = new THREE.Vector3();
  public lockedTargetHeadWorld = new THREE.Vector3();
  public lockedTargetChestWorld = new THREE.Vector3();
  public lockedTargetParts: HitBodyPartPoints = createHitBodyPartPoints();
  public combatTargetLower = false;
  public punchHitStopTimer = 0;
  public punchStaminaDelay = 0;
  public camFovKick = 0;
  public camPunchRoll = 0;
  public camPunchRollVel = 0;
  public combatComboCount = 0;
  public combatComboDamage = 0;
  public combatComboResetTimer = 0;
  public lastStrikeLandedType: PunchStrikeType | null = null;
  public lastStrikeLandedPart: HitBodyPart | null = null;
  public lastStrikeLandedDamage = 0;

  constructor(physics: PhysicsEngine) {
    this.physics = physics;
    this.guardAndSlip = new GuardAndSlipController();
    this.targetLock = new TargetLockController();
    this.strikeSelector = new StrikeSelector();
    this.impactEvaluator = new ImpactEvaluator();
    this.strikeExecution = new StrikeExecutionController();
  }

  public reset(): void {
    this.attackModeHeld = false;
    this.predictiveGuardTimer = 0;
    this.punchedWhileHeld = false;
    this.recentCombatActionTimer = 0;
    this.punchStaminaDelay = 0;
    this.camFovKick = 0;
    this.camPunchRoll = 0;
    this.camPunchRollVel = 0;
    this.combatComboCount = 0;
    this.combatComboDamage = 0;
    this.combatComboResetTimer = 0;
    this.lastStrikeLandedType = null;
    this.lastStrikeLandedPart = null;
    this.lastStrikeLandedDamage = 0;
    this.cancel();
  }

  public setAttackModeHeld(held: boolean): void {
    this.attackModeHeld = held;
    if (!held) {
      this.punchedWhileHeld = false;
    }
  }

  public canEnterCombatMode(ctx: CombatModeCheckContext): boolean {
    return checkCanEnterCombatMode(ctx);
  }

  public cancel(): void {
    this.attackModeActive = false;
    this.predictiveGuardTimer = 0;
    this.combatBlockTimer = 0;
    this.punchedWhileHeld = false;
    this.punchTimer = 0;
    this.punchQueued = false;
    this.punchQueuedKind = 'punch';
    this.punchHitApplied = false;
    this.punchComboWindowTimer = 0;
    this.punchComboStep = 0;
    this.punchLungeVelX = 0;
    this.punchLungeVelZ = 0;
    this.punchHitStopTimer = 0;
    this.lockedTargetDummy = null;
    this.predictiveThreatDummy = null;
    this.combatTargetLower = false;
    this.combatStanceSign = 1;
    this.punchesInCurrentStance = 0;
  }

  public handlePrimaryAttackPressed(ctx: CombatContext): void {
    this.strikeExecution.handlePrimaryAttackPressed(
      this,
      this.targetLock,
      this.strikeSelector,
      this.physics,
      ctx
    );
  }

  public handleKickAttackPressed(ctx: CombatContext): void {
    this.strikeExecution.handleKickAttackPressed(
      this,
      this.targetLock,
      this.strikeSelector,
      this.physics,
      ctx
    );
  }

  public tickTimers(dt: number): void {
    this.guardAndSlip.tickTimers(this, dt);
  }

  public updateCameraRecoil(dt: number): void {
    this.guardAndSlip.updateCameraRecoil(this, dt);
  }

  public step(ctx: CombatContext, dt: number): void {
    const activeAirKick =
      !ctx.grounded &&
      !ctx.rollJumpActive &&
      !ctx.activeLadder &&
      !ctx.climbActive &&
      !ctx.ragdollActive &&
      !ctx.wallSlamActive &&
      this.punchTimer > 0 &&
      isLegStrikeType(this.punchType);

    if ((!ctx.grounded && !activeAirKick) || ctx.landHardActive || ctx.doorBargeActive || ctx.wasted) {
      this.cancel();
      return;
    }

    if (!this.attackModeHeld) {
      this.punchedWhileHeld = false;
    } else if (this.recentCombatActionTimer > 0) {
      this.punchedWhileHeld = true;
    }
    const predictiveGuardActive = this.predictiveGuardTimer > 0 && !ctx.sprintHeld;
    const guardAllowed =
      !this.requireExplicitCombatForGuard ||
      this.inCombatContext ||
      predictiveGuardActive ||
      this.punchedWhileHeld ||
      this.recentCombatActionTimer > 0 ||
      this.punchTimer > 0;
    this.attackModeActive =
      (this.attackModeHeld || predictiveGuardActive) &&
      guardAllowed &&
      this.canEnterCombatMode(ctx);
    if (this.attackModeHeld || this.attackModeActive || this.punchTimer > 0) {
      this.targetLock.findCombatTarget(this, this.physics, ctx);
      if (
        predictiveGuardActive &&
        !this.lockedTargetDummy &&
        this.predictiveThreatDummy &&
        this.predictiveThreatDummy.health > 0
      ) {
        this.lockedTargetDummy = this.predictiveThreatDummy;
        this.lockedTargetPart = 'CHEST';
        if (this.predictiveThreatDummy.getCombatTargetPoints) {
          this.predictiveThreatDummy.getCombatTargetPoints(
            this.lockedTargetHeadWorld,
            this.lockedTargetChestWorld
          );
        } else {
          this.lockedTargetHeadWorld.set(
            this.predictiveThreatDummy.x,
            this.predictiveThreatDummy.baseY + 1.54,
            this.predictiveThreatDummy.z
          );
          this.lockedTargetChestWorld.set(
            this.predictiveThreatDummy.x,
            this.predictiveThreatDummy.baseY + 1.16,
            this.predictiveThreatDummy.z
          );
        }
        this.lockedTargetWorld.copy(this.lockedTargetChestWorld);
      }
    } else {
      this.lockedTargetDummy = null;
      this.combatTargetLower = false;
      if (this.punchComboWindowTimer <= 0) {
        this.combatStanceSign = 1;
        this.punchesInCurrentStance = 0;
      }
    }

    this.strikeExecution.stepActiveStrike(
      this,
      this.targetLock,
      this.strikeSelector,
      this.impactEvaluator,
      this.physics,
      ctx,
      dt
    );
  }

  public getSoftLockYaw(
    pos: THREE.Vector3,
    currentRotation: number,
    camYaw: number,
    stationary: boolean
  ): number {
    return this.targetLock.getSoftLockYaw(this, pos, currentRotation, camYaw, stationary);
  }

  public getActiveCombatEdgeGap(
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): number {
    return this.targetLock.getActiveCombatEdgeGap(
      this,
      this.physics,
      pos,
      currentRotation,
      crouching
    );
  }

  public getCombatRangeLabel(
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): string | undefined {
    return this.targetLock.getCombatRangeLabel(
      this,
      this.physics,
      pos,
      currentRotation,
      crouching
    );
  }

  public triggerBlockDeflect(side: 1 | -1, isHigh: boolean, extendHoldSec = 1.45): void {
    this.combatBlockSeq++;
    this.combatBlockSide = side;
    this.combatBlockHigh = isHigh;
    this.combatBlockDuration = 0.40;
    this.combatBlockTimer = this.combatBlockDuration;
    this.predictiveGuardTimer = Math.max(this.predictiveGuardTimer, extendHoldSec);
    this.recentCombatActionTimer = Math.max(this.recentCombatActionTimer, 6.0);
    this.attackModeActive = true;
  }

  public getBlockProgress(): number {
    return this.combatBlockTimer > 0
      ? THREE.MathUtils.clamp(
          1 - this.combatBlockTimer / Math.max(0.01, this.combatBlockDuration),
          0,
          1
        )
      : 0;
  }

  public getPunchProgress(): number {
    return this.punchTimer > 0
      ? THREE.MathUtils.clamp(1 - this.punchTimer / Math.max(0.01, this.punchDuration), 0, 1)
      : 0;
  }

  public getCombatTargetWorld(): THREE.Vector3 | null {
    return (this.attackModeActive || this.punchTimer > 0) && this.lockedTargetDummy
      ? this.lockedTargetWorld
      : null;
  }

  public sampleDummyBodyParts(dummy: FightingDummy, out: HitBodyPartPoints): void {
    this.targetLock.sampleDummyBodyParts(dummy, out);
  }
}
