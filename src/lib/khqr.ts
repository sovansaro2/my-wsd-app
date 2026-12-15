/**
 * Official EMVCo / NBC Bakong KHQR Dynamic Payload Generator & Image Decoder
 * Supports:
 *  1) Upgrading authentic uploaded ACLEDA static KHQR (KHR & USD) into official
 *     Dynamic KHQR with pre-filled amount, currency, Tag 62 reference, Tag 99 timestamps,
 *     and recalculated CRC-16/CCITT-FALSE checksum.
 *  2) Direct Bakong Account ID generation (Individual Tag 29) as fallback.
 *  3) Client-side QR decoding from ACLEDA Mobile screenshots via jsQR.
 */

import jsQR from 'jsqr';
import { FRONTEND_PAYMENT_SAFETY } from './envIsolation';
import type { PaymentSafetyDecision } from '../../shared/paymentSafety';

export type DonationCurrency = 'KHR' | 'USD';

export interface MonasteryKhqrConfig {
  isActive?: boolean;
  paymentsEnabled?: boolean;
  bakongAccountId: string;
  merchantName: string;
  merchantCity: string;
  phoneNumber: string;
  acledaAccount: string;
  rawStaticKhqr?: string;
  rawStaticKhqrKhr?: string;
  rawStaticKhqrUsd?: string;
}

/**
 * Empty, inactive KHQR configuration — ZERO hardcoded production banking identifiers.
 */
export const EMPTY_KHQR_CONFIG: MonasteryKhqrConfig = {
  isActive: false,
  paymentsEnabled: false,
  bakongAccountId: '',
  merchantName: '',
  merchantCity: '',
  phoneNumber: '',
  acledaAccount: '',
  rawStaticKhqr: '',
  rawStaticKhqrKhr: '',
  rawStaticKhqrUsd: '',
};

export const DEFAULT_KHQR_CONFIG: MonasteryKhqrConfig = EMPTY_KHQR_CONFIG;

/**
 * Format EMVCo TLV (Tag + 2-digit Length + Value)
 */
function tlv(tag: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${tag}${len}${value}`;
}

/**
 * Strip non-ASCII characters and sanitize text for EMVCo QR payloads
 */
function sanitizeAscii(input: string, maxLen: number, fallback: string): string {
  const cleaned = input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallback).slice(0, maxLen);
}

/**
 * CRC-16/CCITT-FALSE (Polynomial 0x1021, Init 0xFFFF) required by EMVCo Tag 63
 */
export function computeCrc16CcittFalse(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Parse TLV map (used for both top-level tags and nested sub-tags like Tag 29/30)
 */
function parseTlvMap(raw: string): Map<string, string> | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 4) return null;

  const tags = new Map<string, string>();
  let idx = 0;
  while (idx + 4 <= trimmed.length) {
    const tag = trimmed.slice(idx, idx + 2);
    const lenStr = trimmed.slice(idx + 2, idx + 4);
    if (!/^\d{2}$/.test(lenStr)) return null;
    const len = parseInt(lenStr, 10);
    if (Number.isNaN(len) || len < 0 || idx + 4 + len > trimmed.length) {
      return null;
    }
    const val = trimmed.slice(idx + 4, idx + 4 + len);
    tags.set(tag, val);
    idx += 4 + len;
  }

  return idx === trimmed.length ? tags : null;
}

/**
 * Parse top-level EMVCo TLV tags from an existing KHQR string
 */
function parseEmvTags(raw: string): Map<string, string> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('000201')) return null;

  const tags = parseTlvMap(trimmed);
  if (!tags) return null;
  return tags.has('00') && (tags.has('29') || tags.has('30')) ? tags : null;
}

export interface DecodedKhqrInfo {
  raw: string;
  merchantName?: string;
  merchantCity?: string;
  currency?: DonationCurrency;
  bakongAccountId?: string;
}

/**
 * Extract human-readable metadata from a real ACLEDA / Bakong KHQR string
 */
export function extractKhqrMetadata(raw: string): DecodedKhqrInfo | null {
  const tags = parseEmvTags(raw);
  if (!tags) return null;

  const currencyTag = tags.get('53');
  const currency: DonationCurrency | undefined =
    currencyTag === '840' ? 'USD' : currencyTag === '116' ? 'KHR' : undefined;

  let bakongAccountId: string | undefined;
  const acctTag = tags.get('29') || tags.get('30');
  if (acctTag) {
    const sub = parseTlvMap(acctTag);
    if (sub) {
      const sub00 = sub.get('00') || '';
      const sub01 = sub.get('01') || '';
      const sub02 = sub.get('02') || '';
      if (sub00.includes('@')) bakongAccountId = sub00;
      else if (sub01.includes('@')) bakongAccountId = sub01;
      else if (sub02.includes('@')) bakongAccountId = sub02;
      else if (sub00) bakongAccountId = sub00;
    }
  }

  return {
    raw: raw.trim(),
    merchantName: tags.get('59'),
    merchantCity: tags.get('60'),
    currency,
    bakongAccountId,
  };
}

/**
 * Format transaction amount per EMVCo / Bakong specification:
 * - KHR (116): whole integer string (no decimals)
 * - USD (840): up to 2 decimals, stripping trailing .00 cleanly
 */
export function formatKhqrAmount(amount: number, currency: DonationCurrency): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  if (currency === 'KHR') {
    return Math.round(amount).toString();
  }
  const fixed = amount.toFixed(2);
  return fixed.endsWith('.00') ? fixed.slice(0, -3) : fixed;
}

export interface DynamicKhqrParams {
  config: MonasteryKhqrConfig;
  amount: number;
  currency: DonationCurrency;
  billNumber: string;
  purposeLabel?: string;
  paymentSafety?: PaymentSafetyDecision;
}

/**
 * Pick the best matching authentic raw static KHQR string for the active currency
 */
export function getActiveRawStaticKhqr(
  config: MonasteryKhqrConfig,
  currency: DonationCurrency
): string {
  if (currency === 'KHR') {
    if (config.rawStaticKhqrKhr && parseEmvTags(config.rawStaticKhqrKhr)) {
      return config.rawStaticKhqrKhr.trim();
    }
    if (config.rawStaticKhqr && parseEmvTags(config.rawStaticKhqr)) {
      return config.rawStaticKhqr.trim();
    }
    if (config.rawStaticKhqrUsd && parseEmvTags(config.rawStaticKhqrUsd)) {
      return config.rawStaticKhqrUsd.trim();
    }
  } else {
    if (config.rawStaticKhqrUsd && parseEmvTags(config.rawStaticKhqrUsd)) {
      return config.rawStaticKhqrUsd.trim();
    }
    if (config.rawStaticKhqr && parseEmvTags(config.rawStaticKhqr)) {
      return config.rawStaticKhqr.trim();
    }
    if (config.rawStaticKhqrKhr && parseEmvTags(config.rawStaticKhqrKhr)) {
      return config.rawStaticKhqrKhr.trim();
    }
  }
  return '';
}

/**
 * Build an EMVCo / NBC Bakong compliant Dynamic KHQR string with pre-filled amount
 * and required Tag 99 timestamps (creation + 24h expiration).
 *
 * FAIL-CLOSED:
 * - Always returns `""` when DEV payment kill-switch is active or environment is unknown.
 * - Always returns `""` when config is inactive or missing required banking identifiers.
 */
export function buildDynamicKhqrPayload({
  config,
  amount,
  currency,
  billNumber,
  purposeLabel,
  paymentSafety,
}: DynamicKhqrParams): string {
  const effectiveSafety = paymentSafety ?? FRONTEND_PAYMENT_SAFETY;
  if (!effectiveSafety.paymentsEnabled) {
    return '';
  }
  if (!config || config.paymentsEnabled === false || config.isActive === false) {
    return '';
  }

  const currencyCode = currency === 'USD' ? '840' : '116';
  const amountStr = formatKhqrAmount(amount, currency);
  const safeBill = sanitizeAscii(billNumber, 25, 'WSD001');
  const safePurpose = sanitizeAscii(purposeLabel || 'Donation', 25, 'Donation');
  const digitsPhone = (config.phoneNumber || config.acledaAccount || '').replace(/[^\d]/g, '').slice(0, 15);

  // Additional Data Field Template (Tag 62)
  // 01 = Bill Number, 02 = Mobile Number, 08 = Purpose of Transaction
  let tag62Value = tlv('01', safeBill);
  if (digitsPhone) {
    tag62Value += tlv('02', digitsPhone);
  }
  tag62Value += tlv('08', safePurpose);

  // Bakong Dynamic Timestamp Template (Tag 99) — required for Dynamic KHQR (01=12)
  // 00 = creationTimestamp (13-digit ms), 01 = expirationTimestamp (13-digit ms)
  const nowMs = Date.now();
  const expMs = nowMs + 24 * 60 * 60 * 1000;
  const tag99Value = tlv('00', String(nowMs)) + tlv('01', String(expMs));

  // Path 1: Upgrade authentic ACLEDA static KHQR string (preserves exact bank Tag 29/30!)
  const sourceStatic = getActiveRawStaticKhqr(config, currency);
  const parsedStatic = sourceStatic ? parseEmvTags(sourceStatic) : null;
  if (parsedStatic) {
    parsedStatic.set('00', '01');
    parsedStatic.set('01', amountStr ? '12' : '11');
    parsedStatic.set('53', currencyCode);
    if (amountStr) {
      parsedStatic.set('54', amountStr);
      parsedStatic.set('99', tag99Value);
    } else {
      parsedStatic.delete('54');
      parsedStatic.delete('99');
    }
    if (!parsedStatic.has('58')) {
      parsedStatic.set('58', 'KH');
    }
    parsedStatic.set('62', tag62Value);
    parsedStatic.delete('63');

    // Emit tags in ascending numeric EMV order (Tag 99 before CRC Tag 63)
    const orderedKeys = Array.from(parsedStatic.keys()).sort((a, b) => Number(a) - Number(b));
    let body = '';
    for (const key of orderedKeys) {
      body += tlv(key, parsedStatic.get(key)!);
    }
    const payloadWithoutCrc = `${body}6304`;
    return `${payloadWithoutCrc}${computeCrc16CcittFalse(payloadWithoutCrc)}`;
  }

  // Path 2: Standard Bakong Individual KHQR (Tag 29) — requires explicit non-empty config (NO defaults)
  const safeAccount = sanitizeAscii(config.bakongAccountId || '', 32, '');
  const safeMerchantName = sanitizeAscii(config.merchantName || '', 25, '');
  const safeCity = sanitizeAscii(config.merchantCity || '', 15, '');

  if (!safeAccount || !safeMerchantName || !safeCity) {
    return '';
  }

  // Tag 29: Bakong Individual Account Info -> Sub-tag 00 = Bakong Account ID
  const tag29Value = tlv('00', safeAccount);

  let body = '';
  body += tlv('00', '01'); // Payload Format Indicator
  body += tlv('01', amountStr ? '12' : '11'); // 12 = Dynamic QR, 11 = Static QR
  body += tlv('29', tag29Value); // Individual Bakong Account
  body += tlv('52', '5999'); // Merchant Category Code
  body += tlv('53', currencyCode); // 116 = KHR, 840 = USD
  if (amountStr) {
    body += tlv('54', amountStr); // Transaction Amount
  }
  body += tlv('58', 'KH'); // Country Code
  body += tlv('59', safeMerchantName); // Merchant Name
  body += tlv('60', safeCity); // Merchant City
  body += tlv('62', tag62Value); // Additional Data
  if (amountStr) {
    body += tlv('99', tag99Value); // Bakong Dynamic Timestamp
  }

  const payloadWithoutCrc = `${body}6304`;
  return `${payloadWithoutCrc}${computeCrc16CcittFalse(payloadWithoutCrc)}`;
}

/**
 * Validate a raw KHQR string
 */
export function isValidKhqrString(raw: string): boolean {
  return parseEmvTags(raw) !== null;
}

/**
 * Decode an EMVCo KHQR string directly from an uploaded ACLEDA KHQR photo/screenshot.
 * Tries multiple scales and crops so full-screen ACLEDA Mobile screenshots decode reliably.
 */
export function decodeKhqrFromImageFile(file: File): Promise<DecodedKhqrInfo | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(null);
      img.onload = () => {
        const tryScan = (
          sx: number,
          sy: number,
          sw: number,
          sh: number,
          maxOut: number
        ): DecodedKhqrInfo | null => {
          const scale = Math.min(1, maxOut / Math.max(sw, sh));
          const w = Math.max(64, Math.round(sw * scale));
          const h = Math.max(64, Math.round(sh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return null;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          const result = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
          if (result?.data) {
            const meta = extractKhqrMetadata(result.data);
            if (meta) return meta;
          }
          return null;
        };

        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;

        // Pass 1: Full image at crisp high resolution
        let found = tryScan(0, 0, iw, ih, 1400);
        if (found) return resolve(found);

        // Pass 2: Full image at medium resolution (reduces screenshot noise)
        found = tryScan(0, 0, iw, ih, 800);
        if (found) return resolve(found);

        // Pass 3: Center crop (where ACLEDA KHQR card typically sits on phone screenshots)
        found = tryScan(iw * 0.1, ih * 0.18, iw * 0.8, ih * 0.68, 1000);
        if (found) return resolve(found);

        // Pass 4: Lower-center crop (standard KHQR standee layout)
        found = tryScan(iw * 0.08, ih * 0.28, iw * 0.84, ih * 0.62, 1000);
        return resolve(found);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Validate optional external payment link (only safe https:// URLs allowed)
 */
export function sanitizeHttpsUrl(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}
