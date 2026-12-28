"use client";

import { useState, type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import type { HealthDimension, HealthDimensionId } from "@/lib/health";

const VIEW_WIDTH = 400;
const VIEW_HEIGHT = 332;
const CX = 200;
const CY = 160;
const RADIUS = 102;
const LABEL_RX = 130;
const LABEL_RY = 128;
const GRID_LEVELS = [0.33, 0.66, 1] as const;

type Point = { x: number; y: number };

function axisAngle(index: number): number {
  return ((-90 + index * 60) * Math.PI) / 180;
}

function polar(index: number, radius: number): Point {
  const angle = axisAngle(index);
  return {
    x: CX + Math.cos(angle) * radius,
    y: CY + Math.sin(angle) * radius,
  };
}

function labelLayout(index: number): {
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
} {
  const angle = axisAngle(index);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: CX + cos * LABEL_RX,
    y: CY + sin * LABEL_RY + (sin > 0.6 ? 8 : sin < -0.6 ? -4 : 4),
    anchor: Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end",
  };
}

/** Closed Catmull-Rom curve through the points, as a cubic Bezier path. */
function smoothClosedPath(points: readonly Point[]): string {
  const count = points.length;
  const first = points[0];
  if (count < 3 || !first) return "";
  let path = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let index = 0; index < count; index += 1) {
    const p0 = points[(index - 1 + count) % count]!;
    const p1 = points[index]!;
    const p2 = points[(index + 1) % count]!;
    const p3 = points[(index + 2) % count]!;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    path += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return `${path} Z`;
}

function clampPercent(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The health shape: six spokes in a fixed order. Each signal with data puts
 * a point on its spoke at its score, and a smooth closed curve joins those
 * points. Hover or tap a signal to see how it is scored and how many points
 * it adds to the overall grade. Missing signals leave their spoke open
 * instead of pulling the shape inward.
 */
export function HealthShape({
  dimensions,
}: {
  dimensions: readonly HealthDimension[];
}) {
  const reduceMotion = useReducedMotion();
  const [active, setActive] = useState<{
    id: HealthDimensionId;
    pinned: boolean;
  } | null>(null);

  const points = dimensions.map((item, index) =>
    item.score === null
      ? null
      : polar(index, Math.max(8, (item.score / 100) * RADIUS)),
  );
  const available = dimensions.filter(
    (item): item is HealthDimension & { score: number } =>
      item.score !== null,
  );
  const totalWeight = available.reduce((sum, item) => sum + item.weight, 0);
  const shapePoints = points.filter((point): point is Point => point !== null);
  const path = smoothClosedPath(shapePoints);
  const description = dimensions
    .map((item) =>
      item.score === null
        ? `${item.label} has no data`
        : `${item.label} ${item.score} out of 100`,
    )
    .join(", ");

  const activeIndex = active
    ? dimensions.findIndex((item) => item.id === active.id)
    : -1;
  const activeItem = activeIndex >= 0 ? dimensions[activeIndex] : undefined;
  const activePoint = activeIndex >= 0 ? points[activeIndex] : null;
  const activeShare =
    activeItem && activeItem.score !== null && totalWeight > 0
      ? {
          weightShare: (activeItem.weight / totalWeight) * 100,
          points:
            (activeItem.score / 100) * (activeItem.weight / totalWeight) * 100,
        }
      : null;

  function activate(id: HealthDimensionId, pinned: boolean) {
    setActive((previous) =>
      previous?.id === id && previous.pinned === pinned ? previous : { id, pinned },
    );
  }

  function handleKeyDown(
    event: KeyboardEvent<SVGGElement>,
    id: HealthDimensionId,
  ) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setActive((previous) =>
        previous?.id === id && previous.pinned
          ? null
          : { id, pinned: true },
      );
    } else if (event.key === "Escape") {
      setActive(null);
    }
  }

  const shape = (
    <svg
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label={`Health shape. ${description}.`}
      className="mx-auto block h-auto w-full max-w-[400px] select-none"
    >
      <g aria-hidden="true">
        {GRID_LEVELS.map((level) => (
          <circle
            key={level}
            cx={CX}
            cy={CY}
            r={RADIUS * level}
            fill="none"
            stroke="var(--outline)"
            strokeWidth={1}
          />
        ))}
        {dimensions.map((item, index) => {
          const end = polar(index, RADIUS);
          const highlighted = active?.id === item.id;
          return (
            <line
              key={item.id}
              x1={CX}
              y1={CY}
              x2={end.x}
              y2={end.y}
              stroke={highlighted ? "var(--outline-strong)" : "var(--outline)"}
              strokeWidth={highlighted ? 1.5 : 1}
              className="transition-[stroke,stroke-width] duration-150"
            />
          );
        })}

        {path ? (
          <path
            d={path}
            fill="var(--data)"
            fillOpacity={0.16}
            stroke="var(--data)"
            strokeWidth={2.4}
            strokeLinejoin="round"
          />
        ) : shapePoints.length === 2 ? (
          <line
            x1={shapePoints[0]!.x}
            y1={shapePoints[0]!.y}
            x2={shapePoints[1]!.x}
            y2={shapePoints[1]!.y}
            stroke="var(--data)"
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        ) : null}

        {points.map((point, index) => {
          if (!point) return null;
          const item = dimensions[index];
          if (!item) return null;
          const highlighted = active?.id === item.id;
          return (
            <circle
              key={item.id}
              cx={point.x}
              cy={point.y}
              r={highlighted ? 6 : 4}
              fill="var(--data)"
              stroke="var(--surface)"
              strokeWidth={2}
              style={{ transition: "r 150ms ease" }}
            />
          );
        })}
      </g>

      {dimensions.map((item, index) => {
        const label = labelLayout(index);
        const available = item.score !== null;
        const highlighted = active?.id === item.id;
        const labelText =
          item.score === null
            ? `${item.label}: no data. ${item.missingHint}`
            : `${item.label}: ${item.score} out of 100, ${item.valueLabel}, ${item.detail}.`;
        const point = points[index];
        return (
          <g
            key={item.id}
            role="button"
            tabIndex={0}
            aria-label={labelText}
            className="cursor-pointer focus-visible:outline-none"
            onPointerEnter={() =>
              setActive((previous) =>
                previous?.pinned ? previous : { id: item.id, pinned: false },
              )
            }
            onPointerLeave={() =>
              setActive((previous) =>
                previous?.id === item.id && !previous.pinned ? null : previous,
              )
            }
            onFocus={() => activate(item.id, false)}
            onBlur={() =>
              setActive((previous) =>
                previous?.id === item.id ? null : previous,
              )
            }
            onClick={() =>
              setActive((previous) =>
                previous?.id === item.id && previous.pinned
                  ? null
                  : { id: item.id, pinned: true },
              )
            }
            onKeyDown={(event) => handleKeyDown(event, item.id)}
          >
            {point ? (
              <circle cx={point.x} cy={point.y} r={22} fill="transparent" />
            ) : null}
            <rect
              x={
                label.anchor === "start"
                  ? label.x - 4
                  : label.anchor === "end"
                    ? label.x - 68
                    : label.x - 38
              }
              y={label.y - 14}
              width={label.anchor === "middle" ? 76 : 72}
              height={38}
              fill="transparent"
            />
            <text
              x={label.x}
              y={label.y}
              textAnchor={label.anchor}
              fill={highlighted ? "var(--on-surface)" : "var(--muted)"}
              fontSize={11.5}
              fontWeight={600}
              className="transition-[fill] duration-150"
            >
              {item.label}
            </text>
            <text
              x={label.x}
              y={label.y + 14}
              textAnchor={label.anchor}
              fill={
                highlighted
                  ? "var(--data)"
                  : available
                    ? "var(--on-surface)"
                    : "var(--faint)"
              }
              fontSize={available ? 12.5 : 10.5}
              fontWeight={available ? 700 : 500}
              style={{ fontVariantNumeric: "tabular-nums" }}
              className="transition-[fill] duration-150"
            >
              {available ? item.score : "No data"}
            </text>
          </g>
        );
      })}
    </svg>
  );

  return (
    <div>
      <div className="relative mx-auto w-full max-w-[400px]">
        {reduceMotion ? (
          shape
        ) : (
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            {shape}
          </motion.div>
        )}

        {activeItem && activePoint ? (
          <div
            className="pointer-events-none absolute z-20 w-max max-w-[16rem]"
            style={{
              left: `${clampPercent((activePoint.x / VIEW_WIDTH) * 100, 38, 62)}%`,
              top: `${clampPercent((activePoint.y / VIEW_HEIGHT) * 100, 8, 96)}%`,
              transform:
                activePoint.y > 108
                  ? "translate(-50%, calc(-100% - 12px))"
                  : "translate(-50%, 12px)",
            }}
          >
            <ChartTooltipCard
              title={activeItem.label}
              subtitle={
                activeItem.score === null
                  ? "No data yet"
                  : `${activeItem.valueLabel} · ${activeItem.detail}`
              }
              items={
                activeItem.score === null || !activeShare
                  ? [
                      {
                        key: "status",
                        label: "Signal score",
                        value: "No data",
                      },
                    ]
                  : [
                      {
                        key: "score",
                        label: "Signal score",
                        value: `${activeItem.score} / 100`,
                        color: "var(--data)",
                      },
                      {
                        key: "points",
                        label: "Adds to your score",
                        value: `+${activeShare.points.toFixed(1)} pts`,
                      },
                      {
                        key: "weight",
                        label: "Weight",
                        value: `${Math.round(activeShare.weightShare)}%`,
                      },
                    ]
              }
              footer={
                activeItem.score === null
                  ? activeItem.missingHint
                  : activeItem.reason
              }
            />
          </div>
        ) : null}
      </div>
      <p className="mt-1 text-center text-[0.68rem] text-muted">
        Hover or tap a signal to see how it is scored and what it adds.
      </p>
    </div>
  );
}
