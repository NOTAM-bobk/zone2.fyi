"use client";

import { useEffect, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { LocateFixed, RefreshCw } from "lucide-react";
import {
  roundRouteCoordinate,
  type CreatorRoutePoint,
} from "@/lib/activity-files/creator";

type MapStatus = "loading" | "ready" | "error";

const OVERLAY_SURFACE =
  "bg-[color-mix(in_oklab,var(--surface)_88%,transparent)] shadow-panel backdrop-blur-md";

function dotHtml(kind: "start" | "middle" | "finish"): string {
  return kind === "start"
    ? '<span class="creator-route-dot" data-kind="start"></span>'
    : kind === "finish"
      ? '<span class="creator-route-dot" data-kind="finish"></span>'
      : '<span class="creator-route-dot"></span>';
}

/**
 * Route editor map for the activity file creator. Click the map to add a
 * route point and drag a point to move it. Pan, zoom buttons, and pinch zoom
 * stay on for the map; page scroll and double-click zoom stay off so clicks
 * only add points.
 */
export function ActivityRouteMap({
  points,
  onAdd,
  onMove,
}: {
  points: readonly CreatorRoutePoint[];
  onAdd: (point: CreatorRoutePoint) => void;
  onMove: (index: number, point: CreatorRoutePoint) => void;
}) {
  const [status, setStatus] = useState<MapStatus>("loading");
  const [retryKey, setRetryKey] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const layerRef = useRef<LayerGroup | null>(null);
  const onAddRef = useRef(onAdd);
  const onMoveRef = useRef(onMove);
  const draggingRef = useRef(false);
  const previousCountRef = useRef(0);
  const pointsCountRef = useRef(points.length);

  useEffect(() => {
    onAddRef.current = onAdd;
    onMoveRef.current = onMove;
    pointsCountRef.current = points.length;
  }, [onAdd, onMove, points.length]);

  useEffect(() => {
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
          doubleClickZoom: false,
          minZoom: 2,
          maxZoom: 19,
          worldCopyJump: true,
          zoomSnap: 0.25,
        }).setView([30, 0], 2);
        mapRef.current = map;

        L.control.zoom({ position: "bottomright" }).addTo(map);
        L.control.attribution({ position: "bottomleft", prefix: false }).addTo(
          map,
        );
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
          maxZoom: 19,
          className: "activity-map-tiles",
        }).addTo(map);

        layerRef.current = L.layerGroup().addTo(map);
        previousCountRef.current = pointsCountRef.current;
        map.on("click", (event) => {
          if (draggingRef.current) return;
          onAddRef.current({
            lat: roundRouteCoordinate(event.latlng.lat),
            lon: roundRouteCoordinate(event.latlng.lng),
          });
        });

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
      layerRef.current = null;
      draggingRef.current = false;
      previousCountRef.current = 0;
    };
    // The map is created once per retry; points are drawn in a separate effect.
  }, [retryKey]);

  useEffect(() => {
    if (status !== "ready") return;
    const map = mapRef.current;
    const L = leafletRef.current;
    const layer = layerRef.current;
    if (!map || !L || !layer) return;

    layer.clearLayers();
    const latlngs = points.map(
      (point) => [point.lat, point.lon] as [number, number],
    );
    if (latlngs.length >= 2) {
      L.polyline(latlngs, {
        className: "activity-route-casing",
        weight: 8,
        opacity: 0.92,
        lineJoin: "round",
        lineCap: "round",
        interactive: false,
      }).addTo(layer);
      L.polyline(latlngs, {
        className: "activity-route",
        weight: 4,
        opacity: 0.96,
        lineJoin: "round",
        lineCap: "round",
        interactive: false,
      }).addTo(layer);
    }

    points.forEach((point, index) => {
      const kind =
        points.length === 1 || index === 0
          ? "start"
          : index === points.length - 1
            ? "finish"
            : "middle";
      const icon = L.divIcon({
        className: "creator-route-marker",
        html: dotHtml(kind),
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      const marker = L.marker([point.lat, point.lon], {
        icon,
        draggable: true,
        keyboard: true,
        title: `Route point ${index + 1}`,
        alt: `Route point ${index + 1}`,
      });
      marker.on("dragstart", () => {
        draggingRef.current = true;
      });
      marker.on("dragend", () => {
        const position = marker.getLatLng();
        onMoveRef.current(index, {
          lat: roundRouteCoordinate(position.lat),
          lon: roundRouteCoordinate(position.lng),
        });
        window.setTimeout(() => {
          draggingRef.current = false;
        }, 0);
      });
      marker.addTo(layer);
    });

    const first = points[0];
    if (
      previousCountRef.current === 0 &&
      points.length > 0 &&
      first &&
      map.getZoom() <= 4
    ) {
      map.setView([first.lat, first.lon], 13);
    }
    previousCountRef.current = points.length;
  }, [points, status]);

  function handleLocate() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationNote("Location is not available in this browser.");
      return;
    }
    setLocating(true);
    setLocationNote(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        mapRef.current?.setView(
          [position.coords.latitude, position.coords.longitude],
          14,
        );
      },
      () => {
        setLocating(false);
        setLocationNote(
          "Location access was blocked. Drag the map to your area, or add coordinates below.",
        );
      },
      { enableHighAccuracy: false, timeout: 8_000, maximumAge: 300_000 },
    );
  }

  return (
    <div className="activity-map relative overflow-hidden rounded-2xl border border-outline bg-surface-muted/60">
      <div
        ref={containerRef}
        role="region"
        aria-label="Route map editor"
        className="h-[300px] w-full sm:h-[340px]"
      />
      {status === "ready" ? (
        <>
          <div className="absolute left-3 top-3 z-[500] flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-2">
            <button
              type="button"
              onClick={handleLocate}
              disabled={locating}
              className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[0.7rem] font-medium leading-none text-on-surface disabled:opacity-60 ${OVERLAY_SURFACE}`}
            >
              <LocateFixed
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted"
                strokeWidth={1.8}
              />
              {locating ? "Finding your area..." : "Use my area"}
            </button>
            {locationNote ? (
              <p
                role="status"
                className={`pointer-events-auto rounded-xl px-2.5 py-2 text-[0.7rem] leading-snug text-on-surface ${OVERLAY_SURFACE}`}
              >
                {locationNote}
              </p>
            ) : null}
          </div>
          {points.length === 0 ? (
            <p
              className={`pointer-events-none absolute bottom-3 left-1/2 z-[500] -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-1.5 text-[0.7rem] font-medium leading-none text-on-surface ${OVERLAY_SURFACE}`}
            >
              Click the map to add the first point
            </p>
          ) : null}
        </>
      ) : null}
      {status === "loading" ? (
        <div
          aria-busy="true"
          aria-label="Loading map"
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
              You can still add route points by coordinates below, or try
              again.
            </p>
            <button
              type="button"
              onClick={() => {
                setStatus("loading");
                setRetryKey((value) => value + 1);
              }}
              className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl border border-outline-strong bg-surface px-3.5 text-xs font-medium text-on-surface transition-colors hover:bg-surface-muted"
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              Try again
            </button>
          </div>
        </div>
      ) : null}
      <p className="sr-only">
        Route map with {points.length} route{" "}
        {points.length === 1 ? "point" : "points"}. Click the map to add a
        point, or drag a point to move it. You can also add points by
        coordinates below the map.
      </p>
    </div>
  );
}
