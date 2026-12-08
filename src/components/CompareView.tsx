import {GitCompareArrows, X} from 'lucide-react';
import React from 'react';
import {formatINR, formatKm, formatOwners} from '../lib/format.ts';
import type {Vehicle} from '../types.ts';

interface Props {
  vehicles: Vehicle[];
  onRemove: (id: string) => void;
  onOpenVehicle: (slug: string) => void;
  onBrowse: () => void;
}

export const CompareView: React.FC<Props> = ({vehicles, onRemove, onOpenVehicle, onBrowse}) => {
  if (vehicles.length === 0) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <GitCompareArrows className="w-10 h-10 mx-auto text-neutral-400" />
        <h1 className="text-2xl font-bold">Compare Motorcycles Side by Side</h1>
        <p className="text-sm text-neutral-500">
          Tap the compare icon on up to 3 listings in the showroom to inspect price, odometer, engine, and warranty side by side.
        </p>
        <button
          type="button"
          onClick={onBrowse}
          className="px-5 py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold"
        >
          Browse Inventory
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Compare Motorcycles ({vehicles.length}/3)</h1>
        <p className="text-xs text-neutral-500 mt-1">Side-by-side specification and valuation breakdown</p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 dark:border-neutral-800">
            <tr>
              <th className="p-4 w-44 text-xs font-medium text-neutral-500">Specification</th>
              {vehicles.map((v) => (
                <th key={v.id} className="p-4 min-w-[220px] align-top">
                  <div className="flex items-start justify-between gap-2">
                    <button type="button" onClick={() => onOpenVehicle(v.slug)} className="text-left group">
                      <img src={v.coverImageUrl} alt={v.model} className="w-full aspect-[4/3] rounded-lg object-cover mb-2" />
                      <div className="font-semibold group-hover:text-[#C84B16]">
                        {v.year} {v.brand} {v.model}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemove(v.id)}
                      aria-label="Remove from compare"
                      className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs sm:text-sm">
            {[
              ['Asking Price', (v: Vehicle) => formatINR(v.askingPrice)],
              ['Odometer', (v: Vehicle) => formatKm(v.kmDriven)],
              ['Fuel & CC', (v: Vehicle) => (v.engineCc > 0 ? `${v.fuel} · ${v.engineCc} cc` : 'Electric')],
              ['Ownership', (v: Vehicle) => formatOwners(v.ownerCount)],
              ['Condition Grade', (v: Vehicle) => `Grade ${v.conditionGrade}`],
              ['RTO & City', (v: Vehicle) => `${v.rtoCode} · ${v.locationCity}`],
              ['Insurance', (v: Vehicle) => v.insuranceType],
            ].map(([label, getter]) => (
              <tr key={String(label)}>
                <td className="p-4 text-neutral-500 font-medium">{String(label)}</td>
                {vehicles.map((v) => (
                  <td key={v.id} className="p-4 font-mono-tabular">
                    {(getter as (v: Vehicle) => string)(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
