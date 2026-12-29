import crypto from 'crypto';
import type { Request } from 'express';

// Process-scoped HMAC secret: uses CLIENT_PORTAL_SESSION_SECRET if set,
// otherwise generates a strong random in-memory secret on startup.
const PORTAL_SESSION_SECRET =
  process.env.CLIENT_PORTAL_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export function hashPortalPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPortalPassword(password: string, storedHash: unknown): boolean {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

export type PortalTokenRole = 'client' | 'admin';

export interface PortalTokenPayload {
  email: string;
  role: PortalTokenRole;
  name?: string;
  iat: number;
  exp: number;
}

export function issuePortalToken(email: string, role: PortalTokenRole = 'client', name?: string): string {
  const normalizedEmail = email.trim().toLowerCase();
  const payload: PortalTokenPayload = {
    email: normalizedEmail,
    role,
    ...(name ? { name: name.trim().slice(0, 120) } : {}),
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', PORTAL_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyPortalToken(req: Request): PortalTokenPayload | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', PORTAL_SESSION_SECRET)
      .update(payloadB64)
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<PortalTokenPayload>;
    if (!decoded?.email || typeof decoded.exp !== 'number' || Date.now() > decoded.exp) {
      return null;
    }
    const role: PortalTokenRole = decoded.role === 'admin' ? 'admin' : 'client';
    return {
      email: String(decoded.email).trim().toLowerCase(),
      role,
      ...(decoded.name ? { name: String(decoded.name).trim().slice(0, 120) } : {}),
      iat: Number(decoded.iat || 0),
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

export function verifyPortalAdminToken(req: Request): PortalTokenPayload | null {
  const payload = verifyPortalToken(req);
  if (!payload || payload.role !== 'admin') return null;
  return payload;
}

// AES-256-GCM key for encrypting sensitive proof-of-identification uploads at rest.
// Uses ID_DOC_ENCRYPTION_KEY (recommended) or CLIENT_PORTAL_SESSION_SECRET, with random process fallback.
const ID_DOC_KEY = crypto
  .createHash('sha256')
  .update(process.env.ID_DOC_ENCRYPTION_KEY || process.env.CLIENT_PORTAL_SESSION_SECRET || PORTAL_SESSION_SECRET)
  .digest();

export function encryptSensitiveBuffer(buffer: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ID_DOC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `aes256gcm:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSensitiveBuffer(payload: string): Buffer {
  if (typeof payload !== 'string' || !payload.startsWith('aes256gcm:')) {
    throw new Error('Unsupported encrypted payload format.');
  }
  const parts = payload.split(':');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted payload.');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const encrypted = Buffer.from(dataB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', ID_DOC_KEY, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function validateFileMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (!buffer || buffer.length < 4) return false;
  switch (mimeType.toLowerCase()) {
    case 'application/pdf':
      // %PDF-
      return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'image/png':
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/webp':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}

export function stripSensitiveApplicationFields<T extends Record<string, any>>(record: T): T {
  if (!record || typeof record !== 'object') return record;
  const { portalPasswordHash, ...safe } = record;
  const sanitizedAttachments = Array.isArray(safe.generatedAttachments)
    ? safe.generatedAttachments.map((att: any) => {
        if (!att || typeof att !== 'object') return att;
        const isSensitive = Boolean(att.isSensitivePii || att.storageEncrypted || att.key === 'proof_of_identification');
        if (!isSensitive) return att;
        const { encryptedContent, ...rest } = att;
        return {
          ...rest,
          content: '',
          isSensitivePii: true,
          storageEncrypted: Boolean(att.storageEncrypted || encryptedContent),
        };
      })
    : safe.generatedAttachments;

  return {
    ...safe,
    ...(sanitizedAttachments !== undefined ? { generatedAttachments: sanitizedAttachments } : {}),
    portalPasswordSet: Boolean(portalPasswordHash || record.portalPasswordSet),
    portalAccessEnabled: record.portalAccessEnabled !== false,
  } as unknown as T;
}

export function getNormalizedEmailsForRecord(record: any): string[] {
  const emails = new Set<string>();
  const add = (val: unknown) => {
    if (typeof val === 'string' && val.trim().includes('@')) {
      emails.add(val.trim().toLowerCase());
    }
  };
  add(record?.email);
  add(record?.ticData?.email);
  add(record?.submitterInfo?.submitterEmail);
  add(record?.ticData?.submitterInfo?.submitterEmail);
  if (Array.isArray(record?.ticData?.householdMembers)) {
    for (const m of record.ticData.householdMembers) {
      add(m?.email);
    }
  }
  return Array.from(emails);
}

export function doesClientOwnRecord(record: any, clientEmail: string): boolean {
  const normalized = clientEmail.trim().toLowerCase();
  if (!normalized) return false;
  return getNormalizedEmailsForRecord(record).includes(normalized);
}
