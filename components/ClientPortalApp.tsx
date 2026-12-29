import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  HelpCircle,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  PenTool,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import SignaturePad, { Point } from './SignaturePad';
import PdfCanvasViewer from './PdfCanvasViewer';
import {
  CertificationChecklistItem,
  ClientHelpdeskInquiry,
  ClientProgramProfile,
  GeneratedAttachmentDoc,
  HelpdeskCategory,
  LihtcTicFormData,
} from '../types';
import {
  ID_DOCUMENT_TYPE_OPTIONS,
  POST_SUBMIT_POLICY_DOCUMENTS,
  PROOF_OF_ID_CHECKLIST_KEY,
  compileApplicationPacket,
  generatePostSubmitPolicySignedPdfBytes,
} from '../services/applicationPacketPdfService';
import PublicTic0059Application from './PublicTic0059Application';
import MaskedLoginInput from './MaskedLoginInput';

const CLIENT_PORTAL_LOGO_URL = '/amp_compliance_cms_logo.png';
const HELPDESK_SHIELD_LOGO = '/assets/aistudio/Screenshot_2026-12-15_20.36.36_66a7b598.png';
const AMPCG_LOGO_FALLBACK = '/ampcgfoundationlogo.png';
const EHO_LOGO_URL = '/eho-logo.svg';

const FONT_DISPLAY = { fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" };
const FONT_BODY = { fontFamily: "'DM Sans', 'Plus Jakarta Sans', system-ui, sans-serif" };
const FONT_MONO = { fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" };

export type ExternalPortalMode = 'client' | 'helpdesk' | 'apply';

export function detectExternalPortalMode(): ExternalPortalMode | null {
  if (typeof window === 'undefined') return null;
  const hostname = window.location.hostname.toLowerCase();
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  const search = new URLSearchParams(window.location.search);

  if (
    hostname === 'helpdesk.myampcg.online' ||
    search.get('portal') === 'helpdesk' ||
    search.get('page') === 'helpdesk' ||
    path.startsWith('/helpdesk') ||
    hash.includes('portal=helpdesk')
  ) {
    return 'helpdesk';
  }

  if (
    search.get('portal') === 'apply' ||
    path.startsWith('/portal/apply') ||
    hash.includes('portal=apply')
  ) {
    return 'apply';
  }

  if (
    hostname === 'portal.myampcg.online' ||
    hostname === 'myampcg.online' ||
    hostname === 'www.myampcg.online' ||
    search.get('portal') === 'client' ||
    search.get('page') === 'client-portal' ||
    path === '/portal' ||
    path.startsWith('/portal/') ||
    path.startsWith('/client-portal') ||
    path.startsWith('/myampcg') ||
    hash.includes('portal=client')
  ) {
    return 'client';
  }

  return null;
}

type SigPadHandle = {
  clear: () => void;
  isEmpty: () => boolean;
  toDataURL: () => string | null;
  getPaths: () => Point[][];
} | null;

type ClientWorkspaceTab = 'overview' | 'documents' | 'sign' | 'inquiries';
type AuthViewMode = 'password' | 'claim' | 'reset' | 'admin';
type AdminConsoleTab = 'applications' | 'invite' | 'inquiries' | 'accounts';

interface PortalAdminAccountRow {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  portalAccessEnabled: boolean;
  registeredVia?: string;
  createdAt?: string | null;
  lastLoginAt?: string | null;
}

interface PortalInviteRow {
  id: string;
  email: string;
  clientName: string;
  fileNumber?: string | null;
  invitedBy?: string;
  portalLink: string;
  emailSent: boolean;
  sentAt: string;
}

const STATUS_STEPS = [
  'Submitted New Application',
  'Application Review',
  'Compliance Review',
  'Approved',
];

function getStatusStepIndex(status: string): number {
  const norm = (status || '').toLowerCase();
  if (norm.includes('approved') || norm === 'eligible') return 3;
  if (norm.includes('compliance')) return 2;
  if (norm.includes('review') || norm.includes('correction')) return 1;
  return 0;
}

function getStatusTextClass(status: string): string {
  const norm = (status || '').toLowerCase();
  if (norm.includes('approved') || norm === 'eligible' || norm.includes('resolved') || norm.includes('closed')) {
    return 'text-emerald-700';
  }
  if (norm.includes('cancel') || norm.includes('denied') || norm.includes('urgent')) {
    return 'text-rose-700';
  }
  if (norm.includes('correction') || norm.includes('pending') || norm.includes('open')) {
    return 'text-amber-700';
  }
  return 'text-blue-700';
}

function handleLogoFallback(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (!img.dataset.fallbackApplied) {
    img.dataset.fallbackApplied = 'true';
    img.src = AMPCG_LOGO_FALLBACK;
  }
}

interface ClientPortalAppProps {
  initialMode?: ExternalPortalMode;
}

const inputBaseClass =
  'w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 disabled:bg-slate-100 disabled:text-slate-500';

const ClientPortalApp: React.FC<ClientPortalAppProps> = ({ initialMode = 'client' }) => {
  const initialParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  const [portalMode, setPortalMode] = useState<ExternalPortalMode>(initialMode);

  // Security: Auth token is kept strictly in React memory (never persisted in Web Storage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [clientIdentity, setClientIdentity] = useState<{ email: string; name: string } | null>(null);
  const [applications, setApplications] = useState<ClientProgramProfile[]>([]);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [inquiries, setInquiries] = useState<ClientHelpdeskInquiry[]>([]);
  const [activeTab, setActiveTab] = useState<ClientWorkspaceTab>('overview');

  // Auth form states
  const prefillEmail = initialParams.get('email') || '';
  const prefillFile = initialParams.get('fileNumber') || '';
  const wantsAdminView =
    initialParams.get('view') === 'admin' || initialParams.get('admin') === '1' || initialParams.get('admin') === 'true';
  const [authView, setAuthView] = useState<AuthViewMode>(
    wantsAdminView ? 'admin' : prefillEmail && prefillFile ? 'claim' : 'password'
  );
  const [loginEmail, setLoginEmail] = useState(prefillEmail);
  const [loginPassword, setLoginPassword] = useState('');
  const [claimFileNumber, setClaimFileNumber] = useState(prefillFile);
  const [claimLastName, setClaimLastName] = useState('');
  const [claimNewPassword, setClaimNewPassword] = useState('');
  const [resetFileNumber, setResetFileNumber] = useState(prefillFile);
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [isCapsLockOn, setIsCapsLockOn] = useState(false);
  const [resetCodeRequested, setResetCodeRequested] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authAccessDisabled, setAuthAccessDisabled] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Client Portal Admin auth & console states (token held strictly in React memory)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminIdentity, setAdminIdentity] = useState<{ email: string; name: string } | null>(null);
  const [adminStatus, setAdminStatus] = useState<{
    loaded: boolean;
    configured: boolean;
    envOverride: boolean;
    canClaimSetup: boolean;
    adminEmailHint: string;
  }>({ loaded: false, configured: true, envOverride: false, canClaimSetup: false, adminEmailHint: '' });
  const [adminEmail, setAdminEmail] = useState('');
  const [adminNameInput, setAdminNameInput] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [adminTab, setAdminTab] = useState<AdminConsoleTab>('applications');
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminSearch, setAdminSearch] = useState('');
  const [adminStats, setAdminStats] = useState({
    totalApplications: 0,
    totalAccounts: 0,
    openInquiries: 0,
    disabledCount: 0,
    invitesSent: 0,
  });
  const [adminApplications, setAdminApplications] = useState<ClientProgramProfile[]>([]);
  const [adminAccounts, setAdminAccounts] = useState<PortalAdminAccountRow[]>([]);
  const [adminInquiries, setAdminInquiries] = useState<ClientHelpdeskInquiry[]>([]);
  const [adminInvites, setAdminInvites] = useState<PortalInviteRow[]>([]);
  const [adminActionBusyId, setAdminActionBusyId] = useState<string | null>(null);
  const [adminBanner, setAdminBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [adminCopiedId, setAdminCopiedId] = useState<string | null>(null);
  const [adminReplyDrafts, setAdminReplyDrafts] = useState<Record<string, { message: string; status: string }>>({});
  const [adminInviteName, setAdminInviteName] = useState('');
  const [adminInviteEmail, setAdminInviteEmail] = useState('');
  const [adminInviteFile, setAdminInviteFile] = useState('');
  const [adminInviteMessage, setAdminInviteMessage] = useState('');
  const [adminInviteIncludeApp, setAdminInviteIncludeApp] = useState(true);
  const [adminInviteBusy, setAdminInviteBusy] = useState(false);

  // Document preview modal
  const [previewDoc, setPreviewDoc] = useState<{
    title: string;
    filename: string;
    url: string;
    mimeType: string;
  } | null>(null);
  const [loadingAttachmentId, setLoadingAttachmentId] = useState<string | null>(null);

  // Document upload states
  const [uploadChecklistKey, setUploadChecklistKey] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadIdDocType, setUploadIdDocType] = useState<string>(ID_DOCUMENT_TYPE_OPTIONS[0]);
  const [uploadIdConsent, setUploadIdConsent] = useState(false);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<{
    name: string;
    mimeType: string;
    size: number;
    content: string;
  } | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // E-Signature states
  const sigPadRef = useRef<SigPadHandle>(null);
  const [selectedSignDocKey, setSelectedSignDocKey] = useState<string>('ALL_UNSIGNED');
  const [isSigning, setIsSigning] = useState(false);
  const [signFeedback, setSignFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Helpdesk inquiry submission & lookup states
  const [inqName, setInqName] = useState('');
  const [inqEmail, setInqEmail] = useState(prefillEmail);
  const [inqFileNumber, setInqFileNumber] = useState(prefillFile);
  const [inqCategory, setInqCategory] = useState<HelpdeskCategory>('Client Support');
  const [inqPriority, setInqPriority] = useState<'Low' | 'Medium' | 'High' | 'Urgent'>('Medium');
  const [inqSubject, setInqSubject] = useState('');
  const [inqMessage, setInqMessage] = useState('');
  const [inqAttachment, setInqAttachment] = useState<{
    name: string;
    mimeType: string;
    size: number;
    content: string;
  } | null>(null);
  const [isSendingInquiry, setIsSendingInquiry] = useState(false);
  const [inquiryFeedback, setInquiryFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
    refNo?: string;
  } | null>(null);
  const inqFileInputRef = useRef<HTMLInputElement>(null);

  // Public inquiry lookup (helpdesk.myampcg.online without full account login)
  const [lookupEmail, setLookupEmail] = useState(prefillEmail);
  const [lookupRef, setLookupRef] = useState(initialParams.get('inquiry') || '');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [publicInquiries, setPublicInquiries] = useState<ClientHelpdeskInquiry[]>([]);

  const selectedApplication = useMemo(() => {
    if (!applications.length) return null;
    return applications.find((a) => a.id === selectedAppId) || applications[0];
  }, [applications, selectedAppId]);

  const hasUploadedProofOfId = useMemo(() => {
    if (!selectedApplication) return false;
    return (selectedApplication.generatedAttachments || []).some(
      (a) => a.key === PROOF_OF_ID_CHECKLIST_KEY
    );
  }, [selectedApplication]);

  const unsignedCount = useMemo(() => {
    if (!selectedApplication) return 0;
    return (selectedApplication.certificationChecklist || []).filter((c) => {
      if (!c.included || c.key === 'all_docs_signed_by_client') return false;
      if (c.requiresUpload || c.key === PROOF_OF_ID_CHECKLIST_KEY) {
        return !hasUploadedProofOfId;
      }
      return !selectedApplication.documentSignatures?.[c.key];
    }).length;
  }, [selectedApplication, hasUploadedProofOfId]);

  const handlePasswordKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setIsCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  // Keep inquiry defaults synced when signed in
  useEffect(() => {
    if (clientIdentity) {
      setInqName((prev) => prev || clientIdentity.name);
      setInqEmail(clientIdentity.email);
    }
    if (selectedApplication?.clientFileNumber) {
      setInqFileNumber((prev) => prev || selectedApplication.clientFileNumber);
    }
  }, [clientIdentity, selectedApplication]);

  // Check whether Client Portal Admin login needs first-time setup
  useEffect(() => {
    if (authView !== 'admin' || adminToken) return;
    let cancelled = false;
    fetch('/api/public/client-portal/admin/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.success) return;
        setAdminStatus({
          loaded: true,
          configured: Boolean(data.configured),
          envOverride: Boolean(data.envOverride),
          canClaimSetup: Boolean(data.canClaimSetup),
          adminEmailHint: String(data.adminEmailHint || ''),
        });
        if (data.adminEmailHint) {
          setAdminEmail((prev) => prev || String(data.adminEmailHint));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAdminStatus((prev) => ({ ...prev, loaded: true }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authView, adminToken]);

  // Cleanup Blob URL on preview modal close
  const closePreviewDoc = () => {
    if (previewDoc?.url?.startsWith('blob:')) {
      URL.revokeObjectURL(previewDoc.url);
    }
    setPreviewDoc(null);
  };

  const refreshPortalData = async (tokenOverride?: string) => {
    const token = tokenOverride || authToken;
    if (!token) return;
    const res = await fetch('/api/public/client-portal/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (res.ok && data.success) {
      setClientIdentity(data.client);
      setApplications(data.applications || []);
      setInquiries(data.inquiries || []);
      if (data.applications?.length && !selectedAppId) {
        setSelectedAppId(data.applications[0].id);
      }
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthAccessDisabled(false);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'password',
          email: loginEmail.trim(),
          password: loginPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (data.needsActivation) {
          setAuthView('claim');
        }
        if (res.status === 403 || data.accessDisabled) {
          setAuthAccessDisabled(true);
        }
        setAuthError(data.error || 'Sign in failed.');
        return;
      }
      setAuthToken(data.token);
      setClientIdentity(data.client);
      setApplications(data.applications || []);
      setSelectedAppId(data.applications?.[0]?.id || null);
      await refreshPortalData(data.token);
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to connect to client portal.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleClaimAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthAccessDisabled(false);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'claim',
          email: loginEmail.trim(),
          fileNumber: claimFileNumber.trim(),
          lastName: claimLastName.trim(),
          newPassword: claimNewPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (res.status === 403 || data.accessDisabled) {
          setAuthAccessDisabled(true);
        }
        setAuthError(data.error || 'Could not activate portal access.');
        return;
      }
      setAuthToken(data.token);
      setClientIdentity(data.client);
      setApplications(data.applications || []);
      setSelectedAppId(data.applications?.[0]?.id || null);
      await refreshPortalData(data.token);
    } catch (err: any) {
      setAuthError(err?.message || 'Network error activating account.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRequestResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthAccessDisabled(false);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/request-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail.trim(),
          fileNumber: resetFileNumber.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (res.status === 403 || data.accessDisabled) {
          setAuthAccessDisabled(true);
        }
        setAuthError(data.error || 'Could not send reset code.');
        return;
      }
      setResetCodeRequested(true);
      setAuthNotice(data.message || 'Verification code emailed.');
    } catch (err: any) {
      setAuthError(err?.message || 'Failed to request reset code.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail.trim(),
          fileNumber: resetFileNumber.trim(),
          code: resetCode.trim(),
          newPassword: resetNewPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuthError(data.error || 'Reset failed.');
        return;
      }
      setAuthToken(data.token);
      setClientIdentity(data.client);
      setApplications(data.applications || []);
      setSelectedAppId(data.applications?.[0]?.id || null);
      await refreshPortalData(data.token);
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to reset password.');
    } finally {
      setAuthLoading(false);
    }
  };

  const loadAdminOverview = async (tokenOverride?: string) => {
    const token = tokenOverride || adminToken;
    if (!token) return;
    setAdminLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAdminBanner({ type: 'error', text: data.error || 'Unable to load admin overview.' });
        return;
      }
      setAdminStats(
        data.stats || {
          totalApplications: 0,
          totalAccounts: 0,
          openInquiries: 0,
          disabledCount: 0,
          invitesSent: 0,
        }
      );
      setAdminApplications(data.applications || []);
      setAdminAccounts(data.accounts || []);
      setAdminInquiries(data.inquiries || []);
      setAdminInvites(data.invites || []);
    } catch (err: any) {
      setAdminBanner({ type: 'error', text: err?.message || 'Unable to reach admin API.' });
    } finally {
      setAdminLoading(false);
    }
  };

  const handleAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    if (adminPassword.length < 8) {
      setAuthError('Admin password must be at least 8 characters long.');
      return;
    }
    if (adminPassword !== adminConfirmPassword) {
      setAuthError('Admin passwords do not match.');
      return;
    }
    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmail.trim(),
          name: adminNameInput.trim() || 'Portal Administrator',
          password: adminPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuthError(data.error || 'Could not claim admin setup.');
        return;
      }
      setAdminPassword('');
      setAdminConfirmPassword('');
      setAdminToken(data.token);
      setAdminIdentity(data.admin);
      setAdminStatus({
        loaded: true,
        configured: true,
        envOverride: false,
        canClaimSetup: false,
        adminEmailHint: data.admin.email,
      });
      await loadAdminOverview(data.token);
    } catch (err: any) {
      setAuthError(err?.message || 'Network error configuring admin login.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmail.trim(),
          password: adminPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (data.needsSetup) {
          setAdminStatus((prev) => ({ ...prev, loaded: true, configured: false, canClaimSetup: true }));
        }
        setAuthError(data.error || 'Admin sign in failed.');
        return;
      }
      setAdminPassword('');
      setAdminToken(data.token);
      setAdminIdentity(data.admin);
      await loadAdminOverview(data.token);
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to reach admin sign in.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminToggleAccess = async (app: ClientProgramProfile, enable: boolean) => {
    if (!adminToken) return;
    setAdminActionBusyId(app.id);
    setAdminBanner(null);
    try {
      const res = await fetch(`/api/public/client-portal/admin/applications/${encodeURIComponent(app.id)}/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ portalAccessEnabled: enable }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAdminBanner({ type: 'error', text: data.error || 'Could not update portal access.' });
        return;
      }
      setAdminBanner({
        type: 'success',
        text: `Portal access ${enable ? 'enabled' : 'disabled'} for ${app.clientName} (${app.clientFileNumber}).`,
      });
      await loadAdminOverview();
    } catch (err: any) {
      setAdminBanner({ type: 'error', text: err?.message || 'Error updating access.' });
    } finally {
      setAdminActionBusyId(null);
    }
  };

  const handleAdminClearPassword = async (app: ClientProgramProfile) => {
    if (!adminToken) return;
    setAdminActionBusyId(app.id);
    setAdminBanner(null);
    try {
      const res = await fetch(`/api/public/client-portal/admin/applications/${encodeURIComponent(app.id)}/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ clearPassword: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAdminBanner({ type: 'error', text: data.error || 'Could not reset client password.' });
        return;
      }
      setAdminBanner({
        type: 'success',
        text: `Cleared portal password for ${app.clientName}. Client can reactivate with File # ${app.clientFileNumber}.`,
      });
      await loadAdminOverview();
    } catch (err: any) {
      setAdminBanner({ type: 'error', text: err?.message || 'Error resetting password.' });
    } finally {
      setAdminActionBusyId(null);
    }
  };

  const handleAdminViewAttachment = async (appId: string, doc: GeneratedAttachmentDoc) => {
    if (!adminToken) return;
    setLoadingAttachmentId(doc.id);
    try {
      const res = await fetch(
        `/api/public/client-portal/admin/applications/${encodeURIComponent(appId)}/attachments/${encodeURIComponent(doc.id)}`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      if (!res.ok) {
        setAdminBanner({ type: 'error', text: 'Could not retrieve encrypted attachment.' });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setPreviewDoc({
        title: doc.title || doc.filename,
        filename: doc.filename,
        url,
        mimeType: doc.mimeType || 'application/pdf',
      });
    } finally {
      setLoadingAttachmentId(null);
    }
  };

  const handleAdminSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setAdminInviteBusy(true);
    setAdminBanner(null);
    try {
      const res = await fetch('/api/public/client-portal/admin/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          clientName: adminInviteName.trim(),
          email: adminInviteEmail.trim(),
          fileNumber: adminInviteFile.trim() || undefined,
          customMessage: adminInviteMessage.trim() || undefined,
          includeApplicationLink: adminInviteIncludeApp,
          appOrigin: typeof window !== 'undefined' ? window.location.origin : '',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAdminBanner({ type: 'error', text: data.error || 'Could not send portal invite.' });
        return;
      }
      setAdminBanner({
        type: data.emailSent ? 'success' : 'error',
        text: data.emailSent
          ? `Portal invitation emailed to ${adminInviteEmail.trim()}.`
          : `Invite link logged, but email delivery failed (${data.emailError || 'SMTP not configured'}). Copy link: ${data.portalLink}`,
      });
      if (data.emailSent) {
        setAdminInviteName('');
        setAdminInviteEmail('');
        setAdminInviteFile('');
        setAdminInviteMessage('');
      }
      await loadAdminOverview();
    } catch (err: any) {
      setAdminBanner({ type: 'error', text: err?.message || 'Error sending invite.' });
    } finally {
      setAdminInviteBusy(false);
    }
  };

  const handleAdminReplyInquiry = async (inq: ClientHelpdeskInquiry) => {
    if (!adminToken) return;
    const draft = adminReplyDrafts[inq.id];
    const message = draft?.message?.trim() || '';
    const status = draft?.status || inq.status || 'In Progress';
    if (!message) return;
    setAdminActionBusyId(inq.id);
    setAdminBanner(null);
    try {
      const res = await fetch(`/api/public/client-portal/admin/inquiries/${encodeURIComponent(inq.id)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ message, status }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAdminBanner({ type: 'error', text: data.error || 'Could not post reply.' });
        return;
      }
      setAdminReplyDrafts((prev) => ({ ...prev, [inq.id]: { message: '', status } }));
      setAdminBanner({ type: 'success', text: `Reply sent for inquiry ${inq.inquiryNumber}.` });
      await loadAdminOverview();
    } catch (err: any) {
      setAdminBanner({ type: 'error', text: err?.message || 'Error replying to inquiry.' });
    } finally {
      setAdminActionBusyId(null);
    }
  };

  const handleSignOut = () => {
    closePreviewDoc();
    setAuthToken(null);
    setClientIdentity(null);
    setApplications([]);
    setSelectedAppId(null);
    setInquiries([]);
    setLoginPassword('');
    setAdminToken(null);
    setAdminIdentity(null);
    setAdminPassword('');
    setAdminConfirmPassword('');
    setAdminApplications([]);
    setAdminAccounts([]);
    setAdminInquiries([]);
    setAdminInvites([]);
    setAdminBanner(null);
  };

  const fetchSecureAttachmentBlobUrl = async (
    appId: string,
    doc: GeneratedAttachmentDoc
  ): Promise<string | null> => {
    if (!authToken) return null;
    setLoadingAttachmentId(doc.id);
    try {
      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(appId)}/attachments/${encodeURIComponent(doc.id)}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
      if (!res.ok) return null;
      const blob = await res.blob();
      return URL.createObjectURL(blob);
    } finally {
      setLoadingAttachmentId(null);
    }
  };

  const handleViewAttachment = async (doc: GeneratedAttachmentDoc) => {
    if (!selectedApplication) return;
    const url = await fetchSecureAttachmentBlobUrl(selectedApplication.id, doc);
    if (!url) return;
    setPreviewDoc({
      title: doc.title || doc.filename,
      filename: doc.filename,
      url,
      mimeType: doc.mimeType || 'application/pdf',
    });
  };

  const handleDownloadAttachment = async (doc: GeneratedAttachmentDoc) => {
    if (!selectedApplication) return;
    const url = await fetchSecureAttachmentBlobUrl(selectedApplication.id, doc);
    if (!url) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = doc.filename || 'document.pdf';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const readFileToDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected file.'));
      reader.readAsDataURL(file);
    });

  const handleSelectUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setUploadFeedback(null);
    if (!file) {
      setUploadFile(null);
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setUploadFeedback({
        type: 'error',
        text: 'Only PDF, PNG, JPEG, or WEBP files are supported.',
      });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadFeedback({
        type: 'error',
        text: 'Maximum file size is 10 MB.',
      });
      return;
    }
    const content = await readFileToDataUrl(file);
    setUploadFile({
      name: file.name,
      mimeType: file.type,
      size: file.size,
      content,
    });
    if (!uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.[^.]+$/, ''));
    }
  };

  const handleSubmitDocumentUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApplication || !authToken || !uploadFile) return;
    const isIdUpload = uploadChecklistKey === PROOF_OF_ID_CHECKLIST_KEY;
    if (isIdUpload && !uploadIdConsent) {
      setUploadFeedback({
        type: 'error',
        text: 'Please check the privacy and security consent box before uploading your Proof of Identification.',
      });
      return;
    }
    setUploadFeedback(null);
    setIsUploading(true);
    try {
      const matchedChecklist = selectedApplication.certificationChecklist?.find(
        (c) => c.key === uploadChecklistKey
      );
      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(selectedApplication.id)}/upload`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            checklistKey: uploadChecklistKey || undefined,
            title: isIdUpload
              ? `Proof of Identification — ${uploadIdDocType}`
              : uploadTitle.trim() || matchedChecklist?.title || uploadFile.name,
            filename: uploadFile.name,
            content: uploadFile.content,
            ...(isIdUpload ? { idDocumentType: uploadIdDocType, consentAcknowledged: true } : {}),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setUploadFeedback({ type: 'error', text: data.error || 'Document upload failed.' });
        return;
      }
      setApplications((prev) => prev.map((a) => (a.id === selectedApplication.id ? data.application : a)));
      setUploadFile(null);
      setUploadTitle('');
      setUploadChecklistKey('');
      setUploadIdConsent(false);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
      setUploadFeedback({
        type: 'success',
        text: isIdUpload
          ? 'Proof of Identification encrypted and uploaded securely. You can now review and sign the House Rules and Policies.'
          : 'Document uploaded and attached to your compliance file.',
      });
    } catch (err: any) {
      setUploadFeedback({ type: 'error', text: err?.message || 'Upload error.' });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteUploadedDoc = async (doc: GeneratedAttachmentDoc) => {
    if (!selectedApplication || !authToken) return;
    setUploadFeedback(null);
    setDeletingDocId(doc.id);
    try {
      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(selectedApplication.id)}/attachments/${encodeURIComponent(doc.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setUploadFeedback({ type: 'error', text: data.error || 'Could not remove document.' });
        return;
      }
      setApplications((prev) => prev.map((a) => (a.id === selectedApplication.id ? data.application : a)));
      setUploadFeedback({
        type: 'success',
        text: `Removed "${doc.filename}".`,
      });
    } catch (err: any) {
      setUploadFeedback({ type: 'error', text: err?.message || 'Could not remove document.' });
    } finally {
      setDeletingDocId(null);
    }
  };

  const handleSignDocuments = async () => {
    if (!selectedApplication || !authToken) return;
    setSignFeedback(null);

    if (
      !hasUploadedProofOfId &&
      POST_SUBMIT_POLICY_DOCUMENTS.some((p) => p.key === selectedSignDocKey)
    ) {
      setSignFeedback({
        type: 'error',
        text: 'Please upload your Proof of Identification document in the Documents tab before signing the House Rules and Policies.',
      });
      return;
    }

    if (!sigPadRef.current || sigPadRef.current.isEmpty()) {
      setSignFeedback({ type: 'error', text: 'Please draw your signature in the signature box first.' });
      return;
    }
    const sigDataUrl = sigPadRef.current.toDataURL();
    if (!sigDataUrl) {
      setSignFeedback({ type: 'error', text: 'Could not capture signature image. Please draw again.' });
      return;
    }

    setIsSigning(true);
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const nextDocSigs: Record<string, string> = { ...(selectedApplication.documentSignatures || {}) };
      const nextDocDates: Record<string, string> = { ...(selectedApplication.documentSignatureDates || {}) };
      const checklist: CertificationChecklistItem[] = Array.isArray(selectedApplication.certificationChecklist)
        ? selectedApplication.certificationChecklist
        : [];

      const signAllPending = selectedSignDocKey === 'ALL_UNSIGNED';
      if (!signAllPending) {
        nextDocSigs[selectedSignDocKey] = sigDataUrl;
        nextDocDates[selectedSignDocKey] = todayStr;
      } else {
        for (const item of checklist) {
          if (item.requiresUpload || item.key === PROOF_OF_ID_CHECKLIST_KEY || item.key === 'all_docs_signed_by_client') {
            continue;
          }
          if (POST_SUBMIT_POLICY_DOCUMENTS.some((p) => p.key === item.key) && !hasUploadedProofOfId) {
            continue;
          }
          if (item.included && !nextDocSigs[item.key]) {
            nextDocSigs[item.key] = sigDataUrl;
            nextDocDates[item.key] = todayStr;
          }
        }
      }

      // Recompile packet PDFs when ticData is available so staff Waitlist and downloads contain the updated signature
      let recompiledAttachments: GeneratedAttachmentDoc[] | undefined;
      if (selectedApplication.ticData) {
        try {
          const tic: LihtcTicFormData = {
            ...selectedApplication.ticData,
            tenantSignatureUrl: sigDataUrl,
            tenantSignatureDates: [todayStr],
            documentSignatures: nextDocSigs,
            documentSignatureDates: nextDocDates,
          };
          const compiled = await compileApplicationPacket({
            fileNumber: selectedApplication.clientFileNumber,
            applicantName: selectedApplication.clientName,
            applicantEmail: selectedApplication.email || clientIdentity?.email || '',
            applicantPhone: selectedApplication.phone,
            programId: selectedApplication.programId,
            programName: selectedApplication.programName,
            applicationType: tic.applicationType || selectedApplication.certificationType,
            submittedAt: selectedApplication.submittedAt || selectedApplication.certificationDate,
            ticData: tic,
            submitterInfo: selectedApplication.submitterInfo || tic.submitterInfo,
            employmentInfo: selectedApplication.employmentInfo || tic.employmentInfo,
            tosAgreement: selectedApplication.tosAgreement || tic.tosAgreement,
            isZeroIncomeRequired: Boolean(tic.zeroIncomeAffidavit?.required),
            documentSignatures: nextDocSigs,
            documentSignatureDates: nextDocDates,
            customChecklistItems: selectedApplication.customChecklistItems,
            creditCheck: selectedApplication.creditCheck || tic.creditCheck,
          });
          recompiledAttachments = [compiled.combinedDoc, ...compiled.individualDocs];
        } catch (compileErr) {
          console.warn('Packet recompile skipped during client portal signature:', compileErr);
        }
      }

      // If signing a post-submission policy document, merge its original attached PDF + signature acknowledgment page
      let upsertAttachment: GeneratedAttachmentDoc | undefined;
      if (!signAllPending && POST_SUBMIT_POLICY_DOCUMENTS.some((p) => p.key === selectedSignDocKey)) {
        try {
          const policy = POST_SUBMIT_POLICY_DOCUMENTS.find((p) => p.key === selectedSignDocKey)!;
          const bytes = await generatePostSubmitPolicySignedPdfBytes(selectedSignDocKey, {
            fileNumber: selectedApplication.clientFileNumber,
            applicantName: selectedApplication.clientName,
            applicantEmail: selectedApplication.email || clientIdentity?.email || '',
            signatureDataUrl: sigDataUrl,
            signedDate: todayStr,
          });
          let binary = '';
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          const pdfDataUrl = `data:application/pdf;base64,${btoa(binary)}`;
          const safeFileNo = (selectedApplication.clientFileNumber || 'FILE').replace(/[^A-Za-z0-9_-]/g, '');
          upsertAttachment = {
            id: `att-${policy.key}-${Date.now()}`,
            order: checklist.find((c) => c.key === policy.key)?.order || checklist.length + 1,
            key: policy.key,
            title: `${policy.title} (Signed)`,
            filename: `${policy.filenamePrefix}_Signed_${safeFileNo}.pdf`,
            mimeType: 'application/pdf',
            size: bytes.length,
            content: pdfDataUrl,
            isCombinedPacket: false,
            uploadDate: new Date().toLocaleDateString('en-US'),
            signatureDate: todayStr,
          };
        } catch (policyPdfErr) {
          console.warn('Policy PDF generation skipped during client portal signature:', policyPdfErr);
        }
      }

      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(selectedApplication.id)}/sign`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            signatureDataUrl: sigDataUrl,
            docKey: signAllPending ? undefined : selectedSignDocKey,
            signAllPending,
            signerName: selectedApplication.clientName,
            recompiledAttachments: upsertAttachment ? undefined : recompiledAttachments,
            upsertAttachment,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setSignFeedback({ type: 'error', text: data.error || 'Failed to record e-signature.' });
        return;
      }

      setApplications((prev) => prev.map((a) => (a.id === selectedApplication.id ? data.application : a)));
      sigPadRef.current.clear();
      setSignFeedback({
        type: 'success',
        text: 'E-signature recorded and applied to your compliance packet.',
      });
    } catch (err: any) {
      setSignFeedback({ type: 'error', text: err?.message || 'Error applying signature.' });
    } finally {
      setIsSigning(false);
    }
  };

  const handleSelectInqAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setInqAttachment(null);
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type) || file.size > 10 * 1024 * 1024) {
      setInquiryFeedback({
        type: 'error',
        text: 'Attachment must be a PDF, PNG, JPEG, or WEBP file under 10 MB.',
      });
      return;
    }
    const content = await readFileToDataUrl(file);
    setInqAttachment({
      name: file.name,
      mimeType: file.type,
      size: file.size,
      content,
    });
  };

  const handleSubmitInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setInquiryFeedback(null);
    setIsSendingInquiry(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/public/helpdesk/inquiries', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: inqName.trim(),
          email: (clientIdentity?.email || inqEmail).trim(),
          fileNumber: inqFileNumber.trim() || undefined,
          category: inqCategory,
          priority: inqPriority,
          subject: inqSubject.trim(),
          message: inqMessage.trim(),
          source: portalMode === 'helpdesk' ? 'helpdesk.myampcg.online' : 'myampcg.online',
          attachment: inqAttachment || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setInquiryFeedback({ type: 'error', text: data.error || 'Could not submit inquiry.' });
        return;
      }

      setInqSubject('');
      setInqMessage('');
      setInqAttachment(null);
      if (inqFileInputRef.current) inqFileInputRef.current.value = '';
      setInquiryFeedback({
        type: 'success',
        text: `Inquiry ${data.inquiry.inquiryNumber} submitted. A confirmation copy has been sent to ${data.inquiry.email}.`,
        refNo: data.inquiry.inquiryNumber,
      });

      if (authToken) {
        setInquiries((prev) => [data.inquiry, ...prev]);
      } else {
        setPublicInquiries((prev) => [data.inquiry, ...prev]);
        setLookupEmail(data.inquiry.email);
        setLookupRef(data.inquiry.inquiryNumber);
      }
    } catch (err: any) {
      setInquiryFeedback({ type: 'error', text: err?.message || 'Network error sending inquiry.' });
    } finally {
      setIsSendingInquiry(false);
    }
  };

  const handleLookupPublicInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupLoading(true);
    try {
      const res = await fetch(
        `/api/public/helpdesk/inquiries?email=${encodeURIComponent(lookupEmail.trim())}&inquiryNumber=${encodeURIComponent(lookupRef.trim())}`
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setLookupError(data.error || 'Inquiry not found.');
        return;
      }
      setPublicInquiries(data.inquiries || []);
    } catch (err: any) {
      setLookupError(err?.message || 'Unable to check inquiry status.');
    } finally {
      setLookupLoading(false);
    }
  };

  const activeInquiryList = authToken ? inquiries : publicInquiries;

  const workspaceTabs = [
    { id: 'overview' as const, label: 'Overview & Status', icon: ClipboardList, count: null },
    {
      id: 'documents' as const,
      label: 'Documents',
      icon: Upload,
      count: selectedApplication?.generatedAttachments?.length || 0,
    },
    { id: 'sign' as const, label: 'E-Signature', icon: PenTool, count: unsignedCount > 0 ? unsignedCount : null },
    { id: 'inquiries' as const, label: 'Helpdesk Support', icon: MessageSquare, count: inquiries.length || null },
  ];

  const switchAuthView = (mode: AuthViewMode) => {
    setAuthView(mode);
    setAuthError(null);
    setAuthAccessDisabled(false);
    setAuthNotice(null);
  };

  return (
    <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex flex-col" style={FONT_BODY}>
      {/* Strict 3-Zone Single-Row Sticky Header */}
      <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto h-full flex items-center justify-between gap-4">
          {/* Zone 1: Compact Logo & Wordmark */}
          <button
            type="button"
            onClick={() => setPortalMode('client')}
            className="flex items-center gap-3 min-w-0 text-left group shrink-0"
          >
            <div className="h-9 px-1.5 rounded-md overflow-hidden bg-white border border-slate-200 shrink-0 flex items-center justify-center">
              <img
                src={CLIENT_PORTAL_LOGO_URL}
                alt="myAMPCG"
                referrerPolicy="no-referrer"
                onError={handleLogoFallback}
                className="h-7 w-auto object-contain"
              />
            </div>
            <span
              className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
              style={FONT_DISPLAY}
            >
              myAMPCG
              <span className="text-blue-700 font-semibold">
                {portalMode === 'helpdesk' ? ' Helpdesk' : ' Portal'}
              </span>
            </span>
          </button>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          <nav aria-label="Portal Navigation" className="hidden md:flex items-center h-full gap-7 text-sm font-semibold">
            {(
              [
                { id: 'client', label: 'Client Portal' },
                { id: 'apply', label: 'Apply Online' },
                { id: 'helpdesk', label: 'Helpdesk' },
              ] as const
            ).map((navItem) => {
              const active = portalMode === navItem.id;
              return (
                <button
                  key={navItem.id}
                  type="button"
                  onClick={() => setPortalMode(navItem.id)}
                  className={`h-full inline-flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-blue-700 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {navItem.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Right Action */}
          <div className="flex items-center gap-3 shrink-0">
            {authToken && clientIdentity ? (
              <>
                <span
                  className="hidden xl:inline text-xs text-slate-500 whitespace-nowrap"
                  style={FONT_MONO}
                >
                  {clientIdentity.email}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded-lg bg-white hover:bg-rose-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : adminToken && adminIdentity ? (
              <>
                <span
                  className="hidden xl:inline text-xs text-slate-600 font-semibold whitespace-nowrap"
                  style={FONT_MONO}
                >
                  ADMIN · {adminIdentity.email}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded-lg bg-white hover:bg-rose-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : portalMode === 'apply' ? (
              <button
                type="button"
                onClick={() => setPortalMode('client')}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1526] hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-sky-300" />
                <span>Client Sign In</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPortalMode('apply')}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Program Application</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Mode Navigation */}
      <nav
        aria-label="Mobile Portal Navigation"
        className="md:hidden bg-white border-b border-slate-200 px-4 flex items-center gap-6 text-xs font-semibold overflow-x-auto"
      >
        {(
          [
            { id: 'client', label: 'Client Portal' },
            { id: 'apply', label: 'Program Application' },
            { id: 'helpdesk', label: 'Helpdesk' },
          ] as const
        ).map((navItem) => {
          const active = portalMode === navItem.id;
          return (
            <button
              key={navItem.id}
              type="button"
              onClick={() => setPortalMode(navItem.id)}
              className={`py-3 border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                active ? 'border-blue-700 text-slate-900' : 'border-transparent text-slate-500'
              }`}
            >
              {navItem.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content */}
      <main
        className={`flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 ${
          portalMode === 'apply' || authToken || adminToken ? 'max-w-7xl' : 'max-w-6xl flex flex-col justify-center'
        }`}
      >
        {portalMode === 'apply' ? (
          <PublicTic0059Application
            embeddedInPortal
            initialAuthToken={authToken}
            initialClient={clientIdentity}
            onAuthenticated={({ token, client }) => {
              setAuthToken(token);
              setClientIdentity({ email: client.email, name: client.name });
              refreshPortalData(token).catch(() => {});
            }}
            onSignOut={handleSignOut}
            onNavigatePortal={(mode, prefill) => {
              if (prefill?.email) {
                setLoginEmail(prefill.email);
                setInqEmail(prefill.email);
                setLookupEmail(prefill.email);
              }
              if (prefill?.fileNumber) {
                setClaimFileNumber(prefill.fileNumber);
                setInqFileNumber(prefill.fileNumber);
                setResetFileNumber(prefill.fileNumber);
                setAuthView('claim');
              }
              if (authToken) {
                refreshPortalData(authToken).catch(() => {});
              }
              setPortalMode(mode);
            }}
          />
        ) : portalMode === 'helpdesk' ? (
          /* HELPDESK MODE (helpdesk.myampcg.online) */
          <div className="space-y-8 w-full">
            {/* Editorial Dark Navy Hero with 16:9 Animated Logo */}
            <section className="bg-[#0B1526] text-white rounded-2xl overflow-hidden shadow-lg border border-slate-800/80 p-6 sm:p-8 lg:p-10">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-8">
                <div className="space-y-4 max-w-2xl">
                  <p className="text-xs font-semibold uppercase tracking-widest text-sky-400" style={FONT_MONO}>
                    helpdesk.myampcg.online
                  </p>
                  <h1
                    className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-white text-balance"
                    style={FONT_DISPLAY}
                  >
                    Client Support &amp; Compliance Helpdesk
                  </h1>
                  <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                    Submit questions regarding housing applications, document uploads, electronic signatures, or compliance status. Direct replies arrive from{' '}
                    <a
                      href="mailto:helpdesk@myampcg.online"
                      className="text-sky-300 hover:text-white underline underline-offset-4"
                      style={FONT_MONO}
                    >
                      helpdesk@myampcg.online
                    </a>
                    .
                  </p>
                  <div className="pt-1 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setPortalMode('client')}
                      className="px-4 py-2.5 bg-white hover:bg-slate-100 text-slate-900 text-xs font-bold rounded-lg inline-flex items-center gap-2 whitespace-nowrap transition-colors"
                    >
                      <ShieldCheck className="w-4 h-4 text-blue-700" />
                      <span>Open Client Portal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPortalMode('apply')}
                      className="px-4 py-2.5 border border-white/20 hover:bg-white/10 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap transition-colors"
                    >
                      <FileText className="w-4 h-4 text-sky-300" />
                      <span>Start Program Application</span>
                    </button>
                  </div>
                </div>

                <div className="w-full sm:w-80 lg:w-[320px] shrink-0">
                  <div className="w-full rounded-xl overflow-hidden bg-white p-5 border border-white/15 shadow-2xl flex items-center justify-center">
                    <img
                      src={CLIENT_PORTAL_LOGO_URL}
                      alt="AMPCG Client Support & Subsidy Compliance"
                      referrerPolicy="no-referrer"
                      onError={handleLogoFallback}
                      className="w-full h-auto max-h-36 object-contain"
                    />
                  </div>
                </div>
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Submit Inquiry Panel */}
              <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
                <div className="border-b border-slate-100 pb-4">
                  <h2
                    className="text-lg font-bold text-slate-900 flex items-center gap-2.5"
                    style={FONT_DISPLAY}
                  >
                    <MessageSquare className="w-5 h-5 text-blue-700" />
                    Submit Client Inquiry
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Your inquiry is routed directly to the AMPCG Subsidy Compliance Support Desk.
                  </p>
                </div>

                {inquiryFeedback && (
                  <div
                    className={`p-4 rounded-xl border text-xs flex items-start gap-3 ${
                      inquiryFeedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {inquiryFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-semibold">{inquiryFeedback.text}</p>
                      {inquiryFeedback.refNo && (
                        <p className="mt-1 text-slate-700 tabular-nums" style={FONT_MONO}>
                          Reference #: <strong>{inquiryFeedback.refNo}</strong>
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <form onSubmit={handleSubmitInquiry} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full Name *</label>
                      <input
                        required
                        value={inqName}
                        onChange={(e) => setInqName(e.target.value)}
                        placeholder="Applicant Full Name"
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address *</label>
                      <input
                        required
                        type="email"
                        value={clientIdentity?.email || inqEmail}
                        disabled={Boolean(clientIdentity?.email)}
                        onChange={(e) => setInqEmail(e.target.value)}
                        placeholder="applicant@example.com"
                        className={inputBaseClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">File # (Optional)</label>
                      <input
                        value={inqFileNumber}
                        onChange={(e) => setInqFileNumber(e.target.value)}
                        placeholder="CF-123456"
                        style={FONT_MONO}
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Category</label>
                      <select
                        value={inqCategory}
                        onChange={(e) => setInqCategory(e.target.value as HelpdeskCategory)}
                        className={inputBaseClass}
                      >
                        <option value="Client Support">Client Support</option>
                        <option value="General">General Question</option>
                        <option value="Billing">Billing / Screening</option>
                        <option value="Agent Support">Caseworker / Specialist</option>
                        <option value="IT">Portal Technical Help</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Priority</label>
                      <select
                        value={inqPriority}
                        onChange={(e) => setInqPriority(e.target.value as any)}
                        className={inputBaseClass}
                      >
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                        <option value="Urgent">Urgent</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Subject *</label>
                    <input
                      required
                      value={inqSubject}
                      onChange={(e) => setInqSubject(e.target.value)}
                      placeholder="Brief summary of your question or update"
                      className={inputBaseClass}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Inquiry Details *</label>
                    <textarea
                      required
                      rows={5}
                      value={inqMessage}
                      onChange={(e) => setInqMessage(e.target.value)}
                      placeholder="Describe how we can assist with your application, documents, or compliance checklist..."
                      className={`${inputBaseClass} resize-none`}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Supporting Attachment (Optional · PDF, PNG, JPG, WEBP up to 10 MB)
                    </label>
                    <input
                      ref={inqFileInputRef}
                      type="file"
                      accept=".pdf,image/png,image/jpeg,image/webp"
                      onChange={handleSelectInqAttachment}
                      className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100 cursor-pointer"
                    />
                    {inqAttachment && (
                      <p className="text-xs text-slate-600 mt-1.5 tabular-nums" style={FONT_MONO}>
                        Attached: {inqAttachment.name} ({Math.round(inqAttachment.size / 1024)} KB)
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isSendingInquiry}
                    className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Send className="w-4 h-4" />
                    <span>{isSendingInquiry ? 'Submitting Inquiry...' : 'Submit Inquiry'}</span>
                  </button>
                </form>
              </section>

              {/* Track Existing Inquiry Status */}
              <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
                <div className="border-b border-slate-100 pb-4">
                  <h2
                    className="text-lg font-bold text-slate-900 flex items-center gap-2.5"
                    style={FONT_DISPLAY}
                  >
                    <HelpCircle className="w-5 h-5 text-blue-700" />
                    Track Inquiry Status
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {authToken
                      ? `Showing inquiries submitted under ${clientIdentity?.email}.`
                      : 'Look up updates using your email and Inquiry Reference #.'}
                  </p>
                </div>

                {!authToken && (
                  <form onSubmit={handleLookupPublicInquiry} className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address</label>
                      <input
                        type="email"
                        required
                        value={lookupEmail}
                        onChange={(e) => setLookupEmail(e.target.value)}
                        placeholder="applicant@example.com"
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Inquiry Reference #</label>
                      <input
                        required
                        value={lookupRef}
                        onChange={(e) => setLookupRef(e.target.value)}
                        placeholder="INQ-123456"
                        style={FONT_MONO}
                        className={inputBaseClass}
                      />
                    </div>
                    {lookupError && <p className="text-xs text-rose-700 font-medium">{lookupError}</p>}
                    <button
                      type="submit"
                      disabled={lookupLoading}
                      className="w-full py-2.5 px-4 bg-[#0B1526] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors"
                    >
                      {lookupLoading ? 'Checking Status...' : 'Check Inquiry Status'}
                    </button>
                  </form>
                )}

                <div className="divide-y divide-slate-200 border-t border-slate-100">
                  {activeInquiryList.length === 0 ? (
                    <div className="py-8 text-center">
                      <p className="text-sm font-medium text-slate-700">No inquiries loaded</p>
                      <p className="text-xs text-slate-500 mt-1">
                        Submit a question or enter a reference # above to view replies.
                      </p>
                    </div>
                  ) : (
                    activeInquiryList.map((inq) => (
                      <div key={inq.id} className="py-5 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900">{inq.subject}</p>
                            <p className="text-[11px] text-slate-500 mt-1 tabular-nums" style={FONT_MONO}>
                              {inq.inquiryNumber} · {inq.category} · {inq.priority}
                            </p>
                          </div>
                          <span className={`text-xs font-bold shrink-0 ${getStatusTextClass(inq.status)}`}>
                            {inq.status}
                          </span>
                        </div>
                        <div className="space-y-2.5 pl-3 border-l border-slate-200">
                          {(inq.updates || []).map((u, idx) => (
                            <div key={idx} className="text-xs space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                                <span className="font-semibold text-slate-800">{u.author}</span>
                                <span className="tabular-nums" style={FONT_MONO}>
                                  {new Date(u.timestamp).toLocaleString()}
                                </span>
                              </div>
                              <p className="text-slate-600 whitespace-pre-wrap leading-relaxed">{u.message}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>
        ) : adminToken && adminIdentity ? (
          /* AUTHENTICATED CLIENT PORTAL ADMIN CONSOLE */
          <div className="space-y-6 w-full">
            <div className="bg-[#0B1526] text-white rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-lg">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-widest text-sky-400" style={FONT_MONO}>
                  Client Portal Administration · portal.myampcg.online
                </p>
                <h1 className="text-2xl font-extrabold tracking-tight" style={FONT_DISPLAY}>
                  {adminIdentity.name || 'Portal Administrator'}
                </h1>
                <p className="text-xs text-slate-300" style={FONT_MONO}>
                  Signed in as {adminIdentity.email}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => loadAdminOverview()}
                  disabled={adminLoading}
                  className="px-3.5 py-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${adminLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Data</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('invite')}
                  className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Invite Client</span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-3.5 py-2 bg-rose-600/90 hover:bg-rose-600 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>

            {/* Admin Stats Band */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              {[
                { label: 'Applications', value: adminStats.totalApplications, accent: 'text-slate-900' },
                { label: 'Registered Accounts', value: adminStats.totalAccounts, accent: 'text-blue-700' },
                { label: 'Open Inquiries', value: adminStats.openInquiries, accent: 'text-amber-700' },
                { label: 'Invites Sent', value: adminStats.invitesSent, accent: 'text-emerald-700' },
                { label: 'Disabled Access', value: adminStats.disabledCount, accent: 'text-rose-700' },
              ].map((s) => (
                <div key={s.label} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                  <p className="text-xs font-medium text-slate-500">{s.label}</p>
                  <p className={`text-2xl font-extrabold tabular-nums mt-1 ${s.accent}`} style={FONT_MONO}>
                    {s.value}
                  </p>
                </div>
              ))}
            </div>

            {adminBanner && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                  adminBanner.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <span className="break-all">{adminBanner.text}</span>
                <button
                  type="button"
                  onClick={() => setAdminBanner(null)}
                  className="text-slate-500 hover:text-slate-800 font-semibold shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Admin Section Tabs */}
            <div className="flex items-center gap-6 border-b border-slate-200 overflow-x-auto text-sm font-semibold">
              {(
                [
                  { id: 'applications', label: `Applications & Access (${adminApplications.length})` },
                  { id: 'invite', label: 'Invite Client' },
                  { id: 'inquiries', label: `Helpdesk Inquiries (${adminInquiries.length})` },
                  { id: 'accounts', label: `Registered Accounts (${adminAccounts.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAdminTab(t.id)}
                  className={`pb-3 border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                    adminTab === t.id
                      ? 'border-blue-700 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {adminTab === 'applications' && (
              <section className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <input
                    type="text"
                    value={adminSearch}
                    onChange={(e) => setAdminSearch(e.target.value)}
                    placeholder="Filter by client name, email, or file #..."
                    className={`${inputBaseClass} max-w-md`}
                  />
                  <span className="text-xs text-slate-500" style={FONT_MONO}>
                    {typeof window !== 'undefined' ? `${window.location.origin}/?portal=client` : '/?portal=client'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-4 py-3">File #</th>
                        <th className="px-4 py-3">Client</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Access</th>
                        <th className="px-4 py-3">Attachments</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {adminApplications
                        .filter((a) => {
                          const q = adminSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            String(a.clientName || '').toLowerCase().includes(q) ||
                            String(a.email || '').toLowerCase().includes(q) ||
                            String(a.clientFileNumber || '').toLowerCase().includes(q)
                          );
                        })
                        .map((app) => {
                          const enabled = app.portalAccessEnabled !== false;
                          const directUrl =
                            typeof window !== 'undefined'
                              ? `${window.location.origin}/?portal=client${app.email ? `&email=${encodeURIComponent(app.email)}` : ''}${app.clientFileNumber ? `&fileNumber=${encodeURIComponent(app.clientFileNumber)}` : ''}`
                              : `/?portal=client`;
                          const idDoc = (app.generatedAttachments || []).find((d) => d.key === PROOF_OF_ID_CHECKLIST_KEY);
                          const packetDoc = (app.generatedAttachments || []).find((d) => d.isCombinedPacket || d.key === 'combined_packet');
                          return (
                            <tr key={app.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                                {app.clientFileNumber || 'PENDING'}
                              </td>
                              <td className="px-4 py-3">
                                <p className="font-semibold text-slate-900">{app.clientName}</p>
                                <p className="text-slate-500 font-mono">{app.email || 'No email'}</p>
                              </td>
                              <td className="px-4 py-3">
                                <span className={`font-semibold ${getStatusTextClass(app.status || '')}`}>
                                  {app.status || 'Submitted'}
                                </span>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span className={enabled ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                                  {enabled ? 'Enabled' : 'Disabled'}
                                </span>
                                <span className="block text-[11px] text-slate-500">
                                  {app.portalPasswordSet ? 'Password Set' : 'File # Claim'}
                                </span>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="flex flex-wrap gap-1.5">
                                  {idDoc && (
                                    <button
                                      type="button"
                                      disabled={loadingAttachmentId === idDoc.id}
                                      onClick={() => handleAdminViewAttachment(app.id, idDoc)}
                                      className="px-2 py-1 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded font-semibold inline-flex items-center gap-1"
                                    >
                                      <Lock className="w-3 h-3" />
                                      <span>ID</span>
                                    </button>
                                  )}
                                  {packetDoc && (
                                    <button
                                      type="button"
                                      disabled={loadingAttachmentId === packetDoc.id}
                                      onClick={() => handleAdminViewAttachment(app.id, packetDoc)}
                                      className="px-2 py-1 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded font-semibold"
                                    >
                                      Packet
                                    </button>
                                  )}
                                  {!idDoc && !packetDoc && <span className="text-slate-400">None</span>}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (navigator.clipboard) navigator.clipboard.writeText(directUrl).catch(() => {});
                                      setAdminCopiedId(app.id);
                                      setTimeout(() => setAdminCopiedId(null), 1800);
                                    }}
                                    className="px-2.5 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-100 font-semibold inline-flex items-center gap-1"
                                  >
                                    {adminCopiedId === app.id ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    <span>{adminCopiedId === app.id ? 'Copied' : 'Link'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={adminActionBusyId === app.id}
                                    onClick={() => handleAdminToggleAccess(app, !enabled)}
                                    className={`px-2.5 py-1 rounded font-semibold ${
                                      enabled
                                        ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                    }`}
                                  >
                                    {enabled ? 'Disable' : 'Enable'}
                                  </button>
                                  {app.portalPasswordSet && (
                                    <button
                                      type="button"
                                      disabled={adminActionBusyId === app.id}
                                      onClick={() => handleAdminClearPassword(app)}
                                      className="px-2.5 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-100 font-semibold"
                                    >
                                      Reset PW
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      {adminApplications.length === 0 && (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                            No client applications submitted yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {adminTab === 'invite' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
                  <div className="border-b border-slate-100 pb-3">
                    <h2 className="text-base font-bold text-slate-900" style={FONT_DISPLAY}>
                      Send Client Portal Invitation
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Dispatched from <span className="font-mono">helpdesk@myampcg.online</span> with direct link to the Client Portal.
                    </p>
                  </div>
                  <form onSubmit={handleAdminSendInvite} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Client Name</label>
                        <input
                          value={adminInviteName}
                          onChange={(e) => setAdminInviteName(e.target.value)}
                          placeholder="Applicant Full Name"
                          className={inputBaseClass}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Client Email *</label>
                        <input
                          type="email"
                          required
                          value={adminInviteEmail}
                          onChange={(e) => setAdminInviteEmail(e.target.value)}
                          placeholder="client@example.com"
                          className={inputBaseClass}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Confirmation File # (Optional)</label>
                      <input
                        value={adminInviteFile}
                        onChange={(e) => setAdminInviteFile(e.target.value)}
                        placeholder="CF-123456"
                        style={FONT_MONO}
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Personal Message (Optional)</label>
                      <textarea
                        rows={3}
                        value={adminInviteMessage}
                        onChange={(e) => setAdminInviteMessage(e.target.value)}
                        placeholder="Optional instructions for this applicant..."
                        className={`${inputBaseClass} resize-none`}
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={adminInviteIncludeApp}
                        onChange={(e) => setAdminInviteIncludeApp(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>Include Program Application link (/?apply=0059) in invite</span>
                    </label>
                    <button
                      type="submit"
                      disabled={adminInviteBusy}
                      className="w-full py-2.5 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2"
                    >
                      <Send className="w-4 h-4" />
                      <span>{adminInviteBusy ? 'Sending Invite...' : 'Send Portal Invite Email'}</span>
                    </button>
                  </form>
                </section>

                <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-3">
                  <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3" style={FONT_DISPLAY}>
                    Recent Invitations ({adminInvites.length})
                  </h2>
                  {adminInvites.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">No invitations sent yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto text-xs">
                      {adminInvites.map((inv) => (
                        <div key={inv.id} className="py-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{inv.clientName} · {inv.email}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {inv.fileNumber ? `${inv.fileNumber} · ` : ''}{new Date(inv.sentAt).toLocaleString()}
                            </p>
                          </div>
                          <span className={`font-semibold shrink-0 ${inv.emailSent ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {inv.emailSent ? 'Sent' : 'Link Created'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {adminTab === 'inquiries' && (
              <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
                {adminInquiries.length === 0 ? (
                  <p className="text-xs text-slate-500 py-10 text-center">No client helpdesk inquiries found.</p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {adminInquiries.map((inq) => {
                      const draft = adminReplyDrafts[inq.id] || { message: '', status: inq.status || 'In Progress' };
                      return (
                        <div key={inq.id} className="py-5 first:pt-0 last:pb-0 space-y-3 text-xs">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-slate-900">{inq.subject}</p>
                              <p className="text-[11px] text-slate-500 font-mono">
                                {inq.inquiryNumber} · {inq.name} ({inq.email}) · {inq.category} · {inq.priority}
                              </p>
                            </div>
                            <span className={`font-bold ${getStatusTextClass(inq.status)}`}>{inq.status}</span>
                          </div>
                          <div className="space-y-2 pl-3 border-l border-slate-200">
                            {(inq.updates || []).map((u, idx) => (
                              <div key={idx}>
                                <p className="font-semibold text-slate-800">
                                  {u.author}{' '}
                                  <span className="font-mono font-normal text-slate-400">
                                    · {new Date(u.timestamp).toLocaleString()}
                                  </span>
                                </p>
                                <p className="text-slate-600 whitespace-pre-wrap">{u.message}</p>
                              </div>
                            ))}
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-1">
                            <input
                              value={draft.message}
                              onChange={(e) =>
                                setAdminReplyDrafts((prev) => ({
                                  ...prev,
                                  [inq.id]: { ...draft, message: e.target.value },
                                }))
                              }
                              placeholder="Write reply to client..."
                              className={`${inputBaseClass} md:col-span-7 py-2 text-xs`}
                            />
                            <select
                              value={draft.status}
                              onChange={(e) =>
                                setAdminReplyDrafts((prev) => ({
                                  ...prev,
                                  [inq.id]: { ...draft, status: e.target.value },
                                }))
                              }
                              className={`${inputBaseClass} md:col-span-3 py-2 text-xs`}
                            >
                              <option value="Open">Open</option>
                              <option value="In Progress">In Progress</option>
                              <option value="Resolved">Resolved</option>
                              <option value="Closed">Closed</option>
                            </select>
                            <button
                              type="button"
                              disabled={adminActionBusyId === inq.id || !draft.message.trim()}
                              onClick={() => handleAdminReplyInquiry(inq)}
                              className="md:col-span-2 px-3 py-2 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white rounded-lg font-semibold"
                            >
                              Reply
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {adminTab === 'accounts' && (
              <section className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-4 py-3">Name</th>
                        <th className="px-4 py-3">Email</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Registered</th>
                        <th className="px-4 py-3">Last Login</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {adminAccounts.map((acc) => (
                        <tr key={acc.id}>
                          <td className="px-4 py-3 font-semibold text-slate-900">{acc.fullName}</td>
                          <td className="px-4 py-3 font-mono text-slate-600">{acc.email}</td>
                          <td className="px-4 py-3">
                            <span className={acc.portalAccessEnabled ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                              {acc.portalAccessEnabled ? 'Enabled' : 'Disabled'}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-500">
                            {acc.createdAt ? new Date(acc.createdAt).toLocaleDateString() : '—'}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-500">
                            {acc.lastLoginAt ? new Date(acc.lastLoginAt).toLocaleString() : '—'}
                          </td>
                        </tr>
                      ))}
                      {adminAccounts.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                            No registered client accounts yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        ) : !authToken ? (
          /* UNAUTHENTICATED CLIENT PORTAL SPLIT (portal.myampcg.online) */
          <div className="grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-slate-200 shadow-xl bg-white items-stretch">
            {/* Left Deep Navy Brand Showcase Panel */}
            <section className="lg:col-span-6 bg-[#0B1526] text-white p-7 sm:p-10 lg:p-12 flex flex-col justify-between gap-8">
              <div className="space-y-7">
                {/* Crisp Fast-Loading Official Brand Logo */}
                <div className="w-full rounded-xl overflow-hidden bg-white p-6 border border-white/15 shadow-2xl flex items-center justify-center">
                  <img
                    src={CLIENT_PORTAL_LOGO_URL}
                    alt="myAMPCG Client Portal Logo"
                    referrerPolicy="no-referrer"
                    onError={handleLogoFallback}
                    className="w-full h-auto max-h-40 object-contain"
                  />
                </div>

                <div className="space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-widest text-sky-400" style={FONT_MONO}>
                    portal.myampcg.online
                  </p>
                  <h1
                    className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white text-balance"
                    style={FONT_DISPLAY}
                  >
                    Client Self-Service &amp; Compliance Portal
                  </h1>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Apply online, track live review progress, submit requested documents, electronically sign packets, and message our support desk.
                  </p>
                </div>

                {/* Hairline-Divided Capability List (Zero Nested Card Boxes) */}
                <div className="divide-y divide-white/10 border-t border-b border-white/10 text-xs">
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <FileText className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-white">Program Application</p>
                        <p className="text-slate-400 mt-0.5">Initial, Recertification, or Report a Change intake.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPortalMode('apply')}
                      className="text-sky-300 hover:text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span>Start</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="py-3.5 flex items-start gap-3">
                    <ClipboardList className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-white">Live Application Status &amp; Checklist</p>
                      <p className="text-slate-400 mt-0.5">Track review stages, corrections, and assigned specialist.</p>
                    </div>
                  </div>

                  <div className="py-3.5 flex items-start gap-3">
                    <Upload className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-white">Document Uploads &amp; E-Signatures</p>
                      <p className="text-slate-400 mt-0.5">Submit verifications and sign pending forms securely online.</p>
                    </div>
                  </div>

                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <MessageSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-white">Compliance Helpdesk Support</p>
                        <p className="text-slate-400 mt-0.5">Direct messaging and ticket tracking without waiting on hold.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPortalMode('helpdesk')}
                      className="text-emerald-300 hover:text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span>Helpdesk</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 pt-1">
                <a
                  href="mailto:helpdesk@myampcg.online"
                  className="text-xs text-slate-400 hover:text-white transition-colors"
                  style={FONT_MONO}
                >
                  helpdesk@myampcg.online
                </a>
                <div className="bg-white rounded-md px-2.5 py-1.5 shrink-0">
                  <img src={EHO_LOGO_URL} alt="Equal Housing Opportunity" className="h-6 w-auto object-contain" />
                </div>
              </div>
            </section>

            {/* Right Clean Authentication Form Panel */}
            <section className="lg:col-span-6 p-7 sm:p-10 lg:p-12 flex flex-col justify-center space-y-6">
              {/* Clean Underline Auth Mode Switcher */}
              <div className="flex items-center gap-5 border-b border-slate-200 overflow-x-auto">
                {(
                  [
                    { id: 'password', label: 'Sign In' },
                    { id: 'claim', label: 'Activate File #' },
                    { id: 'reset', label: 'Reset Password' },
                    { id: 'admin', label: 'Admin' },
                  ] as const
                ).map((modeItem) => {
                  const active = authView === modeItem.id;
                  return (
                    <button
                      key={modeItem.id}
                      type="button"
                      onClick={() => switchAuthView(modeItem.id)}
                      className={`pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'border-blue-700 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {modeItem.label}
                    </button>
                  );
                })}
              </div>

              {authError && (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{authError}</span>
                  </div>
                  {authAccessDisabled && (
                    <button
                      type="button"
                      onClick={() => {
                        if (loginEmail) setInqEmail(loginEmail);
                        setPortalMode('helpdesk');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-semibold transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Contact Compliance Helpdesk</span>
                    </button>
                  )}
                </div>
              )}

              {authNotice && (
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{authNotice}</span>
                </div>
              )}

              {authView === 'password' && (
                <form onSubmit={handlePasswordLogin} className="space-y-5">
                  <div className="space-y-1">
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight" style={FONT_DISPLAY}>
                      Sign in to your account
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Enter the applicant email address and password associated with your file.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="portal-login-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Applicant Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="portal-login-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="applicant@example.com"
                        className={`${inputBaseClass} pl-10`}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="portal-login-password" className="block text-xs font-semibold text-slate-700">
                        Portal Password
                      </label>
                      <button
                        type="button"
                        onClick={() => switchAuthView('reset')}
                        className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
                      <MaskedLoginInput
                        id="portal-login-password"
                        required
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        onKeyDown={handlePasswordKeyEvent}
                        onKeyUp={handlePasswordKeyEvent}
                        placeholder="********"
                        className={`${inputBaseClass} pl-10 pr-4`}
                      />
                    </div>
                    {isCapsLockOn && (
                      <p className="text-[11px] font-medium text-amber-700 mt-1.5">Caps Lock is currently turned on.</p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>{authLoading ? 'Signing In...' : 'Sign In'}</span>
                    {!authLoading && <ArrowRight className="w-4 h-4" />}
                  </button>

                  <p className="text-xs text-slate-500 text-center pt-1">
                    Submitted a Program Application without a password?{' '}
                    <button
                      type="button"
                      onClick={() => switchAuthView('claim')}
                      className="font-semibold text-blue-700 hover:underline"
                    >
                      Activate with your File #
                    </button>
                  </p>
                </form>
              )}

              {authView === 'claim' && (
                <form onSubmit={handleClaimAccount} className="space-y-5">
                  <div className="space-y-1">
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight" style={FONT_DISPLAY}>
                      Activate portal access
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Verify your Email, Confirmation File #, and Head of Household Legal Last Name to create your password.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="claim-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Applicant Email *
                      </label>
                      <input
                        id="claim-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="applicant@example.com"
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="claim-file" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Confirmation File # *
                      </label>
                      <input
                        id="claim-file"
                        required
                        value={claimFileNumber}
                        onChange={(e) => setClaimFileNumber(e.target.value)}
                        placeholder="CF-123456"
                        style={FONT_MONO}
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="claim-lastname" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Legal Last Name *
                      </label>
                      <input
                        id="claim-lastname"
                        required
                        value={claimLastName}
                        onChange={(e) => setClaimLastName(e.target.value)}
                        placeholder="Last Name"
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="claim-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Create Password (6+ chars) *
                      </label>
                      <MaskedLoginInput
                        id="claim-password"
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={claimNewPassword}
                        onChange={(e) => setClaimNewPassword(e.target.value)}
                        onKeyDown={handlePasswordKeyEvent}
                        onKeyUp={handlePasswordKeyEvent}
                        placeholder="********"
                        className={inputBaseClass}
                      />
                    </div>
                  </div>
                  {isCapsLockOn && (
                    <p className="text-[11px] font-medium text-amber-700 -mt-2">Caps Lock is currently turned on.</p>
                  )}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    {authLoading ? 'Activating Account...' : 'Activate & Sign In'}
                  </button>
                </form>
              )}

              {authView === 'reset' && (
                <form
                  onSubmit={resetCodeRequested ? handleCompleteReset : handleRequestResetCode}
                  className="space-y-5"
                >
                  <div className="space-y-1">
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight" style={FONT_DISPLAY}>
                      Reset portal password
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Request a 6-digit verification code emailed to your applicant address on file.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="reset-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Applicant Email *
                      </label>
                      <input
                        id="reset-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="applicant@example.com"
                        className={inputBaseClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="reset-file" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Confirmation File # *
                      </label>
                      <input
                        id="reset-file"
                        required
                        value={resetFileNumber}
                        onChange={(e) => setResetFileNumber(e.target.value)}
                        placeholder="CF-123456"
                        style={FONT_MONO}
                        className={inputBaseClass}
                      />
                    </div>
                  </div>

                  {resetCodeRequested && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="reset-code" className="block text-xs font-semibold text-slate-700 mb-1.5">
                          6-Digit Verification Code *
                        </label>
                        <MaskedLoginInput
                          id="reset-code"
                          required
                          inputMode="numeric"
                          value={resetCode}
                          onChange={(e) => setResetCode(e.target.value)}
                          placeholder="******"
                          style={FONT_MONO}
                          className={inputBaseClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="reset-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                          New Password (6+ chars) *
                        </label>
                        <MaskedLoginInput
                          id="reset-password"
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={resetNewPassword}
                          onChange={(e) => setResetNewPassword(e.target.value)}
                          onKeyDown={handlePasswordKeyEvent}
                          onKeyUp={handlePasswordKeyEvent}
                          placeholder="********"
                          className={inputBaseClass}
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 px-4 bg-[#0B1526] hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>
                      {authLoading
                        ? 'Processing...'
                        : resetCodeRequested
                        ? 'Verify Code & Reset Password'
                        : 'Email Verification Code'}
                    </span>
                  </button>
                </form>
              )}

              {authView === 'admin' && (
                <form
                  onSubmit={adminStatus.canClaimSetup ? handleAdminSetup : handleAdminLogin}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight" style={FONT_DISPLAY}>
                      {adminStatus.canClaimSetup
                        ? 'Claim Client Portal Admin'
                        : 'Client Portal Admin Sign In'}
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {adminStatus.canClaimSetup
                        ? 'No admin password is configured yet. Create the administrator account to manage client portal access, invites, and inquiries.'
                        : 'Sign in with your administrator credentials to manage client applications, access toggles, invites, and helpdesk inquiries.'}
                    </p>
                  </div>

                  {adminStatus.canClaimSetup && (
                    <div>
                      <label htmlFor="admin-setup-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Administrator Name
                      </label>
                      <input
                        id="admin-setup-name"
                        value={adminNameInput}
                        onChange={(e) => setAdminNameInput(e.target.value)}
                        placeholder="Portal Administrator"
                        className={inputBaseClass}
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="admin-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Admin Email Address *
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="admin-email"
                        type="email"
                        required
                        autoComplete="username"
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder={adminStatus.adminEmailHint || 'admin@myampcg.online'}
                        className={`${inputBaseClass} pl-10`}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {adminStatus.canClaimSetup ? 'Create Admin Password (8+ chars) *' : 'Admin Password *'}
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
                      <MaskedLoginInput
                        id="admin-password"
                        required
                        minLength={adminStatus.canClaimSetup ? 8 : 1}
                        autoComplete={adminStatus.canClaimSetup ? 'new-password' : 'current-password'}
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        onKeyDown={handlePasswordKeyEvent}
                        onKeyUp={handlePasswordKeyEvent}
                        placeholder="********"
                        className={`${inputBaseClass} pl-10 pr-4`}
                      />
                    </div>
                  </div>

                  {adminStatus.canClaimSetup && (
                    <div>
                      <label htmlFor="admin-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Confirm Admin Password *
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
                        <MaskedLoginInput
                          id="admin-confirm-password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={adminConfirmPassword}
                          onChange={(e) => setAdminConfirmPassword(e.target.value)}
                          placeholder="********"
                          className={`${inputBaseClass} pl-10 pr-4`}
                        />
                      </div>
                    </div>
                  )}

                  {isCapsLockOn && (
                    <p className="text-[11px] font-medium text-amber-700">Caps Lock is currently turned on.</p>
                  )}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 px-4 bg-[#0B1526] hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4 text-sky-300" />
                    <span>
                      {authLoading
                        ? 'Authenticating...'
                        : adminStatus.canClaimSetup
                        ? 'Create Admin Account & Sign In'
                        : 'Sign In to Admin Console'}
                    </span>
                  </button>
                </form>
              )}

              <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>Need assistance accessing your file?</span>
                <button
                  type="button"
                  onClick={() => setPortalMode('helpdesk')}
                  className="font-semibold text-slate-800 hover:text-blue-700 transition-colors"
                >
                  Open Helpdesk &rarr;
                </button>
              </div>
            </section>
          </div>
        ) : (
          /* AUTHENTICATED CLIENT WORKSPACE (Sidebar + Main Canvas) */
          <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-6 lg:gap-8 items-start">
            {/* Desktop Left Sidebar Navigation */}
            <aside className="hidden lg:flex flex-col sticky top-24 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="p-5 bg-[#0B1526] text-white space-y-3">
                <div className="w-full rounded-lg overflow-hidden bg-white p-3 border border-white/15 flex items-center justify-center">
                  <img
                    src={CLIENT_PORTAL_LOGO_URL}
                    alt="myAMPCG Client Portal"
                    referrerPolicy="no-referrer"
                    onError={handleLogoFallback}
                    className="w-full h-auto max-h-16 object-contain"
                  />
                </div>
                <div className="flex items-center gap-2.5 pt-1 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                    <UserIcon className="w-4 h-4 text-sky-300" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">
                      {selectedApplication?.clientName || clientIdentity?.name}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate tabular-nums" style={FONT_MONO}>
                      {selectedApplication?.clientFileNumber || 'No File #'}
                    </p>
                  </div>
                </div>
              </div>

              {applications.length > 1 && (
                <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Active Application</label>
                  <select
                    value={selectedApplication?.id || ''}
                    onChange={(e) => setSelectedAppId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs font-semibold bg-white focus:outline-none focus:border-blue-600"
                  >
                    {applications.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.clientFileNumber} — {a.programName || 'Application'}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <nav aria-label="Workspace Sections" className="p-3 space-y-1">
                {workspaceTabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`w-full px-3.5 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                        active
                          ? 'bg-blue-50 text-blue-800'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5 truncate">
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                        <span className="truncate">{tab.label}</span>
                      </span>
                      {tab.count !== null && (
                        <span
                          className={`text-[11px] tabular-nums ${
                            active ? 'text-blue-700 font-bold' : 'text-slate-400'
                          }`}
                          style={FONT_MONO}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>

              <div className="p-3 border-t border-slate-100 space-y-1">
                <button
                  type="button"
                  onClick={() => refreshPortalData()}
                  className="w-full px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 flex items-center gap-2.5 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
                  <span>Refresh Status</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPortalMode('apply')}
                  className="w-full px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 flex items-center gap-2.5 transition-colors"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  <span>New Program Application</span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full px-3.5 py-2 rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-50 flex items-center gap-2.5 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </aside>

            {/* Main Workspace Canvas */}
            <div className="space-y-6 min-w-0">
              {/* Top File Identity Header */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider" style={FONT_MONO}>
                    Applicant Self-Service File
                  </p>
                  <h1
                    className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight truncate"
                    style={FONT_DISPLAY}
                  >
                    {selectedApplication?.clientName || clientIdentity?.name}
                  </h1>
                  <p className="text-xs text-slate-500 tabular-nums" style={FONT_MONO}>
                    File # {selectedApplication?.clientFileNumber || 'N/A'} ·{' '}
                    {selectedApplication?.programName || 'Housing Program'} ·{' '}
                    <span className={`font-semibold ${getStatusTextClass(selectedApplication?.status || '')}`}>
                      {selectedApplication?.status || 'Submitted'}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {applications.length > 1 && (
                    <select
                      value={selectedApplication?.id || ''}
                      onChange={(e) => setSelectedAppId(e.target.value)}
                      className="lg:hidden px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
                    >
                      {applications.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.clientFileNumber} — {a.programName || 'Application'}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => refreshPortalData()}
                    className="px-3.5 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              {/* Mobile/Tablet Section Tabs */}
              <div className="lg:hidden flex items-center gap-5 border-b border-slate-200 overflow-x-auto">
                {workspaceTabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`pb-3 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                        active ? 'border-blue-700 text-slate-900' : 'border-transparent text-slate-500'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                      {tab.count !== null && (
                        <span className="text-[11px] tabular-nums opacity-75" style={FONT_MONO}>
                          ({tab.count})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* OVERVIEW TAB */}
              {selectedApplication && activeTab === 'overview' && (
                <div className="space-y-6">
                  {/* Live Progress Stepper */}
                  <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-slate-900" style={FONT_DISPLAY}>
                        Application Review Progress
                      </h2>
                      <span className="text-xs text-slate-500 tabular-nums" style={FONT_MONO}>
                        Submitted{' '}
                        {selectedApplication.submittedAt
                          ? new Date(selectedApplication.submittedAt).toLocaleString()
                          : selectedApplication.certificationDate || 'On File'}
                      </span>
                    </div>

                    {String(selectedApplication.status).toLowerCase().includes('cancel') ||
                    String(selectedApplication.status).toLowerCase().includes('denied') ? (
                      <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-900 space-y-1">
                        <p className="font-bold">Status: {selectedApplication.status}</p>
                        {selectedApplication.cancellationReason && (
                          <p className="text-xs text-rose-800">{selectedApplication.cancellationReason}</p>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 sm:gap-2">
                        {STATUS_STEPS.map((step, idx) => {
                          const currentIdx = getStatusStepIndex(selectedApplication.status);
                          const completed = idx < currentIdx;
                          const isCurrent = idx === currentIdx;
                          return (
                            <div key={step} className="relative flex sm:flex-col items-center sm:items-start gap-3">
                              <div className="flex items-center w-auto sm:w-full">
                                <div
                                  className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${
                                    completed
                                      ? 'bg-blue-700 text-white'
                                      : isCurrent
                                      ? 'bg-[#0B1526] text-white ring-4 ring-blue-100'
                                      : 'bg-slate-100 text-slate-400 border border-slate-200'
                                  }`}
                                  style={FONT_MONO}
                                >
                                  {completed ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                                </div>
                                {idx < STATUS_STEPS.length - 1 && (
                                  <div
                                    className={`hidden sm:block h-0.5 flex-1 mx-2 ${
                                      idx < currentIdx ? 'bg-blue-700' : 'bg-slate-200'
                                    }`}
                                  />
                                )}
                              </div>
                              <div>
                                <p
                                  className={`text-xs font-semibold leading-snug ${
                                    completed || isCurrent ? 'text-slate-900' : 'text-slate-400'
                                  }`}
                                >
                                  {step}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {selectedApplication.complianceCorrectionNotes && (
                      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
                        <p className="font-bold">Compliance Corrections Requested</p>
                        <p className="leading-relaxed">{selectedApplication.complianceCorrectionNotes}</p>
                        {Array.isArray(selectedApplication.complianceCorrectionItems) &&
                          selectedApplication.complianceCorrectionItems.length > 0 && (
                            <ul className="list-disc pl-5 space-y-1">
                              {selectedApplication.complianceCorrectionItems.map((ci) => (
                                <li key={ci.id}>
                                  {ci.text}{' '}
                                  <span className="font-semibold">
                                    {ci.isComplete ? '(Completed)' : '(Action Needed)'}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                      </div>
                    )}
                  </section>

                  {/* Single-Elevation Summary Band */}
                  <section className="bg-white border border-slate-200 rounded-2xl shadow-sm grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                    <div className="p-5 space-y-1">
                      <p className="text-xs font-medium text-slate-500">Development &amp; Unit</p>
                      <p className="text-sm font-bold text-slate-900">
                        {selectedApplication.ticData?.propertyName || 'Pending Property Assignment'}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums" style={FONT_MONO}>
                        Unit #{selectedApplication.ticData?.unitNumber || 'TBD'} ·{' '}
                        {selectedApplication.ticData?.bedrooms || '1'} BR
                      </p>
                    </div>

                    <div className="p-5 space-y-1">
                      <p className="text-xs font-medium text-slate-500">Assigned Reviewing Agent</p>
                      <p className="text-sm font-bold text-slate-900">
                        {selectedApplication.reviewedByAgentName || 'Awaiting Assignment'}
                      </p>
                      <p className="text-xs text-slate-500 truncate" style={FONT_MONO}>
                        {selectedApplication.reviewedByAgentEmail || 'helpdesk@myampcg.online'}
                      </p>
                    </div>

                    <div className="p-5 space-y-1">
                      <p className="text-xs font-medium text-slate-500">Screening &amp; Signatures</p>
                      <p
                        className={`text-sm font-bold ${
                          selectedApplication.allFormsSigned ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {selectedApplication.allFormsSigned ? 'All Forms Signed' : 'Signature Action Available'}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums" style={FONT_MONO}>
                        Screening:{' '}
                        {selectedApplication.creditCheck
                          ? `${selectedApplication.creditCheck.status.toUpperCase()} (${selectedApplication.creditCheck.riskLevel})`
                          : 'Pending'}
                      </p>
                    </div>
                  </section>

                  {/* Certification Checklist Status */}
                  <section className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-slate-900" style={FONT_DISPLAY}>
                        Certification Checklist
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('documents')}
                        className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
                      >
                        Upload Supporting Document &rarr;
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {(selectedApplication.certificationChecklist || []).length === 0 ? (
                        <div className="p-8 text-center text-slate-500">No checklist items listed on file yet.</div>
                      ) : (
                        (selectedApplication.certificationChecklist || []).map((item) => {
                          const isIdItem = Boolean(item.requiresUpload || item.key === PROOF_OF_ID_CHECKLIST_KEY);
                          const isPolicyItem = POST_SUBMIT_POLICY_DOCUMENTS.some((p) => p.key === item.key);
                          const signed = Boolean(selectedApplication.documentSignatures?.[item.key]);
                          const matchingAttachment = selectedApplication.generatedAttachments?.find(
                            (a) => a.key === item.key
                          );
                          const idUploaded = isIdItem && Boolean(matchingAttachment);
                          const isNotStarted = isIdItem
                            ? !idUploaded
                            : item.status === 'Not yet started' && !signed;
                          const reviewUrl = !signed && item.sourcePdfUrl ? item.sourcePdfUrl : undefined;
                          return (
                            <div
                              key={item.key}
                              className={`px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                                isNotStarted ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-slate-50/70'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="text-slate-400 mr-1.5 tabular-nums" style={FONT_MONO}>
                                    {String(item.order).padStart(2, '0')}
                                  </span>
                                  {isIdItem && <Lock className="w-3.5 h-3.5 text-emerald-700 mr-1 shrink-0" />}
                                  <span className="font-semibold text-slate-900">{item.title}</span>
                                  <span className="text-slate-400 ml-1">· {item.category}</span>
                                </div>
                                {item.description && isNotStarted && (
                                  <p className="text-[11px] text-slate-600 mt-0.5 ml-6">{item.description}</p>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs tabular-nums" style={FONT_MONO}>
                                {isIdItem ? (
                                  idUploaded ? (
                                    <span className="px-2 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-800 font-semibold inline-flex items-center gap-1">
                                      <ShieldCheck className="w-3 h-3" />
                                      Uploaded (Encrypted)
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 font-semibold">
                                      Not yet started
                                    </span>
                                  )
                                ) : isNotStarted ? (
                                  <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 font-semibold">
                                    Not yet started
                                  </span>
                                ) : (
                                  <>
                                    <span className={item.included ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
                                      {item.status}
                                    </span>
                                    {item.included && item.key !== 'all_docs_signed_by_client' && (
                                      <span className={signed ? 'text-emerald-700' : 'text-amber-700'}>
                                        · {signed ? 'Signed' : 'Unsigned'}
                                      </span>
                                    )}
                                  </>
                                )}
                                {reviewUrl ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewDoc({
                                        title: item.title,
                                        filename: item.filename || `${item.key}.pdf`,
                                        url: reviewUrl,
                                        mimeType: 'application/pdf',
                                      })
                                    }
                                    className="px-2.5 py-1 border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50 font-semibold whitespace-nowrap"
                                    style={FONT_BODY}
                                  >
                                    Review PDF
                                  </button>
                                ) : matchingAttachment ? (
                                  <button
                                    type="button"
                                    onClick={() => handleViewAttachment(matchingAttachment)}
                                    className="px-2.5 py-1 border border-slate-200 bg-white rounded-lg text-slate-700 hover:bg-slate-50 font-semibold whitespace-nowrap"
                                    style={FONT_BODY}
                                  >
                                    {isIdItem ? 'Preview' : 'View PDF'}
                                  </button>
                                ) : null}
                                {isIdItem ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setUploadChecklistKey(PROOF_OF_ID_CHECKLIST_KEY);
                                      setUploadTitle(item.title);
                                      setActiveTab('documents');
                                    }}
                                    className="px-2.5 py-1 bg-blue-700 hover:bg-blue-800 text-white rounded-lg font-semibold whitespace-nowrap"
                                    style={FONT_BODY}
                                  >
                                    {idUploaded ? 'Replace ID' : 'Upload ID'}
                                  </button>
                                ) : item.included && !signed && item.key !== 'all_docs_signed_by_client' ? (
                                  <button
                                    type="button"
                                    disabled={isPolicyItem && !hasUploadedProofOfId}
                                    title={isPolicyItem && !hasUploadedProofOfId ? 'Upload Proof of Identification first' : undefined}
                                    onClick={() => {
                                      setSelectedSignDocKey(item.key);
                                      setActiveTab('sign');
                                    }}
                                    className="px-2.5 py-1 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600 text-white rounded-lg font-semibold whitespace-nowrap"
                                    style={FONT_BODY}
                                  >
                                    {isPolicyItem && !hasUploadedProofOfId ? 'Upload ID First' : 'Review & Sign'}
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </section>

                  {/* Application Review Summary & Packet Actions */}
                  {(() => {
                    const combinedPacketDoc = (selectedApplication.generatedAttachments || []).find(
                      (a) => a.isCombinedPacket || a.key === 'combined_packet'
                    );
                    const members = selectedApplication.ticData?.householdMembers || [];
                    const annualInc = Number(selectedApplication.ticData?.annualIncome || 0);
                    const totalAssets = Number(selectedApplication.ticData?.totalAssets || 0);
                    const sub = selectedApplication.submitterInfo || selectedApplication.ticData?.submitterInfo;
                    const tos = selectedApplication.tosAgreement || selectedApplication.ticData?.tosAgreement;

                    return (
                      <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
                        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                          <div>
                            <h2 className="text-base font-bold text-slate-900" style={FONT_DISPLAY}>
                              Application Review Summary
                            </h2>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {selectedApplication.certificationType ||
                                selectedApplication.ticData?.applicationType ||
                                'Annual'}{' '}
                              ·{' '}
                              <span style={FONT_MONO}>{selectedApplication.email || clientIdentity?.email}</span>
                            </p>
                          </div>
                          {combinedPacketDoc && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleViewAttachment(combinedPacketDoc)}
                                className="px-3.5 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Preview Packet</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadAttachment(combinedPacketDoc)}
                                className="px-3.5 py-2 bg-[#0B1526] hover:bg-slate-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download Packet</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
                          <div>
                            <span className="block text-xs text-slate-500">Household Size</span>
                            <span className="text-lg font-bold text-slate-900 tabular-nums" style={FONT_MONO}>
                              {selectedApplication.ticData?.householdSize || members.length || 1}
                            </span>
                          </div>
                          <div>
                            <span className="block text-xs text-slate-500">Gross Annual Income</span>
                            <span className="text-lg font-bold text-slate-900 tabular-nums" style={FONT_MONO}>
                              ${annualInc.toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="block text-xs text-slate-500">Total Household Assets</span>
                            <span className="text-lg font-bold text-slate-900 tabular-nums" style={FONT_MONO}>
                              ${totalAssets.toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="block text-xs text-slate-500">Terms &amp; Submitter</span>
                            <span className="text-sm font-semibold text-slate-900 block mt-1">
                              {tos?.accepted ? 'TOS Verified' : 'On File'} ·{' '}
                              {sub?.submitterName || selectedApplication.clientName}
                            </span>
                          </div>
                        </div>

                        {members.length > 0 && (
                          <div className="border-t border-slate-100 pt-4">
                            <p className="text-xs font-semibold text-slate-500 mb-3">
                              Household Roster ({members.length})
                            </p>
                            <div className="divide-y divide-slate-100 text-xs">
                              {members.map((m, idx) => (
                                <div
                                  key={m.id || idx}
                                  className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                                >
                                  <span className="font-semibold text-slate-900">
                                    {[m.firstName, m.lastName].filter(Boolean).join(' ') || `Member #${idx + 1}`}
                                  </span>
                                  <span className="text-slate-500 text-[11px] tabular-nums" style={FONT_MONO}>
                                    {m.relationship || (idx === 0 ? 'HEAD' : 'Member')} · DOB {m.dob || '—'} · Student{' '}
                                    {m.studentStatus || 'NA'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </section>
                    );
                  })()}
                </div>
              )}

              {/* DOCUMENTS TAB */}
              {selectedApplication && activeTab === 'documents' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                    <div className="border-b border-slate-100 pb-4">
                      <h2
                        className="text-base font-bold text-slate-900 flex items-center gap-2"
                        style={FONT_DISPLAY}
                      >
                        <Upload className="w-4 h-4 text-blue-700" />
                        Upload Supporting Document
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        PDF, PNG, JPEG, or WEBP up to 10 MB. Uploaded files sync directly to your compliance file.
                      </p>
                    </div>

                    {uploadFeedback && (
                      <div
                        className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                          uploadFeedback.type === 'success'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                        }`}
                      >
                        {uploadFeedback.type === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        )}
                        <span>{uploadFeedback.text}</span>
                      </div>
                    )}

                    <form onSubmit={handleSubmitDocumentUpload} className="space-y-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Checklist Item (Optional)
                        </label>
                        <select
                          value={uploadChecklistKey}
                          onChange={(e) => {
                            setUploadChecklistKey(e.target.value);
                            const matched = selectedApplication.certificationChecklist?.find(
                              (c) => c.key === e.target.value
                            );
                            if (matched) setUploadTitle(matched.title);
                          }}
                          className={inputBaseClass}
                        >
                          <option value="">General Supporting Document (ID, Paystub, Utility Bill...)</option>
                          {(selectedApplication.certificationChecklist || []).map((item) => (
                            <option key={item.key} value={item.key}>
                              #{item.order} {item.title} ({item.status})
                            </option>
                          ))}
                        </select>
                      </div>

                      {uploadChecklistKey === PROOF_OF_ID_CHECKLIST_KEY && (
                        <>
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 flex items-start gap-2">
                            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                            <span>
                              <strong>Encrypted Identity Storage:</strong> Protected with AES-256-GCM encryption at rest, private authenticated access only, and never emailed or bundled in general packets.
                            </span>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                              ID Document Type *
                            </label>
                            <select
                              value={uploadIdDocType}
                              onChange={(e) => setUploadIdDocType(e.target.value)}
                              className={inputBaseClass}
                            >
                              {ID_DOCUMENT_TYPE_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">Document Title *</label>
                        <input
                          required
                          value={uploadTitle}
                          onChange={(e) => setUploadTitle(e.target.value)}
                          placeholder="e.g. Photo ID, Recent Paystub, Lease Agreement"
                          className={inputBaseClass}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">Select File *</label>
                        <input
                          ref={uploadInputRef}
                          type="file"
                          required
                          accept=".pdf,image/png,image/jpeg,image/webp"
                          onChange={handleSelectUploadFile}
                          className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100 cursor-pointer"
                        />
                        {uploadFile && (
                          <p className="text-xs text-slate-600 mt-1.5 tabular-nums" style={FONT_MONO}>
                            Ready: {uploadFile.name} ({Math.round(uploadFile.size / 1024)} KB)
                          </p>
                        )}
                      </div>

                      {uploadChecklistKey === PROOF_OF_ID_CHECKLIST_KEY && (
                        <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={uploadIdConsent}
                            onChange={(e) => setUploadIdConsent(e.target.checked)}
                            className="mt-0.5 w-4 h-4 text-blue-600 rounded border-slate-300"
                          />
                          <span>
                            I consent to encrypted storage of my identification document solely for program eligibility verification.
                          </span>
                        </label>
                      )}

                      <button
                        type="submit"
                        disabled={
                          isUploading ||
                          !uploadFile ||
                          (uploadChecklistKey === PROOF_OF_ID_CHECKLIST_KEY && !uploadIdConsent)
                        }
                        className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg transition-colors"
                      >
                        {isUploading
                          ? 'Uploading...'
                          : uploadChecklistKey === PROOF_OF_ID_CHECKLIST_KEY
                          ? 'Upload ID Securely'
                          : 'Upload Document to File'}
                      </button>
                    </form>
                  </section>

                  <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                      <h2 className="text-base font-bold text-slate-900" style={FONT_DISPLAY}>
                        Documents on File ({selectedApplication.generatedAttachments?.length || 0})
                      </h2>
                      <span className="text-xs text-slate-500 tabular-nums" style={FONT_MONO}>
                        {selectedApplication.clientFileNumber}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {(selectedApplication.generatedAttachments || []).length === 0 ? (
                        <div className="p-10 text-center text-slate-500">
                          No documents attached yet. Use the upload form to submit files.
                        </div>
                      ) : (
                        (selectedApplication.generatedAttachments || []).map((doc) => (
                          <div
                            key={doc.id}
                            className="px-6 py-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                                {(doc.isSensitivePii || doc.storageEncrypted || doc.key === PROOF_OF_ID_CHECKLIST_KEY) && (
                                  <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                )}
                                <span className="truncate">{doc.title || doc.filename}</span>
                              </p>
                              <p className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums" style={FONT_MONO}>
                                {doc.filename} · {Math.max(1, Math.round((doc.size || 0) / 1024))} KB
                                {doc.uploadDate ? ` · ${doc.uploadDate}` : ''}
                                {doc.storageEncrypted ? ' · Encrypted (AES-256-GCM)' : doc.uploadedByClient ? ' · Client Upload' : ''}
                                {doc.sha256Checksum ? ` · ref ${doc.sha256Checksum}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleViewAttachment(doc)}
                                disabled={loadingAttachmentId === doc.id}
                                className="px-3 py-1.5 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{loadingAttachmentId === doc.id ? 'Loading' : 'View'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadAttachment(doc)}
                                disabled={loadingAttachmentId === doc.id}
                                className="px-3 py-1.5 bg-[#0B1526] hover:bg-slate-800 text-white rounded-lg font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download</span>
                              </button>
                              {(doc.uploadedByClient || doc.key === PROOF_OF_ID_CHECKLIST_KEY) && (
                                <button
                                  type="button"
                                  disabled={deletingDocId === doc.id}
                                  onClick={() => handleDeleteUploadedDoc(doc)}
                                  className="px-2.5 py-1.5 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                                  title="Remove uploaded document"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>{deletingDocId === doc.id ? '...' : 'Remove'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </section>
                </div>
              )}

              {/* E-SIGNATURE TAB */}
              {selectedApplication && activeTab === 'sign' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                    <div className="border-b border-slate-100 pb-4">
                      <h2
                        className="text-base font-bold text-slate-900 flex items-center gap-2"
                        style={FONT_DISPLAY}
                      >
                        <PenTool className="w-4 h-4 text-blue-700" />
                        Electronic Signature Capture
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        Draw your signature below to execute pending certification forms and recompile your packet.
                      </p>
                    </div>

                    {signFeedback && (
                      <div
                        className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                          signFeedback.type === 'success'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                        }`}
                      >
                        {signFeedback.type === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        )}
                        <span>{signFeedback.text}</span>
                      </div>
                    )}

                    {!hasUploadedProofOfId && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong>Action Required First:</strong> Upload your encrypted Proof of Identification before signing the House Rules and Policies.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setUploadChecklistKey(PROOF_OF_ID_CHECKLIST_KEY);
                            setUploadTitle('Proof of Identification (Government-Issued Photo ID)');
                            setActiveTab('documents');
                          }}
                          className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded-lg font-semibold whitespace-nowrap"
                        >
                          Upload ID Now
                        </button>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Apply Signature To</label>
                      <select
                        value={selectedSignDocKey}
                        onChange={(e) => setSelectedSignDocKey(e.target.value)}
                        className={inputBaseClass}
                      >
                        <option value="ALL_UNSIGNED">All Unsigned / Pending Required Documents</option>
                        {(selectedApplication.certificationChecklist || [])
                          .filter((c) => c.included && !c.requiresUpload && c.key !== PROOF_OF_ID_CHECKLIST_KEY && c.key !== 'all_docs_signed_by_client')
                          .map((item) => (
                            <option key={item.key} value={item.key}>
                              #{item.order} {item.title}{' '}
                              {selectedApplication.documentSignatures?.[item.key] ? '(Signed)' : '(Needs Signature)'}
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Draw Applicant E-Signature *
                      </label>
                      <div className="border border-slate-300 rounded-xl overflow-hidden bg-slate-50">
                        <SignaturePad ref={sigPadRef} />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => sigPadRef.current?.clear()}
                        className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        Clear Pad
                      </button>
                      <button
                        type="button"
                        disabled={isSigning}
                        onClick={handleSignDocuments}
                        className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors"
                      >
                        <FileCheck2 className="w-4 h-4" />
                        <span>{isSigning ? 'Recording Signature...' : 'Apply E-Signature'}</span>
                      </button>
                    </div>
                  </section>

                  <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200">
                      <h2 className="text-base font-bold text-slate-900" style={FONT_DISPLAY}>
                        Document Signature Status
                      </h2>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {(selectedApplication.certificationChecklist || [])
                        .filter((c) => c.included)
                        .map((item) => {
                          const isIdItem = Boolean(item.requiresUpload || item.key === PROOF_OF_ID_CHECKLIST_KEY);
                          const isPolicyItem = POST_SUBMIT_POLICY_DOCUMENTS.some((p) => p.key === item.key);
                          const sigUrl = selectedApplication.documentSignatures?.[item.key];
                          const sigDate = selectedApplication.documentSignatureDates?.[item.key];
                          const matchingAttachment = selectedApplication.generatedAttachments?.find(
                            (a) => a.key === item.key
                          );
                          return (
                            <div
                              key={item.key}
                              className="px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                                  {isIdItem && <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                                  <span className="truncate">#{item.order} {item.title}</span>
                                </p>
                                <p className="text-[11px] mt-0.5 tabular-nums" style={FONT_MONO}>
                                  {isIdItem ? (
                                    matchingAttachment ? (
                                      <span className="text-emerald-700 font-semibold">
                                        Uploaded (Encrypted) {matchingAttachment.uploadDate ? `on ${matchingAttachment.uploadDate}` : ''}
                                      </span>
                                    ) : (
                                      <span className="text-amber-800 font-semibold">Not yet started — Encrypted Upload Required</span>
                                    )
                                  ) : sigUrl ? (
                                    <span className="text-emerald-700 font-semibold">
                                      Signed {sigDate ? `on ${sigDate}` : ''}
                                    </span>
                                  ) : item.status === 'Not yet started' ? (
                                    <span className="text-amber-800 font-semibold">Not yet started — Review &amp; Sign Required</span>
                                  ) : (
                                    <span className="text-amber-700 font-semibold">Pending Signature</span>
                                  )}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {matchingAttachment ? (
                                  <button
                                    type="button"
                                    onClick={() => handleViewAttachment(matchingAttachment)}
                                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold whitespace-nowrap transition-colors"
                                  >
                                    Preview
                                  </button>
                                ) : item.sourcePdfUrl ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewDoc({
                                        title: item.title,
                                        filename: item.filename || `${item.key}.pdf`,
                                        url: item.sourcePdfUrl!,
                                        mimeType: 'application/pdf',
                                      })
                                    }
                                    className="px-2.5 py-1.5 border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50 font-semibold whitespace-nowrap transition-colors"
                                  >
                                    Review PDF
                                  </button>
                                ) : null}
                                {isIdItem ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setUploadChecklistKey(PROOF_OF_ID_CHECKLIST_KEY);
                                      setUploadTitle(item.title);
                                      setActiveTab('documents');
                                    }}
                                    className="px-2.5 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded-lg font-semibold whitespace-nowrap transition-colors"
                                  >
                                    {matchingAttachment ? 'Replace ID' : 'Upload ID'}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isPolicyItem && !hasUploadedProofOfId}
                                    onClick={() => setSelectedSignDocKey(item.key)}
                                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:bg-slate-100 disabled:text-slate-400 text-slate-800 rounded-lg font-semibold whitespace-nowrap transition-colors"
                                  >
                                    {isPolicyItem && !hasUploadedProofOfId ? 'ID Required' : 'Select'}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </section>
                </div>
              )}

              {/* INQUIRIES TAB */}
              {activeTab === 'inquiries' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                    <div className="border-b border-slate-100 pb-4 flex items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold text-slate-900" style={FONT_DISPLAY}>
                          Submit Support Inquiry
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums" style={FONT_MONO}>
                          Linked to File # {selectedApplication?.clientFileNumber || 'N/A'}
                        </p>
                      </div>
                      <img
                        src={HELPDESK_SHIELD_LOGO}
                        alt="myAMPCG Helpdesk"
                        referrerPolicy="no-referrer"
                        onError={handleLogoFallback}
                        className="h-9 w-auto object-contain shrink-0"
                      />
                    </div>

                    {inquiryFeedback && (
                      <div
                        className={`p-3.5 rounded-xl border text-xs ${
                          inquiryFeedback.type === 'success'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                        }`}
                      >
                        {inquiryFeedback.text}
                      </div>
                    )}

                    <form onSubmit={handleSubmitInquiry} className="space-y-4">
                      <div className="grid grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Category</label>
                          <select
                            value={inqCategory}
                            onChange={(e) => setInqCategory(e.target.value as HelpdeskCategory)}
                            className={inputBaseClass}
                          >
                            <option value="Client Support">Client Support</option>
                            <option value="General">General</option>
                            <option value="Billing">Billing</option>
                            <option value="Agent Support">Agent Support</option>
                            <option value="IT">Technical Support</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Priority</label>
                          <select
                            value={inqPriority}
                            onChange={(e) => setInqPriority(e.target.value as any)}
                            className={inputBaseClass}
                          >
                            <option value="Low">Low</option>
                            <option value="Medium">Medium</option>
                            <option value="High">High</option>
                            <option value="Urgent">Urgent</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">Subject *</label>
                        <input
                          required
                          value={inqSubject}
                          onChange={(e) => setInqSubject(e.target.value)}
                          placeholder="Question about status, documents, or appointment"
                          className={inputBaseClass}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">Message *</label>
                        <textarea
                          required
                          rows={4}
                          value={inqMessage}
                          onChange={(e) => setInqMessage(e.target.value)}
                          placeholder="Enter details for our support staff..."
                          className={`${inputBaseClass} resize-none`}
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isSendingInquiry}
                        className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Send className="w-4 h-4" />
                        <span>{isSendingInquiry ? 'Sending...' : 'Send Inquiry to Helpdesk'}</span>
                      </button>
                    </form>
                  </section>

                  <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                    <h2
                      className="text-base font-bold text-slate-900 border-b border-slate-100 pb-4"
                      style={FONT_DISPLAY}
                    >
                      My Helpdesk Inquiries ({inquiries.length})
                    </h2>
                    {inquiries.length === 0 ? (
                      <p className="text-xs text-slate-500 py-8 text-center">
                        No inquiries submitted yet. Use the form to contact Support Staff.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200">
                        {inquiries.map((inq) => (
                          <div key={inq.id} className="py-4 first:pt-0 last:pb-0 space-y-3">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-slate-900 truncate">{inq.subject}</p>
                                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums" style={FONT_MONO}>
                                  {inq.inquiryNumber} · {inq.category} · {inq.priority}
                                </p>
                              </div>
                              <span className={`text-xs font-bold shrink-0 ${getStatusTextClass(inq.status)}`}>
                                {inq.status}
                              </span>
                            </div>
                            <div className="space-y-2 pl-3 border-l border-slate-200">
                              {(inq.updates || []).map((u, idx) => (
                                <div key={idx} className="text-xs space-y-0.5">
                                  <div className="flex justify-between gap-2 text-[11px] text-slate-500">
                                    <span className="font-semibold text-slate-800">{u.author}</span>
                                    <span className="tabular-nums" style={FONT_MONO}>
                                      {new Date(u.timestamp).toLocaleString()}
                                    </span>
                                  </div>
                                  <p className="text-slate-600 whitespace-pre-wrap leading-relaxed">{u.message}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Minimal Civic Footer */}
      <footer className="bg-white border-t border-slate-200 py-5 px-4 sm:px-6 lg:px-8 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1">
            <img src={EHO_LOGO_URL} alt="Equal Housing Opportunity" className="h-5 w-auto opacity-85" />
            <span>
              &copy; {new Date().getFullYear()} AMPCG Foundation ·{' '}
              <a href="mailto:helpdesk@myampcg.online" className="text-blue-700 font-semibold hover:underline">
                helpdesk@myampcg.online
              </a>
            </span>
          </div>
          <div className="flex items-center gap-5 font-semibold">
            <button type="button" onClick={() => setPortalMode('client')} className="hover:text-slate-900">
              Client Portal
            </button>
            <button type="button" onClick={() => setPortalMode('helpdesk')} className="hover:text-slate-900">
              Helpdesk
            </button>
            <button
              type="button"
              onClick={() => setPortalMode('apply')}
              className="text-slate-800 hover:text-blue-700 inline-flex items-center gap-1"
            >
              <span>Program Application</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>
      </footer>

      {/* Secure Attachment Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 bg-[#0B1526]/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="px-5 py-3.5 bg-[#0B1526] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold truncate" style={FONT_DISPLAY}>
                  {previewDoc.title}
                </p>
                <p className="text-xs text-slate-300 truncate" style={FONT_MONO}>
                  {previewDoc.filename}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewDoc.url}
                  download={previewDoc.filename}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  Download
                </a>
                <button
                  type="button"
                  onClick={closePreviewDoc}
                  aria-label="Close Preview"
                  className="p-1.5 text-slate-300 hover:text-white rounded-lg transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {previewDoc.mimeType === 'application/pdf' ? (
              <PdfCanvasViewer src={previewDoc.url} title={previewDoc.title} className="w-full flex-1" />
            ) : (
              <div className="flex-1 overflow-auto p-6 bg-slate-100 flex items-center justify-center">
                <img
                  src={previewDoc.url}
                  alt={previewDoc.title}
                  className="max-w-full max-h-full object-contain rounded-lg border border-slate-200 bg-white"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default ClientPortalApp;
