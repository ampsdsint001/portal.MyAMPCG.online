import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import { getDoc, getDocs, setDoc } from './db.ts';
import { DEFAULT_HELPDESK_EMAIL, escapeHtml, hasConfiguredSmtpAuth, sendMailViaConfiguredSmtp } from './mail-config.ts';
import {
  computeSha256Hex,
  decryptSensitiveBuffer,
  doesClientOwnRecord,
  encryptSensitiveBuffer,
  hashPortalPassword,
  issuePortalToken,
  stripSensitiveApplicationFields,
  validateFileMagicBytes,
  verifyPortalAdminToken,
  verifyPortalPassword,
  verifyPortalToken,
  type PortalTokenPayload,
} from './portal-auth.ts';

const router = express.Router();

const PUBLIC_APPS_COLLECTION = 'public_applications';
const INQUIRIES_COLLECTION = 'client_helpdesk_inquiries';
const CLIENT_ACCOUNTS_COLLECTION = 'client_portal_accounts';
const PORTAL_INVITES_COLLECTION = 'client_portal_invites';
const PORTAL_ADMIN_SYSTEM_DOC = 'client_portal_admin';

function getClientAccountDocId(email: string): string {
  const normalized = email.trim().toLowerCase();
  return `acct_${crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 32)}`;
}

async function loadClientAccount(email: string): Promise<any | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const docId = getClientAccountDocId(normalized);
  const acct = await getDoc(CLIENT_ACCOUNTS_COLLECTION, docId);
  return acct || null;
}

const PROOF_OF_ID_KEY = 'proof_of_identification';

const ALLOWED_ID_DOC_TYPES = new Set([
  "Driver's License",
  'State-Issued Photo ID Card',
  'U.S. Passport / Passport Card',
  'Permanent Resident Card',
  'Birth Certificate',
  'Social Security Card',
  'Other Official Government ID',
]);

const PROOF_OF_ID_DOC = {
  key: PROOF_OF_ID_KEY,
  title: 'Proof of Identification (Government-Issued Photo ID)',
  category: 'Identity Verification (Encrypted)',
  filenamePrefix: 'Proof_Of_Identification',
  description:
    'Upload a clear copy of a valid government-issued photo ID (PDF, PNG, JPEG, or WEBP, max 10 MB). Files are validated, encrypted at rest, never emailed, and restricted to authorized review only.',
};

const POST_SUBMIT_POLICY_DOCS = [
  {
    key: 'program_house_rules',
    title: 'Program House Rules & Resident Guidelines',
    category: 'Post-Submission Policy Review',
    sourcePdfUrl: '/assets/aistudio/Program_House_Rules___Resident_Guidelines__1__5e64c204.pdf',
    filenamePrefix: 'Program_House_Rules_Resident_Guidelines',
    description:
      'Review the Program House Rules & Resident Guidelines (AMP Community Development Partners) and sign the Resident Acknowledgment after submitting your application.',
  },
  {
    key: 'ampcgllp_terms_policies',
    title: 'AMPCGLLP Terms, Agreements & Policies (T.O.S. & Privacy Policy)',
    category: 'Post-Submission Policy Review',
    sourcePdfUrl: '/assets/aistudio/www.AMPCGLLP.com_-_Terms_Agreements___Policies_e7a5063a.pdf',
    filenamePrefix: 'AMPCGLLP_Terms_Agreements_Policies',
    description:
      'Review the AMPCGLLP Terms of Service, Privacy Policy, Code of Conduct, and E-Sign Disclosure and provide your electronic signature after submitting your application.',
  },
];

function ensureServerPostSubmitChecklist(
  checklist: any[] | undefined,
  documentSignatures: Record<string, any> | undefined,
  fileNumber?: string,
  hasProofOfId = false
) {
  const safeFileNo = String(fileNumber || 'PENDING').replace(/[^A-Za-z0-9_-]/g, '');
  const rawBase = Array.isArray(checklist) ? checklist.map((i: any) => ({ ...i })) : [];
  const allSignedItem = rawBase.find((i: any) => i?.key === 'all_docs_signed_by_client') || null;
  const reservedKeys = new Set([
    PROOF_OF_ID_KEY,
    'all_docs_signed_by_client',
    ...POST_SUBMIT_POLICY_DOCS.map((p) => p.key),
  ]);
  const byKey = new Map(rawBase.map((i: any) => [i.key, i]));

  // Keep non-reserved checklist items first, then append Proof of ID BEFORE the policy/rules documents
  const base = rawBase.filter((i: any) => !reservedKeys.has(i?.key));

  const existingId = byKey.get(PROOF_OF_ID_KEY);
  base.push({
    order: base.length + 1,
    key: PROOF_OF_ID_KEY,
    title: existingId?.title || PROOF_OF_ID_DOC.title,
    category: PROOF_OF_ID_DOC.category,
    included: true,
    required: true,
    status: hasProofOfId ? 'Included' : 'Not yet started',
    filename: existingId?.filename || `${PROOF_OF_ID_DOC.filenamePrefix}_${safeFileNo}.pdf`,
    description: PROOF_OF_ID_DOC.description,
    requiresPostSubmitReview: true,
    requiresUpload: true,
    isSensitivePii: true,
  });

  for (const policy of POST_SUBMIT_POLICY_DOCS) {
    const isSigned = Boolean(documentSignatures?.[policy.key]);
    const existing = byKey.get(policy.key);
    base.push({
      ...(existing || {}),
      order: base.length + 1,
      key: policy.key,
      title: existing?.title || policy.title,
      category: policy.category,
      included: true,
      required: true,
      status: isSigned ? 'Included' : 'Not yet started',
      filename: existing?.filename || `${policy.filenamePrefix}_${safeFileNo}.pdf`,
      description: policy.description,
      sourcePdfUrl: existing?.sourcePdfUrl || policy.sourcePdfUrl,
      requiresPostSubmitReview: true,
    });
  }

  const reordered = base.map((item: any, idx: number) => ({ ...item, order: idx + 1 }));
  if (allSignedItem) {
    const allPostSigned = POST_SUBMIT_POLICY_DOCS.every((p) => Boolean(documentSignatures?.[p.key]));
    const allIncludedSigned = reordered
      .filter((c: any) => c.included && c.key !== 'all_docs_signed_by_client' && !c.requiresUpload && c.key !== PROOF_OF_ID_KEY)
      .every((c: any) => Boolean(documentSignatures?.[c.key]));
    reordered.push({
      ...allSignedItem,
      order: reordered.length + 1,
      status: hasProofOfId && allPostSigned && allIncludedSigned ? 'Included' : 'Pending',
    });
  }
  return reordered;
}

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

interface ResetCodeEntry {
  codeHash: string;
  email: string;
  fileNumber: string;
  expiresAt: number;
}

const resetCodes = new Map<string, ResetCodeEntry>();

function cleanStr(val: unknown, maxLen = 300): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function sanitizeFilename(name: string): string {
  const base = name.replace(/[/\\?%*:|"<>]/g, '_').replace(/\.\.+/g, '.').trim();
  return (base || `document_${Date.now()}.pdf`).slice(0, 140);
}

function hashResetCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim()).digest('hex');
}

interface AuthedRequest extends Request {
  portalClient?: PortalTokenPayload;
}

function requireClientPortalAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const payload = verifyPortalToken(req);
  if (!payload) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required. Please sign in at portal.myampcg.online.',
    });
  }
  req.portalClient = payload;
  next();
}

function isRecordPortalEnabled(record: any): boolean {
  return record?.portalAccessEnabled !== false;
}

const ACCESS_DISABLED_MESSAGE =
  'Your client portal access on portal.myampcg.online has been disabled by staff. Please visit helpdesk.myampcg.online or email helpdesk@myampcg.online for assistance.';

function sanitizeSafeOrigin(rawOrigin: unknown): string {
  if (typeof rawOrigin === 'string' && rawOrigin.trim()) {
    try {
      const parsed = new URL(rawOrigin.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // ignore invalid origin
    }
  }
  return 'https://portal.myampcg.online';
}

async function loadAllApplicationsForClient(clientEmail: string) {
  const normalized = clientEmail.trim().toLowerCase();
  const publicDocs = (await getDocs(PUBLIC_APPS_COLLECTION)) || [];
  const matched: { source: 'public_applications' | 'app_state'; record: any }[] = [];
  const seenIds = new Set<string>();

  for (const doc of Array.isArray(publicDocs) ? publicDocs : []) {
    if (doc?.id && doesClientOwnRecord(doc, normalized)) {
      seenIds.add(doc.id);
      matched.push({ source: 'public_applications', record: doc });
    }
  }

  // Also include staff-created ClientProgramProfile records if not already in public_applications
  try {
    const appState = await getDoc('system', 'app_state');
    const profiles = Array.isArray(appState?.clientProgramProfiles) ? appState.clientProgramProfiles : [];
    for (const profile of profiles) {
      if (profile?.id && !seenIds.has(profile.id) && doesClientOwnRecord(profile, normalized)) {
        matched.push({ source: 'app_state', record: profile });
      }
    }
  } catch (err) {
    console.warn('[Client Portal] Could not read app_state profiles:', err);
  }

  matched.sort((a, b) => {
    const da = new Date(a.record.submittedAt || a.record.certificationDate || 0).getTime();
    const db = new Date(b.record.submittedAt || b.record.certificationDate || 0).getTime();
    return db - da;
  });

  return matched;
}

async function findApplicationByIdForClient(id: string, clientEmail: string) {
  const publicDoc = await getDoc(PUBLIC_APPS_COLLECTION, id);
  if (publicDoc && doesClientOwnRecord(publicDoc, clientEmail)) {
    return { source: 'public_applications' as const, record: publicDoc };
  }
  const appState = await getDoc('system', 'app_state');
  const profiles = Array.isArray(appState?.clientProgramProfiles) ? appState.clientProgramProfiles : [];
  const found = profiles.find((p: any) => p?.id === id && doesClientOwnRecord(p, clientEmail));
  if (found) {
    return { source: 'app_state' as const, record: found, appState };
  }
  return null;
}

async function persistUpdatedApplication(
  source: 'public_applications' | 'app_state',
  id: string,
  updatedRecord: any,
  existingAppState?: any
) {
  if (source === 'public_applications') {
    await setDoc(PUBLIC_APPS_COLLECTION, id, updatedRecord);
    return;
  }
  const appState = existingAppState || (await getDoc('system', 'app_state')) || {};
  const profiles = Array.isArray(appState.clientProgramProfiles) ? appState.clientProgramProfiles : [];
  const nextProfiles = profiles.map((p: any) => (p.id === id ? updatedRecord : p));
  await setDoc('system', 'app_state', {
    ...appState,
    clientProgramProfiles: nextProfiles,
  });
}

function extractLastNameFromRecord(record: any): string {
  const head = record?.ticData?.householdMembers?.[0];
  if (head?.lastName) return String(head.lastName).trim().toLowerCase();
  const fullName = String(record?.clientName || '').trim();
  const parts = fullName.split(/\s+/);
  return parts.length > 0 ? parts[parts.length - 1].toLowerCase() : '';
}

function summarizeApplicationForClient(record: any) {
  const safe = stripSensitiveApplicationFields(record);
  const rawAttachments = Array.isArray(safe.generatedAttachments) ? safe.generatedAttachments : [];
  const hasProofOfId = rawAttachments.some((att: any) => att?.key === PROOF_OF_ID_KEY);
  const attachments = rawAttachments.map((att: any) => ({
    id: att.id,
    order: att.order ?? 0,
    key: att.key,
    title: att.title,
    filename: att.filename,
    mimeType: att.mimeType || 'application/pdf',
    size: att.size || 0,
    isCombinedPacket: Boolean(att.isCombinedPacket),
    uploadDate: att.uploadDate,
    signatureDate: att.signatureDate,
    uploadedByClient: Boolean(att.uploadedByClient),
    isSensitivePii: Boolean(att.isSensitivePii || att.key === PROOF_OF_ID_KEY) || undefined,
    storageEncrypted: Boolean(att.storageEncrypted) || undefined,
    idDocumentType: att.idDocumentType || undefined,
    sha256Checksum: att.sha256Checksum || undefined,
  }));

  const normalizedChecklist = ensureServerPostSubmitChecklist(
    safe.certificationChecklist,
    safe.documentSignatures,
    safe.clientFileNumber,
    hasProofOfId
  );

  return {
    ...safe,
    certificationChecklist: normalizedChecklist,
    generatedAttachments: attachments,
  };
}

// POST /api/public/client-portal/register
// Registers a client account before starting the Program Application
router.post('/client-portal/register', async (req: Request, res: Response) => {
  try {
    const firstName = cleanStr(req.body?.firstName, 100);
    const lastName = cleanStr(req.body?.lastName, 100);
    const email = cleanStr(req.body?.email, 200).toLowerCase();
    const phone = cleanStr(req.body?.phone, 50);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!firstName || !lastName) {
      return res.status(400).json({
        success: false,
        error: 'Please enter your legal first and last name to register.',
      });
    }
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address.',
      });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'Please create a password of at least 6 characters.',
      });
    }

    const existingAccount = await loadClientAccount(email);
    const matches = await loadAllApplicationsForClient(email);
    const enabledMatches = matches.filter((m) => isRecordPortalEnabled(m.record));

    if (matches.length > 0 && enabledMatches.length === 0) {
      return res.status(403).json({
        success: false,
        accessDisabled: true,
        error: ACCESS_DISABLED_MESSAGE,
      });
    }
    if (existingAccount && existingAccount.portalAccessEnabled === false) {
      return res.status(403).json({
        success: false,
        accessDisabled: true,
        error: ACCESS_DISABLED_MESSAGE,
      });
    }

    const alreadyHasPassword =
      Boolean(existingAccount?.portalPasswordHash) ||
      enabledMatches.some((m) => Boolean(m.record.portalPasswordHash));

    if (alreadyHasPassword) {
      return res.status(409).json({
        success: false,
        alreadyRegistered: true,
        error: 'An account with this email is already registered. Please sign in using your email and password.',
      });
    }

    const now = new Date().toISOString();
    const fullName = `${firstName} ${lastName}`.trim();
    const passwordHash = hashPortalPassword(password);
    const docId = getClientAccountDocId(email);

    const accountRecord = {
      id: docId,
      email,
      firstName,
      lastName,
      fullName,
      phone,
      portalPasswordHash: passwordHash,
      portalAccessEnabled: true,
      registeredVia: 'external_program_application',
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };

    await setDoc(CLIENT_ACCOUNTS_COLLECTION, docId, accountRecord);

    // Sync password hash onto any existing unclaimed enabled applications for this email
    for (const m of enabledMatches) {
      const updated = {
        ...m.record,
        portalAccessEnabled: true,
        portalPasswordSet: true,
        portalPasswordHash: passwordHash,
        portalLastLoginAt: now,
      };
      await persistUpdatedApplication(m.source, m.record.id, updated);
      m.record = updated;
    }

    const token = issuePortalToken(email);
    return res.status(201).json({
      success: true,
      token,
      client: {
        email,
        name: fullName,
        firstName,
        lastName,
        phone,
      },
      applications: enabledMatches.map((m) => summarizeApplicationForClient(m.record)),
    });
  } catch (err: any) {
    console.error('[Client Portal] Registration error:', err);
    return res.status(500).json({
      success: false,
      error: 'Unable to complete registration right now. Please try again.',
    });
  }
});

// POST /api/public/client-portal/login
// Supports:
//  1) mode === 'password': email + password
//  2) mode === 'claim': first-time activation / login via email + fileNumber + lastName + newPassword
router.post('/client-portal/login', async (req: Request, res: Response) => {
  try {
    const mode = req.body?.mode === 'claim' ? 'claim' : 'password';
    const email = cleanStr(req.body?.email, 200).toLowerCase();

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
    }

    const clientAccount = await loadClientAccount(email);
    const matches = await loadAllApplicationsForClient(email);

    if (matches.length === 0 && !clientAccount) {
      return res.status(401).json({
        success: false,
        error: 'No matching account found for that email address. Please register first or verify the email you submitted.',
      });
    }

    const enabledMatches = matches.filter((m) => isRecordPortalEnabled(m.record));
    if ((matches.length > 0 && enabledMatches.length === 0) || clientAccount?.portalAccessEnabled === false) {
      return res.status(403).json({
        success: false,
        accessDisabled: true,
        error: ACCESS_DISABLED_MESSAGE,
      });
    }

    if (mode === 'claim') {
      const fileNumber = cleanStr(req.body?.fileNumber, 40).toUpperCase();
      const lastName = cleanStr(req.body?.lastName, 100).toLowerCase();
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

      if (!fileNumber || !lastName) {
        return res.status(400).json({
          success: false,
          error: 'Confirmation File # and Head of Household Legal Last Name are required to activate portal access.',
        });
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        return res.status(400).json({
          success: false,
          error: 'Please choose a portal password of at least 6 characters.',
        });
      }

      const targetMatch = matches.find(
        (m) =>
          String(m.record.clientFileNumber || '').trim().toUpperCase() === fileNumber &&
          extractLastNameFromRecord(m.record) === lastName
      );

      if (!targetMatch) {
        return res.status(401).json({
          success: false,
          error: 'Confirmation File # and Legal Last Name do not match our records for that email.',
        });
      }

      if (!isRecordPortalEnabled(targetMatch.record)) {
        return res.status(403).json({
          success: false,
          accessDisabled: true,
          error: ACCESS_DISABLED_MESSAGE,
        });
      }

      if (targetMatch.record.portalPasswordHash || clientAccount?.portalPasswordHash) {
        return res.status(409).json({
          success: false,
          error: 'A portal password is already set for this account. Please sign in with your password or use Reset Password.',
        });
      }

      const passwordHash = hashPortalPassword(newPassword);
      const now = new Date().toISOString();
      for (const m of enabledMatches) {
        const updated = {
          ...m.record,
          portalAccessEnabled: true,
          portalPasswordSet: true,
          portalPasswordHash: passwordHash,
          portalLastLoginAt: now,
        };
        await persistUpdatedApplication(m.source, m.record.id, updated);
        m.record = updated;
      }

      const token = issuePortalToken(email);
      return res.json({
        success: true,
        token,
        client: {
          email,
          name: targetMatch.record.clientName || clientAccount?.fullName || 'Client',
          firstName: clientAccount?.firstName || undefined,
          lastName: clientAccount?.lastName || undefined,
          phone: clientAccount?.phone || targetMatch.record.phone || undefined,
        },
        applications: enabledMatches.map((m) => summarizeApplicationForClient(m.record)),
      });
    }

    // Standard email + password sign in
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      return res.status(400).json({ success: false, error: 'Please enter your portal password.' });
    }

    const withPassword = enabledMatches.filter((m) => Boolean(m.record.portalPasswordHash));
    const hasAccountPassword = Boolean(clientAccount?.portalPasswordHash);

    if (withPassword.length === 0 && !hasAccountPassword) {
      return res.status(401).json({
        success: false,
        needsActivation: true,
        error:
          'Portal password has not been created yet. Choose "Activate with File #" and enter your Confirmation File # and Last Name to set your password.',
      });
    }

    const valid =
      (hasAccountPassword && verifyPortalPassword(password, clientAccount.portalPasswordHash)) ||
      withPassword.some((m) => verifyPortalPassword(password, m.record.portalPasswordHash));

    if (!valid) {
      return res.status(401).json({
        success: false,
        error: 'Incorrect email or password. Use "Activate with File #" or "Reset Password" if needed.',
      });
    }

    const now = new Date().toISOString();
    if (clientAccount) {
      await setDoc(CLIENT_ACCOUNTS_COLLECTION, clientAccount.id || getClientAccountDocId(email), {
        ...clientAccount,
        lastLoginAt: now,
        updatedAt: now,
      });
    }
    for (const m of enabledMatches) {
      const updated = {
        ...m.record,
        portalAccessEnabled: true,
        portalLastLoginAt: now,
      };
      await persistUpdatedApplication(m.source, m.record.id, updated);
      m.record = updated;
    }

    const token = issuePortalToken(email);
    return res.json({
      success: true,
      token,
      client: {
        email,
        name: clientAccount?.fullName || enabledMatches[0]?.record?.clientName || 'Client',
        firstName: clientAccount?.firstName || enabledMatches[0]?.record?.ticData?.householdMembers?.[0]?.firstName || undefined,
        lastName: clientAccount?.lastName || enabledMatches[0]?.record?.ticData?.householdMembers?.[0]?.lastName || undefined,
        phone: clientAccount?.phone || enabledMatches[0]?.record?.phone || undefined,
      },
      applications: enabledMatches.map((m) => summarizeApplicationForClient(m.record)),
    });
  } catch (err: any) {
    console.error('[Client Portal] Login error:', err);
    return res.status(500).json({ success: false, error: 'Unable to sign in right now. Please try again.' });
  }
});

// POST /api/public/client-portal/request-reset
router.post('/client-portal/request-reset', async (req: Request, res: Response) => {
  try {
    const email = cleanStr(req.body?.email, 200).toLowerCase();
    const fileNumber = cleanStr(req.body?.fileNumber, 40).toUpperCase();

    if (!email || !isValidEmail(email) || !fileNumber) {
      return res.status(400).json({
        success: false,
        error: 'Valid email address and Confirmation File # are required.',
      });
    }

    const matches = await loadAllApplicationsForClient(email);
    const target = matches.find(
      (m) => String(m.record.clientFileNumber || '').trim().toUpperCase() === fileNumber
    );

    if (!target) {
      // Uniform message avoids disclosing file status while helping real clients verify fields
      return res.status(404).json({
        success: false,
        error: 'No matching application found for that email and Confirmation File #.',
      });
    }

    if (!isRecordPortalEnabled(target.record)) {
      return res.status(403).json({
        success: false,
        accessDisabled: true,
        error: ACCESS_DISABLED_MESSAGE,
      });
    }

    if (!hasConfiguredSmtpAuth()) {
      return res.status(503).json({
        success: false,
        error: `Email verification codes are unavailable right now. Please contact ${DEFAULT_HELPDESK_EMAIL} for assistance resetting access.`,
      });
    }

    const code = String(crypto.randomInt(100000, 999999));
    resetCodes.set(`${email}:${fileNumber}`, {
      codeHash: hashResetCode(code),
      email,
      fileNumber,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });

    await sendMailViaConfiguredSmtp({
      from: `"myAMPCG Client Portal" <${DEFAULT_HELPDESK_EMAIL}>`,
      to: email,
      replyTo: DEFAULT_HELPDESK_EMAIL,
      subject: `portal.myampcg.online Password Reset Code (${fileNumber})`,
      text: `Your portal.myampcg.online verification code for File # ${fileNumber} is: ${code}\n\nThis code expires in 15 minutes.`,
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; max-width: 520px; border: 1px solid #cbd5e1; border-radius: 10px;">
          <h2 style="margin-top: 0; color: #0f172a;">portal.myampcg.online Verification Code</h2>
          <p>Use the 6-digit security code below to reset your password for File # <strong>${escapeHtml(fileNumber)}</strong>:</p>
          <p style="font-size: 28px; font-weight: bold; letter-spacing: 6px; font-family: monospace; color: #0369a1; margin: 18px 0;">${escapeHtml(code)}</p>
          <p style="font-size: 12px; color: #475569;">This code expires in 15 minutes. If you did not request this, contact ${escapeHtml(DEFAULT_HELPDESK_EMAIL)}.</p>
        </div>
      `,
    });

    return res.json({
      success: true,
      message: 'A 6-digit verification code has been emailed to your address on file.',
    });
  } catch (err: any) {
    console.error('[Client Portal] Request reset error:', err);
    return res.status(500).json({ success: false, error: 'Failed to send reset code.' });
  }
});

// POST /api/public/client-portal/reset-password
router.post('/client-portal/reset-password', async (req: Request, res: Response) => {
  try {
    const email = cleanStr(req.body?.email, 200).toLowerCase();
    const fileNumber = cleanStr(req.body?.fileNumber, 40).toUpperCase();
    const code = cleanStr(req.body?.code, 12);
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

    if (!email || !fileNumber || !code || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        error: 'Email, File #, 6-digit verification code, and a new password (6+ characters) are required.',
      });
    }

    const entry = resetCodes.get(`${email}:${fileNumber}`);
    if (!entry || Date.now() > entry.expiresAt) {
      resetCodes.delete(`${email}:${fileNumber}`);
      return res.status(401).json({ success: false, error: 'Reset code is invalid or expired.' });
    }

    const providedHash = Buffer.from(hashResetCode(code), 'hex');
    const expectedHash = Buffer.from(entry.codeHash, 'hex');
    if (providedHash.length !== expectedHash.length || !crypto.timingSafeEqual(providedHash, expectedHash)) {
      return res.status(401).json({ success: false, error: 'Incorrect verification code.' });
    }

    resetCodes.delete(`${email}:${fileNumber}`);
    const matches = await loadAllApplicationsForClient(email);
    const enabledMatches = matches.filter((m) => isRecordPortalEnabled(m.record));
    if (enabledMatches.length === 0) {
      return res.status(403).json({
        success: false,
        accessDisabled: true,
        error: ACCESS_DISABLED_MESSAGE,
      });
    }

    const passwordHash = hashPortalPassword(newPassword);
    const now = new Date().toISOString();

    for (const m of enabledMatches) {
      const updated = {
        ...m.record,
        portalAccessEnabled: true,
        portalPasswordSet: true,
        portalPasswordHash: passwordHash,
        portalLastLoginAt: now,
      };
      await persistUpdatedApplication(m.source, m.record.id, updated);
      m.record = updated;
    }

    const token = issuePortalToken(email);
    return res.json({
      success: true,
      token,
      client: {
        email,
        name: enabledMatches[0]?.record?.clientName || 'Client',
      },
      applications: enabledMatches.map((m) => summarizeApplicationForClient(m.record)),
    });
  } catch (err: any) {
    console.error('[Client Portal] Reset password error:', err);
    return res.status(500).json({ success: false, error: 'Unable to reset password.' });
  }
});

// GET /api/public/client-portal/me
router.get('/client-portal/me', requireClientPortalAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const email = req.portalClient!.email;
    const clientAccount = await loadClientAccount(email);
    const matches = await loadAllApplicationsForClient(email);
    const enabledMatches = matches.filter((m) => isRecordPortalEnabled(m.record));
    if ((matches.length > 0 && enabledMatches.length === 0) || clientAccount?.portalAccessEnabled === false) {
      return res.status(403).json({
        success: false,
        accessDisabled: true,
        error: ACCESS_DISABLED_MESSAGE,
      });
    }
    const allInquiries = (await getDocs(INQUIRIES_COLLECTION)) || [];
    const clientInquiries = (Array.isArray(allInquiries) ? allInquiries : [])
      .filter((inq: any) => String(inq?.email || '').trim().toLowerCase() === email)
      .sort((a: any, b: any) => new Date(b.lastUpdatedAt || b.submittedAt || 0).getTime() - new Date(a.lastUpdatedAt || a.submittedAt || 0).getTime());

    return res.json({
      success: true,
      client: {
        email,
        name: clientAccount?.fullName || enabledMatches[0]?.record?.clientName || 'Client',
        firstName: clientAccount?.firstName || enabledMatches[0]?.record?.ticData?.householdMembers?.[0]?.firstName || undefined,
        lastName: clientAccount?.lastName || enabledMatches[0]?.record?.ticData?.householdMembers?.[0]?.lastName || undefined,
        phone: clientAccount?.phone || enabledMatches[0]?.record?.phone || undefined,
      },
      applications: enabledMatches.map((m) => summarizeApplicationForClient(m.record)),
      inquiries: clientInquiries,
    });
  } catch (err: any) {
    console.error('[Client Portal] Fetch profile error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load client portal data.' });
  }
});

// GET /api/public/client-portal/applications/:id/attachments/:fileId
router.get(
  '/client-portal/applications/:id/attachments/:fileId',
  requireClientPortalAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = cleanStr(req.params.id, 120);
      const fileId = cleanStr(req.params.fileId, 160);
      const email = req.portalClient!.email;

      const found = await findApplicationByIdForClient(id, email);
      if (!found) {
        return res.status(404).json({ success: false, error: 'Application not found.' });
      }
      if (!isRecordPortalEnabled(found.record)) {
        return res.status(403).json({ success: false, accessDisabled: true, error: ACCESS_DISABLED_MESSAGE });
      }

      const attachments = Array.isArray(found.record.generatedAttachments)
        ? found.record.generatedAttachments
        : [];
      const doc = attachments.find((a: any) => a.id === fileId);
      if (!doc || (!doc.content && !doc.encryptedContent)) {
        return res.status(404).json({ success: false, error: 'Document not found.' });
      }

      let buffer: Buffer;
      if (doc.storageEncrypted && doc.encryptedContent) {
        try {
          buffer = decryptSensitiveBuffer(String(doc.encryptedContent));
        } catch (decryptErr) {
          console.error('[Client Portal] Failed to decrypt sensitive attachment:', decryptErr);
          return res.status(500).json({
            success: false,
            error: 'Unable to decrypt this protected document. Please re-upload it or contact helpdesk@myampcg.online.',
          });
        }
      } else {
        const contentStr = String(doc.content);
        const base64 = contentStr.includes('base64,') ? contentStr.split('base64,')[1] : contentStr;
        buffer = Buffer.from(base64, 'base64');
      }

      const mime = doc.mimeType && ALLOWED_UPLOAD_MIME_TYPES.has(doc.mimeType)
        ? doc.mimeType
        : 'application/pdf';
      const safeName = sanitizeFilename(doc.filename || 'document.pdf');

      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
      res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
      return res.send(buffer);
    } catch (err: any) {
      console.error('[Client Portal] Attachment view error:', err);
      return res.status(500).json({ success: false, error: 'Failed to load document.' });
    }
  }
);

// DELETE /api/public/client-portal/applications/:id/attachments/:fileId
router.delete(
  '/client-portal/applications/:id/attachments/:fileId',
  requireClientPortalAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = cleanStr(req.params.id, 120);
      const fileId = cleanStr(req.params.fileId, 160);
      const email = req.portalClient!.email;

      const found = await findApplicationByIdForClient(id, email);
      if (!found) {
        return res.status(404).json({ success: false, error: 'Application not found.' });
      }
      if (!isRecordPortalEnabled(found.record)) {
        return res.status(403).json({ success: false, accessDisabled: true, error: ACCESS_DISABLED_MESSAGE });
      }

      const existing = found.record;
      const prevAttachments = Array.isArray(existing.generatedAttachments) ? existing.generatedAttachments : [];
      const target = prevAttachments.find((a: any) => a.id === fileId);
      if (!target) {
        return res.status(404).json({ success: false, error: 'Document not found.' });
      }
      if (!target.uploadedByClient && target.key !== PROOF_OF_ID_KEY) {
        return res.status(403).json({
          success: false,
          error: 'Only client-uploaded documents can be removed from the portal.',
        });
      }

      const nextAttachments = prevAttachments.filter((a: any) => a.id !== fileId);
      const hasProofOfId = nextAttachments.some((a: any) => a.key === PROOF_OF_ID_KEY);
      const nextChecklist = ensureServerPostSubmitChecklist(
        existing.certificationChecklist,
        existing.documentSignatures,
        existing.clientFileNumber,
        hasProofOfId
      );
      const prevDocs = existing.documents || {};
      const nextCustomDocs = { ...(prevDocs.customChecklistDocs || {}) };
      if (target.key === PROOF_OF_ID_KEY && !hasProofOfId) {
        delete nextCustomDocs[PROOF_OF_ID_KEY];
      }

      const readableTs = new Date().toLocaleString();
      const updatedRecord = {
        ...existing,
        generatedAttachments: nextAttachments,
        certificationChecklist: nextChecklist,
        allFormsSigned: hasProofOfId ? Boolean(existing.allFormsSigned) : false,
        needsClientSignature: hasProofOfId ? Boolean(existing.needsClientSignature) : true,
        documents: {
          ...prevDocs,
          customChecklistDocs: nextCustomDocs,
          otherDocumentIds: (Array.isArray(prevDocs.otherDocumentIds) ? prevDocs.otherDocumentIds : []).filter(
            (docId: string) => docId !== fileId
          ),
          ...(target.key === PROOF_OF_ID_KEY && !hasProofOfId ? { allDocsSignedByClient: false } : {}),
        },
        notes:
          (existing.notes || '') +
          `[${readableTs}] Client Portal Removal (myampcg.online): Removed uploaded document "${sanitizeFilename(target.filename || 'document')}" (${target.key || 'upload'}).\n`,
      };

      await persistUpdatedApplication(found.source, id, updatedRecord, found.appState);

      return res.json({
        success: true,
        application: summarizeApplicationForClient(updatedRecord),
      });
    } catch (err: any) {
      console.error('[Client Portal] Attachment delete error:', err);
      return res.status(500).json({ success: false, error: 'Failed to remove document.' });
    }
  }
);

// POST /api/public/client-portal/applications/:id/upload
router.post(
  '/client-portal/applications/:id/upload',
  requireClientPortalAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = cleanStr(req.params.id, 120);
      const email = req.portalClient!.email;
      const found = await findApplicationByIdForClient(id, email);
      if (!found) {
        return res.status(404).json({ success: false, error: 'Application not found.' });
      }
      if (!isRecordPortalEnabled(found.record)) {
        return res.status(403).json({ success: false, accessDisabled: true, error: ACCESS_DISABLED_MESSAGE });
      }

      const rawFilename = cleanStr(req.body?.filename, 180);
      const rawContent = typeof req.body?.content === 'string' ? req.body.content : '';
      const rawTitle = cleanStr(req.body?.title, 200);
      const checklistKey = cleanStr(req.body?.checklistKey, 80);
      const isProofOfId = checklistKey === PROOF_OF_ID_KEY;

      const dataUrlMatch = rawContent.match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
      if (!dataUrlMatch) {
        return res.status(400).json({
          success: false,
          error: 'Invalid file format. Please upload a valid PDF, PNG, JPEG, or WEBP document.',
        });
      }

      const mimeType = dataUrlMatch[1].toLowerCase();
      const base64Data = dataUrlMatch[2];
      if (!ALLOWED_UPLOAD_MIME_TYPES.has(mimeType)) {
        return res.status(400).json({
          success: false,
          error: 'Unsupported file type. Only PDF, PNG, JPEG, and WEBP files are accepted.',
        });
      }

      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
        return res.status(400).json({
          success: false,
          error: 'File must be between 1 byte and 10 MB.',
        });
      }

      if (!validateFileMagicBytes(buffer, mimeType)) {
        return res.status(400).json({
          success: false,
          error: 'File contents do not match the declared file type. Please upload an authentic PDF, PNG, JPEG, or WEBP file.',
        });
      }

      let idDocumentType: string | undefined;
      if (isProofOfId) {
        if (req.body?.consentAcknowledged !== true) {
          return res.status(400).json({
            success: false,
            error: 'Please check the privacy and security consent box before uploading your Proof of Identification.',
          });
        }
        const candidateType = cleanStr(req.body?.idDocumentType, 100);
        idDocumentType = ALLOWED_ID_DOC_TYPES.has(candidateType) ? candidateType : "Driver's License";
      }

      const existing = found.record;
      const prevAttachments = Array.isArray(existing.generatedAttachments) ? existing.generatedAttachments : [];
      const docId = `${isProofOfId ? 'id-upload' : 'client-upload'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const safeName = sanitizeFilename(rawFilename || (isProofOfId ? `Proof_Of_ID_${Date.now()}.pdf` : `Client_Upload_${Date.now()}.pdf`));
      const uploadDate = new Date().toLocaleDateString('en-US');
      const nowIso = new Date().toISOString();
      const sha256Checksum = computeSha256Hex(buffer).slice(0, 16);

      const newAttachment: any = isProofOfId
        ? {
            id: docId,
            order: prevAttachments.length + 1,
            key: PROOF_OF_ID_KEY,
            title: `Proof of Identification — ${idDocumentType}`,
            filename: safeName,
            mimeType,
            size: buffer.length,
            content: '',
            encryptedContent: encryptSensitiveBuffer(buffer),
            isSensitivePii: true,
            storageEncrypted: true,
            encryptionAlgorithm: 'aes-256-gcm',
            sha256Checksum,
            idDocumentType,
            consentAcknowledgedAt: nowIso,
            isCombinedPacket: false,
            uploadDate,
            uploadedByClient: true,
          }
        : {
            id: docId,
            order: prevAttachments.length + 1,
            key: checklistKey || `client_upload_${Date.now()}`,
            title: rawTitle || safeName,
            filename: safeName,
            mimeType,
            size: buffer.length,
            content: rawContent,
            sha256Checksum,
            isCombinedPacket: false,
            uploadDate,
            uploadedByClient: true,
          };

      // Replace prior Proof of Identification upload cleanly so no stale ID copies linger
      const baseAttachments = isProofOfId
        ? prevAttachments.filter((a: any) => a.key !== PROOF_OF_ID_KEY)
        : prevAttachments;
      const nextAttachments = [...baseAttachments, newAttachment];
      const hasProofOfId = nextAttachments.some((a: any) => a.key === PROOF_OF_ID_KEY);

      const prevDocs = existing.documents || {};
      const nextCustomDocs = { ...(prevDocs.customChecklistDocs || {}) };
      if (checklistKey) {
        nextCustomDocs[checklistKey] = {
          checked: true,
          fileId: docId,
          required: true,
          title: newAttachment.title,
        };
      }

      const nextDocs = {
        ...prevDocs,
        qualificationDocs: true,
        customChecklistDocs: nextCustomDocs,
        otherDocumentIds: [
          ...(Array.isArray(prevDocs.otherDocumentIds) ? prevDocs.otherDocumentIds : []).filter(
            (existingDocId: string) => !isProofOfId || !prevAttachments.some((a: any) => a.id === existingDocId && a.key === PROOF_OF_ID_KEY)
          ),
          docId,
        ],
        ...(checklistKey === 'tic_0059' ? { tic: true, ticId: docId } : {}),
        ...(checklistKey === 'consent_to_release' ? { consentToRelease: true, consentId: docId } : {}),
        ...(checklistKey === 'application_pdf' ? { app: true, applicationId: docId } : {}),
        ...(checklistKey === 'employment_verification' || checklistKey === 'self_employment_affidavit'
          ? { incomeId: docId }
          : {}),
      };

      const mappedChecklist = Array.isArray(existing.certificationChecklist)
        ? existing.certificationChecklist.map((item: any) =>
            checklistKey && item.key === checklistKey
              ? { ...item, included: true, status: 'Included', filename: safeName }
              : item
          )
        : existing.certificationChecklist;
      const nextChecklist = ensureServerPostSubmitChecklist(
        mappedChecklist,
        existing.documentSignatures,
        existing.clientFileNumber,
        hasProofOfId
      );

      const readableTs = new Date().toLocaleString();
      const updatedRecord = {
        ...existing,
        generatedAttachments: nextAttachments,
        documents: nextDocs,
        certificationChecklist: nextChecklist,
        notes:
          (existing.notes || '') +
          `[${readableTs}] Client Portal Upload (myampcg.online): ${existing.clientName || email} uploaded ${
            isProofOfId
              ? `encrypted Proof of Identification (${idDocumentType}, ref ${sha256Checksum})`
              : `"${safeName}" (${rawTitle || checklistKey || 'Supporting Document'})`
          }.\n`,
      };

      await persistUpdatedApplication(found.source, id, updatedRecord, found.appState);

      // Notify compliance helpdesk with metadata ONLY (never transmit ID images/files by email)
      const emailSubject = isProofOfId
        ? `Encrypted Proof of ID Uploaded (${existing.clientFileNumber || id})`
        : `Client Document Uploaded (${existing.clientFileNumber || id}) — ${safeName}`;
      const emailText = isProofOfId
        ? `Client ${existing.clientName || email} (${email}) uploaded an encrypted Proof of Identification (${idDocumentType}) for File # ${existing.clientFileNumber || id}. Integrity ref: ${sha256Checksum}. For security, no ID image or file is attached to this email.`
        : `Client ${existing.clientName || email} (${email}) uploaded "${safeName}" (${rawTitle || 'Supporting Document'}) via myampcg.online for File # ${existing.clientFileNumber || id}.`;
      const emailHtml = isProofOfId
        ? `
          <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #cbd5e1; border-radius: 10px; max-width: 580px;">
            <h2 style="margin-top: 0; color: #0f172a;">Proof of Identification Received (Encrypted)</h2>
            <p><strong>Applicant:</strong> ${escapeHtml(existing.clientName || 'Client')} (${escapeHtml(email)})</p>
            <p><strong>File #:</strong> <span style="font-family: monospace;">${escapeHtml(existing.clientFileNumber || id)}</span></p>
            <p><strong>Document Type:</strong> ${escapeHtml(idDocumentType || 'Government-Issued Photo ID')}</p>
            <p><strong>Sanitized Filename:</strong> ${escapeHtml(safeName)}</p>
            <p><strong>SHA-256 Checksum:</strong> <span style="font-family: monospace;">${escapeHtml(sha256Checksum)}</span></p>
            <p style="font-size: 12px; color: #065f46; background: #ecfdf5; border: 1px solid #a7f3d0; padding: 10px; border-radius: 6px;">For data security, this ID document is encrypted at rest (AES-256-GCM) and is never sent via email.</p>
          </div>
        `
        : `
          <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #cbd5e1; border-radius: 10px; max-width: 580px;">
            <h2 style="margin-top: 0; color: #0f172a;">New Document Uploaded via myAMPCG.online</h2>
            <p><strong>Applicant:</strong> ${escapeHtml(existing.clientName || 'Client')} (${escapeHtml(email)})</p>
            <p><strong>File #:</strong> <span style="font-family: monospace;">${escapeHtml(existing.clientFileNumber || id)}</span></p>
            <p><strong>Document:</strong> ${escapeHtml(rawTitle || safeName)} (${escapeHtml(safeName)})</p>
            <p style="font-size: 12px; color: #475569;">This document is now attached to the application in Staff Review &amp; Waitlist.</p>
          </div>
        `;

      sendMailViaConfiguredSmtp({
        from: `"myAMPCG Client Portal" <${DEFAULT_HELPDESK_EMAIL}>`,
        to: DEFAULT_HELPDESK_EMAIL,
        replyTo: DEFAULT_HELPDESK_EMAIL,
        subject: emailSubject,
        text: emailText,
        html: emailHtml,
      }).catch(() => {});

      return res.json({
        success: true,
        application: summarizeApplicationForClient(updatedRecord),
      });
    } catch (err: any) {
      console.error('[Client Portal] Upload error:', err);
      return res.status(500).json({ success: false, error: 'Failed to upload document.' });
    }
  }
);

// POST /api/public/client-portal/applications/:id/sign
router.post(
  '/client-portal/applications/:id/sign',
  requireClientPortalAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const id = cleanStr(req.params.id, 120);
      const email = req.portalClient!.email;
      const found = await findApplicationByIdForClient(id, email);
      if (!found) {
        return res.status(404).json({ success: false, error: 'Application not found.' });
      }
      if (!isRecordPortalEnabled(found.record)) {
        return res.status(403).json({ success: false, accessDisabled: true, error: ACCESS_DISABLED_MESSAGE });
      }

      const signatureDataUrl = typeof req.body?.signatureDataUrl === 'string' ? req.body.signatureDataUrl : '';
      if (
        !signatureDataUrl.startsWith('data:image/png;base64,') &&
        !signatureDataUrl.startsWith('data:image/jpeg;base64,')
      ) {
        return res.status(400).json({ success: false, error: 'A valid drawn e-signature image is required.' });
      }

      const existing = found.record;
      const todayStr = new Date().toISOString().split('T')[0];
      const readableTs = new Date().toLocaleString();
      const docKey = cleanStr(req.body?.docKey, 80);
      const signAllPending = req.body?.signAllPending !== false;
      const existingAttachments = Array.isArray(existing.generatedAttachments) ? existing.generatedAttachments : [];
      const hasProofOfId = existingAttachments.some((a: any) => a?.key === PROOF_OF_ID_KEY);
      const isPolicyDocKey = POST_SUBMIT_POLICY_DOCS.some((p) => p.key === docKey);

      if (docKey === PROOF_OF_ID_KEY) {
        return res.status(400).json({
          success: false,
          error: 'Proof of Identification requires an encrypted document upload instead of an electronic signature.',
        });
      }

      if (isPolicyDocKey && !hasProofOfId) {
        return res.status(400).json({
          success: false,
          error: 'Please upload your Proof of Identification document before reviewing and signing the Program House Rules and Policies.',
        });
      }

      const nextDocSigs: Record<string, string> = { ...(existing.documentSignatures || {}) };
      const nextDocDates: Record<string, string> = { ...(existing.documentSignatureDates || {}) };

      if (docKey) {
        nextDocSigs[docKey] = signatureDataUrl.slice(0, 500000);
        nextDocDates[docKey] = todayStr;
      }

      const nextChecklist = ensureServerPostSubmitChecklist(
        existing.certificationChecklist,
        nextDocSigs,
        existing.clientFileNumber,
        hasProofOfId
      );

      if (signAllPending) {
        for (const item of nextChecklist) {
          if (item?.requiresUpload || item?.key === PROOF_OF_ID_KEY || item?.key === 'all_docs_signed_by_client') {
            continue;
          }
          if (POST_SUBMIT_POLICY_DOCS.some((p) => p.key === item.key) && !hasProofOfId) {
            continue;
          }
          if (item?.included && !nextDocSigs[item.key]) {
            nextDocSigs[item.key] = signatureDataUrl.slice(0, 500000);
            nextDocDates[item.key] = todayStr;
          }
        }
      }

      const finalChecklist = ensureServerPostSubmitChecklist(
        nextChecklist,
        nextDocSigs,
        existing.clientFileNumber,
        hasProofOfId
      );

      // Accept optional full list of pre-existing/recompiled attachments if validated as PDF
      let nextAttachments = existingAttachments;
      if (Array.isArray(req.body?.recompiledAttachments) && req.body.recompiledAttachments.length > 0) {
        const compiledValid = req.body.recompiledAttachments
          .slice(0, 35)
          .filter((att: any) => typeof att?.content === 'string' && att.content.startsWith('data:application/pdf;base64,'))
          .map((att: any, idx: number) => ({
            id: cleanStr(att.id, 120) || `att-signed-${Date.now()}-${idx}`,
            order: Number(att.order) ?? idx,
            key: cleanStr(att.key, 80),
            title: cleanStr(att.title, 200),
            filename: sanitizeFilename(cleanStr(att.filename, 180) || `signed_${idx + 1}.pdf`),
            mimeType: 'application/pdf',
            size: Number(att.size) || Math.round((att.content.length * 3) / 4),
            content: String(att.content).slice(0, 8_000_000),
            isCombinedPacket: Boolean(att.isCombinedPacket),
            uploadDate: cleanStr(att.uploadDate, 40) || new Date().toLocaleDateString('en-US'),
            signatureDate: todayStr,
          }));

        if (compiledValid.length > 0) {
          const compiledKeys = new Set(compiledValid.map((c: any) => c.key));
          const preservedClientUploads = nextAttachments.filter(
            (a: any) =>
              a.uploadedByClient ||
              a.storageEncrypted ||
              a.isSensitivePii ||
              a.key === PROOF_OF_ID_KEY ||
              (a.key && String(a.key).startsWith('client_upload_') && !compiledKeys.has(a.key))
          );
          nextAttachments = [...compiledValid, ...preservedClientUploads];
        }
      }

      // Optional single signed attachment upsert (used when signing a post-submission policy doc directly)
      if (req.body?.upsertAttachment && typeof req.body.upsertAttachment === 'object') {
        const att = req.body.upsertAttachment;
        if (typeof att.content === 'string' && att.content.startsWith('data:application/pdf;base64,')) {
          const normalizedAtt = {
            id: cleanStr(att.id, 120) || `att-policy-${Date.now()}`,
            order: Number(att.order) ?? nextAttachments.length,
            key: cleanStr(att.key, 80),
            title: cleanStr(att.title, 200),
            filename: sanitizeFilename(cleanStr(att.filename, 180) || `signed_policy_${Date.now()}.pdf`),
            mimeType: 'application/pdf',
            size: Number(att.size) || Math.round((att.content.length * 3) / 4),
            content: String(att.content).slice(0, 8_000_000),
            isCombinedPacket: false,
            uploadDate: cleanStr(att.uploadDate, 40) || new Date().toLocaleDateString('en-US'),
            signatureDate: todayStr,
          };
          const filtered = nextAttachments.filter((a: any) => a.key !== normalizedAtt.key);
          nextAttachments = [...filtered, normalizedAtt];
        }
      }

      const includedSignableItems = finalChecklist.filter(
        (c: any) => c.included && c.key !== 'all_docs_signed_by_client' && !c.requiresUpload && c.key !== PROOF_OF_ID_KEY
      );
      const allSigned =
        hasProofOfId &&
        (includedSignableItems.length > 0
          ? includedSignableItems.every((c: any) => Boolean(nextDocSigs[c.key]))
          : true);

      const updatedRecord = {
        ...existing,
        signatureDataUrl: signatureDataUrl.slice(0, 500000),
        documentSignatures: nextDocSigs,
        documentSignatureDates: nextDocDates,
        certificationChecklist: finalChecklist,
        allFormsSigned: allSigned,
        needsClientSignature: !allSigned,
        generatedAttachments: nextAttachments,
        documents: {
          ...(existing.documents || {}),
          allDocsSignedByClient: allSigned,
        },
        ticData: existing.ticData
          ? {
              ...existing.ticData,
              tenantSignatureUrl: signatureDataUrl.slice(0, 500000),
              tenantSignatureDates: [todayStr],
              certificationChecklist: finalChecklist,
              documentSignatures: nextDocSigs,
              documentSignatureDates: nextDocDates,
              needsClientSignature: !allSigned,
            }
          : existing.ticData,
        notes:
          (existing.notes || '') +
          `[${readableTs}] Client E-Signature Completed (myampcg.online): ${existing.clientName || email} signed ${docKey || 'all required certification documents'}.\n`,
      };

      await persistUpdatedApplication(found.source, id, updatedRecord, found.appState);

      sendMailViaConfiguredSmtp({
        from: `"myAMPCG Client Portal" <${DEFAULT_HELPDESK_EMAIL}>`,
        to: email,
        bcc: DEFAULT_HELPDESK_EMAIL,
        replyTo: DEFAULT_HELPDESK_EMAIL,
        subject: `E-Signature Recorded (${existing.clientFileNumber || id}) — myAMPCG.online`,
        text: `Thank you ${existing.clientName || ''}. Your electronic signature for File # ${existing.clientFileNumber || id} has been recorded and attached to your compliance packet.`,
        html: `
          <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #cbd5e1; border-radius: 10px; max-width: 580px;">
            <h2 style="margin-top: 0; color: #0f172a;">Electronic Signature Confirmed</h2>
            <p>Your e-signature on <strong>${escapeHtml(docKey || 'Application & Certification Packet')}</strong> for File # <strong style="font-family: monospace;">${escapeHtml(existing.clientFileNumber || id)}</strong> has been securely recorded.</p>
            <p style="font-size: 12px; color: #475569;">Need help? Visit <a href="https://helpdesk.myampcg.online">helpdesk.myampcg.online</a> or email ${escapeHtml(DEFAULT_HELPDESK_EMAIL)}.</p>
          </div>
        `,
      }).catch(() => {});

      return res.json({
        success: true,
        application: summarizeApplicationForClient(updatedRecord),
      });
    } catch (err: any) {
      console.error('[Client Portal] Sign error:', err);
      return res.status(500).json({ success: false, error: 'Failed to save signature.' });
    }
  }
);

// POST /api/public/helpdesk/inquiries
// Submit a client inquiry from helpdesk.myampcg.online or myampcg.online
router.post('/helpdesk/inquiries', async (req: AuthedRequest, res: Response) => {
  try {
    const authPayload = verifyPortalToken(req);
    const name = cleanStr(req.body?.name, 160);
    const bodyEmail = cleanStr(req.body?.email, 200).toLowerCase();
    const email = authPayload ? authPayload.email : bodyEmail;
    const fileNumber = cleanStr(req.body?.fileNumber, 40).toUpperCase();
    const subject = cleanStr(req.body?.subject, 200);
    const message = cleanStr(req.body?.message, 4000);
    const allowedCategories = ['Billing', 'General', 'IT', 'Agent Support', 'Client Support', 'HR'];
    const category = allowedCategories.includes(req.body?.category) ? req.body.category : 'Client Support';
    const allowedPriorities = ['Low', 'Medium', 'High', 'Urgent'];
    const priority = allowedPriorities.includes(req.body?.priority) ? req.body.priority : 'Medium';
    const source = req.body?.source === 'myampcg.online' ? 'myampcg.online' : 'helpdesk.myampcg.online';

    if (!name || !email || !isValidEmail(email) || !subject || !message) {
      return res.status(400).json({
        success: false,
        error: 'Name, valid email address, subject, and inquiry message are required.',
      });
    }

    let attachment: any = undefined;
    if (req.body?.attachment && typeof req.body.attachment === 'object') {
      const attContent = typeof req.body.attachment.content === 'string' ? req.body.attachment.content : '';
      const attMatch = attContent.match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
      if (attMatch && ALLOWED_UPLOAD_MIME_TYPES.has(attMatch[1].toLowerCase())) {
        const buf = Buffer.from(attMatch[2], 'base64');
        if (buf.length > 0 && buf.length <= MAX_UPLOAD_BYTES) {
          attachment = {
            name: sanitizeFilename(cleanStr(req.body.attachment.name, 140) || 'inquiry_attachment.pdf'),
            mimeType: attMatch[1].toLowerCase(),
            size: buf.length,
            content: attContent,
          };
        }
      }
    }

    const now = new Date().toISOString();
    const inquiryNumber = `INQ-${Math.floor(100000 + Math.random() * 900000)}`;
    const inquiryId = `HD-EXT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const inquiryRecord = {
      id: inquiryId,
      inquiryNumber,
      name,
      email,
      ...(fileNumber ? { fileNumber } : {}),
      category,
      priority,
      subject,
      message,
      status: 'Open',
      source,
      submittedAt: now,
      lastUpdatedAt: now,
      ...(attachment ? { attachment } : {}),
      updates: [
        {
          author: name,
          role: 'client',
          message,
          timestamp: now,
        },
      ],
    };

    await setDoc(INQUIRIES_COLLECTION, inquiryId, inquiryRecord);

    // Send confirmation email to client + notice to helpdesk@myampcg.online
    sendMailViaConfiguredSmtp({
      from: `"myAMPCG Helpdesk" <${DEFAULT_HELPDESK_EMAIL}>`,
      to: email,
      bcc: DEFAULT_HELPDESK_EMAIL,
      replyTo: DEFAULT_HELPDESK_EMAIL,
      subject: `[${inquiryNumber}] Inquiry Received: ${subject}`,
      text: `Hello ${name},\n\nWe received your support inquiry (${inquiryNumber}) via ${source}.\n${fileNumber ? `File #: ${fileNumber}\n` : ''}Category: ${category} | Priority: ${priority}\n\nMessage:\n${message}\n\nOur support desk (${DEFAULT_HELPDESK_EMAIL}) will respond shortly.`,
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #cbd5e1; border-radius: 10px; max-width: 600px;">
          <h2 style="margin-top: 0; color: #0f172a;">Support Inquiry Received — ${escapeHtml(inquiryNumber)}</h2>
          <p>Hello <strong>${escapeHtml(name)}</strong>,</p>
          <p>Thank you for contacting <strong>helpdesk.myampcg.online</strong>. Your inquiry has been logged for our Client Support &amp; Subsidy Compliance team.</p>
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin: 14px 0;">
            <p style="margin: 4px 0;"><strong>Inquiry Reference:</strong> <span style="font-family: monospace;">${escapeHtml(inquiryNumber)}</span></p>
            ${fileNumber ? `<p style="margin: 4px 0;"><strong>File #:</strong> <span style="font-family: monospace;">${escapeHtml(fileNumber)}</span></p>` : ''}
            <p style="margin: 4px 0;"><strong>Category:</strong> ${escapeHtml(category)} &bull; <strong>Priority:</strong> ${escapeHtml(priority)}</p>
            <p style="margin: 4px 0;"><strong>Subject:</strong> ${escapeHtml(subject)}</p>
          </div>
          <p style="white-space: pre-wrap; font-size: 13px; color: #334155;">${escapeHtml(message)}</p>
          <p style="font-size: 12px; color: #475569; border-top: 1px solid #e2e8f0; padding-top: 12px;">You can track status anytime at <a href="https://helpdesk.myampcg.online">helpdesk.myampcg.online</a> or reply to <a href="mailto:${escapeHtml(DEFAULT_HELPDESK_EMAIL)}">${escapeHtml(DEFAULT_HELPDESK_EMAIL)}</a>.</p>
        </div>
      `,
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      inquiry: inquiryRecord,
    });
  } catch (err: any) {
    console.error('[Client Helpdesk] Submit inquiry error:', err);
    return res.status(500).json({ success: false, error: 'Failed to submit inquiry.' });
  }
});

// GET /api/public/helpdesk/inquiries
// Authenticated client gets all own inquiries, OR guest provides exact email + inquiryNumber
router.get('/helpdesk/inquiries', async (req: Request, res: Response) => {
  try {
    const authPayload = verifyPortalToken(req);
    const allInquiries = (await getDocs(INQUIRIES_COLLECTION)) || [];
    const rows = Array.isArray(allInquiries) ? allInquiries : [];

    if (authPayload) {
      const own = rows
        .filter((inq: any) => String(inq?.email || '').trim().toLowerCase() === authPayload.email)
        .sort((a: any, b: any) => new Date(b.lastUpdatedAt || b.submittedAt || 0).getTime() - new Date(a.lastUpdatedAt || a.submittedAt || 0).getTime());
      return res.json({ success: true, inquiries: own });
    }

    const email = cleanStr(req.query.email, 200).toLowerCase();
    const inquiryNumber = cleanStr(req.query.inquiryNumber, 40).toUpperCase();

    if (!email || !isValidEmail(email) || !inquiryNumber) {
      return res.status(400).json({
        success: false,
        error: 'Provide both your email address and Inquiry Reference # (e.g. INQ-123456) to look up an inquiry.',
      });
    }

    const matched = rows.filter(
      (inq: any) =>
        String(inq?.email || '').trim().toLowerCase() === email &&
        (String(inq?.inquiryNumber || '').trim().toUpperCase() === inquiryNumber ||
          String(inq?.id || '').trim().toUpperCase() === inquiryNumber)
    );

    if (matched.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No inquiry found matching that email and Inquiry Reference #.',
      });
    }

    return res.json({ success: true, inquiries: matched });
  } catch (err: any) {
    console.error('[Client Helpdesk] Fetch inquiries error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load inquiries.' });
  }
});

// GET /api/public/helpdesk/staff-inquiries
// Staff HelpdeskAdmin fetches external client inquiries
router.get('/helpdesk/staff-inquiries', async (_req: Request, res: Response) => {
  try {
    const allInquiries = (await getDocs(INQUIRIES_COLLECTION)) || [];
    const sorted = (Array.isArray(allInquiries) ? allInquiries : []).sort(
      (a: any, b: any) => new Date(b.lastUpdatedAt || b.submittedAt || 0).getTime() - new Date(a.lastUpdatedAt || a.submittedAt || 0).getTime()
    );
    return res.json({ success: true, inquiries: sorted });
  } catch (err: any) {
    console.error('[Client Helpdesk] Staff inquiries fetch error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load client inquiries.' });
  }
});

// POST /api/public/helpdesk/inquiries/:id/reply
// Staff HelpdeskAdmin updates status/priority/category and/or replies to a client inquiry
router.post('/helpdesk/inquiries/:id/reply', async (req: Request, res: Response) => {
  try {
    const id = cleanStr(req.params.id, 120);
    if (!id) {
      return res.status(400).json({ success: false, error: 'Inquiry ID is required.' });
    }
    const existing = await getDoc(INQUIRIES_COLLECTION, id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Inquiry not found.' });
    }

    const now = new Date().toISOString();
    const replyMessage = cleanStr(req.body?.replyMessage, 4000);
    const staffName = cleanStr(req.body?.staffName, 120) || 'Support Staff';
    const nextStatus = ['Open', 'In Progress', 'Resolved', 'Closed'].includes(req.body?.status)
      ? req.body.status
      : existing.status;
    const nextPriority = ['Low', 'Medium', 'High', 'Urgent'].includes(req.body?.priority)
      ? req.body.priority
      : existing.priority;
    const nextCategory = ['Billing', 'General', 'IT', 'Agent Support', 'Client Support', 'HR'].includes(req.body?.category)
      ? req.body.category
      : existing.category;

    const updates = Array.isArray(existing.updates) ? [...existing.updates] : [];
    if (replyMessage) {
      updates.push({
        author: staffName,
        role: 'staff',
        message: replyMessage,
        timestamp: now,
      });
    }

    const updated = {
      ...existing,
      status: nextStatus,
      priority: nextPriority,
      category: nextCategory,
      lastUpdatedAt: now,
      updates,
    };

    await setDoc(INQUIRIES_COLLECTION, id, updated);

    if (replyMessage && isValidEmail(String(existing.email || ''))) {
      sendMailViaConfiguredSmtp({
        from: `"myAMPCG Helpdesk" <${DEFAULT_HELPDESK_EMAIL}>`,
        to: existing.email,
        bcc: DEFAULT_HELPDESK_EMAIL,
        replyTo: DEFAULT_HELPDESK_EMAIL,
        subject: `Re: [${existing.inquiryNumber || id}] ${existing.subject}`,
        text: `Hello ${existing.name || 'Applicant'},\n\nSupport Staff (${staffName}) replied to your inquiry (${existing.inquiryNumber || id}):\n\n${replyMessage}\n\nStatus: ${nextStatus}\nPortal: https://helpdesk.myampcg.online`,
        html: `
          <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #cbd5e1; border-radius: 10px; max-width: 600px;">
            <h2 style="margin-top: 0; color: #0f172a;">Update on Support Inquiry ${escapeHtml(existing.inquiryNumber || id)}</h2>
            <p><strong>Status:</strong> ${escapeHtml(nextStatus)}</p>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin: 14px 0; white-space: pre-wrap;">${escapeHtml(replyMessage)}</div>
            <p style="font-size: 12px; color: #475569;">Signed, ${escapeHtml(staffName)} &bull; <a href="https://helpdesk.myampcg.online">helpdesk.myampcg.online</a></p>
          </div>
        `,
      }).catch(() => {});
    }

    return res.json({ success: true, inquiry: updated });
  } catch (err: any) {
    console.error('[Client Helpdesk] Reply error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save inquiry reply.' });
  }
});

function applyClientEmailToRecord(record: any, nextEmail: string) {
  const clean = nextEmail.trim().toLowerCase();
  const nextTic = record?.ticData
    ? {
        ...record.ticData,
        email: clean,
        householdMembers: Array.isArray(record.ticData.householdMembers)
          ? record.ticData.householdMembers.map((m: any, idx: number) =>
              idx === 0 ? { ...m, email: clean } : m
            )
          : record.ticData.householdMembers,
        submitterInfo: record.ticData.submitterInfo
          ? { ...record.ticData.submitterInfo, submitterEmail: clean }
          : record.ticData.submitterInfo,
      }
    : record?.ticData;

  return {
    ...record,
    email: clean,
    submitterInfo: record?.submitterInfo
      ? { ...record.submitterInfo, submitterEmail: clean }
      : record?.submitterInfo,
    ...(nextTic ? { ticData: nextTic } : {}),
  };
}

// GET /api/public/client-portal/staff-access/:profileId
// Staff Client Profiles CMS reads current portal access state synced across public_applications & app_state
router.get('/client-portal/staff-access/:profileId', async (req: Request, res: Response) => {
  try {
    const profileId = cleanStr(req.params.profileId, 120);
    if (!profileId) {
      return res.status(400).json({ success: false, error: 'Profile ID is required.' });
    }
    const pubDoc = await getDoc(PUBLIC_APPS_COLLECTION, profileId);
    const appState = await getDoc('system', 'app_state');
    const profiles = Array.isArray(appState?.clientProgramProfiles) ? appState.clientProgramProfiles : [];
    const stateProfile = profiles.find((p: any) => p?.id === profileId);

    const record = pubDoc || stateProfile;
    if (!record) {
      return res.status(404).json({ success: false, error: 'Client profile not found.' });
    }

    return res.json({
      success: true,
      access: {
        email: record.email || '',
        portalAccessEnabled: record.portalAccessEnabled !== false,
        portalPasswordSet: Boolean(record.portalPasswordHash || record.portalPasswordSet),
        portalLastLoginAt: record.portalLastLoginAt || null,
      },
    });
  } catch (err: any) {
    console.error('[Client Portal Staff] Get access error:', err);
    return res.status(500).json({ success: false, error: 'Failed to inspect client portal access.' });
  }
});

// POST /api/public/client-portal/manage-access
// Staff Client Profiles CMS: update client email, toggle portalAccessEnabled, set/reset password, and optionally email portal instructions
router.post('/client-portal/manage-access', async (req: Request, res: Response) => {
  try {
    const profileId = cleanStr(req.body?.profileId, 120);
    if (!profileId) {
      return res.status(400).json({ success: false, error: 'Profile ID is required.' });
    }

    const requestedEmail =
      typeof req.body?.email === 'string' ? cleanStr(req.body.email, 200).toLowerCase() : undefined;
    if (requestedEmail !== undefined && requestedEmail !== '' && !isValidEmail(requestedEmail)) {
      return res.status(400).json({ success: false, error: 'Please provide a valid client email address.' });
    }

    const hasAccessToggle = typeof req.body?.portalAccessEnabled === 'boolean';
    const nextPortalAccessEnabled = hasAccessToggle ? Boolean(req.body.portalAccessEnabled) : undefined;
    const tempPassword =
      typeof req.body?.temporaryPassword === 'string' ? req.body.temporaryPassword.trim() : '';
    const clearPassword = Boolean(req.body?.clearPassword);
    const sendAccessEmail = Boolean(req.body?.sendAccessEmail);
    const staffName = cleanStr(req.body?.staffName, 120) || 'Compliance Staff';
    const safeOrigin = sanitizeSafeOrigin(req.body?.appOrigin);

    if (tempPassword && (tempPassword.length < 6 || tempPassword.length > 128)) {
      return res.status(400).json({
        success: false,
        error: 'Temporary portal password must be between 6 and 128 characters.',
      });
    }

    const pubDoc = await getDoc(PUBLIC_APPS_COLLECTION, profileId);
    const appState = (await getDoc('system', 'app_state')) || {};
    const stateProfiles = Array.isArray(appState.clientProgramProfiles) ? appState.clientProgramProfiles : [];
    const stateIdx = stateProfiles.findIndex((p: any) => p?.id === profileId);
    const fallbackSnapshot = req.body?.profileSnapshot && req.body.profileSnapshot.id === profileId
      ? req.body.profileSnapshot
      : null;

    if (!pubDoc && stateIdx === -1 && !fallbackSnapshot) {
      return res.status(404).json({ success: false, error: 'Client profile not found on server.' });
    }

    const stamp = new Date().toLocaleString();
    const auditActions: string[] = [];
    if (requestedEmail) auditActions.push(`email updated to ${requestedEmail}`);
    if (hasAccessToggle) auditActions.push(`portal access ${nextPortalAccessEnabled ? 'enabled' : 'disabled'}`);
    if (tempPassword) auditActions.push('portal password set by staff');
    if (clearPassword) auditActions.push('portal password cleared for client activation');
    if (sendAccessEmail) auditActions.push('portal access notice emailed to client');

    const auditNote = auditActions.length
      ? `[${stamp}] ${staffName} (Client Profiles CMS): ${auditActions.join('; ')}.\n`
      : '';

    const mutateRecord = (base: any) => {
      let next = { ...base };
      if (requestedEmail !== undefined && requestedEmail !== '') {
        next = applyClientEmailToRecord(next, requestedEmail);
      }
      if (nextPortalAccessEnabled !== undefined) {
        next.portalAccessEnabled = nextPortalAccessEnabled;
      }
      if (clearPassword) {
        delete next.portalPasswordHash;
        next.portalPasswordSet = false;
      } else if (tempPassword) {
        next.portalPasswordHash = hashPortalPassword(tempPassword);
        next.portalPasswordSet = true;
      }
      if (auditNote) {
        next.notes = `${next.notes || ''}${auditNote}`;
      }
      return next;
    };

    let updatedSummarySource: any = null;

    if (pubDoc) {
      const updatedPub = mutateRecord(pubDoc);
      await setDoc(PUBLIC_APPS_COLLECTION, profileId, updatedPub);
      updatedSummarySource = updatedPub;
    }

    if (stateIdx > -1) {
      const updatedStateProf = mutateRecord(stateProfiles[stateIdx]);
      const nextProfiles = [...stateProfiles];
      nextProfiles[stateIdx] = updatedStateProf;
      await setDoc('system', 'app_state', {
        ...appState,
        clientProgramProfiles: nextProfiles,
      });
      updatedSummarySource = updatedSummarySource || updatedStateProf;
    } else if (!pubDoc && fallbackSnapshot) {
      // Persist into public_applications cleanly if the profile only existed in React memory
      const updatedSnap = mutateRecord(fallbackSnapshot);
      await setDoc(PUBLIC_APPS_COLLECTION, profileId, updatedSnap);
      updatedSummarySource = updatedSnap;
    }

    const effectiveEmail = cleanStr(requestedEmail || updatedSummarySource?.email, 200).toLowerCase();
    const effectiveFileNo = cleanStr(updatedSummarySource?.clientFileNumber || profileId, 40);
    const effectiveName = cleanStr(updatedSummarySource?.clientName || 'Applicant', 160);
    const portalLink = `${safeOrigin}/?portal=client${effectiveEmail ? `&email=${encodeURIComponent(effectiveEmail)}` : ''}${effectiveFileNo ? `&fileNumber=${encodeURIComponent(effectiveFileNo)}` : ''}`;
    const helpdeskLink = `${safeOrigin}/?portal=helpdesk${effectiveEmail ? `&email=${encodeURIComponent(effectiveEmail)}` : ''}${effectiveFileNo ? `&fileNumber=${encodeURIComponent(effectiveFileNo)}` : ''}`;

    let emailSent = false;
    let emailError: string | undefined;

    if (sendAccessEmail) {
      if (!effectiveEmail || !isValidEmail(effectiveEmail)) {
        return res.status(400).json({
          success: false,
          error: 'Save a valid client email address before emailing portal access.',
        });
      }
      if (updatedSummarySource?.portalAccessEnabled === false) {
        return res.status(400).json({
          success: false,
          error: 'Enable client portal access before sending an access invitation email.',
        });
      }

      const credentialLine = tempPassword
        ? `Temporary Portal Password: ${tempPassword}`
        : updatedSummarySource?.portalPasswordSet
        ? 'Use your existing portal password (or click "Reset Password" at portal.myampcg.online).'
        : 'Click "Activate Account with File #" and enter your Email, Confirmation File #, and Last Name to create your password.';

      const credentialHtml = tempPassword
        ? `<p style="margin: 4px 0;"><strong>Temporary Password:</strong> <span style="font-family: monospace; background: #e2e8f0; padding: 2px 6px; border-radius: 4px;">${escapeHtml(tempPassword)}</span></p>`
        : `<p style="margin: 4px 0; font-size: 13px;">${escapeHtml(credentialLine)}</p>`;

      try {
        const mailRes = await sendMailViaConfiguredSmtp({
          from: `"myAMPCG Client Portal" <${DEFAULT_HELPDESK_EMAIL}>`,
          to: effectiveEmail,
          bcc: DEFAULT_HELPDESK_EMAIL,
          replyTo: DEFAULT_HELPDESK_EMAIL,
          subject: `Your Client Portal Access (${effectiveFileNo}) — portal.myampcg.online`,
          text: `Hello ${effectiveName},\n\nYour AMPCG Client Self-Service Portal account is ready.\n\nConfirmation File #: ${effectiveFileNo}\nApplicant Email: ${effectiveEmail}\n${credentialLine}\n\nOpen Client Portal (portal.myampcg.online): ${portalLink}\nSupport Helpdesk (helpdesk.myampcg.online): ${helpdeskLink}\n\nFrom portal.myampcg.online you can apply, review your application, check live status, upload documents, and electronically sign required forms.\n\nFor assistance, reply to ${DEFAULT_HELPDESK_EMAIL}.`,
          html: `
            <div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #1e293b; max-width: 620px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
              <div style="background-color: #0f172a; color: #ffffff; padding: 22px 24px;">
                <h1 style="margin: 0; font-size: 19px;">Client Self-Service Portal Access</h1>
                <p style="margin: 4px 0 0 0; font-size: 12px; color: #94a3b8;">portal.myampcg.online &bull; helpdesk.myampcg.online</p>
              </div>
              <div style="padding: 24px;">
                <p style="margin-top: 0;">Hello <strong>${escapeHtml(effectiveName)}</strong>,</p>
                <p>You can now sign in to review your housing application, check live compliance status, upload supporting files, e-sign forms, and message support.</p>
                <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; margin: 16px 0;">
                  <p style="margin: 4px 0;"><strong>Client Email:</strong> ${escapeHtml(effectiveEmail)}</p>
                  <p style="margin: 4px 0;"><strong>Confirmation File #:</strong> <span style="font-family: monospace;">${escapeHtml(effectiveFileNo)}</span></p>
                  ${credentialHtml}
                </div>
                <div style="margin: 20px 0;">
                  <a href="${escapeHtml(portalLink)}" style="display: inline-block; background-color: #0369a1; color: #ffffff; font-weight: bold; text-decoration: none; padding: 11px 20px; border-radius: 8px; margin-right: 10px;">Open portal.myampcg.online</a>
                  <a href="${escapeHtml(helpdeskLink)}" style="display: inline-block; background-color: #0f766e; color: #ffffff; font-weight: bold; text-decoration: none; padding: 11px 18px; border-radius: 8px;">Support Helpdesk</a>
                </div>
                <p style="font-size: 12px; color: #475569; border-top: 1px solid #e2e8f0; padding-top: 12px;">Need help? Visit <a href="${escapeHtml(helpdeskLink)}">helpdesk.myampcg.online</a> or email <a href="mailto:${escapeHtml(DEFAULT_HELPDESK_EMAIL)}">${escapeHtml(DEFAULT_HELPDESK_EMAIL)}</a>.</p>
              </div>
            </div>
          `,
        });
        emailSent = Boolean(mailRes.sentViaSmtp);
        if (!emailSent) {
          emailError = mailRes.error || 'SMTP did not deliver the access email.';
        }
      } catch (mailErr: any) {
        emailError = mailErr?.message || 'Failed to dispatch access email.';
      }
    }

    return res.json({
      success: true,
      application: summarizeApplicationForClient(updatedSummarySource),
      access: {
        email: updatedSummarySource?.email || '',
        portalAccessEnabled: updatedSummarySource?.portalAccessEnabled !== false,
        portalPasswordSet: Boolean(updatedSummarySource?.portalPasswordHash || updatedSummarySource?.portalPasswordSet),
        portalLastLoginAt: updatedSummarySource?.portalLastLoginAt || null,
      },
      emailSent,
      ...(emailError ? { emailError } : {}),
      portalLink,
      helpdeskLink,
    });
  } catch (err: any) {
    console.error('[Client Portal Staff] Manage access error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update client portal access.' });
  }
});

// --- CLIENT PORTAL INVITE HELPER & STAFF ENDPOINT ---

async function dispatchClientPortalInvite(params: {
  email: string;
  clientName?: string;
  fileNumber?: string;
  customMessage?: string;
  includeApplicationLink?: boolean;
  appOrigin?: string;
  invitedBy?: string;
}) {
  const effectiveEmail = cleanStr(params.email, 200).toLowerCase();
  if (!effectiveEmail || !isValidEmail(effectiveEmail)) {
    return { status: 400, payload: { success: false, error: 'Please provide a valid recipient email address.' } };
  }
  const effectiveName = cleanStr(params.clientName, 160) || 'Applicant';
  const effectiveFileNo = cleanStr(params.fileNumber, 40).toUpperCase();
  const customMessage = cleanStr(params.customMessage, 1200);
  const invitedBy = cleanStr(params.invitedBy, 120) || 'AMPCG Staff';
  const includeApplicationLink = params.includeApplicationLink !== false;
  const safeOrigin = sanitizeSafeOrigin(params.appOrigin);

  const portalQuery = `?portal=client&email=${encodeURIComponent(effectiveEmail)}${
    effectiveFileNo ? `&fileNumber=${encodeURIComponent(effectiveFileNo)}` : ''
  }`;
  const portalLink = `${safeOrigin}/${portalQuery}`;
  const applyLink = `${safeOrigin}/?apply=0059`;
  const helpdeskLink = `${safeOrigin}/?portal=helpdesk&email=${encodeURIComponent(effectiveEmail)}${
    effectiveFileNo ? `&fileNumber=${encodeURIComponent(effectiveFileNo)}` : ''
  }`;

  const inviteId = `inv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const sentAt = new Date().toISOString();

  const textLines = [
    `Hello ${effectiveName},`,
    '',
    `You have been invited to access the AMPCG Client Self-Service & Compliance Portal (${safeOrigin}).`,
    ...(customMessage ? ['', customMessage] : []),
    '',
    ...(effectiveFileNo ? [`Confirmation File #: ${effectiveFileNo}`] : []),
    `Client Email: ${effectiveEmail}`,
    '',
    `Open Client Portal: ${portalLink}`,
    ...(includeApplicationLink ? [`Start or Complete Program Application: ${applyLink}`] : []),
    `Compliance Helpdesk: ${helpdeskLink}`,
    '',
    'Inside the portal you can track live review status, upload encrypted Proof of Identification and supporting documents, electronically sign required policies, and message our support desk.',
    '',
    `Questions? Reply to ${DEFAULT_HELPDESK_EMAIL}.`,
    `Sent by ${invitedBy}`,
  ];

  let emailSent = false;
  let emailError: string | undefined;

  try {
    const mailRes = await sendMailViaConfiguredSmtp({
      from: `"myAMPCG Client Portal" <${DEFAULT_HELPDESK_EMAIL}>`,
      to: effectiveEmail,
      bcc: DEFAULT_HELPDESK_EMAIL,
      replyTo: DEFAULT_HELPDESK_EMAIL,
      subject: effectiveFileNo
        ? `Invitation: Access Your Client Portal (${effectiveFileNo}) — portal.myampcg.online`
        : 'Invitation: Access the AMPCG Client Portal — portal.myampcg.online',
      text: textLines.join('\n'),
      html: `
        <div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #1e293b; max-width: 620px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
          <div style="background-color: #0B1526; color: #ffffff; padding: 22px 24px;">
            <h1 style="margin: 0; font-size: 19px;">You're Invited to myAMPCG Client Portal</h1>
            <p style="margin: 4px 0 0 0; font-size: 12px; color: #93c5fd;">portal.myampcg.online &bull; helpdesk.myampcg.online</p>
          </div>
          <div style="padding: 24px;">
            <p style="margin-top: 0;">Hello <strong>${escapeHtml(effectiveName)}</strong>,</p>
            <p>You have been invited to access your secure client self-service portal to manage your housing application, upload required documents, and electronically sign required forms.</p>
            ${
              customMessage
                ? `<div style="background-color: #f1f5f9; border-left: 4px solid #1d4ed8; padding: 12px 14px; margin: 14px 0; white-space: pre-wrap;">${escapeHtml(customMessage)}</div>`
                : ''
            }
            <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
              <p style="margin: 4px 0;"><strong>Client Email:</strong> ${escapeHtml(effectiveEmail)}</p>
              ${
                effectiveFileNo
                  ? `<p style="margin: 4px 0;"><strong>Confirmation File #:</strong> <span style="font-family: monospace;">${escapeHtml(effectiveFileNo)}</span></p>`
                  : ''
              }
            </div>
            <div style="margin: 20px 0;">
              <a href="${escapeHtml(portalLink)}" style="display: inline-block; background-color: #1d4ed8; color: #ffffff; font-weight: bold; text-decoration: none; padding: 11px 20px; border-radius: 8px; margin: 0 8px 8px 0;">Open Client Portal</a>
              ${
                includeApplicationLink
                  ? `<a href="${escapeHtml(applyLink)}" style="display: inline-block; background-color: #0B1526; color: #ffffff; font-weight: bold; text-decoration: none; padding: 11px 18px; border-radius: 8px; margin: 0 8px 8px 0;">Program Application</a>`
                  : ''
              }
            </div>
            <p style="font-size: 12px; color: #475569; word-break: break-all;">Direct Client Portal Link: <a href="${escapeHtml(portalLink)}">${escapeHtml(portalLink)}</a></p>
            <p style="font-size: 12px; color: #475569; border-top: 1px solid #e2e8f0; padding-top: 12px;">Need assistance? Visit <a href="${escapeHtml(helpdeskLink)}">helpdesk.myampcg.online</a> or reply to <a href="mailto:${escapeHtml(DEFAULT_HELPDESK_EMAIL)}">${escapeHtml(DEFAULT_HELPDESK_EMAIL)}</a>.</p>
          </div>
        </div>
      `,
    });
    emailSent = Boolean(mailRes.sentViaSmtp);
    if (!emailSent) {
      emailError = mailRes.error || 'SMTP relay is not currently configured; copy the invite link or use Compose Email.';
    }
  } catch (err: any) {
    emailError = err?.message || 'Unable to send invite email right now.';
  }

  const inviteRecord = {
    id: inviteId,
    email: effectiveEmail,
    clientName: effectiveName,
    fileNumber: effectiveFileNo || null,
    includeApplicationLink,
    invitedBy,
    portalLink,
    applyLink: includeApplicationLink ? applyLink : null,
    helpdeskLink,
    emailSent,
    emailError: emailError || null,
    sentAt,
  };

  try {
    await setDoc(PORTAL_INVITES_COLLECTION, inviteId, inviteRecord);
  } catch (logErr) {
    console.warn('[Client Portal] Could not persist invite audit log:', logErr);
  }

  return {
    status: 200,
    payload: {
      success: true,
      invite: inviteRecord,
      emailSent,
      ...(emailError ? { emailError } : {}),
      portalLink,
      applyLink,
      helpdeskLink,
    },
  };
}

// POST /api/public/client-portal/send-invite (used by Client Forms Manager)
router.post('/client-portal/send-invite', async (req: Request, res: Response) => {
  try {
    const result = await dispatchClientPortalInvite({
      email: req.body?.email,
      clientName: req.body?.clientName,
      fileNumber: req.body?.fileNumber,
      customMessage: req.body?.customMessage,
      includeApplicationLink: req.body?.includeApplicationLink,
      appOrigin: req.body?.appOrigin,
      invitedBy: req.body?.invitedBy,
    });
    return res.status(result.status).json(result.payload);
  } catch (err: any) {
    console.error('[Client Portal] Send invite error:', err);
    return res.status(500).json({ success: false, error: 'Failed to send client portal invite.' });
  }
});

// --- CLIENT PORTAL ADMIN AUTHENTICATION & CONSOLE ---

interface AuthedAdminRequest extends Request {
  portalAdmin?: PortalTokenPayload;
}

function requireClientPortalAdmin(req: AuthedAdminRequest, res: Response, next: NextFunction) {
  const payload = verifyPortalAdminToken(req);
  if (!payload) {
    return res.status(401).json({
      success: false,
      error: 'Admin authentication required. Please sign in with your Client Portal Admin account.',
    });
  }
  req.portalAdmin = payload;
  next();
}

function safeTimingEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function getPortalAdminConfig() {
  const envPassword = (process.env.CLIENT_PORTAL_ADMIN_PASSWORD || '').trim();
  const envEmail = (process.env.CLIENT_PORTAL_ADMIN_EMAIL || '').trim().toLowerCase();
  const saved = await getDoc('system', PORTAL_ADMIN_SYSTEM_DOC);
  return {
    envOverride: Boolean(envPassword),
    envPassword,
    envEmail,
    saved: saved && typeof saved === 'object' ? saved : null,
  };
}

// GET /api/public/client-portal/admin/status
router.get('/client-portal/admin/status', async (_req: Request, res: Response) => {
  try {
    const cfg = await getPortalAdminConfig();
    const configured = cfg.envOverride || Boolean(cfg.saved?.passwordHash);
    const adminEmailHint = cfg.envOverride
      ? cfg.envEmail || ''
      : typeof cfg.saved?.adminEmail === 'string'
      ? cfg.saved.adminEmail
      : '';
    return res.json({
      success: true,
      configured,
      envOverride: cfg.envOverride,
      canClaimSetup: !configured,
      adminEmailHint,
    });
  } catch (err: any) {
    console.error('[Client Portal Admin] Status error:', err);
    return res.status(500).json({ success: false, error: 'Unable to check admin status.' });
  }
});

// POST /api/public/client-portal/admin/setup
// One-time bootstrap route when CLIENT_PORTAL_ADMIN_PASSWORD is unset and no admin hash is saved yet.
router.post('/client-portal/admin/setup', async (req: Request, res: Response) => {
  try {
    const cfg = await getPortalAdminConfig();
    if (cfg.envOverride || cfg.saved?.passwordHash) {
      return res.status(403).json({
        success: false,
        error: 'Client Portal Admin account is already configured. Please sign in with your admin credentials.',
      });
    }

    const email = cleanStr(req.body?.email, 200).toLowerCase();
    const name = cleanStr(req.body?.name, 120) || 'Portal Administrator';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid admin email address.' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'Admin password must be at least 8 characters long.',
      });
    }

    const now = new Date().toISOString();
    const passwordHash = hashPortalPassword(password);
    await setDoc('system', PORTAL_ADMIN_SYSTEM_DOC, {
      id: PORTAL_ADMIN_SYSTEM_DOC,
      adminEmail: email,
      name,
      passwordHash,
      claimedAt: now,
      updatedAt: now,
    });

    const token = issuePortalToken(email, 'admin', name);
    return res.status(201).json({
      success: true,
      token,
      admin: { email, name, role: 'admin' },
    });
  } catch (err: any) {
    console.error('[Client Portal Admin] Setup error:', err);
    return res.status(500).json({ success: false, error: 'Failed to configure admin account.' });
  }
});

// POST /api/public/client-portal/admin/login
router.post('/client-portal/admin/login', async (req: Request, res: Response) => {
  try {
    const email = cleanStr(req.body?.email, 200).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid admin email address.' });
    }
    if (!password) {
      return res.status(400).json({ success: false, error: 'Please enter your admin password.' });
    }

    const cfg = await getPortalAdminConfig();
    if (!cfg.envOverride && !cfg.saved?.passwordHash) {
      return res.status(403).json({
        success: false,
        needsSetup: true,
        error: 'No admin account has been set up yet. Complete first-time setup to claim the Client Portal Admin login.',
      });
    }

    let valid = false;
    let adminName = 'Portal Administrator';

    if (cfg.envOverride) {
      const emailOk = !cfg.envEmail || safeTimingEqualStrings(email, cfg.envEmail);
      const passOk = safeTimingEqualStrings(password, cfg.envPassword);
      valid = emailOk && passOk;
      adminName = 'Portal Administrator';
    } else if (cfg.saved) {
      const savedEmail = String(cfg.saved.adminEmail || '').trim().toLowerCase();
      const emailOk = Boolean(savedEmail) && safeTimingEqualStrings(email, savedEmail);
      const passOk = verifyPortalPassword(password, cfg.saved.passwordHash);
      valid = emailOk && passOk;
      adminName = String(cfg.saved.name || 'Portal Administrator');
    }

    if (!valid) {
      return res.status(401).json({
        success: false,
        error: 'Invalid admin email or password.',
      });
    }

    const token = issuePortalToken(email, 'admin', adminName);
    return res.json({
      success: true,
      token,
      admin: { email, name: adminName, role: 'admin' },
    });
  } catch (err: any) {
    console.error('[Client Portal Admin] Login error:', err);
    return res.status(500).json({ success: false, error: 'Unable to sign in right now.' });
  }
});

// GET /api/public/client-portal/admin/overview
router.get('/client-portal/admin/overview', requireClientPortalAdmin, async (req: AuthedAdminRequest, res: Response) => {
  try {
    const publicDocs = (await getDocs(PUBLIC_APPS_COLLECTION)) || [];
    const appState = (await getDoc('system', 'app_state')) || {};
    const stateProfiles = Array.isArray(appState.clientProgramProfiles) ? appState.clientProgramProfiles : [];
    const rawAccounts = (await getDocs(CLIENT_ACCOUNTS_COLLECTION)) || [];
    const rawInquiries = (await getDocs(INQUIRIES_COLLECTION)) || [];
    const rawInvites = (await getDocs(PORTAL_INVITES_COLLECTION)) || [];

    const seenIds = new Set<string>();
    const combinedApps: any[] = [];
    for (const doc of Array.isArray(publicDocs) ? publicDocs : []) {
      if (doc?.id) {
        seenIds.add(doc.id);
        combinedApps.push(summarizeApplicationForClient(doc));
      }
    }
    for (const prof of stateProfiles) {
      if (prof?.id && !seenIds.has(prof.id)) {
        combinedApps.push(summarizeApplicationForClient(prof));
      }
    }
    combinedApps.sort((a, b) => {
      const da = new Date(a.submittedAt || a.certificationDate || 0).getTime();
      const db = new Date(b.submittedAt || b.certificationDate || 0).getTime();
      return db - da;
    });

    const accounts = (Array.isArray(rawAccounts) ? rawAccounts : [])
      .filter((a: any) => a && typeof a === 'object')
      .map((a: any) => ({
        id: a.id,
        email: a.email,
        fullName: a.fullName || `${a.firstName || ''} ${a.lastName || ''}`.trim() || 'Client',
        phone: a.phone || '',
        portalAccessEnabled: a.portalAccessEnabled !== false,
        registeredVia: a.registeredVia || 'portal',
        createdAt: a.createdAt || null,
        lastLoginAt: a.lastLoginAt || null,
      }))
      .sort((a: any, b: any) => new Date(b.lastLoginAt || b.createdAt || 0).getTime() - new Date(a.lastLoginAt || a.createdAt || 0).getTime());

    const inquiries = (Array.isArray(rawInquiries) ? rawInquiries : [])
      .filter((i: any) => i && typeof i === 'object')
      .sort((a: any, b: any) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());

    const invites = (Array.isArray(rawInvites) ? rawInvites : [])
      .filter((i: any) => i && typeof i === 'object')
      .sort((a: any, b: any) => new Date(b.sentAt || 0).getTime() - new Date(a.sentAt || 0).getTime())
      .slice(0, 50);

    return res.json({
      success: true,
      admin: {
        email: req.portalAdmin?.email,
        name: req.portalAdmin?.name || 'Portal Administrator',
      },
      stats: {
        totalApplications: combinedApps.length,
        totalAccounts: accounts.length,
        openInquiries: inquiries.filter((i: any) => String(i.status || '').toLowerCase() === 'open' || String(i.status || '').toLowerCase() === 'in progress').length,
        disabledCount: combinedApps.filter((a) => a.portalAccessEnabled === false).length,
        invitesSent: invites.length,
      },
      applications: combinedApps,
      accounts,
      inquiries,
      invites,
    });
  } catch (err: any) {
    console.error('[Client Portal Admin] Overview error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load portal admin overview.' });
  }
});

// POST /api/public/client-portal/admin/applications/:id/access
router.post(
  '/client-portal/admin/applications/:id/access',
  requireClientPortalAdmin,
  async (req: AuthedAdminRequest, res: Response) => {
    try {
      const id = cleanStr(req.params.id, 120);
      if (!id) {
        return res.status(400).json({ success: false, error: 'Application ID is required.' });
      }
      const hasAccessToggle = typeof req.body?.portalAccessEnabled === 'boolean';
      const clearPassword = Boolean(req.body?.clearPassword);
      const nextStatus = cleanStr(req.body?.status, 80);

      const pubDoc = await getDoc(PUBLIC_APPS_COLLECTION, id);
      const appState = (await getDoc('system', 'app_state')) || {};
      const stateProfiles = Array.isArray(appState.clientProgramProfiles) ? appState.clientProgramProfiles : [];
      const stateIdx = stateProfiles.findIndex((p: any) => p?.id === id);

      if (!pubDoc && stateIdx === -1) {
        return res.status(404).json({ success: false, error: 'Application not found.' });
      }

      const stamp = new Date().toLocaleString();
      const adminLabel = req.portalAdmin?.email || 'Portal Admin';
      const actions: string[] = [];
      if (hasAccessToggle) actions.push(`portal access ${req.body.portalAccessEnabled ? 'enabled' : 'disabled'}`);
      if (clearPassword) actions.push('password cleared for File # activation');
      if (nextStatus) actions.push(`status updated to ${nextStatus}`);

      const mutate = (rec: any) => {
        const next = { ...rec };
        if (hasAccessToggle) next.portalAccessEnabled = Boolean(req.body.portalAccessEnabled);
        if (clearPassword) {
          delete next.portalPasswordHash;
          next.portalPasswordSet = false;
        }
        if (nextStatus) next.status = nextStatus;
        if (actions.length) {
          next.notes = `${next.notes || ''}[${stamp}] Admin (${adminLabel}): ${actions.join('; ')}.\n`;
        }
        return next;
      };

      let updated: any = null;
      if (pubDoc) {
        updated = mutate(pubDoc);
        await setDoc(PUBLIC_APPS_COLLECTION, id, updated);
      }
      if (stateIdx > -1) {
        const updatedState = mutate(stateProfiles[stateIdx]);
        const nextProfiles = [...stateProfiles];
        nextProfiles[stateIdx] = updatedState;
        await setDoc('system', 'app_state', { ...appState, clientProgramProfiles: nextProfiles });
        updated = updated || updatedState;
      }

      return res.json({
        success: true,
        application: summarizeApplicationForClient(updated),
      });
    } catch (err: any) {
      console.error('[Client Portal Admin] Update access error:', err);
      return res.status(500).json({ success: false, error: 'Failed to update application access.' });
    }
  }
);

// GET /api/public/client-portal/admin/applications/:id/attachments/:fileId
router.get(
  '/client-portal/admin/applications/:id/attachments/:fileId',
  requireClientPortalAdmin,
  async (req: AuthedAdminRequest, res: Response) => {
    try {
      const id = cleanStr(req.params.id, 120);
      const fileId = cleanStr(req.params.fileId, 160);
      const pubDoc = await getDoc(PUBLIC_APPS_COLLECTION, id);
      const appState = (await getDoc('system', 'app_state')) || {};
      const stateProfiles = Array.isArray(appState.clientProgramProfiles) ? appState.clientProgramProfiles : [];
      const record = pubDoc || stateProfiles.find((p: any) => p?.id === id);

      if (!record) {
        return res.status(404).json({ success: false, error: 'Application not found.' });
      }
      const attachments = Array.isArray(record.generatedAttachments) ? record.generatedAttachments : [];
      const doc = attachments.find((a: any) => a?.id === fileId);
      if (!doc) {
        return res.status(404).json({ success: false, error: 'Attachment not found.' });
      }

      const mimeType = String(doc.mimeType || 'application/pdf');
      const filename = sanitizeFilename(String(doc.filename || 'document.pdf'));

      let buf: Buffer;
      if (typeof doc.encryptedContent === 'string' && doc.encryptedContent.startsWith('aes256gcm:')) {
        buf = decryptSensitiveBuffer(doc.encryptedContent);
      } else if (typeof doc.content === 'string' && doc.content.startsWith('data:')) {
        const b64Idx = doc.content.indexOf('base64,');
        buf = Buffer.from(b64Idx !== -1 ? doc.content.slice(b64Idx + 7) : '', 'base64');
      } else {
        return res.status(404).json({ success: false, error: 'Attachment content is unavailable.' });
      }

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(buf);
    } catch (err: any) {
      console.error('[Client Portal Admin] Attachment fetch error:', err);
      return res.status(500).json({ success: false, error: 'Unable to retrieve attachment.' });
    }
  }
);

// POST /api/public/client-portal/admin/inquiries/:id/reply
router.post(
  '/client-portal/admin/inquiries/:id/reply',
  requireClientPortalAdmin,
  async (req: AuthedAdminRequest, res: Response) => {
    try {
      const id = cleanStr(req.params.id, 120);
      const replyMessage = cleanStr(req.body?.message, 4000);
      const nextStatus = cleanStr(req.body?.status, 40) || 'In Progress';
      if (!id || !replyMessage) {
        return res.status(400).json({ success: false, error: 'Inquiry ID and reply message are required.' });
      }

      const existing = await getDoc(INQUIRIES_COLLECTION, id);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Inquiry not found.' });
      }

      const now = new Date().toISOString();
      const author = req.portalAdmin?.name || req.portalAdmin?.email || 'Portal Admin';
      const updated = {
        ...existing,
        status: nextStatus,
        updatedAt: now,
        updates: [
          ...(Array.isArray(existing.updates) ? existing.updates : []),
          {
            author,
            role: 'staff',
            message: replyMessage,
            timestamp: now,
          },
        ],
      };

      await setDoc(INQUIRIES_COLLECTION, id, updated);

      if (existing.email && isValidEmail(existing.email)) {
        sendMailViaConfiguredSmtp({
          from: `"AMPCG Helpdesk" <${DEFAULT_HELPDESK_EMAIL}>`,
          to: existing.email,
          replyTo: DEFAULT_HELPDESK_EMAIL,
          bcc: DEFAULT_HELPDESK_EMAIL,
          subject: `Re: ${existing.subject || 'Support Inquiry'} (${existing.inquiryNumber || id})`,
          text: `Hello ${existing.name || 'Applicant'},\n\nPortal Admin (${author}) replied to your inquiry (${existing.inquiryNumber || id}):\n\n${replyMessage}\n\nStatus: ${nextStatus}\nPortal: https://helpdesk.myampcg.online`,
          html: `
            <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #cbd5e1; border-radius: 10px; max-width: 600px;">
              <h2 style="margin-top: 0; color: #0B1526;">Update on Support Inquiry ${escapeHtml(existing.inquiryNumber || id)}</h2>
              <p><strong>Status:</strong> ${escapeHtml(nextStatus)}</p>
              <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin: 14px 0; white-space: pre-wrap;">${escapeHtml(replyMessage)}</div>
              <p style="font-size: 12px; color: #475569;">Signed, ${escapeHtml(author)} &bull; <a href="https://helpdesk.myampcg.online">helpdesk.myampcg.online</a></p>
            </div>
          `,
        }).catch(() => {});
      }

      return res.json({ success: true, inquiry: updated });
    } catch (err: any) {
      console.error('[Client Portal Admin] Inquiry reply error:', err);
      return res.status(500).json({ success: false, error: 'Failed to reply to inquiry.' });
    }
  }
);

// POST /api/public/client-portal/admin/invite
router.post(
  '/client-portal/admin/invite',
  requireClientPortalAdmin,
  async (req: AuthedAdminRequest, res: Response) => {
    try {
      const result = await dispatchClientPortalInvite({
        email: req.body?.email,
        clientName: req.body?.clientName,
        fileNumber: req.body?.fileNumber,
        customMessage: req.body?.customMessage,
        includeApplicationLink: req.body?.includeApplicationLink,
        appOrigin: req.body?.appOrigin,
        invitedBy: req.portalAdmin?.name || req.portalAdmin?.email || 'Portal Admin',
      });
      return res.status(result.status).json(result.payload);
    } catch (err: any) {
      console.error('[Client Portal Admin] Invite error:', err);
      return res.status(500).json({ success: false, error: 'Failed to send invite.' });
    }
  }
);

export default router;
