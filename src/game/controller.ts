import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  buildDialoguePrompt,
  createPlayerReputationState,
  executePlayerDialogueAction,
  findDialogueTarget,
  NpcAiBrain,
  PedActor,
  pickDialogueLine,
  PLAYER_BLOCK_LINES,
  PLAYER_COMBAT_TRASH_TALK,
  PLAYER_KNOCKDOWN_LINES,
  PLAYER_KO_LINES,
  PlayerReputationState,
  SocialOutcome,
  stepAutonomousNpcSocialAndCombat,
} from './actor';
import type { NpcFrameShared } from './actor/npcBrainState';
import { buildSanAndreasCameraInput, RockstarCameraRig } from './camera';
import {
  evaluateClipFrame,
  exportCharacterGlb,
  exportLocomotionJson,
  resetPlayerJointsToRest,
} from './locomotion/animBaker';
import { AnimClipId, AnimClipSpec, getClipSpecById } from './locomotion/spec';
import { MAX_STAMINA } from './movement';
import { PHYSICS_CONSTANTS, PhysicsEngine } from './physics';
import { getPhysiqueModifiers } from './physique';
import { createAnimRuntime } from './animation';
import { RagdollEngine } from './ragdoll';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import {
  ControllerSettings,
  DialogueAction,
  DialoguePromptTelemetry,
  HudTelemetry,
  NpcPersonality,
} from './types';
import { createSanAndreasWorld, WorldEnvironment } from './world';
import type { SanAndreasCameraBridgeState } from './camera/sanAndreasAdapter';

const { STEP_UP_MAX_GROUNDED } = PHYSICS_CONSTANTS;
const NOOP_CAMERA_VEL = (): void => {};

function areDialoguePromptsEqual(
  a: DialoguePromptTelemetry | null | undefined,
  b: DialoguePromptTelemetry | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (
    a.targetId !== b.targetId ||
    a.targetName !== b.targetName ||
    a.personalityLabel !== b.personalityLabel ||
    a.moodLabel !== b.moodLabel ||
    Math.round(a.distance * 10) !== Math.round(b.distance * 10) ||
    a.options.length !== b.options.length
  ) {
    return false;
  }
  for (let i = 0; i < a.options.length; i++) {
    if (
      a.options[i].action !== b.options[i].action ||
      a.options[i].label !== b.options[i].label ||
      a.options[i].disabled !== b.options[i].disabled
    ) {
      return false;
    }
  }
  return true;
}

function areTelemetryEqual(a: HudTelemetry, b: HudTelemetry): boolean {
  return (
    a.state === b.state &&
    a.moveBlendRatio === b.moveBlendRatio &&
    a.sprintMeter === b.sprintMeter &&
    a.speed === b.speed &&
    a.verticalSpeed === b.verticalSpeed &&
    a.moveFwd === b.moveFwd &&
    a.moveLeft === b.moveLeft &&
    a.movingBackward === b.movingBackward &&
    a.previewClipId === b.previewClipId &&
    a.health === b.health &&
    a.maxHealth === b.maxHealth &&
    a.recentDamage === b.recentDamage &&
    a.wasted === b.wasted &&
    a.stamina === b.stamina &&
    a.maxStamina === b.maxStamina &&
    a.fatStage === b.fatStage &&
    a.fitStage === b.fitStage &&
    a.buildTitle === b.buildTitle &&
    a.crouching === b.crouching &&
    a.grounded === b.grounded &&
    a.surface === b.surface &&
    a.altitude === b.altitude &&
    a.facingDeg === b.facingDeg &&
    a.pointerLocked === b.pointerLocked &&
    a.combatGuardActive === b.combatGuardActive &&
    a.combatRangeLabel === b.combatRangeLabel &&
    a.lastStrikeType === b.lastStrikeType &&
    a.lastHitPart === b.lastHitPart &&
    a.lastStrikeDamage === b.lastStrikeDamage &&
    a.combatComboCount === b.combatComboCount &&
    a.combatComboDamage === b.combatComboDamage &&
    a.landRollKind === b.landRollKind &&
    a.rollJumpPrimed === b.rollJumpPrimed &&
    a.ragdollMode === b.ragdollMode &&
    a.ragdollVulnerability === b.ragdollVulnerability &&
    areDialoguePromptsEqual(a.dialoguePrompt, b.dialoguePrompt)
  );
}

export class SanAndreasController {
  private container: HTMLElement;
  private onTelemetry: (t: HudTelemetry) => void;
  private onContextStatus: (lost: boolean) => void;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private isSoftwareGl = false;

  private textures!: ProceduralTextureSet;
  private world!: WorldEnvironment;
  private physics!: PhysicsEngine;
  private ragdollEngine = new RagdollEngine();

  private playerActor!: PedActor;
  private npcActors: PedActor[] = [];
  private npcBrains: NpcAiBrain[] = [];
  private allActors: PedActor[] = [];
  private readonly actorById = new Map<string, PedActor>();
  private readonly npcFrameShared: NpcFrameShared = {
    actorById: this.actorById,
    nowPerfSec: 0,
    anyGroupActivity: false,
  };
  private playerReputation: PlayerReputationState = createPlayerReputationState();
  private worldTimeSec = 0;

  private settings: ControllerSettings;

  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private telemetryTimer = 0;

  // Subtle ground dust puff pool (no ring shockwave)
  private impactGroup!: THREE.Group;
  private impactDustPuffs: THREE.Mesh[] = [];
  private impactDustDirs: Array<{ x: number; y: number; z: number }> = [];
  private impactFxTimer = 0;
  private impactFxDuration = 0.38;
  private impactFxScale = 1;
  private impactFxGeos: THREE.BufferGeometry[] = [];
  private impactFxMats: THREE.Material[] = [];

  // Rockstar-grade third-person camera rig
  private cameraRig!: RockstarCameraRig;
  private isDraggingLook = false;
  private pointerLocked = false;
  private lookBehind = false;

  private keys = new Set<string>();

  // Clip Preview & Engine Export state
  private previewClipSpec: AnimClipSpec | null = null;
  private previewTime = 0;
  private previewPaused = false;

  // Reusable per-frame input & telemetry objects (zero GC pressure in tick loop)
  private cameraBridgeState!: SanAndreasCameraBridgeState;
  private telemetrySnap: HudTelemetry | null = null;
  private lastEmittedTelemetry: HudTelemetry | null = null;
  private readonly pelvisSyncTmp = new THREE.Vector3();
  private readonly lockDotProjTmp = new THREE.Vector3();
  private lockDotEl: HTMLDivElement | null = null;
  private lockDotRingEl: HTMLDivElement | null = null;
  private lockDotCoreEl: HTMLDivElement | null = null;
  private lockDotVisible = false;
  private lockDotCombatStyle = false;

  private readonly staminaWheelAnchorTmp = new THREE.Vector3();
  private staminaWheelEl: HTMLDivElement | null = null;
  private staminaWheelArcEl: SVGCircleElement | null = null;
  private staminaWheelTrackEl: SVGCircleElement | null = null;
  private staminaWheelBoltEl: SVGPathElement | null = null;
  private staminaWheelVisible = false;
  private staminaWheelHoldTimer = 0;
  private staminaWheelFade = 0;

  private ambientBanterTimer = 0;
  private currentDialogueTarget: PedActor | null = null;
  private currentDialoguePrompt: DialoguePromptTelemetry | null = null;

  private cleanupFns: Array<() => void> = [];

  constructor(
    container: HTMLElement,
    initialSettings: ControllerSettings,
    onTelemetry: (t: HudTelemetry) => void,
    onContextStatus: (lost: boolean) => void
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.onTelemetry = onTelemetry;
    this.onContextStatus = onContextStatus;

    this.initRendererAndScene();
    this.cameraRig = new RockstarCameraRig(
      this.settings.cameraDistance,
      this.playerActor.movement.pos
    );
    this.initReusableBuffers();
    this.bindEvents();

    this.lastTimestamp = performance.now();
    this.playerActor.movement.lastInputTime = this.lastTimestamp / 1000;
    this.tick(this.lastTimestamp);
  }

  private initReusableBuffers(): void {
    this.cameraBridgeState = {
      dt: 0.016,
      nowSec: 0,
      movement: this.playerActor.movement,
      combat: this.playerActor.combat,
      playerRagdoll: this.playerActor.ragdoll,
      animRuntime: this.playerActor.animRuntime,
      physics: this.physics,
      settings: this.settings,
      lookBehind: this.lookBehind,
    };
  }

  private detectSoftwareGl(): boolean {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  }

  private initRendererAndScene(): void {
    this.isSoftwareGl = this.detectSoftwareGl();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    if (getComputedStyle(this.container).position === 'static') {
      this.container.style.position = 'relative';
    }
    this.container.appendChild(this.renderer.domElement);

    const dotWrap = document.createElement('div');
    dotWrap.setAttribute('aria-hidden', 'true');
    dotWrap.style.position = 'absolute';
    dotWrap.style.left = '0';
    dotWrap.style.top = '0';
    dotWrap.style.width = '22px';
    dotWrap.style.height = '22px';
    dotWrap.style.pointerEvents = 'none';
    dotWrap.style.zIndex = '15';
    dotWrap.style.display = 'none';
    dotWrap.style.willChange = 'transform';

    const dotRing = document.createElement('div');
    dotRing.style.position = 'absolute';
    dotRing.style.inset = '0';
    dotRing.style.borderRadius = '9999px';
    dotRing.style.border = '1.5px solid rgba(124, 224, 125, 0.88)';
    dotRing.style.boxShadow = '0 0 6px rgba(0, 0, 0, 0.75)';

    const dotCore = document.createElement('div');
    dotCore.style.position = 'absolute';
    dotCore.style.left = '50%';
    dotCore.style.top = '50%';
    dotCore.style.width = '7px';
    dotCore.style.height = '7px';
    dotCore.style.transform = 'translate(-50%, -50%)';
    dotCore.style.borderRadius = '9999px';
    dotCore.style.backgroundColor = '#ffffff';
    dotCore.style.border = '1.5px solid rgba(12, 14, 18, 0.9)';
    dotCore.style.boxShadow = '0 0 8px rgba(255, 255, 255, 0.75)';

    dotWrap.appendChild(dotRing);
    dotWrap.appendChild(dotCore);
    this.container.appendChild(dotWrap);
    this.lockDotEl = dotWrap;
    this.lockDotRingEl = dotRing;
    this.lockDotCoreEl = dotCore;

    // BOTW-style shoulder-adjacent stamina ring in RDR2 Core & Brass ledger aesthetic
    const svgNs = 'http://www.w3.org/2000/svg';
    const staminaWrap = document.createElement('div');
    staminaWrap.setAttribute('aria-hidden', 'true');
    staminaWrap.style.position = 'absolute';
    staminaWrap.style.left = '0';
    staminaWrap.style.top = '0';
    staminaWrap.style.width = '44px';
    staminaWrap.style.height = '44px';
    staminaWrap.style.pointerEvents = 'none';
    staminaWrap.style.zIndex = '14';
    staminaWrap.style.display = 'none';
    staminaWrap.style.opacity = '0';
    staminaWrap.style.willChange = 'transform, opacity';
    staminaWrap.style.filter = 'drop-shadow(0 2px 6px rgba(0, 0, 0, 0.78))';

    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('width', '44');
    svg.setAttribute('height', '44');
    svg.style.display = 'block';

    const backplate = document.createElementNS(svgNs, 'circle');
    backplate.setAttribute('cx', '24');
    backplate.setAttribute('cy', '24');
    backplate.setAttribute('r', '21.5');
    backplate.setAttribute('fill', 'rgba(15, 13, 12, 0.88)');
    backplate.setAttribute('stroke', 'rgba(229, 213, 184, 0.34)');
    backplate.setAttribute('stroke-width', '1');

    const innerRim = document.createElementNS(svgNs, 'circle');
    innerRim.setAttribute('cx', '24');
    innerRim.setAttribute('cy', '24');
    innerRim.setAttribute('r', '13.2');
    innerRim.setAttribute('fill', 'rgba(22, 19, 17, 0.96)');
    innerRim.setAttribute('stroke', 'rgba(229, 213, 184, 0.16)');
    innerRim.setAttribute('stroke-width', '0.9');

    const track = document.createElementNS(svgNs, 'circle');
    track.setAttribute('cx', '24');
    track.setAttribute('cy', '24');
    track.setAttribute('r', '17.2');
    track.setAttribute('fill', 'none');
    track.setAttribute('stroke', 'rgba(229, 213, 184, 0.16)');
    track.setAttribute('stroke-width', '3.6');

    const circumference = 2 * Math.PI * 17.2;
    const arc = document.createElementNS(svgNs, 'circle');
    arc.setAttribute('cx', '24');
    arc.setAttribute('cy', '24');
    arc.setAttribute('r', '17.2');
    arc.setAttribute('fill', 'none');
    arc.setAttribute('stroke', '#d4a34a');
    arc.setAttribute('stroke-width', '3.8');
    arc.setAttribute('stroke-linecap', 'butt');
    arc.setAttribute('stroke-dasharray', `${circumference}`);
    arc.setAttribute('stroke-dashoffset', '0');
    arc.setAttribute('transform', 'rotate(-90 24 24)');

    // Cardinal brass ticks for RDR2 watch/core craft feel
    const ticks = document.createElementNS(svgNs, 'path');
    ticks.setAttribute('d', 'M24 2.5 V5 M24 43 V45.5 M2.5 24 H5 M43 24 H45.5');
    ticks.setAttribute('stroke', 'rgba(229, 213, 184, 0.42)');
    ticks.setAttribute('stroke-width', '1');

    const bolt = document.createElementNS(svgNs, 'path');
    bolt.setAttribute('d', 'M25.4 17.2 L19.8 24.6 H23.8 L22.6 30.8 L28.2 23.4 H24.2 Z');
    bolt.setAttribute('fill', '#e5d5b8');

    svg.appendChild(backplate);
    svg.appendChild(track);
    svg.appendChild(arc);
    svg.appendChild(innerRim);
    svg.appendChild(ticks);
    svg.appendChild(bolt);
    staminaWrap.appendChild(svg);
    this.container.appendChild(staminaWrap);

    this.staminaWheelEl = staminaWrap;
    this.staminaWheelArcEl = arc;
    this.staminaWheelTrackEl = track;
    this.staminaWheelBoltEl = bolt;

    this.scene = new THREE.Scene();
    const skyColor = new THREE.Color(0xd7ba93);
    this.scene.background = skyColor;
    this.scene.fog = new THREE.FogExp2(0xd7ba93, 0.0082);

    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.1, 280);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x9ac4e8, 0x876749, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffe1b0, 1.85);
    this.sunLight.position.set(28, 36, 18);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 110;
    const d = 26;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rimLight = new THREE.DirectionalLight(0x88b4e6, 0.45);
    rimLight.position.set(-22, 16, -24);
    this.scene.add(rimLight);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);

    this.world = createSanAndreasWorld(this.textures);
    this.scene.add(this.world.group);
    this.physics = new PhysicsEngine(this.world);

    // 1. Player Actor (uses live user settings and camera recoil)
    this.playerActor = new PedActor({
      id: 'player_cj',
      title: 'PLAYER',
      role: 'player',
      groupId: 'player_grove',
      spawnPos: new THREE.Vector3(10, 0.022, 0),
      spawnYaw: -Math.PI / 2,
      muscle: this.settings.muscle,
      fat: this.settings.fat,
      showOverheadHud: false,
      infiniteHealth: false,
      infiniteStamina: this.settings.infiniteStamina,
      controlScheme: this.settings.controlScheme,
      autoCenterCamera: this.settings.autoCenterCamera,
      cameraDistance: this.settings.cameraDistance,
      textures: this.textures,
      physics: this.physics,
      ragdollEngine: this.ragdollEngine,
      scene: this.scene,
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: this.addCameraImpactVel,
      onWasted: this.handleWasted,
      onStrikeReceived: this.handlePlayerStrikeReceived,
      onImpulseReceived: this.handlePlayerImpulseReceived,
    });
    this.allActors.push(this.playerActor);

    // 2. Rival Purple Ballas Crew (on North sidewalk; cornrows + sagging gang tee + purple)
    const fighterNpc = new PedActor({
      id: 'npc_fighter_1',
      title: 'RIVAL BRAWLER',
      role: 'fighter_npc',
      groupId: 'ballas_crew',
      temperament: 'aggressive',
      personality: 'proud',
      bravery: 0.90,
      playerAffinity: -0.8,
      combatSkillRange: [0.24, 0.96],
      spawnPos: new THREE.Vector3(6.2, 0.14, -8.0),
      spawnYaw: Math.PI / 2,
      style: {
        skinColor: 0x9c6b4d,
        headTint: 0xead4c5,
        shirtColor: 0x7e22ce,
        jeansColor: 0x20242c,
        waistbandColor: 0xc084fc,
        shoeColor: 0x581c87,
        shoeLaceColor: 0xf5f5f4,
        showCap: false,
        showShades: false,
        hairStyle: 'cornrows',
        topStyle: 'gang_tee',
        hideWaistband: false,
      },
      muscle: 74,
      fat: 22,
      showOverheadHud: true,
      infiniteHealth: false,
      infiniteStamina: false,
      outgoingDamageMult: 0.34,
      outgoingBalanceMult: 0.60,
      textures: this.textures,
      physics: this.physics,
      ragdollEngine: this.ragdollEngine,
      scene: this.scene,
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: NOOP_CAMERA_VEL,
      onStrikeReceived: this.handleNpcStrikeReceived,
      onImpulseReceived: this.handleNpcImpulseReceived,
    });
    this.npcActors.push(fighterNpc);
    this.allActors.push(fighterNpc);
    this.npcBrains.push(new NpcAiBrain(fighterNpc, this.physics));

    const ballasFriendNpc = new PedActor({
      id: 'npc_fighter_2',
      title: 'RIVAL HOMIE',
      role: 'fighter_npc',
      groupId: 'ballas_crew',
      temperament: 'balanced',
      personality: 'grumpy',
      bravery: 0.72,
      playerAffinity: -0.8,
      combatSkillRange: [0.22, 0.92],
      spawnPos: new THREE.Vector3(9.2, 0.14, -8.6),
      spawnYaw: -Math.PI / 2,
      style: {
        skinColor: 0x8d5b3e,
        headTint: 0xe6cbb9,
        shirtColor: 0x6b21a8,
        jeansColor: 0x1f2937,
        waistbandColor: 0xd8b4fe,
        shoeColor: 0x4c1d95,
        shoeLaceColor: 0xf5f5f4,
        capColor: 0x581c87,
        capBrimUnderColor: 0x3b0764,
        showCap: true,
        showShades: true,
        hairStyle: 'cornrows',
        topStyle: 'gang_tee',
        hideWaistband: false,
      },
      muscle: 58,
      fat: 20,
      showOverheadHud: true,
      infiniteHealth: false,
      infiniteStamina: false,
      outgoingDamageMult: 0.32,
      outgoingBalanceMult: 0.58,
      textures: this.textures,
      physics: this.physics,
      ragdollEngine: this.ragdollEngine,
      scene: this.scene,
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: NOOP_CAMERA_VEL,
      onStrikeReceived: this.handleNpcStrikeReceived,
      onImpulseReceived: this.handleNpcImpulseReceived,
    });
    this.npcActors.push(ballasFriendNpc);
    this.allActors.push(ballasFriendNpc);
    this.npcBrains.push(new NpcAiBrain(ballasFriendNpc, this.physics));

    // 2b. Grove Street Homies (green gang wear; back CJ up when CJ fights or gets attacked)
    const groveHomie1 = new PedActor({
      id: 'npc_homie_1',
      title: 'BLOCK HOMIE',
      role: 'fighter_npc',
      groupId: 'player_grove',
      temperament: 'aggressive',
      personality: 'friendly',
      bravery: 0.92,
      playerAffinity: 1.0,
      combatSkillRange: [0.34, 0.94],
      spawnPos: new THREE.Vector3(7.5, 0.14, 7.2),
      spawnYaw: 0,
      style: {
        skinColor: 0x9b6b4c,
        headTint: 0xedd6c6,
        shirtColor: 0x2e6f31,
        jeansColor: 0x22262e,
        waistbandColor: 0x4ea84f,
        shoeColor: 0x1e4620,
        shoeLaceColor: 0xf5f5f4,
        capColor: 0x1e4d20,
        capBrimUnderColor: 0x143316,
        showCap: true,
        showShades: false,
        hairStyle: 'cornrows',
        topStyle: 'gang_tee',
        hideWaistband: false,
      },
      muscle: 68,
      fat: 22,
      showOverheadHud: true,
      infiniteHealth: false,
      infiniteStamina: false,
      outgoingDamageMult: 0.34,
      outgoingBalanceMult: 0.60,
      textures: this.textures,
      physics: this.physics,
      ragdollEngine: this.ragdollEngine,
      scene: this.scene,
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: NOOP_CAMERA_VEL,
      onStrikeReceived: this.handleNpcStrikeReceived,
      onImpulseReceived: this.handleNpcImpulseReceived,
    });
    this.npcActors.push(groveHomie1);
    this.allActors.push(groveHomie1);
    this.npcBrains.push(new NpcAiBrain(groveHomie1, this.physics));

    const groveHomie2 = new PedActor({
      id: 'npc_homie_2',
      title: 'CREW VETERAN',
      role: 'fighter_npc',
      groupId: 'player_grove',
      temperament: 'balanced',
      personality: 'stoic',
      bravery: 0.84,
      playerAffinity: 1.0,
      combatSkillRange: [0.30, 0.90],
      spawnPos: new THREE.Vector3(11.8, 0.14, 7.4),
      spawnYaw: -Math.PI / 2,
      style: {
        skinColor: 0x89583c,
        headTint: 0xe3c7b4,
        shirtColor: 0x3b853e,
        jeansColor: 0x252b34,
        waistbandColor: 0x7ce07d,
        shoeColor: 0x234f26,
        shoeLaceColor: 0xf5f5f4,
        showCap: false,
        showShades: true,
        hairStyle: 'cornrows',
        topStyle: 'gang_tee',
        hideWaistband: false,
      },
      muscle: 54,
      fat: 28,
      showOverheadHud: true,
      infiniteHealth: false,
      infiniteStamina: false,
      outgoingDamageMult: 0.30,
      outgoingBalanceMult: 0.56,
      textures: this.textures,
      physics: this.physics,
      ragdollEngine: this.ragdollEngine,
      scene: this.scene,
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: NOOP_CAMERA_VEL,
      onStrikeReceived: this.handleNpcStrikeReceived,
      onImpulseReceived: this.handleNpcImpulseReceived,
    });
    this.npcActors.push(groveHomie2);
    this.allActors.push(groveHomie2);
    this.npcBrains.push(new NpcAiBrain(groveHomie2, this.physics));

    // 3. Sidewalk Pedestrians (distinct civilian looks, sidewalk spawns, dynamic who-started-it affinities)
    const sidewalkPeds: Array<{
      id: string;
      title: string;
      temperament: 'timid' | 'balanced' | 'aggressive';
      personality: NpcPersonality;
      bravery: number;
      playerAffinity: number;
      combatSkillRange: [number, number];
      spawnPos: THREE.Vector3;
      spawnYaw: number;
      muscle: number;
      fat: number;
      style: {
        skinColor: number;
        headTint: number;
        shirtColor: number;
        undershirtColor?: number;
        jeansColor: number;
        waistbandColor: number;
        shoeColor: number;
        shoeLaceColor: number;
        capColor?: number;
        capBrimUnderColor?: number;
        hairColor?: number;
        showCap: boolean;
        showShades: boolean;
        hairStyle: 'short_crop' | 'buzz' | 'afro' | 'beanie';
        topStyle: 'hoodie' | 'jacket' | 'collar';
        longSleeves: boolean;
        hideWaistband: boolean;
        casualShoes: boolean;
        pantsStripeColor?: number;
      };
    }> = [
      {
        id: 'npc_civilian_1',
        title: 'NERVOUS PED',
        temperament: 'timid',
        personality: 'nervous',
        bravery: 0.20,
        playerAffinity: 0.10,
        combatSkillRange: [0.16, 0.38],
        spawnPos: new THREE.Vector3(12.2, 0.14, -7.8),
        spawnYaw: -Math.PI / 2,
        muscle: 24,
        fat: 30,
        style: {
          skinColor: 0xc99c7c,
          headTint: 0xf8e5d8,
          shirtColor: 0xd97706,
          jeansColor: 0x4b5563,
          waistbandColor: 0x4b5563,
          shoeColor: 0x374151,
          shoeLaceColor: 0x374151,
          hairColor: 0x3b2a1e,
          showCap: false,
          showShades: false,
          hairStyle: 'short_crop',
          topStyle: 'collar',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
        },
      },
      {
        id: 'npc_civilian_2',
        title: 'LOYAL LOCAL',
        temperament: 'balanced',
        personality: 'friendly',
        bravery: 0.72,
        playerAffinity: 0.65,
        combatSkillRange: [0.28, 0.62],
        spawnPos: new THREE.Vector3(-9.5, 0.14, -8.4),
        spawnYaw: Math.PI / 2,
        muscle: 48,
        fat: 20,
        style: {
          skinColor: 0x8f5d40,
          headTint: 0xe6cbb9,
          shirtColor: 0x2563eb,
          jeansColor: 0x334155,
          waistbandColor: 0x334155,
          shoeColor: 0x1e293b,
          shoeLaceColor: 0x1e293b,
          capColor: 0x1e3a8a,
          showCap: false,
          showShades: false,
          hairStyle: 'beanie',
          topStyle: 'hoodie',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
        },
      },
      {
        id: 'npc_civilian_3',
        title: 'CIVIC PED',
        temperament: 'balanced',
        personality: 'stoic',
        bravery: 0.66,
        playerAffinity: -0.05,
        combatSkillRange: [0.22, 0.54],
        spawnPos: new THREE.Vector3(-25.0, 0.14, -8.6),
        spawnYaw: Math.PI / 2,
        muscle: 36,
        fat: 36,
        style: {
          skinColor: 0xb68666,
          headTint: 0xf2dbd0,
          shirtColor: 0x0d9488,
          undershirtColor: 0xf8fafc,
          jeansColor: 0x3f3f46,
          waistbandColor: 0x3f3f46,
          shoeColor: 0x27272a,
          shoeLaceColor: 0x27272a,
          hairColor: 0x1f1b18,
          showCap: false,
          showShades: true,
          hairStyle: 'buzz',
          topStyle: 'jacket',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
        },
      },
      {
        id: 'npc_civilian_4',
        title: 'FRIENDLY PED',
        temperament: 'balanced',
        personality: 'friendly',
        bravery: 0.74,
        playerAffinity: 0.58,
        combatSkillRange: [0.28, 0.64],
        spawnPos: new THREE.Vector3(8.5, 0.14, 8.2),
        spawnYaw: -Math.PI / 2,
        muscle: 54,
        fat: 18,
        style: {
          skinColor: 0x7c4d34,
          headTint: 0xdec0ac,
          shirtColor: 0xe11d48,
          jeansColor: 0x1f2937,
          waistbandColor: 0x1f2937,
          shoeColor: 0x4b5563,
          shoeLaceColor: 0x4b5563,
          hairColor: 0x171412,
          showCap: false,
          showShades: false,
          hairStyle: 'afro',
          topStyle: 'hoodie',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
          pantsStripeColor: 0xe5e7eb,
        },
      },
      {
        id: 'npc_civilian_5',
        title: 'HOTHEAD PED',
        temperament: 'aggressive',
        personality: 'proud',
        bravery: 0.80,
        playerAffinity: -0.20,
        combatSkillRange: [0.32, 0.68],
        spawnPos: new THREE.Vector3(-3.5, 0.14, 8.6),
        spawnYaw: Math.PI / 2,
        muscle: 62,
        fat: 16,
        style: {
          skinColor: 0x9c6b4d,
          headTint: 0xead4c5,
          shirtColor: 0xca8a04,
          undershirtColor: 0x18181b,
          jeansColor: 0x27272a,
          waistbandColor: 0x27272a,
          shoeColor: 0x18181b,
          shoeLaceColor: 0x18181b,
          hairColor: 0x1c1917,
          showCap: false,
          showShades: true,
          hairStyle: 'buzz',
          topStyle: 'jacket',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
        },
      },
      {
        id: 'npc_civilian_6',
        title: 'STREET PED',
        temperament: 'balanced',
        personality: 'grumpy',
        bravery: 0.62,
        playerAffinity: 0.0,
        combatSkillRange: [0.22, 0.52],
        spawnPos: new THREE.Vector3(-18.5, 0.14, 8.4),
        spawnYaw: Math.PI / 2,
        muscle: 40,
        fat: 26,
        style: {
          skinColor: 0xc29172,
          headTint: 0xf5dfd0,
          shirtColor: 0x0284c7,
          jeansColor: 0x44403c,
          waistbandColor: 0x44403c,
          shoeColor: 0x292524,
          shoeLaceColor: 0x292524,
          hairColor: 0x4a3525,
          showCap: false,
          showShades: false,
          hairStyle: 'short_crop',
          topStyle: 'collar',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
        },
      },
      {
        id: 'npc_civilian_7',
        title: 'GOOD SAMARITAN',
        temperament: 'balanced',
        personality: 'friendly',
        bravery: 0.68,
        playerAffinity: 0.25,
        combatSkillRange: [0.24, 0.56],
        spawnPos: new THREE.Vector3(-5.5, 0.14, -8.0),
        spawnYaw: Math.PI / 2,
        muscle: 46,
        fat: 22,
        style: {
          skinColor: 0xa47152,
          headTint: 0xedd7c7,
          shirtColor: 0x475569,
          undershirtColor: 0xd1d5db,
          jeansColor: 0x1e293b,
          waistbandColor: 0x1e293b,
          shoeColor: 0x334155,
          shoeLaceColor: 0x334155,
          hairColor: 0x292019,
          showCap: false,
          showShades: false,
          hairStyle: 'short_crop',
          topStyle: 'jacket',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
        },
      },
      {
        id: 'npc_civilian_8',
        title: 'BYSTANDER PED',
        temperament: 'balanced',
        personality: 'stoic',
        bravery: 0.60,
        playerAffinity: -0.05,
        combatSkillRange: [0.22, 0.50],
        spawnPos: new THREE.Vector3(2.0, 0.14, 8.0),
        spawnYaw: -Math.PI / 2,
        muscle: 42,
        fat: 24,
        style: {
          skinColor: 0x855338,
          headTint: 0xe4c6b3,
          shirtColor: 0x9f1239,
          jeansColor: 0x27272a,
          waistbandColor: 0x27272a,
          shoeColor: 0x1c1917,
          shoeLaceColor: 0x1c1917,
          capColor: 0x4c1d95,
          showCap: false,
          showShades: false,
          hairStyle: 'beanie',
          topStyle: 'hoodie',
          longSleeves: true,
          hideWaistband: true,
          casualShoes: true,
        },
      },
    ];

    for (const pedCfg of sidewalkPeds) {
      const pedNpc = new PedActor({
        id: pedCfg.id,
        title: pedCfg.title,
        role: 'civilian_npc',
        temperament: pedCfg.temperament,
        personality: pedCfg.personality,
        bravery: pedCfg.bravery,
        playerAffinity: pedCfg.playerAffinity,
        combatSkillRange: pedCfg.combatSkillRange,
        spawnPos: pedCfg.spawnPos,
        spawnYaw: pedCfg.spawnYaw,
        style: pedCfg.style,
        muscle: pedCfg.muscle,
        fat: pedCfg.fat,
        showOverheadHud: true,
        infiniteHealth: false,
        infiniteStamina: false,
        outgoingDamageMult: 0.28,
        outgoingBalanceMult: 0.52,
        textures: this.textures,
        physics: this.physics,
        ragdollEngine: this.ragdollEngine,
        scene: this.scene,
        onSpawnImpactFx: this.spawnFloorImpact,
        onCameraImpactVel: NOOP_CAMERA_VEL,
        onStrikeReceived: this.handleNpcStrikeReceived,
        onImpulseReceived: this.handleNpcImpulseReceived,
      });
      this.npcActors.push(pedNpc);
      this.allActors.push(pedNpc);
      this.npcBrains.push(new NpcAiBrain(pedNpc, this.physics));
    }

    this.actorById.clear();
    for (let i = 0; i < this.allActors.length; i++) {
      const a = this.allActors[i];
      this.actorById.set(a.id, a);
    }

    this.initImpactFx();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private recordConflictInstigator(
    instigatorId: string,
    victimId: string,
    instigatorIsPlayer: boolean
  ): void {
    const rep = this.playerReputation;
    const samePair =
      (rep.conflictInstigatorId === instigatorId && rep.conflictVictimId === victimId) ||
      (rep.conflictInstigatorId === victimId && rep.conflictVictimId === instigatorId);
    if (!samePair || this.worldTimeSec - rep.conflictTime > 12.0) {
      rep.conflictInstigatorId = instigatorId;
      rep.conflictVictimId = victimId;
      rep.instigatorIsPlayer = instigatorIsPlayer;
      rep.conflictTime = this.worldTimeSec;
    }
  }

  private handlePlayerStrikeReceived = (
    victim: PedActor,
    attackerDummy: { id: string; groupId?: string } | undefined,
    _knockdown: boolean,
    _wastedNow: boolean,
    blocked?: boolean
  ): void => {
    if (
      blocked &&
      !victim.movement.wasted &&
      victim.bubbleTimer <= 0 &&
      victim.combatTrashTalkCooldown <= 0 &&
      Math.random() < 0.65
    ) {
      victim.say(pickDialogueLine(PLAYER_BLOCK_LINES), 'hostile', 2.05);
      victim.combatTrashTalkCooldown = 4.2;
    }
    if (
      attackerDummy &&
      attackerDummy.id !== this.playerActor.id &&
      attackerDummy.groupId !== this.playerActor.groupId
    ) {
      this.playerReputation.lastPlayerAttackerId = attackerDummy.id;
      this.playerReputation.lastPlayerAttackedTime = this.worldTimeSec;
      this.playerReputation.lastViolenceTime = this.worldTimeSec;
      this.playerReputation.lastViolencePos.copy(this.playerActor.movement.pos);
      this.playerReputation.lastAttackerId = attackerDummy.id;
      this.playerReputation.lastVictimId = this.playerActor.id;
      this.playerReputation.lastVictimGroupId = this.playerActor.groupId;
      this.recordConflictInstigator(attackerDummy.id, this.playerActor.id, false);
    }
  };

  private handlePlayerImpulseReceived = (
    victim: PedActor,
    strength: number,
    knockdown: boolean
  ): void => {
    if (!knockdown && strength < 2.5) return;
    let closestEnemy: PedActor | null = null;
    let closestScore = -Infinity;
    const impX = victim.lastImpulseDirX;
    const impZ = victim.lastImpulseDirZ;
    const impLen = Math.hypot(impX, impZ);
    for (let i = 0; i < this.npcActors.length; i++) {
      const npc = this.npcActors[i];
      if (npc.movement.wasted || npc.groupId === this.playerActor.groupId) continue;
      if (Math.abs(npc.movement.pos.y - this.playerActor.movement.pos.y) > 2.0) continue;
      const dx = this.playerActor.movement.pos.x - npc.movement.pos.x;
      const dz = this.playerActor.movement.pos.z - npc.movement.pos.z;
      const d = Math.hypot(dx, dz);
      if (d >= 3.35) continue;
      const activeMotion =
        npc.combat.punchTimer > 0 ||
        npc.movement.doorBargeTimer > 0 ||
        npc.movement.lastResolvedSpeed > 1.5 ||
        !npc.movement.grounded ||
        npc.movement.landHardTimer > 0 ||
        npc.movement.ragdollState.active;
      if (!knockdown && !activeMotion) continue;
      const align = impLen > 1e-3 && d > 1e-3 ? (dx / d) * (impX / impLen) + (dz / d) * (impZ / impLen) : 0;
      const score = (3.4 - d) + align * 1.4 + (activeMotion ? 1.5 : 0);
      if (score > closestScore) {
        closestScore = score;
        closestEnemy = npc;
      }
    }
    if (closestEnemy) {
      this.playerReputation.lastPlayerAttackerId = closestEnemy.id;
      this.playerReputation.lastPlayerAttackedTime = this.worldTimeSec;
      if (knockdown) {
        this.playerActor.lastAttackerDummyId = closestEnemy.id;
        this.playerActor.lastHitTimestamp = performance.now() * 0.001;
        this.playerReputation.lastViolenceTime = this.worldTimeSec;
        this.playerReputation.lastViolencePos.copy(this.playerActor.movement.pos);
        this.playerReputation.lastAttackerId = closestEnemy.id;
        this.playerReputation.lastVictimId = this.playerActor.id;
        this.playerReputation.lastVictimGroupId = this.playerActor.groupId;
        this.recordConflictInstigator(closestEnemy.id, this.playerActor.id, false);
      }
    }
  };

  private handleNpcStrikeReceived = (
    victim: PedActor,
    attackerDummy: { id: string } | undefined,
    knockdown: boolean,
    wastedNow: boolean,
    blocked?: boolean
  ): void => {
    if (attackerDummy) {
      this.playerReputation.lastViolenceTime = this.worldTimeSec;
      this.playerReputation.lastViolencePos.copy(victim.movement.pos);
      this.playerReputation.lastAttackerId = attackerDummy.id;
      this.playerReputation.lastVictimId = victim.id;
      this.playerReputation.lastVictimGroupId = victim.groupId;

      if (attackerDummy.id === this.playerActor.id) {
        const victimAttackedFirst =
          (victim.aiMood === 'COMBAT' && victim.aiTargetActorId === this.playerActor.id) ||
          (this.playerReputation.lastPlayerAttackerId === victim.id &&
            this.worldTimeSec - this.playerReputation.lastPlayerAttackedTime < 10.0);
        if (!victimAttackedFirst) {
          this.playerReputation.unprovokedHits++;
          this.recordConflictInstigator(this.playerActor.id, victim.id, true);
        } else {
          this.recordConflictInstigator(victim.id, this.playerActor.id, false);
        }
        if (wastedNow) {
          this.playerReputation.knockoutsCaused++;
        }
        if (victim.groupId !== this.playerActor.groupId && !wastedNow) {
          this.playerReputation.lastPlayerTargetId = victim.id;
          this.playerReputation.lastPlayerTargetTime = this.worldTimeSec;
        }
        if (
          !blocked &&
          !this.playerActor.movement.wasted &&
          this.playerActor.bubbleTimer <= 0 &&
          this.playerActor.combatTrashTalkCooldown <= 0
        ) {
          if (wastedNow) {
            this.playerActor.say(pickDialogueLine(PLAYER_KO_LINES), 'hostile', 2.4);
            this.playerActor.combatTrashTalkCooldown = 3.8;
          } else if (knockdown) {
            this.playerActor.say(pickDialogueLine(PLAYER_KNOCKDOWN_LINES), 'hostile', 2.25);
            this.playerActor.combatTrashTalkCooldown = 3.6;
          } else if (this.playerActor.combat.combatComboCount >= 2 || Math.random() < 0.36) {
            this.playerActor.say(pickDialogueLine(PLAYER_COMBAT_TRASH_TALK), 'hostile', 2.1);
            this.playerActor.combatTrashTalkCooldown = 4.4;
          }
        }
      }
    }

    if (wastedNow) {
      if (this.playerReputation.lastPlayerTargetId === victim.id) {
        this.playerReputation.lastPlayerTargetId = null;
        this.playerReputation.lastPlayerTargetTime = -999;
      }
      if (this.playerReputation.lastPlayerAttackerId === victim.id) {
        this.playerReputation.lastPlayerAttackerId = null;
        this.playerReputation.lastPlayerAttackedTime = -999;
      }
    }
  };

  private handleNpcImpulseReceived = (
    victim: PedActor,
    strength: number,
    knockdown: boolean
  ): void => {
    const impX = victim.lastImpulseDirX;
    const impZ = victim.lastImpulseDirZ;
    const impLen = Math.hypot(impX, impZ);
    let causer: PedActor | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.allActors.length; i++) {
      const other = this.allActors[i];
      if (other === victim || other.movement.wasted) continue;
      if (Math.abs(other.movement.pos.y - victim.movement.pos.y) > 2.0) continue;
      const dx = victim.movement.pos.x - other.movement.pos.x;
      const dz = victim.movement.pos.z - other.movement.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 3.35) continue;

      const nx = d > 1e-3 ? dx / d : 0;
      const nz = d > 1e-3 ? dz / d : 0;
      const otherIntoVictim = other.movement.vel.x * nx + other.movement.vel.z * nz;
      const victimIntoOther = -(victim.movement.vel.x * nx + victim.movement.vel.z * nz);

      const otherAggroAction =
        other.combat.punchTimer > 0 ||
        other.movement.doorBargeTimer > 0 ||
        !other.movement.grounded ||
        other.movement.landHardTimer > 0 ||
        other.movement.ragdollState.active;

      const activeCharge =
        otherIntoVictim >= 1.75 && otherIntoVictim > victimIntoOther + 0.45;
      const stationarySelfBump =
        !otherAggroAction &&
        otherIntoVictim < 1.35 &&
        victimIntoOther > Math.max(0.4, otherIntoVictim);

      if (stationarySelfBump) continue;
      if (!otherAggroAction && !activeCharge && !(knockdown && d < 2.05 && otherIntoVictim >= 0.9)) {
        continue;
      }

      const align = impLen > 1e-3 && d > 1e-3 ? nx * (impX / impLen) + nz * (impZ / impLen) : 0;
      const score = (3.4 - d) + align * 1.5 + (otherAggroAction || activeCharge ? 1.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        causer = other;
      }
    }

    if (!causer) return;

    if (causer === this.playerActor && strength >= 1.5) {
      this.playerReputation.shovesAndBarges++;
    }

    if (knockdown || strength >= 1.75) {
      const sameGroup = Boolean(victim.groupId && causer.groupId === victim.groupId);
      if (!sameGroup) {
        victim.lastAttackerDummyId = causer.id;
        victim.lastHitTimestamp = performance.now() * 0.001;
        this.playerReputation.lastViolenceTime = this.worldTimeSec;
        this.playerReputation.lastViolencePos.copy(victim.movement.pos);
        this.playerReputation.lastAttackerId = causer.id;
        this.playerReputation.lastVictimId = victim.id;
        this.playerReputation.lastVictimGroupId = victim.groupId;
        if (causer === this.playerActor && victim.groupId !== this.playerActor.groupId) {
          this.playerReputation.lastPlayerTargetId = victim.id;
          this.playerReputation.lastPlayerTargetTime = this.worldTimeSec;
          const victimAttackedFirst =
            (victim.aiMood === 'COMBAT' && victim.aiTargetActorId === this.playerActor.id) ||
            (this.playerReputation.lastPlayerAttackerId === victim.id &&
              this.worldTimeSec - this.playerReputation.lastPlayerAttackedTime < 10.0);
          if (!victimAttackedFirst) {
            this.recordConflictInstigator(this.playerActor.id, victim.id, true);
          }
        }
      }
    }
  };

  private initImpactFx(): void {
    this.impactGroup = new THREE.Group();
    this.impactGroup.visible = false;
    this.scene.add(this.impactGroup);

    const puffGeo = new THREE.DodecahedronGeometry(0.065, 0);
    this.impactFxGeos.push(puffGeo);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.25;
      const puffMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xbdb1a0 : 0x9f9282,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      this.impactFxMats.push(puffMat);
      const puff = new THREE.Mesh(puffGeo, puffMat);
      this.impactGroup.add(puff);
      this.impactDustPuffs.push(puff);
      this.impactDustDirs.push({
        x: Math.cos(ang),
        y: 0.35 + (i % 3) * 0.14,
        z: Math.sin(ang),
      });
    }
  }

  private spawnFloorImpact = (
    x: number,
    floorY: number,
    z: number,
    strength: number
  ): void => {
    const s = THREE.MathUtils.clamp(strength, 0.25, 1.2);
    this.impactGroup.position.set(x, floorY + 0.015, z);
    this.impactGroup.visible = true;
    this.impactFxDuration = 0.32 + s * 0.14;
    this.impactFxTimer = this.impactFxDuration;
    this.impactFxScale = 0.55 + s * 0.55;
  };

  private addCameraImpactVel = (delta: number): void => {
    this.cameraRig?.addImpactVelocity(delta);
  };

  private updateImpactFx(dt: number): void {
    if (this.impactFxTimer <= 0) {
      if (this.impactGroup.visible) this.impactGroup.visible = false;
      return;
    }
    this.impactFxTimer = Math.max(0, this.impactFxTimer - dt);
    const p = 1 - this.impactFxTimer / Math.max(0.01, this.impactFxDuration);
    const easeOut = 1 - Math.pow(1 - p, 2.2);
    const fade = Math.pow(1 - p, 1.8);

    for (let i = 0; i < this.impactDustPuffs.length; i++) {
      const puff = this.impactDustPuffs[i];
      const dir = this.impactDustDirs[i];
      const dist = (0.14 + easeOut * 0.58) * this.impactFxScale;
      const lift = Math.sin(Math.min(1, p * 1.15) * Math.PI) * 0.12 * this.impactFxScale * dir.y;
      puff.position.set(dir.x * dist, lift + 0.025, dir.z * dist);
      const pScale = (0.5 + easeOut * 1.05) * (0.6 + this.impactFxScale * 0.35);
      puff.scale.setScalar(pScale);
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.24 * fade;
    }
  }

  private syncPlayerIntent(): void {
    const { intent } = this.playerActor;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const fwd = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const back = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;

    intent.moveX = right - left;
    intent.moveZ = fwd - back;
    intent.refYaw = this.cameraRig.yaw;
    intent.aimYaw = this.cameraRig.yaw;
    intent.aimPitch = this.cameraRig.pitch;
    intent.aimOrigin.copy(this.cameraRig.currentPos);
    intent.aimDir.subVectors(this.cameraRig.currentLook, this.cameraRig.currentPos);
    if (intent.aimDir.lengthSq() < 1e-6) {
      intent.aimDir.set(Math.sin(this.cameraRig.yaw), 0, Math.cos(this.cameraRig.yaw));
    } else {
      intent.aimDir.normalize();
    }
    intent.lookBehind = this.lookBehind;
    intent.walkHeld = this.keys.has('AltLeft') || this.keys.has('AltRight');
    intent.sprintHeld = this.playerActor.movement.sprintHeld;
  }

  private bindEvents(): void {
    const canvas = this.renderer.domElement;

    const onResize = () => {
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    this.cleanupFns.push(() => window.removeEventListener('resize', onResize));

    const onContextLost = (e: Event) => {
      e.preventDefault();
      this.onContextStatus(true);
    };
    const onContextRestored = () => {
      this.onContextStatus(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    this.cleanupFns.push(() => {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
    });

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);
    this.cleanupFns.push(() => document.removeEventListener('pointerlockchange', onPointerLockChange));

    const onMouseDown = (e: MouseEvent) => {
      this.playerActor.movement.lastInputTime = performance.now() / 1000;
      if (e.button === 2) {
        e.preventDefault();
        this.playerActor.combat.setAttackModeHeld(true);
      } else if (e.button === 0) {
        this.syncPlayerIntent();
        this.playerActor.combat.handlePrimaryAttackPressed(
          this.playerActor.createCombatContext()
        );
        this.isDraggingLook = true;
        if (!this.pointerLocked && canvas.requestPointerLock) {
          try {
            const maybePromise = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (maybePromise && typeof maybePromise.catch === 'function') {
              maybePromise.catch(() => {});
            }
          } catch {
            // Fallback to drag look
          }
        }
      } else if (e.button === 1) {
        e.preventDefault();
        this.centerCameraBehindPlayer();
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.isDraggingLook = false;
      if (e.button === 2) this.playerActor.combat.setAttackModeHeld(false);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (
        this.pointerLocked ||
        this.isDraggingLook ||
        this.playerActor.combat.attackModeHeld
      ) {
        this.cameraRig.addLookDelta(e.movementX, e.movementY, performance.now() / 1000);
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onWheel = (e: WheelEvent) => {
      this.settings.cameraDistance = this.cameraRig.addZoomDelta(e.deltaY);
      this.playerActor.settings.cameraDistance = this.settings.cameraDistance;
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: true });
    this.cleanupFns.push(() => {
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.repeat) return;

      const wasPressed = this.keys.has(e.code);
      this.keys.add(e.code);

      if (e.code === 'Space') e.preventDefault();

      this.playerActor.movement.handleKeyDown(
        e.code,
        wasPressed,
        this.keys,
        this.settings,
        performance.now() / 1000,
        this.playerActor.ragdoll,
        this.playerActor.rig,
        () => this.resetPlayer(),
        () => this.centerCameraBehindPlayer()
      );

      if (e.code === 'KeyF' && !wasPressed) {
        if (!this.playerActor.movement.handleKickPressed()) {
          this.syncPlayerIntent();
          this.playerActor.combat.handleKickAttackPressed(
            this.playerActor.createCombatContext()
          );
        }
      }

      if (
        !wasPressed &&
        this.playerActor.combat.attackModeHeld &&
        this.currentDialoguePrompt &&
        (e.code === 'Digit1' ||
          e.code === 'Digit2' ||
          e.code === 'Digit3' ||
          e.code === 'Digit4')
      ) {
        const slotIndex =
          e.code === 'Digit1'
            ? 0
            : e.code === 'Digit2'
            ? 1
            : e.code === 'Digit3'
            ? 2
            : 3;
        const option = this.currentDialoguePrompt.options[slotIndex];
        if (option && !option.disabled) {
          e.preventDefault();
          this.triggerDialogueAction(option.action);
        }
      }

      if (e.code === 'KeyV') {
        this.lookBehind = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.playerActor.movement.handleKeyUp(e.code, this.settings);
      if (e.code === 'KeyV') {
        this.lookBehind = false;
      }
    };

    const onBlur = () => {
      this.keys.clear();
      this.lookBehind = false;
      this.isDraggingLook = false;
      this.playerActor.combat.setAttackModeHeld(false);
      this.playerActor.movement.clearInputs();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    this.cleanupFns.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    });
  }

  public updateSettings(next: Partial<ControllerSettings>): void {
    const prevMuscle = this.settings.muscle;
    const prevFat = this.settings.fat;

    this.settings = { ...this.settings, ...next };
    this.playerActor.settings.controlScheme = this.settings.controlScheme;
    this.playerActor.settings.infiniteStamina = this.settings.infiniteStamina;
    this.playerActor.settings.autoCenterCamera = this.settings.autoCenterCamera;
    this.playerActor.settings.cameraDistance = this.settings.cameraDistance;

    if (this.settings.muscle !== prevMuscle || this.settings.fat !== prevFat) {
      this.playerActor.updatePhysique(this.settings.muscle, this.settings.fat);
    }
  }

  private handleSocialDialogueOutcome = (
    npc: PedActor,
    outcome: SocialOutcome,
    player: PedActor
  ): void => {
    for (let i = 0; i < this.npcBrains.length; i++) {
      if (this.npcBrains[i].actor === npc) {
        this.npcBrains[i].applySocialDialogueOutcome(outcome, player, this.worldTimeSec);
        break;
      }
    }

    if (outcome.standDownTargetId) {
      for (let i = 0; i < this.npcBrains.length; i++) {
        const allyBrain = this.npcBrains[i];
        const ally = allyBrain.actor;
        if (ally === npc) continue;
        const isAlly =
          (player.groupId && ally.groupId === player.groupId) ||
          ally.aiStatusLabel === 'HELPING YOU' ||
          ally.aiStatusLabel === 'BACKING YOU';
        if (isAlly) {
          allyBrain.standDownFromTarget(outcome.standDownTargetId, this.worldTimeSec, true);
        }
      }
    }
  };

  private refreshDialoguePrompt(): void {
    if (
      this.previewClipSpec ||
      !this.playerActor.combat.attackModeHeld ||
      this.playerActor.movement.wasted ||
      this.playerActor.movement.ragdollState.active
    ) {
      this.currentDialogueTarget = null;
      this.currentDialoguePrompt = null;
      return;
    }

    const found = findDialogueTarget(
      this.playerActor,
      this.npcActors,
      this.playerActor.intent.aimDir
    );
    if (!found) {
      this.currentDialogueTarget = null;
      this.currentDialoguePrompt = null;
      return;
    }

    this.currentDialogueTarget = found.npc;
    if (
      found.dist <= 4.5 &&
      !found.npc.movement.ragdollState.active &&
      found.npc.aiMood === 'CALM'
    ) {
      found.npc.socialFocusTimer = Math.max(found.npc.socialFocusTimer, 0.38);
      found.npc.socialFocusTargetId = this.playerActor.id;
    }
    this.currentDialoguePrompt = buildDialoguePrompt(
      this.playerActor,
      found.npc,
      found.dist,
      this.npcActors,
      this.worldTimeSec
    );
  }

  public triggerDialogueAction(action: DialogueAction): void {
    this.syncPlayerIntent();
    const target =
      this.currentDialogueTarget ??
      findDialogueTarget(this.playerActor, this.npcActors, this.playerActor.intent.aimDir)?.npc ??
      null;
    if (!target) return;

    executePlayerDialogueAction(
      action,
      this.playerActor,
      target,
      this.playerReputation,
      this.handleSocialDialogueOutcome,
      this.spawnFloorImpact,
      this.npcActors,
      this.worldTimeSec
    );
    this.refreshDialoguePrompt();
    if (this.telemetrySnap) {
      this.telemetrySnap.dialoguePrompt = this.currentDialoguePrompt;
      this.emitTelemetryIfChanged(this.telemetrySnap);
    }
  }

  public resetPlayer(): void {
    this.playerReputation = createPlayerReputationState();
    this.ambientBanterTimer = 0;
    this.currentDialogueTarget = null;
    this.currentDialoguePrompt = null;
    this.playerActor.reset();
    for (let i = 0; i < this.npcBrains.length; i++) {
      this.npcBrains[i].reset();
    }
    for (let i = 0; i < this.npcActors.length; i++) {
      this.npcActors[i].reset();
    }

    this.cameraRig.snapTo(
      this.playerActor.movement.pos,
      -Math.PI / 2,
      0.24,
      this.settings.cameraDistance
    );
    this.impactFxTimer = 0;
    if (this.impactGroup) this.impactGroup.visible = false;
    this.previewClipSpec = null;
    this.previewTime = 0;
    this.previewPaused = false;

    if (this.world?.doors) {
      for (const door of this.world.doors) {
        door.angle = 0;
        door.prevAngle = 0;
        door.angularVel = 0;
        door.pivot.rotation.y = 0;
      }
    }
    if (this.world?.sweepers) {
      for (const sw of this.world.sweepers) {
        sw.cooldown = 0;
      }
    }
    if (this.world?.dummies) {
      for (const dummy of this.world.dummies) {
        if (dummy === this.playerActor.dummy || this.npcActors.some((n) => n.dummy === dummy)) {
          continue;
        }
        dummy.health = dummy.maxHealth;
        dummy.lastDamageDealt = 0;
        dummy.totalDamageDealt = 0;
        dummy.damageFlashTimer = 0;
        dummy.tiltX = 0;
        dummy.tiltZ = 0;
        dummy.tiltVelX = 0;
        dummy.tiltVelZ = 0;
        if (dummy.resetArticulation) {
          dummy.resetArticulation();
        } else {
          dummy.bodyPivot.rotation.set(0, 0, 0);
        }
        dummy.updateHealthBar();
      }
    }
  }

  public setPreviewClip(clipId: AnimClipId | null): void {
    const mv = this.playerActor.movement;
    if (!clipId) {
      this.previewClipSpec = null;
      this.previewTime = 0;
      this.previewPaused = false;
      this.playerActor.animRuntime = createAnimRuntime();
      mv.state = mv.crouching ? 'CROUCH_IDLE' : 'IDLE';
      return;
    }

    const spec = getClipSpecById(clipId);
    if (!spec) return;
    this.previewClipSpec = spec;
    this.previewTime = 0;
    this.previewPaused = false;
    const nextAnim = createAnimRuntime();
    nextAnim.lastState = spec.state;
    nextAnim.smoothMoveFwd = spec.moveFwd;
    nextAnim.smoothMoveLeft = spec.moveLeft;
    nextAnim.smoothSpeed = spec.speed;
    this.playerActor.animRuntime = nextAnim;
    resetPlayerJointsToRest(this.playerActor.rig.joints);
    mv.state = spec.state;
  }

  public setPreviewPaused(paused: boolean): void {
    this.previewPaused = paused;
  }

  public async exportGlb(clipId?: AnimClipId): Promise<{ clipCount: number; filename: string }> {
    return exportCharacterGlb(
      this.textures,
      this.settings.muscle,
      this.settings.fat,
      clipId ? [clipId] : undefined
    );
  }

  public exportJson(clipId?: AnimClipId): { clipCount: number; filename: string } {
    return exportLocomotionJson(
      this.textures,
      this.settings.muscle,
      this.settings.fat,
      clipId ? [clipId] : undefined
    );
  }

  public centerCameraBehindPlayer(): void {
    this.cameraRig.centerBehind(this.playerActor.movement.currentRotation);
  }

  private sampleSurfaceAtFoot = (
    x: number,
    z: number,
    refY: number,
    supportRadius?: number
  ): number => {
    return this.physics.sampleSurfaceAtFoot(x, z, refY, supportRadius);
  };

  private handleWasted = (): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  };

  private updateCamera(dt: number, nowSec: number): void {
    const mv = this.playerActor.movement;
    this.playerActor.combat.updateCameraRecoil(dt);

    const bridge = this.cameraBridgeState;
    bridge.dt = dt;
    bridge.nowSec = nowSec;
    bridge.animRuntime = this.playerActor.animRuntime;
    bridge.settings = this.settings;
    bridge.lookBehind = this.lookBehind;

    this.cameraRig.update(this.camera, buildSanAndreasCameraInput(bridge));

    this.sunLight.position.set(mv.pos.x + 28, mv.pos.y + 36, mv.pos.z + 18);
    this.sunLight.target.position.copy(mv.pos);
  }

  private hideLockOnDot(): void {
    if (this.lockDotVisible && this.lockDotEl) {
      this.lockDotEl.style.display = 'none';
      this.lockDotVisible = false;
    }
  }

  private updateLockOnDot(): void {
    const dotEl = this.lockDotEl;
    if (!dotEl) return;
    const combat = this.playerActor.combat;
    const dummy = combat.lockedTargetDummy;
    const shouldShow =
      !this.previewClipSpec &&
      !this.lookBehind &&
      !this.playerActor.movement.wasted &&
      Boolean(dummy) &&
      (combat.attackModeHeld || combat.attackModeActive || combat.punchTimer > 0);

    if (!shouldShow || !dummy) {
      this.hideLockOnDot();
      return;
    }

    const isFloored =
      combat.lockedTargetParts.HEAD.y - dummy.baseY < 0.78 &&
      combat.lockedTargetParts.CHEST.y - dummy.baseY < 0.78;
    const anchor = isFloored ? combat.lockedTargetWorld : combat.lockedTargetParts.CHEST;

    this.lockDotProjTmp.copy(anchor).project(this.camera);
    if (this.lockDotProjTmp.z < -1 || this.lockDotProjTmp.z > 1) {
      this.hideLockOnDot();
      return;
    }

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const sx = (this.lockDotProjTmp.x * 0.5 + 0.5) * w;
    const sy = (-this.lockDotProjTmp.y * 0.5 + 0.5) * h;

    if (sx < -24 || sx > w + 24 || sy < -24 || sy > h + 24) {
      this.hideLockOnDot();
      return;
    }

    const lockedActor = this.actorById.get(dummy.id);
    const useCombatStyle =
      combat.attackModeActive ||
      combat.punchTimer > 0 ||
      lockedActor?.aiMood === 'COMBAT' ||
      lockedActor?.groupId === 'ballas_crew';

    if (useCombatStyle !== this.lockDotCombatStyle && this.lockDotRingEl && this.lockDotCoreEl) {
      this.lockDotCombatStyle = useCombatStyle;
      if (useCombatStyle) {
        this.lockDotRingEl.style.borderColor = 'rgba(248, 113, 113, 0.92)';
        this.lockDotCoreEl.style.backgroundColor = '#ef4444';
        this.lockDotCoreEl.style.boxShadow = '0 0 8px rgba(239, 68, 68, 0.9)';
      } else {
        this.lockDotRingEl.style.borderColor = 'rgba(124, 224, 125, 0.88)';
        this.lockDotCoreEl.style.backgroundColor = '#ffffff';
        this.lockDotCoreEl.style.boxShadow = '0 0 8px rgba(255, 255, 255, 0.75)';
      }
    }

    if (!this.lockDotVisible) {
      dotEl.style.display = 'block';
      this.lockDotVisible = true;
    }
    const scale = useCombatStyle ? 1.0 : 0.92;
    dotEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale})`;
  }

  private hideStaminaWheel(): void {
    if (this.staminaWheelVisible && this.staminaWheelEl) {
      this.staminaWheelEl.style.display = 'none';
      this.staminaWheelVisible = false;
    }
  }

  private updateStaminaWheel(dt: number, nowSec: number): void {
    const el = this.staminaWheelEl;
    const arc = this.staminaWheelArcEl;
    const track = this.staminaWheelTrackEl;
    const bolt = this.staminaWheelBoltEl;
    if (!el || !arc || !track || !bolt) return;

    const mv = this.playerActor.movement;
    if (this.previewClipSpec || mv.wasted || this.lookBehind) {
      this.staminaWheelHoldTimer = 0;
      this.staminaWheelFade = 0;
      this.hideStaminaWheel();
      return;
    }

    const ratio = this.settings.infiniteStamina
      ? 1
      : THREE.MathUtils.clamp(mv.stamina / Math.max(1, MAX_STAMINA), 0, 1);
    const activeUse =
      mv.exhaustedTimer > 0 ||
      mv.sprintHeld ||
      mv.state === 'SPRINT' ||
      mv.state === 'TAP_SPRINT' ||
      mv.state === 'CLIMB' ||
      mv.state === 'CLIMB_VAULT' ||
      mv.state === 'LADDER_CLIMB' ||
      mv.state === 'LAND_HARD' ||
      (!this.settings.infiniteStamina && mv.stamina < MAX_STAMINA - 0.5);

    if (activeUse) {
      this.staminaWheelHoldTimer = 0.95;
      this.staminaWheelFade = Math.min(1, this.staminaWheelFade + dt * 9);
    } else if (this.staminaWheelHoldTimer > 0) {
      this.staminaWheelHoldTimer = Math.max(0, this.staminaWheelHoldTimer - dt);
      this.staminaWheelFade = Math.min(1, this.staminaWheelFade + dt * 6);
    } else {
      this.staminaWheelFade = Math.max(0, this.staminaWheelFade - dt * 3.4);
    }

    if (this.staminaWheelFade <= 0.01) {
      this.hideStaminaWheel();
      return;
    }

    if (mv.ragdollState.active) {
      this.playerActor.ragdoll.getPelvisPosition(this.staminaWheelAnchorTmp);
      this.staminaWheelAnchorTmp.y += 0.55;
    } else {
      this.staminaWheelAnchorTmp.set(
        mv.pos.x,
        mv.pos.y + (mv.crouching ? 0.96 : 1.38),
        mv.pos.z
      );
    }

    this.lockDotProjTmp.copy(this.staminaWheelAnchorTmp).project(this.camera);
    if (this.lockDotProjTmp.z < -1 || this.lockDotProjTmp.z > 1) {
      this.hideStaminaWheel();
      return;
    }

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const baseSx = (this.lockDotProjTmp.x * 0.5 + 0.5) * w;
    const baseSy = (-this.lockDotProjTmp.y * 0.5 + 0.5) * h;

    // Shoulder-adjacent screen offset (BOTW-style floating beside character's right shoulder)
    const camDist = Math.max(1.4, this.camera.position.distanceTo(this.staminaWheelAnchorTmp));
    const shoulderOffsetPx = THREE.MathUtils.clamp(195 / camDist, 32, 68);
    const sx = THREE.MathUtils.clamp(baseSx + shoulderOffsetPx, 30, w - 30);
    const sy = THREE.MathUtils.clamp(baseSy - shoulderOffsetPx * 0.28, 30, h - 30);

    const circumference = 2 * Math.PI * 17.2;
    const dashOffset = circumference * (1 - ratio);
    arc.setAttribute('stroke-dashoffset', dashOffset.toFixed(2));

    const exhausted = !this.settings.infiniteStamina && mv.exhaustedTimer > 0;
    if (exhausted) {
      const pulse = 0.62 + 0.38 * Math.sin(nowSec * 11.5);
      arc.setAttribute('stroke', `rgba(217, 56, 56, ${pulse.toFixed(2)})`);
      track.setAttribute('stroke', 'rgba(201, 52, 52, 0.32)');
      bolt.setAttribute('fill', '#ef4444');
    } else if (ratio < 0.28) {
      arc.setAttribute('stroke', '#d97706');
      track.setAttribute('stroke', 'rgba(217, 119, 6, 0.24)');
      bolt.setAttribute('fill', '#fbbf24');
    } else if (ratio < 0.99 || activeUse) {
      arc.setAttribute('stroke', '#d4a34a');
      track.setAttribute('stroke', 'rgba(229, 213, 184, 0.16)');
      bolt.setAttribute('fill', '#e5d5b8');
    } else {
      arc.setAttribute('stroke', '#e5d5b8');
      track.setAttribute('stroke', 'rgba(229, 213, 184, 0.16)');
      bolt.setAttribute('fill', '#e5d5b8');
    }

    if (!this.staminaWheelVisible) {
      el.style.display = 'block';
      this.staminaWheelVisible = true;
    }
    el.style.opacity = this.staminaWheelFade.toFixed(3);
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
  }

  private emitTelemetryIfChanged(next: HudTelemetry): void {
    if (!this.lastEmittedTelemetry) {
      this.lastEmittedTelemetry = { ...next };
      this.onTelemetry({ ...next });
      return;
    }
    if (!areTelemetryEqual(next, this.lastEmittedTelemetry)) {
      Object.assign(this.lastEmittedTelemetry, next);
      this.onTelemetry({ ...next });
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext | null;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = requestAnimationFrame(cb);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (timestamp: number): void => {
    if (this.disposed) return;

    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const dt = THREE.MathUtils.clamp(rawDt, 0.001, 0.05);
    const nowSec = timestamp / 1000;
    const mv = this.playerActor.movement;
    const combat = this.playerActor.combat;
    const pRig = this.playerActor.rig;

    if (this.previewClipSpec) {
      const spec = this.previewClipSpec;
      if (!this.previewPaused) {
        this.previewTime += dt;
        if (spec.looping && spec.durationSec > 0.01) {
          this.previewTime = this.previewTime % spec.durationSec;
        } else if (this.previewTime > spec.durationSec) {
          this.previewTime = 0;
        }
      }

      pRig.joints.root.position.set(mv.pos.x, mv.pos.y, mv.pos.z);
      pRig.joints.root.rotation.y = mv.currentRotation;

      const floor = this.physics.getFloorHeightUnder(
        mv.pos.x,
        mv.pos.z,
        mv.pos.y,
        STEP_UP_MAX_GROUNDED,
        undefined,
        this.playerActor.dummy
      );
      pRig.joints.contactShadow.position.y = floor.y - mv.pos.y + 0.015;
      pRig.joints.contactShadow.scale.setScalar(1);
      (pRig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.55;

      evaluateClipFrame(
        pRig.joints,
        this.playerActor.animRuntime,
        spec,
        this.previewTime,
        this.previewPaused ? 0.001 : dt,
        this.settings.muscle,
        this.settings.fat,
        mv.pos.y,
        mv.pos.y,
        this.sampleSurfaceAtFoot
      );

      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);
      this.hideLockOnDot();
      this.hideStaminaWheel();

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        const deg = ((THREE.MathUtils.radToDeg(mv.currentRotation) % 360) + 360) % 360;
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        if (!this.telemetrySnap) {
          this.telemetrySnap = {
            state: spec.state,
            moveBlendRatio: spec.moveBlendRatio,
            sprintMeter: spec.sprintMeter,
            speed: spec.speed,
            verticalSpeed: 0,
            moveFwd: spec.moveFwd,
            moveLeft: spec.moveLeft,
            movingBackward: spec.moveFwd < -0.15,
            previewClipId: spec.id,
            health: mv.health,
            maxHealth: mv.maxHealth,
            recentDamage: 0,
            wasted: false,
            stamina: mv.stamina,
            maxStamina: MAX_STAMINA,
            fatStage: phys.fatStage,
            fitStage: phys.fitStage,
            buildTitle: phys.buildTitle,
            crouching: spec.state === 'CROUCH_IDLE' || spec.state === 'CROUCH_WALK',
            grounded: spec.state !== 'JUMP' && spec.state !== 'FALL',
            surface: mv.currentSurface,
            altitude: mv.pos.y,
            facingDeg: Math.round(deg),
            pointerLocked: this.pointerLocked,
            combatGuardActive: false,
            combatRangeLabel: undefined,
            lastStrikeType: null,
            lastHitPart: null,
            lastStrikeDamage: 0,
            combatComboCount: 0,
            combatComboDamage: 0,
            landRollKind: spec.state === 'LAND_HARD' ? 'PARKOUR' : null,
            rollJumpPrimed: false,
            ragdollMode: null,
            ragdollVulnerability: 0,
            dialoguePrompt: null,
          };
        } else {
          const t = this.telemetrySnap;
          t.state = spec.state;
          t.moveBlendRatio = spec.moveBlendRatio;
          t.sprintMeter = spec.sprintMeter;
          t.speed = spec.speed;
          t.verticalSpeed = 0;
          t.moveFwd = spec.moveFwd;
          t.moveLeft = spec.moveLeft;
          t.movingBackward = spec.moveFwd < -0.15;
          t.previewClipId = spec.id;
          t.health = mv.health;
          t.maxHealth = mv.maxHealth;
          t.recentDamage = 0;
          t.wasted = false;
          t.stamina = mv.stamina;
          t.maxStamina = MAX_STAMINA;
          t.fatStage = phys.fatStage;
          t.fitStage = phys.fitStage;
          t.buildTitle = phys.buildTitle;
          t.crouching = spec.state === 'CROUCH_IDLE' || spec.state === 'CROUCH_WALK';
          t.grounded = spec.state !== 'JUMP' && spec.state !== 'FALL';
          t.surface = mv.currentSurface;
          t.altitude = mv.pos.y;
          t.facingDeg = Math.round(deg);
          t.pointerLocked = this.pointerLocked;
          t.combatGuardActive = false;
          t.combatRangeLabel = undefined;
          t.lastStrikeType = null;
          t.lastHitPart = null;
          t.lastStrikeDamage = 0;
          t.combatComboCount = 0;
          t.combatComboDamage = 0;
          t.landRollKind = spec.state === 'LAND_HARD' ? 'PARKOUR' : null;
          t.rollJumpPrimed = false;
          t.ragdollMode = null;
          t.ragdollVulnerability = 0;
          t.dialoguePrompt = null;
        }
        this.emitTelemetryIfChanged(this.telemetrySnap);
      }
    } else {
      this.worldTimeSec += dt;
      // 1. Step shared world entities once per frame (doors, sweepers, ambient ragdoll/post dummies)
      this.physics.stepWorld(dt);

      // 2. Sync Player combat state, intent & step Player through the shared PedActor pipeline
      const nowPerfSec = performance.now() * 0.001;
      let anyNpcCombatActive = false;
      for (let i = 0; i < this.npcActors.length; i++) {
        const npc = this.npcActors[i];
        if (npc.movement.wasted) continue;
        if (npc.aiMood === 'COMBAT' && npc.aiTargetActorId !== null) {
          anyNpcCombatActive = true;
          break;
        }
      }
      this.playerActor.combat.inCombatContext = false;

      if (!mv.wasted && !mv.ragdollState.active && !mv.sprintHeld && mv.grounded) {
        const pPos = mv.pos;
        const pId = this.playerActor.id;
        for (let i = 0; i < this.npcActors.length; i++) {
          const npc = this.npcActors[i];
          if (
            npc.movement.wasted ||
            npc.movement.ragdollState.active ||
            (npc.groupId && npc.groupId === this.playerActor.groupId)
          ) {
            continue;
          }
          const dy = Math.abs(pPos.y - npc.movement.pos.y);
          if (dy > 1.65) continue;
          const dx = pPos.x - npc.movement.pos.x;
          const dz = pPos.z - npc.movement.pos.z;
          const d = Math.hypot(dx, dz);
          if (d > 3.05 || d < 0.05) continue;
          const npcFwdDot =
            (dx * Math.sin(npc.movement.currentRotation) +
              dz * Math.cos(npc.movement.currentRotation)) /
            d;
          const swingingAtPlayer =
            npc.combat.punchTimer > 0 &&
            npc.combat.getPunchProgress() < 0.78 &&
            d < 2.95 &&
            (npc.aiTargetActorId === pId ||
              npc.combat.lockedTargetDummy?.id === pId ||
              npcFwdDot > 0.35);
          const aboutToSwing =
            npc.aiMood === 'COMBAT' &&
            npc.aiTargetActorId === pId &&
            d < 2.05 &&
            npcFwdDot > 0.48 &&
            (npc.combat.attackModeActive || npc.movement.lastResolvedSpeed > 1.15);
          if (swingingAtPlayer || aboutToSwing) {
            this.playerActor.combat.predictiveGuardTimer = Math.max(
              this.playerActor.combat.predictiveGuardTimer,
              0.45
            );
            break;
          }
        }
      }

      this.syncPlayerIntent();
      this.playerActor.step(dt, nowSec, this.camera.position);

      // 3. Step autonomous NPC brains & step every NPC through the exact same PedActor pipeline
      let anyGroupActivity = anyNpcCombatActive;
      const pCombat = this.playerActor.combat;
      if (
        !anyGroupActivity &&
        !this.playerActor.movement.wasted &&
        (pCombat.punchTimer > 0 ||
          nowPerfSec - this.playerActor.lastHitTimestamp < 5.0 ||
          nowPerfSec - this.playerActor.lastKnockdownTimestamp < 5.0 ||
          this.worldTimeSec - this.playerReputation.lastPlayerAttackedTime < 6.0 ||
          this.worldTimeSec - this.playerReputation.lastPlayerTargetTime < 4.5)
      ) {
        anyGroupActivity = true;
      } else if (!anyGroupActivity) {
        for (let i = 0; i < this.allActors.length; i++) {
          const a = this.allActors[i];
          if (a.movement.wasted) continue;
          if (
            (a.aiMood === 'COMBAT' && a.aiTargetActorId !== null) ||
            (a.postKoPeaceTimer <= 0 &&
              a.lastAttackerDummyId !== null &&
              (a.movement.ragdollState.active ||
                nowPerfSec - a.lastHitTimestamp < 4.5 ||
                nowPerfSec - a.lastKnockdownTimestamp < 4.5))
          ) {
            anyGroupActivity = true;
            break;
          }
        }
      }
      const shared = this.npcFrameShared as {
        actorById: ReadonlyMap<string, PedActor>;
        nowPerfSec: number;
        anyGroupActivity: boolean;
      };
      shared.nowPerfSec = nowPerfSec;
      shared.anyGroupActivity = anyGroupActivity;

      for (let i = 0; i < this.npcBrains.length; i++) {
        this.npcBrains[i].update(
          dt,
          this.playerActor,
          this.allActors,
          this.playerReputation,
          this.worldTimeSec,
          this.npcFrameShared
        );
        this.npcBrains[i].actor.step(dt, nowSec, this.camera.position);
      }

      this.ambientBanterTimer += dt;
      if (this.ambientBanterTimer >= 0.45) {
        this.ambientBanterTimer = 0;
        stepAutonomousNpcSocialAndCombat(
          this.npcBrains,
          this.playerActor,
          this.worldTimeSec
        );
      }

      // 4. Resolve 17-segment rigid-body collisions across ALL active ragdolls once per frame
      this.ragdollEngine.resolveAllInterRagdollCollisions();
      for (let i = 0; i < this.allActors.length; i++) {
        const actor = this.allActors[i];
        if (!actor.movement.ragdollState.active) continue;
        actor.ragdoll.getPelvisPosition(this.pelvisSyncTmp);
        actor.movement.pos.x = this.pelvisSyncTmp.x;
        actor.movement.pos.z = this.pelvisSyncTmp.z;
        actor.dummy.x = this.pelvisSyncTmp.x;
        actor.dummy.z = this.pelvisSyncTmp.z;
      }

      this.updateImpactFx(dt);
      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);
      this.updateLockOnDot();
      this.updateStaminaWheel(dt, nowSec);

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        this.refreshDialoguePrompt();
        const horizSpeed = mv.grounded ? mv.lastResolvedSpeed : Math.hypot(mv.vel.x, mv.vel.z);
        const deg = ((THREE.MathUtils.radToDeg(mv.currentRotation) % 360) + 360) % 360;
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        const combatRangeLabel = combat.getCombatRangeLabel(
          mv.pos,
          mv.currentRotation,
          mv.crouching
        );
        const ragMode = mv.ragdollState.active ? this.playerActor.ragdoll.mode : null;
        const ragVuln =
          ragMode === 'GET_UP'
            ? this.playerActor.ragdoll.getGetUpVulnerability()
            : ragMode === 'LIMP'
            ? 1
            : 0;
        if (!this.telemetrySnap) {
          this.telemetrySnap = {
            state: mv.state,
            moveBlendRatio: mv.moveBlendRatio,
            sprintMeter: mv.sprintMeter,
            speed: horizSpeed,
            verticalSpeed: mv.vel.y,
            moveFwd: mv.hasActiveMoveInput ? mv.lastMoveFwd : 0,
            moveLeft: mv.hasActiveMoveInput ? mv.lastMoveLeft : 0,
            movingBackward: mv.movingBackward,
            previewClipId: null,
            health: mv.health,
            maxHealth: mv.maxHealth,
            recentDamage: mv.recentDamage,
            wasted: mv.wasted,
            stamina: mv.stamina,
            maxStamina: MAX_STAMINA,
            fatStage: phys.fatStage,
            fitStage: phys.fitStage,
            buildTitle: phys.buildTitle,
            crouching: mv.crouching,
            grounded: mv.grounded,
            surface: mv.currentSurface,
            altitude: mv.pos.y,
            facingDeg: Math.round(deg),
            pointerLocked: this.pointerLocked,
            combatGuardActive: combat.attackModeActive || combat.punchTimer > 0,
            combatRangeLabel,
            lastStrikeType: combat.lastStrikeLandedType,
            lastHitPart: combat.lastStrikeLandedPart,
            lastStrikeDamage: combat.lastStrikeLandedDamage,
            combatComboCount: combat.combatComboCount,
            combatComboDamage: combat.combatComboDamage,
            landRollKind: mv.landRollKind,
            rollJumpPrimed: mv.rollJumpQueued,
            ragdollMode: ragMode,
            ragdollVulnerability: ragVuln,
            dialoguePrompt: this.currentDialoguePrompt,
          };
        } else {
          const t = this.telemetrySnap;
          t.state = mv.state;
          t.moveBlendRatio = mv.moveBlendRatio;
          t.sprintMeter = mv.sprintMeter;
          t.speed = horizSpeed;
          t.verticalSpeed = mv.vel.y;
          t.moveFwd = mv.hasActiveMoveInput ? mv.lastMoveFwd : 0;
          t.moveLeft = mv.hasActiveMoveInput ? mv.lastMoveLeft : 0;
          t.movingBackward = mv.movingBackward;
          t.previewClipId = null;
          t.health = mv.health;
          t.maxHealth = mv.maxHealth;
          t.recentDamage = mv.recentDamage;
          t.wasted = mv.wasted;
          t.stamina = mv.stamina;
          t.maxStamina = MAX_STAMINA;
          t.fatStage = phys.fatStage;
          t.fitStage = phys.fitStage;
          t.buildTitle = phys.buildTitle;
          t.crouching = mv.crouching;
          t.grounded = mv.grounded;
          t.surface = mv.currentSurface;
          t.altitude = mv.pos.y;
          t.facingDeg = Math.round(deg);
          t.pointerLocked = this.pointerLocked;
          t.combatGuardActive = combat.attackModeActive || combat.punchTimer > 0;
          t.combatRangeLabel = combatRangeLabel;
          t.lastStrikeType = combat.lastStrikeLandedType;
          t.lastHitPart = combat.lastStrikeLandedPart;
          t.lastStrikeDamage = combat.lastStrikeLandedDamage;
          t.combatComboCount = combat.combatComboCount;
          t.combatComboDamage = combat.combatComboDamage;
          t.landRollKind = mv.landRollKind;
          t.rollJumpPrimed = mv.rollJumpQueued;
          t.ragdollMode = ragMode;
          t.ragdollVulnerability = ragVuln;
          t.dialoguePrompt = this.currentDialoguePrompt;
        }
        this.emitTelemetryIfChanged(this.telemetrySnap);
      }
    }

    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.cleanupFns.forEach((fn) => fn());
    for (let i = 0; i < this.npcActors.length; i++) {
      this.npcActors[i].dispose();
    }
    this.playerActor?.dispose();
    this.impactFxGeos.forEach((g) => g.dispose());
    this.impactFxMats.forEach((m) => m.dispose());
    this.world.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    if (this.lockDotEl && this.lockDotEl.parentElement === this.container) {
      this.container.removeChild(this.lockDotEl);
    }
    if (this.staminaWheelEl && this.staminaWheelEl.parentElement === this.container) {
      this.container.removeChild(this.staminaWheelEl);
    }
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
