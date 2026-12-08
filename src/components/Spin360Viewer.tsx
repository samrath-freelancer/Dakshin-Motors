import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import type {SpinData, SpinHotspot} from '../types.ts';

interface Props {
  spin: SpinData;
  title: string;
  onInteract?: () => void;
  adminEditable?: boolean;
  onSaveHotspots?: (hotspots: SpinHotspot[]) => Promise<void>;
}

export const Spin360Viewer: React.FC<Props> = ({
  spin,
  title,
  onInteract,
  adminEditable = false,
  onSaveHotspots,
}) => {
  const frames = spin.frames.length > 0 ? spin.frames : [];
  const thumbs = spin.thumbs.length === frames.length ? spin.thumbs : frames;
  const total = frames.length;
  const is360 = spin.mode === 'SPIN_360' && total >= 24;

  const [index, setIndex] = useState(0);
  const [autoRotate, setAutoRotate] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [loadedHiRes, setLoadedHiRes] = useState<Record<number, boolean>>({});
  const [activeHotspot, setActiveHotspot] = useState<SpinHotspot | null>(null);
  const [addingHotspot, setAddingHotspot] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newNote, setNewNote] = useState('');
  const [pendingCoords, setPendingCoords] = useState<{x: number; y: number} | null>(null);

  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const velocityRef = useRef(0);
  const interactedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const markInteracted = () => {
    if (!interactedRef.current) {
      interactedRef.current = true;
      onInteract?.();
    }
  };

  // Progressive preload: first load thumbs (under 2.5 MB), then current + neighbor hi-res frames
  useEffect(() => {
    if (total === 0) return;
    const toPreload = [index, (index + 1) % total, (index - 1 + total) % total, (index + 2) % total];
    for (const idx of toPreload) {
      if (!loadedHiRes[idx] && frames[idx]) {
        const img = new Image();
        img.src = frames[idx];
        img.onload = () => setLoadedHiRes((prev) => ({...prev, [idx]: true}));
      }
    }
  }, [index, total, frames, loadedHiRes]);

  // Preload remaining hi-res frames lazily after initial load
  useEffect(() => {
    if (total <= 1) return;
    const timer = setTimeout(() => {
      frames.forEach((src, i) => {
        if (!loadedHiRes[i]) {
          const img = new Image();
          img.src = src;
          img.onload = () => setLoadedHiRes((prev) => ({...prev, [i]: true}));
        }
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [total]);

  // Auto-rotate loop
  useEffect(() => {
    if (!autoRotate || total <= 1) return;
    const id = setInterval(() => {
      setIndex((prev) => (prev + 1) % total);
    }, 110);
    return () => clearInterval(id);
  }, [autoRotate, total]);

  const stepFrame = (delta: number) => {
    if (total === 0) return;
    markInteracted();
    setIndex((prev) => (prev + delta + total) % total);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (addingHotspot) return;
    draggingRef.current = true;
    startXRef.current = e.clientX;
    velocityRef.current = 0;
    setAutoRotate(false);
    markInteracted();
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current || total <= 1) return;
    const dx = e.clientX - startXRef.current;
    if (Math.abs(dx) >= 14) {
      const steps = Math.trunc(dx / 14);
      velocityRef.current = steps;
      startXRef.current = e.clientX;
      setIndex((prev) => (prev + (is360 ? -steps : steps) + total) % total);
    }
  };

  const handlePointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    // Subtle inertia settle
    if (Math.abs(velocityRef.current) >= 1 && total > 4) {
      const dir = velocityRef.current > 0 ? -1 : 1;
      setTimeout(() => setIndex((prev) => (prev + dir + total) % total), 60);
    }
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!adminEditable || !addingHotspot || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const xPercent = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const yPercent = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    setPendingCoords({x: xPercent, y: yPercent});
  };

  const commitHotspot = async () => {
    if (!pendingCoords || !newTitle.trim() || !onSaveHotspots) return;
    const updated: SpinHotspot[] = [
      ...spin.hotspots,
      {
        id: crypto.randomUUID(),
        frameIndex: index,
        xPercent: pendingCoords.x,
        yPercent: pendingCoords.y,
        title: newTitle.trim(),
        note: newNote.trim(),
      },
    ];
    await onSaveHotspots(updated);
    setPendingCoords(null);
    setAddingHotspot(false);
    setNewTitle('');
    setNewNote('');
  };

  const removeHotspot = async (id: string) => {
    if (!onSaveHotspots) return;
    await onSaveHotspots(spin.hotspots.filter((h) => h.id !== id));
    setActiveHotspot(null);
  };

  const currentHotspots = spin.hotspots.filter((h) =>
    is360 ? Math.abs(h.frameIndex - index) <= 1 : h.frameIndex === index
  );

  if (total === 0) {
    return (
      <div className="aspect-[4/3] w-full rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-sm text-neutral-500">
        No walk-around frames uploaded yet.
      </div>
    );
  }

  const currentSrc = loadedHiRes[index] ? frames[index] : thumbs[index] || frames[index];
  const currentAngle = Math.round((index * 360) / total);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 bg-neutral-950 p-4 md:p-8 flex flex-col justify-center'
          : 'relative w-full'
      }
    >
      <div className="flex items-center justify-between gap-3 mb-2.5 text-xs text-neutral-600 dark:text-neutral-400">
        <div className="flex items-center gap-2">
          <RotateCw className="w-3.5 h-3.5 text-[#C84B16]" />
          <span className="font-semibold text-neutral-900 dark:text-neutral-100">
            {is360 ? 'Interactive 360° Walk-Around' : 'Photo Tour'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">
            {is360 ? `${currentAngle}° (${index + 1}/${total})` : `Frame ${index + 1} of ${total}`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {is360 && (
            <button
              type="button"
              onClick={() => {
                markInteracted();
                setAutoRotate((v) => !v);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 whitespace-nowrap"
            >
              {autoRotate ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{autoRotate ? 'Pause' : 'Auto-Spin'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setZoom((z) => (z >= 2 ? 1 : Number((z + 0.5).toFixed(1))))}
            aria-label="Toggle zoom"
            className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            {zoom > 1 ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') stepFrame(-1);
          if (e.key === 'ArrowRight') stepFrame(1);
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onClick={handleStageClick}
        aria-label={`${title} ${is360 ? '360 degree interactive viewer' : 'guided photo tour'}`}
        className={`relative select-none overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#F3F2EE] dark:bg-neutral-900 focus-visible:outline-2 focus-visible:outline-[#C84B16] ${
          fullscreen ? 'max-h-[78vh] aspect-[4/3] mx-auto w-full max-w-5xl' : 'aspect-[4/3] w-full'
        } ${addingHotspot ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
      >
        <img
          src={currentSrc}
          alt={`${title} view ${index + 1}`}
          draggable={false}
          referrerPolicy="no-referrer"
          style={{transform: `scale(${zoom})`}}
          className="w-full h-full object-contain transition-transform duration-150 pointer-events-none"
        />

        {/* Interactive Hotspots */}
        {currentHotspots.map((h) => (
          <button
            key={h.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActiveHotspot(activeHotspot?.id === h.id ? null : h);
            }}
            style={{left: `${h.xPercent}%`, top: `${h.yPercent}%`}}
            aria-label={`Inspection note: ${h.title}`}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-[#C84B16] text-white text-xs font-bold shadow-md ring-2 ring-white flex items-center justify-center hover:scale-110 transition-transform"
          >
            +
          </button>
        ))}

        {activeHotspot && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-3 right-3 md:left-4 md:right-auto md:max-w-sm rounded-xl bg-white/95 dark:bg-neutral-900/95 border border-neutral-200 dark:border-neutral-700 p-3.5 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{activeHotspot.title}</p>
              <button
                type="button"
                onClick={() => setActiveHotspot(null)}
                className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>
            <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">{activeHotspot.note}</p>
            {adminEditable && (
              <button
                type="button"
                onClick={() => void removeHotspot(activeHotspot.id)}
                className="mt-2 text-xs font-medium text-red-600 hover:underline"
              >
                Delete Hotspot
              </button>
            )}
          </div>
        )}

        {/* Drag hint & step controls */}
        <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stepFrame(-1);
            }}
            aria-label="Previous angle"
            className="w-9 h-9 rounded-lg bg-white/90 dark:bg-neutral-900/90 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center hover:bg-white"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stepFrame(1);
            }}
            aria-label="Next angle"
            className="w-9 h-9 rounded-lg bg-white/90 dark:bg-neutral-900/90 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center hover:bg-white"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="pointer-events-none absolute top-3 left-3 rounded-md bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white">
          {is360 ? 'Drag or use ← → keys to rotate' : 'Photo Tour · Use arrows to step angles'}
        </div>
      </div>

      {spin.gapsWarning && !is360 && (
        <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{spin.gapsWarning}</p>
      )}

      {adminEditable && (
        <div className="mt-3 p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Admin Hotspot Editor · Frame {index + 1}
            </span>
            <button
              type="button"
              onClick={() => {
                setAddingHotspot((v) => !v);
                setPendingCoords(null);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C84B16] text-white"
            >
              {addingHotspot ? 'Cancel Placement' : 'Place Hotspot on Frame'}
            </button>
          </div>
          {addingHotspot && !pendingCoords && (
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              Click anywhere on the motorcycle image above to pin a hotspot on frame {index + 1}.
            </p>
          )}
          {pendingCoords && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <input
                type="text"
                placeholder="Hotspot title (e.g. New Rear Tyre)"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              />
              <input
                type="text"
                placeholder="Inspection note"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              />
              <button
                type="button"
                onClick={() => void commitHotspot()}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900"
              >
                Save Hotspot
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
