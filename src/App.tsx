/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { HudOverlay } from './components/HudOverlay';
import { SanAndreasController } from './game/controller';
import { ControllerSettings, DialogueAction, HudTelemetry } from './game/types';

const INITIAL_SETTINGS: ControllerSettings = {
  muscle: 67,
  fat: 41,
  controlScheme: 'modern',
  infiniteStamina: false,
  autoCenterCamera: true,
  cameraDistance: 3.8,
  language: 'en',
};

const INITIAL_TELEMETRY: HudTelemetry = {
  language: 'en',
  state: 'IDLE',
  moveBlendRatio: 0,
  sprintMeter: 0,
  speed: 0,
  verticalSpeed: 0,
  moveFwd: 0,
  moveLeft: 0,
  movingBackward: false,
  previewClipId: null,
  health: 114,
  maxHealth: 114,
  recentDamage: 0,
  wasted: false,
  stamina: 230,
  maxStamina: 230,
  fatStage: 'Slightly Overweight',
  fitStage: 'Athletic',
  buildTitle: 'Balanced Street Build',
  crouching: false,
  grounded: true,
  surface: 'asphalt',
  altitude: 0.02,
  facingDeg: 270,
  pointerLocked: false,
  combatGuardActive: false,
  combatRangeLabel: undefined,
  lastStrikeType: null,
  lastHitPart: null,
  lastStrikeDamage: 0,
  combatComboCount: 0,
  combatComboDamage: 0,
  ragdollMode: null,
  ragdollVulnerability: 0,
  dialoguePrompt: null,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<SanAndreasController | null>(null);

  const [settings, setSettings] = useState<ControllerSettings>(INITIAL_SETTINGS);
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const controller = new SanAndreasController(
      mountEl,
      INITIAL_SETTINGS,
      (nextTelemetry) => setTelemetry(nextTelemetry),
      (lost) => setContextLost(lost)
    );
    controllerRef.current = controller;

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<ControllerSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      controllerRef.current?.updateSettings(patch);
      return next;
    });
  }, []);

  const handleResetPlayer = useCallback(() => {
    controllerRef.current?.resetPlayer();
  }, []);

  const handleDialogueAction = useCallback((action: DialogueAction) => {
    controllerRef.current?.triggerDialogueAction(action);
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#121316]">
      <div
        ref={canvasMountRef}
        className="h-full w-full cursor-crosshair"
        aria-label="URA 3D Movement Viewport"
      />

      <HudOverlay
        telemetry={telemetry}
        settings={settings}
        contextLost={contextLost}
        onUpdateSettings={handleUpdateSettings}
        onResetPlayer={handleResetPlayer}
        onDialogueAction={handleDialogueAction}
      />
    </main>
  );
}
