import type { CloudGallery } from '../server/cloudGallery';
import type { GalleryBucketBinding, GalleryImagesBinding } from './lib/galleryBindings';

export interface AssetsFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: AssetsFetcher;
  WSD_DEV_ATOMIC?: string;
  WSD_ATOMIC_MODE?: string;
  WSD_PHASE05_RELEASE_REF?: string;
  WSD_GALLERY_STORAGE?: string;
  GALLERY_BUCKET?: GalleryBucketBinding;
  GALLERY_IMAGES?: GalleryImagesBinding;
  WSD_APP_ENV?: string;
  APP_ENV?: string;
  WSD_EXPECTED_SUPABASE_REF?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_SERVICE_KEY?: string;
  SERVICE_ROLE_KEY?: string;
  // Present only so fail-closed validator rejects privileged keys accidentally placed in VITE_* vars
  VITE_SUPABASE_SERVICE_ROLE_KEY?: string;
  VITE_SUPABASE_SECRET_KEY?: string;
  JWT_SECRET_KEY?: string;
  BALANCE_PIN_PEPPER?: string;
  VAPID_PUBLIC_KEY?: string;
  VITE_VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  GOOGLE_OAUTH_ENABLED?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

export interface AuthUser {
  id: string;
  email?: string;
  role: string;
  session_id?: string;
  auth_methods?: string[];
  admin_session_verified?: boolean;
  auth_providers?: string[];
  has_password_identity?: boolean;
  is_google_only?: boolean;
  is_legacy_synthetic_email?: boolean;
  has_balance_pin?: boolean;
  pin_version?: number;
  pin_auth_generation?: number;
  pin_locked_until?: string | null;
  legacy_pin_replacement_required?: boolean;
  user_metadata?: Record<string, any>;
  [key: string]: any;
}

export interface HonoBindings {
  Bindings: WorkerEnv;
  Variables: {
    user?: AuthUser;
    gallery?: CloudGallery;
  };
}
