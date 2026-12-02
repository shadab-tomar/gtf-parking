"use client";

import { useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { Action, Gear } from "@/types/game";

const gears: Gear[] = ["P", "R", "N", "D"];
const names: Record<Gear, string> = { P: "Park", R: "Reverse", N: "Neutral", D: "Drive" };
const toDegrees = 180 / Math.PI;
const maxRotation = 125;

interface WheelDrag {
  pointerId: number;
  centerX: number;
  centerY: number;
  deadZone: number;
  rotation: number;
  angle: number | null;
}

interface Props {
  steering: number;
  gear: Gear;
  active: boolean;
  layout?: "console";
  onGear: (gear: Gear) => void;
  onSteer: (steering: number | null) => void;
  onAction: (action: Action, active: boolean) => void;
}

function wheelAngle(x: number, y: number, drag: WheelDrag) {
  const dx = x - drag.centerX;
  const dy = drag.centerY - y;
  return Math.hypot(dx, dy) < drag.deadZone ? null : Math.atan2(dx, dy) * toDegrees;
}

export function DriveControls({ steering, gear, active, layout, onGear, onSteer, onAction }: Props) {
  const drag = useRef<WheelDrag | null>(null);
  const [shiftPosition, setShiftPosition] = useState<number | null>(null);

  function startWheel(event: PointerEvent<HTMLButtonElement>) {
    if (!active || event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = event.currentTarget.getBoundingClientRect();
    const gesture: WheelDrag = {
      pointerId: event.pointerId,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      deadZone: rect.width * 0.13,
      rotation: steering * maxRotation,
      angle: null,
    };
    gesture.angle = wheelAngle(event.clientX, event.clientY, gesture);
    drag.current = gesture;
    onSteer(steering);
  }

  function dragWheel(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const angle = wheelAngle(event.clientX, event.clientY, gesture);
    const previousAngle = gesture.angle;
    gesture.angle = angle;
    if (angle === null || previousAngle === null) return;
    const change = (angle - previousAngle + 540) % 360 - 180;
    gesture.rotation = Math.max(-maxRotation, Math.min(maxRotation, gesture.rotation + change));
    onSteer(gesture.rotation / maxRotation);
  }

  function stopWheel(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    onSteer(null);
  }

  function wheelKey(event: KeyboardEvent<HTMLButtonElement>, pressed: boolean) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    onAction(event.key === "ArrowLeft" ? "left" : "right", pressed);
  }

  function shiftAtPoint(event: PointerEvent<HTMLSpanElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = layout === "console"
      ? (event.clientX - bounds.left) / bounds.width
      : (event.clientY - bounds.top) / bounds.height;
    const edge = 0.5 / gears.length;
    setShiftPosition(Math.max(edge, Math.min(1 - edge, ratio)));
    const slot = Math.max(0, Math.min(gears.length - 1, Math.floor(ratio * gears.length)));
    if (gears[slot] !== gear) onGear(gears[slot]);
  }

  return (
    <div className="drive-controls" data-layout={layout}>
      <div className="steering-cluster">
        <button type="button" className="wheel-hit" aria-label="Steering wheel. Drag to turn, or use left and right arrows"
          disabled={!active}
          onPointerDown={startWheel} onPointerMove={dragWheel} onPointerUp={stopWheel}
          onPointerCancel={stopWheel} onLostPointerCapture={stopWheel}
          onKeyDown={(event) => wheelKey(event, true)} onKeyUp={(event) => wheelKey(event, false)}>
          <span className="wheel" style={{ transform: `rotate(${steering * maxRotation}deg)` }}>
            <span className="wheel-guide" />
            <span className="wheel-spoke wheel-spoke-left" />
            <span className="wheel-spoke wheel-spoke-right" />
            <span className="wheel-spoke wheel-spoke-base" />
            <span className="wheel-hub"><span /></span>
          </span>
        </button>
        <span className="control-caption">Steering</span>
      </div>
      <div className="gearbox" data-gear={gear} role="group" aria-label="Transmission">
        <span className="shift-track" aria-hidden="true" data-dragging={shiftPosition !== null}
          onPointerDown={(event) => {
            if (!active || event.button !== 0 || shiftPosition !== null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            shiftAtPoint(event);
          }} onPointerMove={(event) => {
            if (active && event.currentTarget.hasPointerCapture(event.pointerId)) shiftAtPoint(event);
          }} onPointerUp={(event) => {
            if (active && event.currentTarget.hasPointerCapture(event.pointerId)) shiftAtPoint(event);
            setShiftPosition(null);
          }} onPointerCancel={() => setShiftPosition(null)} onLostPointerCapture={() => setShiftPosition(null)}>
          <i style={shiftPosition === null ? undefined : { [layout === "console" ? "left" : "top"]: `${shiftPosition * 100}%` }} />
        </span>
        {gears.map((value) => (
          <button key={value} type="button" className="gear"
            aria-label={names[value]} title={names[value]} aria-pressed={value === gear} disabled={!active}
            onClick={() => onGear(value)}>{value}</button>
        ))}
      </div>
      <div className="pedal-cluster" role="group" aria-label="Pedals">
        {(["brake", "pedal"] as const).map((action) => {
          const label = action === "brake" ? "Brake" : "Accelerate";
          return (
            <div key={action} className={`pedal-wrap pedal-wrap-${action}`}>
              <button type="button" className={`pedal pedal-${action}`} aria-label={label} disabled={!active}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  onAction(action, true);
                }}
                onPointerUp={() => onAction(action, false)}
                onPointerCancel={() => onAction(action, false)}
                onLostPointerCapture={() => onAction(action, false)}
                onKeyDown={(event) => {
                  if (event.key === " " || event.key === "Enter") onAction(action, true);
                }}
                onKeyUp={() => onAction(action, false)}
                onBlur={() => onAction(action, false)}>
                <span className="pedal-face" aria-hidden="true"><i /><i /><i /><i /></span>
              </button>
              <span className="control-caption">{label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
