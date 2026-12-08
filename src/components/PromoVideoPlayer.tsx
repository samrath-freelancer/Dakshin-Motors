import {Captions, Download, Film, Play, Share2} from 'lucide-react';
import React, {useState} from 'react';
import type {VideoAsset, VideoJob} from '../types.ts';

interface Props {
  videoAsset: VideoAsset | null;
  videoJob: VideoJob | null;
  vehicleTitle: string;
  isAdmin?: boolean;
  onPlayTrack?: () => void;
}

export const PromoVideoPlayer: React.FC<Props> = ({
  videoAsset,
  videoJob,
  vehicleTitle,
  isAdmin = false,
  onPlayTrack,
}) => {
  const [activated, setActivated] = useState(false);
  const [format, setFormat] = useState<'horizontal' | 'vertical'>('horizontal');
  const [showTranscript, setShowTranscript] = useState(false);

  if (!videoAsset) {
    return (
      <div className="aspect-[16/9] w-full rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-col items-center justify-center p-6 text-center">
        <Film className="w-8 h-8 text-neutral-400 mb-2" />
        <p className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
          {videoJob && ['Queued', 'Processing'].includes(videoJob.status)
            ? `Generating studio promo video (${videoJob.progress}%)...`
            : 'Promo video not generated yet'}
        </p>
        <p className="mt-1 text-xs text-neutral-500">
          {videoJob?.status === 'Failed'
            ? videoJob.errorMessage || 'Generation failed — retry from Admin Desk'
            : 'Admins can generate Clean, Bold, or Cinematic Reels from the listing editor.'}
        </p>
      </div>
    );
  }

  const activeUrl = format === 'vertical' ? videoAsset.verticalMp4Url : videoAsset.horizontalMp4Url;
  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';
  const waHref = `https://wa.me/?text=${encodeURIComponent(`Check out this ${vehicleTitle} on Dakshin Motors: ${shareUrl}`)}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs">
          <button
            type="button"
            onClick={() => setFormat('horizontal')}
            className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              format === 'horizontal'
                ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Widescreen 16:9
          </button>
          <button
            type="button"
            onClick={() => setFormat('vertical')}
            className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
              format === 'vertical'
                ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Reels / Status 9:16
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap"
          >
            <Captions className="w-3.5 h-3.5" />
            Transcript
          </button>
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap"
          >
            <Share2 className="w-3.5 h-3.5" />
            WhatsApp
          </a>
          {isAdmin && (
            <a
              href={activeUrl}
              download
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-xs font-medium whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              MP4
            </a>
          )}
        </div>
      </div>

      <div
        className={`relative rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-black mx-auto ${
          format === 'vertical' ? 'max-w-[320px] aspect-[9/16]' : 'w-full aspect-[16/9]'
        }`}
      >
        {!activated ? (
          <button
            type="button"
            onClick={() => {
              setActivated(true);
              onPlayTrack?.();
            }}
            className="relative w-full h-full group flex items-center justify-center"
            aria-label={`Play promo video for ${vehicleTitle}`}
          >
            <img
              src={videoAsset.posterUrl}
              alt={`${vehicleTitle} promo poster`}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition-opacity"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
            <div className="absolute flex items-center gap-2.5 px-5 py-3 rounded-full bg-[#C84B16] text-white font-semibold text-sm shadow-lg group-hover:scale-105 transition-transform">
              <Play className="w-4 h-4 fill-current" />
              <span>Play Promo ({videoAsset.durationSec}s · {videoAsset.templateStyle})</span>
            </div>
          </button>
        ) : (
          <video
            key={activeUrl}
            src={activeUrl}
            poster={videoAsset.posterUrl}
            controls
            autoPlay
            playsInline
            className="w-full h-full object-contain bg-black"
          />
        )}
      </div>

      {showTranscript && (
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 p-3 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
          <strong className="block text-neutral-900 dark:text-neutral-100 mb-1">Video Transcript &amp; Captions</strong>
          {videoAsset.transcript}
        </div>
      )}
    </div>
  );
};
