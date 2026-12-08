import {Camera, Compass, Upload, X} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {apiFetch} from '../lib/api.ts';

interface Props {
  vehicleId: string;
  onClose: () => void;
  onUploaded: () => void;
}

export const CaptureGuideModal: React.FC<Props> = ({vehicleId, onClose, onUploaded}) => {
  const [tab, setTab] = useState<'guide' | 'camera'>('guide');
  const [streaming, setStreaming] = useState(false);
  const [heading, setHeading] = useState<number>(0);
  const [captured, setCaptured] = useState<Array<{angle: number; blob: Blob; previewUrl: string}>>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStreaming(false);
  };

  useEffect(() => {
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.alpha === 'number') {
        setHeading(Math.round((360 - e.alpha) % 360));
      }
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => {
      window.removeEventListener('deviceorientation', onOrientation);
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: 'environment', width: {ideal: 1280}, height: {ideal: 960}},
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setStreaming(true);
    } catch {
      setError('Camera permission unavailable in this browser. Use bulk file upload in the listing editor instead.');
    }
  };

  const captureFrame = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    const angle = captured.length * 15;
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const previewUrl = URL.createObjectURL(blob);
        setCaptured((prev) => [...prev, {angle: angle % 360, blob, previewUrl}]);
      },
      'image/jpeg',
      0.86
    );
  };

  const uploadCapturedFrames = async () => {
    if (captured.length === 0) return;
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('category', 'walkaround');
      fd.append('startAngle', '0');
      fd.append('angleStep', '15');
      captured.forEach((c, idx) => {
        fd.append('files', c.blob, `spin_${String(idx).padStart(2, '0')}.jpg`);
      });
      await apiFetch(`/api/v1/vehicles/${vehicleId}/images`, {method: 'POST', body: fd});
      stopCamera();
      onUploaded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const nextTargetAngle = (captured.length * 15) % 360;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between gap-4">
          <h3 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            360° Walk-Around Capture Guide &amp; Mobile Studio
          </h3>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"
            aria-label="Close capture guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 w-fit text-xs">
          <button
            type="button"
            onClick={() => setTab('guide')}
            className={`px-3 py-1.5 rounded-md font-medium ${tab === 'guide' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
          >
            Walk-Around Diagram &amp; Tips
          </button>
          <button
            type="button"
            onClick={() => setTab('camera')}
            className={`px-3 py-1.5 rounded-md font-medium ${tab === 'camera' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
          >
            PWA Camera Capture Mode
          </button>
        </div>

        {tab === 'guide' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 bg-neutral-50 dark:bg-neutral-900 flex flex-col items-center">
              <svg viewBox="0 0 240 240" className="w-48 h-48">
                <circle cx="120" cy="120" r="96" fill="none" stroke="#C84B16" strokeDasharray="6 6" strokeWidth="2" />
                {Array.from({length: 24}).map((_, i) => {
                  const rad = (i * 15 * Math.PI) / 180;
                  const x = 120 + Math.cos(rad) * 96;
                  const y = 120 + Math.sin(rad) * 96;
                  return <circle key={i} cx={x} cy={y} r="3.5" fill={i % 6 === 0 ? '#C84B16' : '#71717A'} />;
                })}
                <rect x="84" y="108" width="72" height="24" rx="10" fill="#18181B" />
                <text x="120" y="124" textAnchor="middle" fill="#FAFAF8" fontSize="10" fontFamily="sans-serif">
                  BIKE
                </text>
              </svg>
              <span className="mt-2 text-xs text-neutral-500">24–36 evenly spaced steps (10°–15° apart)</span>
            </div>
            <ul className="space-y-2.5 text-sm text-neutral-700 dark:text-neutral-300">
              <li>1. Park the motorcycle on its center stand against a plain wall or concrete bay.</li>
              <li>2. Maintain a constant 2.5 meter radius and waist-level camera height (approx 1.1m).</li>
              <li>3. Keep handlebars straight and shoot in even diffused daylight without harsh backlight.</li>
              <li>4. Capture 24 to 36 frames clockwise; fewer than 24 frames automatically renders a Photo Tour.</li>
            </ul>
          </div>
        ) : (
          <div className="space-y-4">
            {error && <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/40 p-2.5 rounded-lg">{error}</p>}
            <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-neutral-900 border border-neutral-800 flex items-center justify-center">
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
              {!streaming && (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="absolute inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold"
                >
                  <Camera className="w-4 h-4" />
                  Enable Camera &amp; Compass
                </button>
              )}
              {streaming && (
                <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-3">
                  <div className="flex items-center justify-between text-xs text-white bg-black/55 px-3 py-1.5 rounded-lg">
                    <span className="inline-flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5 text-[#E65C23]" />
                      Compass {heading}° · Next target {nextTargetAngle}°
                    </span>
                    <span className="font-mono-tabular">{captured.length} / 24 frames</span>
                  </div>
                  <div className="mx-auto w-2/3 h-1/2 border border-dashed border-white/60 rounded-xl" />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={!streaming}
                onClick={captureFrame}
                className="px-4 py-2.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-sm font-semibold disabled:opacity-40"
              >
                Capture Frame ({nextTargetAngle}°)
              </button>
              <button
                type="button"
                disabled={captured.length === 0 || uploading}
                onClick={() => void uploadCapturedFrames()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold disabled:opacity-40"
              >
                <Upload className="w-4 h-4" />
                {uploading ? 'Uploading...' : `Upload ${captured.length} Frames`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
