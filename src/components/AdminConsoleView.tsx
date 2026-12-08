import {
  BarChart3,
  Camera,
  Copy,
  Download,
  Film,
  Inbox,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {apiFetch, getAuthToken} from '../lib/api.ts';
import {formatINR, formatKm} from '../lib/format.ts';
import type {
  AuthUser,
  Branch,
  DealerProfile,
  MusicTrack,
  SpinData,
  SpinHotspot,
  Vehicle,
  VehicleImageItem,
  VideoAsset,
  VideoJob,
} from '../types.ts';
import {CaptureGuideModal} from './CaptureGuideModal.tsx';
import {PromoVideoPlayer} from './PromoVideoPlayer.tsx';
import {Spin360Viewer} from './Spin360Viewer.tsx';

interface Props {
  user: AuthUser;
  dealer: DealerProfile;
  branches: Branch[];
  musicTracks: MusicTrack[];
  onDealerUpdated: (d: DealerProfile) => void;
  onInventoryChanged: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const IMAGE_CATEGORIES = [
  'front',
  'rear',
  'left',
  'right',
  'engine',
  'odometer',
  'tank',
  'seat',
  'tyres',
  'damage',
  'documents',
  'walkaround',
];

export const AdminConsoleView: React.FC<Props> = ({
  user,
  dealer,
  branches,
  musicTracks,
  onDealerUpdated,
  onInventoryChanged,
  onNotify,
}) => {
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const [tab, setTab] = useState<'inventory' | 'leads' | 'analytics' | 'staff' | 'settings'>('inventory');

  // Inventory state
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Selected vehicle editor details
  const [editForm, setEditForm] = useState<Partial<Vehicle>>({});
  const [images, setImages] = useState<VehicleImageItem[]>([]);
  const [spin, setSpin] = useState<SpinData | null>(null);
  const [videoJobs, setVideoJobs] = useState<VideoJob[]>([]);
  const [videoAssets, setVideoAssets] = useState<VideoAsset[]>([]);

  // Upload & video trigger state
  const [uploadCategory, setUploadCategory] = useState('front');
  const [uploadAs360, setUploadAs360] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [showCaptureGuide, setShowCaptureGuide] = useState(false);
  const [templateStyle, setTemplateStyle] = useState<'Clean' | 'Bold' | 'Cinematic'>('Clean');
  const [musicTrackId, setMusicTrackId] = useState(musicTracks[0]?.id || 'track-ambient');
  const [voiceover, setVoiceover] = useState(false);
  const [autosaveLabel, setAutosaveLabel] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Leads, Analytics, Staff, Settings
  const [leads, setLeads] = useState<{
    enquiries: Array<Record<string, unknown>>;
    testRides: Array<Record<string, unknown>>;
    tradeIns: Array<Record<string, unknown>>;
  }>({enquiries: [], testRides: [], tradeIns: []});
  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null);
  const [staff, setStaff] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [newStaff, setNewStaff] = useState({name: '', email: '', password: ''});
  const [settingsForm, setSettingsForm] = useState<DealerProfile>(dealer);

  const loadInventory = async () => {
    try {
      const res = await apiFetch<{items: Vehicle[]}>('/api/v1/vehicles?pageSize=50&status=ALL');
      setVehicles(res.items);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load inventory', 'err');
    }
  };

  const loadVehicleDetail = async (id: string) => {
    try {
      const res = await apiFetch<{
        vehicle: Vehicle;
        images: VehicleImageItem[];
        spin: SpinData;
      }>(`/api/v1/vehicles/${id}`);
      setEditForm(res.vehicle);
      setImages(res.images);
      setSpin(res.spin);
      const jobsRes = await apiFetch<{jobs: VideoJob[]; assets: VideoAsset[]}>(`/api/v1/vehicles/${id}/video-jobs`);
      setVideoJobs(jobsRes.jobs);
      setVideoAssets(jobsRes.assets);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load vehicle details', 'err');
    }
  };

  const handleExportCsv = async () => {
    try {
      const token = getAuthToken();
      const res = await fetch('/api/v1/vehicles/export/csv', {
        credentials: 'include',
        headers: token ? {Authorization: `Bearer ${token}`} : {},
      });
      if (!res.ok) {
        throw new Error(`Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'dakshin-motors-inventory.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onNotify('Inventory CSV exported.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV export failed', 'err');
    }
  };

  useEffect(() => {
    void loadInventory();
  }, []);

  useEffect(() => {
    if (selectedId) void loadVehicleDetail(selectedId);
  }, [selectedId]);

  // Poll active video jobs
  useEffect(() => {
    if (!selectedId) return;
    const hasActive = videoJobs.some((j) => j.status === 'Queued' || j.status === 'Processing');
    if (!hasActive) return;
    const id = setInterval(() => {
      void apiFetch<{jobs: VideoJob[]; assets: VideoAsset[]}>(`/api/v1/vehicles/${selectedId}/video-jobs`).then(
        (res) => {
          setVideoJobs(res.jobs);
          setVideoAssets(res.assets);
          if (!res.jobs.some((j) => j.status === 'Queued' || j.status === 'Processing')) {
            void loadInventory();
          }
        }
      );
    }, 1500);
    return () => clearInterval(id);
  }, [selectedId, videoJobs]);

  useEffect(() => {
    if (tab === 'leads') {
      void apiFetch<typeof leads>('/api/v1/admin/inbox').then(setLeads);
    } else if (tab === 'analytics') {
      void apiFetch<Record<string, unknown>>('/api/v1/admin/analytics').then(setAnalytics);
    } else if (tab === 'staff' && isSuperAdmin) {
      void apiFetch<{staff: Array<Record<string, unknown>>}>('/api/v1/auth/staff').then((r) => setStaff(r.staff));
      void apiFetch<{logs: Array<Record<string, unknown>>}>('/api/v1/admin/audit-logs').then((r) =>
        setAuditLogs(r.logs)
      );
    }
  }, [tab]);

  const startNewVehicle = () => {
    setSelectedId(null);
    setCreating(true);
    setImages([]);
    setSpin(null);
    setVideoJobs([]);
    setVideoAssets([]);
    setEditForm({
      brand: '',
      model: '',
      variant: 'Standard',
      year: 2023,
      regYear: 2023,
      kmDriven: 8500,
      fuel: 'Petrol',
      engineCc: 350,
      color: 'Matte Black',
      ownerCount: 1,
      regState: 'Karnataka',
      rtoCode: 'KA-03',
      insuranceType: 'Comprehensive',
      insuranceValidUntil: '2027-06-01',
      rcAvailable: true,
      serviceHistory: 'Authorized Service History',
      accidentFree: true,
      conditionGrade: 'A',
      askingPrice: 165000,
      negotiable: true,
      branchId: branches[0]?.id || 'branch-blr',
      locationCity: branches[0]?.city || 'Bengaluru',
      status: 'Draft',
      description: 'Inspected pre-owned two-wheeler with verified RC and clean service records.',
      highlights: ['36-Point Inspected', 'Verified RC'],
      plateBlurEnabled: true,
    });
  };

  const handleSaveVehicle = async (e?: React.FormEvent, silent = false) => {
    if (e) e.preventDefault();
    try {
      if (creating) {
        const res = await apiFetch<{id: string}>('/api/v1/vehicles', {
          method: 'POST',
          body: JSON.stringify(editForm),
        });
        setCreating(false);
        setSelectedId(res.id);
        await loadInventory();
        onInventoryChanged();
        onNotify('Draft vehicle created! Upload photos next.', 'ok');
      } else if (selectedId) {
        await apiFetch(`/api/v1/vehicles/${selectedId}`, {
          method: 'PATCH',
          body: JSON.stringify(editForm),
        });
        if (silent) {
          setAutosaveLabel(`Draft saved at ${new Date().toLocaleTimeString()}`);
        } else {
          await loadInventory();
          onInventoryChanged();
          onNotify('Vehicle changes saved.', 'ok');
        }
      }
    } catch (err) {
      if (!silent) onNotify(err instanceof Error ? err.message : 'Save failed', 'err');
    }
  };

  // Draft autosave every 15s when editing an existing Draft
  useEffect(() => {
    if (!selectedId || creating || editForm.status !== 'Draft') return;
    const timer = setTimeout(() => {
      void handleSaveVehicle(undefined, true);
    }, 15000);
    return () => clearTimeout(timer);
  }, [editForm, selectedId, creating]);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !selectedId) return;
    setUploading(true);
    setUploadProgress(25);
    try {
      const fd = new FormData();
      fd.append('category', uploadCategory);
      if (uploadAs360) {
        fd.append('startAngle', '0');
        fd.append('angleStep', String(Math.max(10, Math.round(360 / Math.max(24, fileList.length)))));
      }
      fd.append('blurPlate', String(Boolean(editForm.plateBlurEnabled)));
      Array.from(fileList).forEach((f) => fd.append('files', f));
      setUploadProgress(65);
      const res = await apiFetch<{uploaded: Array<unknown>; errors: Array<{file: string; error: string}>}>(
        `/api/v1/vehicles/${selectedId}/images`,
        {method: 'POST', body: fd}
      );
      setUploadProgress(100);
      await loadVehicleDetail(selectedId);
      await loadInventory();
      if (res.errors.length > 0) {
        onNotify(`Uploaded ${res.uploaded.length}; ${res.errors.length} rejected (${res.errors[0].error})`, 'err');
      } else {
        onNotify(`Processed ${res.uploaded.length} photo(s) into WebP renditions.`, 'ok');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed', 'err');
    } finally {
      setUploading(false);
      setTimeout(() => setUploadProgress(0), 1000);
    }
  };

  const handlePublishAndGenerateVideo = async () => {
    if (!selectedId) return;
    try {
      await handleSaveVehicle(undefined, true);
      await apiFetch(`/api/v1/vehicles/${selectedId}/publish`, {
        method: 'POST',
        body: JSON.stringify({templateStyle, musicTrackId, voiceoverEnabled: voiceover}),
      });
      onNotify(`Promo video (${templateStyle}) queued in FFmpeg worker!`, 'ok');
      await loadVehicleDetail(selectedId);
      await loadInventory();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Publish failed', 'err');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">Dealer Console</h1>
          <p className="text-xs text-neutral-500">
            Signed in as {user.name} ({user.role}) · {dealer.businessName}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs">
          <button
            type="button"
            onClick={() => setTab('inventory')}
            className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${tab === 'inventory' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
          >
            Inventory &amp; Media
          </button>
          <button
            type="button"
            onClick={() => setTab('leads')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${tab === 'leads' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
          >
            <Inbox className="w-3.5 h-3.5" />
            Leads Inbox
          </button>
          <button
            type="button"
            onClick={() => setTab('analytics')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${tab === 'analytics' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Analytics
          </button>
          {isSuperAdmin && (
            <>
              <button
                type="button"
                onClick={() => setTab('staff')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${tab === 'staff' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
              >
                <Shield className="w-3.5 h-3.5" />
                Staff &amp; Audit
              </button>
              <button
                type="button"
                onClick={() => setTab('settings')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${tab === 'settings' ? 'bg-white dark:bg-neutral-900 shadow-sm' : ''}`}
              >
                <Settings className="w-3.5 h-3.5" />
                Settings
              </button>
            </>
          )}
        </div>
      </div>

      {/* TAB 1: INVENTORY & MEDIA */}
      {tab === 'inventory' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Vehicle List */}
          <div className="lg:col-span-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] overflow-hidden">
            <div className="p-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Listings ({vehicles.length})</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleExportCsv()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={startNewVehicle}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Bike
                </button>
              </div>
            </div>
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-[70vh] overflow-y-auto">
              {vehicles.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setSelectedId(v.id);
                  }}
                  className={`w-full p-3 text-left flex items-center gap-3 hover:bg-neutral-50 dark:hover:bg-neutral-800/50 ${
                    selectedId === v.id ? 'bg-neutral-100 dark:bg-neutral-800' : ''
                  }`}
                >
                  <img
                    src={v.coverImageUrl || '/icon.svg'}
                    alt={v.model}
                    className="w-14 h-11 rounded-md object-cover bg-neutral-200 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{v.year} {v.brand} {v.model}</div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      {formatINR(v.askingPrice)} · {v.status} · {v.locationCity}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Editor Panel */}
          <div className="lg:col-span-8 space-y-6">
            {!selectedId && !creating ? (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-12 text-center space-y-3">
                <p className="text-sm text-neutral-600 dark:text-neutral-400">
                  Select a motorcycle on the left to manage photos, 360° frames, hotspots, or generate a promo video.
                </p>
                <button
                  type="button"
                  onClick={startNewVehicle}
                  className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
                >
                  Create New Listing
                </button>
              </div>
            ) : (
              <>
                <form
                  onSubmit={(e) => void handleSaveVehicle(e, false)}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">
                      {creating ? 'New Vehicle Listing' : `Edit ${editForm.year || ''} ${editForm.brand || ''} ${editForm.model || ''}`}
                    </h2>
                    <div className="flex items-center gap-2 text-xs">
                      {autosaveLabel && <span className="text-neutral-500">{autosaveLabel}</span>}
                      {!creating && selectedId && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await apiFetch<{id: string}>(`/api/v1/vehicles/${selectedId}/duplicate`, {
                                  method: 'POST',
                                });
                                await loadInventory();
                                setSelectedId(res.id);
                                onNotify('Listing duplicated into Draft', 'ok');
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Unable to duplicate listing', 'err');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Duplicate
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/api/v1/vehicles/${selectedId}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({status: 'Sold'}),
                                });
                                await loadVehicleDetail(selectedId);
                                await loadInventory();
                                onInventoryChanged();
                                onNotify('Marked as Sold (retained for Recently Sold proof)', 'ok');
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Unable to update listing status', 'err');
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700"
                          >
                            Mark Sold
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block text-neutral-500 mb-1">Brand</label>
                      <input
                        required
                        value={editForm.brand || ''}
                        onChange={(e) => setEditForm({...editForm, brand: e.target.value})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Model</label>
                      <input
                        required
                        value={editForm.model || ''}
                        onChange={(e) => setEditForm({...editForm, model: e.target.value})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Variant</label>
                      <input
                        required
                        value={editForm.variant || ''}
                        onChange={(e) => setEditForm({...editForm, variant: e.target.value})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Status</label>
                      <select
                        value={editForm.status || 'Draft'}
                        onChange={(e) => setEditForm({...editForm, status: e.target.value as Vehicle['status']})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      >
                        {['Draft', 'Processing', 'Live', 'Reserved', 'Sold', 'Archived'].map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Model Year</label>
                      <input
                        type="number"
                        required
                        value={editForm.year || 2023}
                        onChange={(e) => setEditForm({...editForm, year: Number(e.target.value), regYear: Number(e.target.value)})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Km Driven</label>
                      <input
                        type="number"
                        required
                        value={editForm.kmDriven ?? 0}
                        onChange={(e) => setEditForm({...editForm, kmDriven: Number(e.target.value)})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Asking Price (INR)</label>
                      <input
                        type="number"
                        required
                        value={editForm.askingPrice || 100000}
                        onChange={(e) => setEditForm({...editForm, askingPrice: Number(e.target.value)})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">RTO Code</label>
                      <input
                        required
                        value={editForm.rtoCode || ''}
                        onChange={(e) => setEditForm({...editForm, rtoCode: e.target.value})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Fuel</label>
                      <select
                        value={editForm.fuel || 'Petrol'}
                        onChange={(e) => setEditForm({...editForm, fuel: e.target.value as 'Petrol' | 'Electric'})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      >
                        <option value="Petrol">Petrol</option>
                        <option value="Electric">Electric</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Owners</label>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={editForm.ownerCount || 1}
                        onChange={(e) => setEditForm({...editForm, ownerCount: Number(e.target.value)})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">Grade</label>
                      <select
                        value={editForm.conditionGrade || 'A'}
                        onChange={(e) => setEditForm({...editForm, conditionGrade: e.target.value as 'A' | 'B' | 'C'})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      >
                        <option value="A">Grade A</option>
                        <option value="B">Grade B</option>
                        <option value="C">Grade C</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-neutral-500 mb-1">City</label>
                      <input
                        required
                        value={editForm.locationCity || ''}
                        onChange={(e) => setEditForm({...editForm, locationCity: e.target.value})}
                        className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
                      />
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    required
                    value={editForm.description || ''}
                    onChange={(e) => setEditForm({...editForm, description: e.target.value})}
                    placeholder="Detailed condition & service notes..."
                    className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-xs"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                      <input
                        type="checkbox"
                        checked={Boolean(editForm.plateBlurEnabled)}
                        onChange={(e) => setEditForm({...editForm, plateBlurEnabled: e.target.checked})}
                        className="accent-[#C84B16]"
                      />
                      Auto-blur number plate on public front/rear uploads
                    </label>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold"
                    >
                      {creating ? 'Create Draft Vehicle' : 'Save Vehicle Details'}
                    </button>
                  </div>
                </form>

                {!creating && selectedId && (
                  <>
                    {/* Bulk Photo Upload & Gallery Manager */}
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="text-base font-semibold">Photos &amp; 360° Walk-Around Manager</h3>
                          <p className="text-xs text-neutral-500">
                            Magic-byte verified JPEG/PNG/WEBP/HEIC · EXIF GPS stripped · Auto WebP renditions (400/1200/2400px)
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowCaptureGuide(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C84B16] text-[#C84B16] text-xs font-semibold"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          360° Capture Guide / PWA Camera
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <select
                          value={uploadCategory}
                          onChange={(e) => setUploadCategory(e.target.value)}
                          className="px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 capitalize"
                        >
                          {IMAGE_CATEGORIES.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={uploadAs360}
                            onChange={(e) => setUploadAs360(e.target.checked)}
                            className="accent-[#C84B16]"
                          />
                          Tag sequentially as 360° walk-around angles (0°–345°)
                        </label>
                      </div>

                      <div
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          void handleFilesSelected(e.dataTransfer.files);
                        }}
                        onClick={() => fileInputRef.current?.click()}
                        className="cursor-pointer rounded-xl border-2 border-dashed border-neutral-300 dark:border-neutral-700 p-6 text-center hover:border-[#C84B16] transition-colors"
                      >
                        <Upload className="w-6 h-6 mx-auto text-neutral-400 mb-2" />
                        <p className="text-xs font-medium">
                          {uploading ? `Processing images (${uploadProgress}%)...` : 'Drag & drop photos here, or click to select bulk files (max 15 MB each)'}
                        </p>
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,image/heic"
                          onChange={(e) => void handleFilesSelected(e.target.files)}
                          className="hidden"
                        />
                      </div>

                      {images.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {images.map((img) => (
                            <div
                              key={img.id}
                              className="rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-neutral-50 dark:bg-neutral-900"
                            >
                              <img src={img.thumbUrl} alt={img.category} className="w-full aspect-[4/3] object-cover" />
                              <div className="p-2 flex items-center justify-between gap-1 text-[11px]">
                                <span className="capitalize truncate">
                                  {img.category}
                                  {img.angleDeg !== null ? ` · ${img.angleDeg}°` : ''}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await apiFetch(`/api/v1/vehicles/${selectedId}/images/reorder`, {
                                          method: 'PATCH',
                                          body: JSON.stringify({coverImageId: img.id, items: []}),
                                        });
                                        await loadVehicleDetail(selectedId);
                                        await loadInventory();
                                        onNotify('Cover photo updated.', 'ok');
                                      } catch (err) {
                                        onNotify(err instanceof Error ? err.message : 'Unable to update cover photo', 'err');
                                      }
                                    }}
                                    className={`px-1.5 py-0.5 rounded ${img.isCover ? 'bg-[#C84B16] text-white' : 'border border-neutral-300 dark:border-neutral-700'}`}
                                  >
                                    {img.isCover ? 'Cover' : 'Set Cover'}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Delete image"
                                    onClick={async () => {
                                      try {
                                        await apiFetch(`/api/v1/vehicles/${selectedId}/images/${img.id}`, {
                                          method: 'DELETE',
                                        });
                                        await loadVehicleDetail(selectedId);
                                        await loadInventory();
                                        onNotify('Photo deleted.', 'ok');
                                      } catch (err) {
                                        onNotify(err instanceof Error ? err.message : 'Unable to delete photo', 'err');
                                      }
                                    }}
                                    className="p-1 text-red-600 hover:bg-red-50 rounded"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Promo Video Generator & Status */}
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Film className="w-4 h-4 text-[#C84B16]" />
                          <h3 className="text-base font-semibold">Auto-Generated Promo Video (FFmpeg Worker)</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handlePublishAndGenerateVideo()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Publish &amp; Generate Promo Video
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <label className="block text-neutral-500 mb-1">Template Style</label>
                          <select
                            value={templateStyle}
                            onChange={(e) => setTemplateStyle(e.target.value as 'Clean' | 'Bold' | 'Cinematic')}
                            className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                          >
                            <option value="Clean">Clean Showroom</option>
                            <option value="Bold">Bold Performance</option>
                            <option value="Cinematic">Cinematic Signature</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-neutral-500 mb-1">Royalty-Free Track</label>
                          <select
                            value={musicTrackId}
                            onChange={(e) => setMusicTrackId(e.target.value)}
                            className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                          >
                            {musicTracks.map((m) => (
                              <option key={m.id} value={m.id}>{m.title}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-end pb-2">
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={voiceover}
                              onChange={(e) => setVoiceover(e.target.checked)}
                              className="accent-[#C84B16]"
                            />
                            Enable Transcript / Voiceover Captions
                          </label>
                        </div>
                      </div>

                      {videoJobs.length > 0 && (
                        <div className="space-y-1.5 text-xs">
                          {videoJobs.slice(0, 2).map((j) => (
                            <div
                              key={j.id}
                              className="flex items-center justify-between px-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800"
                            >
                              <span>
                                {j.templateStyle} Video · <strong>{j.status}</strong> ({j.progress}%)
                                {j.errorMessage ? ` — ${j.errorMessage}` : ''}
                              </span>
                              {j.status === 'Failed' && (
                                <button
                                  type="button"
                                  onClick={() => void handlePublishAndGenerateVideo()}
                                  className="text-[#C84B16] font-semibold"
                                >
                                  Retry
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {videoAssets[0] && (
                        <PromoVideoPlayer
                          videoAsset={videoAssets[0]}
                          videoJob={videoJobs[0] || null}
                          vehicleTitle={`${editForm.year} ${editForm.brand} ${editForm.model}`}
                          isAdmin
                        />
                      )}
                    </div>

                    {/* Admin 360 Hotspot Editor */}
                    {spin && spin.frames.length > 0 && (
                      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5">
                        <Spin360Viewer
                          spin={spin}
                          title={`${editForm.year} ${editForm.brand} ${editForm.model}`}
                          adminEditable
                          onSaveHotspots={async (hotspots: SpinHotspot[]) => {
                            try {
                              await apiFetch(`/api/v1/vehicles/${selectedId}/spin/hotspots`, {
                                method: 'POST',
                                body: JSON.stringify({hotspots}),
                              });
                              await loadVehicleDetail(selectedId);
                              onNotify('Hotspots saved!', 'ok');
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Unable to save hotspots', 'err');
                            }
                          }}
                        />
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: LEADS INBOX */}
      {tab === 'leads' && (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-neutral-200 dark:border-neutral-800">
            <div>
              <h1 className="text-xl font-bold">Dealership Leads &amp; Appointments</h1>
              <p className="text-xs text-neutral-500">
                Track and respond to buyer enquiries, showroom test-ride bookings, and trade-in appraisals.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  const updated = await apiFetch<typeof leads>('/api/v1/admin/inbox');
                  setLeads(updated);
                  onNotify('Leads inbox refreshed', 'ok');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to refresh leads', 'err');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Leads
            </button>
          </div>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold">Buyer Enquiries ({leads.enquiries.length})</h2>
            {leads.enquiries.length === 0 ? (
              <p className="text-sm text-neutral-500">No enquiries yet.</p>
            ) : (
              <div className="space-y-3">
                {leads.enquiries.map((e) => (
                  <div
                    key={String(e.id)}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1 max-w-xl">
                      <div className="text-sm font-semibold flex flex-wrap items-center gap-2">
                        <span>{String(e.buyer_name || 'Customer')}</span>
                        {e.buyer_email ? (
                          <a
                            href={`mailto:${e.buyer_email}`}
                            className="text-xs font-normal text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {String(e.buyer_email)}
                          </a>
                        ) : null}
                        {e.buyerPhone ? (
                          <a
                            href={`tel:${String(e.buyerPhone).replace(/\s+/g, '')}`}
                            className="text-xs font-normal text-emerald-600 dark:text-emerald-400 hover:underline"
                          >
                            {String(e.buyerPhone)}
                          </a>
                        ) : null}
                      </div>
                      <div className="text-xs text-[#C84B16] font-medium">
                        {e.year ? `${String(e.year)} ` : ''}{String(e.brand || '')} {String(e.model || 'Motorcycle')}
                        {e.asking_price ? ` · Asking ${formatINR(Number(e.asking_price))}` : ''}
                        {e.offer_price ? ` · Customer Offer: ${formatINR(Number(e.offer_price))}` : ''}
                      </div>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">{String(e.message)}</p>
                    </div>
                    <select
                      value={String(e.pipeline_status)}
                      onChange={async (ev) => {
                        try {
                          await apiFetch(`/api/v1/admin/inbox/enquiry/${e.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({pipelineStatus: ev.target.value}),
                          });
                          onNotify('Lead status updated', 'ok');
                          const updated = await apiFetch<typeof leads>('/api/v1/admin/inbox');
                          setLeads(updated);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unable to update lead status', 'err');
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium"
                    >
                      {['New', 'Contacted', 'Visit scheduled', 'Negotiating', 'Won', 'Lost'].map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold">Test-Ride Requests ({leads.testRides.length})</h2>
            {leads.testRides.length === 0 ? (
              <p className="text-sm text-neutral-500">No test-ride bookings yet.</p>
            ) : (
              <div className="space-y-3">
                {leads.testRides.map((t) => (
                  <div
                    key={String(t.id)}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1 max-w-xl">
                      <div className="text-sm font-semibold flex flex-wrap items-center gap-2">
                        <span>{String(t.buyer_name || 'Customer')}</span>
                        {t.buyer_email ? (
                          <a
                            href={`mailto:${t.buyer_email}`}
                            className="text-xs font-normal text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {String(t.buyer_email)}
                          </a>
                        ) : null}
                        {t.buyerPhone ? (
                          <a
                            href={`tel:${String(t.buyerPhone).replace(/\s+/g, '')}`}
                            className="text-xs font-normal text-emerald-600 dark:text-emerald-400 hover:underline"
                          >
                            {String(t.buyerPhone)}
                          </a>
                        ) : null}
                      </div>
                      <div className="text-xs text-[#C84B16] font-medium">
                        {t.year ? `${String(t.year)} ` : ''}{String(t.brand || '')} {String(t.model || 'Motorcycle')}
                        {' · '}
                        <span className="text-neutral-700 dark:text-neutral-300">
                          Slot: {String(t.preferred_date)} ({String(t.preferred_slot)})
                        </span>
                        {t.branch_name ? ` · Branch: ${String(t.branch_name)}` : ''}
                      </div>
                      {Boolean(t.notes) && (
                        <p className="text-xs text-neutral-600 dark:text-neutral-400 italic">
                          &ldquo;{String(t.notes)}&rdquo;
                        </p>
                      )}
                    </div>
                    <select
                      value={String(t.status)}
                      onChange={async (ev) => {
                        try {
                          await apiFetch(`/api/v1/admin/inbox/test-ride/${t.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({status: ev.target.value}),
                          });
                          onNotify('Test ride status updated', 'ok');
                          const updated = await apiFetch<typeof leads>('/api/v1/admin/inbox');
                          setLeads(updated);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unable to update test ride status', 'err');
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium"
                    >
                      {['Requested', 'Confirmed', 'Completed', 'Cancelled'].map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold">Sell / Trade-In Leads ({leads.tradeIns.length})</h2>
            {leads.tradeIns.length === 0 ? (
              <p className="text-sm text-neutral-500">No trade-in submissions yet.</p>
            ) : (
              <div className="space-y-3">
                {leads.tradeIns.map((ti) => (
                  <div
                    key={String(ti.id)}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1 max-w-xl">
                      <div className="text-sm font-semibold flex flex-wrap items-center gap-2">
                        <span>{String(ti.owner_name)}</span>
                        {ti.owner_email ? (
                          <a
                            href={`mailto:${ti.owner_email}`}
                            className="text-xs font-normal text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {String(ti.owner_email)}
                          </a>
                        ) : null}
                        {ti.ownerPhone ? (
                          <a
                            href={`tel:${String(ti.ownerPhone).replace(/\s+/g, '')}`}
                            className="text-xs font-normal text-emerald-600 dark:text-emerald-400 hover:underline"
                          >
                            {String(ti.ownerPhone)}
                          </a>
                        ) : null}
                        <span className="text-xs text-neutral-500 font-normal">({String(ti.reg_city)})</span>
                      </div>
                      <div className="text-xs text-[#C84B16] font-medium">
                        {String(ti.year)} {String(ti.brand)} {String(ti.model)} · {formatKm(Number(ti.km_driven))} · Expected: {formatINR(Number(ti.expected_price))}
                      </div>
                      {Boolean(ti.condition_notes) && (
                        <p className="text-xs text-neutral-600 dark:text-neutral-400">
                          {String(ti.condition_notes)}
                        </p>
                      )}
                    </div>
                    <select
                      value={String(ti.pipeline_status)}
                      onChange={async (ev) => {
                        try {
                          await apiFetch(`/api/v1/admin/inbox/trade-in/${ti.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({pipelineStatus: ev.target.value}),
                          });
                          onNotify('Trade-in status updated', 'ok');
                          const updated = await apiFetch<typeof leads>('/api/v1/admin/inbox');
                          setLeads(updated);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unable to update trade-in status', 'err');
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium"
                    >
                      {['New', 'Contacted', 'Visit scheduled', 'Negotiating', 'Won', 'Lost'].map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: ANALYTICS */}
      {tab === 'analytics' && analytics && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['Total Views', (analytics.totals as Record<string, number>).totalViews],
              ['Promo Video Plays', (analytics.totals as Record<string, number>).totalVideoPlays],
              ['360° Interactions', (analytics.totals as Record<string, number>).totalSpinInteractions],
              ['Avg Days to Sell', `${String(analytics.avgDaysToSell)} days`],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-4">
                <div className="text-xs text-neutral-500">{label}</div>
                <div className="mt-1 font-mono-tabular text-2xl font-bold">{val}</div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-3">
            <h2 className="text-base font-semibold">Top Performing Motorcycles</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                  <tr>
                    <th className="py-2">Motorcycle</th>
                    <th className="py-2 text-right">Price</th>
                    <th className="py-2 text-right">Views</th>
                    <th className="py-2 text-right">Video Plays</th>
                    <th className="py-2 text-right">360° Spins</th>
                    <th className="py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {((analytics.topVehicles as Array<Record<string, unknown>>) || []).map((tv) => (
                    <tr key={String(tv.id)}>
                      <td className="py-2.5 font-medium">{String(tv.year)} {String(tv.brand)} {String(tv.model)}</td>
                      <td className="py-2.5 text-right font-mono-tabular">{formatINR(Number(tv.askingPrice))}</td>
                      <td className="py-2.5 text-right font-mono-tabular">{String(tv.viewsCount)}</td>
                      <td className="py-2.5 text-right font-mono-tabular">{String(tv.videoPlaysCount)}</td>
                      <td className="py-2.5 text-right font-mono-tabular">{String(tv.spinInteractionsCount)}</td>
                      <td className="py-2.5 text-right">{String(tv.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: STAFF & AUDIT LOGS (Super Admin) */}
      {tab === 'staff' && isSuperAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-4">
            <h2 className="text-base font-semibold">Team Accounts ({staff.length})</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch('/api/v1/auth/staff', {method: 'POST', body: JSON.stringify(newStaff)});
                  setNewStaff({name: '', email: '', password: ''});
                  const r = await apiFetch<{staff: Array<Record<string, unknown>>}>('/api/v1/auth/staff');
                  setStaff(r.staff);
                  onNotify('Staff account created!', 'ok');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to create staff', 'err');
                }
              }}
              className="space-y-2.5 text-xs"
            >
              <input
                required
                placeholder="Staff Name"
                value={newStaff.name}
                onChange={(e) => setNewStaff({...newStaff, name: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
              <input
                type="email"
                required
                placeholder="Staff Email"
                value={newStaff.email}
                onChange={(e) => setNewStaff({...newStaff, email: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
              <input
                type="password"
                required
                minLength={12}
                placeholder="Initial Password (min 12 chars)"
                value={newStaff.password}
                onChange={(e) => setNewStaff({...newStaff, password: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
              <button type="submit" className="w-full py-2 rounded-lg bg-[#C84B16] text-white font-semibold">
                Add Staff Member
              </button>
            </form>

            <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
              {staff.map((st) => (
                <div key={String(st.id)} className="py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-semibold">{String(st.name)} ({String(st.role)})</div>
                    <div className="text-neutral-500">{String(st.email)}</div>
                  </div>
                  {st.role === 'STAFF' && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/v1/auth/staff/${st.id}`, {method: 'DELETE'});
                          const r = await apiFetch<{staff: Array<Record<string, unknown>>}>('/api/v1/auth/staff');
                          setStaff(r.staff);
                          onNotify('Staff member removed.', 'ok');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unable to remove staff member', 'err');
                        }
                      }}
                      className="text-red-600 hover:underline shrink-0"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-5 space-y-3">
            <h2 className="text-base font-semibold">Immutable Security &amp; Audit Log</h2>
            <div className="max-h-96 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
              {auditLogs.map((log) => (
                <div key={String(log.id)} className="py-2 flex flex-wrap justify-between gap-2">
                  <div className="min-w-0 break-words">
                    <span className="font-mono-tabular font-semibold">{String(log.action)}</span>
                    <span className="text-neutral-500 ml-2">
                      {String(log.actor_email || 'system')} · {String(log.entity_type)}
                    </span>
                  </div>
                  <span className="font-mono-tabular text-neutral-500 shrink-0">{String(log.created_at).slice(0, 19)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SETTINGS (Super Admin) */}
      {tab === 'settings' && isSuperAdmin && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const res = await apiFetch<{dealer: DealerProfile}>('/api/v1/admin/settings', {
                method: 'PUT',
                body: JSON.stringify(settingsForm),
              });
              onDealerUpdated(res.dealer);
              onNotify('Dealership settings saved!', 'ok');
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Unable to save settings', 'err');
            }
          }}
          className="max-w-2xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#13161B] p-6 space-y-4 text-xs"
        >
          <h2 className="text-base font-semibold">Dealership Brand &amp; Compliance Settings</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-neutral-500 mb-1">Business Name</label>
              <input
                required
                value={settingsForm.businessName}
                onChange={(e) => setSettingsForm({...settingsForm, businessName: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block text-neutral-500 mb-1">Brand Accent Colour</label>
              <input
                type="color"
                value={settingsForm.accentColor}
                onChange={(e) => setSettingsForm({...settingsForm, accentColor: e.target.value})}
                className="w-full h-9 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block text-neutral-500 mb-1">Showroom Phone</label>
              <input
                required
                value={settingsForm.phone}
                onChange={(e) => setSettingsForm({...settingsForm, phone: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block text-neutral-500 mb-1">WhatsApp Digits (e.g. 919845024680)</label>
              <input
                required
                value={settingsForm.whatsappNumber}
                onChange={(e) => setSettingsForm({...settingsForm, whatsappNumber: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block text-neutral-500 mb-1">DPDP Grievance Officer Name</label>
              <input
                required
                value={settingsForm.grievanceOfficerName}
                onChange={(e) => setSettingsForm({...settingsForm, grievanceOfficerName: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block text-neutral-500 mb-1">Grievance Officer Email</label>
              <input
                type="email"
                required
                value={settingsForm.grievanceOfficerEmail}
                onChange={(e) => setSettingsForm({...settingsForm, grievanceOfficerEmail: e.target.value})}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent"
              />
            </div>
          </div>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={settingsForm.razorpayEnabled}
              onChange={(e) => setSettingsForm({...settingsForm, razorpayEnabled: e.target.checked})}
              className="accent-[#C84B16]"
            />
            Enable Refundable Booking Token via Razorpay Checkout (₹{settingsForm.bookingTokenInr})
          </label>
          <div>
            <button type="submit" className="px-5 py-2.5 rounded-lg bg-[#C84B16] text-white font-semibold">
              Save Dealership Settings
            </button>
          </div>
        </form>
      )}

      {showCaptureGuide && selectedId && (
        <CaptureGuideModal
          vehicleId={selectedId}
          onClose={() => setShowCaptureGuide(false)}
          onUploaded={() => {
            void loadVehicleDetail(selectedId);
            void loadInventory();
            onNotify('360° frames uploaded and processed!', 'ok');
          }}
        />
      )}
    </div>
  );
};
