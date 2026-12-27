"use client";

import { useMemo, useState } from "react";
import { inputClassName } from "@/components/ui/secret-input";
import { StatHelp } from "@/components/ui/stat-help";
import {
  MODEL_COMPARISON_TARGETS,
  PROGNOSIS_DISTANCE_OPTIONS,
  compareModelsFromResult,
  predictBock,
  raceEquivalentVo2max,
  type PrognosisDistanceId,
  type PrognosisRow,
} from "@/lib/prognosis";
import {
  formatRaceTime,
  parseDurationInput,
} from "@/lib/tools";
import { formatPace, type UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";
import { formatShapeEffect, formatVo2 } from "./prognosis-format";

export function RacePrognosisSection({
  currentVo2,
  rows,
  unitSystem,
}: {
  currentVo2: number;
  rows: readonly PrognosisRow[];
  unitSystem: UnitSystem;
}) {
  return (
    <section aria-labelledby="prognosis-table-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3
          id="prognosis-table-heading"
          className="text-sm font-semibold text-on-surface"
        >
          Race prognosis
        </h3>
        <p className="text-xs text-muted">
          From a VO2max of {formatVo2(currentVo2)} · longer races use your
          marathon shape
        </p>
      </div>

      <ul className="mt-3 divide-y divide-outline rounded-2xl border border-outline md:hidden">
        {rows.map((row) => (
          <li key={row.id} className="p-3.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm font-medium text-on-surface">
                {row.label}
              </span>
              <span className="tnum text-base font-semibold text-on-surface">
                {formatRaceTime(row.timeSeconds)}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span className="tnum">
                {formatPace(row.paceSecondsPerKm, unitSystem)}
              </span>
              <span className="tnum">
                VO2max only {formatRaceTime(row.flatTimeSeconds)}
              </span>
              {row.shapeAdjustmentPercent >= 0.05 ? (
                <span className="tnum">
                  Shape {formatShapeEffect(row.shapeAdjustmentPercent)}
                </span>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-3 hidden overflow-x-auto rounded-2xl border border-outline md:block">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">
            Shape-adjusted race prognosis for standard distances.
          </caption>
          <thead>
            <tr className="bg-surface-container/60 text-xs font-medium text-muted">
              <th scope="col" className="px-4 py-3">
                Distance
              </th>
              <th scope="col" className="px-3 py-3 text-right">
                Prognosis
              </th>
              <th scope="col" className="px-3 py-3 text-right">
                Pace
              </th>
              <th scope="col" className="px-3 py-3 text-right">
                VO2max only
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                <span className="inline-flex items-center gap-1">
                  Shape effect
                  <StatHelp label="Shape effect">
                    How much your current marathon shape slows the prediction
                    compared with your raw VO2max. Short races barely need
                    marathon shape.
                  </StatHelp>
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-outline">
                <th scope="row" className="px-4 py-3 font-medium text-on-surface">
                  {row.label}
                </th>
                <td className="tnum px-3 py-3 text-right font-semibold text-on-surface">
                  {formatRaceTime(row.timeSeconds)}
                </td>
                <td className="tnum px-3 py-3 text-right text-muted">
                  {formatPace(row.paceSecondsPerKm, unitSystem)}
                </td>
                <td className="tnum px-3 py-3 text-right text-muted">
                  {formatRaceTime(row.flatTimeSeconds)}
                </td>
                <td className="tnum px-4 py-3 text-right text-muted">
                  {formatShapeEffect(row.shapeAdjustmentPercent)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function RaceResultCalculator() {
  const [distanceId, setDistanceId] = useState<PrognosisDistanceId>("10k");
  const [timeInput, setTimeInput] = useState("40:00");
  const [secondDistanceId, setSecondDistanceId] =
    useState<PrognosisDistanceId>("half");
  const [secondTimeInput, setSecondTimeInput] = useState("");

  const referenceOption =
    PROGNOSIS_DISTANCE_OPTIONS.find((option) => option.id === distanceId) ??
    PROGNOSIS_DISTANCE_OPTIONS[2]!;
  const secondOption =
    PROGNOSIS_DISTANCE_OPTIONS.find(
      (option) => option.id === secondDistanceId,
    ) ?? PROGNOSIS_DISTANCE_OPTIONS[4]!;
  const referenceSeconds = parseDurationInput(timeInput);
  const referenceValid =
    referenceSeconds !== null &&
    referenceSeconds >= 60 &&
    referenceSeconds <= 12 * 3_600;
  const comparisonRows = useMemo(
    () =>
      referenceValid && referenceSeconds !== null
        ? compareModelsFromResult(referenceOption.km, referenceSeconds)
        : [],
    [referenceOption.km, referenceSeconds, referenceValid],
  );
  const referenceVo2 =
    referenceValid && referenceSeconds !== null
      ? raceEquivalentVo2max(referenceOption.km * 1_000, referenceSeconds)
      : null;
  const secondSeconds = parseDurationInput(secondTimeInput);
  const secondValid =
    secondSeconds !== null &&
    secondSeconds >= 60 &&
    secondSeconds <= 12 * 3_600 &&
    secondOption.km !== referenceOption.km;
  const bockRows = useMemo(() => {
    if (
      !secondValid ||
      secondSeconds === null ||
      !referenceValid ||
      referenceSeconds === null
    ) {
      return null;
    }
    return MODEL_COMPARISON_TARGETS.map((target) => ({
      id: target.id,
      seconds: predictBock(
        referenceOption.km,
        referenceSeconds,
        secondOption.km,
        secondSeconds,
        target.km,
      ),
    }));
  }, [
    referenceOption.km,
    referenceSeconds,
    referenceValid,
    secondOption.km,
    secondSeconds,
    secondValid,
  ]);

  return (
    <section
      aria-labelledby="prognosis-calculator-heading"
      className="rounded-2xl border border-outline bg-surface-muted/40 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3
          id="prognosis-calculator-heading"
          className="text-sm font-semibold text-on-surface"
        >
          Race result calculator
        </h3>
        <p className="text-xs text-muted">
          Compare VO2max, Riegel, Cameron, Steffny, and Bock from one result
        </p>
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <fieldset className="min-w-0">
          <legend className="text-xs font-medium text-muted">
            Reference result
          </legend>
          <div className="mt-1.5 grid grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-2">
            <div>
              <label htmlFor="prognosis-ref-distance" className="sr-only">
                Reference distance
              </label>
              <select
                id="prognosis-ref-distance"
                value={distanceId}
                onChange={(event) =>
                  setDistanceId(event.target.value as PrognosisDistanceId)
                }
                className={inputClassName()}
              >
                {PROGNOSIS_DISTANCE_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="prognosis-ref-time" className="sr-only">
                Reference finish time
              </label>
              <input
                id="prognosis-ref-time"
                type="text"
                inputMode="numeric"
                placeholder="40:00"
                value={timeInput}
                aria-invalid={!referenceValid}
                aria-describedby="prognosis-ref-hint"
                onChange={(event) => setTimeInput(event.target.value)}
                className={cn(inputClassName(!referenceValid), "tnum")}
              />
            </div>
          </div>
          <p id="prognosis-ref-hint" className="mt-1 text-[0.68rem] text-muted">
            {referenceValid && referenceVo2 !== null
              ? `Implies an effective VO2max of ${formatVo2(referenceVo2)}.`
              : "Enter a finish time like 40:00 or 1:30:00."}
          </p>
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="text-xs font-medium text-muted">
            Second result (optional, for Bock)
          </legend>
          <div className="mt-1.5 grid grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-2">
            <div>
              <label htmlFor="prognosis-second-distance" className="sr-only">
                Second result distance
              </label>
              <select
                id="prognosis-second-distance"
                value={secondDistanceId}
                onChange={(event) =>
                  setSecondDistanceId(
                    event.target.value as PrognosisDistanceId,
                  )
                }
                className={inputClassName(
                  secondTimeInput.trim() !== "" && !secondValid,
                )}
              >
                {PROGNOSIS_DISTANCE_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="prognosis-second-time" className="sr-only">
                Second result finish time
              </label>
              <input
                id="prognosis-second-time"
                type="text"
                inputMode="numeric"
                placeholder="1:30:00"
                value={secondTimeInput}
                aria-invalid={secondTimeInput.trim() !== "" && !secondValid}
                aria-describedby="prognosis-second-hint"
                onChange={(event) => setSecondTimeInput(event.target.value)}
                className={cn(
                  inputClassName(secondTimeInput.trim() !== "" && !secondValid),
                  "tnum",
                )}
              />
            </div>
          </div>
          <p id="prognosis-second-hint" className="mt-1 text-[0.68rem] text-muted">
            {secondTimeInput.trim() === ""
              ? "Add a race at a different distance to fit a Bock curve."
              : secondValid
                ? bockRows && bockRows.every((row) => row.seconds === null)
                  ? "Bock needs two results at clearly different distances and effort levels."
                  : "Bock predictions are included with the other models."
                : "Use another distance and a time like 1:30:00."}
          </p>
        </fieldset>
      </div>
      {comparisonRows.length > 0 ? (
        <>
          <ul className="mt-4 space-y-2 md:hidden">
            {comparisonRows.map((row) => {
              const bockSeconds =
                bockRows?.find((item) => item.id === row.id)?.seconds ?? null;
              return (
                <li
                  key={row.id}
                  className="rounded-xl border border-outline bg-surface p-3"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium text-on-surface">
                      {row.label}
                    </span>
                    <div className="text-right">
                      <p className="text-[0.65rem] font-medium text-muted">
                        VO2max
                      </p>
                      <p className="tnum text-sm font-semibold text-on-surface">
                        {row.vo2max === null ? "—" : formatRaceTime(row.vo2max)}
                      </p>
                    </div>
                  </div>
                  <dl
                    className={cn(
                      "mt-2 grid gap-x-3 gap-y-1.5 text-xs",
                      bockRows ? "grid-cols-2" : "grid-cols-3",
                    )}
                  >
                    <div>
                      <dt className="text-muted">Riegel</dt>
                      <dd className="tnum mt-0.5 font-medium text-on-surface">
                        {row.riegel === null ? "—" : formatRaceTime(row.riegel)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Cameron</dt>
                      <dd className="tnum mt-0.5 font-medium text-on-surface">
                        {row.cameron === null ? "—" : formatRaceTime(row.cameron)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Steffny</dt>
                      <dd className="tnum mt-0.5 font-medium text-on-surface">
                        {row.steffny === null ? "—" : formatRaceTime(row.steffny)}
                      </dd>
                    </div>
                    {bockRows ? (
                      <div>
                        <dt className="text-muted">Bock</dt>
                        <dd className="tnum mt-0.5 font-medium text-on-surface">
                          {bockSeconds === null ? "—" : formatRaceTime(bockSeconds)}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                </li>
              );
            })}
          </ul>

          <div className="mt-4 hidden overflow-x-auto rounded-2xl border border-outline bg-surface md:block">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Predicted times from the reference result, compared across five
                prediction models.
              </caption>
              <thead>
                <tr className="bg-surface-container/60 text-xs font-medium text-muted">
                  <th scope="col" className="px-4 py-3">
                    Distance
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    VO2max
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Riegel
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Cameron
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Steffny
                  </th>
                  {bockRows ? (
                    <th scope="col" className="px-4 py-3 text-right">
                      Bock
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map((row) => {
                  const bockSeconds =
                    bockRows?.find((item) => item.id === row.id)?.seconds ?? null;
                  return (
                    <tr key={row.id} className="border-t border-outline">
                      <th
                        scope="row"
                        className="px-4 py-3 font-medium text-on-surface"
                      >
                        {row.label}
                      </th>
                      <td className="tnum px-3 py-3 text-right font-semibold text-on-surface">
                        {row.vo2max === null ? "—" : formatRaceTime(row.vo2max)}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-muted">
                        {row.riegel === null ? "—" : formatRaceTime(row.riegel)}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-muted">
                        {row.cameron === null ? "—" : formatRaceTime(row.cameron)}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-muted">
                        {row.steffny === null ? "—" : formatRaceTime(row.steffny)}
                      </td>
                      {bockRows ? (
                        <td className="tnum px-4 py-3 text-right text-muted">
                          {bockSeconds === null ? "—" : formatRaceTime(bockSeconds)}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="mt-4 text-sm text-muted">
          Enter a valid distance and finish time to compare the models.
        </p>
      )}
    </section>
  );
}
