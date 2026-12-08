import {Bike, GitCompareArrows, Heart} from 'lucide-react';
import React, {useState} from 'react';
import {formatINR, formatKm, formatOwners} from '../lib/format.ts';
import type {Vehicle} from '../types.ts';

interface Props {
  vehicle: Vehicle;
  isSaved: boolean;
  isCompared: boolean;
  hideBuyerActions?: boolean;
  onOpen: (slug: string) => void;
  onToggleSave: (vehicleId: string) => void;
  onToggleCompare: (vehicleId: string) => void;
}

export const VehicleCard: React.FC<Props> = ({
  vehicle,
  isSaved,
  isCompared,
  hideBuyerActions = false,
  onOpen,
  onToggleSave,
  onToggleCompare,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [hovered, setHovered] = useState(false);

  const isSold = vehicle.status === 'Sold';
  const isReserved = vehicle.status === 'Reserved';

  return (
    <article
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="group flex flex-col rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 overflow-hidden transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md"
    >
      <div className="relative aspect-[4/3] w-full bg-neutral-100 dark:bg-neutral-900 overflow-hidden">
        <button
          type="button"
          onClick={() => onOpen(vehicle.slug)}
          className="block w-full h-full text-left focus-visible:outline-2 focus-visible:outline-[#C84B16]"
          aria-label={`View ${vehicle.year} ${vehicle.brand} ${vehicle.model}`}
        >
          {!imgFailed && vehicle.coverImageUrl ? (
            <>
              <img
                src={vehicle.coverImageUrl}
                alt={`${vehicle.year} ${vehicle.brand} ${vehicle.model} ${vehicle.variant} in ${vehicle.locationCity}`}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              />
              {hovered && vehicle.videoUrl && !isSold && (
                <video
                  src={vehicle.videoUrl}
                  muted
                  autoPlay
                  loop
                  playsInline
                  aria-hidden="true"
                  className="hidden md:block absolute inset-0 w-full h-full object-cover"
                />
              )}
            </>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-neutral-200 to-neutral-100 dark:from-neutral-800 dark:to-neutral-900 text-neutral-500">
              <Bike className="w-10 h-10 mb-2 opacity-60" />
              <span className="text-xs font-medium">{vehicle.brand} {vehicle.model}</span>
            </div>
          )}
        </button>

        {!hideBuyerActions && (
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSave(vehicle.id);
              }}
              aria-label={isSaved ? 'Remove from wishlist' : 'Save to wishlist'}
              className={`w-10 h-10 rounded-lg flex items-center justify-center backdrop-blur-sm transition-colors ${
                isSaved
                  ? 'bg-[#C84B16] text-white'
                  : 'bg-white/85 dark:bg-neutral-900/85 text-neutral-700 dark:text-neutral-200 hover:bg-white dark:hover:bg-neutral-800'
              }`}
            >
              <Heart className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleCompare(vehicle.id);
              }}
              aria-label={isCompared ? 'Remove from comparison' : 'Add to comparison'}
              className={`w-10 h-10 rounded-lg flex items-center justify-center backdrop-blur-sm transition-colors ${
                isCompared
                  ? 'bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900'
                  : 'bg-white/85 dark:bg-neutral-900/85 text-neutral-700 dark:text-neutral-200 hover:bg-white dark:hover:bg-neutral-800'
              }`}
            >
              <GitCompareArrows className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      <div className="p-4 flex flex-col flex-1 justify-between gap-3">
        <div>
          <div className="flex items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
            <span className="truncate">{vehicle.brand} · Grade {vehicle.conditionGrade}</span>
            <span
              className={`font-medium shrink-0 ${
                isSold
                  ? 'text-red-700 dark:text-red-400'
                  : isReserved
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {isSold ? 'Sold' : isReserved ? 'Reserved' : vehicle.spinMode === 'SPIN_360' ? '360° Ready' : 'Inspected'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onOpen(vehicle.slug)}
            className="mt-1 text-left w-full focus-visible:outline-2 focus-visible:outline-[#C84B16]"
          >
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 leading-snug truncate">
              {vehicle.year} {vehicle.model}
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 truncate mt-0.5">{vehicle.variant}</p>
          </button>

          <p className="mt-2.5 text-xs text-neutral-500 dark:text-neutral-400 truncate">
            {formatKm(vehicle.kmDriven)} · {formatOwners(vehicle.ownerCount)} · {vehicle.fuel} · {vehicle.locationCity}
          </p>
        </div>

        <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-baseline justify-between gap-2">
          <span className="font-mono-tabular text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            {formatINR(vehicle.askingPrice)}
          </span>
          <button
            type="button"
            onClick={() => onOpen(vehicle.slug)}
            className="text-xs font-semibold text-[#C84B16] dark:text-[#E65C23] hover:underline whitespace-nowrap shrink-0"
          >
            View Details
          </button>
        </div>
      </div>
    </article>
  );
};
