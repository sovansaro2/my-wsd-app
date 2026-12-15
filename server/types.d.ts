declare namespace Express {
  export interface Request {
    user?: {
      id: string;
      role: string;
      email?: string;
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
      user_metadata?: any;
    };
  }
}
