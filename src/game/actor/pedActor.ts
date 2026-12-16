import * as THREE from 'three';
import {
  AnimPoseInput,
  AnimRuntimeState,
  createAnimRuntime,
  updatePlayerAnimation,
} from '../animation';
import { CombatContext, CombatEngine } from '../combat';
import { resetPlayerJointsToRest } from '../locomotion/animBaker';
import { MAX_STAMINA, MovementEngine, MovementStepContext } from '../movement';
import { PHYSICS_CONSTANTS, PhysicsEngine } from '../physics';
import { createPlayerRig, PlayerRig, PlayerRigStyleOptions } from '../playerModel';
import { ActiveHumanoidRagdoll, RagdollEngine, RecoveryIkState } from '../ragdoll';
import {
  GameLanguage,
  getGameLanguage,
  translateActorTitle,
  translateHitPartTag,
  translateHudActionTag,
  translateOverheadWord,
  translateSpokenLine,
} from '../i18n';
import { ProceduralTextureSet } from '../textures';
import {
  ChatBubbleTone,
  ControllerSettings,
  FightingDummy,
  GestureType,
  HitBodyPart,
  HitBodyPartPoints,
  MovementState,
  NpcPersonality,
  StrikeHitPayload,
  StrikeHitResult,
} from '../types';
import {
  CharacterControlIntent,
  createDefaultControlIntent,
  getCombatSkillTier,
  NpcCombatSkillTier,
  NpcMood,
  NpcTemperament,
  PedRole,
} from './types';

const { STEP_UP_MAX_GROUNDED, STEP_UP_MAX_AIR } = PHYSICS_CONSTANTS;

export interface PedActorConfig {
  id: string;
  title: string;
  role: PedRole;
  groupId?: string;
  temperament?: NpcTemperament;
  personality?: NpcPersonality;
  bravery?: number;
  playerAffinity?: number;
  combatSkill?: number;
  combatSkillRange?: [number, number];
  spawnPos: THREE.Vector3;
  spawnYaw: number;
  style?: PlayerRigStyleOptions;
  muscle: number;
  fat: number;
  muscleRange?: [number, number];
  fatRange?: [number, number];
  showOverheadHud: boolean;
  infiniteHealth?: boolean;
  infiniteStamina?: boolean;
  outgoingDamageMult?: number;
  outgoingBalanceMult?: number;
  controlScheme?: ControllerSettings['controlScheme'];
  language?: ControllerSettings['language'];
  autoCenterCamera?: boolean;
  cameraDistance?: number;
  textures: ProceduralTextureSet;
  physics: PhysicsEngine;
  ragdollEngine: RagdollEngine;
  scene: THREE.Scene;
  onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void;
  onCameraImpactVel: (delta: number) => void;
  onWasted?: () => void;
  onStrikeReceived?: (
    victim: PedActor,
    attackerDummy: FightingDummy | undefined,
    knockdown: boolean,
    wastedNow: boolean,
    blocked?: boolean
  ) => void;
  onImpulseReceived?: (
    victim: PedActor,
    strength: number,
    knockdown: boolean
  ) => void;
  onTriggerAirKick?: () => void;
}

/**
 * Shared humanoid actor encapsulating Player and NPCs on the exact same
 * MovementEngine, CombatEngine, ActiveHumanoidRagdoll, IK, and Animation pipeline.
 */
export class PedActor {
  public readonly id: string;
  public readonly title: string;
  public readonly role: PedRole;
  public readonly groupId: string;
  public readonly temperament: NpcTemperament;
  public readonly personality: NpcPersonality;
  public readonly bravery: number;
  public readonly playerAffinity: number;
  public combatSkill = 0.5;
  public combatSkillTier: NpcCombatSkillTier = 'SCRAPPER';
  public readonly showOverheadHud: boolean;

  private readonly explicitCombatSkill?: number;
  private readonly combatSkillRange: [number, number];
  private readonly baseOutgoingDamageMult: number;
  private readonly baseOutgoingBalanceMult: number;

  public readonly rig: PlayerRig;
  public readonly combat: CombatEngine;
  public readonly movement: MovementEngine;
  public readonly ragdoll: ActiveHumanoidRagdoll;
  public readonly dummy: FightingDummy;
  public readonly intent: CharacterControlIntent = createDefaultControlIntent();
  public settings: ControllerSettings;
  public animRuntime: AnimRuntimeState = createAnimRuntime();

  public readonly spawnPos = new THREE.Vector3();
  public readonly spawnYaw: number;

  public damageReceivedSeq = 0;
  public impulseReceivedSeq = 0;
  public lastKnockdownSeq = 0;
  public lastHitTimestamp = -999;
  public lastHitByPlayerTime = -999;
  public lastKnockdownTimestamp = -999;
  public lastImpulseKnocked = false;
  public lastImpulseStrength = 0;
  public lastImpulseDirX = 0;
  public lastImpulseDirZ = 0;
  public lastAttackerDummyId: string | null = null;
  public timesKnockedOut = 0;
  public postKoPeaceTimer = 0;
  public aiMood: NpcMood = 'CALM';
  public aiStatusLabel = '';
  public aiTargetActorId: string | null = null;

  public dialogueIrritation = 0;
  public dialogueFear = 0;
  public dialogueRapport = 0;
  public dialogueGreetCount = 0;
  public dialogueAntagonizeCount = 0;
  public dialogueThreatenCount = 0;
  public dialogueDefuseCount = 0;
  public dialogueCooldown = 0;
  public socialFocusTimer = 0;
  public socialFocusTargetId: string | null = null;
  public socialFocusPassiveOnly = false;
  public defusedAfterFightUntil = -999;
  public truceWatchTimer = 0;
  public postFightDefusesUsed = 0;
  public betrayedTruceUntil = -999;
  public obeyTimer = 0;
  public obeyingPlayer = false;
  public obeyOrder: 'NONE' | 'STAND' | 'FOLLOW' | 'SIT' | 'HANDS_UP' = 'NONE';
  public obeyMoveMode: 'NONE' | 'STAND' | 'FOLLOW' | 'SIT' = 'NONE';
  public obeyHandsUp = false;
  public handsTied = false;
  public obeyUnderThreat = false;
  public unwatchedCaptiveTimer = 0;
  public unwatchedEscapeThreshold = 3.2;
  public sittingBenchId: string | null = null;
  public sittingSeatIdx = -1;
  public carriedByActorId: string | null = null;
  private readonly muscleRange?: [number, number];
  private readonly fatRange?: [number, number];
  public ambientChatCooldown = 3 + Math.random() * 5;
  public combatTrashTalkCooldown = 2.0 + Math.random() * 2.5;
  public scaredTalkCooldown = 0.8 + Math.random() * 1.4;
  public captiveWaitTalkCooldown = 5.5 + Math.random() * 3.5;
  public lastThankedPlayerTime = -999;
  public losingDefuseAttempted = false;
  public bubbleText = '';
  public bubbleTone: ChatBubbleTone = 'neutral';
  public bubbleTimer = 0;
  public bubbleDuration = 2.6;
  public gestureType: GestureType = 'NONE';
  public gestureTimer = 0;
  public gestureDuration = 1.0;
  public gestureStrength = 1.0;
  public pendingReplyTimer = 0;
  public pendingReplyText = '';
  public pendingReplyTone: ChatBubbleTone = 'neutral';
  public pendingReplyGesture: GestureType = 'NONE';
  public pendingReplyDuration = 2.6;

  private readonly physics: PhysicsEngine;
  private readonly ragdollEngine: RagdollEngine;
  private readonly scene: THREE.Scene;
  private readonly onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void;
  private readonly onCameraImpactVel: (delta: number) => void;
  private readonly onWastedCb?: () => void;
  private readonly onStrikeReceivedCb?: PedActorConfig['onStrikeReceived'];
  private readonly onImpulseReceivedCb?: PedActorConfig['onImpulseReceived'];
  private readonly onTriggerAirKickCb?: () => void;

  private readonly hudRoot: THREE.Group | null = null;
  private readonly hpCanvas: HTMLCanvasElement | null = null;
  private readonly hpCtx: CanvasRenderingContext2D | null = null;
  private readonly hpTex: THREE.CanvasTexture | null = null;
  private readonly hpMat: THREE.SpriteMaterial | null = null;
  private readonly hpSprite: THREE.Sprite | null = null;
  private readonly chatCanvas: HTMLCanvasElement | null = null;
  private readonly chatCtx: CanvasRenderingContext2D | null = null;
  private readonly chatTex: THREE.CanvasTexture | null = null;
  private readonly chatMat: THREE.SpriteMaterial | null = null;
  private readonly chatSprite: THREE.Sprite | null = null;
  private readonly staminaCanvas: HTMLCanvasElement | null = null;
  private readonly staminaCtx: CanvasRenderingContext2D | null = null;
  private readonly staminaTex: THREE.CanvasTexture | null = null;
  private readonly staminaMat: THREE.SpriteMaterial | null = null;
  private readonly staminaSprite: THREE.Sprite | null = null;
  private staminaWheelHoldTimer = 0;
  private staminaWheelFade = 0;
  private lastDrawnStaminaKey = '';
  private readonly staminaAnchorTmp = new THREE.Vector3();
  private lastDrawnBubbleKey = '';
  private hudMeterTimer = 0;
  private lastHudMode: ActiveHumanoidRagdoll['mode'] = 'CALM';
  private lastHudHealth = -1;
  private lastHudStaminaPct = -1;
  private lastHudActionTag = '';
  private lastHudWasted = false;
  private lastHudLang: GameLanguage = getGameLanguage();
  private defaultChillTag = '';

  private readonly movementStepInput: MovementStepContext;
  private readonly animInput: AnimPoseInput;
  private readonly headTmp = new THREE.Vector3();
  private readonly chestTmp = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private rigPoseVersion = 1;
  private syncedMatrixVersion = 0;

  private readonly sampleSurfaceAtFoot = (
    x: number,
    z: number,
    refY: number,
    supportRadius?: number
  ): number => {
    return this.physics.sampleSurfaceAtFoot(x, z, refY, supportRadius);
  };

  private sampleStatFromRange(fallback: number, range?: [number, number]): number {
    if (!range) return fallback;
    const min = Math.min(range[0], range[1]);
    const max = Math.max(range[0], range[1]);
    return Math.round(min + Math.random() * (max - min));
  }

  private readonly resetAnimRuntime = (
    nextState: MovementState,
    preservedPelvisY?: number,
    recoveryIk?: RecoveryIkState
  ): void => {
    const startPelvisY = preservedPelvisY ?? this.rig.joints.pelvis.position.y;
    this.animRuntime = createAnimRuntime();
    if (recoveryIk) {
      this.animRuntime.basePelvisY = recoveryIk.basePelvisY;
      this.animRuntime.pelvisIkDrop = recoveryIk.pelvisIkDrop;
      this.animRuntime.lFootSurfaceY = recoveryIk.lFootSurfaceY;
      this.animRuntime.rFootSurfaceY = recoveryIk.rFootSurfaceY;
      this.animRuntime.lFootTargetY = recoveryIk.lFootTargetY;
      this.animRuntime.rFootTargetY = recoveryIk.rFootTargetY;
      this.animRuntime.lFootIkBlend = recoveryIk.lFootIkBlend;
      this.animRuntime.rFootIkBlend = recoveryIk.rFootIkBlend;
      this.animRuntime.lSwingStartSurfY = recoveryIk.lFootSurfaceY;
      this.animRuntime.rSwingStartSurfY = recoveryIk.rFootSurfaceY;
      this.animRuntime.lStanceLockSurfY = recoveryIk.lFootSurfaceY;
      this.animRuntime.rStanceLockSurfY = recoveryIk.rFootSurfaceY;
      this.animRuntime.ikInitialized = true;
    } else {
      this.animRuntime.basePelvisY = THREE.MathUtils.clamp(startPelvisY, -0.64, 0.14);
    }
    this.animRuntime.transitionDuration = 0.34;
    this.animRuntime.transitionTimer = 0.34;
    this.animRuntime.lastState = nextState;
    if (this.handsTied) {
      this.animRuntime.handsTiedBlend = 1;
      this.rig.setHandsTied(true);
    }
  };

  constructor(cfg: PedActorConfig) {
    this.id = cfg.id;
    this.title = cfg.title;
    this.role = cfg.role;
    this.groupId = cfg.groupId ?? (cfg.role === 'player' ? 'player' : cfg.id);
    this.temperament =
      cfg.temperament ??
      (cfg.role === 'civilian_npc'
        ? 'timid'
        : cfg.role === 'fighter_npc'
        ? 'aggressive'
        : 'balanced');
    this.personality =
      cfg.personality ??
      (this.temperament === 'timid'
        ? 'nervous'
        : this.temperament === 'aggressive'
        ? 'proud'
        : (cfg.playerAffinity ?? 0) >= 0.3
        ? 'friendly'
        : 'stoic');
    this.bravery =
      cfg.bravery ??
      (this.temperament === 'aggressive' ? 0.86 : this.temperament === 'timid' ? 0.18 : 0.52);
    this.playerAffinity = cfg.playerAffinity ?? 0;
    this.explicitCombatSkill = cfg.combatSkill;
    this.combatSkillRange =
      cfg.combatSkillRange ??
      (cfg.role === 'player'
        ? [0.8, 0.8]
        : cfg.role === 'civilian_npc'
        ? [0.18, 0.62]
        : this.temperament === 'aggressive'
        ? [0.38, 0.96]
        : [0.26, 0.88]);
    this.baseOutgoingDamageMult = cfg.outgoingDamageMult ?? 1.0;
    this.baseOutgoingBalanceMult = cfg.outgoingBalanceMult ?? 1.0;

    this.showOverheadHud = cfg.showOverheadHud;
    this.physics = cfg.physics;
    this.ragdollEngine = cfg.ragdollEngine;
    this.scene = cfg.scene;
    this.onSpawnImpactFx = cfg.onSpawnImpactFx;
    this.onCameraImpactVel = cfg.onCameraImpactVel;
    this.onWastedCb = cfg.onWasted;
    this.onStrikeReceivedCb = cfg.onStrikeReceived;
    this.onImpulseReceivedCb = cfg.onImpulseReceived;
    this.onTriggerAirKickCb = cfg.onTriggerAirKick;

    this.spawnPos.copy(cfg.spawnPos);
    this.spawnYaw = cfg.spawnYaw;
    this.muscleRange = cfg.muscleRange;
    this.fatRange = cfg.fatRange;

    const initialMuscle = this.sampleStatFromRange(cfg.muscle, cfg.muscleRange);
    const initialFat = this.sampleStatFromRange(cfg.fat, cfg.fatRange);

    this.settings = {
      muscle: initialMuscle,
      fat: initialFat,
      controlScheme: cfg.controlScheme ?? 'modern',
      language: cfg.language ?? getGameLanguage(),
      infiniteStamina: Boolean(cfg.infiniteStamina),
      autoCenterCamera: cfg.autoCenterCamera ?? false,
      cameraDistance: cfg.cameraDistance ?? 3.8,
    };

    this.combat = new CombatEngine(this.physics);
    this.combat.requireExplicitCombatForGuard = this.role === 'player';
    this.movement = new MovementEngine(this.physics, this.ragdollEngine, this.combat);
    this.movement.infiniteHealth = Boolean(cfg.infiniteHealth);
    this.applyRandomCombatSkill();
    this.movement.pos.copy(this.spawnPos);
    this.movement.currentRotation = this.spawnYaw;
    this.movement.aimingRotation = this.spawnYaw;
    this.movement.initHealth(this.settings.muscle, this.settings.fat);

    this.rig = createPlayerRig(cfg.textures, cfg.style);
    this.rig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.rig.joints.root.position.copy(this.movement.pos);
    this.rig.joints.root.rotation.y = this.movement.currentRotation;
    this.scene.add(this.rig.joints.root);

    this.ragdoll = this.ragdollEngine.createHumanoidRagdoll(
      this.rig.joints,
      this.movement.pos.x,
      this.movement.pos.z,
      this.movement.currentRotation,
      this.sampleSurfaceAtFoot,
      this.physics.world.colliders,
      {
        startCalm: true,
        autoCalmWhenSettled: false,
        autoGetUp: true,
        syncRootToWorldZero: false,
        baseGroundSampler: (x, z) => this.physics.getBaseFloorY(x, z),
        doors: this.physics.world.doors,
        sweepers: this.physics.world.sweepers,
        benches: this.physics.world.benches,
      }
    );

    this.hudRoot = new THREE.Group();
    this.scene.add(this.hudRoot);

    if (this.showOverheadHud) {
      const canvas = document.createElement('canvas');
      canvas.width = 288;
      canvas.height = 104;
      const ctx = canvas.getContext('2d');
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(this.spawnPos.x, this.spawnPos.y + 2.15, this.spawnPos.z);
      sprite.scale.set(1.32, 0.476, 1);
      this.hudRoot.add(sprite);
      this.hpCanvas = canvas;
      this.hpCtx = ctx;
      this.hpTex = tex;
      this.hpMat = mat;
      this.hpSprite = sprite;
    }

    const chatCanvas = document.createElement('canvas');
    chatCanvas.width = 576;
    chatCanvas.height = 180;
    const chatCtx = chatCanvas.getContext('2d');
    const chatTex = new THREE.CanvasTexture(chatCanvas);
    chatTex.colorSpace = THREE.SRGBColorSpace;
    const chatMat = new THREE.SpriteMaterial({
      map: chatTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const chatSprite = new THREE.Sprite(chatMat);
    chatSprite.position.set(
      this.spawnPos.x,
      this.spawnPos.y + (this.showOverheadHud ? 2.66 : 2.14),
      this.spawnPos.z
    );
    chatSprite.scale.set(1.68, 0.525, 1);
    chatSprite.visible = false;
    chatSprite.renderOrder = 12;
    this.hudRoot.add(chatSprite);
    this.chatCanvas = chatCanvas;
    this.chatCtx = chatCtx;
    this.chatTex = chatTex;
    this.chatMat = chatMat;
    this.chatSprite = chatSprite;

    if (this.role === 'player') {
      const staminaCanvas = document.createElement('canvas');
      staminaCanvas.width = 160;
      staminaCanvas.height = 160;
      const staminaCtx = staminaCanvas.getContext('2d');
      const staminaTex = new THREE.CanvasTexture(staminaCanvas);
      staminaTex.colorSpace = THREE.SRGBColorSpace;
      const staminaMat = new THREE.SpriteMaterial({
        map: staminaTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const staminaSprite = new THREE.Sprite(staminaMat);
      staminaSprite.position.set(this.spawnPos.x + 0.56, this.spawnPos.y + 1.32, this.spawnPos.z);
      staminaSprite.scale.set(0.42, 0.42, 1);
      staminaSprite.visible = false;
      staminaSprite.renderOrder = 11;
      this.hudRoot.add(staminaSprite);
      this.staminaCanvas = staminaCanvas;
      this.staminaCtx = staminaCtx;
      this.staminaTex = staminaTex;
      this.staminaMat = staminaMat;
      this.staminaSprite = staminaSprite;
    }

    this.dummy = this.createDummyProxy();
    this.movement.selfDummy = this.dummy;
    this.physics.world.dummies.push(this.dummy);

    this.movementStepInput = {
      intent: this.intent,
      settings: this.settings,
      playerRig: this.rig,
      playerRagdoll: this.ragdoll,
      animRuntime: this.animRuntime,
      selfDummy: this.dummy,
      resetAnimRuntime: this.resetAnimRuntime,
      onSpawnImpactFx: this.onSpawnImpactFx,
      onCameraImpactVel: this.onCameraImpactVel,
      onWasted: () => {
        this.onWastedCb?.();
      },
      onTriggerAirKick: this.onTriggerAirKickCb ?? this.handleDefaultAirKick,
    };

    this.animInput = {
      state: this.movement.state,
      moveBlendRatio: 0,
      sprintMeter: 0,
      velX: 0,
      velZ: 0,
      verticalSpeed: 0,
      yawRate: 0,
      muscle: this.settings.muscle,
      fat: this.settings.fat,
      dt: 0.016,
      playerWorldY: this.spawnPos.y,
      physicsWorldY: this.spawnPos.y,
      landingImpact: 0,
      landingImpactSide: 1,
      landHardDuration: 0.52,
      landRollKind: null,
      rollJumpPrimed: false,
      ragdollDirX: 0,
      ragdollDirZ: 1,
      ragdollOnGround: false,
      ragdollAirTime: 0,
      ragdollRecoverTime: 0,
      ragdollRecoverDuration: 0.5,
      ragdollImpactSpeed: 0,
      wallSlamSide: 1,
      ladder: null,
      doorReach: null,
      doorBargeProgress: 0,
      doorBargeSide: 1,
      doorBargeStrength: 0,
      combatGuard: false,
      punchProgress: 0,
      punchType: 'JAB',
      combatTargetWorld: null,
      combatStrikeId: 0,
      combatStanceSign: 1,
      combatImpactSeq: 0,
      combatImpactSide: 1,
      combatImpactDirWorld: null,
      combatImpactStrength: 0,
      combatTargetLower: false,
      hitReactionSeq: 0,
      hitDirLocalX: 0,
      hitDirLocalZ: -1,
      hitReactionStrength: 0,
      hitReactionHigh: true,
      handsTied: false,
      gestureType: 'NONE',
      gestureProgress: 0,
      gestureStrength: 1,
      sampleSurfaceHeight: this.sampleSurfaceAtFoot,
      resolveFootClearance: this.physics.resolveFootClearance,
      sampleKickObstacle: this.physics.sweepKickObstacle,
    };

    this.updateOverheadHud(true);
  }

  private readonly handleDefaultAirKick = (): void => {
    this.combat.handleKickAttackPressed(this.createCombatContext());
  };

  private createDummyProxy(): FightingDummy {
    const dummyObj: FightingDummy = {
      id: this.id,
      kind: 'human',
      groupId: this.groupId,
      root: this.rig.joints.root,
      bodyPivot: this.rig.joints.rollPivot,
      x: this.spawnPos.x,
      z: this.spawnPos.z,
      baseY: this.spawnPos.y,
      radius: PHYSICS_CONSTANTS.PLAYER_RADIUS,
      height: PHYSICS_CONSTANTS.STAND_HEIGHT,
      health: this.movement.health,
      maxHealth: this.movement.maxHealth,
      infiniteHealth: this.movement.infiniteHealth,
      lastDamageDealt: 0,
      totalDamageDealt: 0,
      damageFlashTimer: 0,
      tiltX: 0,
      dispose: () => {},
      tiltZ: 0,
      tiltVelX: 0,
      tiltVelZ: 0,
      getActiveRagdoll: () =>
        this.movement.ragdollState.active || this.ragdoll.mode !== 'CALM'
          ? this.ragdoll
          : null,
      isSeated: () => this.movement.sittingBenchId !== null,
      applyExternalNudge: (dx, dz, velX = 0, velZ = 0) => {
        if (
          this.movement.ragdollState.active ||
          this.movement.activeLadder ||
          this.movement.sittingBenchId !== null ||
          this.movement.climbTimer > 0 ||
          this.movement.wasted
        ) {
          return;
        }
        const pushLen = Math.hypot(dx, dz);
        const clampScale = pushLen > 0.14 ? 0.14 / pushLen : 1;
        this.movement.pos.x += dx * clampScale;
        this.movement.pos.z += dz * clampScale;
        this.movement.vel.x += THREE.MathUtils.clamp(velX, -2.5, 2.5) * 0.25;
        this.movement.vel.z += THREE.MathUtils.clamp(velZ, -2.5, 2.5) * 0.25;
        dummyObj.x = this.movement.pos.x;
        dummyObj.z = this.movement.pos.z;
      },
      getCombatTargetPoints: (outHead: THREE.Vector3, outChest: THREE.Vector3) => {
        if (this.movement.ragdollState.active) {
          this.ragdoll.getCombatTargetPoints(outHead, outChest);
          return;
        }
        if (this.syncedMatrixVersion !== this.rigPoseVersion) {
          this.rig.joints.root.updateMatrixWorld(true);
          this.syncedMatrixVersion = this.rigPoseVersion;
        }
        this.rig.joints.head.getWorldPosition(outHead);
        outHead.y += 0.11;
        this.rig.joints.chest.getWorldPosition(outChest);
        outChest.y += 0.12;
      },
      getCombatBodyPartPoints: (out: HitBodyPartPoints) => {
        if (this.movement.ragdollState.active) {
          this.ragdoll.getCombatBodyPartPoints(out);
          return;
        }
        if (this.syncedMatrixVersion !== this.rigPoseVersion) {
          this.rig.joints.root.updateMatrixWorld(true);
          this.syncedMatrixVersion = this.rigPoseVersion;
        }
        this.rig.joints.head.getWorldPosition(out.HEAD);
        out.HEAD.y += 0.11;
        this.rig.joints.chest.getWorldPosition(out.CHEST);
        out.CHEST.y += 0.12;
        this.rig.joints.spine.getWorldPosition(out.STOMACH);
        out.STOMACH.y += 0.05;
        this.rig.joints.leftElbow.getWorldPosition(out.L_ARM);
        this.rig.joints.rightElbow.getWorldPosition(out.R_ARM);
        this.rig.joints.leftKnee.getWorldPosition(out.L_LEG);
        this.rig.joints.rightKnee.getWorldPosition(out.R_LEG);
      },
      applyStrikeHit: (hit: StrikeHitPayload): StrikeHitResult => {
        if (
          this.groupId &&
          hit.attackerDummy?.groupId &&
          this.groupId === hit.attackerDummy.groupId
        ) {
          return { dealtDamage: 0, knockdown: false, blocked: false };
        }
        const wasWasted = this.movement.wasted;
        if (
          this.role !== 'player' &&
          hit.attackerDummy?.id === 'player_cj' &&
          !wasWasted &&
          !this.movement.ragdollState.active &&
          this.movement.grounded &&
          (this.truceWatchTimer > 0 ||
            this.aiStatusLabel === 'WATCHING YOU' ||
            this.aiStatusLabel === 'TRYING TO DEFUSE')
        ) {
          this.combat.punchTimer = 0;
          this.combat.attackModeActive = true;
          this.movement.stamina = Math.max(this.movement.stamina, 42);
          const dxAtt = hit.attackerDummy.x - this.movement.pos.x;
          const dzAtt = hit.attackerDummy.z - this.movement.pos.z;
          if (dxAtt * dxAtt + dzAtt * dzAtt > 1e-4) {
            this.movement.currentRotation = Math.atan2(dxAtt, dzAtt);
          }
        }
        if (
          this.role === 'player' &&
          hit.attackerDummy &&
          !wasWasted &&
          !this.movement.ragdollState.active &&
          this.movement.grounded &&
          !this.intent.sprintHeld &&
          this.movement.landHardTimer <= 0 &&
          this.movement.climbTimer <= 0 &&
          !this.movement.activeLadder &&
          this.combat.punchTimer <= 0.04 &&
          this.combat.predictiveGuardTimer > 0
        ) {
          this.combat.attackModeActive = true;
          if (!this.combat.predictiveThreatDummy) {
            this.combat.predictiveThreatDummy = hit.attackerDummy;
          }
        }
        const res = this.movement.applyIncomingStrikeHit(
          hit,
          this.ragdoll,
          this.rig,
          this.settings,
          this.onSpawnImpactFx,
          this.onCameraImpactVel,
          () => {
            this.onWastedCb?.();
          }
        );
        this.damageReceivedSeq++;
        this.lastHitTimestamp = performance.now() * 0.001;
        this.lastAttackerDummyId = hit.attackerDummy?.id ?? null;
        const newlyWasted = !wasWasted && this.movement.wasted;
        if (res.knockdown && !newlyWasted) {
          this.lastKnockdownSeq++;
          this.lastKnockdownTimestamp = this.lastHitTimestamp;
        }
        if (newlyWasted) {
          this.timesKnockedOut++;
          this.postKoPeaceTimer = 18.0;
        }
        this.onStrikeReceivedCb?.(
          this,
          hit.attackerDummy ?? undefined,
          res.knockdown,
          newlyWasted,
          res.blocked
        );
        if (newlyWasted) {
          this.lastAttackerDummyId = null;
          this.aiTargetActorId = null;
        }
        dummyObj.health = this.movement.health;
        dummyObj.maxHealth = this.movement.maxHealth;
        if (res.dealtDamage > 0) {
          dummyObj.lastDamageDealt = res.dealtDamage;
          dummyObj.totalDamageDealt = (dummyObj.totalDamageDealt ?? 0) + res.dealtDamage;
          dummyObj.lastHitBodyPart = hit.hitBodyPart;
          dummyObj.damageFlashTimer = 1.4;
        } else if (res.blocked) {
          dummyObj.lastDamageDealt = 0;
          dummyObj.lastHitBodyPart = hit.hitBodyPart;
          dummyObj.damageFlashTimer = 0.45;
        }
        dummyObj.updateHealthBar();
        return res;
      },
      applyStrikeBlockedRecoil: (_blockedBy, strength) => {
        this.movement.hitStaggerTimer = Math.max(this.movement.hitStaggerTimer, 0.28);
        this.combat.punchTimer = Math.min(this.combat.punchTimer, 0.04);
        this.combat.punchQueued = false;
        const backSpeed = THREE.MathUtils.clamp(strength * 0.22, 0.75, 1.75);
        const fwdX = Math.sin(this.movement.currentRotation);
        const fwdZ = Math.cos(this.movement.currentRotation);
        this.combat.punchLungeVelX = -fwdX * backSpeed;
        this.combat.punchLungeVelZ = -fwdZ * backSpeed;
        this.movement.vel.x -= fwdX * backSpeed * 0.45;
        this.movement.vel.z -= fwdZ * backSpeed * 0.45;
      },
      applyHitImpulse: (
        impWorldX,
        impWorldZ,
        strength,
        isHigh,
        impWorldY = 0,
        strikeType,
        hitBodyPart,
        isAirborneStrike = false
      ) => {
        const knocked = this.movement.applyExternalImpulseHit(
          impWorldX,
          impWorldY,
          impWorldZ,
          strength,
          isHigh,
          this.ragdoll,
          this.rig,
          strikeType,
          hitBodyPart,
          isAirborneStrike
        );
        this.impulseReceivedSeq++;
        this.lastHitTimestamp = performance.now() * 0.001;
        this.lastImpulseKnocked = knocked;
        this.lastImpulseStrength = strength;
        this.lastImpulseDirX = impWorldX;
        this.lastImpulseDirZ = impWorldZ;
        if (knocked && !this.movement.wasted) {
          this.lastKnockdownSeq++;
          this.lastKnockdownTimestamp = this.lastHitTimestamp;
        }
        this.onImpulseReceivedCb?.(this, strength, knocked);
        dummyObj.health = this.movement.health;
        dummyObj.updateHealthBar();
      },
      updateHealthBar: () => {
        this.updateOverheadHud(true);
      },
      stepArticulation: (dt: number) => {
        if ((dummyObj.damageFlashTimer ?? 0) > 0) {
          dummyObj.damageFlashTimer = Math.max(0, (dummyObj.damageFlashTimer ?? 0) - dt);
          if (dummyObj.damageFlashTimer === 0) {
            this.updateOverheadHud(true);
          }
        }
      },
      resetArticulation: () => {
        this.reset();
      },
    };
    return dummyObj;
  }

  public createCombatContext(): CombatContext {
    const ctx = this.movement.createCombatContext({
      intent: this.intent,
      muscle: this.settings.muscle,
      damageMult: this.movement.outgoingDamageMult,
      balanceMult: this.movement.outgoingBalanceMult,
      infiniteStamina: this.settings.infiniteStamina,
      playerRig: this.rig,
      selfDummy: this.dummy,
      onSpawnImpactFx: this.onSpawnImpactFx,
      onCameraImpactVel: this.onCameraImpactVel,
    });
    ctx.desiredTargetId = this.role === 'player' ? null : this.aiTargetActorId;
    return ctx;
  }

  public updatePhysique(muscle: number, fat: number): void {
    this.settings.muscle = muscle;
    this.settings.fat = fat;
    this.rig.applyBodyStats(muscle, fat);
    this.movement.updatePhysique(muscle, fat);
    this.dummy.maxHealth = this.movement.maxHealth;
    this.dummy.health = this.movement.health;
    this.updateOverheadHud(true);
  }

  public step(dt: number, nowSec: number, cameraPos?: THREE.Vector3): void {
    if (this.postKoPeaceTimer > 0) {
      this.postKoPeaceTimer = Math.max(0, this.postKoPeaceTimer - dt);
    }
    const prevHealth = this.movement.health;
    const prevWasted = this.movement.wasted;
    const prevDamageSeq = this.damageReceivedSeq;

    if (this.carriedByActorId !== null) {
      this.dummy.x = this.movement.pos.x;
      this.dummy.z = this.movement.pos.z;
      this.dummy.baseY = -999;
      this.dummy.height = 0;
      this.dummy.health = this.movement.health;
      this.dummy.maxHealth = this.movement.maxHealth;
      this.dummy.infiniteHealth = this.movement.infiniteHealth;
      this.stepDialogueAndGestures(dt);
      this.stepOverheadHud(dt, nowSec, cameraPos);
      return;
    }

    const mInput = this.movementStepInput;
    mInput.intent = this.intent;
    mInput.settings = this.settings;
    mInput.animRuntime = this.animRuntime;

    this.movement.step(dt, nowSec, mInput);

    // Sync fall / kinetic collision damage onto dummy & overhead HUD
    if (this.movement.health < prevHealth && this.damageReceivedSeq === prevDamageSeq) {
      const envDmg = Math.max(1, Math.round(prevHealth - this.movement.health));
      this.dummy.lastDamageDealt = envDmg;
      this.dummy.totalDamageDealt = (this.dummy.totalDamageDealt ?? 0) + envDmg;
      this.dummy.lastHitBodyPart = undefined;
      this.dummy.damageFlashTimer = 1.4;
    }
    if (!prevWasted && this.movement.wasted && this.damageReceivedSeq === prevDamageSeq) {
      this.timesKnockedOut++;
      this.postKoPeaceTimer = 18.0;
      this.lastAttackerDummyId = null;
      this.aiTargetActorId = null;
    }

    // Sync dummy bounds cleanly for other actors, sweepers, and combat targeting
    this.dummy.x = this.movement.pos.x;
    this.dummy.z = this.movement.pos.z;
    this.dummy.baseY = this.movement.ragdollState.active
      ? Math.max(0, this.ragdoll.getGroundBaseY())
      : this.movement.pos.y;
    this.dummy.height = this.movement.ragdollState.active
      ? this.ragdoll.mode === 'GET_UP'
        ? 1.45
        : 0.48
      : this.movement.crouching || this.movement.landHardTimer > 0
      ? PHYSICS_CONSTANTS.CROUCH_HEIGHT
      : PHYSICS_CONSTANTS.STAND_HEIGHT;
    this.dummy.health = this.movement.health;
    this.dummy.maxHealth = this.movement.maxHealth;
    this.dummy.infiniteHealth = this.movement.infiniteHealth;

    this.stepDialogueAndGestures(dt);
    this.syncVisualsAndAnim(dt, cameraPos);
    this.stepOverheadHud(dt, nowSec, cameraPos);
  }

  public syncCarriedVisualsAndAnim(
    dt: number,
    carryWalkPhase: number,
    cameraPos?: THREE.Vector3,
    carryPhase: AnimPoseInput['carryPhase'] = 'CARRY',
    carryActionProgress = 1,
    carrierVelX = 0,
    carrierVelZ = 0,
    carrierYawRate = 0,
    carrierState: MovementState = 'IDLE',
    carrierVertSpeed = 0
  ): void {
    let camDistSq = 0;
    if (cameraPos) {
      const cdx = cameraPos.x - this.movement.pos.x;
      const cdy = cameraPos.y - this.movement.pos.y;
      const cdz = cameraPos.z - this.movement.pos.z;
      camDistSq = cdx * cdx + cdy * cdy + cdz * cdz;
    }
    this.rig.setShadowCasting?.(this.role === 'player' || !cameraPos || camDistSq <= 34 * 34);
    (this.rig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0;

    const aInput = this.animInput;
    aInput.state = carrierState;
    aInput.moveBlendRatio = 0;
    aInput.sprintMeter = 0;
    aInput.velX = carrierVelX;
    aInput.velZ = carrierVelZ;
    aInput.verticalSpeed = carrierVertSpeed;
    aInput.yawRate = carrierYawRate;
    aInput.muscle = this.settings.muscle;
    aInput.fat = this.settings.fat;
    aInput.dt = dt;
    aInput.playerWorldY = this.movement.pos.y;
    aInput.physicsWorldY = this.movement.pos.y;
    aInput.landingImpact = 0;
    aInput.landingImpactSide = 0;
    aInput.landHardDuration = 0.72;
    aInput.landRollKind = null;
    aInput.rollJumpPrimed = false;
    aInput.ladder = null;
    aInput.doorReach = undefined;
    aInput.doorBargeProgress = 0;
    aInput.combatGuard = false;
    aInput.punchProgress = 0;
    aInput.combatTargetWorld = null;
    aInput.sittingOnBench = false;
    aInput.persistentSit = false;
    aInput.persistentHandsUp = false;
    aInput.handsTied = this.handsTied;
    aInput.carryPhase = carryPhase;
    aInput.carryActionProgress = carryActionProgress;
    aInput.carriedOverShoulder = true;
    aInput.carryWalkPhase = carryWalkPhase;
    aInput.skipFootIk = true;
    aInput.gestureType = 'NONE';
    aInput.gestureProgress = 0;
    aInput.gestureStrength = 1;

    updatePlayerAnimation(this.rig.joints, this.animRuntime, aInput);
    this.rigPoseVersion++;
  }

  public hideWorldStamina(): void {
    this.staminaWheelHoldTimer = 0;
    this.staminaWheelFade = 0;
    if (this.staminaSprite) {
      this.staminaSprite.visible = false;
    }
  }

  public setHandsTied(tied: boolean): void {
    this.handsTied = tied;
    this.movement.handsTied = tied;
    this.ragdoll.setHandsTied(tied);
    this.rig.setHandsTied(tied);
    if (tied) {
      this.obeyHandsUp = false;
      this.combat.setAttackModeHeld(false);
      this.gestureTimer = 0;
      this.gestureType = 'NONE';
    }
    this.updateOverheadHud(true);
  }

  public syncVisualsAndAnim(dt: number, cameraPos?: THREE.Vector3): void {
    const renderY = this.movement.getRenderY();

    let camDistSq = 0;
    if (cameraPos) {
      const cdx = cameraPos.x - this.movement.pos.x;
      const cdy = cameraPos.y - this.movement.pos.y;
      const cdz = cameraPos.z - this.movement.pos.z;
      camDistSq = cdx * cdx + cdy * cdy + cdz * cdz;
    }
    this.rig.setShadowCasting?.(this.role === 'player' || !cameraPos || camDistSq <= 34 * 34);

    if (this.movement.ragdollState.active) {
      return;
    }

    this.rig.joints.root.position.set(this.movement.pos.x, renderY, this.movement.pos.z);
    this.rig.joints.root.rotation.y = this.movement.currentRotation;

    let floorY = this.movement.pos.y;
    if (
      !this.movement.grounded ||
      this.movement.climbTimer > 0 ||
      this.movement.activeLadder !== null ||
      this.movement.sittingBenchId !== null
    ) {
      const floor = this.physics.getFloorHeightUnder(
        this.movement.pos.x,
        this.movement.pos.z,
        this.movement.pos.y,
        this.movement.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR,
        undefined,
        this.dummy
      );
      floorY = floor.y;
    }
    const heightAboveFloor = Math.max(0, renderY - floorY);
    const shadowScale = THREE.MathUtils.clamp(1 - heightAboveFloor * 0.22, 0.35, 1);
    this.rig.joints.contactShadow.position.y = floorY - renderY + 0.015;
    this.rig.joints.contactShadow.scale.setScalar(shadowScale);
    (this.rig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.55 * shadowScale;

    const aInput = this.animInput;
    aInput.state = this.movement.state;
    aInput.moveBlendRatio = this.movement.moveBlendRatio;
    aInput.sprintMeter = this.movement.sprintMeter;
    aInput.velX = this.movement.vel.x;
    aInput.velZ = this.movement.vel.z;
    aInput.verticalSpeed = this.movement.vel.y;
    aInput.yawRate = this.movement.lastYawRate;
    aInput.muscle = this.settings.muscle;
    aInput.fat = this.settings.fat;
    aInput.dt = dt;
    aInput.playerWorldY = renderY;
    aInput.physicsWorldY = this.movement.pos.y;
    aInput.landingImpact = this.movement.landingImpact;
    aInput.landingImpactSide = this.movement.landingImpactSide;
    aInput.landHardDuration = this.movement.landHardDuration;
    aInput.landRollKind = this.movement.landRollKind;
    aInput.rollJumpPrimed = this.movement.rollJumpQueued;
    aInput.ragdollDirX = this.movement.ragdollState.dirX;
    aInput.ragdollDirZ = this.movement.ragdollState.dirZ;
    aInput.ragdollOnGround = this.movement.ragdollState.onGround;
    aInput.ragdollAirTime = this.movement.ragdollState.airTime;
    aInput.ragdollRecoverTime = this.movement.ragdollState.recoverTimer;
    aInput.ragdollRecoverDuration = this.movement.ragdollState.recoverDuration;
    aInput.ragdollImpactSpeed = this.movement.ragdollState.impactSpeed;
    aInput.wallSlamSide = this.movement.wallSlamSide;
    aInput.ladder = this.movement.buildLadderPoseInfo();
    aInput.doorReach = this.movement.computeDoorReachPose();
    aInput.doorBargeProgress =
      this.movement.doorBargeTimer > 0
        ? THREE.MathUtils.clamp(
            1 - this.movement.doorBargeTimer / this.movement.doorBargeDuration,
            0,
            1
          )
        : 0;
    aInput.doorBargeSide = this.movement.doorBargeSide;
    aInput.doorBargeStrength = this.movement.doorBargeStrength;
    aInput.combatGuard = this.combat.attackModeActive;
    aInput.combatBlockSeq = this.combat.combatBlockSeq;
    aInput.combatBlockProgress = this.combat.getBlockProgress();
    aInput.combatBlockSide = this.combat.combatBlockSide;
    aInput.combatBlockHigh = this.combat.combatBlockHigh;
    aInput.punchProgress = this.combat.getPunchProgress();
    aInput.punchType = this.combat.punchType;
    aInput.combatTargetWorld = this.combat.getCombatTargetWorld();
    aInput.combatStrikeId = this.combat.combatStrikeId;
    aInput.combatStanceSign = this.combat.combatStanceSign;
    aInput.combatImpactSeq = this.combat.combatImpactSeq;
    aInput.combatImpactSide = this.combat.combatImpactSide;
    aInput.combatImpactDirWorld = this.combat.combatImpactDirWorld;
    aInput.combatImpactStrength = this.combat.combatImpactStrength;
    aInput.combatTargetLower = this.combat.combatTargetLower;
    aInput.hitReactionSeq = this.movement.hitReactionSeq;
    aInput.hitDirLocalX = this.movement.hitDirLocalX;
    aInput.hitDirLocalZ = this.movement.hitDirLocalZ;
    aInput.hitReactionStrength = this.movement.hitReactionStrength;
    aInput.hitReactionHigh = this.movement.hitReactionHigh;
    const isSeatedOnBench = this.movement.sittingBenchId !== null;
    const isObeySit =
      isSeatedOnBench ||
      (this.obeyingPlayer &&
        (this.obeyMoveMode === 'SIT' || this.obeyOrder === 'SIT') &&
        !this.movement.wasted);
    const isObeyHandsUp =
      !this.handsTied &&
      this.obeyingPlayer &&
      (this.obeyHandsUp || this.obeyOrder === 'HANDS_UP') &&
      !this.movement.wasted &&
      !this.combat.attackModeActive &&
      this.combat.punchTimer <= 0;
    aInput.sittingOnBench = isSeatedOnBench;
    aInput.persistentSit = isObeySit;
    aInput.persistentHandsUp = isObeyHandsUp;
    aInput.handsTied = this.handsTied;
    aInput.carryPhase = this.movement.carryPhase;
    aInput.carryActionProgress = this.movement.carryActionProgress;
    aInput.carriedOverShoulder = false;
    aInput.skipFootIk =
      this.role !== 'player' &&
      Boolean(cameraPos) &&
      camDistSq > 26 * 26 &&
      this.movement.climbTimer <= 0 &&
      !this.movement.activeLadder;
    if (this.gestureTimer > 0 && this.gestureType !== 'NONE') {
      aInput.gestureType = this.gestureType;
      aInput.gestureProgress = THREE.MathUtils.clamp(
        1 - this.gestureTimer / Math.max(0.01, this.gestureDuration),
        0,
        1
      );
      aInput.gestureStrength = this.gestureStrength;
    } else {
      aInput.gestureType = 'NONE';
      aInput.gestureProgress = 0;
      aInput.gestureStrength = 1;
    }

    updatePlayerAnimation(this.rig.joints, this.animRuntime, aInput);
    this.rigPoseVersion++;
  }

  public reviveInPlace(): void {
    const wasTied = this.handsTied;
    const wasCaptive = wasTied || this.obeyingPlayer;
    const prevObeyOrder = this.obeyOrder;
    const prevObeyMoveMode = this.obeyMoveMode;
    const prevObeyHandsUp = this.obeyHandsUp;
    const prevObeyUnderThreat = this.obeyUnderThreat;
    const prevObeyTimer = this.obeyTimer;
    const prevTimesKnockedOut = this.timesKnockedOut;

    if (this.movement.pos.y < -3 || Number.isNaN(this.movement.pos.y)) {
      this.reset();
      if (wasCaptive) {
        this.timesKnockedOut = Math.max(1, prevTimesKnockedOut);
        this.postKoPeaceTimer = 18.0;
        this.setHandsTied(wasTied);
        this.obeyingPlayer = true;
        this.obeyOrder = prevObeyOrder !== 'NONE' ? prevObeyOrder : 'STAND';
        this.obeyMoveMode = prevObeyMoveMode !== 'NONE' ? prevObeyMoveMode : 'STAND';
        this.obeyHandsUp = wasTied ? false : prevObeyHandsUp;
        this.obeyUnderThreat = prevObeyUnderThreat || wasTied;
        this.obeyTimer = Math.max(prevObeyTimer, 999);
        this.unwatchedCaptiveTimer = 0;
        this.aiMood = 'WARY';
        this.aiStatusLabel = wasTied ? 'TIED UP' : 'OBEYING';
        if (wasTied) {
          this.animRuntime.handsTiedBlend = 1;
        }
        this.updateOverheadHud(true);
      }
      return;
    }
    this.movement.wasted = false;
    this.movement.wastedTimer = 0;
    this.movement.health = this.movement.maxHealth;
    this.movement.stamina = MAX_STAMINA;
    this.movement.exhaustedTimer = 0;
    this.movement.recentDamage = 0;
    this.movement.recentDamageTimer = 0;
    this.lastAttackerDummyId = null;
    this.lastHitTimestamp = -999;
    this.lastHitByPlayerTime = -999;
    this.lastKnockdownTimestamp = -999;
    this.lastImpulseKnocked = false;
    this.lastImpulseStrength = 0;
    this.aiTargetActorId = null;
    this.socialFocusTimer = 0;
    this.socialFocusTargetId = null;
    this.socialFocusPassiveOnly = false;
    this.defusedAfterFightUntil = -999;
    this.truceWatchTimer = 0;
    this.sittingBenchId = null;
    this.sittingSeatIdx = -1;
    this.movement.releaseBenchSeat(false);
    this.losingDefuseAttempted = false;
    this.combatTrashTalkCooldown = 2.0 + Math.random() * 2.5;
    this.scaredTalkCooldown = 0.8 + Math.random() * 1.4;
    this.postKoPeaceTimer = 18.0;
    if (wasCaptive) {
      this.setHandsTied(wasTied);
      this.obeyingPlayer = true;
      this.obeyOrder = prevObeyOrder !== 'NONE' ? prevObeyOrder : 'STAND';
      this.obeyMoveMode = prevObeyMoveMode !== 'NONE' ? prevObeyMoveMode : 'STAND';
      this.obeyHandsUp = wasTied ? false : prevObeyHandsUp;
      this.obeyUnderThreat = prevObeyUnderThreat || wasTied;
      this.obeyTimer = Math.max(prevObeyTimer, 999);
      this.unwatchedCaptiveTimer = 0;
      this.aiMood = 'WARY';
      this.aiStatusLabel = wasTied ? 'TIED UP' : 'OBEYING';
      if (wasTied) {
        this.animRuntime.handsTiedBlend = 1;
      }
    } else {
      this.aiMood = 'CALM';
      this.obeyTimer = 0;
      this.obeyingPlayer = false;
      this.obeyOrder = 'NONE';
      this.obeyMoveMode = 'NONE';
      this.obeyHandsUp = false;
      this.obeyUnderThreat = false;
      this.unwatchedCaptiveTimer = 0;
    }
    this.hideWorldStamina();
    this.dummy.health = this.movement.maxHealth;
    this.dummy.lastDamageDealt = 0;
    this.dummy.lastHitBodyPart = undefined;
    this.updateOverheadHud(true);
  }

  private applyRandomCombatSkill(): void {
    const [minS, maxS] = this.combatSkillRange;
    const lo = THREE.MathUtils.clamp(Math.min(minS, maxS), 0.08, 1.0);
    const hi = THREE.MathUtils.clamp(Math.max(minS, maxS), lo, 1.0);
    const raw =
      this.explicitCombatSkill !== undefined
        ? THREE.MathUtils.clamp(this.explicitCombatSkill, 0.08, 1.0)
        : lo + Math.random() * (hi - lo);
    this.combatSkill = raw;
    this.combatSkillTier = getCombatSkillTier(raw);
    const baseTag = this.role === 'civilian_npc' ? 'PED' : 'CHILL';
    this.defaultChillTag = `${baseTag} · ${this.combatSkillTier}`;
    if (this.role === 'player') {
      this.movement.outgoingDamageMult = this.baseOutgoingDamageMult;
      this.movement.outgoingBalanceMult = this.baseOutgoingBalanceMult;
    } else {
      this.movement.outgoingDamageMult = this.baseOutgoingDamageMult * (0.78 + raw * 0.44);
      this.movement.outgoingBalanceMult = this.baseOutgoingBalanceMult * (0.80 + raw * 0.40);
    }
  }

  public reset(): void {
    this.movement.reset(this.settings, this.ragdoll, this.spawnPos, this.spawnYaw);
    this.rig.randomizeShirtVariant?.();
    if (this.role !== 'player' && this.explicitCombatSkill === undefined) {
      this.applyRandomCombatSkill();
    }
    this.combat.inCombatContext = false;
    this.intent.moveX = 0;
    this.intent.moveZ = 0;
    this.intent.walkHeld = false;
    this.intent.sprintHeld = false;
    this.intent.lookBehind = false;
    this.damageReceivedSeq = 0;
    this.impulseReceivedSeq = 0;
    this.lastKnockdownSeq = 0;
    this.lastHitTimestamp = -999;
    this.lastHitByPlayerTime = -999;
    this.lastKnockdownTimestamp = -999;
    this.lastImpulseKnocked = false;
    this.lastImpulseStrength = 0;
    this.lastImpulseDirX = 0;
    this.lastImpulseDirZ = 0;
    this.lastAttackerDummyId = null;
    this.timesKnockedOut = 0;
    this.postKoPeaceTimer = 0;
    this.aiMood = 'CALM';
    this.aiStatusLabel = '';
    this.aiTargetActorId = null;
    this.dialogueIrritation = 0;
    this.dialogueFear = 0;
    this.dialogueRapport = 0;
    this.dialogueGreetCount = 0;
    this.dialogueAntagonizeCount = 0;
    this.dialogueThreatenCount = 0;
    this.dialogueDefuseCount = 0;
    this.dialogueCooldown = 0;
    this.socialFocusTimer = 0;
    this.socialFocusTargetId = null;
    this.socialFocusPassiveOnly = false;
    this.defusedAfterFightUntil = -999;
    this.truceWatchTimer = 0;
    this.postFightDefusesUsed = 0;
    this.betrayedTruceUntil = -999;
    this.obeyTimer = 0;
    this.obeyingPlayer = false;
    this.obeyOrder = 'NONE';
    this.obeyMoveMode = 'NONE';
    this.obeyHandsUp = false;
    this.setHandsTied(false);
    this.obeyUnderThreat = false;
    this.unwatchedCaptiveTimer = 0;
    this.sittingBenchId = null;
    this.sittingSeatIdx = -1;
    this.carriedByActorId = null;
    this.ambientChatCooldown = 3 + Math.random() * 5;
    this.combatTrashTalkCooldown = 2.0 + Math.random() * 2.5;
    this.scaredTalkCooldown = 0.8 + Math.random() * 1.4;
    this.captiveWaitTalkCooldown = 5.5 + Math.random() * 3.5;
    this.lastThankedPlayerTime = -999;
    this.losingDefuseAttempted = false;
    this.bubbleText = '';
    this.bubbleTone = 'neutral';
    this.bubbleTimer = 0;
    this.gestureType = 'NONE';
    this.gestureTimer = 0;
    this.pendingReplyTimer = 0;
    this.pendingReplyText = '';
    this.pendingReplyGesture = 'NONE';
    this.hideWorldStamina();
    if (this.chatSprite) this.chatSprite.visible = false;
    resetPlayerJointsToRest(this.rig.joints);
    if (this.muscleRange || this.fatRange) {
      this.settings.muscle = this.sampleStatFromRange(this.settings.muscle, this.muscleRange);
      this.settings.fat = this.sampleStatFromRange(this.settings.fat, this.fatRange);
      this.movement.initHealth(this.settings.muscle, this.settings.fat);
    }
    this.rig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.rig.joints.root.position.copy(this.movement.pos);
    this.rig.joints.root.rotation.set(0, this.movement.currentRotation, 0);
    this.animRuntime = createAnimRuntime();

    this.dummy.x = this.spawnPos.x;
    this.dummy.z = this.spawnPos.z;
    this.dummy.baseY = this.spawnPos.y;
    this.dummy.height = PHYSICS_CONSTANTS.STAND_HEIGHT;
    this.dummy.health = this.movement.maxHealth;
    this.dummy.maxHealth = this.movement.maxHealth;
    this.dummy.lastDamageDealt = 0;
    this.dummy.totalDamageDealt = 0;
    this.dummy.lastHitBodyPart = undefined;
    this.dummy.damageFlashTimer = 0;
    this.dummy.tiltX = 0;
    this.dummy.tiltZ = 0;
    this.dummy.tiltVelX = 0;
    this.dummy.tiltVelZ = 0;
    if (this.hpSprite) {
      this.hpSprite.position.set(this.spawnPos.x, this.spawnPos.y + 2.15, this.spawnPos.z);
    }
    this.updateOverheadHud(true);
  }

  private getHudActionTag(): string {
    if (this.movement.wasted || this.dummy.health <= 0) return this.handsTied ? 'KO · TIED' : 'KO';
    if (this.movement.ragdollState.active) {
      return this.ragdoll.mode === 'GET_UP' ? 'GETTING UP' : 'LOST BALANCE';
    }
    if (this.movement.activeLadder !== null || this.movement.climbTimer > 0) return 'CLIMBING';
    if (this.movement.landHardTimer > 0) return 'ROLLING';
    if (this.movement.exhaustedTimer > 0) return 'EXHAUSTED';
    if (this.combat.punchTimer > 0) return 'STRIKING';
    if (this.aiStatusLabel) return this.aiStatusLabel;
    if (this.movement.crouching && !this.combat.attackModeActive) return 'CROUCHING';
    if (this.combat.attackModeActive) return 'GUARD / FIGHT';
    return this.defaultChillTag;
  }

  public say(text: string, tone: ChatBubbleTone = 'neutral', duration = 2.75): void {
    if (!text) return;
    this.bubbleText = text;
    this.bubbleTone = tone;
    this.bubbleDuration = Math.max(1.2, duration);
    this.bubbleTimer = this.bubbleDuration;
    this.updateChatBubbleTexture(true);
  }

  public queueReply(
    delay: number,
    text: string,
    tone: ChatBubbleTone,
    gesture: GestureType,
    duration = 2.75
  ): void {
    this.pendingReplyTimer = Math.max(0.05, delay);
    this.pendingReplyText = text;
    this.pendingReplyTone = tone;
    this.pendingReplyGesture = gesture;
    this.pendingReplyDuration = duration;
  }

  public triggerGesture(gesture: GestureType, duration = 1.05, strength = 1.0): void {
    if (gesture === 'NONE') return;
    this.gestureType = gesture;
    this.gestureDuration = Math.max(0.35, duration);
    this.gestureTimer = this.gestureDuration;
    this.gestureStrength = strength;
  }

  private stepDialogueAndGestures(dt: number): void {
    if (this.dialogueCooldown > 0) {
      this.dialogueCooldown = Math.max(0, this.dialogueCooldown - dt);
    }
    if (this.role === 'player' && this.combatTrashTalkCooldown > 0) {
      this.combatTrashTalkCooldown = Math.max(0, this.combatTrashTalkCooldown - dt);
    }
    if (this.socialFocusTimer > 0) {
      this.socialFocusTimer = Math.max(0, this.socialFocusTimer - dt);
      if (this.socialFocusTimer === 0) {
        this.socialFocusTargetId = null;
        this.socialFocusPassiveOnly = false;
      }
    }
    if (this.scaredTalkCooldown > 0) {
      this.scaredTalkCooldown = Math.max(0, this.scaredTalkCooldown - dt);
    }
    if (this.obeyingPlayer && this.captiveWaitTalkCooldown > 0) {
      this.captiveWaitTalkCooldown = Math.max(0, this.captiveWaitTalkCooldown - dt);
    }
    if (this.truceWatchTimer > 0) {
      this.truceWatchTimer = Math.max(0, this.truceWatchTimer - dt);
    }
    if (this.obeyTimer > 0 && !this.obeyingPlayer) {
      this.obeyTimer = Math.max(0, this.obeyTimer - dt);
    }
    if (this.ambientChatCooldown > 0) {
      this.ambientChatCooldown = Math.max(0, this.ambientChatCooldown - dt);
    }
    if (this.dialogueIrritation > 0 && this.aiMood === 'CALM') {
      this.dialogueIrritation = Math.max(0, this.dialogueIrritation - dt * 1.8);
    }
    if (this.dialogueFear > 0 && this.aiMood !== 'SCARED' && this.aiMood !== 'CORNERED') {
      this.dialogueFear = Math.max(0, this.dialogueFear - dt * 2.2);
    }

    if (this.pendingReplyTimer > 0) {
      this.pendingReplyTimer = Math.max(0, this.pendingReplyTimer - dt);
      if (this.pendingReplyTimer === 0 && !this.movement.wasted && this.pendingReplyText) {
        this.say(this.pendingReplyText, this.pendingReplyTone, this.pendingReplyDuration);
        if (this.pendingReplyGesture !== 'NONE') {
          this.triggerGesture(this.pendingReplyGesture, 1.05, 1.0);
        }
        this.pendingReplyText = '';
        this.pendingReplyGesture = 'NONE';
      }
    }

    if (this.gestureTimer > 0) {
      this.gestureTimer = Math.max(0, this.gestureTimer - dt);
      if (this.gestureTimer === 0) {
        this.gestureType = 'NONE';
      }
    }

    if (this.bubbleTimer > 0) {
      this.bubbleTimer = Math.max(0, this.bubbleTimer - dt);
      if (this.bubbleTimer === 0) {
        this.bubbleText = '';
        if (this.chatSprite) this.chatSprite.visible = false;
      }
    }
  }

  private updateChatBubbleTexture(force = false): void {
    if (!this.chatCtx || !this.chatCanvas || !this.chatTex || !this.chatSprite) return;
    if (!this.bubbleText || this.bubbleTimer <= 0) {
      this.chatSprite.visible = false;
      return;
    }

    const lang = getGameLanguage();
    const speakerLabel =
      this.role === 'player'
        ? translateOverheadWord('YOU', lang)
        : translateActorTitle(this.title, lang).toUpperCase();
    const spoken = translateSpokenLine(this.bubbleText, lang);
    const key = `${lang}|${this.bubbleTone}|${speakerLabel}|${spoken}`;
    if (!force && key === this.lastDrawnBubbleKey) {
      this.chatSprite.visible = true;
      return;
    }
    this.lastDrawnBubbleKey = key;

    const ctx = this.chatCtx;
    const w = this.chatCanvas.width;
    const h = this.chatCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.font = '600 17px "Plus Jakarta Sans", sans-serif';
    const maxTextW = 390;
    const words = spoken.split(' ');
    const lines: string[] = [];
    let currentLine = '';
    for (let i = 0; i < words.length; i++) {
      const testLine = currentLine ? `${currentLine} ${words[i]}` : words[i];
      if (ctx.measureText(testLine).width > maxTextW && currentLine) {
        lines.push(currentLine);
        currentLine = words[i];
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) lines.push(currentLine);
    const clampedLines = lines.slice(0, 3);

    ctx.font = '700 10px "Cinzel", "Oswald", serif';
    const headerW = ctx.measureText(speakerLabel).width + 26;

    ctx.font = '600 17px "Plus Jakarta Sans", sans-serif';
    let maxLineW = headerW;
    for (let i = 0; i < clampedLines.length; i++) {
      maxLineW = Math.max(maxLineW, ctx.measureText(clampedLines[i]).width);
    }

    const padX = 20;
    const headerH = 19;
    const lineH = 22;
    const bottomPad = 11;
    const boxW = Math.max(138, Math.min(w - 36, maxLineW + padX * 2));
    const boxH = headerH + clampedLines.length * lineH + bottomPad + 6;
    const boxX = (w - boxW) * 0.5;
    const tailH = 10;
    const boxY = Math.max(8, h - tailH - boxH - 10);
    const notch = 7;

    const bgByTone: Record<ChatBubbleTone, string> = {
      neutral: 'rgba(17, 15, 13, 0.94)',
      friendly: 'rgba(17, 23, 18, 0.95)',
      calm: 'rgba(15, 20, 26, 0.95)',
      hostile: 'rgba(32, 12, 12, 0.96)',
      scared: 'rgba(24, 19, 13, 0.95)',
    };
    const borderByTone: Record<ChatBubbleTone, string> = {
      neutral: 'rgba(229, 213, 184, 0.62)',
      friendly: 'rgba(134, 219, 162, 0.78)',
      calm: 'rgba(147, 197, 253, 0.76)',
      hostile: 'rgba(201, 52, 52, 0.92)',
      scared: 'rgba(212, 163, 74, 0.88)',
    };
    const headerByTone: Record<ChatBubbleTone, string> = {
      neutral: '#d4a34a',
      friendly: '#86efac',
      calm: '#93c5fd',
      hostile: '#ef4444',
      scared: '#e5c17b',
    };
    const textByTone: Record<ChatBubbleTone, string> = {
      neutral: '#f3ede0',
      friendly: '#ecfdf5',
      calm: '#f0f9ff',
      hostile: '#fef2f2',
      scared: '#fef3c7',
    };

    const drawChamferedCard = (inset: number, withTail: boolean) => {
      const x0 = boxX + inset;
      const x1 = boxX + boxW - inset;
      const y0 = boxY + inset;
      const y1 = boxY + boxH - inset;
      const n = Math.max(4, notch - inset * 0.5);
      ctx.beginPath();
      ctx.moveTo(x0 + n, y0);
      ctx.lineTo(x1 - n, y0);
      ctx.lineTo(x1, y0 + n);
      ctx.lineTo(x1, y1 - n);
      ctx.lineTo(x1 - n, y1);
      if (withTail) {
        ctx.lineTo(w * 0.5 + 8, y1);
        ctx.lineTo(w * 0.5, y1 + tailH);
        ctx.lineTo(w * 0.5 - 8, y1);
      }
      ctx.lineTo(x0 + n, y1);
      ctx.lineTo(x0, y1 - n);
      ctx.lineTo(x0, y0 + n);
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.68)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    drawChamferedCard(0, true);
    ctx.fillStyle = bgByTone[this.bubbleTone];
    ctx.fill();
    ctx.restore();

    drawChamferedCard(0, true);
    ctx.lineWidth = 2;
    ctx.strokeStyle = borderByTone[this.bubbleTone];
    ctx.stroke();

    drawChamferedCard(4, false);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(229, 213, 184, 0.22)';
    ctx.stroke();

    const headerY = boxY + 15;
    ctx.font = '700 10px "Cinzel", "Oswald", serif';
    ctx.fillStyle = headerByTone[this.bubbleTone];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(speakerLabel, w * 0.5, headerY);

    const ruleY = boxY + 25;
    const ruleHalf = Math.max(32, boxW * 0.5 - 14);
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - ruleHalf, ruleY);
    ctx.lineTo(w * 0.5 + ruleHalf, ruleY);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(229, 213, 184, 0.22)';
    ctx.stroke();

    ctx.font = '600 17px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = textByTone[this.bubbleTone];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textStartY = ruleY + 15;
    for (let i = 0; i < clampedLines.length; i++) {
      ctx.fillText(clampedLines[i], w * 0.5, textStartY + i * lineH);
    }

    this.chatTex.needsUpdate = true;
    this.chatSprite.visible = true;
  }

  private drawWorldStaminaSprite(ratio: number, exhausted: boolean, activeUse: boolean, nowSec: number): void {
    const ctx = this.staminaCtx;
    const canvas = this.staminaCanvas;
    const tex = this.staminaTex;
    if (!ctx || !canvas || !tex) return;

    const pctKey = Math.round(ratio * 100);
    const pulseSlice = exhausted ? Math.floor(nowSec * 12) % 8 : 0;
    const key = `${pctKey}|${exhausted ? 1 : 0}|${activeUse ? 1 : 0}|${pulseSlice}`;
    if (key === this.lastDrawnStaminaKey) return;
    this.lastDrawnStaminaKey = key;

    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    ctx.clearRect(0, 0, w, h);

    // Outer shadow & RDR2 ledger dial backing
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 64, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 13, 12, 0.9)';
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, 64, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(229, 213, 184, 0.36)';
    ctx.stroke();

    // Background track
    const ringRadius = 50;
    ctx.beginPath();
    ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
    ctx.lineWidth = 11.5;
    ctx.strokeStyle = exhausted
      ? 'rgba(201, 52, 52, 0.32)'
      : ratio < 0.28
      ? 'rgba(217, 119, 6, 0.26)'
      : 'rgba(229, 213, 184, 0.16)';
    ctx.stroke();

    // Active arc (clockwise from 12 o'clock)
    if (ratio > 0.005) {
      const startAngle = -Math.PI * 0.5;
      const endAngle = startAngle + Math.PI * 2 * ratio;
      let arcColor = '#e5d5b8';
      if (exhausted) {
        const pulse = 0.62 + 0.38 * Math.sin(nowSec * 11.5);
        arcColor = `rgba(217, 56, 56, ${pulse.toFixed(2)})`;
      } else if (ratio < 0.28) {
        arcColor = '#d97706';
      } else if (ratio < 0.99 || activeUse) {
        arcColor = '#d4a34a';
      }
      ctx.beginPath();
      ctx.arc(cx, cy, ringRadius, startAngle, endAngle, false);
      ctx.lineWidth = 12;
      ctx.lineCap = 'butt';
      ctx.strokeStyle = arcColor;
      ctx.stroke();
    }

    // Inner core plate
    ctx.beginPath();
    ctx.arc(cx, cy, 37, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(22, 19, 17, 0.96)';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(229, 213, 184, 0.2)';
    ctx.stroke();

    // Cardinal watch ticks
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = 'rgba(229, 213, 184, 0.48)';
    ctx.beginPath();
    ctx.moveTo(cx, 12);
    ctx.lineTo(cx, 20);
    ctx.moveTo(cx, h - 12);
    ctx.lineTo(cx, h - 20);
    ctx.moveTo(12, cy);
    ctx.lineTo(20, cy);
    ctx.moveTo(w - 12, cy);
    ctx.lineTo(w - 20, cy);
    ctx.stroke();

    // Center lightning bolt glyph
    ctx.fillStyle = exhausted ? '#ef4444' : ratio < 0.28 ? '#fbbf24' : '#e5d5b8';
    ctx.beginPath();
    ctx.moveTo(cx + 4.5, cy - 21);
    ctx.lineTo(cx - 12, cy + 2.5);
    ctx.lineTo(cx - 0.5, cy + 2.5);
    ctx.lineTo(cx - 4.5, cy + 21);
    ctx.lineTo(cx + 12, cy - 2.5);
    ctx.lineTo(cx + 0.5, cy - 2.5);
    ctx.closePath();
    ctx.fill();

    tex.needsUpdate = true;
  }

  private stepWorldStaminaSprite(_dt: number, _nowSec: number, _cameraPos?: THREE.Vector3): void {
    this.hideWorldStamina();
  }

  private stepOverheadHud(dt: number, nowSec: number, cameraPos?: THREE.Vector3): void {
    const ragActive = this.movement.ragdollState.active;

    if (this.hpSprite) {
      let hpVisible = true;
      if (cameraPos) {
        const dx = cameraPos.x - this.movement.pos.x;
        const dy = cameraPos.y - this.movement.pos.y;
        const dz = cameraPos.z - this.movement.pos.z;
        hpVisible = dx * dx + dy * dy + dz * dz <= 50 * 50;
      }
      this.hpSprite.visible = hpVisible;
      if (hpVisible) {
        const mode = ragActive ? this.ragdoll.mode : 'CALM';
        const actionTag = this.getHudActionTag();
        const lang = getGameLanguage();
        if (
          mode !== this.lastHudMode ||
          Math.ceil(this.dummy.health) !== this.lastHudHealth ||
          actionTag !== this.lastHudActionTag ||
          this.movement.wasted !== this.lastHudWasted ||
          lang !== this.lastHudLang
        ) {
          this.hudMeterTimer = 0;
          this.updateOverheadHud(true);
        } else if (ragActive && mode === 'GET_UP') {
          this.hudMeterTimer += dt;
          if (this.hudMeterTimer >= 0.04) {
            this.hudMeterTimer = 0;
            this.updateOverheadHud(true);
          }
        }

        if (ragActive) {
          this.ragdoll.getCombatTargetPoints(this.headTmp, this.chestTmp);
          const targetY = Math.max(this.headTmp.y, this.chestTmp.y, this.movement.pos.y) + 0.56;
          this.hpSprite.position.x = THREE.MathUtils.damp(this.hpSprite.position.x, this.chestTmp.x, 12, dt);
          this.hpSprite.position.z = THREE.MathUtils.damp(this.hpSprite.position.z, this.chestTmp.z, 12, dt);
          this.hpSprite.position.y = THREE.MathUtils.damp(this.hpSprite.position.y, targetY, 12, dt);
        } else {
          this.tmpPos.copy(this.movement.pos);
          const headY = this.tmpPos.y + (this.movement.crouching ? 1.52 : 2.12);
          this.hpSprite.position.x = THREE.MathUtils.damp(this.hpSprite.position.x, this.tmpPos.x, 14, dt);
          this.hpSprite.position.z = THREE.MathUtils.damp(this.hpSprite.position.z, this.tmpPos.z, 14, dt);
          this.hpSprite.position.y = THREE.MathUtils.damp(this.hpSprite.position.y, headY, 14, dt);
        }
      }
    }

    if (this.chatSprite && this.chatMat) {
      if (this.bubbleTimer > 0 && this.bubbleText) {
        const aspect = 180 / 576;
        let targetW = 1.64;
        let distFade = 1;
        if (cameraPos) {
          const camDist = cameraPos.distanceTo(this.chatSprite.position);
          targetW = THREE.MathUtils.clamp(0.86 + camDist * 0.22, 1.24, 2.36);
          if (camDist > 13.5) {
            distFade = THREE.MathUtils.clamp(1 - (camDist - 13.5) / 6.0, 0, 1);
          }
        }
        const targetH = targetW * aspect;
        this.chatSprite.scale.set(targetW, targetH, 1);

        const timeFade =
          this.bubbleTimer < 0.45 ? THREE.MathUtils.clamp(this.bubbleTimer / 0.45, 0, 1) : 1;
        const opacity = timeFade * distFade;
        this.chatMat.opacity = opacity;
        this.chatSprite.visible = opacity > 0.02;

        if (this.hpSprite) {
          this.chatSprite.position.set(
            this.hpSprite.position.x,
            this.hpSprite.position.y + 0.24 + targetH * 0.44,
            this.hpSprite.position.z
          );
        } else {
          const baseY =
            (ragActive
              ? this.ragdoll.getGroundBaseY() + 1.15
              : this.movement.pos.y + (this.movement.crouching ? 1.48 : 2.08)) +
            targetH * 0.22;
          this.chatSprite.position.x = THREE.MathUtils.damp(this.chatSprite.position.x, this.movement.pos.x, 14, dt);
          this.chatSprite.position.z = THREE.MathUtils.damp(this.chatSprite.position.z, this.movement.pos.z, 14, dt);
          this.chatSprite.position.y = THREE.MathUtils.damp(this.chatSprite.position.y, baseY, 14, dt);
        }
      } else {
        this.chatSprite.visible = false;
      }
    }

    if (this.staminaSprite) {
      this.stepWorldStaminaSprite(dt, nowSec, cameraPos);
    }
  }

  public refreshLanguage(): void {
    this.updateOverheadHud(true);
    this.updateChatBubbleTexture(true);
  }

  public updateOverheadHud(force = false): void {
    if (!this.hpCtx || !this.hpCanvas || !this.hpTex) return;

    const lang = getGameLanguage();
    const ragActive = this.movement.ragdollState.active;
    const mode = ragActive ? this.ragdoll.mode : 'CALM';
    const hpCur = Math.max(0, Math.ceil(this.dummy.health));
    const actionTag = this.getHudActionTag();
    if (
      !force &&
      mode === this.lastHudMode &&
      hpCur === this.lastHudHealth &&
      actionTag === this.lastHudActionTag &&
      this.movement.wasted === this.lastHudWasted &&
      lang === this.lastHudLang
    ) {
      return;
    }
    this.lastHudMode = mode;
    this.lastHudHealth = hpCur;
    this.lastHudStaminaPct = 0;
    this.lastHudActionTag = actionTag;
    this.lastHudWasted = this.movement.wasted;
    this.lastHudLang = lang;

    const ctx = this.hpCtx;
    const hpRatio = THREE.MathUtils.clamp(this.dummy.health / Math.max(1, this.dummy.maxHealth), 0, 1);
    const lastDmg = Math.max(0, Math.round(this.dummy.lastDamageDealt ?? 0));
    const totalDmg = Math.max(0, Math.round(this.dummy.totalDamageDealt ?? 0));
    const flash = THREE.MathUtils.clamp((this.dummy.damageFlashTimer ?? 0) / 1.4, 0, 1);
    const isKO = this.movement.wasted || this.dummy.health <= 0;
    const isGettingUp = ragActive && mode === 'GET_UP';
    const isTripped = ragActive && !isKO && !isGettingUp;
    const isExhausted = !ragActive && this.movement.exhaustedTimer > 0;
    const isRolling = !ragActive && this.movement.landHardTimer > 0;
    const isGuard = !ragActive && this.combat.attackModeActive;
    const partTag = translateHitPartTag(this.dummy.lastHitBodyPart, lang);
    const vuln = isGettingUp ? this.ragdoll.getGetUpVulnerability() : 0;
    const vulnPct = Math.round(vuln * 100);

    ctx.clearRect(0, 0, this.hpCanvas.width, this.hpCanvas.height);

    ctx.fillStyle = 'rgba(16, 15, 14, 0.94)';
    ctx.fillRect(8, 6, 272, 92);
    ctx.strokeStyle = isGettingUp
      ? 'rgba(134, 239, 172, 0.82)'
      : isTripped || isExhausted
      ? 'rgba(212, 163, 74, 0.88)'
      : isKO || flash > 0.1 || this.aiMood === 'COMBAT'
      ? 'rgba(201, 52, 52, 0.92)'
      : this.aiMood === 'SCARED' || this.aiMood === 'CORNERED'
      ? 'rgba(125, 211, 252, 0.85)'
      : this.aiMood === 'WARY' || this.aiMood === 'CONFRONTING'
      ? 'rgba(212, 163, 74, 0.88)'
      : isRolling
      ? 'rgba(125, 211, 252, 0.85)'
      : isGuard
      ? 'rgba(229, 213, 184, 0.68)'
      : 'rgba(229, 213, 184, 0.30)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 6, 272, 92);

    ctx.font = '600 14px "Cinzel", Georgia, serif';
    ctx.fillStyle = '#f3ede0';
    ctx.textAlign = 'left';
    ctx.fillText(translateActorTitle(this.title, lang), 18, 25, 168);

    ctx.font = '600 14px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = isGettingUp
      ? '#86efac'
      : isTripped
      ? '#fbbf24'
      : isKO
      ? '#f87171'
      : hpRatio <= 0.25
      ? '#fca5a5'
      : '#e7e5e4';
    ctx.fillText(
      isGettingUp
        ? translateOverheadWord('GETTING UP', lang)
        : isTripped
        ? translateOverheadWord('LOST BALANCE', lang)
        : isKO
        ? translateOverheadWord('KO', lang)
        : `${hpCur} / ${this.dummy.maxHealth}`,
      270,
      25
    );

    // HP bar
    ctx.fillStyle = 'rgba(0, 0, 0, 0.84)';
    ctx.fillRect(18, 32, 252, 9);
    if (hpRatio > 0) {
      ctx.fillStyle = flash > 0.45 ? '#ef4444' : hpRatio <= 0.28 ? '#dc2626' : '#c93434';
      ctx.fillRect(18, 32, Math.max(2, Math.round(252 * hpRatio)), 9);
    }

    // Secondary meter: Ragdoll recovery when active, clean status tag otherwise (no stamina bar)
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = isGettingUp
      ? '#e7e5e4'
      : ragActive || isExhausted
      ? '#fbbf24'
      : isRolling
      ? '#7dd3fc'
      : '#a8a29e';
    ctx.fillText(
      ragActive ? translateOverheadWord('RAGDOLL METER', lang) : translateHudActionTag(actionTag, lang),
      18,
      55
    );
    if (ragActive) {
      ctx.textAlign = 'right';
      ctx.fillStyle = isGettingUp
        ? vuln > 0.6
          ? '#fca5a5'
          : vuln > 0.25
          ? '#fde68a'
          : '#86efac'
        : '#fbbf24';
      ctx.fillText(isGettingUp ? `${vulnPct}%` : '100%', 270, 55);

      ctx.fillStyle = 'rgba(0, 0, 0, 0.84)';
      ctx.fillRect(18, 59, 252, 7);
      const meterFill = isGettingUp ? vuln : 1;
      if (meterFill > 0.005) {
        ctx.fillStyle = isGettingUp
          ? vuln > 0.6
            ? '#ef4444'
            : vuln > 0.25
            ? '#f59e0b'
            : '#4ea84f'
          : '#f59e0b';
        ctx.fillRect(18, 59, Math.max(2, Math.round(252 * meterFill)), 7);
      }
    }

    const dmgUnit = translateOverheadWord('DMG', lang);
    const totalWord = translateOverheadWord('TOTAL', lang);
    ctx.font = '700 14px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = flash > 0.05 ? '#fca5a5' : '#e7e5e4';
    const lastLabel =
      lastDmg > 0 ? (partTag ? `-${lastDmg} ${partTag}` : `-${lastDmg} ${dmgUnit}`) : `0 ${dmgUnit}`;
    ctx.fillText(lastLabel, 18, 87);

    ctx.font = '600 14px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#d6d3d1';
    ctx.fillText(`${totalWord} ${totalDmg}`, 270, 87);

    this.hpTex.needsUpdate = true;
  }

  public dispose(): void {
    const dummies = this.physics.world.dummies;
    const idx = dummies.indexOf(this.dummy);
    if (idx !== -1) dummies.splice(idx, 1);

    this.ragdollEngine.unregisterHumanoidRagdoll(this.ragdoll);
    if (this.rig.joints.root.parent) {
      this.rig.joints.root.parent.remove(this.rig.joints.root);
    }
    this.rig.dispose();

    if (this.hudRoot && this.hudRoot.parent) {
      this.hudRoot.parent.remove(this.hudRoot);
    }
    this.hpTex?.dispose();
    this.hpMat?.dispose();
    this.chatTex?.dispose();
    this.chatMat?.dispose();
    this.staminaTex?.dispose();
    this.staminaMat?.dispose();
  }
}
