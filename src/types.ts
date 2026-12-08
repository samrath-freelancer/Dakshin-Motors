export type UserRole = 'SUPER_ADMIN' | 'STAFF' | 'BUYER';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  emailVerified: boolean;
  phoneVerified?: boolean;
  phoneMasked?: string;
  mfaEnabled: boolean;
  mfaVerified?: boolean;
  createdAt?: string;
}

export interface DealerProfile {
  businessName: string;
  tagline: string;
  accentColor: string;
  phone: string;
  whatsappNumber: string;
  email: string;
  grievanceOfficerName: string;
  grievanceOfficerEmail: string;
  gstin?: string;
  razorpayEnabled: boolean;
  bookingTokenInr: number;
}

export interface Branch {
  id: string;
  name: string;
  city: string;
  state: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
}

export interface MusicTrack {
  id: string;
  title: string;
  mood: string;
  duration_sec: number;
  is_silent: number;
}

export interface Vehicle {
  id: string;
  slug: string;
  brand: string;
  model: string;
  variant: string;
  year: number;
  regYear: number;
  kmDriven: number;
  fuel: 'Petrol' | 'Electric';
  engineCc: number;
  color: string;
  ownerCount: number;
  regState: string;
  rtoCode: string;
  insuranceType: string;
  insuranceValidUntil: string;
  rcAvailable: boolean;
  serviceHistory: string;
  accidentFree: boolean;
  conditionGrade: 'A' | 'B' | 'C';
  askingPrice: number;
  negotiable: boolean;
  branchId: string;
  locationCity: string;
  status: 'Draft' | 'Processing' | 'Live' | 'Reserved' | 'Sold' | 'Archived';
  description: string;
  highlights: string[];
  inspection: Record<string, string>;
  coverImageUrl: string;
  plateBlurEnabled: boolean;
  viewsCount: number;
  videoPlaysCount: number;
  spinInteractionsCount: number;
  spinMode?: 'SPIN_360' | 'PHOTO_TOUR';
  imageCount?: number;
  hasVideo?: boolean;
  videoUrl?: string;
  videoJobStatus?: string | null;
  soldAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VehicleImageItem {
  id: string;
  thumbUrl: string;
  mediumUrl: string;
  largeUrl: string;
  category: string;
  angleDeg: number | null;
  sortOrder: number;
  isCover: number;
  plateBlurred: number;
  width: number;
  height: number;
}

export interface SpinHotspot {
  id: string;
  frameIndex: number;
  xPercent: number;
  yPercent: number;
  title: string;
  note: string;
}

export interface SpinData {
  mode: 'SPIN_360' | 'PHOTO_TOUR';
  frames: string[];
  thumbs: string[];
  hotspots: SpinHotspot[];
  coverageScore: number;
  gapsWarning: string;
}

export interface VideoAsset {
  id: string;
  templateStyle: 'Clean' | 'Bold' | 'Cinematic';
  verticalMp4Url: string;
  horizontalMp4Url: string;
  posterUrl: string;
  hlsManifestUrl: string;
  transcript: string;
  durationSec: number;
}

export interface VideoJob {
  id: string;
  templateStyle: 'Clean' | 'Bold' | 'Cinematic';
  status: 'Queued' | 'Processing' | 'Ready' | 'Failed';
  progress: number;
  errorMessage?: string;
}
