"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import type { LayerGroup, Map as LeafletMap, Renderer } from "leaflet";
import { MapPin, RefreshCw } from "lucide-react";
import {
  largestConnectedCluster,
  tileBounds,
  type MaxSquare,
  type VisitedTile,
} from "@/lib/explorer-tiles";

type MapStatus = "loading" | "ready" | "error";

const FALLBACK_TILE = "#2bb8a6";
const FALLBACK_FREQUENT = "#e07a24";
const FALLBACK_SQUARE = "#b84212";

function readColor(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const value = styles.getPropertyValue(name).trim();
  return value.length > 0 ? value : fallback;
}

function boundsForTile(
  x: number,
  y: number,
): [[number, number], [number, number]] {
  const bounds = tileBounds({ x, y });
  return [
    [bounds.south, bounds.west],
    [bounds.north, bounds.east],
  ];
}

/**
 * Map of explored geohash-6 tiles. Visited tiles are drawn as filled
 * rectangles on a canvas renderer, tiles visited three or more times get a
 * warmer color, and the largest full square is outlined.
 */
export function TilesMap({
  tiles,
  maxSquare,
  rangeKey = "all",
}: {
  tiles: readonly VisitedTile[];
  maxSquare: MaxSquare;
  /** Changes when the selected period changes so the map refits once. */
  rangeKey?: string;
}) {
  const hasTiles = tiles.length > 0;
  const [status, setStatus] = useState<MapStatus>("loading");
  const [retryKey, setRetryKey] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const layersRef = useRef<LayerGroup | null>(null);
  const fittedKeyRef = useRef<string | null>(null);
  const fittedCountRef = useRef<number>(-1);

  const hasFrequent = useMemo(
    () => tiles.some((tile) => tile.visits >= 3),
    [tiles],
  );
  const maxConnected = useMemo(() => largestConnectedCluster(tiles), [tiles]);
  const showsSquare = maxSquare.size > 0 && maxSquare.origin !== null;

  useEffect(() => {
    if (!hasTiles) return;
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let map: LeafletMap | null = null;
    let resizeObserver: ResizeObserver | null = null;
    setStatus("loading");

    async function createMap() {
      try {
        const L = (await import("leaflet")).default;
        if (cancelled || !containerRef.current) return;
        leafletRef.current = L;
        map = L.map(containerRef.current, {
          zoomControl: false,
          attributionControl: false,
          scrollWheelZoom: false,
          minZoom: 2,
          maxZoom: 19,
          worldCopyJump: true,
          zoomSnap: 0.25,
        });
        mapRef.current = map;

        L.control.zoom({ position: "bottomright" }).addTo(map);
        L.control.attribution({ position: "bottomleft", prefix: false }).addTo(map);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
          maxZoom: 19,
          className: "activity-map-tiles",
        }).addTo(map);

        rendererRef.current = L.canvas({ padding: 0.5 });
        layersRef.current = L.layerGroup().addTo(map);
        fittedKeyRef.current = null;
        fittedCountRef.current = -1;

        resizeObserver = new ResizeObserver(() => {
          map?.invalidateSize();
        });
        resizeObserver.observe(containerRef.current);

        if (!cancelled) setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      }
    }

    void createMap();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (map) map.remove();
      mapRef.current = null;
      leafletRef.current = null;
      rendererRef.current = null;
      layersRef.current = null;
      fittedKeyRef.current = null;
      fittedCountRef.current = -1;
    };
  }, [hasTiles, retryKey]);

  useEffect(() => {
    if (status !== "ready") return;
    const map = mapRef.current;
    const L = leafletRef.current;
    const renderer = rendererRef.current;
    const layers = layersRef.current;
    if (!map || !L || !renderer || !layers) return;

    layers.clearLayers();
    const styles = window.getComputedStyle(document.documentElement);
    const tileColor = readColor(styles, "--zone-2", FALLBACK_TILE);
    const frequentColor = readColor(styles, "--zone-5", FALLBACK_FREQUENT);
    const squareColor = readColor(styles, "--chart-finish", FALLBACK_SQUARE);
    const bounds = L.latLngBounds([]);

    for (const tile of tiles) {
      const freq = tile.visits >= 3;
      const color = freq ? frequentColor : tileColor;
      const rectangle = L.rectangle(boundsForTile(tile.x, tile.y), {
        renderer,
        interactive: false,
        weight: 0.6,
        color,
        fillColor: color,
        fillOpacity: freq ? 0.85 : 0.55,
        lineJoin: "round",
      });
      rectangle.addTo(layers);
      bounds.extend(rectangle.getBounds());
    }

    if (maxSquare.size > 0 && maxSquare.origin) {
      const southWest = maxSquare.origin;
      const northEast = {
        x: southWest.x + maxSquare.size - 1,
        y: southWest.y + maxSquare.size - 1,
      };
      const sw = tileBounds(southWest);
      const ne = tileBounds(northEast);
      L.rectangle(
        [
          [sw.south, sw.west],
          [ne.north, ne.east],
        ],
        {
          renderer,
          interactive: false,
          weight: 2.5,
          color: squareColor,
          fill: false,
        },
      ).addTo(layers);
    }

    // Refit when the period changes and while routes are still streaming in,
    // so tiles from later batches stay inside the view.
    if (
      (fittedKeyRef.current !== rangeKey ||
        fittedCountRef.current !== tiles.length) &&
      bounds.isValid()
    ) {
      map.fitBounds(bounds, { padding: [24, 24], maxZoom: 14 });
      fittedKeyRef.current = rangeKey;
      fittedCountRef.current = tiles.length;
    }
  }, [tiles, maxSquare, rangeKey, status]);

  if (!hasTiles) {
    return (
      <div className="flex min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-outline bg-surface-muted/60 px-5 py-8 text-center">
        <MapPin aria-hidden="true" className="size-6 text-muted" />
        <p className="mt-3 text-sm font-semibold text-on-surface">
          No GPS routes in this period
        </p>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">
          Log an activity with GPS, or choose a longer period to see tiles.
        </p>
      </div>
    );
  }

  return (
    <div className="activity-map relative overflow-hidden rounded-2xl border border-outline bg-surface-muted/60">
      <div
        ref={containerRef}
        role="region"
        aria-label="Explored tiles map"
        className="h-[380px] w-full sm:h-[460px]"
      />
      {status === "ready" ? (
        <div className="pointer-events-none absolute left-3 top-3 z-[500]">
          <ul
            aria-label="Map legend"
            className="flex flex-col gap-1.5 rounded-xl bg-[color-mix(in_oklab,var(--surface)_86%,transparent)] px-3 py-2 text-[0.7rem] font-medium leading-none text-on-surface shadow-panel backdrop-blur-md"
          >
            <li className="inline-flex items-center gap-2">
              <span
                aria-hidden="true"
                className="size-3 rounded-[3px] opacity-70"
                style={{ backgroundColor: "var(--zone-2)" }}
              />
              Visited tile
            </li>
            {hasFrequent ? (
              <li className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-3 rounded-[3px]"
                  style={{ backgroundColor: "var(--zone-5)" }}
                />
                Visited 3+ times
              </li>
            ) : null}
            {showsSquare ? (
              <li className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-3 rounded-[3px] border-2"
                  style={{ borderColor: "var(--chart-finish)" }}
                />
                Largest square · {maxSquare.size} × {maxSquare.size}
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
      {status === "loading" ? (
        <div
          aria-busy="true"
          aria-label="Loading tiles map"
          className="absolute inset-0 z-[900] grid place-items-center bg-surface-container/80 backdrop-blur-sm"
        >
          <span className="inline-flex items-center gap-2 text-sm font-medium text-muted">
            <span className="skeleton block size-4 rounded-full" />
            Loading map...
          </span>
        </div>
      ) : null}
      {status === "error" ? (
        <div className="absolute inset-0 z-[900] grid place-items-center bg-surface-container/90 px-5 text-center">
          <div>
            <p className="text-sm font-semibold text-on-surface">
              The map could not load.
            </p>
            <p className="mt-1 text-xs text-muted">
              Check your connection and try again.
            </p>
            <button
              type="button"
              onClick={() => setRetryKey((value) => value + 1)}
              className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl border border-outline-strong bg-surface px-3.5 text-xs font-medium text-on-surface transition-colors hover:bg-surface-muted"
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              Try again
            </button>
          </div>
        </div>
      ) : null}
      <p className="sr-only">
        Map with {tiles.length} visited tiles, a largest connected group of{" "}
        {maxConnected} tiles, and a largest full square of {maxSquare.size} by{" "}
        {maxSquare.size} tiles.
      </p>
    </div>
  );
}
