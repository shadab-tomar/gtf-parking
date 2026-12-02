"use client";

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import type { Action, CameraMode, Gear, Level } from "@/types/game";
import { activeBay, advanceDrive, createDriveState } from "@/lib/utils/driving";
import type { DriveState } from "@/lib/utils/driving";
import { DriveControls } from "@/components/ui/drive-controls";
import { CityLoading } from "@/components/ui/city-loading";
import { GameEntry } from "@/components/ui/game-entry";
import { GameHelp } from "@/components/ui/game-help";
import { Icon } from "@/components/ui/icon";
import { Garage } from "./garage";
import { ParkingAudio } from "@/lib/utils/parking-audio";
import { createEndlessTrial } from "@/lib/utils/endless-trials";
import { defaultGarage, garageKey, readGarage } from "@/lib/utils/garage";
import type { GarageState, VehicleSelection } from "@/types/vehicle";
import { cityDistricts, cityProgress } from "@/lib/utils/city-progress";
import { driveStep, movementKeys, readDriveInput } from "@/lib/utils/drive-controls";
import { parkingPrecision, sensorRange, type ParkingClearance } from "@/lib/utils/parking-assist";
import { ghostAt, ghostInterval, maxGhostSamples, readParkingRecord, saveParkingRecord, type GhostSample } from "@/lib/utils/parking-records";

const CityGame = lazy(() => import("./city-game"));
const cameras: CameraMode[] = ["Chase", "Overview", "Overhead", "Cabin"];
const progressKey = "parkline-ratings-v1";
const endlessProgressKey = "parkline-endless-v1";
const audioKey = "parkline-sound";
const routeHistoryKey = "parkline-course-history-v1";
const hapticsKey = "parkline-haptics-v1";

function loadCourseHistory() {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(routeHistoryKey) ?? "{}");
    return stored && typeof stored === "object"
      ? Object.fromEntries(Object.entries(stored).filter(([key, value]) => /^\d+$/.test(key) && typeof value === "string"))
      : {};
  } catch {
    return {};
  }
}

function prepareCourse(levels: Level[], index: number, history: Record<string, string>) {
  const { [index]: previous, ...played } = history;
  const generated = createEndlessTrial(levels, index + 1, { previous, excluded: new Set(Object.values(played)) });
  return { index, level: generated.level, signature: generated.signature };
}
const clearBumpers: ParkingClearance = { front: Infinity, rear: Infinity };

function sensorText(distance: number) {
  return Number.isFinite(distance) ? `${Math.max(0.1, distance).toFixed(1)} m` : "Clear";
}

function sensorState(distance: number) {
  return distance < 0.38 ? "near" : distance <= sensorRange ? "caution" : "clear";
}
type Overlay = "levels" | "pause" | "parked" | "failed" | null;
const impactNames = { wall: "Wall", car: "Parked car", barrier: "Barrier" } as const;

function difficulty(index: number) {
  if (index < 2) return "Beginner";
  if (index < 5) return "Intermediate";
  if (index < 8) return "Advanced";
  if (index >= 49) return "Master";
  if (index >= 19) return "Extreme";
  return "Expert";
}

function readRatings(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(progressKey) ?? "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => (
      typeof entry[1] === "number" && Number.isInteger(entry[1]) && entry[1] >= 1 && entry[1] <= 3
    )));
  } catch {
    return {};
  }
}

function readEndlessProgress() {
  try {
    const value = Number(localStorage.getItem(endlessProgressKey));
    return Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER - 100 ? value : 0;
  } catch { return 0; }
}

function formatTime(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function ParkingGame({ levels }: { levels: Level[] }) {
  const [{ index: levelIndex, level }, setTrial] = useState(() => ({ index: 0, level: levels[0] }));
  const [trialPage, setTrialPage] = useState(0);
  const [gear, setGear] = useState<Gear>("D");
  const [camera, setCamera] = useState<CameraMode>("Chase");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [soundReady, setSoundReady] = useState(false);
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>();
  const useHaptics = useRef(false);
  const [ghostAvailable, setGhostAvailable] = useState(false);
  const [ghostEnabled, setGhostEnabled] = useState(false);
  const useGhost = useRef(false);
  const [practice, setPractice] = useState(false);
  const practiceRun = useRef(false);
  const practiceCheckpoint = useRef<DriveState | null>(null);
  const [overlay, setOverlay] = useState<Overlay>("levels");
  const [started, setStarted] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [revision, setRevision] = useState(0);
  const [controlLayout, setControlLayout] = useState(0);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [endlessCleared, setEndlessCleared] = useState(0);
  const [cityOpen, setCityOpen] = useState(false);
  const [cityUnlock, setCityUnlock] = useState(0);
  const cityActive = useRef(false);
  const garageChoice = useRef(false);
  const [cityVehicle, setCityVehicle] = useState<VehicleSelection>();
  const [garage, setGarage] = useState(defaultGarage);
  const garageRef = useRef(garage);
  const [vehicle, setVehicle] = useState<VehicleSelection>(defaultGarage.cars.thar);
  const ratingsRef = useRef(ratings);
  const endlessProgress = useRef(0);
  const upcomingTrial = useRef<ReturnType<typeof prepareCourse> | null>(null);
  const courseHistory = useRef<Record<string, string>>({});
  const introUnlocked = levels.findLastIndex((trial) => Boolean(ratings[trial.id])) + 1;
  const lastUnlocked = introUnlocked === levels.length ? levels.length + endlessCleared : introUnlocked;
  const cleared = levels.filter((trial) => Boolean(ratings[trial.id])).length + endlessCleared;
  const finalTrial = levels[levels.length - 1].id;
  const city = cityProgress(levels.length, cleared - endlessCleared, Boolean(ratings[finalTrial]), endlessCleared);
  const pageStart = trialPage * levels.length;
  const lastPage = Math.floor(lastUnlocked / levels.length);
  const [view, setView] = useState(() => createDriveState(level.start));
  const [clearance, setClearance] = useState(clearBumpers);
  const [courseMessage, setCourseMessage] = useState("");
  const [resultStats, setResultStats] = useState<{ corrections: number; best: number; precision: number }>();
  const gameRoot = useRef<HTMLElement>(null);
  const entryTitle = useRef<HTMLHeadingElement>(null);
  const playfield = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const drive = useRef<DriveState>(view);
  const cameraRef = useRef<CameraMode>("Chase");
  const previousView = useRef<Exclude<CameraMode, "Rear">>("Chase");
  const gearRef = useRef<Gear>("D");
  const overlayRef = useRef<Overlay>("levels");
  const running = useRef(false);
  const audio = useRef<ParkingAudio | null>(null);
  const control = useRef({ keys: new Set<string>(), buttons: new Set<Action>(), wheel: null as number | null });
  const hadInput = useRef(false);
  const creepArmed = useRef(false);

  function clearInputs() {
    control.current.keys.clear();
    control.current.buttons.clear();
    control.current.wheel = null;
    if (playfield.current) playfield.current.dataset.pedal = "";
    creepArmed.current = false;
  }

  function showOverlay(next: Overlay) {
    clearInputs();
    if (next) audio.current?.suspend();
    if (next === "levels") setTrialPage(Math.floor(levelIndex / levels.length));
    overlayRef.current = next;
    setOverlay(next);
  }

  function chooseGear(next: Gear) {
    if (gearRef.current !== next) {
      audio.current?.unlock();
      audio.current?.cue("shift");
      if (useHaptics.current) navigator.vibrate(13);
    }
    gearRef.current = next;
    if (next === "R") creepArmed.current = true;
    setGear(next);
  }

  function enterCity() {
    const { active, cars } = garageRef.current;
    setCityVehicle(garageChoice.current ? cars[active] : undefined);
    garageChoice.current = false;
    audio.current?.reset();
    showOverlay("levels");
    cityActive.current = true;
    setCityOpen(true);
  }

  const exitCity = useCallback(() => {
    cityActive.current = false;
    setCityOpen(false);
  }, []);

  function chooseNextCamera() {
    const next = cameraRef.current === "Rear" ? previousView.current
      : cameras[(cameras.indexOf(cameraRef.current) + 1) % cameras.length];
    cameraRef.current = next;
    setCamera(next);
  }

  function toggleRearView() {
    const current = cameraRef.current;
    if (current !== "Rear") previousView.current = current;
    const next = current === "Rear" ? previousView.current : "Rear";
    cameraRef.current = next;
    setCamera(next);
  }

  function saveGarage(next: GarageState) {
    garageRef.current = next;
    setGarage(next);
    try { localStorage.setItem(garageKey, JSON.stringify(next)); } catch { /* Storage may be unavailable. */ }
  }

  function applyGarage() {
    const { cars, active } = garageRef.current;
    setVehicle(cars[active]);
  }

  // Android back button: close the top dialog, otherwise step back through the game's own screens.
  const backButton = useRef<() => void>(() => {});
  backButton.current = () => {
    if (cityActive.current) return;
    const open = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].filter((element) => element !== dialog.current);
    if (open.length) {
      open[open.length - 1].close();
      return;
    }
    const current = overlayRef.current;
    if (current === "levels") {
      if (started) dismissLevels();
      else void App.minimizeApp();
    } else if (current === null) showOverlay("pause");
    else if (current === "pause") showOverlay(null);
    else showOverlay("levels");
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = App.addListener("backButton", () => backButton.current());
    return () => { void listener.then((handle) => handle.remove()); };
  }, []);

  function dismissLevels() {
    applyGarage();
    showOverlay(drive.current.result);
  }

  function changeLevel(index: number) {
    if (index < 0 || index > lastUnlocked) return;
    const next = upcomingTrial.current;
    let newLevel = index === levelIndex ? level : levels[index];
    if (!newLevel) {
      try {
        const pending = next?.index === index ? next : prepareCourse(levels, index, courseHistory.current);
        newLevel = pending.level;
        courseHistory.current = { ...courseHistory.current, [index]: pending.signature };
        upcomingTrial.current = null;
        try { localStorage.setItem(routeHistoryKey, JSON.stringify(courseHistory.current)); } catch { /* Storage may be unavailable. */ }
      } catch {
        setCourseMessage("A new course could not be prepared. Choose another unlocked trial.");
        return;
      }
    }
    setCourseMessage("");
    practiceRun.current = false;
    practiceCheckpoint.current = null;
    setPractice(false);
    setResultStats(undefined);
    setClearance(clearBumpers);
    applyGarage();
    setCityUnlock(0);
    setStarted(true);
    drive.current = createDriveState(newLevel.start);
    hadInput.current = false;
    setView({ ...drive.current });
    gearRef.current = "D";
    setGear("D");
    audio.current?.reset();
    if (index !== levelIndex) {
      running.current = false;
      setStatus("loading");
      setTrial({ index, level: newLevel });
    }
    showOverlay(null);
  }

  useEffect(() => {
    ratingsRef.current = readRatings();
    setRatings(ratingsRef.current);
    endlessProgress.current = readEndlessProgress();
    courseHistory.current = loadCourseHistory();
    if (typeof navigator.vibrate === "function") {
      try { useHaptics.current = localStorage.getItem(hapticsKey) !== "off"; } catch { useHaptics.current = true; }
      setHapticsEnabled(useHaptics.current);
    }
    setEndlessCleared(endlessProgress.current);
    const player = new ParkingAudio(setSoundReady);
    audio.current = player;
    try {
      garageRef.current = readGarage(localStorage.getItem(garageKey));
      setGarage(garageRef.current);
      const enabled = localStorage.getItem(audioKey) !== "off";
      player.setEnabled(enabled);
      setSoundEnabled(enabled);
    } catch { /* Storage may be unavailable. */ }
    return () => {
      player.dispose();
      audio.current = null;
    };
  }, []);

  useEffect(() => {
    const host = canvasHost.current;
    if (!host || cityOpen) return;
    running.current = false;
    setStatus("loading");
    const abort = new AbortController();
    let frame = 0;
    let scene: Awaited<ReturnType<typeof import("@/lib/utils/parking-scene").createParkingScene>> | undefined;
    let previous = 0;
    let frameDebt = 0;
    let previousPose = { ...drive.current };
    let simulatedCar = drive.current;
    let nextStatus = 0;
    let nextTelemetry = 0;
    let lastRender = 0;
    let renderUntil = 0;
    let previousCamera: CameraMode | undefined;
    let previousImpact = false;
    let nextBeep = 0;
    let lastSensorDirection = "";
    let lastTravelDirection = 0;
    let corrections = 0;
    let nextCheckpoint = 0;
    let samples: GhostSample[] = [[simulatedCar.x, simulatedCar.z, simulatedCar.yaw]];
    const recordCourse = courseHistory.current[levelIndex] ?? level.id;
    let bestRun = readParkingRecord(recordCourse, vehicle.id);
    setGhostAvailable((bestRun?.samples.length ?? 0) > 1);

    const animate = (now: number) => {
      const dt = previous ? Math.min((now - previous) / 1000, 0.15) : 1 / 60;
      previous = now;
      if (overlayRef.current === "levels" || helpDialog.current?.open) {
        frameDebt = 0;
        frame = requestAnimationFrame(animate);
        return;
      }

      const input = readDriveInput(control.current, gearRef.current);
      const { throttle: accelerating, brake: braking, steering } = input;
      const pedal = overlayRef.current ? "" : braking ? "brake" : accelerating ? "accelerate" : "";
      const surface = playfield.current;
      if (surface && surface.dataset.pedal !== pedal) surface.dataset.pedal = pedal;
      if (accelerating || braking) creepArmed.current = true;
      if (creepArmed.current) hadInput.current = true;
      const driveInput = { ...input, creep: creepArmed.current };

      const state = drive.current;
      if (state !== simulatedCar) {
        simulatedCar = state;
        previousPose = { ...state };
        frameDebt = 0;
        corrections = 0;
        lastTravelDirection = 0;
        nextBeep = 0;
        nextCheckpoint = 0;
        samples = [[state.x, state.z, state.yaw]];
      }
      const previousStop = state.stopIndex;
      const gateWasPassed = state.gatePassed;
      if (hadInput.current && !overlayRef.current && !state.result) {
        audio.current?.brake(braking, state.speed);
        frameDebt += dt;
        while (frameDebt >= driveStep) {
          previousPose.x = state.x;
          previousPose.z = state.z;
          previousPose.yaw = state.yaw;
          previousPose.steering = state.steering;
          advanceDrive(state, driveInput, level, driveStep, 0, vehicle.id);
          if (!practiceRun.current && samples.length < maxGhostSamples && state.elapsed >= samples.length * ghostInterval) {
            samples.push([state.x, state.z, state.yaw]);
          }
          frameDebt -= driveStep;
        }
      } else {
        frameDebt = 0;
        if (!overlayRef.current) state.steering += (steering - state.steering) * (1 - Math.exp(-14 * dt));
      }

      const mode = cameraRef.current;
      const hasImpact = Boolean(state.impactAt);
      const steeringActive = !state.result && (Math.abs(state.steering) > 0.005 || control.current.wheel !== null);
      if (mode !== previousCamera || Math.abs(state.speed) > 0.001 || steeringActive || state.stopIndex !== previousStop) {
        renderUntil = now + 520;
        previousCamera = mode;
      }
      if (hasImpact !== previousImpact) {
        renderUntil = now + 940;
        previousImpact = hasImpact;
      }
      if (now < renderUntil || now - lastRender > 80) {
        const blend = frameDebt / driveStep;
        const canInterpolate = !state.result && !overlayRef.current && hadInput.current && frameDebt > 0;
        const renderState = canInterpolate ? {
          ...state,
          x: previousPose.x + (state.x - previousPose.x) * blend,
          z: previousPose.z + (state.z - previousPose.z) * blend,
          yaw: previousPose.yaw + (state.yaw - previousPose.yaw) * blend,
          steering: previousPose.steering + (state.steering - previousPose.steering) * blend,
        } : state;
        scene?.showGhost(useGhost.current && bestRun && !practiceRun.current && !state.result && mode !== "Rear" && mode !== "Cabin"
          ? ghostAt(bestRun.samples, state.elapsed) : undefined);
        scene?.render(renderState, mode, lastRender ? Math.min((now - lastRender) / 1000, 0.15) : dt);
        lastRender = now;
      }
      if (Math.abs(state.speed) > 0.2) {
        const direction = Math.sign(state.speed);
        if (lastTravelDirection && lastTravelDirection !== direction) corrections++;
        lastTravelDirection = direction;
      }
      const advancedStop = state.stopIndex !== previousStop;
      const clearedGate = state.gatePassed && !gateWasPassed;
      if (advancedStop) audio.current?.cue("shift");
      if (now >= nextStatus || advancedStop || clearedGate || (state.result && !overlayRef.current)) {
        setView({ ...state });
        nextStatus = now + (steeringActive ? 16 : 90);
      }
      if (now >= nextTelemetry || advancedStop || clearedGate) {
        const measured = scene?.measureClearance(state) ?? clearBumpers;
        setClearance((last) => sensorText(last.front) === sensorText(measured.front) && sensorText(last.rear) === sensorText(measured.rear)
          && sensorState(last.front) === sensorState(measured.front) && sensorState(last.rear) === sensorState(measured.rear) ? last : measured);
        if (!overlayRef.current && !state.result && state.elapsed >= nextCheckpoint
          && Math.min(measured.front, measured.rear) > 0.85) {
          practiceCheckpoint.current = { ...state, speed: 0, parkedFor: 0 };
          nextCheckpoint = state.elapsed + 0.9;
        }
        const direction = input.gear === "R" || mode === "Rear" ? "rear" : "front";
        const distance = measured[direction];
        if (lastSensorDirection !== direction || !Number.isFinite(distance)) nextBeep = 0;
        lastSensorDirection = direction;
        if (!overlayRef.current && !state.result && !document.hidden && (hadInput.current || mode === "Rear")
          && (input.gear === "R" || input.gear === "D" || mode === "Rear") && Number.isFinite(distance) && now >= nextBeep) {
          audio.current?.cue("sensor");
          nextBeep = now + 110 + (distance / sensorRange) ** 1.55 * 760;
        }
        audio.current?.sync(state.speed, accelerating, !overlayRef.current && !state.result && !document.hidden);
        nextTelemetry = now + 90;
      }

      if (state.result && !overlayRef.current) {
        showOverlay(state.result);
        audio.current?.cue(state.result === "parked" ? "success" : "crash");
        if (state.result === "failed" && useHaptics.current) navigator.vibrate([35, 25, 45]);
        if (state.result === "parked" && !practiceRun.current) {
          bestRun = saveParkingRecord(recordCourse, vehicle.id, state.elapsed, samples);
          setGhostAvailable(bestRun.samples.length > 1);
          setResultStats({ corrections, best: bestRun.time, precision: parkingPrecision(state, level.bay) });
        }
        if (state.result === "parked" && !practiceRun.current && levelIndex < levels.length) {
          if (level.id === finalTrial && !ratingsRef.current[finalTrial]) setCityUnlock(1);
          const best = { ...ratingsRef.current, [level.id]: 3 };
          ratingsRef.current = best;
          setRatings(best);
          try { localStorage.setItem(progressKey, JSON.stringify(best)); } catch { /* Storage may be unavailable. */ }
        } else if (state.result === "parked" && !practiceRun.current) {
          const advanced = levelIndex - levels.length + 1;
          if (advanced > endlessProgress.current) {
            const before = cityProgress(levels.length, levels.length, true, endlessProgress.current).unlocked;
            const after = cityProgress(levels.length, levels.length, true, advanced).unlocked;
            if (after > before) setCityUnlock(after);
            endlessProgress.current = advanced;
            setEndlessCleared(advanced);
            try { localStorage.setItem(endlessProgressKey, String(advanced)); } catch { /* Storage may be unavailable. */ }
          }
        }
      }
      frame = requestAnimationFrame(animate);
    };

    import("@/lib/utils/parking-scene")
      .then((module) => module.createParkingScene(host, level, vehicle, abort.signal))
      .then((created) => {
        if (abort.signal.aborted) {
          created.dispose();
          return;
        }
        scene = created;
        scene.render(drive.current, cameraRef.current, 1 / 60);
        running.current = true;
        setStatus("ready");
        frame = requestAnimationFrame(animate);
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatus("error");
      });
    return () => {
      abort.abort();
      cancelAnimationFrame(frame);
      scene?.dispose();
      clearInputs();
    };
  }, [level, revision, started, vehicle, cityOpen]);

  useEffect(() => {
    function keyDown(event: globalThis.KeyboardEvent) {
      const { code } = event;
      if (cityActive.current || !running.current || helpDialog.current?.open || event.ctrlKey || event.metaKey || event.altKey) return;
      if (overlayRef.current === "levels") {
        if (code === "Escape" && !event.repeat) {
          event.preventDefault();
          dismissLevels();
        }
        return;
      }
      if (dialog.current?.open && code !== "Escape") return;
      if (event.target instanceof HTMLButtonElement && code === "Space" && Math.abs(drive.current.speed) < 0.05) return;
      if (event.defaultPrevented) return;
      if (movementKeys.has(code)) {
        event.preventDefault();
        if (!overlayRef.current) {
          control.current.keys.add(code);
          if (code === "KeyW" || code === "KeyS" || code === "ArrowUp" || code === "ArrowDown") {
            audio.current?.unlock(true);
            audio.current?.begin();
          }
        }
      }
      if (event.repeat) return;
      if (code === "KeyC" && overlayRef.current !== "failed") chooseNextCamera();
      if (code === "KeyV" && !overlayRef.current) toggleRearView();
      if (code === "KeyF" && !overlayRef.current) chooseGear(gearRef.current === "R" ? "D" : "R");
      if (code === "Escape") {
        if (!overlayRef.current && document.fullscreenElement === gameRoot.current) return;
        if (!overlayRef.current && gameRoot.current?.dataset.fullscreen === "immersive") {
          event.preventDefault();
          setImmersive(false);
          return;
        }
        if (overlayRef.current === "parked" || overlayRef.current === "failed") return;
        event.preventDefault();
        showOverlay(overlayRef.current ? null : "pause");
      }
    }
    function keyUp(event: globalThis.KeyboardEvent) {
      control.current.keys.delete(event.code);
    }
    function onHidden() {
      if (document.hidden) {
        clearInputs();
        audio.current?.suspend();
      }
    }
    const orientation = window.matchMedia("(orientation: portrait)");
    const screenOrientation = window.screen.orientation;
    let portrait = orientation.matches;
    let angle = screenOrientation?.angle;
    function onRotate() {
      const nextPortrait = orientation.matches;
      const nextAngle = screenOrientation?.angle;
      if (portrait === nextPortrait && angle === nextAngle) return;
      portrait = nextPortrait;
      angle = nextAngle;
      clearInputs();
      // Recreate the control targets to release any pointers captured before rotation.
      setControlLayout((layout) => layout + 1);
    }
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", clearInputs);
    document.addEventListener("visibilitychange", onHidden);
    orientation.addEventListener("change", onRotate);
    screenOrientation?.addEventListener("change", onRotate);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", clearInputs);
      document.removeEventListener("visibilitychange", onHidden);
      orientation.removeEventListener("change", onRotate);
      screenOrientation?.removeEventListener("change", onRotate);
    };
  }, []);

  useEffect(() => {
    const syncFullscreen = () => setNativeFullscreen(document.fullscreenElement === gameRoot.current);
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  async function toggleFullscreen() {
    const root = gameRoot.current;
    if (!root) return;
    if (document.fullscreenElement === root) {
      await document.exitFullscreen().catch(() => {});
    } else if (immersive) {
      setImmersive(false);
    } else {
      if (document.fullscreenEnabled && root.requestFullscreen) {
        try {
          await root.requestFullscreen();
          return;
        } catch { /* Use the available viewport if the browser denies native fullscreen. */ }
      }
      setImmersive(true);
    }
  }

  useEffect(() => {
    const element = dialog.current;
    const modal = overlay === "pause" || overlay === "parked";
    if (modal && !element?.open) element?.showModal();
    if (!modal && element?.open) element.close();
    if (overlay === "levels" && (started || city.unlocked) && !cityOpen) entryTitle.current?.focus({ preventScroll: true });
    if (overlay === null) playfield.current?.focus({ preventScroll: true });
  }, [overlay, started, cityOpen, city.unlocked]);

  useEffect(() => {
    const next = levelIndex + 1;
    if (overlay !== "parked" || practice || next < levels.length || upcomingTrial.current?.index === next) return;
    const prepare = window.setTimeout(() => {
      try {
        upcomingTrial.current = prepareCourse(levels, next, courseHistory.current);
      } catch { /* A rejected candidate is retried when the next trial is selected. */ }
    }, 120);
    return () => window.clearTimeout(prepare);
  }, [levelIndex, levels, overlay, practice]);

  const ready = status === "ready";
  const driveEnabled = ready && !overlay;
  const reviewingImpact = Boolean(view.impactAt);
  const fullscreen = nativeFullscreen || immersive;
  const entryOpen = overlay === "levels" && !cityOpen;
  const soundLabel = !soundEnabled ? "Unmute sound" : soundReady ? "Mute sound" : "Enable sound";
  const stopCount = (level.stops?.length ?? 0) + 1;
  const bay = activeBay(level, view.stopIndex);
  const speed = Math.abs(view.speed);
  const distance = Math.hypot(bay.x - view.x, bay.z - view.z);
  const gate = view.gatePassed ? undefined : bay.approach;
  const targetDistance = gate ? Math.hypot(gate.x - view.x, gate.z - view.z) : distance;
  const goals = bay.requireFacing ? "Center car, nose to marker" : "Align inside the bay";
  const parkingStatus = view.result === "parked" ? "Parked"
    : gate ? (gate.direction === "R" ? "Reverse through gate" : "Drive through gate")
    : view.aligned ? (speed >= 0.13 ? "Brake to park" : "Hold position") : goals;
  const objective = gate ? `${parkingStatus}, then park in bay ${bay.id}.`
    : view.stopIndex < stopCount - 1 ? "Stop inside this bay to reveal the next parking stop." : level.objective;
  const restart = () => changeLevel(levelIndex);

  function rewindPractice() {
    const checkpoint = practiceCheckpoint.current ?? createDriveState(level.start);
    practiceRun.current = true;
    setPractice(true);
    drive.current = { ...checkpoint };
    hadInput.current = false;
    gearRef.current = "D";
    setGear("D");
    setView({ ...checkpoint });
    audio.current?.reset();
    showOverlay(null);
  }

  function toggleHaptics() {
    const enabled = !useHaptics.current;
    useHaptics.current = enabled;
    setHapticsEnabled(enabled);
    if (enabled) navigator.vibrate(13);
    try { localStorage.setItem(hapticsKey, enabled ? "on" : "off"); } catch { /* Storage may be unavailable. */ }
  }
  function openHelp() {
    const element = helpDialog.current;
    if (!element || element.open) return;
    clearInputs();
    audio.current?.suspend();
    element.showModal();
  }
  function unlockFromControl(target: EventTarget, confirmedTap = false) {
    if (target instanceof Element && !target.closest(".sound-toggle")) audio.current?.unlock(confirmedTap);
  }
  function toggleSound() {
    if (soundEnabled && !soundReady) {
      audio.current?.testSound();
      return;
    }
    const enabled = !soundEnabled;
    setSoundEnabled(enabled);
    audio.current?.setEnabled(enabled);
    if (enabled) {
      audio.current?.testSound();
      if (hadInput.current && !overlayRef.current) audio.current?.begin();
    }
    try { localStorage.setItem(audioKey, enabled ? "on" : "off"); } catch { /* Storage may be unavailable. */ }
  }

  return (
    <section className="game-section" aria-label="Parking game" ref={gameRoot} data-fullscreen={immersive ? "immersive" : undefined}
      onContextMenu={(event) => event.preventDefault()}
      onPointerUpCapture={(event) => unlockFromControl(event.target)} onClickCapture={(event) => unlockFromControl(event.target, true)}>
      {entryOpen && (
        <GameEntry titleRef={entryTitle} cleared={cleared} activeIndex={started ? levelIndex : null}
          lastUnlocked={lastUnlocked} page={trialPage} lastPage={lastPage} onSelect={changeLevel}
          onPage={setTrialPage} onBack={dismissLevels} city={city} onCity={enterCity}
          garage={<Garage vehicle={garage.cars[garage.active]}
            onSelect={(active) => {
              garageChoice.current = true;
              saveGarage({ ...garageRef.current, active });
            }}
            onCustomize={(changes) => {
              const { cars, active } = garageRef.current;
              garageChoice.current = true;
              saveGarage({ active, cars: { ...cars, [active]: { ...cars[active], ...changes } } });
            }}
          />}
          trials={Array.from({ length: levels.length }, (_, position) => {
            const index = pageStart + position;
            const trial = levels[index];
            return {
              index,
              name: trial?.name ?? `Endless trial ${index + 1}`,
              difficulty: difficulty(index),
              locked: index > lastUnlocked,
              stars: trial ? ratings[trial.id] ?? 0 : index < levels.length + endlessCleared ? 3 : 0,
            };
          })}
        />
      )}
      {entryOpen && courseMessage && <p className="course-message" role="status">{courseMessage}</p>}
      {entryOpen && (
        <button type="button" className="hud-button entry-more" aria-label="More options" aria-haspopup="dialog"
          aria-controls="game-help" title="Keyboard shortcuts and credits" onClick={openHelp}><Icon name="more" /></button>
      )}
      {cityOpen && <Suspense fallback={<CityLoading />}>
        <CityGame unlocked={Math.max(1, city.unlocked)} garage={garage} startVehicle={cityVehicle} audio={audio}
          soundEnabled={soundEnabled} soundLabel={soundLabel} onSound={toggleSound} onExit={exitCity} />
      </Suspense>}
      {started && <div className="viewport parking-viewport" ref={playfield} tabIndex={-1} hidden={entryOpen || cityOpen} role="group"
        data-camera={reviewingImpact ? "Impact" : camera} data-impact={view.impact ?? undefined}
        aria-label={reviewingImpact && view.impact ? `Impact camera. ${impactNames[view.impact]} collision.`
          : `${camera === "Rear" ? "Rear camera" : "3D parking lot"}. Target bay ${bay.id}. ${objective}`}>
        <div className="canvas-host" ref={canvasHost} />
        {status === "loading" && (
          <div className="scene-skeleton" role="status">
            <div className="skeleton-bays"><i /><i /><i /><i /><i /></div>
            <span>Loading parking lot</span>
          </div>
        )}
        {status === "error" && (
          <div className="scene-error" role="alert">
            <h3>The 3D lot could not load</h3>
            <p>Try reloading the models in a browser with WebGL enabled.</p>
            <div className="dialog-actions">
              <button type="button" className="primary" onClick={() => { setStatus("loading"); setRevision((value) => value + 1); }}>Retry</button>
              <button type="button" className="utility-button" onClick={() => showOverlay("levels")}>Levels</button>
            </div>
          </div>
        )}
        <div className="hud-top">
          {reviewingImpact ? (
            <div className="impact-camera-label"><Icon name="camera" size={17} /> Impact Cam</div>
          ) : ready && (
            <div className="parking-readout" data-aligned={view.aligned} data-gate={Boolean(gate)}>
              <div className="parking-bay-icon"><Icon name="parking" size={23} /></div>
              <div className="parking-target">
                <strong>{`${practice ? "Practice / " : ""}${gate ? `Gate ${view.stopIndex + 1}` : `Bay ${bay.id}`}`}</strong>
                <span role="status">{parkingStatus}</span>
              </div>
              <div className="parking-distance">
                <strong>{targetDistance.toFixed(1)} <small>m</small></strong>
                <span>{stopCount > 1 ? `Stop ${view.stopIndex + 1}/${stopCount}` : "To bay center"}</span>
              </div>
            </div>
          )}
          <div className="view-actions">
            <button type="button" className="hud-button sound-toggle" data-pending={soundEnabled && !soundReady} onClick={toggleSound} aria-label={soundLabel} title={soundLabel}>
              <Icon name={soundEnabled ? "sound" : "muted"} />
              {soundEnabled && !soundReady && <span>Enable sound</span>}
            </button>
            {!reviewingImpact && <>
              <button type="button" className="hud-button" onClick={chooseNextCamera} aria-label={`Change camera. Current view: ${camera}`} title={`Camera: ${camera}`} disabled={!ready}><Icon name="camera" /></button>
              <button type="button" className="hud-button" onClick={toggleRearView} aria-label="Rear view" aria-pressed={camera === "Rear"} title="Rear view (V)" disabled={!ready}><Icon name="rear" /></button>
              <button type="button" className="hud-button" onClick={() => showOverlay("pause")} aria-label="Pause game" disabled={!ready}><Icon name="pause" /></button>
            </>}
            <button className="hud-button fullscreen-button" type="button" aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} onClick={() => void toggleFullscreen()}>
              <Icon name={fullscreen ? "collapse" : "expand"} />
            </button>
            <button className="hud-button" type="button" aria-label="More options" aria-haspopup="dialog"
              aria-controls="game-help" title="Keyboard shortcuts and credits" onClick={openHelp}><Icon name="more" /></button>
          </div>
        </div>
        {ready && !reviewingImpact && <div className="parking-sensors" role="group" aria-label="Bumper clearance">
          <span data-proximity={sensorState(clearance.front)}>Front <strong>{sensorText(clearance.front)}</strong></span>
          <span data-proximity={sensorState(clearance.rear)}>Rear <strong>{sensorText(clearance.rear)}</strong></span>
        </div>}
        <div className="cockpit" hidden={reviewingImpact}>
          <div className="telemetry">
            <div className="speed"><strong>{Math.round(speed * 3.6)}</strong><span>km/h</span></div>
          </div>
          <DriveControls key={controlLayout} layout="console" active={driveEnabled} gear={gear} steering={view.steering} onGear={chooseGear}
            onSteer={(value) => { control.current.wheel = value; }}
            onAction={(action, active) => {
              if (active) {
                control.current.buttons.add(action);
                if (action === "pedal" || action === "brake") {
                  audio.current?.unlock(true);
                  audio.current?.begin();
                }
              }
              else control.current.buttons.delete(action);
            }} />
        </div>
        {reviewingImpact && (
          <section className="impact-panel" aria-labelledby="impact-title">
            <div role="status">
              <h3 id="impact-title">Game Over</h3>
              <p>{view.impact && `${impactNames[view.impact]} collision`}</p>
            </div>
            <div className="dialog-actions">
              <button className="primary" type="button" onClick={restart}><Icon name="reset" size={18} /> Retry</button>
              <button className="utility-button" type="button" onClick={rewindPractice}>Practice rewind</button>
              <button className="utility-button" type="button" onClick={() => showOverlay("levels")}><Icon name="levels" size={18} /> Levels</button>
            </div>
          </section>
        )}
      </div>}
      <dialog className="game-dialog" data-state={overlay ?? undefined} aria-labelledby="dialog-title" ref={dialog} onCancel={(event) => {
        event.preventDefault();
        if (overlay === "pause") showOverlay(null);
      }}>
        {overlay === "pause" && (
          <>
            <h2 id="dialog-title">Paused</h2>
            <div className="dialog-actions">
              <button type="button" className="primary" autoFocus onClick={() => showOverlay(null)}><Icon name="play" /> Resume</button>
              <button type="button" className="utility-button" onClick={restart}><Icon name="reset" /> Restart</button>
              {ghostAvailable && !practice && <button type="button" className="utility-button" aria-pressed={ghostEnabled} onClick={() => {
                useGhost.current = !useGhost.current;
                setGhostEnabled(useGhost.current);
              }}>Best-run ghost</button>}
              {hapticsEnabled !== undefined && <button type="button" className="utility-button" aria-pressed={hapticsEnabled} onClick={toggleHaptics}>Haptics</button>}
              <button type="button" className="utility-button" onClick={() => showOverlay("levels")}><Icon name="levels" /> Levels</button>
            </div>
          </>
        )}
        {overlay === "parked" && (
          <>
            <h2 id="dialog-title">{practice ? "Practice complete" : cityUnlock === 1 ? "Endless trials unlocked" : cityUnlock ? cityDistricts[cityUnlock - 1] + " unlocked" : "Parked cleanly"}</h2>
            <div className="result-summary"><p className="result-stars" aria-label="3 of 3 stars">★★★</p><span>{formatTime(view.elapsed)}</span></div>
            {practice && <p>Retry from the start to record a time and unlock the next trial.</p>}
            {resultStats && <dl className="parking-result-stats">
              <div><dt>Precision</dt><dd>{resultStats.precision}/100</dd></div>
              <div><dt>Best for this car</dt><dd>{resultStats.best.toFixed(2)} s</dd></div>
              <div><dt>Bay center offset</dt><dd>{Math.round(distance * 100)} cm</dd></div>
              <div><dt>Direction changes</dt><dd>{resultStats.corrections}</dd></div>
            </dl>}
            {courseMessage && <p role="status">{courseMessage}</p>}
            {cityUnlock > 0 && <p>{cityUnlock === 1 ? "Clear 10 endless trials to unlock Harbour fast travel." : "A new fast-travel destination is available."}</p>}
            {levelIndex === levels.length - 1 && <p>Endless trials unlocked.</p>}
            <div className="dialog-actions">
              {cityUnlock > 0 && <button type="button" className="primary" onClick={enterCity}>Enter Open City <Icon name="right" /></button>}
              {!practice && <button type="button" className={cityUnlock ? "utility-button" : "primary"} onClick={() => changeLevel(levelIndex + 1)}>Next trial <Icon name="right" /></button>}
              <button type="button" className="utility-button" onClick={restart}><Icon name="reset" /> Retry</button>
              <button type="button" className="utility-button" onClick={() => showOverlay("levels")}><Icon name="levels" /> Levels</button>
            </div>
          </>
        )}
      </dialog>
      <GameHelp dialogRef={helpDialog} />
    </section>
  );
}
