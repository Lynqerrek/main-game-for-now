import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Heart,
  Keyboard,
  RotateCcw,
  Zap,
} from 'lucide-react';
import { getPhysiqueModifiers } from '../game/physique';
import {
  ControlScheme,
  ControllerSettings,
  DialogueAction,
  HitBodyPart,
  HudTelemetry,
  MovementState,
  PunchStrikeType,
} from '../game/types';

interface HudOverlayProps {
  telemetry: HudTelemetry;
  settings: ControllerSettings;
  contextLost: boolean;
  onUpdateSettings: (next: Partial<ControllerSettings>) => void;
  onResetPlayer: () => void;
  onDialogueAction: (action: DialogueAction) => void;
}

const STATE_LABELS: Record<MovementState, string> = {
  IDLE: 'Idle',
  IDLE_QUIRK: 'Idle Quirk',
  WALK: 'Walk',
  RUN: 'Run',
  SPRINT: 'Sprint (Hold)',
  TAP_SPRINT: 'Tap-Sprint',
  SKID_TURN: '180° Skid Pivot',
  EXHAUSTED: 'Exhausted',
  EXHAUSTED_WALK: 'Exhausted Walk',
  CROUCH_IDLE: 'Crouched',
  CROUCH_WALK: 'Crouch Sneak',
  JUMP_LAUNCH: 'Jump Launch',
  JUMP: 'Jump Glide',
  FALL: 'Airborne Fall',
  CLIMB: 'Ledge Climb',
  CLIMB_VAULT: 'Fence Vault',
  LADDER_CLIMB: 'Ladder Climb',
  LAND_HARD: 'Parkour Roll',
  WALL_SLAM: 'Wall Impact',
  RAGDOLL_FALL: 'Ragdoll',
};

const STRIKE_LABELS: Record<PunchStrikeType, string> = {
  JAB: 'Lead Jab',
  RIGHT_CROSS: 'Rear Cross',
  RIGHT_BODY_CROSS: 'Body Cross',
  LEFT_HOOK: 'Left Hook',
  RIGHT_HOOK: 'Right Hook',
  LEFT_BODY_HOOK: 'Left Body Hook',
  RIGHT_BODY_HOOK: 'Right Body Hook',
  LEFT_SHOVEL_HOOK: 'Shovel Hook',
  LEFT_UPPERCUT: 'Left Uppercut',
  RIGHT_UPPERCUT: 'Right Uppercut',
  LEFT_OVERHAND: 'Left Overhand',
  RIGHT_OVERHAND: 'Right Overhand',
  LEFT_DOWN_BACKFIST: 'Left Backfist Drop',
  RIGHT_DOWN_BACKFIST: 'Right Backfist Drop',
  LEFT_ELBOW: 'Left Elbow',
  RIGHT_ELBOW: 'Right Elbow',
  FRONT_PUSH_KICK: 'Right Push Kick',
  LEFT_FRONT_PUSH_KICK: 'Left Push Kick',
  ROUNDHOUSE_KICK: 'Right Roundhouse',
  LEFT_ROUNDHOUSE_KICK: 'Left Roundhouse',
  LOW_LEG_KICK: 'Right Low Kick',
  LEFT_LOW_LEG_KICK: 'Left Low Kick',
  CLINCH_KNEE: 'Right Knee',
  LEFT_CLINCH_KNEE: 'Left Knee',
  STOMP: 'Right Stomp',
  LEFT_STOMP: 'Left Stomp',
};

const BODY_PART_LABELS: Record<HitBodyPart, string> = {
  HEAD: 'Head',
  CHEST: 'Chest',
  STOMACH: 'Body',
  L_ARM: 'Lead Arm',
  R_ARM: 'Rear Arm',
  L_LEG: 'Lead Leg',
  R_LEG: 'Rear Leg',
};

function getDirectionSuffix(moveFwd: number, moveLeft: number): string {
  const f = moveFwd > 0.3 ? 'Fwd' : moveFwd < -0.3 ? 'Back' : '';
  const s = moveLeft > 0.3 ? 'Left' : moveLeft < -0.3 ? 'Right' : '';
  if (f && s) return `${f}-${s}`;
  return f || s;
}

interface CoreRingProps {
  label: string;
  valueText: string;
  ratio: number;
  ringColor: string;
  icon: React.ReactNode;
}

const CORE_R = 14;
const CORE_CIRC = 2 * Math.PI * CORE_R;

const CoreRing: React.FC<CoreRingProps> = ({
  label,
  valueText,
  ratio,
  ringColor,
  icon,
}) => {
  const clamped = Math.max(0, Math.min(1, ratio));
  const offset = CORE_CIRC * (1 - clamped);
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#191613] shadow-inner">
        <svg
          className="h-9 w-9 -rotate-90"
          viewBox="0 0 36 36"
          aria-hidden="true"
        >
          <circle
            cx="18"
            cy="18"
            r={CORE_R}
            fill="none"
            stroke="rgba(229, 213, 184, 0.16)"
            strokeWidth="2.5"
          />
          <circle
            cx="18"
            cy="18"
            r={CORE_R}
            fill="none"
            stroke={ringColor}
            strokeWidth="2.75"
            strokeLinecap="butt"
            strokeDasharray={CORE_CIRC}
            strokeDashoffset={offset}
            className="transition-[stroke-dashoffset] duration-100"
          />
        </svg>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {icon}
        </div>
      </div>
      <div className="leading-tight">
        <div className="text-[10px] font-medium tracking-wide text-[#b8ad9b]">
          {label}
        </div>
        <div className="font-mono-tabular text-xs font-semibold text-[#f3ede0]">
          {valueText}
        </div>
      </div>
    </div>
  );
};

const KeymapPanel = React.memo<{
  sprintKeyLabel: string;
  jumpKeyLabel: string;
  onClose: () => void;
}>(({ sprintKeyLabel, jumpKeyLabel, onClose }) => (
  <div className="pointer-events-auto mb-2.5 w-full max-w-[840px] rounded-sm border border-[#e5d5b8]/22 bg-[#11100f]/95 px-4 py-3 text-xs text-[#e7dfd0] shadow-2xl">
    <div className="mb-2 flex items-center justify-between border-b border-[#e5d5b8]/14 pb-1.5">
      <span className="font-display text-sm font-semibold tracking-wider text-[#f3ede0]">
        Controls &amp; Mechanics
      </span>
      <button
        type="button"
        onClick={onClose}
        className="rounded-sm border border-[#e5d5b8]/20 px-2.5 py-0.5 text-xs text-[#d6ccb9] hover:bg-[#e5d5b8]/10 hover:text-[#f3ede0] focus-visible:outline-2 focus-visible:outline-[#d4a34a] whitespace-nowrap shrink-0"
      >
        Close
      </button>
    </div>
    <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">W / A / D</span>
        <span className="text-[#b8ad9b]"> · Walk / Jog / Strafe</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">S / Down</span>
        <span className="text-[#b8ad9b]"> · Walk Back</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">Hold {sprintKeyLabel}</span>
        <span className="text-[#b8ad9b]"> · Sprint</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">Tap {sprintKeyLabel}</span>
        <span className="text-[#b8ad9b]"> · Hyper-Sprint (10.0)</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">{jumpKeyLabel}</span>
        <span className="text-[#b8ad9b]"> · Jump / Climb / Vault</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">C + WASD</span>
        <span className="text-[#b8ad9b]"> · Crouch &amp; Sneak</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">Alt / Caps</span>
        <span className="text-[#b8ad9b]"> · Walk</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">Mouse / Scroll</span>
        <span className="text-[#b8ad9b]"> · Orbit &amp; Zoom</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">Space / Air Auto</span>
        <span className="text-[#b8ad9b]"> · Ladder (W/S · C Drop)</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">Hold RMB + LMB</span>
        <span className="text-[#b8ad9b]"> · Guard &amp; Punches</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">F (or RMB + F)</span>
        <span className="text-[#b8ad9b]"> · Kicks &amp; Knee</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">RMB + {jumpKeyLabel} + WASD</span>
        <span className="text-[#b8ad9b]"> · Combat Roll</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">Hold RMB + 1–4</span>
        <span className="text-[#b8ad9b]"> · Greet, Talk, Defuse, Antagonize, Threaten</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">E</span>
        <span className="text-[#b8ad9b]"> · Sit / Stand on Bench</span>
      </div>
      <div>
        <span className="font-mono-tabular text-[#d4a34a]">G</span>
        <span className="text-[#b8ad9b]"> · Ragdoll / Stand Up</span>
      </div>
    </div>
  </div>
));

const ACTION_ROW_STYLES: Record<DialogueAction, string> = {
  GREET:
    'border-[#e5d5b8]/18 bg-[#191714]/88 text-[#f3ede0] hover:border-[#e5d5b8]/50 hover:bg-[#e5d5b8]/12',
  SMALL_TALK:
    'border-[#e5d5b8]/18 bg-[#191714]/88 text-[#f3ede0] hover:border-[#d4a34a]/55 hover:bg-[#d4a34a]/12',
  DEFUSE:
    'border-sky-300/25 bg-[#131920]/90 text-[#f0f9ff] hover:border-sky-300/60 hover:bg-sky-500/16',
  BREAK_UP_FIGHT:
    'border-sky-300/35 bg-[#131c24]/92 text-[#f0f9ff] hover:border-sky-300/65 hover:bg-sky-500/18',
  DISMISS_NPC:
    'border-[#e5d5b8]/22 bg-[#191714]/88 text-[#e7dfd0] hover:border-[#e5d5b8]/55 hover:bg-[#e5d5b8]/12',
  TAUNT:
    'border-amber-500/30 bg-[#201812]/90 text-[#fef3c7] hover:border-amber-400/65 hover:bg-amber-500/16',
  ANTAGONIZE:
    'border-amber-500/30 bg-[#201812]/90 text-[#fef3c7] hover:border-amber-400/65 hover:bg-amber-500/16',
  THREATEN:
    'border-[#c93434]/45 bg-[#241212]/92 text-[#fef2f2] hover:border-[#ef4444]/75 hover:bg-[#c93434]/22',
  ORDER_FOLLOW:
    'border-emerald-400/30 bg-[#121c17]/92 text-[#ecfdf5] hover:border-emerald-300/65 hover:bg-emerald-500/18',
  ORDER_SIT:
    'border-[#d4a34a]/35 bg-[#1b1712]/92 text-[#fef3c7] hover:border-[#d4a34a]/70 hover:bg-[#d4a34a]/18',
  ORDER_HANDS_UP:
    'border-sky-300/35 bg-[#131920]/92 text-[#f0f9ff] hover:border-sky-300/65 hover:bg-sky-500/18',
  ORDER_STOP:
    'border-[#e5d5b8]/24 bg-[#191714]/90 text-[#e7dfd0] hover:border-[#e5d5b8]/55 hover:bg-[#e5d5b8]/14',
};

const ACTION_KEYCAP_STYLES: Record<DialogueAction, string> = {
  GREET: 'border-[#e5d5b8]/35 text-[#f3ede0]',
  SMALL_TALK: 'border-[#d4a34a]/45 text-[#e5c17b]',
  DEFUSE: 'border-sky-300/45 text-sky-200',
  BREAK_UP_FIGHT: 'border-sky-300/50 text-sky-200',
  DISMISS_NPC: 'border-[#e5d5b8]/35 text-[#e7dfd0]',
  TAUNT: 'border-amber-400/50 text-amber-200',
  ANTAGONIZE: 'border-amber-400/50 text-amber-200',
  THREATEN: 'border-[#ef4444]/60 text-red-200',
  ORDER_FOLLOW: 'border-emerald-400/50 text-emerald-200',
  ORDER_SIT: 'border-[#d4a34a]/50 text-[#e5c17b]',
  ORDER_HANDS_UP: 'border-sky-300/50 text-sky-200',
  ORDER_STOP: 'border-[#e5d5b8]/35 text-[#e7dfd0]',
};

function getMoodTextColor(moodLabel: string): string {
  if (moodLabel === 'Hostile' || moodLabel === 'Fighting' || moodLabel === 'Brawl' || moodLabel === 'Betrayed') {
    return 'text-red-300';
  }
  if (moodLabel.startsWith('Captive')) {
    return 'text-amber-300';
  }
  if (moodLabel === 'Confronting' || moodLabel === 'Downed' || moodLabel === 'Getting Up') {
    return 'text-amber-300';
  }
  if (moodLabel.startsWith('Following')) {
    return 'text-emerald-300';
  }
  if (
    moodLabel === 'Scared' ||
    moodLabel === 'Cornered' ||
    moodLabel === 'Yielding' ||
    moodLabel === 'Obeying' ||
    moodLabel.startsWith('Sitting') ||
    moodLabel.startsWith('Hands Up')
  ) {
    return 'text-sky-300';
  }
  if (moodLabel === 'Wary' || moodLabel === 'Watching') return 'text-[#e5c17b]';
  return 'text-[#b8ad9b]';
}

export const HudOverlay: React.FC<HudOverlayProps> = React.memo(({
  telemetry,
  settings,
  contextLost,
  onUpdateSettings,
  onResetPlayer,
  onDialogueAction,
}) => {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showKeymap, setShowKeymap] = useState(false);

  const handleCloseKeymap = useCallback(() => setShowKeymap(false), []);
  const handleToggleKeymap = useCallback(() => setShowKeymap((prev) => !prev), []);
  const handleToggleDock = useCallback(() => setDockCollapsed((prev) => !prev), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'KeyH') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const sprintKeyLabel = settings.controlScheme === 'modern' ? 'Shift' : 'Space';
  const jumpKeyLabel = settings.controlScheme === 'modern' ? 'Space' : 'Shift';
  const phys = useMemo(
    () => getPhysiqueModifiers(settings.muscle, settings.fat),
    [settings.muscle, settings.fat]
  );

  const healthRatio = Math.max(0, Math.min(1, telemetry.health / Math.max(1, telemetry.maxHealth)));
  const staminaRatio = settings.infiniteStamina
    ? 1
    : Math.max(0, Math.min(1, telemetry.stamina / Math.max(1, telemetry.maxStamina)));
  const sprintRatio = Math.max(0, Math.min(1, telemetry.sprintMeter / 10));

  const healthRingColor =
    telemetry.health <= 25 ? '#ef4444' : telemetry.health <= 55 ? '#d97706' : '#c93434';
  const staminaRingColor =
    settings.infiniteStamina
      ? '#60a5fa'
      : staminaRatio <= 0.25
      ? '#ef4444'
      : staminaRatio <= 0.55
      ? '#d97706'
      : '#38bdf8';
  const sprintRingColor = telemetry.sprintMeter > 5.0 ? '#d4a34a' : '#b8ad9b';

  const dirSuffix =
    telemetry.state === 'WALK' ||
    telemetry.state === 'CROUCH_WALK' ||
    telemetry.state === 'RUN' ||
    telemetry.state === 'EXHAUSTED_WALK'
      ? getDirectionSuffix(telemetry.moveFwd, telemetry.moveLeft)
      : '';

  const rollKindLabel =
    telemetry.landRollKind === 'COMBAT_FWD'
      ? 'Combat Roll · Fwd'
      : telemetry.landRollKind === 'COMBAT_BACK'
      ? 'Combat Roll · Back'
      : telemetry.landRollKind === 'COMBAT_LEFT'
      ? 'Combat Roll · Left'
      : telemetry.landRollKind === 'COMBAT_RIGHT'
      ? 'Combat Roll · Right'
      : 'Parkour Roll';

  const stateDisplayLabel =
    telemetry.state === 'RAGDOLL_FALL' && telemetry.ragdollMode === 'GET_UP'
      ? 'Ragdoll · Getting Up'
      : telemetry.state === 'LAND_HARD'
      ? rollKindLabel
      : (telemetry.state === 'JUMP' || telemetry.state === 'FALL') && telemetry.rollJumpPrimed
      ? 'Roll Jump · Dive'
      : dirSuffix
      ? `${STATE_LABELS[telemetry.state]} · ${dirSuffix}`
      : STATE_LABELS[telemetry.state];

  const showRagdollMeter =
    !telemetry.wasted &&
    (telemetry.ragdollMode === 'GET_UP' || telemetry.ragdollMode === 'LIMP');
  const ragdollVuln = Math.max(0, Math.min(1, telemetry.ragdollVulnerability ?? 0));
  const ragdollPct = Math.round(ragdollVuln * 100);
  const ragdollBarColor =
    telemetry.ragdollMode === 'LIMP'
      ? 'bg-amber-500'
      : ragdollVuln > 0.6
      ? 'bg-[#c93434]'
      : ragdollVuln > 0.25
      ? 'bg-[#d4a34a]'
      : 'bg-[#e5d5b8]';
  const ragdollTextColor =
    telemetry.ragdollMode === 'LIMP'
      ? 'text-amber-300'
      : ragdollVuln > 0.6
      ? 'text-red-300'
      : ragdollVuln > 0.25
      ? 'text-[#e5c17b]'
      : 'text-[#f3ede0]';

  const crosshairFill =
    telemetry.crosshairTone === 'hostile'
      ? '#ef4444'
      : telemetry.crosshairTone === 'friendly'
      ? '#86efac'
      : '#f3ede0';
  const showCrosshairTicks = Boolean(telemetry.combatGuardActive || telemetry.dialoguePrompt);

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-5">
      {/* RDR2-Style Centered Reticle with Crisp Dark Outline */}
      {!telemetry.wasted && !telemetry.previewClipId && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
        >
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            className="block"
          >
            {showCrosshairTicks && (
              <g strokeLinecap="butt">
                {/* Dark crisp outline under-stroke */}
                <path
                  d="M14 3.5 V8 M14 20 V24.5 M3.5 14 H8 M20 14 H24.5"
                  stroke="#0b0a09"
                  strokeWidth="3.2"
                  strokeOpacity="0.9"
                />
                {/* Inner tinted reticle ticks */}
                <path
                  d="M14 4 V8 M14 20 V24 M4 14 H8 M20 14 H24"
                  stroke={crosshairFill}
                  strokeWidth="1.4"
                  strokeOpacity="0.92"
                />
              </g>
            )}
            {/* Center dot with crisp dark outline */}
            <circle
              cx="14"
              cy="14"
              r="2.2"
              fill={crosshairFill}
              stroke="#0b0a09"
              strokeWidth="1.35"
            />
          </svg>
        </div>
      )}

      {/* Subtle Fall-Damage Vignette Flash */}
      {(telemetry.recentDamage > 0 || telemetry.wasted) && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 transition-opacity duration-200"
          style={{
            background:
              'radial-gradient(circle at center, transparent 48%, rgba(135, 22, 22, 0.55) 100%)',
            opacity: telemetry.wasted ? 0.96 : Math.min(0.85, 0.28 + telemetry.recentDamage / 45),
          }}
        />
      )}

      {/* Top Row: RDR2 Core Ledger (Left) + Close Quarters Card (Right) */}
      <div className="flex items-start justify-between gap-4">
        <div className="pointer-events-auto max-w-md rounded-sm border border-[#e5d5b8]/22 bg-[#11100f]/92 px-4 py-3 text-[#f3ede0] shadow-2xl">
          <div className="flex items-baseline justify-between gap-6 border-b border-[#e5d5b8]/14 pb-2">
            <h1 className="font-display text-sm font-bold tracking-wider text-[#f3ede0] whitespace-nowrap">
              URA: Unauthorized Rooftop Access
            </h1>
            <span className="font-mono-tabular text-xs font-medium text-[#e5c17b] whitespace-nowrap">
              {stateDisplayLabel}
            </span>
          </div>

          {/* RDR2 Core Rings: Health, Stamina & Sprint */}
          <div className="mt-2.5 grid grid-cols-3 gap-3">
            <CoreRing
              label="Health"
              valueText={
                telemetry.recentDamage > 0
                  ? `${Math.round(telemetry.health)} (-${telemetry.recentDamage})`
                  : `${Math.round(telemetry.health)}/${telemetry.maxHealth}`
              }
              ratio={healthRatio}
              ringColor={healthRingColor}
              icon={
                <Heart
                  className={`h-3.5 w-3.5 ${
                    telemetry.health <= 25 ? 'text-red-400' : 'text-[#e5d5b8]'
                  }`}
                />
              }
            />

            <CoreRing
              label="Stamina"
              valueText={
                settings.infiniteStamina
                  ? '∞'
                  : `${Math.round(telemetry.stamina)}/${telemetry.maxStamina}`
              }
              ratio={staminaRatio}
              ringColor={staminaRingColor}
              icon={
                <Zap
                  className={`h-3.5 w-3.5 ${
                    !settings.infiniteStamina && staminaRatio <= 0.25
                      ? 'text-red-400'
                      : 'text-sky-300'
                  }`}
                />
              }
            />

            <CoreRing
              label="Sprint"
              valueText={`${telemetry.sprintMeter.toFixed(1)}/10`}
              ratio={sprintRatio}
              ringColor={sprintRingColor}
              icon={<Eye className="h-3.5 w-3.5 text-[#d4a34a]" />}
            />
          </div>

          {showRagdollMeter && (
            <div className="mt-2.5 border-t border-[#e5d5b8]/12 pt-2">
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 text-[#e7dfd0]">
                  <span>Balance Recovery</span>
                  <span aria-hidden="true" className="text-[#8e8270]">·</span>
                  <span className={`text-[10px] font-medium ${ragdollTextColor}`}>
                    {telemetry.ragdollMode === 'GET_UP' ? 'Getting Up' : 'Lost Balance'}
                  </span>
                </span>
                <span className={`font-mono-tabular font-semibold ${ragdollTextColor}`}>
                  {ragdollPct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-xs border border-black/80 bg-black/75">
                <div
                  className={`h-full transition-transform duration-75 ${ragdollBarColor}`}
                  style={{
                    width: '100%',
                    transform: `scaleX(${ragdollVuln})`,
                    transformOrigin: 'left center',
                  }}
                />
              </div>
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-t border-[#e5d5b8]/12 pt-1.5 text-[11px] text-[#b8ad9b]">
            <div className="flex items-center gap-x-2 font-mono-tabular">
              <span>{telemetry.speed.toFixed(2)} m/s</span>
              <span aria-hidden="true" className="text-[#6e6456]">·</span>
              <span>Alt {telemetry.altitude.toFixed(2)}m</span>
              <span aria-hidden="true" className="text-[#6e6456]">·</span>
              <span>{telemetry.facingDeg}°</span>
            </div>
            <span className="text-[#8e8270]">
              {telemetry.pointerLocked ? 'Mouse-Look (Esc)' : 'Hold RMB near NPC to Talk'}
            </span>
          </div>
        </div>

        {/* RDR2 Contextual Melee / Standoff Card */}
        {(telemetry.combatGuardActive ||
          (telemetry.combatComboCount ?? 0) > 0 ||
          (telemetry.lastStrikeDamage ?? 0) > 0) && (
          <div className="pointer-events-auto min-w-[244px] max-w-xs rounded-sm border border-[#e5d5b8]/22 bg-[#11100f]/92 px-3.5 py-2.5 text-[#f3ede0] shadow-2xl">
            <div className="flex items-baseline justify-between gap-3 border-b border-[#e5d5b8]/14 pb-1.5">
              <span className="font-display text-xs font-bold tracking-wider text-[#f3ede0]">
                Close Quarters
              </span>
              <span className="font-mono-tabular text-[11px] font-medium text-[#e5c17b]">
                {telemetry.combatRangeLabel ?? 'Shadowboxing'}
              </span>
            </div>

            <div className="mt-2 flex items-baseline justify-between gap-4 text-xs">
              {telemetry.lastStrikeType && telemetry.lastHitPart && (telemetry.lastStrikeDamage ?? 0) > 0 ? (
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-[#f3ede0]">
                    {STRIKE_LABELS[telemetry.lastStrikeType]}
                  </span>
                  <span aria-hidden="true" className="text-[#6e6456]">·</span>
                  <span className="text-[#b8ad9b]">
                    {BODY_PART_LABELS[telemetry.lastHitPart]}
                  </span>
                </div>
              ) : (
                <span className="text-[#b8ad9b]">Guard Up · Ready</span>
              )}

              {(telemetry.lastStrikeDamage ?? 0) > 0 && (
                <span className="font-mono-tabular text-[11px] font-semibold text-red-300">
                  {telemetry.lastStrikeDamage} DMG
                </span>
              )}
            </div>

            {(telemetry.combatComboCount ?? 0) > 0 && (
              <div className="mt-1.5 flex items-center justify-between border-t border-[#e5d5b8]/12 pt-1.5 text-[11px]">
                <span className="font-mono-tabular font-semibold text-[#e5c17b]">
                  {telemetry.combatComboCount}x Combo
                </span>
                <span className="font-mono-tabular text-[#d6ccb9]">
                  {telemetry.combatComboDamage} Total DMG
                </span>
              </div>
            )}

            <div className="mt-1.5 text-[10px] text-[#8e8270]">
              LMB Strike · F Kick · RMB + 1–4 Talk
            </div>
          </div>
        )}
      </div>

      {/* Downed Overlay */}
      {telemetry.wasted && (
        <div className="pointer-events-auto mx-auto flex flex-col items-center gap-2.5 rounded-sm border border-[#c93434]/45 bg-[#100e0d]/94 px-10 py-5 shadow-2xl">
          <div className="h-px w-36 bg-[#c93434]/60" />
          <span className="font-display text-4xl font-bold tracking-[0.22em] text-[#c93434] uppercase">
            Knocked Out
          </span>
          <div className="h-px w-36 bg-[#c93434]/60" />
          <button
            type="button"
            onClick={onResetPlayer}
            className="mt-1 rounded-sm border border-[#e5d5b8]/35 bg-[#1d1816] px-6 py-1.5 text-xs font-semibold tracking-wide text-[#f3ede0] hover:bg-[#e5d5b8]/15 focus-visible:outline-2 focus-visible:outline-[#d4a34a] whitespace-nowrap shrink-0"
          >
            Respawn
          </button>
          <span className="text-[11px] text-[#b8ad9b]">
            Click Respawn or press Enter / Space
          </span>
        </div>
      )}

      {/* WebGL Context Lost Banner */}
      {contextLost && (
        <div className="pointer-events-auto mx-auto rounded-sm border border-[#d4a34a]/45 bg-[#11100f]/95 px-4 py-2 text-sm text-[#e5c17b]">
          Graphics context paused. Waiting for WebGL recovery.
        </div>
      )}

      {/* Rope Hand-Tying Prompt for Captives */}
      {telemetry.captivePrompt && !telemetry.wasted && !telemetry.previewClipId && (
        <div className="pointer-events-none fixed bottom-28 left-1/2 z-20 -translate-x-1/2 rounded-sm border border-[#d4a34a]/55 bg-[#100f0e]/95 px-3.5 py-1.5 text-xs font-medium text-[#f3ede0] shadow-xl flex items-center gap-2">
          <span className="rounded-xs border border-[#d4a34a]/70 bg-black/60 px-1.5 py-0.5 font-mono-tabular text-[11px] font-semibold text-[#e5c17b]">
            E
          </span>
          <span>{telemetry.captivePrompt.label}</span>
        </div>
      )}

      {/* Bench Interaction Prompt */}
      {telemetry.benchPrompt && !telemetry.captivePrompt && !telemetry.dialoguePrompt && !telemetry.wasted && !telemetry.previewClipId && (
        <div className="pointer-events-none fixed bottom-28 left-1/2 z-20 -translate-x-1/2 rounded-sm border border-[#e5d5b8]/30 bg-[#100f0e]/92 px-3.5 py-1.5 text-xs font-medium text-[#f3ede0] shadow-xl flex items-center gap-2">
          <span className="rounded-xs border border-[#d4a34a]/55 bg-black/50 px-1.5 py-0.5 font-mono-tabular text-[11px] font-semibold text-[#e5c17b]">
            E
          </span>
          <span>{telemetry.benchPrompt.label}</span>
        </div>
      )}

      {/* RDR2-Style Contextual NPC Interaction Ledger (Bottom-Right when holding RMB near an NPC) */}
      {telemetry.dialoguePrompt && !telemetry.wasted && !telemetry.previewClipId && (
        <div
          onContextMenu={(e) => e.preventDefault()}
          className="pointer-events-auto fixed right-5 bottom-28 z-20 w-[274px] rounded-sm border border-[#e5d5b8]/28 bg-[#100f0e]/95 px-3.5 py-3 text-[#f3ede0] shadow-2xl"
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-display text-sm font-bold tracking-wider text-[#f3ede0] truncate">
              {telemetry.dialoguePrompt.targetName}
            </span>
            <span className="font-mono-tabular text-[11px] text-[#b8ad9b] whitespace-nowrap shrink-0">
              {telemetry.dialoguePrompt.distance.toFixed(1)}m
            </span>
          </div>

          <div className="mt-0.5 flex items-center gap-1.5 border-b border-[#e5d5b8]/15 pb-2 text-[11px] text-[#b8ad9b]">
            <span>{telemetry.dialoguePrompt.personalityLabel}</span>
            <span aria-hidden="true" className="text-[#6e6456]">·</span>
            <span className={getMoodTextColor(telemetry.dialoguePrompt.moodLabel)}>
              {telemetry.dialoguePrompt.moodLabel}
            </span>
          </div>

          <div className="mt-2.5 flex flex-col gap-1.5">
            {telemetry.dialoguePrompt.options.map((opt) => (
              <button
                key={`${opt.slot}-${opt.action}`}
                type="button"
                disabled={opt.disabled}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => onDialogueAction(opt.action)}
                className={`flex items-center justify-between rounded-sm border px-2.5 py-1.5 text-left text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#d4a34a] disabled:cursor-not-allowed disabled:opacity-45 ${ACTION_ROW_STYLES[opt.action]}`}
              >
                <span>{opt.label}</span>
                <span
                  className={`rounded-xs border bg-black/45 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold leading-none ${ACTION_KEYCAP_STYLES[opt.action]}`}
                >
                  {opt.keyHint}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible Bottom Control Dock (RDR2 Charcoal & Brass Ledger) */}
      <div className="pointer-events-none flex flex-col items-center">
        {showKeymap && !dockCollapsed && (
          <KeymapPanel
            sprintKeyLabel={sprintKeyLabel}
            jumpKeyLabel={jumpKeyLabel}
            onClose={handleCloseKeymap}
          />
        )}

        <button
          type="button"
          onClick={handleToggleDock}
          className="pointer-events-auto flex items-center gap-1.5 rounded-t-sm border border-b-0 border-[#e5d5b8]/22 bg-[#11100f]/95 px-3 py-1 text-xs font-medium text-[#d6ccb9] hover:text-[#f3ede0] focus-visible:outline-2 focus-visible:outline-[#d4a34a] whitespace-nowrap shrink-0"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Show Controls (H)</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Hide Controls (H)</span>
            </>
          )}
        </button>

        <div
          className={`pointer-events-auto w-full max-w-[840px] rounded-sm border border-[#e5d5b8]/22 bg-[#11100f]/95 px-4 py-3 text-[#f3ede0] shadow-2xl transition-all duration-200 ${
            dockCollapsed
              ? 'pointer-events-none translate-y-6 opacity-0 h-0 overflow-hidden py-0 border-0'
              : 'translate-y-0 opacity-100'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            {/* Body Stats & Physique Readout (Zero-Pill Inline Text) */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-2 text-xs text-[#d6ccb9] whitespace-nowrap">
                <span>Fit</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={settings.muscle}
                  onChange={(e) => onUpdateSettings({ muscle: Number(e.target.value) })}
                  className="sa-slider w-20"
                />
                <span className="font-mono-tabular w-6 text-right text-[#b8ad9b]">
                  {settings.muscle}
                </span>
                <span className="text-[11px] font-medium text-[#e5c17b]">
                  · {phys.fitStage}
                </span>
              </label>

              <label className="flex items-center gap-2 text-xs text-[#d6ccb9] whitespace-nowrap">
                <span>Fat</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={settings.fat}
                  onChange={(e) => onUpdateSettings({ fat: Number(e.target.value) })}
                  className="sa-slider w-20"
                />
                <span className="font-mono-tabular w-6 text-right text-[#b8ad9b]">
                  {settings.fat}
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    phys.debuffActive ? 'text-red-300' : 'text-[#b8ad9b]'
                  }`}
                >
                  · {phys.fatStage}
                </span>
              </label>

              {(phys.fitSpeedBoostActive || phys.debuffActive || phys.debuffCanceledByFit) && (
                <span className="text-[11px] font-medium text-[#8e8270] whitespace-nowrap">
                  {phys.debuffActive
                    ? `Heavy (${Math.round(phys.moveSpeedMult * 100)}%)`
                    : phys.debuffCanceledByFit
                    ? 'Fit Offsets Weight'
                    : `Agile (+${Math.round((phys.moveSpeedMult - 1) * 100)}%)`}
                </span>
              )}
            </div>

            {/* Control Scheme & Utility Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-sm border border-[#e5d5b8]/15 bg-black/50 p-1">
                {(['modern', 'classic_sa'] as ControlScheme[]).map((scheme) => (
                  <button
                    key={scheme}
                    type="button"
                    onClick={() => onUpdateSettings({ controlScheme: scheme })}
                    className={`rounded-xs px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#d4a34a] ${
                      settings.controlScheme === scheme
                        ? 'bg-[#e5d5b8] text-[#11100f]'
                        : 'text-[#d6ccb9] hover:bg-[#e5d5b8]/10 hover:text-[#f3ede0]'
                    }`}
                  >
                    {scheme === 'modern' ? 'Modern Keys' : 'Classic Keys'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({ infiniteStamina: !settings.infiniteStamina })
                }
                className={`rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#d4a34a] ${
                  settings.infiniteStamina
                    ? 'border-[#d4a34a]/70 bg-[#d4a34a]/18 text-[#f3ede0]'
                    : 'border-[#e5d5b8]/18 bg-[#191714] text-[#d6ccb9] hover:bg-[#e5d5b8]/10'
                }`}
              >
                {settings.infiniteStamina ? 'Infinite Stamina' : 'Real Stamina'}
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({ autoCenterCamera: !settings.autoCenterCamera })
                }
                className={`rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#d4a34a] ${
                  settings.autoCenterCamera
                    ? 'border-[#e5d5b8]/40 bg-[#e5d5b8]/14 text-[#f3ede0]'
                    : 'border-[#e5d5b8]/18 bg-[#191714] text-[#9c907e] hover:bg-[#e5d5b8]/10'
                }`}
              >
                Auto-Follow Cam
              </button>

              <button
                type="button"
                onClick={handleToggleKeymap}
                className={`flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#d4a34a] ${
                  showKeymap
                    ? 'border-[#d4a34a]/70 bg-[#d4a34a]/18 text-[#f3ede0]'
                    : 'border-[#e5d5b8]/18 bg-[#191714] text-[#d6ccb9] hover:bg-[#e5d5b8]/10'
                }`}
              >
                <Keyboard className="h-3.5 w-3.5" />
                <span>Controls</span>
              </button>

              <button
                type="button"
                onClick={onResetPlayer}
                aria-label="Reset player position"
                className="flex items-center gap-1 rounded-sm border border-[#e5d5b8]/18 bg-[#191714] px-2.5 py-1 text-xs font-medium text-[#d6ccb9] hover:bg-[#e5d5b8]/10 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#d4a34a]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
