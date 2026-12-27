"use client";

import { inputClassName } from "@/components/ui/secret-input";
import {
  CORRECTION_FACTOR_MAX,
  CORRECTION_FACTOR_MIN,
  DEFAULT_CORRECTION_FACTOR,
} from "@/lib/prognosis";
import { cn } from "@/lib/utils";
import { MAX_HR_MAX, MAX_HR_MIN } from "./prognosis-settings";

export function PrognosisControls({
  maxHrValue,
  correctionValue,
  maxHrValid,
  correctionValid,
  derivedMaxHeartRate,
  onMaxHrChange,
  onCorrectionChange,
}: {
  maxHrValue: string;
  correctionValue: string;
  maxHrValid: boolean;
  correctionValid: boolean;
  derivedMaxHeartRate: number;
  onMaxHrChange: (next: string) => void;
  onCorrectionChange: (next: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label
          htmlFor="prognosis-max-hr"
          className="block text-xs font-medium text-muted"
        >
          Max heart rate
        </label>
        <div className="relative mt-1.5">
          <input
            id="prognosis-max-hr"
            type="number"
            inputMode="numeric"
            min={MAX_HR_MIN}
            max={MAX_HR_MAX}
            value={maxHrValue}
            aria-invalid={!maxHrValid}
            aria-describedby="prognosis-max-hr-hint"
            onChange={(event) => onMaxHrChange(event.target.value)}
            className={cn(inputClassName(!maxHrValid), "tnum pr-12")}
          />
          <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-xs text-muted">
            bpm
          </span>
        </div>
        <p id="prognosis-max-hr-hint" className="mt-1 text-[0.68rem] text-muted">
          {maxHrValid
            ? "Heart rate at or above this value is treated as maximal effort."
            : `Enter ${MAX_HR_MIN} to ${MAX_HR_MAX} bpm. Using ${derivedMaxHeartRate} bpm for now.`}
        </p>
      </div>
      <div>
        <label
          htmlFor="prognosis-correction"
          className="block text-xs font-medium text-muted"
        >
          Heart-rate correction
        </label>
        <input
          id="prognosis-correction"
          type="number"
          inputMode="decimal"
          step={0.01}
          min={CORRECTION_FACTOR_MIN}
          max={CORRECTION_FACTOR_MAX}
          value={correctionValue}
          aria-invalid={!correctionValid}
          aria-describedby="prognosis-correction-hint"
          onChange={(event) => onCorrectionChange(event.target.value)}
          className={cn(inputClassName(!correctionValid), "tnum mt-1.5")}
        />
        <p id="prognosis-correction-hint" className="mt-1 text-[0.68rem] text-muted">
          {correctionValid
            ? "Scales the estimate for your own heart-rate response. 1.0 is the default."
            : `Enter a value from ${CORRECTION_FACTOR_MIN} to ${CORRECTION_FACTOR_MAX}. Using ${DEFAULT_CORRECTION_FACTOR} for now.`}
        </p>
      </div>
    </div>
  );
}
