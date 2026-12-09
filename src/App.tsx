import {
  Bike,
  CheckCircle2,
  GitCompareArrows,
  Globe,
  Heart,
  Mail,
  MapPin,
  Menu,
  Moon,
  Phone,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  User,
  X,
} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {AdminConsoleView} from './components/AdminConsoleView.tsx';
import {AuthView} from './components/AuthView.tsx';
import {BuyerPortalView} from './components/BuyerPortalView.tsx';
import {CompareView} from './components/CompareView.tsx';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstallButton.tsx';
import {TradeInView} from './components/TradeInView.tsx';
import {VehicleCard} from './components/VehicleCard.tsx';
import {VehicleDetailView} from './components/VehicleDetailView.tsx';
import {apiFetch, setAuthToken} from './lib/api.ts';
import {formatINR} from './lib/format.ts';
import {type Locale, t} from './lib/i18n.ts';
import type {AuthUser, Branch, DealerProfile, MusicTrack, Vehicle} from './types.ts';

const HERO_IMG = '/src/assets/images/hero_dealership_showroom_1796755071159.jpg';

const DEFAULT_DEALER: DealerProfile = {
  businessName: 'Dakshin Motors',
  tagline: 'Inspected Pre-Owned Motorcycles & Scooters',
  accentColor: '#C84B16',
  phone: '+91 98450 24680',
  whatsappNumber: '919845024680',
  email: 'concierge@dakshinmotors.in',
  grievanceOfficerName: 'Raghavendra Iyer',
  grievanceOfficerEmail: 'grievance@dakshinmotors.in',
  razorpayEnabled: false,
  bookingTokenInr: 2000,
};

export default function App() {
  const [path, setPath] = useState<string>(() => window.location.pathname + window.location.search);
  const [locale, setLocale] = useState<Locale>('en');
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const saved = localStorage.getItem('dm_theme');
    if (saved) return saved === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  // Auth & Bootstrap
  const [user, setUser] = useState<AuthUser | null>(null);
  const [needsAdminBootstrap, setNeedsAdminBootstrap] = useState(false);
  const [requiresSetupToken, setRequiresSetupToken] = useState(false);
  const [dealer, setDealer] = useState<DealerProfile>(DEFAULT_DEALER);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [musicTracks, setMusicTracks] = useState<MusicTrack[]>([]);

  // Inventory & User Lists
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loadingVehicles, setLoadingVehicles] = useState(true);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [compareIds, setCompareIds] = useState<Set<string>>(new Set());

  // Filters (Inventory)
  const [searchQ, setSearchQ] = useState('');
  const [brandFilter, setBrandFilter] = useState('ALL');
  const [fuelFilter, setFuelFilter] = useState('ALL');
  const [locationFilter, setLocationFilter] = useState('ALL');
  const [priceMaxFilter, setPriceMaxFilter] = useState<number>(400000);
  const [sortOrder, setSortOrder] = useState('newest');
  const [savedPresets, setSavedPresets] = useState<Array<{label: string; brand: string; fuel: string; priceMax: number}>>(() => {
    try {
      return JSON.parse(localStorage.getItem('dm_saved_filters') || '[]');
    } catch {
      return [];
    }
  });

  // UI Feedback, Mobile Menu & DPDP Consent
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{msg: string; tone: 'ok' | 'err'} | null>(null);
  const [consentChoice, setConsentChoice] = useState<string | null>(() => localStorage.getItem('dm_dpdp_consent'));

  const notify = (msg: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({msg, tone});
    setTimeout(() => setToast(null), 4200);
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('dm_theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    document.documentElement.style.setProperty('--brand-accent', dealer.accentColor || '#C84B16');
  }, [dealer.accentColor]);

  useEffect(() => {
    const onPop = () => {
      setPath(window.location.pathname + window.location.search);
      setMobileMenuOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (nextPath: string) => {
    window.history.pushState({}, '', nextPath);
    setPath(nextPath);
    setMobileMenuOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setSavedIds(new Set());
    setCompareIds(new Set());
    navigate('/');
  };

  const refreshAuthAndActivity = async () => {
    try {
      const auth = await apiFetch<{
        authenticated: boolean;
        needsAdminBootstrap: boolean;
        requiresSetupToken: boolean;
        user: AuthUser | null;
      }>('/api/v1/auth/status');
      setNeedsAdminBootstrap(auth.needsAdminBootstrap);
      setRequiresSetupToken(auth.requiresSetupToken);
      setUser(auth.user);
      if (auth.user && auth.user.role === 'BUYER') {
        const act = await apiFetch<{wishlist: Vehicle[]; compare: Vehicle[]}>('/api/v1/my/activity');
        setSavedIds(new Set(act.wishlist.map((v) => v.id)));
        setCompareIds(new Set(act.compare.map((v) => v.id)));
      } else {
        setSavedIds(new Set());
        setCompareIds(new Set());
      }
    } catch {
      // Ignore initial check failure
    }
  };

  const loadVehicles = async (attempt = 0): Promise<void> => {
    setLoadingVehicles(true);
    try {
      const res = await apiFetch<{items: Vehicle[]}>('/api/v1/vehicles?pageSize=40');
      setVehicles(res.items);
      // The API can be briefly unavailable or still seeding during a cold start /
      // restart. Retry instead of showing an empty catalogue.
      if (res.items.length === 0 && attempt < 6) {
        window.setTimeout(() => void loadVehicles(attempt + 1), 1500 + attempt * 1000);
        return;
      }
    } catch {
      if (attempt < 6) {
        window.setTimeout(() => void loadVehicles(attempt + 1), 1500 + attempt * 1500);
        return;
      }
    }
    setLoadingVehicles(false);
  };

  useEffect(() => {
    void apiFetch<{dealer: DealerProfile; branches: Branch[]; musicTracks: MusicTrack[]}>('/api/v1/public/bootstrap')
      .then((b) => {
        setDealer(b.dealer);
        setBranches(b.branches);
        setMusicTracks(b.musicTracks);
      })
      .catch(() => {});
    void refreshAuthAndActivity();
    void loadVehicles();
  }, []);

  // Sync URL query params when visiting /inventory?...
  useEffect(() => {
    const [pathname, qs] = path.split('?');
    if (pathname === '/inventory' && qs) {
      const sp = new URLSearchParams(qs);
      if (sp.get('q')) setSearchQ(sp.get('q') || '');
      if (sp.get('brand')) setBrandFilter(sp.get('brand') || 'ALL');
      if (sp.get('fuel')) setFuelFilter(sp.get('fuel') || 'ALL');
      if (sp.get('location')) setLocationFilter(sp.get('location') || 'ALL');
      if (sp.get('priceMax')) setPriceMaxFilter(Number(sp.get('priceMax')) || 400000);
    }
  }, [path]);

  const handleToggleSave = async (vehicleId: string) => {
    if (!user) {
      notify('Sign in as a buyer to save motorcycles to your wishlist.', 'err');
      navigate('/account');
      return;
    }
    if (user.role !== 'BUYER') {
      notify('Wishlist is available for buyer accounts only.', 'err');
      return;
    }
    const prev = new Set(savedIds);
    const next = new Set(savedIds);
    const removing = next.has(vehicleId);
    if (removing) next.delete(vehicleId);
    else next.add(vehicleId);
    setSavedIds(next);
    try {
      await apiFetch(`/api/v1/wishlist/${vehicleId}`, {method: removing ? 'DELETE' : 'POST'});
      notify(removing ? 'Removed from wishlist' : 'Saved to wishlist', 'ok');
    } catch (err) {
      setSavedIds(prev);
      notify(err instanceof Error ? err.message : 'Unable to update wishlist', 'err');
    }
  };

  const handleToggleCompare = async (vehicleId: string) => {
    if (!user) {
      notify('Sign in as a buyer to compare motorcycles side by side.', 'err');
      navigate('/account');
      return;
    }
    if (user.role !== 'BUYER') {
      notify('Side-by-side comparison cart is for buyer accounts only.', 'err');
      return;
    }
    const prev = new Set(compareIds);
    const next = new Set(compareIds);
    const removing = next.has(vehicleId);
    if (!removing && next.size >= 3) {
      notify('You can compare up to 3 motorcycles at a time.', 'err');
      return;
    }
    if (removing) next.delete(vehicleId);
    else next.add(vehicleId);
    setCompareIds(next);
    try {
      await apiFetch(`/api/v1/compare/${vehicleId}`, {method: removing ? 'DELETE' : 'POST'});
      notify(removing ? 'Removed from Compare list' : 'Added to Compare list', 'ok');
    } catch (err) {
      setCompareIds(prev);
      notify(err instanceof Error ? err.message : 'Unable to update comparison list', 'err');
    }
  };

  const pathname = path.split('?')[0] || '/';
  const isVehicleDetailRoute = pathname.startsWith('/bikes/') && pathname.length > '/bikes/'.length;
  const knownRoutes = new Set(['/', '/inventory', '/compare', '/sell', '/account', '/admin', '/privacy', '/terms']);
  const isKnownRoute = knownRoutes.has(pathname) || isVehicleDetailRoute;

  useEffect(() => {
    const routeMeta: Record<string, {title: string; desc: string}> = {
      '/': {
        title: `${dealer.businessName} — Pre-Owned Motorcycles & Scooters`,
        desc: `${dealer.businessName}: Inspected pre-owned motorcycles and scooters across India with 360° walk-around views, promo reels, and transparent pricing.`,
      },
      '/inventory': {
        title: `Pre-Owned Motorcycle & Scooter Inventory | ${dealer.businessName}`,
        desc: `Browse 36-point inspected used motorcycles and electric scooters across Bengaluru, Chennai, and Pune with transparent INR pricing and EMI estimates.`,
      },
      '/sell': {
        title: `Sell or Trade-In Your Motorcycle | ${dealer.businessName}`,
        desc: `Request an instant valuation quote and doorstep inspection for your pre-owned motorcycle or scooter with fast bank payout and RC transfer.`,
      },
      '/compare': {
        title: `Compare Motorcycles Side by Side | ${dealer.businessName}`,
        desc: `Compare asking price, odometer, ownership history, insurance, and condition grades for up to 3 pre-owned two-wheelers.`,
      },
      '/account': {
        title: `Buyer Account & Wishlist | ${dealer.businessName}`,
        desc: `Manage saved bikes, enquiries, test-ride bookings, two-factor authentication, and DPDP privacy controls.`,
      },
      '/admin': {
        title: `Dealer Operations Console | ${dealer.businessName}`,
        desc: `Dealership inventory, 360° media uploads, promo video generation, leads CRM, and audit logs.`,
      },
      '/privacy': {
        title: `Privacy Policy & DPDP Act 2023 | ${dealer.businessName}`,
        desc: `Learn how ${dealer.businessName} safeguards your personal contact data under India's Digital Personal Data Protection Act, 2023.`,
      },
      '/terms': {
        title: `Terms of Inspection & Sale | ${dealer.businessName}`,
        desc: `Review inspection standards, showroom reservation policies, and transparent pricing terms at ${dealer.businessName}.`,
      },
    };
    const meta = !isKnownRoute
      ? {
          title: `Page Not Found (404) | ${dealer.businessName}`,
          desc: `The page you requested could not be found on ${dealer.businessName}.`,
        }
      : routeMeta[pathname];

    if (meta) {
      document.title = meta.title;
      const setMetaTag = (selector: string, content: string) => {
        const el = document.querySelector(selector);
        if (el) el.setAttribute('content', content);
      };
      setMetaTag('meta[name="description"]', meta.desc);
      setMetaTag('meta[property="og:title"]', meta.title);
      setMetaTag('meta[property="og:description"]', meta.desc);
    }
  }, [pathname, isKnownRoute, dealer.businessName]);
  const liveVehicles = useMemo(() => vehicles.filter((v) => v.status === 'Live' || v.status === 'Reserved'), [vehicles]);
  const soldVehicles = useMemo(() => vehicles.filter((v) => v.status === 'Sold'), [vehicles]);
  const brands = useMemo(() => Array.from(new Set(liveVehicles.map((v) => v.brand))).sort(), [liveVehicles]);
  const cities = useMemo(() => Array.from(new Set(liveVehicles.map((v) => v.locationCity))).sort(), [liveVehicles]);

  const filteredInventory = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    const list = liveVehicles.filter((v) => {
      if (q && !`${v.brand} ${v.model} ${v.variant} ${v.locationCity}`.toLowerCase().includes(q)) return false;
      if (brandFilter !== 'ALL' && v.brand !== brandFilter) return false;
      if (fuelFilter !== 'ALL' && v.fuel !== fuelFilter) return false;
      if (locationFilter !== 'ALL' && v.locationCity !== locationFilter) return false;
      if (v.askingPrice > priceMaxFilter) return false;
      return true;
    });
    if (sortOrder === 'price_asc') return [...list].sort((a, b) => a.askingPrice - b.askingPrice);
    if (sortOrder === 'price_desc') return [...list].sort((a, b) => b.askingPrice - a.askingPrice);
    if (sortOrder === 'km_asc') return [...list].sort((a, b) => a.kmDriven - b.kmDriven);
    if (sortOrder === 'year_desc') return [...list].sort((a, b) => b.year - a.year);
    return list;
  }, [liveVehicles, searchQ, brandFilter, fuelFilter, locationFilter, priceMaxFilter, sortOrder]);

  const compareVehicles = useMemo(() => vehicles.filter((v) => compareIds.has(v.id)), [vehicles, compareIds]);
  const isStaffOrAdmin = Boolean(user && ['SUPER_ADMIN', 'STAFF'].includes(user.role));

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAF8] text-neutral-900 dark:bg-[#0B0D10] dark:text-neutral-100">
      {/* Strict 3-Zone Top Navigation Bar + Mobile Drawer */}
      <header className="sticky top-0 z-40 bg-[#FAFAF8]/95 dark:bg-[#0B0D10]/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
        <div className="max-w-7xl mx-auto h-16 px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Clickable brand wordmark */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            className="font-display text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-100 hover:text-[#C84B16] transition-colors whitespace-nowrap shrink-0"
          >
            {dealer.businessName}
          </a>

          {/* Zone 2: Concise role-aware nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-neutral-600 dark:text-neutral-400">
            <button
              type="button"
              onClick={() => navigate('/')}
              className={`hover:text-neutral-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${pathname === '/' ? 'text-neutral-900 dark:text-white underline underline-offset-8' : ''}`}
            >
              {t(locale, 'nav_showroom')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className={`hover:text-neutral-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${pathname === '/inventory' ? 'text-neutral-900 dark:text-white underline underline-offset-8' : ''}`}
            >
              {t(locale, 'nav_inventory')}
            </button>
            {!isStaffOrAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/sell')}
                  className={`hover:text-neutral-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${pathname === '/sell' ? 'text-neutral-900 dark:text-white underline underline-offset-8' : ''}`}
                >
                  {t(locale, 'nav_sell')}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/compare')}
                  className={`hover:text-neutral-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${pathname === '/compare' ? 'text-neutral-900 dark:text-white underline underline-offset-8' : ''}`}
                >
                  {t(locale, 'nav_compare')} ({compareIds.size})
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => navigate('/account')}
              className={`hover:text-neutral-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${pathname === '/account' ? 'text-neutral-900 dark:text-white underline underline-offset-8' : ''}`}
            >
              {isStaffOrAdmin ? 'Profile' : t(locale, 'nav_account')}
            </button>
          </nav>

          {/* Zone 3: Primary action + Mobile Menu toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate(isStaffOrAdmin ? '/admin' : user ? '/account' : '/admin')}
              className="px-3.5 sm:px-4 py-2 rounded-lg bg-[#C84B16] hover:bg-[#AD3E10] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {isStaffOrAdmin ? 'Dealer Console' : user ? user.name.split(' ')[0] : needsAdminBootstrap ? 'Claim Admin' : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="md:hidden p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Accessible Mobile Slide-Down Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] px-4 py-4 space-y-4">
            <nav className="grid grid-cols-2 gap-2 text-sm font-medium">
              {[
                {label: t(locale, 'nav_showroom'), target: '/'},
                {label: t(locale, 'nav_inventory'), target: '/inventory'},
                ...(!isStaffOrAdmin
                  ? [
                      {label: t(locale, 'nav_sell'), target: '/sell'},
                      {label: `${t(locale, 'nav_compare')} (${compareIds.size})`, target: '/compare'},
                    ]
                  : []),
                {label: isStaffOrAdmin ? 'Profile' : t(locale, 'nav_account'), target: '/account'},
                {label: isStaffOrAdmin ? 'Dealer Console' : 'Staff Sign In', target: '/admin'},
                {label: 'Privacy & DPDP', target: '/privacy'},
                {label: 'Terms of Sale', target: '/terms'},
              ].map((item) => (
                <button
                  key={item.target}
                  type="button"
                  onClick={() => navigate(item.target)}
                  className={`px-3 py-2.5 rounded-lg text-left border transition-colors ${
                    pathname === item.target
                      ? 'border-[#C84B16] bg-[#C84B16]/10 text-[#C84B16] font-semibold'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
            <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-600 dark:text-neutral-400">
              <div className="flex flex-wrap items-center gap-3">
                <a href={`tel:${dealer.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1 hover:text-[#C84B16]">
                  <Phone className="w-3.5 h-3.5" />
                  {dealer.phone}
                </a>
                <a href={`mailto:${dealer.email}`} className="inline-flex items-center gap-1 hover:text-[#C84B16]">
                  <Mail className="w-3.5 h-3.5" />
                  {dealer.email}
                </a>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Mobile language selector"
                  value={locale}
                  onChange={(e) => setLocale(e.target.value as Locale)}
                  className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-transparent"
                >
                  <option value="en">EN</option>
                  <option value="hi">हिन्दी</option>
                  <option value="ta">தமிழ்</option>
                </select>
                <button
                  type="button"
                  onClick={() => setDark((d) => !d)}
                  aria-label="Toggle theme"
                  className="p-1.5 rounded border border-neutral-200 dark:border-neutral-700"
                >
                  {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Viewport */}
      <main className="flex-1">
        {/* HOME PAGE */}
        {pathname === '/' && (
          <div className="space-y-16 pb-16">
            {/* Storefront Hero (2-col split with full-height 16:9 showroom photo) */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                <div className="lg:col-span-6 flex flex-col justify-center space-y-6 py-4">
                  <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    Bengaluru · Chennai · Pune
                  </p>
                  <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 leading-[1.08] text-balance">
                    {t(locale, 'hero_title')}
                  </h1>
                  <p className="text-base text-neutral-600 dark:text-neutral-400 max-w-xl leading-relaxed">
                    {t(locale, 'hero_sub')}
                  </p>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      navigate(`/inventory?q=${encodeURIComponent(searchQ)}`);
                    }}
                    className="flex items-center gap-2 max-w-xl"
                  >
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder={t(locale, 'search_placeholder')}
                        className="w-full pl-10 pr-4 py-3 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#13161B] text-sm focus:outline-none focus:border-[#C84B16]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-5 py-3 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-sm font-semibold whitespace-nowrap shrink-0"
                    >
                      Search
                    </button>
                  </form>

                  {/* Interactive Brand & Budget Quick Filter Chips */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {['Royal Enfield', 'KTM', 'Ather', 'Honda'].map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => {
                          setBrandFilter(b);
                          navigate(`/inventory?brand=${encodeURIComponent(b)}`);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] text-xs font-medium hover:border-[#C84B16] transition-colors"
                      >
                        {b}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setPriceMaxFilter(150000);
                        navigate('/inventory?priceMax=150000');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] text-xs font-medium hover:border-[#C84B16] transition-colors"
                    >
                      Under ₹1.5L
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-6 rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-neutral-900 min-h-[300px]">
                  <img
                    src={HERO_IMG}
                    alt={`${dealer.businessName} showroom floor`}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>

              {/* 4-Column Trust Strip below hero split */}
              <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-4 border-y border-neutral-200 dark:border-neutral-800 py-5 text-sm">
                {[
                  ['36-Point Inspection', 'Engine compression, frame & brakes'],
                  ['Parivahan RC Verified', 'Zero pending challans or hypothecation'],
                  ['360° Studio Walk-Around', 'Inspect every angle & paint panel'],
                  ['Instant Financing & EMI', 'Up to 85% LTV with 24h RC transfer'],
                ].map(([title, desc]) => (
                  <div key={title} className="space-y-0.5">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">{title}</div>
                    <div className="text-xs text-neutral-500 dark:text-neutral-400">{desc}</div>
                  </div>
                ))}
              </div>
            </section>

            {/* Featured Collection */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">{t(locale, 'featured_heading')}</h2>
                  <p className="text-sm text-neutral-500 mt-1">
                    Showroom-ready motorcycles and electric scooters with verified service logs
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="text-sm font-semibold text-[#C84B16] hover:underline whitespace-nowrap shrink-0"
                >
                  {t(locale, 'browse_inventory')} →
                </button>
              </div>

              {loadingVehicles ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-80 rounded-xl bg-neutral-200 dark:bg-neutral-800 animate-pulse" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {liveVehicles.slice(0, 6).map((v) => (
                    <VehicleCard
                      key={v.id}
                      vehicle={v}
                      isSaved={savedIds.has(v.id)}
                      isCompared={compareIds.has(v.id)}
                      hideBuyerActions={isStaffOrAdmin}
                      onOpen={(slug) => navigate(`/bikes/${slug}`)}
                      onToggleSave={(id) => void handleToggleSave(id)}
                      onToggleCompare={(id) => void handleToggleCompare(id)}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Recently Sold Social Proof + Attributable Testimonials */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                <div className="lg:col-span-6 space-y-4">
                  <h2 className="text-2xl font-bold tracking-tight">{t(locale, 'recently_sold')}</h2>
                  <p className="text-sm text-neutral-500">
                    Transparent recent handovers across our South &amp; West India hubs.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {soldVehicles.slice(0, 2).map((sv) => (
                      <VehicleCard
                        key={sv.id}
                        vehicle={sv}
                        isSaved={false}
                        isCompared={false}
                        hideBuyerActions
                        onOpen={(slug) => navigate(`/bikes/${slug}`)}
                        onToggleSave={() => {}}
                        onToggleCompare={() => {}}
                      />
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-6 space-y-4">
                  <h2 className="text-2xl font-bold tracking-tight">Rider Reviews &amp; Showrooms</h2>
                  <div className="space-y-3">
                    <blockquote className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 text-sm space-y-2">
                      <p className="text-neutral-700 dark:text-neutral-300">
                        “Inspected the 2022 Classic 350 via the 360° walk-around from Mysuru before visiting Indiranagar. Every paint mark matched the hotspot notes and RC transfer closed in 9 days.”
                      </p>
                      <footer className="text-xs text-neutral-500">
                        Karthik Subramanian · Product Designer, Bengaluru
                      </footer>
                    </blockquote>
                    <blockquote className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 text-sm space-y-2">
                      <p className="text-neutral-700 dark:text-neutral-300">
                        “Bought my Ather 450X with certified 98% battery health report. Zero hidden broker fees and transparent EMI breakdown.”
                      </p>
                      <footer className="text-xs text-neutral-500">
                        Meenakshi Sundaram · Operations Lead, Chennai
                      </footer>
                    </blockquote>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                    {branches.map((br) => (
                      <div
                        key={br.id}
                        className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-3.5 space-y-1.5"
                      >
                        <a
                          href={`https://maps.google.com/?q=${br.lat},${br.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold hover:text-[#C84B16] transition-colors"
                        >
                          <MapPin className="w-3.5 h-3.5 text-[#C84B16]" />
                          {br.city}
                        </a>
                        <p className="text-[11px] text-neutral-500 line-clamp-2">{br.address}</p>
                        <a
                          href={`tel:${br.phone.replace(/\s+/g, '')}`}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C84B16] hover:underline"
                        >
                          <Phone className="w-3 h-3" />
                          {br.phone}
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* INVENTORY PAGE */}
        {pathname === '/inventory' && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-3xl font-bold tracking-tight">Pre-Owned Inventory</h1>
                <p className="text-xs text-neutral-500 mt-1">
                  Showing {filteredInventory.length} inspected motorcycles &amp; scooters
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const label = `${brandFilter === 'ALL' ? 'All' : brandFilter} · ${fuelFilter} ≤ ${formatINR(priceMaxFilter)}`;
                    const next = [{label, brand: brandFilter, fuel: fuelFilter, priceMax: priceMaxFilter}, ...savedPresets.slice(0, 3)];
                    setSavedPresets(next);
                    localStorage.setItem('dm_saved_filters', JSON.stringify(next));
                    notify('Filter preset saved', 'ok');
                  }}
                  className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium"
                >
                  Save Filter
                </button>
                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium"
                >
                  <option value="newest">Sort: Newest Listed</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                  <option value="km_asc">Odometer: Lowest km</option>
                  <option value="year_desc">Year: Newest Model</option>
                </select>
              </div>
            </div>

            {savedPresets.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-neutral-500">Saved presets:</span>
                {savedPresets.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setBrandFilter(p.brand);
                      setFuelFilter(p.fuel);
                      setPriceMaxFilter(p.priceMax);
                    }}
                    className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] hover:border-[#C84B16]"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}

            {/* Filter Bar */}
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Model, RTO, keyword..."
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
                />
              </div>
              <select
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              >
                <option value="ALL">All Brands</option>
                {brands.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
              <select
                value={fuelFilter}
                onChange={(e) => setFuelFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              >
                <option value="ALL">Petrol &amp; Electric</option>
                <option value="Petrol">Petrol</option>
                <option value="Electric">Electric</option>
              </select>
              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
              >
                <option value="ALL">All Cities</option>
                {cities.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <div>
                <div className="flex justify-between text-[11px] text-neutral-500 mb-1">
                  <span>Max Budget</span>
                  <span className="font-mono-tabular font-semibold">{formatINR(priceMaxFilter)}</span>
                </div>
                <input
                  type="range"
                  min={50000}
                  max={400000}
                  step={10000}
                  value={priceMaxFilter}
                  onChange={(e) => setPriceMaxFilter(Number(e.target.value))}
                  className="w-full accent-[#C84B16]"
                />
              </div>
            </div>

            {filteredInventory.length === 0 ? (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-12 text-center space-y-3">
                <SlidersHorizontal className="w-8 h-8 mx-auto text-neutral-400" />
                <p className="text-sm font-medium">No motorcycles match your current filters.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQ('');
                    setBrandFilter('ALL');
                    setFuelFilter('ALL');
                    setLocationFilter('ALL');
                    setPriceMaxFilter(400000);
                  }}
                  className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredInventory.map((v) => (
                  <VehicleCard
                    key={v.id}
                    vehicle={v}
                    isSaved={savedIds.has(v.id)}
                    isCompared={compareIds.has(v.id)}
                    hideBuyerActions={isStaffOrAdmin}
                    onOpen={(slug) => navigate(`/bikes/${slug}`)}
                    onToggleSave={(id) => void handleToggleSave(id)}
                    onToggleCompare={(id) => void handleToggleCompare(id)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* VEHICLE DETAIL PAGE */}
        {isVehicleDetailRoute && (
          <VehicleDetailView
            slug={pathname.replace('/bikes/', '')}
            user={user}
            dealer={dealer}
            branches={branches}
            savedIds={savedIds}
            compareIds={compareIds}
            onBack={() => navigate('/inventory')}
            onOpenVehicle={(slug) => navigate(`/bikes/${slug}`)}
            onOpenAdmin={() => navigate('/admin')}
            onRequireAuth={() => navigate('/account')}
            onToggleSave={(id) => void handleToggleSave(id)}
            onToggleCompare={(id) => void handleToggleCompare(id)}
            onNotify={notify}
          />
        )}

        {/* COMPARE PAGE (Buyers & Guests only) */}
        {pathname === '/compare' &&
          (isStaffOrAdmin ? (
            <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                Side-by-side comparison is designed for buyers. Manage your dealership inventory directly inside the Dealer Console.
              </p>
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
              >
                Open Dealer Console
              </button>
            </div>
          ) : (
            <CompareView
              vehicles={compareVehicles}
              onRemove={(id) => void handleToggleCompare(id)}
              onOpenVehicle={(slug) => navigate(`/bikes/${slug}`)}
              onBrowse={() => navigate('/inventory')}
            />
          ))}

        {/* SELL / TRADE-IN PAGE (Buyers & Guests only) */}
        {pathname === '/sell' &&
          (isStaffOrAdmin ? (
            <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                Dealership staff receive and review incoming trade-in appraisals inside the Leads Inbox.
              </p>
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
              >
                View Trade-In Leads
              </button>
            </div>
          ) : (
            <TradeInView onNotify={notify} />
          ))}

        {/* ACCOUNT / PROFILE PAGE */}
        {pathname === '/account' &&
          (!user ? (
            <AuthView
              needsAdminBootstrap={needsAdminBootstrap}
              requiresSetupToken={requiresSetupToken}
              onSuccess={() => {
                void refreshAuthAndActivity();
                notify('Signed in successfully!', 'ok');
              }}
              onNotify={notify}
            />
          ) : (
            <BuyerPortalView
              user={user}
              onOpenVehicle={(slug) => navigate(`/bikes/${slug}`)}
              onOpenAdmin={() => navigate('/admin')}
              onRefreshActivity={() => void refreshAuthAndActivity()}
              onLogout={handleLogout}
              onNotify={notify}
            />
          ))}

        {/* ADMIN CONSOLE */}
        {pathname === '/admin' &&
          (!isStaffOrAdmin ? (
            <AuthView
              needsAdminBootstrap={needsAdminBootstrap}
              requiresSetupToken={requiresSetupToken}
              onSuccess={(loggedUser) => {
                void refreshAuthAndActivity();
                if (['SUPER_ADMIN', 'STAFF'].includes(loggedUser.role)) {
                  notify('Welcome to Dealer Console', 'ok');
                } else {
                  navigate('/account');
                }
              }}
              onNotify={notify}
            />
          ) : (
            <AdminConsoleView
              user={user!}
              dealer={dealer}
              branches={branches}
              musicTracks={musicTracks}
              onDealerUpdated={(d) => setDealer(d)}
              onInventoryChanged={() => void loadVehicles()}
              onNotify={notify}
            />
          ))}

        {/* DPDP PRIVACY & GRIEVANCE PAGE */}
        {pathname === '/privacy' && (
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-5 text-sm leading-relaxed">
            <h1 className="text-3xl font-bold">Privacy Policy &amp; DPDP Act 2023 Compliance</h1>
            <p className="text-neutral-600 dark:text-neutral-400">
              {dealer.businessName} processes personal contact details solely for fulfilling vehicle enquiries, test-ride scheduling, trade-in appraisals, and RTO transfer documentation.
            </p>
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-2">
              <h2 className="font-semibold">Data Minimisation &amp; Retention</h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Phone numbers and addresses are encrypted at rest with AES-256-GCM. We never store Aadhaar/PAN numbers, debit/credit card details, or bank credentials in our database.
              </p>
              <h2 className="font-semibold pt-2">Grievance Officer Contact</h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{dealer.grievanceOfficerName}</span>
                <span aria-hidden="true">·</span>
                <a href={`mailto:${dealer.grievanceOfficerEmail}`} className="text-[#C84B16] hover:underline">
                  {dealer.grievanceOfficerEmail}
                </a>
                <span aria-hidden="true">·</span>
                <a href={`tel:${dealer.phone.replace(/\s+/g, '')}`} className="text-[#C84B16] hover:underline">
                  {dealer.phone}
                </a>
              </p>
            </div>
          </div>
        )}

        {pathname === '/terms' && (
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-5 text-sm leading-relaxed">
            <h1 className="text-3xl font-bold">Terms of Inspection &amp; Sale</h1>
            <p className="text-neutral-600 dark:text-neutral-400">
              All asking prices are in Indian Rupees (INR). Showroom reservations and refundable booking tokens (when enabled) are processed via hosted payment checkout without storing card credentials on our servers.
            </p>
          </div>
        )}

        {/* CUSTOM 404 PAGE */}
        {!isKnownRoute && (
          <div className="max-w-2xl mx-auto px-4 sm:px-6 py-20 text-center space-y-5">
            <div className="font-mono-tabular text-xs font-semibold uppercase tracking-widest text-[#C84B16]">
              Error 404
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">We couldn&apos;t find that page</h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-md mx-auto">
              The motorcycle listing or showroom page at <span className="font-mono-tabular">{pathname}</span> may have moved or sold out.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="px-5 py-2.5 rounded-lg bg-[#C84B16] hover:bg-[#AD3E10] text-white text-sm font-semibold"
              >
                Back to Showroom
              </button>
              <button
                type="button"
                onClick={() => navigate('/inventory')}
                className="px-5 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-sm font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Browse Inventory
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Footer with Clickable Contacts, Dynamic Copyright Year, Nav Links, Theme & Language */}
      <footer className="border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0B0D10] py-8 pb-24 md:pb-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6 text-xs text-neutral-500">
          <div className="space-y-1.5">
            <div>
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/');
                }}
                className="font-semibold text-neutral-900 dark:text-neutral-100 hover:text-[#C84B16] transition-colors"
              >
                {dealer.businessName}
              </a>
              {' · '}
              <span>{dealer.tagline}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <a href={`tel:${dealer.phone.replace(/\s+/g, '')}`} className="hover:text-neutral-900 dark:hover:text-neutral-200 hover:underline">
                {dealer.phone}
              </a>
              <span aria-hidden="true">·</span>
              <a href={`mailto:${dealer.email}`} className="hover:text-neutral-900 dark:hover:text-neutral-200 hover:underline">
                {dealer.email}
              </a>
              <span aria-hidden="true">·</span>
              <span>
                Grievance Officer:{' '}
                <a href={`mailto:${dealer.grievanceOfficerEmail}`} className="hover:text-neutral-900 dark:hover:text-neutral-200 hover:underline">
                  {dealer.grievanceOfficerEmail}
                </a>
              </span>
            </div>
            <div className="text-[11px] text-neutral-400">
              © {new Date().getFullYear()} {dealer.businessName}. All rights reserved.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={() => navigate('/')} className="hover:underline">
              {t(locale, 'nav_showroom')}
            </button>
            <button type="button" onClick={() => navigate('/inventory')} className="hover:underline">
              {t(locale, 'nav_inventory')}
            </button>
            {!isStaffOrAdmin && (
              <button type="button" onClick={() => navigate('/sell')} className="hover:underline">
                {t(locale, 'nav_sell')}
              </button>
            )}
            <button type="button" onClick={() => navigate('/privacy')} className="hover:underline">
              Privacy &amp; DPDP
            </button>
            <button type="button" onClick={() => navigate('/terms')} className="hover:underline">
              Terms
            </button>
            <a href="/api/v1/openapi.json" target="_blank" rel="noopener noreferrer" className="hover:underline">
              API Docs
            </a>

            <div className="inline-flex items-center gap-1 border border-neutral-200 dark:border-neutral-800 rounded-lg px-2 py-1">
              <Globe className="w-3.5 h-3.5" />
              <select
                aria-label="Select Language"
                value={locale}
                onChange={(e) => setLocale(e.target.value as Locale)}
                className="bg-transparent focus:outline-none"
              >
                <option value="en">EN</option>
                <option value="hi">हिन्दी</option>
                <option value="ta">தமிழ்</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label="Toggle Light/Dark theme"
              className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <PWAInstallButton />
          </div>
        </div>
      </footer>

      {/* Role-aware Mobile Bottom Nav (Hidden on PDP where sticky CTA bar shows) */}
      {!pathname.startsWith('/bikes/') && (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 dark:bg-[#13161B]/95 backdrop-blur-md border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-around text-[11px]">
          <button type="button" onClick={() => navigate('/')} className="flex flex-col items-center gap-0.5 px-3 py-1">
            <Bike className="w-4 h-4" />
            <span>Home</span>
          </button>
          <button type="button" onClick={() => navigate('/inventory')} className="flex flex-col items-center gap-0.5 px-3 py-1">
            <Search className="w-4 h-4" />
            <span>Bikes</span>
          </button>
          {isStaffOrAdmin ? (
            <button type="button" onClick={() => navigate('/admin')} className="flex flex-col items-center gap-0.5 px-3 py-1">
              <ShieldCheck className="w-4 h-4" />
              <span>Console</span>
            </button>
          ) : (
            <button type="button" onClick={() => navigate('/compare')} className="flex flex-col items-center gap-0.5 px-3 py-1">
              <GitCompareArrows className="w-4 h-4" />
              <span>Compare</span>
            </button>
          )}
          <button type="button" onClick={() => navigate('/account')} className="flex flex-col items-center gap-0.5 px-3 py-1">
            {user && !isStaffOrAdmin ? <Heart className="w-4 h-4" /> : <User className="w-4 h-4" />}
            <span>{isStaffOrAdmin ? 'Profile' : user ? 'Saved' : 'Account'}</span>
          </button>
        </nav>
      )}

      {/* DPDP Cookie & Analytics Consent Banner */}
      {!consentChoice && (
        <div className="fixed bottom-16 md:bottom-4 right-4 left-4 md:left-auto md:max-w-md z-40 rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-4 shadow-xl text-xs space-y-2.5">
          <div className="flex items-center gap-2 font-semibold text-neutral-900 dark:text-neutral-100">
            <ShieldCheck className="w-4 h-4 text-[#C84B16]" />
            <span>Privacy &amp; Analytics Consent (DPDP Act 2023)</span>
          </div>
          <p className="text-neutral-600 dark:text-neutral-400">
            We use essential session cookies and optional privacy-first listing analytics. No third-party ad trackers.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                localStorage.setItem('dm_dpdp_consent', 'all');
                setConsentChoice('all');
                void apiFetch('/api/v1/privacy/consent', {
                  method: 'POST',
                  body: JSON.stringify({purpose: 'ESSENTIAL_AND_ANALYTICS', granted: true}),
                }).catch(() => {});
              }}
              className="px-3 py-1.5 rounded-lg bg-[#C84B16] text-white font-semibold"
            >
              Accept All
            </button>
            <button
              type="button"
              onClick={() => {
                localStorage.setItem('dm_dpdp_consent', 'essential');
                setConsentChoice('essential');
                void apiFetch('/api/v1/privacy/consent', {
                  method: 'POST',
                  body: JSON.stringify({purpose: 'ESSENTIAL_ONLY', granted: false}),
                }).catch(() => {});
              }}
              className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 font-medium"
            >
              Essential Only
            </button>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed top-20 left-4 right-4 sm:left-auto sm:max-w-md z-50 rounded-lg px-4 py-2.5 text-xs font-medium shadow-lg flex items-center gap-2 ${
            toast.tone === 'err' ? 'bg-red-700 text-white' : 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast.msg}</span>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
