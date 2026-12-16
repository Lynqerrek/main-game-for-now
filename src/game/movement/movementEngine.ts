import * as THREE from 'three';
import { CharacterControlIntent } from '../actor/types';
import { CombatContext, CombatEngine, CombatModeCheckContext } from '../combat';
import { PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { getPhysiqueModifiers } from '../physique';
import { CarryAnimPhase, DoorReachInfo, LadderPoseInfo } from '../animation';
import { PlayerRig } from '../playerModel';
import { ActiveHumanoidRagdoll, LimpEntryStyle, PlayerRagdollState, RagdollEngine } from '../ragdoll';
import {
  BenchSeat,
  ClimbMode,
  ControllerSettings,
  FightingDummy,
  HitBodyPart,
  isLegStrikeType,
  LadderVolume,
  MovementState,
  PunchStrikeType,
  RollKind,
  StrikeHitPayload,
  StrikeHitResult,
  SurfaceType,
  VaultTier,
  WorldBench,
} from '../types';
import { ClimbController } from './climbController';
import { DoorInteractionController } from './doorInteraction';
import { LadderController } from './ladderController';
import { LocomotionController } from './locomotionController';
import { RagdollBridgeController } from './ragdollBridge';
import { StaminaSprintController } from './staminaSprint';
import {
  CombatBridgeDeps,
  isBackwardInputHeld,
  isJumpControlCode,
  isSprintControlCode,
  JUMP_STAMINA_COST,
  MAX_STAMINA,
  MovementRuntimeState,
  MovementStepContext,
} from './types';

/**
 * Unified On-Foot Movement Engine (mirroring CPed / CPlayerPedData & CTaskSimple* locomotion tasks).
 * Coordinates specialized movement subsystems: Stamina/Sprint, Ladder, Climb/Vault,
 * Ragdoll Bridge, Door Interaction, and Ground/Air Locomotion.
 */
export class MovementEngine implements MovementRuntimeState {
  private readonly physics: PhysicsEngine;
  private readonly ragdollEngine: RagdollEngine;
  private readonly combat: CombatEngine;

  private readonly staminaSprint: StaminaSprintController;
  private readonly ladder: LadderController;
  private readonly climb: ClimbController;
  private readonly ragdollBridge: RagdollBridgeController;
  private readonly doorInteraction: DoorInteractionController;
  private readonly locomotion: LocomotionController;

  // Player Physics State (mirroring CPed / CPlayerPedData)
  public pos = new THREE.Vector3(10, 0.022, 0);
  public vel = new THREE.Vector3(0, 0, 0);
  public currentRotation = -Math.PI / 2;
  public aimingRotation = -Math.PI / 2;
  public grounded = true;
  public currentSurface: SurfaceType = 'asphalt';
  public state: MovementState = 'IDLE';

  // CPlayerPedData locomotion fields
  public moveBlendRatio = 0.0;
  public sprintMeter = 0.0;
  public health = 100.0;
  public maxHealth = 100.0;
  public infiniteHealth = false;
  public recentDamage = 0;
  public recentDamageTimer = 0;
  public wasted = false;
  public wastedTimer = 0;
  public handsTied = false;
  public stamina = MAX_STAMINA;
  public exhaustedTimer = 0;
  public lastInputTime = 0;
  public idleQuirkTimer = 0;
  public nextQuirkAt = 10.0;
  public readonly ragdollState: PlayerRagdollState;
  public selfDummy: FightingDummy | null = null;
  public hitStaggerTimer = 0;
  public hitBalanceDeficit = 0;
  public hitReactionSeq = 0;
  public hitDirLocalX = 0;
  public hitDirLocalZ = -1;
  public hitReactionStrength = 0;
  public hitReactionHigh = true;
  public outgoingDamageMult = 1.0;
  public outgoingBalanceMult = 1.0;

  // Action task timers (CTaskSimpleJump, CTaskSimpleClimb, CTaskSimpleDuck)
  public crouchWanted = false;
  public crouching = false;
  public jumpLaunchTimer = 0;
  public jumpLaunchPending = false;
  public landHardTimer = 0;
  public landHardDuration = 0.72;
  public landRollSpeed = 0;
  public landRollKind: RollKind | null = null;
  public landRollDirX = -1;
  public landRollDirZ = 0;
  public landStepTimer = 0;
  public landStepDuration = 0;
  public landStepStartSpeed = 0;
  public landStepDirX = -1;
  public landStepDirZ = 0;
  public rollJumpQueued = false;
  public jumpDiveChordQueued = false;
  public airKickChordQueued = false;
  public kickChordTimer = 0;
  public crouchChordTimer = 0;
  public crouchPreToggleWanted = false;
  public landingImpact = 0;
  public landingImpactSide = 0;
  public visualStepOffsetY = 0;
  public airborneTime = 0;
  public airborneStartY = 0;
  public jumpedIntoAir = false;
  public airKickBoostUsed = false;
  public prevRotation = -Math.PI / 2;
  public lastYawRate = 0;
  public lastResolvedSpeed = 0;
  public wallSlamTimer = 0;
  public wallSlamSide: 1 | -1 = 1;
  public readonly doorReachPose: DoorReachInfo = {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    weight: 0,
    side: -1,
  };
  public doorBargeTimer = 0;
  public doorBargeDuration = 0.44;
  public doorBargeCooldown = 0;
  public doorBargeSide: 1 | -1 = -1;
  public doorBargeStrength = 1;

  // Watchtower ladder state
  public activeLadder: LadderVolume | null = null;
  public ladderMountTimer = 0;
  public ladderMountDuration = 0.32;
  public ladderMountStartPos = new THREE.Vector3();
  public ladderMountEndPos = new THREE.Vector3();
  public ladderExitTimer = 0;
  public ladderExitDuration = 0.44;
  public ladderExitStartPos = new THREE.Vector3();
  public ladderExitEndPos = new THREE.Vector3();
  public ladderCooldownTimer = 0;
  public ladderClimbSpeed = 0;
  public ladderAirCatch = false;
  public ladderAirCatchPeakSagY = 0;
  public ladderAirCatchEntryVelY = 0;
  public ladderAirCatchSide: 1 | -1 = 1;
  public ladderTopMount = false;
  public ladderDropQueued = false;
  public ladderSliding = false;

  // Multi-stage CTaskSimpleClimb state
  public climbTimer = 0;
  public climbDuration = 1.65;
  public climbMode: ClimbMode = 'TALL';
  public climbVaultTier: VaultTier = 'FAST';
  public climbExitSpeed = 0;
  public climbFromAir = false;
  public climbCounter = 0;
  public climbTargetYaw = 0;
  public climbStartPos = new THREE.Vector3();
  public climbStartVel = new THREE.Vector3();
  public climbHangPos = new THREE.Vector3();
  public climbEdgePos = new THREE.Vector3();
  public climbEndPos = new THREE.Vector3();
  public climbLeftHandWorld = new THREE.Vector3();
  public climbRightHandWorld = new THREE.Vector3();
  public climbInDir = new THREE.Vector3();
  public climbLedgeTopY = 0;

  // Bench sitting state
  public sittingBenchId: string | null = null;
  public sittingSeatIdx = -1;

  // Body carry state (RDR2-style over-shoulder carry)
  public carryingBody = false;
  public carryActionLock = false;
  public carryPhase: CarryAnimPhase = 'NONE';
  public carryActionProgress = 0;

  // Locomotion input state
  public walkToggle = false;
  public hasActiveMoveInput = false;
  public sprintHeld = false;
  public jumpQueued = false;
  public spaceMountQueued = false;
  public sprintRollQueued = false;
  public manualRagdollQueued = false;
  public lastMoveFwd = 1;
  public lastMoveLeft = 0;
  public movingBackward = false;

  private readonly wallQueryDirTmp: {
    inputX: number;
    inputZ: number;
    hasMoveInput: boolean;
    movingBackward: boolean;
    desiredDirX: number;
    desiredDirZ: number;
    normFwd: number;
    normSide: number;
  } = {
    inputX: 0,
    inputZ: 0,
    hasMoveInput: false,
    movingBackward: false,
    desiredDirX: 0,
    desiredDirZ: 0,
    normFwd: 0,
    normSide: 0,
  };
  private readonly combatModeCheckTmp: CombatModeCheckContext = {
    grounded: true,
    rollJumpActive: false,
    jumpLaunchPending: false,
    activeLadder: false,
    climbActive: false,
    ragdollActive: false,
    wallSlamActive: false,
    landHardActive: false,
    doorBargeActive: false,
    wasted: false,
  };
  private activeCombatInfiniteStamina = false;
  private readonly combatSetRotation = (nextYaw: number): void => {
    this.currentRotation = nextYaw;
  };
  private readonly combatSpendStamina = (amount: number): void => {
    this.spendCombatStamina(amount, this.activeCombatInfiniteStamina);
  };
  private readonly combatClearIdleQuirk = (): void => {
    this.idleQuirkTimer = 0;
    this.nextQuirkAt = 10.0;
  };
  private readonly combatAimLookTmp = new THREE.Vector3();
  private combatContextTmp: CombatContext | null = null;
  private readonly sprintStepParamsTmp = {
    hasMoveInput: false,
    blockedAgainstWall: false,
    movingBackward: false,
    staminaDrainMult: 1,
    infiniteStamina: false,
    timeStep: 0,
    dt: 0,
  };
  private moveBlendParamsTmp: Parameters<LocomotionController['computeMoveBlendAndTargetSpeed']>[2] | null = null;
  private rotSkidParamsTmp: Parameters<LocomotionController['updateRotationAndSkid']>[2] | null = null;
  private readonly horizVelParamsTmp = {
    grounded: true,
    blockedAgainstWall: false,
    hasMoveInput: false,
    decelerating: false,
    strikeCommitted: false,
    hitStaggerActive: false,
    desiredDirX: 0,
    desiredDirZ: 0,
    targetSpeed: 0,
    currentHorizSpeed: 0,
    punchLungeVelX: 0,
    punchLungeVelZ: 0,
  };
  private readonly charSweepParamsTmp = {
    wasGrounded: true,
    crouching: false,
    rollActive: false,
    rollJumpActive: false,
    jumpLaunchPending: false,
    currentRotation: 0,
    activeLadder: false,
    climbActive: false,
    ragdollActive: false,
    wallSlamActive: false,
    doorBargeCooldown: 0,
    sprintMeter: 0,
    preImpactSprintMeter: 0,
    jumpedIntoAir: false,
    airborneTime: 0,
    climbRejectedForRagdoll: false,
    airKickActive: false,
    excludeDummy: null as FightingDummy | null,
  };
  private headStateParamsTmp: Parameters<LocomotionController['updateHeadLookAndResolveState']>[4] | null = null;

  constructor(physics: PhysicsEngine, ragdollEngine: RagdollEngine, combat: CombatEngine) {
    this.physics = physics;
    this.ragdollEngine = ragdollEngine;
    this.combat = combat;
    this.ragdollState = this.ragdollEngine.createRagdollState();

    this.staminaSprint = new StaminaSprintController();
    this.ladder = new LadderController(this.staminaSprint);
    this.climb = new ClimbController(this.staminaSprint);
    this.ragdollBridge = new RagdollBridgeController(this.staminaSprint);
    this.doorInteraction = new DoorInteractionController();
    this.locomotion = new LocomotionController(
      this.staminaSprint,
      this.climb,
      this.ladder,
      this.ragdollBridge
    );
  }

  public initHealth(muscle: number, fat: number): void {
    this.staminaSprint.initHealth(this, muscle, fat);
  }

  public updatePhysique(muscle: number, fat: number): void {
    this.staminaSprint.updatePhysique(this, muscle, fat);
  }

  public reset(
    settings: ControllerSettings,
    playerRagdoll: ActiveHumanoidRagdoll,
    spawnPos?: THREE.Vector3,
    spawnYaw = -Math.PI / 2
  ): void {
    const phys = getPhysiqueModifiers(settings.muscle, settings.fat);
    if (spawnPos) {
      this.pos.copy(spawnPos);
    } else {
      this.pos.set(10, 0.022, 0);
    }
    this.vel.set(0, 0, 0);
    this.currentRotation = spawnYaw;
    this.aimingRotation = spawnYaw;
    this.grounded = true;
    this.currentSurface = 'asphalt';
    this.moveBlendRatio = 0;
    this.sprintMeter = 0;
    this.crouchWanted = false;
    this.crouching = false;
    this.maxHealth = phys.maxHealth;
    this.health = this.maxHealth;
    this.recentDamage = 0;
    this.recentDamageTimer = 0;
    this.wasted = false;
    this.wastedTimer = 0;
    this.hitStaggerTimer = 0;
    this.hitBalanceDeficit = 0;
    this.hitReactionStrength = 0;
    this.hitDirLocalX = 0;
    this.hitDirLocalZ = -1;
    this.hitReactionHigh = true;
    this.stamina = MAX_STAMINA;
    this.exhaustedTimer = 0;
    this.jumpLaunchTimer = 0;
    this.jumpLaunchPending = false;
    this.climbTimer = 0;
    this.climbVaultTier = 'FAST';
    this.climbExitSpeed = 0;
    this.landHardTimer = 0;
    this.landHardDuration = 0.72;
    this.landRollSpeed = 0;
    this.landRollKind = null;
    this.landRollDirX = Math.sin(spawnYaw);
    this.landRollDirZ = Math.cos(spawnYaw);
    this.landStepTimer = 0;
    this.landStepDuration = 0;
    this.landStepStartSpeed = 0;
    this.landStepDirX = Math.sin(spawnYaw);
    this.landStepDirZ = Math.cos(spawnYaw);
    this.rollJumpQueued = false;
    this.jumpDiveChordQueued = false;
    this.airKickChordQueued = false;
    this.kickChordTimer = 0;
    this.crouchChordTimer = 0;
    this.crouchPreToggleWanted = false;
    this.landingImpact = 0;
    this.landingImpactSide = 0;
    this.visualStepOffsetY = 0;
    this.airborneTime = 0;
    this.airborneStartY = this.pos.y;
    this.jumpedIntoAir = false;
    this.airKickBoostUsed = false;
    this.prevRotation = spawnYaw;
    this.lastYawRate = 0;
    this.ragdollEngine.resetActorState(this.ragdollState, playerRagdoll);
    this.activeLadder = null;
    this.ladderMountTimer = 0;
    this.ladderMountDuration = 0.32;
    this.ladderExitTimer = 0;
    this.ladderCooldownTimer = 0;
    this.ladderClimbSpeed = 0;
    this.ladderAirCatch = false;
    this.ladderAirCatchPeakSagY = 0;
    this.ladderAirCatchEntryVelY = 0;
    this.ladderAirCatchSide = 1;
    this.ladderTopMount = false;
    this.ladderDropQueued = false;
    this.ladderSliding = false;
    this.spaceMountQueued = false;
    this.handsTied = false;
    this.sprintRollQueued = false;
    this.manualRagdollQueued = false;
    this.releaseBenchSeat(false);
    this.idleQuirkTimer = 0;
    this.nextQuirkAt = 10.0;
    this.lastMoveFwd = 1;
    this.lastMoveLeft = 0;
    this.movingBackward = false;
    this.hasActiveMoveInput = false;
    this.lastResolvedSpeed = 0;
    this.wallSlamTimer = 0;
    this.wallSlamSide = 1;
    this.state = 'IDLE';
    this.doorBargeTimer = 0;
    this.doorBargeCooldown = 0;
    this.doorBargeSide = -1;
    this.doorBargeStrength = 1;
    this.combat.reset();
  }

  public getCombatModeCheckContext(): CombatModeCheckContext {
    const out = this.combatModeCheckTmp;
    out.grounded = this.grounded;
    out.rollJumpActive = this.rollJumpQueued;
    out.jumpLaunchPending = this.jumpLaunchPending;
    out.activeLadder = Boolean(this.activeLadder);
    out.climbActive = this.climbTimer > 0;
    out.ragdollActive = this.ragdollState.active;
    out.wallSlamActive = this.wallSlamTimer > 0;
    out.landHardActive = this.landHardTimer > 0;
    out.doorBargeActive = this.doorBargeTimer > 0;
    out.wasted = this.wasted;
    return out;
  }

  public createCombatContext(deps: CombatBridgeDeps): CombatContext {
    this.activeCombatInfiniteStamina = deps.infiniteStamina;
    const j = deps.playerRig.joints;
    const { intent } = deps;
    this.combatAimLookTmp.copy(intent.aimOrigin).addScaledVector(intent.aimDir, 10);
    if (!this.combatContextTmp) {
      this.combatContextTmp = {
        grounded: this.grounded,
        rollJumpActive: this.rollJumpQueued,
        jumpLaunchPending: this.jumpLaunchPending,
        activeLadder: Boolean(this.activeLadder),
        climbActive: this.climbTimer > 0,
        ragdollActive: this.ragdollState.active,
        wallSlamActive: this.wallSlamTimer > 0,
        landHardActive: this.landHardTimer > 0,
        doorBargeActive: this.doorBargeTimer > 0,
        wasted: this.wasted,
        pos: this.pos,
        selfDummy: deps.selfDummy ?? this.selfDummy,
        currentRotation: this.currentRotation,
        setRotation: this.combatSetRotation,
        crouching: this.crouching,
        stamina: this.stamina,
        exhaustedTimer: this.exhaustedTimer,
        muscle: deps.muscle,
        damageMult: deps.damageMult ?? this.outgoingDamageMult,
        balanceMult: deps.balanceMult ?? this.outgoingBalanceMult,
        infiniteStamina: deps.infiniteStamina,
        sprintHeld: this.sprintHeld,
        hasActiveMoveInput: this.hasActiveMoveInput,
        lastMoveFwd: this.lastMoveFwd,
        lastMoveLeft: this.lastMoveLeft,
        camYaw: intent.aimYaw,
        camPitch: intent.aimPitch,
        camCurrentPos: intent.aimOrigin,
        camCurrentLook: this.combatAimLookTmp,
        leftHandJoint: j.leftHand,
        rightHandJoint: j.rightHand,
        leftElbowJoint: j.leftElbow,
        rightElbowJoint: j.rightElbow,
        leftFootJoint: j.leftFoot,
        rightFootJoint: j.rightFoot,
        leftKneeJoint: j.leftKnee,
        rightKneeJoint: j.rightKnee,
        onSpendStamina: this.combatSpendStamina,
        onClearIdleQuirk: this.combatClearIdleQuirk,
        onSpawnImpactFx: deps.onSpawnImpactFx,
        onCameraImpactVel: deps.onCameraImpactVel,
      };
      return this.combatContextTmp;
    }

    const c = this.combatContextTmp;
    c.grounded = this.grounded;
    c.rollJumpActive = this.rollJumpQueued;
    c.jumpLaunchPending = this.jumpLaunchPending;
    c.activeLadder = Boolean(this.activeLadder);
    c.climbActive = this.climbTimer > 0;
    c.ragdollActive = this.ragdollState.active;
    c.wallSlamActive = this.wallSlamTimer > 0;
    c.landHardActive = this.landHardTimer > 0;
    c.doorBargeActive = this.doorBargeTimer > 0;
    c.wasted = this.wasted;
    c.pos = this.pos;
    c.selfDummy = deps.selfDummy ?? this.selfDummy;
    c.currentRotation = this.currentRotation;
    c.crouching = this.crouching;
    c.stamina = this.stamina;
    c.exhaustedTimer = this.exhaustedTimer;
    c.muscle = deps.muscle;
    c.damageMult = deps.damageMult ?? this.outgoingDamageMult;
    c.balanceMult = deps.balanceMult ?? this.outgoingBalanceMult;
    c.infiniteStamina = deps.infiniteStamina;
    c.sprintHeld = this.sprintHeld;
    c.hasActiveMoveInput = this.hasActiveMoveInput;
    c.lastMoveFwd = this.lastMoveFwd;
    c.lastMoveLeft = this.lastMoveLeft;
    c.camYaw = intent.aimYaw;
    c.camPitch = intent.aimPitch;
    c.camCurrentPos = intent.aimOrigin;
    c.camCurrentLook = this.combatAimLookTmp;
    c.leftHandJoint = j.leftHand;
    c.rightHandJoint = j.rightHand;
    c.leftElbowJoint = j.leftElbow;
    c.rightElbowJoint = j.rightElbow;
    c.leftFootJoint = j.leftFoot;
    c.rightFootJoint = j.rightFoot;
    c.leftKneeJoint = j.leftKnee;
    c.rightKneeJoint = j.rightKnee;
    c.onSpawnImpactFx = deps.onSpawnImpactFx;
    c.onCameraImpactVel = deps.onCameraImpactVel;
    return c;
  }

  public spendCombatStamina(amount: number, infiniteStamina: boolean): void {
    this.staminaSprint.spendCombatStamina(this, this.combat, amount, infiniteStamina);
  }

  public isBackwardInputHeld(keys: ReadonlySet<string>): boolean {
    return isBackwardInputHeld(keys);
  }

  public pressSprint(movingBackward: boolean, movingOnLadder: boolean): void {
    this.staminaSprint.handleSprintPressed(
      this,
      movingBackward,
      movingOnLadder,
      this.combat,
      this.ragdollState.active
    );
  }

  public holdSprint(): void {
    this.sprintHeld = true;
  }

  public releaseSprint(): void {
    this.sprintHeld = false;
  }

  public queueSpaceMount(): void {
    if (
      !this.ragdollState.active &&
      !this.wasted &&
      !this.handsTied &&
      !this.carryActionLock &&
      (this.carryPhase === 'NONE' || this.carryPhase === 'CARRY')
    ) {
      this.spaceMountQueued = true;
    }
  }

  public queueJump(movingBackward: boolean): void {
    if (
      this.ragdollState.active ||
      this.wasted ||
      this.carryingBody ||
      this.carryActionLock ||
      this.carryPhase !== 'NONE'
    ) {
      return;
    }
    this.jumpQueued = true;
    if (this.crouchChordTimer > 0 && !movingBackward) {
      this.jumpDiveChordQueued = true;
    }
    if (
      this.kickChordTimer > 0 ||
      (this.combat.punchTimer > 0 &&
        isLegStrikeType(this.combat.punchType) &&
        this.combat.getPunchProgress() < 0.24)
    ) {
      this.airKickChordQueued = true;
    }
  }

  public queueCrouchDiveOrDrop(movingBackward: boolean): void {
    if (this.ragdollState.active || this.wasted || this.carryActionLock) {
      return;
    }
    if (this.activeLadder) {
      this.ladderDropQueued = true;
      return;
    }
    if (this.carryingBody || this.carryPhase !== 'NONE') {
      return;
    }
    if (!this.grounded && this.climbTimer <= 0) {
      const airSpd = Math.hypot(this.vel.x, this.vel.z);
      const airFwdDot =
        airSpd > 0.25
          ? this.vel.x * Math.sin(this.currentRotation) +
            this.vel.z * Math.cos(this.currentRotation)
          : 0;
      const diveYaw = airSpd > 0.35 ? Math.atan2(this.vel.x, this.vel.z) : this.currentRotation;
      const isEarlyChord = this.jumpedIntoAir && this.airborneTime < 0.16 && this.vel.y > 1.5;
      const diveBlocked =
        this.combat.attackModeActive ||
        movingBackward ||
        (!isEarlyChord && airFwdDot < 1.2) ||
        this.physics.isDiveBlockedAhead(this.pos, diveYaw) ||
        !this.physics.hasOverheadClearance(
          this.pos.x,
          this.pos.y,
          this.pos.z,
          PHYSICS_CONSTANTS.STAND_HEIGHT
        ) ||
        (!isEarlyChord && airSpd < 1.55);
      if (!diveBlocked) {
        this.rollJumpQueued = true;
        if (isEarlyChord) {
          this.jumpDiveChordQueued = true;
        }
      }
    } else if ((this.jumpQueued || this.jumpLaunchPending) && !movingBackward) {
      // Simultaneous Jump+C (Jump arrived first or during 65ms jump windup): queue dive instead of toggling crouch
      this.jumpDiveChordQueued = true;
      this.rollJumpQueued = true;
      this.sprintRollQueued = false;
      this.crouchWanted = false;
      this.crouching = false;
    } else {
      this.crouchPreToggleWanted = this.crouchWanted;
      this.crouchChordTimer = 0.13;
      this.sprintRollQueued = false;
      this.crouchWanted = !this.crouchWanted;
    }
  }

  public setCrouchWanted(wanted: boolean): void {
    if (this.ragdollState.active || this.wasted) {
      this.crouchWanted = false;
      return;
    }
    this.crouchWanted = wanted;
  }

  public queueManualRagdoll(playerRagdoll: ActiveHumanoidRagdoll): void {
    if (!this.ragdollState.active || playerRagdoll.mode === 'GET_UP') {
      this.manualRagdollQueued = true;
    }
  }

  public launchThrownOrDroppedRagdoll(
    actorRagdoll: ActiveHumanoidRagdoll,
    actorRig: PlayerRig,
    dirX: number,
    dirZ: number,
    velX: number,
    velY: number,
    velZ: number,
    damageAlreadyApplied: boolean,
    combat?: CombatEngine,
    limpStyle: LimpEntryStyle = 'STANDARD',
    preserveRootTransform = true
  ): void {
    this.ragdollBridge.startFallRagdoll(
      this,
      this.ragdollEngine,
      actorRagdoll,
      actorRig,
      dirX,
      dirZ,
      velX,
      velY,
      velZ,
      damageAlreadyApplied,
      false,
      false,
      limpStyle,
      1.0,
      undefined,
      combat,
      preserveRootTransform
    );
  }

  public handleKeyDown(
    code: string,
    wasPressed: boolean,
    keys: ReadonlySet<string>,
    settings: ControllerSettings,
    nowSec: number,
    playerRagdoll: ActiveHumanoidRagdoll,
    _playerRig: PlayerRig,
    onResetPlayer: () => void,
    onCenterCamera: () => void
  ): void {
    this.lastInputTime = nowSec;
    if (wasPressed) return;

    if (this.wasted) {
      if ((code === 'Enter' || code === 'Space') && this.wastedTimer >= 0.5) {
        onResetPlayer();
      }
      return;
    }

    const movingBackward = isBackwardInputHeld(keys);

    if (isSprintControlCode(code, settings)) {
      const climbUp = keys.has('KeyW') || keys.has('ArrowUp');
      const climbDown = keys.has('KeyS') || keys.has('ArrowDown');
      this.pressSprint(movingBackward, climbUp !== climbDown);
    }

    if (code === 'Space') {
      this.queueSpaceMount();
    }

    if (isJumpControlCode(code, settings)) {
      if (this.ragdollState.active && playerRagdoll.forceGetUpIfReady()) {
        return;
      }
      this.queueJump(movingBackward);
    }

    if (code === 'KeyC') {
      if (this.ragdollState.active && playerRagdoll.forceGetUpIfReady()) {
        return;
      }
      this.queueCrouchDiveOrDrop(movingBackward);
    }

    if (code === 'CapsLock') {
      this.walkToggle = !this.walkToggle;
    }

    if (code === 'KeyR') {
      onCenterCamera();
    }

    if (code === 'KeyG') {
      this.queueManualRagdoll(playerRagdoll);
    }
  }

  public handleKickPressed(): boolean {
    if (
      this.ragdollState.active ||
      this.wasted ||
      this.activeLadder ||
      this.climbTimer > 0 ||
      this.carryingBody ||
      this.carryActionLock ||
      this.carryPhase !== 'NONE'
    ) {
      return false;
    }
    if (this.jumpQueued || this.jumpLaunchPending) {
      this.airKickChordQueued = true;
      return true;
    }
    if (this.grounded) {
      this.kickChordTimer = 0.12;
    }
    return false;
  }

  public handleKeyUp(code: string, settings: ControllerSettings): void {
    if (isSprintControlCode(code, settings)) {
      this.releaseSprint();
    }
  }

  public clearInputs(): void {
    this.sprintHeld = false;
    this.combat.setAttackModeHeld(false);
    this.combat.cancel();
  }

  public getRenderY(): number {
    return !this.climbTimer && !this.activeLadder && !this.ragdollState.active
      ? this.pos.y + this.visualStepOffsetY
      : this.pos.y;
  }

  public buildLadderPoseInfo(): LadderPoseInfo | null {
    return this.ladder.buildLadderPoseInfo(this);
  }

  public computeDoorReachPose(): DoorReachInfo | null {
    return this.doorInteraction.computeDoorReachPose(this, this.physics, this.combat);
  }

  private getBenchOccupantId(): string {
    return this.selfDummy?.id ?? 'player_cj';
  }

  public getSittingSeat(): { bench: WorldBench; seat: BenchSeat } | null {
    if (!this.sittingBenchId || this.sittingSeatIdx < 0) return null;
    const benches = this.physics.world.benches;
    if (!benches) return null;
    for (let i = 0; i < benches.length; i++) {
      const bench = benches[i];
      if (bench.id === this.sittingBenchId) {
        const seat = bench.seats[this.sittingSeatIdx];
        if (seat) return { bench, seat };
        return null;
      }
    }
    return null;
  }

  public findNearestFreeBenchForPoint(
    x: number,
    y: number,
    z: number,
    maxDist = 1.65
  ): { bench: WorldBench; seatIdx: number; seat: BenchSeat; dist: number } | null {
    const benches = this.physics.world.benches;
    if (!benches || benches.length === 0) return null;
    const occupantId = this.getBenchOccupantId();
    let best: { bench: WorldBench; seatIdx: number; seat: BenchSeat; dist: number } | null = null;
    for (let i = 0; i < benches.length; i++) {
      const bench = benches[i];
      if (Math.abs(y - bench.baseY) > 0.75) continue;
      for (let s = 0; s < bench.seats.length; s++) {
        const seat = bench.seats[s];
        if (seat.occupantId !== null && seat.occupantId !== occupantId) continue;
        const dist = Math.min(
          Math.hypot(x - seat.worldX, z - seat.worldZ),
          Math.hypot(x - seat.approachX, z - seat.approachZ)
        );
        if (dist <= maxDist && (!best || dist < best.dist)) {
          best = { bench, seatIdx: s, seat, dist };
        }
      }
    }
    return best;
  }

  public findNearestFreeBenchSeat(
    maxDist = 1.65
  ): { bench: WorldBench; seatIdx: number; seat: BenchSeat; dist: number } | null {
    return this.findNearestFreeBenchForPoint(this.pos.x, this.pos.y, this.pos.z, maxDist);
  }

  public sitOnBenchSeat(benchId: string, seatIdx: number): boolean {
    const benches = this.physics.world.benches;
    if (!benches) return false;
    const bench = benches.find((b) => b.id === benchId);
    const seat = bench?.seats[seatIdx];
    if (!bench || !seat) return false;
    const occupantId = this.getBenchOccupantId();
    if (seat.occupantId !== null && seat.occupantId !== occupantId) return false;

    if (this.sittingBenchId && (this.sittingBenchId !== benchId || this.sittingSeatIdx !== seatIdx)) {
      this.releaseBenchSeat(false);
    }

    seat.occupantId = occupantId;
    this.sittingBenchId = bench.id;
    this.sittingSeatIdx = seatIdx;
    this.crouchWanted = false;
    this.crouching = false;
    this.jumpQueued = false;
    this.spaceMountQueued = false;
    this.jumpLaunchPending = false;
    this.sprintRollQueued = false;
    this.rollJumpQueued = false;
    this.landHardTimer = 0;
    this.landStepTimer = 0;
    this.combat.cancel();
    this.combat.setAttackModeHeld(false);
    this.pos.set(seat.worldX, bench.baseY, seat.worldZ);
    this.vel.set(0, 0, 0);
    this.grounded = true;
    this.currentSurface = 'concrete';
    this.currentRotation = bench.facingYaw;
    this.aimingRotation = bench.facingYaw;
    if (this.selfDummy) {
      this.selfDummy.x = seat.worldX;
      this.selfDummy.z = seat.worldZ;
      this.selfDummy.baseY = bench.baseY;
    }
    this.state = 'IDLE';
    return true;
  }

  public releaseBenchSeat(moveToApproach = true): void {
    const active = this.getSittingSeat();
    const occupantId = this.getBenchOccupantId();
    if (active) {
      if (active.seat.occupantId === occupantId || active.seat.occupantId !== null) {
        if (active.seat.occupantId === occupantId) {
          active.seat.occupantId = null;
        }
      }
      if (moveToApproach && !this.ragdollState.active) {
        this.pos.set(active.seat.approachX, active.bench.baseY, active.seat.approachZ);
        this.physics.resolveStandClearance(this.pos, PHYSICS_CONSTANTS.STAND_HEIGHT);
        const floor = this.physics.getFloorHeightUnder(
          this.pos.x,
          this.pos.z,
          this.pos.y + 0.25,
          0.35,
          undefined,
          this.selfDummy
        );
        this.pos.y = Math.max(active.bench.baseY, floor.y);
        this.vel.set(0, 0, 0);
        this.grounded = true;
        if (this.selfDummy) {
          this.selfDummy.x = this.pos.x;
          this.selfDummy.z = this.pos.z;
          this.selfDummy.baseY = this.pos.y;
        }
      }
    } else if (this.physics.world.benches) {
      for (const b of this.physics.world.benches) {
        for (const s of b.seats) {
          if (s.occupantId === occupantId) s.occupantId = null;
        }
      }
    }
    this.sittingBenchId = null;
    this.sittingSeatIdx = -1;
  }

  public tryToggleBenchSit(): boolean {
    if (
      this.wasted ||
      this.ragdollState.active ||
      this.activeLadder ||
      this.climbTimer > 0 ||
      this.wallSlamTimer > 0 ||
      !this.grounded
    ) {
      return false;
    }
    if (this.sittingBenchId !== null) {
      this.releaseBenchSeat(true);
      return true;
    }
    const candidate = this.findNearestFreeBenchSeat(1.65);
    if (!candidate) return false;
    return this.sitOnBenchSeat(candidate.bench.id, candidate.seatIdx);
  }

  private nudgeSeatedActorForHit(): boolean {
    if (this.sittingBenchId === null) return false;
    const active = this.getSittingSeat();
    if (active) {
      this.pos.x = THREE.MathUtils.lerp(active.seat.worldX, active.seat.approachX, 0.78);
      this.pos.z = THREE.MathUtils.lerp(active.seat.worldZ, active.seat.approachZ, 0.78);
      this.pos.y = active.bench.baseY;
    }
    this.releaseBenchSeat(false);
    return true;
  }

  public applyIncomingStrikeHit(
    hit: StrikeHitPayload,
    actorRagdoll: ActiveHumanoidRagdoll,
    actorRig: PlayerRig,
    settings: ControllerSettings,
    onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void,
    onCameraImpactVel: (delta: number) => void,
    onWasted: () => void
  ): StrikeHitResult {
    const hLen = Math.hypot(hit.impWorldX, hit.impWorldZ);
    const impNx = hLen > 1e-4 ? hit.impWorldX / hLen : Math.sin(this.currentRotation + Math.PI);
    const impNz = hLen > 1e-4 ? hit.impWorldZ / hLen : Math.cos(this.currentRotation + Math.PI);

    // Already in active 17-segment ragdoll: transfer damage & rigid-body impulse straight into segments
    // (NPCs must not hit/stomp the player while the player is downed/ragdolled)
    if (this.ragdollState.active) {
      if (
        this.selfDummy?.id === 'player_cj' &&
        hit.attackerDummy &&
        hit.attackerDummy.id !== 'player_cj'
      ) {
        return { dealtDamage: 0, blocked: false, knockdown: false };
      }
      this.combat.recentCombatActionTimer = Math.max(this.combat.recentCombatActionTimer, 6.0);
      let dealtDamage = 0;
      if (!this.infiniteHealth && !this.wasted) {
        const dmg = Math.max(1, Math.round(hit.damage));
        dealtDamage = dmg;
        this.health = Math.max(0, this.health - dmg);
        this.recentDamage = dmg;
        this.recentDamageTimer = 0.85;
        if (this.health <= 0) {
          this.wasted = true;
          this.wastedTimer = 0;
          onWasted();
        }
      }
      actorRagdoll.applyStandingImpulse(
        hit.impWorldX,
        hit.impWorldY,
        hit.impWorldZ,
        hit.strength,
        hit.isHigh,
        hit.strikeType,
        hit.hitBodyPart,
        hit.isAirborneStrike
      );
      if (actorRagdoll.mode === 'GET_UP') {
        actorRagdoll.tryInterruptGetUp(
          hit.impWorldX,
          hit.impWorldY,
          hit.impWorldZ,
          hit.strength,
          hit.hitBodyPart
        );
      }
      return { dealtDamage, blocked: false, knockdown: true };
    }

    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const facingAttackerDot = -impNx * fwdX - impNz * fwdZ;
    const isLowSweep =
      hit.strikeType === 'LOW_LEG_KICK' || hit.strikeType === 'LEFT_LOW_LEG_KICK';
    const isStomp = hit.strikeType === 'STOMP' || hit.strikeType === 'LEFT_STOMP';

    const wasSitting = this.sittingBenchId !== null;
    // Guard blocks all frontal/flanking strikes; predictive guard reliably intercepts the first incoming strike and holds guard
    const isPredictiveWindow = this.combat.predictiveGuardTimer > 0;
    const minFacingDot = isPredictiveWindow ? -0.95 : -0.22;
    const canBlock =
      !wasSitting &&
      this.combat.attackModeActive &&
      this.combat.punchTimer <= 0.04 &&
      this.grounded &&
      !this.wasted &&
      this.climbTimer <= 0 &&
      !this.activeLadder &&
      (isPredictiveWindow || this.stamina > 1.5) &&
      facingAttackerDot > minFacingDot &&
      !isStomp;

    if (canBlock) {
      const checkedLowSweep = isLowSweep && !isPredictiveWindow && this.stamina < 16;
      const chipDmg =
        this.infiniteHealth || !checkedLowSweep
          ? 0
          : Math.max(1, Math.round(hit.damage * 0.25));
      if (chipDmg > 0) {
        this.health = Math.max(0, this.health - chipDmg);
        this.recentDamage = chipDmg;
        this.recentDamageTimer = 0.65;
      }
      if (!settings.infiniteStamina) {
        const stamCost = isPredictiveWindow ? hit.damage * 0.28 : hit.damage * 0.42;
        this.stamina = Math.max(0, this.stamina - stamCost);
        if (this.stamina <= 0.1 && !isPredictiveWindow) {
          this.exhaustedTimer = 2.0;
        }
      }
      if (isPredictiveWindow && facingAttackerDot < 0.72) {
        const attackerYaw = Math.atan2(-impNx, -impNz);
        const rawDiff = attackerYaw - this.currentRotation;
        const turnDiff = Math.atan2(Math.sin(rawDiff), Math.cos(rawDiff));
        this.currentRotation += turnDiff * 0.65;
      }
      const leftX = Math.cos(this.currentRotation);
      const leftZ = -Math.sin(this.currentRotation);
      const sideDot = -hit.impWorldX * leftX - hit.impWorldZ * leftZ;
      const blockSide: 1 | -1 = sideDot >= 0 ? 1 : -1;
      const isHighBlock =
        hit.isHigh ||
        hit.hitBodyPart === 'HEAD' ||
        hit.hitBodyPart === 'L_ARM' ||
        hit.hitBodyPart === 'R_ARM';
      this.combat.triggerBlockDeflect(blockSide, isHighBlock, isPredictiveWindow ? 1.5 : 0.65);

      this.vel.x += impNx * 0.42;
      this.vel.z += impNz * 0.42;
      this.combat.combatImpactSeq++;
      this.combat.combatImpactSide = blockSide;
      this.combat.combatImpactDirWorld.set(hit.impWorldX, hit.impWorldY, hit.impWorldZ).normalize();
      this.combat.combatImpactStrength = THREE.MathUtils.clamp(hit.strength * 0.16, 0.35, 1.05);
      onSpawnImpactFx(hit.contactX, hit.contactY, hit.contactZ, 0.72);
      onCameraImpactVel(-THREE.MathUtils.clamp(hit.strength * 0.14, 0.45, 1.3));
      hit.attackerDummy?.applyStrikeBlockedRecoil?.(this.selfDummy ?? null, hit.strength);

      if (!this.infiniteHealth && this.health <= 0 && !this.wasted) {
        this.wasted = true;
        this.wastedTimer = 0;
        onWasted();
        this.ragdollBridge.startFallRagdoll(
          this,
          this.ragdollEngine,
          actorRagdoll,
          actorRig,
          impNx,
          impNz,
          this.vel.x + impNx * 1.8,
          0.3,
          this.vel.z + impNz * 1.8,
          true,
          false,
          false,
          'STANDARD',
          1.0,
          undefined,
          this.combat
        );
        actorRagdoll.applyStandingImpulse(
          hit.impWorldX,
          hit.impWorldY,
          hit.impWorldZ,
          hit.strength,
          hit.isHigh,
          hit.strikeType,
          hit.hitBodyPart,
          hit.isAirborneStrike
        );
        return { dealtDamage: chipDmg, blocked: true, knockdown: true };
      }
      return { dealtDamage: chipDmg, blocked: true, knockdown: false };
    }

    // Unblocked strike
    if (wasSitting) {
      this.nudgeSeatedActorForHit();
    }
    this.combat.recentCombatActionTimer = Math.max(this.combat.recentCombatActionTimer, 6.0);
    let dealtDamage = 0;
    if (!this.infiniteHealth && !this.wasted) {
      const dmg = Math.max(1, Math.round(hit.damage));
      dealtDamage = dmg;
      this.health = Math.max(0, this.health - dmg);
      this.recentDamage = dmg;
      this.recentDamageTimer = 0.85;
      if (this.health <= 0) {
        this.wasted = true;
        this.wastedTimer = 0;
        onWasted();
      }
    }

    // Transform incoming impulse vector into actor's local XZ frame for directional stagger flinch
    const rightX = -fwdZ;
    const rightZ = fwdX;
    this.hitDirLocalX = impNx * rightX + impNz * rightZ;
    this.hitDirLocalZ = impNx * fwdX + impNz * fwdZ;
    this.hitReactionStrength = THREE.MathUtils.clamp(hit.strength / 6.5, 0.45, 1.35);
    this.hitReactionHigh = hit.isHigh || hit.hitBodyPart === 'HEAD' || hit.hitBodyPart === 'CHEST';
    this.hitReactionSeq++;
    this.hitStaggerTimer = THREE.MathUtils.clamp(0.22 + hit.damage * 0.008, 0.22, 0.48);

    const partBalanceCost =
      hit.hitBodyPart === 'HEAD'
        ? 0.44
        : isLowSweep
        ? 0.85
        : isLegStrikeType(hit.strikeType)
        ? 0.56
        : 0.28;
    this.hitBalanceDeficit = Math.min(
      1.6,
      this.hitBalanceDeficit +
        partBalanceCost *
          THREE.MathUtils.clamp(hit.strength / 5.5, 0.5, 1.5) *
          (hit.balanceMult ?? 1.0)
    );

    if (hit.damage >= 14 && this.combat.punchTimer > 0 && this.combat.getPunchProgress() < 0.65) {
      this.combat.punchTimer = 0;
      this.combat.punchQueued = false;
    }

    const pushSpeed = THREE.MathUtils.clamp(hit.strength * 0.56, 1.4, 4.6);
    this.vel.x += impNx * pushSpeed;
    this.vel.z += impNz * pushSpeed;
    onCameraImpactVel(-THREE.MathUtils.clamp(hit.strength * 0.35, 1.2, 3.6));

    const wasOnLadder = this.activeLadder;
    const behindFloor = this.physics.getFloorHeightUnder(
      this.pos.x + impNx * 0.58,
      this.pos.z + impNz * 0.58,
      this.pos.y,
      0.18,
      undefined,
      this.selfDummy
    );
    const nearEdgeDrop = this.grounded && this.pos.y - behindFloor.y >= 0.60;

    const heavyKickKnock =
      (hit.strikeType === 'FRONT_PUSH_KICK' ||
        hit.strikeType === 'LEFT_FRONT_PUSH_KICK' ||
        hit.strikeType === 'ROUNDHOUSE_KICK' ||
        hit.strikeType === 'LEFT_ROUNDHOUSE_KICK') &&
      hit.strength >= 6.8;

    const shouldKnockdown =
      this.wasted ||
      wasSitting ||
      wasOnLadder !== null ||
      this.climbTimer > 0 ||
      hit.isAirborneStrike ||
      (nearEdgeDrop && hit.strength >= 2.4) ||
      (isLowSweep && hit.strength >= 4.6) ||
      heavyKickKnock ||
      this.hitBalanceDeficit >= 0.92;

    if (shouldKnockdown) {
      this.hitBalanceDeficit = 0;
      this.hitStaggerTimer = 0;
      const limpStyle = isLowSweep ? 'LOW_TRIP' : 'STANDARD';
      let fallDirX = impNx;
      let fallDirZ = impNz;
      let fallVx = this.vel.x + impNx * (nearEdgeDrop ? 3.0 : 2.2);
      let fallVy = isLowSweep ? 0.65 : nearEdgeDrop ? 1.1 : 0.45;
      let fallVz = this.vel.z + impNz * (nearEdgeDrop ? 3.0 : 2.2);
      if (wasSitting || this.crouching) {
        fallVy = Math.min(fallVy, 0.16);
        fallVx *= 0.72;
        fallVz *= 0.72;
      }

      if (wasOnLadder) {
        // Push victim cleanly outward away from ladder rungs and prevent immediate re-grab
        this.pos.x += wasOnLadder.outX * 0.18;
        this.pos.z += wasOnLadder.outZ * 0.18;
        const outDot = fallDirX * wasOnLadder.outX + fallDirZ * wasOnLadder.outZ;
        if (outDot < 0.25) {
          fallDirX = impNx * 0.45 + wasOnLadder.outX * 0.9;
          fallDirZ = impNz * 0.45 + wasOnLadder.outZ * 0.9;
          const fLen = Math.hypot(fallDirX, fallDirZ) || 1;
          fallDirX /= fLen;
          fallDirZ /= fLen;
        }
        fallVx = fallDirX * Math.max(2.6, Math.hypot(fallVx, fallVz)) + wasOnLadder.outX * 1.4;
        fallVz = fallDirZ * Math.max(2.6, Math.hypot(fallVx, fallVz)) + wasOnLadder.outZ * 1.4;
        fallVy = Math.max(fallVy, 0.85);
      }

      this.ragdollBridge.startFallRagdoll(
        this,
        this.ragdollEngine,
        actorRagdoll,
        actorRig,
        fallDirX,
        fallDirZ,
        fallVx,
        fallVy,
        fallVz,
        true,
        false,
        false,
        limpStyle,
        isLowSweep ? 0.65 : 1.0,
        undefined,
        this.combat
      );
      if (wasOnLadder) {
        this.ladderCooldownTimer = Math.max(this.ladderCooldownTimer, 1.45);
      }
      actorRagdoll.applyStandingImpulse(
        hit.impWorldX,
        hit.impWorldY,
        hit.impWorldZ,
        hit.strength,
        hit.isHigh,
        hit.strikeType,
        hit.hitBodyPart,
        hit.isAirborneStrike
      );
    }

    return { dealtDamage, blocked: false, knockdown: shouldKnockdown };
  }

  public applyExternalImpulseHit(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength: number,
    isHigh: boolean,
    actorRagdoll: ActiveHumanoidRagdoll,
    actorRig: PlayerRig,
    strikeType?: PunchStrikeType,
    hitBodyPart?: HitBodyPart,
    isAirborneStrike = false
  ): boolean {
    if (this.ragdollState.active) {
      actorRagdoll.applyStandingImpulse(
        impWorldX,
        impWorldY,
        impWorldZ,
        strength,
        isHigh,
        strikeType,
        hitBodyPart,
        isAirborneStrike
      );
      if (actorRagdoll.mode === 'GET_UP') {
        actorRagdoll.tryInterruptGetUp(impWorldX, impWorldY, impWorldZ, strength, hitBodyPart);
      }
      return true;
    }
    const len = Math.hypot(impWorldX, impWorldZ) || 1;
    const nx = impWorldX / len;
    const nz = impWorldZ / len;
    const fwdX = Math.sin(this.currentRotation);
    const fwdZ = Math.cos(this.currentRotation);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    this.hitDirLocalX = nx * rightX + nz * rightZ;
    this.hitDirLocalZ = nx * fwdX + nz * fwdZ;
    this.hitReactionStrength = THREE.MathUtils.clamp(strength / 6.0, 0.45, 1.35);
    this.hitReactionHigh = isHigh;
    this.hitReactionSeq++;
    this.hitStaggerTimer = Math.max(this.hitStaggerTimer, 0.28);
    this.hitBalanceDeficit += THREE.MathUtils.clamp(strength / 6.2, 0.35, 1.15);
    this.vel.x += nx * Math.min(4.2, strength * 0.62);
    this.vel.z += nz * Math.min(4.2, strength * 0.62);

    const wasSitting = this.nudgeSeatedActorForHit();
    const wasOnLadder = this.activeLadder;
    const behindFloor = this.physics.getFloorHeightUnder(
      this.pos.x + nx * 0.58,
      this.pos.z + nz * 0.58,
      this.pos.y,
      0.18,
      undefined,
      this.selfDummy
    );
    const nearEdgeDrop = this.grounded && this.pos.y - behindFloor.y >= 0.60;

    if (
      wasSitting ||
      wasOnLadder !== null ||
      this.climbTimer > 0 ||
      (nearEdgeDrop && strength >= 2.2) ||
      this.hitBalanceDeficit >= 0.82 ||
      strength >= 4.2 ||
      isAirborneStrike
    ) {
      this.hitBalanceDeficit = 0;
      this.hitStaggerTimer = 0;
      let fallDirX = nx;
      let fallDirZ = nz;
      let fallVx = this.vel.x + nx * (nearEdgeDrop ? 2.9 : 2.1);
      let fallVy = nearEdgeDrop ? 1.05 : 0.55;
      let fallVz = this.vel.z + nz * (nearEdgeDrop ? 2.9 : 2.1);
      if (wasSitting || this.crouching) {
        fallVy = Math.min(fallVy, 0.16);
        fallVx *= 0.72;
        fallVz *= 0.72;
      }

      if (wasOnLadder) {
        this.pos.x += wasOnLadder.outX * 0.18;
        this.pos.z += wasOnLadder.outZ * 0.18;
        const outDot = fallDirX * wasOnLadder.outX + fallDirZ * wasOnLadder.outZ;
        if (outDot < 0.25) {
          fallDirX = nx * 0.45 + wasOnLadder.outX * 0.9;
          fallDirZ = nz * 0.45 + wasOnLadder.outZ * 0.9;
          const fLen = Math.hypot(fallDirX, fallDirZ) || 1;
          fallDirX /= fLen;
          fallDirZ /= fLen;
        }
        fallVx = fallDirX * 2.6 + wasOnLadder.outX * 1.4;
        fallVz = fallDirZ * 2.6 + wasOnLadder.outZ * 1.4;
        fallVy = Math.max(fallVy, 0.85);
      }

      this.ragdollBridge.startFallRagdoll(
        this,
        this.ragdollEngine,
        actorRagdoll,
        actorRig,
        fallDirX,
        fallDirZ,
        fallVx,
        fallVy,
        fallVz,
        true,
        false,
        false,
        'STANDARD',
        1.0,
        undefined,
        this.combat
      );
      if (wasOnLadder) {
        this.ladderCooldownTimer = Math.max(this.ladderCooldownTimer, 1.45);
      }
      actorRagdoll.applyStandingImpulse(
        impWorldX,
        impWorldY,
        impWorldZ,
        strength,
        isHigh,
        strikeType,
        hitBodyPart,
        isAirborneStrike
      );
      return true;
    }
    return false;
  }

  public step(dt: number, nowSec: number, ctx: MovementStepContext): void {
    const timeStep = dt * 50.0;
    this.selfDummy = ctx.selfDummy ?? this.selfDummy;
    this.prevRotation = this.currentRotation;
    if (this.ladderCooldownTimer > 0) {
      this.ladderCooldownTimer = Math.max(0, this.ladderCooldownTimer - dt);
    }
    if (this.hitStaggerTimer > 0) {
      this.hitStaggerTimer = Math.max(0, this.hitStaggerTimer - dt);
    }
    if (this.hitBalanceDeficit > 0) {
      this.hitBalanceDeficit = Math.max(0, this.hitBalanceDeficit - dt * 0.42);
    }
    if (this.recentDamageTimer > 0) {
      this.recentDamageTimer = Math.max(0, this.recentDamageTimer - dt);
      if (this.recentDamageTimer === 0) {
        this.recentDamage = 0;
      }
    }
    if (this.exhaustedTimer > 0) {
      this.exhaustedTimer = Math.max(0, this.exhaustedTimer - dt);
    }
    if (this.doorBargeTimer > 0) {
      this.doorBargeTimer = Math.max(0, this.doorBargeTimer - dt);
    }
    if (this.doorBargeCooldown > 0) {
      this.doorBargeCooldown = Math.max(0, this.doorBargeCooldown - dt);
    }
    if (this.crouchChordTimer > 0) {
      this.crouchChordTimer = Math.max(0, this.crouchChordTimer - dt);
    }
    if (this.kickChordTimer > 0) {
      this.kickChordTimer = Math.max(0, this.kickChordTimer - dt);
    }
    this.combat.tickTimers(dt);

    // 00. Process queued manual ragdoll (KeyG) cleanly on step boundary so Space+G never desyncs or sky-launches
    if (this.manualRagdollQueued) {
      this.manualRagdollQueued = false;
      if (!this.wasted && !this.activeLadder && this.climbTimer <= 0) {
        this.jumpQueued = false;
        this.spaceMountQueued = false;
        this.jumpLaunchPending = false;
        this.jumpLaunchTimer = 0;

        if (!this.ragdollState.active) {
          ctx.playerRig.joints.root.position.set(this.pos.x, this.pos.y, this.pos.z);
          ctx.playerRig.joints.root.rotation.y = this.currentRotation;
          this.ragdollBridge.triggerManualRagdoll(
            this,
            this.ragdollEngine,
            this.combat,
            ctx.playerRagdoll,
            ctx.playerRig
          );
          return;
        } else if (ctx.playerRagdoll.mode === 'GET_UP') {
          this.ragdollBridge.clearTransientActions(this, this.combat);
          ctx.playerRagdoll.interruptGetUp(
            Math.sin(this.currentRotation) * 2.4,
            -0.8,
            Math.cos(this.currentRotation) * 2.4,
            4.2
          );
          this.ragdollState.onGround = false;
        }
      }
    }

    // 0. Wasted check & Heavy GTA-Style 11-Segment Articulated Rigid-Body Ragdoll & Floor Get-Up
    if (
      this.ragdollBridge.stepWastedAndActiveRagdoll(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        dt,
        ctx
      )
    ) {
      if (this.ragdollState.active && !this.wasted && !this.handsTied) {
        this.ladder.tryAutoGrabLadderFromRagdoll(
          this,
          this.physics,
          this.ragdollEngine,
          ctx.playerRagdoll,
          ctx.settings,
          ctx.onCameraImpactVel,
          ctx.resetAnimRuntime,
          this.combat
        );
      }
      return;
    }

    // 0a. Rotating Ragdoll Sweeper Machine Impact Check
    if (
      this.ragdollBridge.checkSweeperImpact(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        ctx
      )
    ) {
      return;
    }

    // 0b. Active Precision Ladder Climbing (smooth mount + climb + smooth deck step-off)
    if (this.ladder.stepActiveLadder(this, this.combat, dt, ctx)) {
      return;
    }

    // 0c. Active Bench Sitting
    const activeBenchSeat = this.getSittingSeat();
    if (this.sittingBenchId !== null && !activeBenchSeat) {
      this.releaseBenchSeat(false);
    } else if (activeBenchSeat) {
      const { bench, seat } = activeBenchSeat;
      const isPlayer = !this.selfDummy || this.selfDummy.id === 'player_cj';
      const hasMoveInput =
        Math.abs(ctx.intent.moveX) > 0.14 || Math.abs(ctx.intent.moveZ) > 0.14;
      const shouldStand =
        this.wasted ||
        this.jumpQueued ||
        (isPlayer && (this.crouchWanted || this.spaceMountQueued)) ||
        this.hitStaggerTimer > 0 ||
        this.combat.punchTimer > 0 ||
        hasMoveInput;
      if (shouldStand) {
        this.jumpQueued = false;
        this.spaceMountQueued = false;
        this.crouchWanted = false;
        this.crouching = false;
        this.releaseBenchSeat(true);
      } else {
        this.pos.set(seat.worldX, bench.baseY, seat.worldZ);
        if (this.selfDummy) {
          this.selfDummy.x = seat.worldX;
          this.selfDummy.z = seat.worldZ;
          this.selfDummy.baseY = bench.baseY;
        }
        this.vel.set(0, 0, 0);
        this.grounded = true;
        this.crouchWanted = false;
        this.crouching = false;
        this.currentSurface = 'concrete';
        this.moveBlendRatio = 0;
        this.sprintMeter = 0;
        this.lastResolvedSpeed = 0;
        this.airborneTime = 0;
        this.jumpedIntoAir = false;
        this.visualStepOffsetY = 0;
        const yawDelta = Math.atan2(
          Math.sin(bench.facingYaw - this.currentRotation),
          Math.cos(bench.facingYaw - this.currentRotation)
        );
        this.currentRotation = THREE.MathUtils.damp(
          this.currentRotation,
          this.currentRotation + yawDelta,
          14,
          dt
        );
        this.aimingRotation = this.currentRotation;
        const lookDiff = Math.atan2(
          Math.sin(ctx.intent.aimYaw - this.currentRotation),
          Math.cos(ctx.intent.aimYaw - this.currentRotation)
        );
        ctx.animRuntime.headLookYaw = THREE.MathUtils.damp(
          ctx.animRuntime.headLookYaw,
          THREE.MathUtils.clamp(lookDiff, -1.05, 1.05),
          10,
          dt
        );
        ctx.animRuntime.headLookPitch = THREE.MathUtils.damp(
          ctx.animRuntime.headLookPitch,
          THREE.MathUtils.clamp(ctx.intent.aimPitch, -0.55, 0.55),
          10,
          dt
        );
        const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
        this.staminaSprint.stepSprintAndStamina(this, this.combat, {
          hasMoveInput: false,
          blockedAgainstWall: false,
          movingBackward: false,
          staminaDrainMult: phys.staminaDrainMult,
          infiniteStamina: ctx.settings.infiniteStamina,
          timeStep,
          dt,
        });
        this.state = 'IDLE';
        return;
      }
    }

    // 1. Directional input & wall-slide contact
    const dir = this.locomotion.resolveDirectionalInput(this, ctx.intent);
    const rollDirX = this.landHardTimer > 0 ? this.landRollDirX : Math.sin(this.currentRotation);
    const rollDirZ = this.landHardTimer > 0 ? this.landRollDirZ : Math.cos(this.currentRotation);
    const preStrikeCommitted =
      this.combat.punchTimer > 0 && this.combat.getPunchProgress() < 0.78;
    const preLungeSpeed = preStrikeCommitted
      ? Math.hypot(this.combat.punchLungeVelX, this.combat.punchLungeVelZ)
      : 0;
    let wallQueryDir = dir;
    if (this.landHardTimer > 0 || preStrikeCommitted || (this.landStepTimer > 0 && !dir.hasMoveInput)) {
      const wq = this.wallQueryDirTmp;
      wq.inputX = dir.inputX;
      wq.inputZ = dir.inputZ;
      wq.movingBackward = dir.movingBackward;
      wq.normFwd = dir.normFwd;
      wq.normSide = dir.normSide;
      if (this.landHardTimer > 0) {
        wq.hasMoveInput = true;
        wq.desiredDirX = rollDirX;
        wq.desiredDirZ = rollDirZ;
      } else if (preStrikeCommitted) {
        wq.hasMoveInput = preLungeSpeed > 0.05;
        wq.desiredDirX =
          preLungeSpeed > 0.05
            ? this.combat.punchLungeVelX / preLungeSpeed
            : Math.sin(this.currentRotation);
        wq.desiredDirZ =
          preLungeSpeed > 0.05
            ? this.combat.punchLungeVelZ / preLungeSpeed
            : Math.cos(this.currentRotation);
      } else {
        wq.hasMoveInput = true;
        wq.desiredDirX = this.landStepDirX;
        wq.desiredDirZ = this.landStepDirZ;
      }
      wallQueryDir = wq;
    }
    const wall = this.locomotion.resolveWallContact(this, this.physics, wallQueryDir);
    const {
      desiredDirX,
      desiredDirZ,
      blockedAgainstWall,
      wallContact,
      wallBlockNx,
      wallBlockNz,
      wallBlockMaxBoxY,
      wallBlockMinBoxY,
    } = wall;

    // 1b. Active High-Speed Wall Slam Stagger & Rebound
    if (this.locomotion.stepWallSlamState(this, this.physics, this.combat, dt, ctx.animRuntime)) {
      return;
    }

    // 2. Continuous C1-Smooth Climb / Vault / Step-Over Spline (zero start/mid/end snap)
    if (
      this.climb.stepActiveClimb(
        this,
        this.combat,
        dir.hasMoveInput,
        desiredDirX,
        desiredDirZ,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 3. Two-stage Jump Launch Delay
    if (
      this.locomotion.stepJumpLaunchDelay(
        this,
        this.physics,
        this.combat,
        dir.hasMoveInput,
        desiredDirX,
        desiredDirZ,
        dir.movingBackward,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 3a. Immediate early-air Jump+C chord conversion into full forward dive
    if (!this.grounded && this.jumpDiveChordQueued) {
      this.jumpDiveChordQueued = false;
      const chordDiveYaw = dir.hasMoveInput
        ? Math.atan2(desiredDirX, desiredDirZ)
        : this.currentRotation;
      if (
        this.jumpedIntoAir &&
        this.airborneTime < 0.16 &&
        this.vel.y > 1.5 &&
        !dir.movingBackward &&
        !this.combat.attackModeActive &&
        this.climbTimer <= 0 &&
        !this.activeLadder &&
        (ctx.settings.infiniteStamina || this.exhaustedTimer <= 0) &&
        this.physics.hasOverheadClearance(
          this.pos.x,
          this.pos.y,
          this.pos.z,
          PHYSICS_CONSTANTS.STAND_HEIGHT
        ) &&
        !this.physics.isDiveBlockedAhead(this.pos, chordDiveYaw)
      ) {
        this.locomotion.executeRollJumpLaunch(
          this,
          this.physics,
          desiredDirX,
          desiredDirZ,
          ctx.settings,
          JUMP_STAMINA_COST
        );
      } else {
        this.rollJumpQueued = false;
      }
    }

    // 3b. GTA-Style Grounded Attack Mode & Boxing Punch Stepping (delegated to CombatEngine)
    const combatCtx = this.createCombatContext({
      intent: ctx.intent,
      muscle: ctx.settings.muscle,
      infiniteStamina: ctx.settings.infiniteStamina,
      playerRig: ctx.playerRig,
      selfDummy: this.selfDummy,
      onSpawnImpactFx: ctx.onSpawnImpactFx,
      onCameraImpactVel: ctx.onCameraImpactVel,
    });
    this.combat.step(combatCtx, dt);

    if (!this.grounded && this.combat.punchTimer > 0 && isLegStrikeType(this.combat.punchType)) {
      if (!this.airKickBoostUsed) {
        this.airKickBoostUsed = true;
        if (this.vel.y > -3.2 && this.vel.y < 3.8) {
          this.vel.y = Math.min(4.2, this.vel.y + 1.05);
        }
        const fX = Math.sin(this.currentRotation);
        const fZ = Math.cos(this.currentRotation);
        const fSpd = this.vel.x * fX + this.vel.z * fZ;
        if (fSpd < 2.6) {
          const add = Math.min(1.5, 2.6 - fSpd);
          this.vel.x += fX * add;
          this.vel.z += fZ * add;
        }
      }
    }

    // 4. Crouch Clearance Enforcement
    this.locomotion.enforceCrouchClearance(this, this.physics);

    // 5. Sprint Meter, Stamina & San Andreas Physique Speed Scaling
    const preImpactSprintMeter = this.sprintMeter;
    const preImpactSpeed = Math.max(this.lastResolvedSpeed, Math.hypot(this.vel.x, this.vel.z));
    const isWallOverheadBeam =
      wallBlockMinBoxY >= this.pos.y + 0.92 &&
      wallBlockMinBoxY <= this.pos.y + 1.79 &&
      wallBlockMaxBoxY - wallBlockMinBoxY <= 0.75;
    const isTallSolidWall =
      preImpactSprintMeter > 5.0 &&
      preImpactSpeed >= 2.75 &&
      wallBlockMaxBoxY >= this.pos.y + 1.62 &&
      wallBlockMinBoxY <= this.pos.y + 1.48;

    if (
      blockedAgainstWall &&
      this.grounded &&
      !this.crouching &&
      !dir.movingBackward &&
      !this.jumpQueued &&
      !this.jumpLaunchPending &&
      ((isWallOverheadBeam && preImpactSpeed >= 2.05) || isTallSolidWall)
    ) {
      this.ragdollBridge.triggerWallSlam(
        this,
        this.ragdollEngine,
        wallBlockNx,
        wallBlockNz,
        preImpactSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted,
        isWallOverheadBeam ? 'UPPER_BONK' : 'WALL_SLAM',
        this.vel.x,
        this.vel.z,
        this.combat
      );
      return;
    }

    const phys = getPhysiqueModifiers(ctx.settings.muscle, ctx.settings.fat);
    const fatSpeedMult = phys.moveSpeedMult;
    const staminaDrainMult = phys.staminaDrainMult;

    if (this.landHardTimer > 0) {
      this.landHardTimer = Math.max(0, this.landHardTimer - dt);
      if (this.landHardTimer === 0) {
        this.landRollKind = null;
        if (
          !this.physics.hasOverheadClearance(
            this.pos.x,
            this.pos.y,
            this.pos.z,
            PHYSICS_CONSTANTS.STAND_HEIGHT
          )
        ) {
          this.crouching = true;
        }
      }
    }
    if (this.landingImpact > 0) {
      this.landingImpact = Math.max(0, this.landingImpact - dt * 2.6);
      if (this.landingImpact === 0) this.landingImpactSide = 0;
    }
    if (this.landStepTimer > 0) {
      this.landStepTimer = Math.max(0, this.landStepTimer - dt);
      const opposingSteer =
        dir.hasMoveInput &&
        dir.desiredDirX * this.landStepDirX + dir.desiredDirZ * this.landStepDirZ < -0.25;
      if (
        !this.grounded ||
        this.landHardTimer > 0 ||
        this.crouching ||
        this.crouchWanted ||
        this.combat.attackModeActive ||
        this.combat.punchTimer > 0 ||
        this.climbTimer > 0 ||
        Boolean(this.activeLadder) ||
        this.wallSlamTimer > 0 ||
        blockedAgainstWall ||
        opposingSteer
      ) {
        this.landStepTimer = 0;
      }
    }

    const strikeCommitted =
      this.combat.punchTimer > 0 && this.combat.getPunchProgress() < 0.78;

    const sp = this.sprintStepParamsTmp;
    sp.hasMoveInput = strikeCommitted ? false : dir.hasMoveInput;
    sp.blockedAgainstWall = blockedAgainstWall;
    sp.movingBackward = strikeCommitted ? false : dir.movingBackward;
    sp.staminaDrainMult = staminaDrainMult;
    sp.infiniteStamina = ctx.settings.infiniteStamina;
    sp.timeStep = timeStep;
    sp.dt = dt;
    const isSprintingActive = this.staminaSprint.stepSprintAndStamina(this, this.combat, sp);

    this.sprintRollQueued = false;

    // 6. Space-to-Mount Ladder / Jump / Climb / Combat Roll Trigger
    if (
      this.spaceMountQueued &&
      !this.handsTied &&
      !this.carryActionLock &&
      (this.carryPhase === 'NONE' || this.carryPhase === 'CARRY') &&
      this.landHardTimer <= 0 &&
      !this.combat.attackModeActive
    ) {
      this.spaceMountQueued = false;
      const mounted = this.ladder.tryMountLadderWithSpace(
        this,
        this.physics,
        ctx.settings,
        ctx.onCameraImpactVel
      );
      if (mounted) {
        this.jumpQueued = false;
        this.jumpDiveChordQueued = false;
        this.state = 'LADDER_CLIMB';
        return;
      }
    } else {
      this.spaceMountQueued = false;
    }

    if (this.jumpQueued) {
      this.jumpQueued = false;
      const rollProgCur =
        this.landHardTimer > 0
          ? 1 - this.landHardTimer / Math.max(0.01, this.landHardDuration)
          : 1;
      const isIncipientChordRoll =
        this.crouchChordTimer > 0 &&
        this.landRollKind === 'PARKOUR' &&
        this.landHardTimer > 0 &&
        rollProgCur < 0.24;
      const canExitRollJump =
        this.landHardTimer <= 0 || rollProgCur >= 0.80 || isIncipientChordRoll;

      if (
        this.grounded &&
        !this.carryingBody &&
        !this.carryActionLock &&
        this.carryPhase === 'NONE' &&
        canExitRollJump
      ) {
        const canActionStamina = ctx.settings.infiniteStamina || this.exhaustedTimer <= 0;
        const hasStandClearance = this.physics.hasOverheadClearance(
          this.pos.x,
          this.pos.y,
          this.pos.z,
          PHYSICS_CONSTANTS.STAND_HEIGHT
        );
        const chordDive = this.jumpDiveChordQueued || this.crouchChordTimer > 0;
        const diveYaw = dir.hasMoveInput
          ? Math.atan2(desiredDirX, desiredDirZ)
          : this.currentRotation;
        const diveBlocked = this.physics.isDiveBlockedAhead(this.pos, diveYaw);

        if (this.combat.attackModeActive && canActionStamina) {
          this.jumpDiveChordQueued = false;
          this.crouchChordTimer = 0;
          this.locomotion.triggerCombatRoll(
            this,
            dir,
            this.combat,
            this.physics,
            ctx.settings,
            ctx.intent.aimYaw,
            ctx
          );
        } else if (
          !dir.movingBackward &&
          ((this.crouching && dir.hasMoveInput) || chordDive) &&
          canActionStamina &&
          hasStandClearance &&
          !diveBlocked
        ) {
          this.locomotion.executeRollJumpLaunch(
            this,
            this.physics,
            desiredDirX,
            desiredDirZ,
            ctx.settings
          );
        } else {
          this.jumpDiveChordQueued = false;
          this.rollJumpQueued = false;
          if (this.landHardTimer > 0) {
            this.landHardTimer = 0;
            this.landRollKind = null;
          }
          if (this.crouching && hasStandClearance) {
            this.crouching = false;
            this.crouchWanted = false;
          }
          const canJumpStamina =
            canActionStamina ||
            (!this.handsTied &&
              Boolean(this.climb.tryFindClimbableLedge(this, this.physics, false, ctx.settings)));
          if (!this.crouching && canJumpStamina) {
            const cycle = ((ctx.animRuntime.gaitPhase / (Math.PI * 2)) % 1 + 1) % 1;
            ctx.animRuntime.jumpLaunchFoot = (cycle + 0.367) % 1 >= 0.5 ? 1 : 0;
            this.landStepTimer = 0;
            this.jumpLaunchPending = true;
            this.jumpLaunchTimer = this.airKickChordQueued ? 0.025 : 0.065;
            return;
          }
        }
      }
    }

    // Airborne ladder auto-grab (triggers before mid-air ledge climb when eligible)
    if (
      !this.grounded &&
      !this.handsTied &&
      !this.carryActionLock &&
      (this.carryPhase === 'NONE' || this.carryPhase === 'CARRY') &&
      this.ladder.tryAutoGrabLadderInAir(
        this,
        this.physics,
        ctx.settings,
        ctx.onCameraImpactVel
      )
    ) {
      this.jumpQueued = false;
      this.state = 'LADDER_CLIMB';
      return;
    }

    // Mid-air jumped ledge catch vs ragdoll impact arbitration
    let climbRejectedForRagdoll = false;
    if (
      !this.grounded &&
      !this.handsTied &&
      !this.carryingBody &&
      !this.carryActionLock &&
      this.carryPhase === 'NONE' &&
      this.vel.y > -7.2 &&
      this.vel.y < 7.2
    ) {
      const climbEval = this.climb.evaluateAirClimbOrRagdoll(this, this.physics, ctx.settings);
      if (climbEval.plan && dir.hasMoveInput && climbEval.plan.ledgeTopY - this.pos.y <= 1.85) {
        this.climb.startClimb(this, climbEval.plan, ctx.animRuntime);
        return;
      }
      climbRejectedForRagdoll = climbEval.ragdollPreferred;
    }

    // 7. Move Blend Ratio & Speed
    if (!this.moveBlendParamsTmp) {
      this.moveBlendParamsTmp = {
        walkHeld: ctx.intent.walkHeld,
        hasMoveInput: dir.hasMoveInput,
        blockedAgainstWall,
        movingBackward: dir.movingBackward,
        isSprintingActive,
        normFwd: dir.normFwd,
        normSide: dir.normSide,
        fatSpeedMult,
        dt,
      };
    } else {
      this.moveBlendParamsTmp.walkHeld = ctx.intent.walkHeld;
      this.moveBlendParamsTmp.hasMoveInput = dir.hasMoveInput;
      this.moveBlendParamsTmp.blockedAgainstWall = blockedAgainstWall;
      this.moveBlendParamsTmp.movingBackward = dir.movingBackward;
      this.moveBlendParamsTmp.isSprintingActive = isSprintingActive;
      this.moveBlendParamsTmp.normFwd = dir.normFwd;
      this.moveBlendParamsTmp.normSide = dir.normSide;
      this.moveBlendParamsTmp.fatSpeedMult = fatSpeedMult;
      this.moveBlendParamsTmp.dt = dt;
    }
    const targetSpeedBase = this.locomotion.computeMoveBlendAndTargetSpeed(
      this,
      this.combat,
      this.moveBlendParamsTmp
    );

    // 8. Movement Rotation + Idle Freelook
    const currentHorizSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (!this.rotSkidParamsTmp) {
      this.rotSkidParamsTmp = {
        hasMoveInput: dir.hasMoveInput,
        blockedAgainstWall,
        movingBackward: dir.movingBackward,
        desiredDirX,
        desiredDirZ,
        currentHorizSpeed,
        targetSpeed: targetSpeedBase,
        camYaw: ctx.intent.aimYaw,
        dt,
        animRuntime: ctx.animRuntime,
      };
    } else {
      this.rotSkidParamsTmp.hasMoveInput = dir.hasMoveInput;
      this.rotSkidParamsTmp.blockedAgainstWall = blockedAgainstWall;
      this.rotSkidParamsTmp.movingBackward = dir.movingBackward;
      this.rotSkidParamsTmp.desiredDirX = desiredDirX;
      this.rotSkidParamsTmp.desiredDirZ = desiredDirZ;
      this.rotSkidParamsTmp.currentHorizSpeed = currentHorizSpeed;
      this.rotSkidParamsTmp.targetSpeed = targetSpeedBase;
      this.rotSkidParamsTmp.camYaw = ctx.intent.aimYaw;
      this.rotSkidParamsTmp.dt = dt;
      this.rotSkidParamsTmp.animRuntime = ctx.animRuntime;
    }
    const targetSpeed = this.locomotion.updateRotationAndSkid(
      this,
      this.combat,
      this.rotSkidParamsTmp
    );

    // 9. Horizontal Velocity Integration
    const rollActive = this.landHardTimer > 0;
    const rollProg = rollActive
      ? THREE.MathUtils.clamp(1 - this.landHardTimer / Math.max(0.01, this.landHardDuration), 0, 1)
      : 0;
    const isCombatRoll = rollActive && this.landRollKind !== null && this.landRollKind !== 'PARKOUR';
    const steerRollExit =
      rollActive && !isCombatRoll && rollProg >= 0.78 && dir.hasMoveInput && !dir.movingBackward;
    const moveDirX = rollActive
      ? steerRollExit
        ? dir.desiredDirX
        : this.landRollDirX
      : desiredDirX;
    const moveDirZ = rollActive
      ? steerRollExit
        ? dir.desiredDirZ
        : this.landRollDirZ
      : desiredDirZ;
    const airKickActive =
      !this.grounded &&
      this.combat.punchTimer > 0 &&
      isLegStrikeType(this.combat.punchType);
    const landStepActive = this.landStepTimer > 0 && this.grounded && !rollActive;
    const landStepPassive = landStepActive && !dir.hasMoveInput;
    const throwStepActive = this.carryPhase === 'THROW' && this.grounded && !rollActive && !blockedAgainstWall;
    const throwStepLunge = throwStepActive && this.carryActionProgress < 0.56;
    const throwStepFollow = throwStepActive && !throwStepLunge;
    const integDirX = throwStepActive
      ? Math.sin(this.currentRotation)
      : landStepPassive
      ? this.landStepDirX
      : moveDirX;
    const integDirZ = throwStepActive
      ? Math.cos(this.currentRotation)
      : landStepPassive
      ? this.landStepDirZ
      : moveDirZ;

    const hv = this.horizVelParamsTmp;
    hv.grounded = this.grounded;
    hv.blockedAgainstWall = blockedAgainstWall;
    hv.hasMoveInput = strikeCommitted
      ? false
      : dir.hasMoveInput || rollActive || landStepActive || throwStepLunge;
    hv.decelerating = landStepPassive || throwStepFollow;
    hv.strikeCommitted = strikeCommitted;
    hv.hitStaggerActive = this.hitStaggerTimer > 0;
    hv.desiredDirX = integDirX;
    hv.desiredDirZ = integDirZ;
    hv.targetSpeed = targetSpeed;
    hv.currentHorizSpeed = currentHorizSpeed;
    hv.punchLungeVelX = this.combat.punchLungeVelX;
    hv.punchLungeVelZ = this.combat.punchLungeVelZ;
    this.physics.integrateHorizontalVelocity(this.vel, hv, dt);

    // 10. Gravity, Sub-stepped Vertical Floor Sweep (before horizontal resolve!), Step-Down & Heavy Floor Impact
    const wasGrounded = this.grounded;
    const cs = this.charSweepParamsTmp;
    cs.wasGrounded = wasGrounded;
    cs.crouching = this.crouching;
    cs.rollActive = rollActive;
    cs.rollJumpActive = this.rollJumpQueued;
    cs.jumpLaunchPending = this.jumpLaunchPending;
    cs.currentRotation = this.currentRotation;
    cs.activeLadder = Boolean(this.activeLadder);
    cs.climbActive = this.climbTimer > 0;
    cs.ragdollActive = this.ragdollState.active;
    cs.wallSlamActive = this.wallSlamTimer > 0;
    cs.doorBargeCooldown = this.doorBargeCooldown;
    cs.sprintMeter = this.sprintMeter;
    cs.preImpactSprintMeter = preImpactSprintMeter;
    cs.jumpedIntoAir = this.jumpedIntoAir;
    cs.airborneTime = this.airborneTime;
    cs.climbRejectedForRagdoll = climbRejectedForRagdoll;
    cs.airKickActive = airKickActive;
    cs.excludeDummy = this.selfDummy;
    const sweep = this.physics.stepCharacterBody(this.pos, this.vel, cs, dt);

    if (sweep.doorBargeEvent) {
      this.doorInteraction.applyDoorBargeEvent(this, sweep.doorBargeEvent, ctx);
    }

    if (sweep.wallSlamHit) {
      this.ragdollBridge.triggerWallSlam(
        this,
        this.ragdollEngine,
        sweep.wallSlamHit.nx,
        sweep.wallSlamHit.nz,
        sweep.wallSlamHit.inwardSpeed,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted,
        sweep.wallSlamHit.kind ?? 'WALL_SLAM',
        this.vel.x,
        this.vel.z,
        this.combat
      );
      return;
    }

    if (sweep.airBangHit) {
      this.ragdollBridge.triggerJumpBang(
        this,
        this.ragdollEngine,
        sweep.airBangHit,
        ctx.playerRagdoll,
        ctx.playerRig,
        ctx.animRuntime,
        ctx.onCameraImpactVel,
        ctx.onSpawnImpactFx,
        ctx.settings,
        ctx.onWasted,
        this.combat
      );
      return;
    }

    // Cancel dive pose immediately if a crate/wall/stair riser stopped horizontal dive momentum
    if (this.rollJumpQueued && !sweep.supported) {
      const airHorizVel = Math.hypot(this.vel.x, this.vel.z);
      const diveForwardVel =
        this.vel.x * Math.sin(this.currentRotation) + this.vel.z * Math.cos(this.currentRotation);
      const airDisplacedHoriz =
        Math.hypot(this.pos.x - sweep.preStepX, this.pos.z - sweep.preStepZ) /
        Math.max(0.004, dt);
      if (
        airHorizVel < 1.35 ||
        diveForwardVel < 2.0 ||
        (this.airborneTime < 0.22 && airDisplacedHoriz < 1.35)
      ) {
        this.rollJumpQueued = false;
        this.jumpDiveChordQueued = false;
      }
    }

    if (
      this.locomotion.handleSweepSupportAndLanding(
        this,
        this.physics,
        this.ragdollEngine,
        this.combat,
        sweep,
        wasGrounded,
        dt,
        ctx
      )
    ) {
      return;
    }

    // 12 & 13. Head Look IK + Movement State Resolution
    if (!this.headStateParamsTmp) {
      this.headStateParamsTmp = {
        preStepX: sweep.preStepX,
        preStepZ: sweep.preStepZ,
        hasMoveInput: dir.hasMoveInput,
        blockedAgainstWall,
        wallContact,
        movingBackward: dir.movingBackward,
        isSprintingActive,
        dt,
        nowSec,
        ctx,
      };
    } else {
      this.headStateParamsTmp.preStepX = sweep.preStepX;
      this.headStateParamsTmp.preStepZ = sweep.preStepZ;
      this.headStateParamsTmp.hasMoveInput = dir.hasMoveInput;
      this.headStateParamsTmp.blockedAgainstWall = blockedAgainstWall;
      this.headStateParamsTmp.wallContact = wallContact;
      this.headStateParamsTmp.movingBackward = dir.movingBackward;
      this.headStateParamsTmp.isSprintingActive = isSprintingActive;
      this.headStateParamsTmp.dt = dt;
      this.headStateParamsTmp.nowSec = nowSec;
      this.headStateParamsTmp.ctx = ctx;
    }
    this.locomotion.updateHeadLookAndResolveState(
      this,
      this.physics,
      this.ragdollEngine,
      this.combat,
      this.headStateParamsTmp
    );
  }
}
