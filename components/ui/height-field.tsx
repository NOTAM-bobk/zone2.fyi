"use client";

import { useEffect, useId, useRef, useState } from "react";
import { inputClassName } from "@/components/ui/secret-input";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  PEER_HEIGHT_MAX_CM,
  PEER_HEIGHT_MIN_CM,
} from "@/lib/peer/compare";
import { centimetersToFeetInches, feetInchesToCentimeters } from "@/lib/units";
import { cn } from "@/lib/utils";

function formatCmInput(cm: number | null): string {
  if (cm === null) return "";
  const rounded = Math.round(cm * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function feetInchesText(cm: number | null): { feet: string; inches: string } {
  const parts = centimetersToFeetInches(cm);
  if (!parts) return { feet: "", inches: "" };
  return { feet: String(parts.feet), inches: String(parts.inches) };
}

/**
 * Height input in the athlete's units. It accepts centimetres or feet and
 * inches, saves a value between 100 and 250 cm on blur, and reports null when
 * the field is cleared. Validation stays local so half-typed values are never
 * saved.
 */
export function HeightField({
  valueCm,
  onChange,
  disabled = false,
  id,
  describedBy,
}: {
  valueCm: number | null;
  onChange: (heightCm: number | null) => void;
  disabled?: boolean;
  id?: string;
  describedBy?: string;
}) {
  const unitSystem = useUnitSystem(false);
  const autoId = useId();
  const inputId = id ?? autoId;
  const errorId = `${inputId}-error`;
  const [cmText, setCmText] = useState(() => formatCmInput(valueCm));
  const [feetText, setFeetText] = useState(() => feetInchesText(valueCm).feet);
  const [inchesText, setInchesText] = useState(
    () => feetInchesText(valueCm).inches,
  );
  const [error, setError] = useState<string | null>(null);
  const committedRef = useRef<number | null>(valueCm);
  const lastUnitRef = useRef(unitSystem);

  useEffect(() => {
    if (valueCm === committedRef.current) return;
    committedRef.current = valueCm;
    setCmText(formatCmInput(valueCm));
    const parts = feetInchesText(valueCm);
    setFeetText(parts.feet);
    setInchesText(parts.inches);
    setError(null);
  }, [valueCm]);

  useEffect(() => {
    if (lastUnitRef.current === unitSystem) return;
    lastUnitRef.current = unitSystem;
    setCmText(formatCmInput(valueCm));
    const parts = feetInchesText(valueCm);
    setFeetText(parts.feet);
    setInchesText(parts.inches);
    setError(null);
  }, [unitSystem, valueCm]);

  function commit(next: number | null) {
    if (next === committedRef.current) return;
    committedRef.current = next;
    setError(null);
    onChange(next);
  }

  function handleMetricBlur() {
    const trimmed = cmText.trim().replace(",", ".");
    if (!trimmed) {
      commit(null);
      return;
    }
    const parsed = Number(trimmed);
    if (
      !Number.isFinite(parsed) ||
      parsed < PEER_HEIGHT_MIN_CM ||
      parsed > PEER_HEIGHT_MAX_CM
    ) {
      setError("Enter a height from 100 to 250 cm.");
      return;
    }
    const rounded = Math.round(parsed * 10) / 10;
    setCmText(formatCmInput(rounded));
    commit(rounded);
  }

  function handleImperialBlur() {
    const feetTrim = feetText.trim();
    const inchesTrim = inchesText.trim();
    if (!feetTrim && !inchesTrim) {
      commit(null);
      return;
    }
    const feet = feetTrim === "" ? 0 : Number(feetTrim);
    const inches = inchesTrim === "" ? 0 : Number(inchesTrim);
    if (
      !Number.isFinite(feet) ||
      !Number.isFinite(inches) ||
      feet < 0 ||
      feet > 9 ||
      inches < 0 ||
      inches >= 12
    ) {
      setError("Enter a valid height in feet and inches.");
      return;
    }
    const cm = feetInchesToCentimeters(feet, inches);
    if (
      cm === null ||
      cm < PEER_HEIGHT_MIN_CM ||
      cm > PEER_HEIGHT_MAX_CM
    ) {
      setError("Enter a valid height in feet and inches.");
      return;
    }
    const rounded = Math.round(cm * 10) / 10;
    const parts = feetInchesText(rounded);
    setFeetText(parts.feet);
    setInchesText(parts.inches);
    commit(rounded);
  }

  const describedByIds =
    [describedBy, error ? errorId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="min-w-0">
      {unitSystem === "metric" ? (
        <div className="flex items-center gap-2">
          <input
            id={inputId}
            name="height-cm"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="175"
            value={cmText}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedByIds}
            onChange={(event) => {
              setCmText(event.target.value);
              setError(null);
            }}
            onBlur={handleMetricBlur}
            className={cn(inputClassName(), "h-10 w-24 py-0 text-sm")}
          />
          <span className="text-sm text-muted">cm</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex items-center gap-1.5">
            <input
              id={inputId}
              name="height-feet"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="5"
              value={feetText}
              disabled={disabled}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedByIds}
              onChange={(event) => {
                setFeetText(event.target.value);
                setError(null);
              }}
              onBlur={handleImperialBlur}
              className={cn(inputClassName(), "h-10 w-16 py-0 text-sm")}
            />
            <span className="text-sm text-muted">ft</span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              name="height-inches"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="9"
              aria-label="Inches"
              value={inchesText}
              disabled={disabled}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedByIds}
              onChange={(event) => {
                setInchesText(event.target.value);
                setError(null);
              }}
              onBlur={handleImperialBlur}
              className={cn(inputClassName(), "h-10 w-16 py-0 text-sm")}
            />
            <span className="text-sm text-muted">in</span>
          </div>
        </div>
      )}
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-xs text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
