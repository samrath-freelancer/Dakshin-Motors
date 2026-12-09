import {
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Film,
  GitCompareArrows,
  Heart,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Phone,
  RotateCw,
  ShieldCheck,
} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {ApiError, apiFetch} from '../lib/api.ts';
import {calculateMonthlyEmi, formatINR, formatKm, formatOwners} from '../lib/format.ts';
import type {
  AuthUser,
  Branch,
  DealerProfile,
  SpinData,
  Vehicle,
  VehicleImageItem,
  VideoAsset,
  VideoJob,
} from '../types.ts';
import {PromoVideoPlayer} from './PromoVideoPlayer.tsx';
import {Spin360Viewer} from './Spin360Viewer.tsx';
import {VehicleCard} from './VehicleCard.tsx';

interface Props {
  slug: string;
  user: AuthUser | null;
  dealer: DealerProfile;
  branches: Branch[];
  savedIds: Set<string>;
  compareIds: Set<string>;
  onBack: () => void;
  onOpenVehicle: (slug: string) => void;
  onOpenAdmin: () => void;
  onRequireAuth: () => void;
  onToggleSave: (id: string) => void;
  onToggleCompare: (id: string) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export const VehicleDetailView: React.FC<Props> = ({
  slug,
  user,
  dealer,
  branches,
  savedIds,
  compareIds,
  onBack,
  onOpenVehicle,
  onOpenAdmin,
  onRequireAuth,
  onToggleSave,
  onToggleCompare,
  onNotify,
}) => {
  const isStaffOrAdmin = Boolean(user && ['SUPER_ADMIN', 'STAFF'].includes(user.role));
  const [loading, setLoading] = useState(true);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [images, setImages] = useState<VehicleImageItem[]>([]);
  const [spin, setSpin] = useState<SpinData | null>(null);
  const [videoAsset, setVideoAsset] = useState<VideoAsset | null>(null);
  const [videoJob, setVideoJob] = useState<VideoJob | null>(null);
  const [similar, setSimilar] = useState<Vehicle[]>([]);

  const [mediaTab, setMediaTab] = useState<'spin' | 'video' | 'gallery'>('spin');
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);

  // EMI state
  const [downPaymentPct, setDownPaymentPct] = useState(20);
  const [tenureMonths, setTenureMonths] = useState(36);
  const [interestRate, setInterestRate] = useState(11.5);

  // Enquiry & Test Ride forms
  const [activeAction, setActiveAction] = useState<'none' | 'enquire' | 'testride'>('none');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [offerPrice, setOfferPrice] = useState('');
  const [rideDate, setRideDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [rideSlot, setRideSlot] = useState('11:00 AM – 12:30 PM');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;
    setLoading(true);
    setNotFound(false);
    setLoadError(null);
    setVehicle(null);

    const load = (attempt: number) => {
      apiFetch<{
        vehicle: Vehicle;
        branch: Branch | null;
        images: VehicleImageItem[];
        spin: SpinData;
        videoAsset: VideoAsset | null;
        videoJob: VideoJob | null;
        similar: Vehicle[];
      }>(`/api/v1/vehicles/${encodeURIComponent(slug)}`)
        .then((res) => {
          if (!active) return;
          setVehicle(res.vehicle);
          setBranch(res.branch);
          setImages(res.images);
          setSpin(res.spin);
          setVideoAsset(res.videoAsset);
          setVideoJob(res.videoJob);
          setSimilar(res.similar);
          setMediaTab(res.spin?.mode === 'SPIN_360' ? 'spin' : res.videoAsset ? 'video' : 'gallery');
          setMessage(`Hi ${dealer.businessName}, I'm interested in the ${res.vehicle.year} ${res.vehicle.brand} ${res.vehicle.model}.`);
          const pdpTitle = `${res.vehicle.year} ${res.vehicle.brand} ${res.vehicle.model} — ${dealer.businessName}`;
          const pdpDesc = `${res.vehicle.year} ${res.vehicle.brand} ${res.vehicle.model} (${res.vehicle.variant}) · ${formatKm(res.vehicle.kmDriven)} · ${formatINR(res.vehicle.askingPrice)} in ${res.vehicle.locationCity}.`;
          document.title = pdpTitle;
          document.querySelector('meta[name="description"]')?.setAttribute('content', pdpDesc);
          document.querySelector('meta[property="og:title"]')?.setAttribute('content', pdpTitle);
          document.querySelector('meta[property="og:description"]')?.setAttribute('content', pdpDesc);
          setLoading(false);
        })
        .catch((err) => {
          if (!active) return;
          const status = err instanceof ApiError ? err.status : 0;
          if (status === 404) {
            setNotFound(true);
            setLoading(false);
            return;
          }
          // Cold starts/restarts surface as 5xx or network errors. Retry before
          // declaring the vehicle missing.
          if (attempt < 3) {
            retryTimer = window.setTimeout(() => load(attempt + 1), 1500 * (attempt + 1));
            return;
          }
          setLoadError(err instanceof Error ? err.message : 'Unable to load this vehicle right now.');
          setLoading(false);
        });
    };

    load(0);
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [slug, reloadKey]);

  const trackEvent = (eventType: 'video_play' | 'spin_interact' | 'whatsapp_click' | 'emi_calculate') => {
    if (!vehicle) return;
    void apiFetch('/api/v1/analytics/event', {
      method: 'POST',
      body: JSON.stringify({vehicleId: vehicle.id, eventType}),
    }).catch(() => {});
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-pulse">
        <div className="h-6 w-36 bg-neutral-200 dark:bg-neutral-800 rounded" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 aspect-[4/3] bg-neutral-200 dark:bg-neutral-800 rounded-xl" />
          <div className="lg:col-span-5 h-96 bg-neutral-200 dark:bg-neutral-800 rounded-xl" />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="text-lg font-semibold">Vehicle not found</p>
        <p className="text-sm text-neutral-500">This listing may have been sold or removed.</p>
        <button type="button" onClick={onBack} className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-sm font-medium">
          Return to Inventory
        </button>
      </div>
    );
  }

  if (!vehicle) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="text-lg font-semibold">We couldn't load this vehicle</p>
        <p className="text-sm text-neutral-500">
          {loadError || 'The service is temporarily unavailable. This usually resolves in a few seconds.'}
        </p>
        <div className="flex flex-wrap gap-2 justify-center">
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-sm font-medium"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-sm font-medium"
          >
            Return to Inventory
          </button>
        </div>
      </div>
    );
  }

  const downPaymentAmount = Math.round((vehicle.askingPrice * downPaymentPct) / 100);
  const loanPrincipal = Math.max(0, vehicle.askingPrice - downPaymentAmount);
  const monthlyEmi = calculateMonthlyEmi(loanPrincipal, interestRate, tenureMonths);

  const whatsappUrl = `https://wa.me/${dealer.whatsappNumber}?text=${encodeURIComponent(
    `Hello ${dealer.businessName}, I want details on ${vehicle.year} ${vehicle.brand} ${vehicle.model} (${formatINR(vehicle.askingPrice)}). Link: ${window.location.href}`
  )}`;

  const minOfferPrice = Math.max(10000, Math.round(vehicle.askingPrice * 0.6));
  const maxOfferPrice = vehicle.askingPrice;

  const handleEnquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const parsedOffer = offerPrice.trim() ? Number(offerPrice) : null;
    if (parsedOffer !== null) {
      if (!Number.isFinite(parsedOffer) || parsedOffer < minOfferPrice || parsedOffer > maxOfferPrice) {
        onNotify(`Offer price must be between ${formatINR(minOfferPrice)} and ${formatINR(maxOfferPrice)}.`, 'err');
        return;
      }
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/enquiries', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: vehicle.id,
          phone,
          message,
          offerPrice: parsedOffer,
        }),
      });
      onNotify('Enquiry submitted! Our showroom advisor will reach out shortly.', 'ok');
      setActiveAction('none');
      setPhone('');
      setOfferPrice('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to send enquiry', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestRideSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/test-rides', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: vehicle.id,
          branchId: vehicle.branchId || branches[0]?.id || 'branch-blr',
          preferredDate: rideDate,
          preferredSlot: rideSlot,
          phone,
        }),
      });
      onNotify('Test ride slot requested! Confirmation sent to your account.', 'ok');
      setActiveAction('none');
      setPhone('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to book test ride', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: `${vehicle.year} ${vehicle.brand} ${vehicle.model} ${vehicle.variant}`,
    description: vehicle.description,
    brand: {'@type': 'Brand', name: vehicle.brand},
    offers: {
      '@type': 'Offer',
      priceCurrency: 'INR',
      price: vehicle.askingPrice,
      availability: vehicle.status === 'Live' ? 'https://schema.org/InStock' : 'https://schema.org/LimitedAvailability',
    },
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-24 lg:pb-12 space-y-10">
      <script type="application/ld+json">{JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Inventory
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(window.location.href);
              onNotify('Listing link copied', 'ok');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Link
          </button>
          {!isStaffOrAdmin ? (
            <>
              <button
                type="button"
                onClick={() => onToggleCompare(vehicle.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  compareIds.has(vehicle.id)
                    ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 border-transparent'
                    : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                {compareIds.has(vehicle.id) ? 'Comparing' : 'Compare'}
              </button>
              <button
                type="button"
                onClick={() => onToggleSave(vehicle.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  savedIds.has(vehicle.id)
                    ? 'bg-[#C84B16] text-white border-transparent'
                    : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${savedIds.has(vehicle.id) ? 'fill-current' : ''}`} />
                {savedIds.has(vehicle.id) ? 'Saved' : 'Save'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C84B16] text-white text-xs font-semibold hover:bg-[#AD3E10]"
            >
              Manage in Dealer Console
            </button>
          )}
        </div>
      </div>

      {/* Main 2-column Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Interactive Media Stage */}
        <div className="lg:col-span-7 space-y-6">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs w-fit max-w-full">
            <button
              type="button"
              onClick={() => setMediaTab('spin')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${
                mediaTab === 'spin' ? 'bg-white dark:bg-neutral-900 shadow-sm text-neutral-900 dark:text-white' : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <RotateCw className="w-3.5 h-3.5" />
              {spin?.mode === 'SPIN_360' ? '360° Spin' : 'Photo Tour'}
            </button>
            <button
              type="button"
              onClick={() => setMediaTab('video')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${
                mediaTab === 'video' ? 'bg-white dark:bg-neutral-900 shadow-sm text-neutral-900 dark:text-white' : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              Promo Video
            </button>
            <button
              type="button"
              onClick={() => setMediaTab('gallery')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${
                mediaTab === 'gallery' ? 'bg-white dark:bg-neutral-900 shadow-sm text-neutral-900 dark:text-white' : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Photos ({images.length})
            </button>
          </div>

          {mediaTab === 'spin' && spin && (
            <Spin360Viewer
              spin={spin}
              title={`${vehicle.year} ${vehicle.brand} ${vehicle.model}`}
              onInteract={() => trackEvent('spin_interact')}
            />
          )}

          {mediaTab === 'video' && (
            <PromoVideoPlayer
              videoAsset={videoAsset}
              videoJob={videoJob}
              vehicleTitle={`${vehicle.year} ${vehicle.brand} ${vehicle.model}`}
              isAdmin={Boolean(user && ['SUPER_ADMIN', 'STAFF'].includes(user.role))}
              onPlayTrack={() => trackEvent('video_play')}
            />
          )}

          {mediaTab === 'gallery' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {images.map((img) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => setLightboxImg(img.largeUrl)}
                  className="group relative aspect-[4/3] rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900"
                >
                  <img
                    src={img.mediumUrl}
                    alt={`${vehicle.model} ${img.category}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                  <span className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white capitalize">
                    {img.category}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Description & Highlights */}
          <section className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-4">
            <h2 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Overview &amp; Condition</h2>
            <p className="text-sm sm:text-base text-neutral-700 dark:text-neutral-300 leading-relaxed">{vehicle.description}</p>
            {vehicle.highlights.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                {vehicle.highlights.map((h) => (
                  <div key={h} className="flex items-center gap-2 text-sm text-neutral-800 dark:text-neutral-200">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{h}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Specification Table */}
          <section className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-4">
            <h2 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Specifications &amp; Documents</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 text-sm">
              {[
                ['Make & Year', `${vehicle.brand} (${vehicle.year})`],
                ['Registration', `${vehicle.regYear} · ${vehicle.rtoCode} (${vehicle.regState})`],
                ['Odometer', formatKm(vehicle.kmDriven)],
                ['Ownership', formatOwners(vehicle.ownerCount)],
                ['Fuel / Displacement', vehicle.engineCc > 0 ? `${vehicle.fuel} · ${vehicle.engineCc} cc` : 'Electric'],
                ['Colour', vehicle.color],
                ['Condition Grade', `Grade ${vehicle.conditionGrade}`],
                ['RC Status', vehicle.rcAvailable ? 'Original RC Verified' : 'Pending'],
                ['Insurance', `${vehicle.insuranceType}${vehicle.insuranceValidUntil ? ` (until ${vehicle.insuranceValidUntil})` : ''}`],
                ['Accident History', vehicle.accidentFree ? 'Zero Accident Verified' : 'Minor History'],
                ['Service Record', vehicle.serviceHistory],
                ['Location', vehicle.locationCity],
              ].map(([label, value]) => (
                <div key={label} className="border-b border-neutral-100 dark:border-neutral-800 pb-2.5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">{label}</div>
                  <div className="mt-0.5 font-medium text-neutral-900 dark:text-neutral-100">{value}</div>
                </div>
              ))}
            </div>
          </section>

          {/* Inspection Checklist */}
          <section className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              <h2 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Showroom Inspection Report</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              {Object.entries(vehicle.inspection || {}).map(([k, val]) => (
                <div
                  key={k}
                  className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 dark:border-neutral-800 px-3.5 py-2.5 bg-white dark:bg-[#13161B]"
                >
                  <span className="text-neutral-600 dark:text-neutral-400 capitalize">{k.replace(/([A-Z])/g, ' $1')}</span>
                  <span className="font-medium text-neutral-900 dark:text-neutral-100 inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    {val}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right: Sticky Purchase & EMI Module */}
        <aside className="lg:col-span-5 lg:sticky lg:top-6 space-y-6">
          <div className="rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-6 space-y-5">
            <div>
              <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                {vehicle.brand} · {vehicle.rtoCode} · {vehicle.status}
              </div>
              <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
                {vehicle.year} {vehicle.brand} {vehicle.model}
              </h1>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{vehicle.variant}</p>
            </div>

            <div className="flex items-baseline justify-between gap-4 pb-4 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <div className="font-mono-tabular text-3xl font-bold text-neutral-900 dark:text-neutral-100">
                  {formatINR(vehicle.askingPrice)}
                </div>
                <div className="text-xs text-neutral-500 mt-0.5">
                  {vehicle.negotiable ? 'Negotiable at showroom inspection' : 'Fixed transparent price'} · EMI from{' '}
                  <span className="font-mono-tabular font-semibold text-neutral-900 dark:text-neutral-100">
                    {formatINR(monthlyEmi)}/mo
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-600 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-[#C84B16]" />
                {branch ? `${branch.name}, ${branch.city}` : vehicle.locationCity}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatKm(vehicle.kmDriven)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatOwners(vehicle.ownerCount)}</span>
            </div>

            {isStaffOrAdmin ? (
              <div className="rounded-lg bg-neutral-100 dark:bg-neutral-800/80 p-4 space-y-2.5 text-xs">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  Showroom Staff Preview
                </div>
                <p className="text-neutral-600 dark:text-neutral-400">
                  You are signed in as {user?.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Staff'}. Edit pricing, upload 360° photos, or generate promo reels inside the Dealer Console.
                </p>
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="w-full py-2.5 rounded-lg bg-[#C84B16] hover:bg-[#AD3E10] text-white text-xs font-semibold"
                >
                  Open Dealer Console
                </button>
              </div>
            ) : vehicle.status !== 'Sold' ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!user) return onRequireAuth();
                      setActiveAction(activeAction === 'testride' ? 'none' : 'testride');
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#C84B16] hover:bg-[#AD3E10] text-white text-sm font-semibold transition-colors"
                  >
                    <Calendar className="w-4 h-4" />
                    Book Test Ride
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!user) return onRequireAuth();
                      setActiveAction(activeAction === 'enquire' ? 'none' : 'enquire');
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-sm font-semibold hover:opacity-90 transition-opacity"
                  >
                    Send Enquiry
                  </button>
                </div>

                {user ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => trackEvent('whatsapp_click')}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs sm:text-sm font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800"
                    >
                      <MessageCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>WhatsApp Advisor</span>
                    </a>
                    <a
                      href={`tel:${dealer.phone.replace(/\s+/g, '')}`}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs sm:text-sm font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800"
                    >
                      <Phone className="w-4 h-4 text-[#C84B16] shrink-0" />
                      <span>{dealer.phone}</span>
                    </a>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="w-full px-4 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                  >
                    Sign in to unlock seller phone, WhatsApp &amp; price negotiation
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-lg bg-neutral-100 dark:bg-neutral-800 p-3 text-sm text-neutral-700 dark:text-neutral-300">
                This motorcycle has been sold. Explore similar inspected listings below.
              </div>
            )}

            {/* Inline Enquiry Form */}
            {!isStaffOrAdmin && activeAction === 'enquire' && (
              <form onSubmit={handleEnquirySubmit} className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
                <h3 className="text-sm font-semibold">Send Direct Enquiry</h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Direct connection with our showroom sales advisor for this vehicle.
                </p>
                <input
                  type="tel"
                  required
                  placeholder="Your mobile number (e.g. +91 98450 24680)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
                />
                {vehicle.negotiable && (
                  <div className="space-y-1">
                    <input
                      type="number"
                      min={minOfferPrice}
                      max={maxOfferPrice}
                      step={500}
                      placeholder={`Optional offer in INR (${formatINR(minOfferPrice)} – ${formatINR(maxOfferPrice)})`}
                      value={offerPrice}
                      onChange={(e) => setOfferPrice(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
                    />
                    <p className="text-[11px] text-neutral-500">
                      Acceptable offer range: {formatINR(minOfferPrice)} to {formatINR(maxOfferPrice)}
                    </p>
                  </div>
                )}
                <textarea
                  rows={3}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Sending...' : 'Confirm Enquiry'}
                </button>
              </form>
            )}

            {/* Inline Test Ride Form */}
            {activeAction === 'testride' && (
              <form onSubmit={handleTestRideSubmit} className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
                <h3 className="text-sm font-semibold">Book Showroom Test Ride</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="date"
                    required
                    value={rideDate}
                    onChange={(e) => setRideDate(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
                  />
                  <select
                    value={rideSlot}
                    onChange={(e) => setRideSlot(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                  >
                    <option>10:00 AM – 11:30 AM</option>
                    <option>11:00 AM – 12:30 PM</option>
                    <option>03:00 PM – 04:30 PM</option>
                    <option>05:00 PM – 06:30 PM</option>
                  </select>
                </div>
                <input
                  type="tel"
                  required
                  placeholder="Mobile number for slot confirmation"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 rounded-lg bg-[#C84B16] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Scheduling...' : 'Request Test Ride Slot'}
                </button>
              </form>
            )}
          </div>

          {/* Interactive EMI Calculator */}
          <div className="rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">EMI Calculator</h2>
              <span className="font-mono-tabular text-xl font-bold text-[#C84B16]">{formatINR(monthlyEmi)} / mo</span>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-neutral-600 dark:text-neutral-400">Down Payment ({downPaymentPct}%)</span>
                  <span className="font-mono-tabular font-medium">{formatINR(downPaymentAmount)}</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={60}
                  step={5}
                  value={downPaymentPct}
                  onChange={(e) => {
                    setDownPaymentPct(Number(e.target.value));
                    trackEvent('emi_calculate');
                  }}
                  className="w-full accent-[#C84B16]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-neutral-600 dark:text-neutral-400 mb-1">Tenure</label>
                  <div className="grid grid-cols-4 gap-1">
                    {[12, 24, 36, 48].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setTenureMonths(m)}
                        className={`py-1.5 rounded border font-mono-tabular ${
                          tenureMonths === m
                            ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 border-transparent'
                            : 'border-neutral-200 dark:border-neutral-700'
                        }`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-neutral-600 dark:text-neutral-400 mb-1">Interest Rate ({interestRate}% p.a.)</label>
                  <input
                    type="range"
                    min={8.5}
                    max={18}
                    step={0.5}
                    value={interestRate}
                    onChange={(e) => setInterestRate(Number(e.target.value))}
                    className="w-full accent-[#C84B16]"
                  />
                </div>
              </div>
              <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex justify-between text-neutral-500">
                <span>Loan Amount</span>
                <span className="font-mono-tabular">{formatINR(loanPrincipal)}</span>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Similar Bikes */}
      {similar.length > 0 && (
        <section className="pt-6 border-t border-neutral-200 dark:border-neutral-800 space-y-5">
          <h2 className="text-xl font-semibold">Similar Motorcycles</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {similar.map((s) => (
              <VehicleCard
                key={s.id}
                vehicle={s}
                isSaved={savedIds.has(s.id)}
                isCompared={compareIds.has(s.id)}
                hideBuyerActions={isStaffOrAdmin}
                onOpen={onOpenVehicle}
                onToggleSave={onToggleSave}
                onToggleCompare={onToggleCompare}
              />
            ))}
          </div>
        </section>
      )}

      {/* Lightbox */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        >
          <img src={lightboxImg} alt={vehicle.model} className="max-w-full max-h-[88vh] rounded-lg object-contain" />
        </div>
      )}

      {/* Slim Mobile Sticky CTA Bar (<= 56px, well under 15% mobile viewport cap; Buyers & Guests only) */}
      {!isStaffOrAdmin && vehicle.status !== 'Sold' && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 dark:bg-[#13161B]/95 backdrop-blur-md border-t border-neutral-200 dark:border-neutral-800 px-3 flex items-center gap-2">
          <a
            href={user ? `tel:${dealer.phone.replace(/\s+/g, '')}` : '#'}
            onClick={(e) => {
              if (!user) {
                e.preventDefault();
                onRequireAuth();
              }
            }}
            className="flex-1 h-10 rounded-lg border border-neutral-300 dark:border-neutral-700 inline-flex items-center justify-center gap-1.5 text-xs font-semibold"
          >
            <Phone className="w-3.5 h-3.5" />
            Call
          </a>
          <a
            href={user ? whatsappUrl : '#'}
            target={user ? '_blank' : undefined}
            rel="noopener noreferrer"
            onClick={(e) => {
              if (!user) {
                e.preventDefault();
                onRequireAuth();
              }
            }}
            className="flex-1 h-10 rounded-lg border border-neutral-300 dark:border-neutral-700 inline-flex items-center justify-center gap-1.5 text-xs font-semibold"
          >
            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
            WhatsApp
          </a>
          <button
            type="button"
            onClick={() => {
              if (!user) return onRequireAuth();
              setActiveAction('enquire');
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
            className="flex-[1.3] h-10 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
          >
            Enquire
          </button>
        </div>
      )}
    </div>
  );
};
