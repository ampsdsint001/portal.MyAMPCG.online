import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Send,
  Server,
  Settings,
  ShieldCheck,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import {
  CustomComplianceChecklistTemplate,
  LihtcDocument,
  LihtcProperty,
  StripeCreditCheckConfig,
  CreditCheckRecord,
} from '../types';
import StripeCreditCheckWidget from './StripeCreditCheckWidget';
import {
  APPS_SCRIPT_SETUP_SNIPPET,
  COMPLIANCE_REVIEW_SPREADSHEET_ID,
  COMPLIANCE_REVIEW_SPREADSHEET_URL,
  getSheetsBackendStatus,
  isValidAppsScriptUrl,
  testAppsScriptConnection,
} from '../services/sheetsService';

interface FooterAdminConfigModalProps {
  onClose: () => void;
  onLockAdminSettings: () => void;
  adminPinToken?: string | null;
  documents: LihtcDocument[];
  properties: LihtcProperty[];
  customChecklistItems: CustomComplianceChecklistTemplate[];
  onUpdateCustomChecklistItems: (items: CustomComplianceChecklistTemplate[]) => void;
  stripeCreditCheckConfig?: StripeCreditCheckConfig;
  onUpdateStripeConfig: (cfg: StripeCreditCheckConfig) => void;
  sheetsServiceEndpoint?: string;
  linkedGoogleSheetId?: string;
  onUpdateSheetsConfig?: (cfg: { sheetsServiceEndpoint: string; linkedGoogleSheetId: string }) => void;
  onSyncAllToSheets?: () => Promise<string | void>;
  emailServiceEndpoint?: string;
  emailBccAddress?: string;
  onUpdateEmailSettings?: (cfg: { emailServiceEndpoint: string; emailBccAddress: string }) => void;
  onRefreshEmails?: (force?: boolean) => Promise<void> | void;
  isPortalLocked: boolean;
  onTogglePortalLock: (lock: boolean) => void;
  currentSystemDate: string;
  isSupervisorMode: boolean;
  onAction: (action: string) => void;
  onOpenProgramsConfig: () => void;
}

interface MailServerPublicConfig {
  accountEmail: string;
  senderName: string;
  smtp: {
    host: string;
    port: number;
    fallbackPort: number;
    secure: boolean;
    requireTLS: boolean;
    securityLabel: string;
    username: string;
    passwordSet: boolean;
  };
  imap: {
    host: string;
    port: number;
    secure: boolean;
    securityLabel: string;
    username: string;
    passwordSet: boolean;
  };
  pop3: {
    host: string;
    port: number;
    secure: boolean;
    securityLabel: string;
    username: string;
    passwordSet: boolean;
  };
  hasAnyPassword: boolean;
  hasPersistedOverride: boolean;
  envConfigured?: {
    smtp: boolean;
    imap: boolean;
    pop3: boolean;
  };
  updatedAt?: string;
}

const DEFAULT_STRIPE_CFG: StripeCreditCheckConfig = {
  enabled: true,
  requiredInChecklist: true,
  feeCents: 100,
  minimumPassScore: 580,
  currency: 'usd',
  description: 'Stripe Credit & Financial Screening Verification ($1.00 authorization)',
};

const FooterAdminConfigModal: React.FC<FooterAdminConfigModalProps> = ({
  onClose,
  onLockAdminSettings,
  adminPinToken = null,
  documents,
  properties,
  customChecklistItems,
  onUpdateCustomChecklistItems,
  stripeCreditCheckConfig,
  onUpdateStripeConfig,
  sheetsServiceEndpoint = '',
  linkedGoogleSheetId = COMPLIANCE_REVIEW_SPREADSHEET_ID,
  onUpdateSheetsConfig,
  onSyncAllToSheets,
  emailServiceEndpoint = '/api/email/send',
  emailBccAddress = 'helpdesk@myampcg.online',
  onUpdateEmailSettings,
  onRefreshEmails,
  isPortalLocked,
  onTogglePortalLock,
  currentSystemDate,
  isSupervisorMode,
  onAction,
  onOpenProgramsConfig,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'email' | 'stripe' | 'checklist' | 'sheets' | 'portal'>('overview');

  // Relocated stats from main ComplianceHub
  const stats = useMemo(() => {
    const submittedDocs = (documents || []).filter((d) => d.submittedToCompliance !== false);
    return {
      pendingReview: submittedDocs.filter((d) => d.status === 'Pending Review').length,
      rejected: submittedDocs.filter((d) => d.status === 'Denied').length,
      totalProperties: (properties || []).length,
    };
  }, [documents, properties]);

  // Stripe Credit Check config state
  const [stripeCfg, setStripeCfg] = useState<StripeCreditCheckConfig>(
    stripeCreditCheckConfig || DEFAULT_STRIPE_CFG
  );
  const [stripeConfiguredOnServer, setStripeConfiguredOnServer] = useState<boolean>(false);
  const [isSavingStripe, setIsSavingStripe] = useState(false);
  const [stripeFeedback, setStripeFeedback] = useState<string | null>(null);
  const [creditRecords, setCreditRecords] = useState<CreditCheckRecord[]>([]);
  const [isLoadingRecords, setIsLoadingRecords] = useState(false);

  // Additional checklist item form state
  const [newItemTitle, setNewItemTitle] = useState('');
  const [newItemCategory, setNewItemCategory] = useState('Additional Compliance Document');
  const [newItemDescription, setNewItemDescription] = useState('');
  const [newItemRequired, setNewItemRequired] = useState(true);

  // Google Sheets Apps Script state
  const [sheetEndpointDraft, setSheetEndpointDraft] = useState(sheetsServiceEndpoint || '');
  const [linkedSheetIdDraft, setLinkedSheetIdDraft] = useState(
    (linkedGoogleSheetId || COMPLIANCE_REVIEW_SPREADSHEET_ID).trim()
  );
  const [envSheetsStatus, setEnvSheetsStatus] = useState<{
    envAppsScriptConfigured: boolean;
    serviceAccountConfigured: boolean;
  }>({ envAppsScriptConfigured: false, serviceAccountConfigured: false });
  const [isTestingSheets, setIsTestingSheets] = useState(false);
  const [isSyncingAllSheets, setIsSyncingAllSheets] = useState(false);
  const [sheetsTestNotice, setSheetsTestNotice] = useState<{
    type: 'success' | 'error';
    message: string;
    tabs?: string[];
  } | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [showScriptSnippet, setShowScriptSnippet] = useState(false);

  // Email client configurations state
  const [mailConfigStatus, setMailConfigStatus] = useState<MailServerPublicConfig | null>(null);
  const [accountEmailDraft, setAccountEmailDraft] = useState('helpdesk@myampcg.online');
  const [senderNameDraft, setSenderNameDraft] = useState('AMPCG Helpdesk');
  const [emailEndpointDraft, setEmailEndpointDraft] = useState(emailServiceEndpoint || '/api/email/send');
  const [emailBccDraft, setEmailBccDraft] = useState(emailBccAddress || 'helpdesk@myampcg.online');
  const [sharedPasswordDraft, setSharedPasswordDraft] = useState('');
  const [showSharedPass, setShowSharedPass] = useState(false);
  const [smtpHostDraft, setSmtpHostDraft] = useState('mail.spacemail.com');
  const [smtpPortDraft, setSmtpPortDraft] = useState('465');
  const [smtpSecureDraft, setSmtpSecureDraft] = useState(true);
  const [smtpUserDraft, setSmtpUserDraft] = useState('helpdesk@myampcg.online');
  const [smtpPassDraft, setSmtpPassDraft] = useState('');
  const [imapHostDraft, setImapHostDraft] = useState('mail.spacemail.com');
  const [imapPortDraft, setImapPortDraft] = useState('993');
  const [imapSecureDraft, setImapSecureDraft] = useState(true);
  const [imapUserDraft, setImapUserDraft] = useState('helpdesk@myampcg.online');
  const [imapPassDraft, setImapPassDraft] = useState('');
  const [pop3HostDraft, setPop3HostDraft] = useState('mail.spacemail.com');
  const [pop3PortDraft, setPop3PortDraft] = useState('995');
  const [pop3SecureDraft, setPop3SecureDraft] = useState(true);
  const [pop3UserDraft, setPop3UserDraft] = useState('helpdesk@myampcg.online');
  const [pop3PassDraft, setPop3PassDraft] = useState('');
  const [isLoadingEmailCfg, setIsLoadingEmailCfg] = useState(false);
  const [isSavingEmailCfg, setIsSavingEmailCfg] = useState(false);
  const [isTestingMailConn, setIsTestingMailConn] = useState(false);
  const [isSyncingMailNow, setIsSyncingMailNow] = useState(false);
  const [isSendingTestMail, setIsSendingTestMail] = useState(false);
  const [emailConfigNotice, setEmailConfigNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [mailTestResult, setMailTestResult] = useState<any | null>(null);
  const [testMailTo, setTestMailTo] = useState('helpdesk@myampcg.online');
  const [testMailSubject, setTestMailSubject] = useState('AMPCG Mail Server Configuration Test');
  const [emailDeliveryLogs, setEmailDeliveryLogs] = useState<any[]>([]);
  const [isLoadingMailLogs, setIsLoadingMailLogs] = useState(false);

  useEffect(() => {
    setSheetEndpointDraft(sheetsServiceEndpoint || '');
  }, [sheetsServiceEndpoint]);

  useEffect(() => {
    setLinkedSheetIdDraft((linkedGoogleSheetId || COMPLIANCE_REVIEW_SPREADSHEET_ID).trim());
  }, [linkedGoogleSheetId]);

  useEffect(() => {
    setEmailEndpointDraft(emailServiceEndpoint || '/api/email/send');
  }, [emailServiceEndpoint]);

  useEffect(() => {
    setEmailBccDraft(emailBccAddress || 'helpdesk@myampcg.online');
  }, [emailBccAddress]);

  const loadMailConfigurations = useCallback(async () => {
    if (!adminPinToken) return;
    setIsLoadingEmailCfg(true);
    try {
      const res = await fetch('/api/email/config', {
        headers: {
          Authorization: `Bearer ${adminPinToken}`,
        },
      });
      if (res.ok) {
        const data = await res.json();
        const cfg: MailServerPublicConfig | undefined = data?.config;
        if (cfg) {
          setMailConfigStatus(cfg);
          setAccountEmailDraft(cfg.accountEmail || 'helpdesk@myampcg.online');
          setSenderNameDraft(cfg.senderName || 'AMPCG Helpdesk');
          setSmtpHostDraft(cfg.smtp.host || 'mail.spacemail.com');
          setSmtpPortDraft(String(cfg.smtp.port || 465));
          setSmtpSecureDraft(Boolean(cfg.smtp.secure));
          setSmtpUserDraft(cfg.smtp.username || cfg.accountEmail || 'helpdesk@myampcg.online');
          setImapHostDraft(cfg.imap.host || 'mail.spacemail.com');
          setImapPortDraft(String(cfg.imap.port || 993));
          setImapSecureDraft(Boolean(cfg.imap.secure));
          setImapUserDraft(cfg.imap.username || cfg.accountEmail || 'helpdesk@myampcg.online');
          setPop3HostDraft(cfg.pop3.host || 'mail.spacemail.com');
          setPop3PortDraft(String(cfg.pop3.port || 995));
          setPop3SecureDraft(Boolean(cfg.pop3.secure));
          setPop3UserDraft(cfg.pop3.username || cfg.accountEmail || 'helpdesk@myampcg.online');
          setTestMailTo((prev) => prev || cfg.accountEmail || 'helpdesk@myampcg.online');
        }
      }
    } catch {
      // ignore network error
    } finally {
      setIsLoadingEmailCfg(false);
    }
  }, [adminPinToken]);

  const loadMailDeliveryLogs = useCallback(async () => {
    setIsLoadingMailLogs(true);
    try {
      const res = await fetch('/api/email/delivery-logs');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.logs)) {
          setEmailDeliveryLogs(data.logs.slice(0, 20));
        }
      }
    } catch {
      // ignore network error
    } finally {
      setIsLoadingMailLogs(false);
    }
  }, []);

  const loadStripeStatusAndRecords = async () => {
    setIsLoadingRecords(true);
    try {
      const [cfgRes, recRes] = await Promise.all([
        fetch('/api/stripe/credit-check/config'),
        fetch('/api/stripe/credit-check/records'),
      ]);
      if (cfgRes.ok) {
        const cfgData = await cfgRes.json();
        setStripeConfiguredOnServer(Boolean(cfgData.stripeConfigured));
        if (cfgData.config) {
          setStripeCfg(cfgData.config);
          onUpdateStripeConfig(cfgData.config);
        }
      }
      if (recRes.ok) {
        const recData = await recRes.json();
        if (Array.isArray(recData.records)) {
          setCreditRecords(recData.records);
        }
      }
    } catch {
      // ignore offline
    } finally {
      setIsLoadingRecords(false);
    }
  };

  useEffect(() => {
    loadStripeStatusAndRecords();
    loadMailConfigurations();
    loadMailDeliveryLogs();
    getSheetsBackendStatus()
      .then((s) => {
        setEnvSheetsStatus({
          envAppsScriptConfigured: Boolean(s.envAppsScriptConfigured),
          serviceAccountConfigured: Boolean(s.serviceAccountConfigured),
        });
      })
      .catch(() => {});
  }, [loadMailConfigurations, loadMailDeliveryLogs]);

  const handleApplySpacemailPreset = () => {
    setSmtpHostDraft('mail.spacemail.com');
    setSmtpPortDraft('465');
    setSmtpSecureDraft(true);
    setImapHostDraft('mail.spacemail.com');
    setImapPortDraft('993');
    setImapSecureDraft(true);
    setPop3HostDraft('mail.spacemail.com');
    setPop3PortDraft('995');
    setPop3SecureDraft(true);
    setEmailConfigNotice({
      type: 'info',
      message: 'Loaded Spacemail SSL defaults (mail.spacemail.com · SMTP 465 · IMAP 993 · POP3 995). Click Save Email Configurations to apply.',
    });
  };

  const handleSaveEmailConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSavingEmailCfg(true);
    setEmailConfigNotice(null);

    if (onUpdateEmailSettings) {
      onUpdateEmailSettings({
        emailServiceEndpoint: emailEndpointDraft.trim() || '/api/email/send',
        emailBccAddress: emailBccDraft.trim() || accountEmailDraft.trim() || 'helpdesk@myampcg.online',
      });
    }

    if (!adminPinToken) {
      setIsSavingEmailCfg(false);
      setEmailConfigNotice({
        type: 'error',
        message: 'Admin PIN verification token unavailable. Please close and re-unlock the Configurations gear.',
      });
      return;
    }

    try {
      const res = await fetch('/api/email/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminPinToken}`,
        },
        body: JSON.stringify({
          accountEmail: accountEmailDraft.trim(),
          senderName: senderNameDraft.trim(),
          sharedPassword: sharedPasswordDraft.trim() || undefined,
          smtp: {
            host: smtpHostDraft.trim(),
            port: parseInt(smtpPortDraft, 10) || 465,
            secure: smtpSecureDraft,
            username: smtpUserDraft.trim() || accountEmailDraft.trim(),
            password: smtpPassDraft.trim() || undefined,
          },
          imap: {
            host: imapHostDraft.trim(),
            port: parseInt(imapPortDraft, 10) || 993,
            secure: imapSecureDraft,
            username: imapUserDraft.trim() || accountEmailDraft.trim(),
            password: imapPassDraft.trim() || undefined,
          },
          pop3: {
            host: pop3HostDraft.trim(),
            port: parseInt(pop3PortDraft, 10) || 995,
            secure: pop3SecureDraft,
            username: pop3UserDraft.trim() || accountEmailDraft.trim(),
            password: pop3PassDraft.trim() || undefined,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.config) setMailConfigStatus(data.config);
        setSharedPasswordDraft('');
        setSmtpPassDraft('');
        setImapPassDraft('');
        setPop3PassDraft('');
        setEmailConfigNotice({
          type: 'success',
          message: data.message || 'Email client server configurations saved and activated.',
        });
        loadMailDeliveryLogs();
      } else {
        setEmailConfigNotice({
          type: 'error',
          message: data.error || 'Failed to save server email configuration.',
        });
      }
    } catch (err) {
      setEmailConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save email configuration.',
      });
    } finally {
      setIsSavingEmailCfg(false);
    }
  };

  const handleTestMailConnections = async () => {
    setIsTestingMailConn(true);
    setMailTestResult(null);
    setEmailConfigNotice(null);
    try {
      const res = await fetch('/api/email/test-connection', { method: 'POST' });
      const data = await res.json();
      setMailTestResult(data);
      loadMailDeliveryLogs();
    } catch (err) {
      setMailTestResult({
        success: false,
        error: err instanceof Error ? err.message : 'Connection test request failed.',
      });
    } finally {
      setIsTestingMailConn(false);
    }
  };

  const handleSyncMailboxNow = async () => {
    setIsSyncingMailNow(true);
    setEmailConfigNotice(null);
    try {
      const res = await fetch('/api/mailbox/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      const data = await res.json();
      if (onRefreshEmails) {
        await onRefreshEmails(true);
      }
      if (data.imapConnected) {
        setEmailConfigNotice({
          type: 'success',
          message: `Mailbox synced via ${String(data.protocolUsed || 'IMAP').toUpperCase()} (${data.newCount || 0} new message${data.newCount === 1 ? '' : 's'}).`,
        });
      } else {
        setEmailConfigNotice({
          type: 'error',
          message: data.imapError || 'Inbound mailbox sync could not connect. Verify IMAP/POP3 credentials and test connection.',
        });
      }
    } catch (err) {
      setEmailConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Mailbox sync failed.',
      });
    } finally {
      setIsSyncingMailNow(false);
    }
  };

  const handleSendTestMail = async () => {
    if (!adminPinToken || !testMailTo.trim()) return;
    setIsSendingTestMail(true);
    setEmailConfigNotice(null);
    try {
      const res = await fetch('/api/email/test-send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminPinToken}`,
        },
        body: JSON.stringify({
          to: testMailTo.trim(),
          subject: testMailSubject.trim() || 'AMPCG Mail Server Configuration Test',
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setEmailConfigNotice({
          type: 'success',
          message: data.message || `Diagnostic email delivered to ${testMailTo.trim()}.`,
        });
      } else {
        setEmailConfigNotice({
          type: 'error',
          message: data.error || data.message || 'Diagnostic email delivery failed.',
        });
      }
      loadMailDeliveryLogs();
    } catch (err) {
      setEmailConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Diagnostic email send failed.',
      });
    } finally {
      setIsSendingTestMail(false);
    }
  };

  const handleClearMailLogs = async () => {
    try {
      await fetch('/api/email/clear-logs', { method: 'POST' });
      setEmailDeliveryLogs([]);
    } catch {
      // ignore error
    }
  };

  const handleSaveAndTestSheetsScript = async () => {
    const cleanEndpoint = sheetEndpointDraft.trim();
    const cleanSheetId = linkedSheetIdDraft.trim() || COMPLIANCE_REVIEW_SPREADSHEET_ID;
    if (onUpdateSheetsConfig) {
      onUpdateSheetsConfig({
        sheetsServiceEndpoint: cleanEndpoint,
        linkedGoogleSheetId: cleanSheetId,
      });
    }
    setIsTestingSheets(true);
    setSheetsTestNotice(null);
    try {
      const result = await testAppsScriptConnection(
        cleanEndpoint || '__SERVER_ENV__',
        cleanSheetId
      );
      setSheetsTestNotice({
        type: 'success',
        message: result.message,
        tabs: result.tabs,
      });
    } catch (err) {
      setSheetsTestNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to reach Apps Script Web App.',
      });
    } finally {
      setIsTestingSheets(false);
    }
  };

  const handleDownloadAppsScript = () => {
    const blob = new Blob([APPS_SCRIPT_SETUP_SNIPPET], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'AmpcgSheetsBridge.gs';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveStripeConfig = async () => {
    setIsSavingStripe(true);
    setStripeFeedback(null);
    try {
      const res = await fetch('/api/stripe/credit-check/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stripeCfg),
      });
      const data = await res.json();
      if (res.ok && data.success && data.config) {
        setStripeCfg(data.config);
        onUpdateStripeConfig(data.config);
        setStripeFeedback('Stripe Credit Check configuration saved and synced.');
      } else {
        onUpdateStripeConfig(stripeCfg);
        setStripeFeedback(data.error || 'Saved locally (server sync unavailable).');
      }
    } catch {
      onUpdateStripeConfig(stripeCfg);
      setStripeFeedback('Saved locally.');
    } finally {
      setIsSavingStripe(false);
    }
  };

  const handleAddChecklistItem = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newItemTitle.trim();
    if (!title) return;
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32);
    const newItem: CustomComplianceChecklistTemplate = {
      id: `custom-chk-${Date.now()}`,
      key: `custom_${slug || Date.now()}`,
      title,
      category: newItemCategory.trim() || 'Additional Compliance Document',
      description: newItemDescription.trim() || 'Required supplemental compliance verification form.',
      required: newItemRequired,
      createdAt: new Date().toISOString(),
      createdBy: 'Compliance Admin',
    };
    onUpdateCustomChecklistItems([...customChecklistItems, newItem]);
    setNewItemTitle('');
    setNewItemDescription('');
  };

  const handleToggleChecklistRequired = (id: string, required: boolean) => {
    onUpdateCustomChecklistItems(
      customChecklistItems.map((c) => (c.id === id ? { ...c, required } : c))
    );
  };

  const handleRemoveChecklistItem = (id: string) => {
    onUpdateCustomChecklistItems(customChecklistItems.filter((c) => c.id !== id));
  };

  return (
    <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
      {/* Header */}
      <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-slate-800 border border-slate-700">
            <Settings className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold tracking-tight">
                Admin Configuration &amp; Compliance Overview
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold uppercase tracking-wider">
                <ShieldCheck className="w-3 h-3" />
                PIN Verified
              </span>
            </div>
            <p className="text-xs text-slate-300">
              Relocated compliance metrics, Stripe credit screening settings, additional checklist items, and portal configuration.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onLockAdminSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-amber-300 transition-colors"
            title="Re-lock Admin Gear with PIN"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Lock Gear</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition-colors"
            aria-label="Close configuration modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="bg-slate-50 border-b border-slate-200 px-6 flex flex-wrap gap-2 shrink-0">
        {[
          { id: 'overview', label: 'Compliance Overview', icon: Sliders },
          { id: 'email', label: 'Email Configurations', icon: Mail },
          { id: 'stripe', label: 'Stripe Credit Check', icon: CreditCard },
          { id: 'checklist', label: 'Checklist Items', icon: ClipboardList },
          { id: 'sheets', label: 'Google Sheets Script', icon: FileSpreadsheet },
          { id: 'portal', label: 'Portal & Admin Tools', icon: Settings },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-3 text-xs font-bold border-b-2 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-slate-900 text-slate-900 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-white">
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div>
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-1">
                Relocated Compliance Overview Metrics
              </h3>
              <p className="text-xs text-slate-600 mb-4">
                These metrics are hidden from the main workspace view and accessible here under Admin PIN protection.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-5 rounded-xl shadow-sm text-white bg-yellow-500">
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="text-3xl font-bold tabular-nums">{stats.pendingReview}</p>
                      <p className="text-sm font-semibold">Pending Review</p>
                    </div>
                    <div className="text-4xl opacity-80">⏳</div>
                  </div>
                </div>
                <div className="p-5 rounded-xl shadow-sm text-white bg-red-500">
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="text-3xl font-bold tabular-nums">{stats.rejected}</p>
                      <p className="text-sm font-semibold">Awaiting Correction</p>
                    </div>
                    <div className="text-4xl opacity-80">❌</div>
                  </div>
                </div>
                <div className="p-5 rounded-xl shadow-sm text-white bg-blue-500">
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="text-3xl font-bold tabular-nums">{stats.totalProperties}</p>
                      <p className="text-sm font-semibold">Managed Properties</p>
                    </div>
                    <div className="text-4xl opacity-80">🏢</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <p className="text-[11px] font-bold uppercase text-slate-500">Stripe Screening</p>
                <p className="text-sm font-bold text-slate-900 mt-1">
                  {stripeCfg.enabled ? 'Enabled' : 'Disabled'} ·{' '}
                  {stripeConfiguredOnServer ? 'Live Key Ready' : 'Sandbox Preview'}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <p className="text-[11px] font-bold uppercase text-slate-500">Additional Checklist Items</p>
                <p className="text-sm font-bold text-slate-900 mt-1">
                  #11 Stripe Credit Check + {customChecklistItems.length} Custom
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <p className="text-[11px] font-bold uppercase text-slate-500">Active System Date</p>
                <p className="text-sm font-bold font-mono text-slate-900 mt-1">
                  {currentSystemDate}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAction('toggleLihtcReports');
                }}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg"
              >
                Open Compliance Reports
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('email')}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Email Client Configurations</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('stripe')}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg"
              >
                Configure Stripe Credit Check
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('checklist')}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold rounded-lg"
              >
                Manage Checklist Items
              </button>
            </div>
          </div>
        )}

        {activeTab === 'stripe' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-indigo-200 bg-indigo-50/70">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Stripe Credit Check API Integration
                </h3>
                <p className="text-xs text-slate-700 mt-0.5">
                  {stripeConfiguredOnServer
                    ? 'Server STRIPE_SECRET_KEY detected — live Stripe Customer & PaymentIntent screening is active.'
                    : 'Server STRIPE_SECRET_KEY not detected in environment variables — configure STRIPE_SECRET_KEY in server secrets for live Stripe verification; Sandbox Screening Preview remains available for workflow testing.'}
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-lg text-xs font-bold border ${
                  stripeConfiguredOnServer
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-amber-100 text-amber-800 border-amber-300'
                }`}
              >
                {stripeConfiguredOnServer ? 'Stripe API Connected' : 'Sandbox Preview Mode'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <label className="flex items-center justify-between gap-3 p-3 bg-white rounded-lg border border-slate-200 cursor-pointer">
                <div>
                  <span className="block text-xs font-bold text-slate-900">
                    Enable Stripe Credit Check
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Display Section 8F &amp; Profile Credit Check screening
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={stripeCfg.enabled}
                  onChange={(e) => setStripeCfg((p) => ({ ...p, enabled: e.target.checked }))}
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 bg-white rounded-lg border border-slate-200 cursor-pointer">
                <div>
                  <span className="block text-xs font-bold text-slate-900">
                    Require Checklist Item #11
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Require screening verification before 0059 submission
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={stripeCfg.requiredInChecklist}
                  onChange={(e) =>
                    setStripeCfg((p) => ({ ...p, requiredInChecklist: e.target.checked }))
                  }
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Verification Hold / Fee (USD)
                </label>
                <input
                  type="number"
                  min={50}
                  step={25}
                  value={(stripeCfg.feeCents / 100).toFixed(2)}
                  onChange={(e) => {
                    const dollars = parseFloat(e.target.value || '1');
                    const cents = Math.max(50, Math.round((Number.isFinite(dollars) ? dollars : 1) * 100));
                    setStripeCfg((p) => ({ ...p, feeCents: cents }));
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
                <span className="text-[11px] text-slate-500">
                  Entered in dollars (stored as {stripeCfg.feeCents} cents)
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Minimum Pass Credit Score Band
                </label>
                <input
                  type="number"
                  min={300}
                  max={850}
                  value={stripeCfg.minimumPassScore}
                  onChange={(e) =>
                    setStripeCfg((p) => ({
                      ...p,
                      minimumPassScore: Math.max(300, Math.min(850, parseInt(e.target.value || '580', 10) || 580)),
                    }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Screening Statement Description
                </label>
                <input
                  type="text"
                  value={stripeCfg.description}
                  onChange={(e) => setStripeCfg((p) => ({ ...p, description: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
                {stripeFeedback ? (
                  <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    {stripeFeedback}
                  </span>
                ) : (
                  <span className="text-xs text-slate-500">
                    Secret keys stay server-side in environment variables.
                  </span>
                )}
                <button
                  type="button"
                  disabled={isSavingStripe}
                  onClick={handleSaveStripeConfig}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-xs"
                >
                  {isSavingStripe ? 'Saving...' : 'Save Stripe Config'}
                </button>
              </div>
            </div>

            {/* Admin Quick Test Runner */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                Admin Screening Test Console
              </h4>
              <StripeCreditCheckWidget
                compact
                applicantName="Admin Test Applicant"
                applicantEmail="helpdesk@myampcg.online"
                ssnLastFour="4242"
                annualIncome={36000}
                profileId="admin-test"
                configOverride={stripeCfg}
                onComplete={() => {
                  loadStripeStatusAndRecords();
                }}
              />
            </div>

            {/* Credit Check Ledger */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Recent Credit Check Verifications ({creditRecords.length})
                </h4>
                <button
                  type="button"
                  onClick={loadStripeStatusAndRecords}
                  disabled={isLoadingRecords}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-slate-100 hover:bg-slate-200 rounded border border-slate-300 text-slate-700"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRecords ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
              {creditRecords.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 border border-dashed border-slate-300 rounded-xl text-center">
                  No credit check verifications recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="min-w-full text-xs text-left divide-y divide-slate-200">
                    <thead className="bg-slate-50 text-slate-600 font-bold uppercase">
                      <tr>
                        <th className="px-3 py-2">Applicant</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Score Band</th>
                        <th className="px-3 py-2">Mode</th>
                        <th className="px-3 py-2">Reference ID</th>
                        <th className="px-3 py-2">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {creditRecords.slice(0, 15).map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{r.applicantName}</td>
                          <td className="px-3 py-2 uppercase font-bold text-indigo-700">{r.status}</td>
                          <td className="px-3 py-2 font-mono">{r.scoreBand || r.estimatedScore || 'Verified'}</td>
                          <td className="px-3 py-2">{r.stripeMode === 'live' ? 'Live Stripe' : 'Sandbox Preview'}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">{r.stripePaymentIntentId || r.stripeSessionId || r.id}</td>
                          <td className="px-3 py-2 font-mono text-slate-500">
                            {new Date(r.verifiedAt || r.authorizedAt).toLocaleDateString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'checklist' && (
          <div className="space-y-6">
            {/* Built-in Credit Check Checklist Item #11 */}
            <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/70 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-indigo-700 text-white text-[10px] font-bold">
                    #11 CORE ITEM
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">
                    Credit Check &amp; Financial Screening Verification (Stripe)
                  </h3>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Automatically included in Client Profiles, Application Packets, Printable TIC, and Public 0059 Applications.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded bg-white border border-indigo-200 text-xs font-bold text-indigo-800">
                {stripeCfg.enabled
                  ? stripeCfg.requiredInChecklist
                    ? 'Enabled · Required'
                    : 'Enabled · Optional'
                  : 'Disabled'}
              </span>
            </div>

            {/* Add Additional Custom Checklist Item */}
            <form onSubmit={handleAddChecklistItem} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Add Additional Compliance Checklist Item
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Document / Checklist Item Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={newItemTitle}
                    onChange={(e) => setNewItemTitle(e.target.value)}
                    placeholder="e.g., Utility Allowance Schedule Verification"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Category
                  </label>
                  <input
                    type="text"
                    value={newItemCategory}
                    onChange={(e) => setNewItemCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Description / Instructions
                  </label>
                  <input
                    type="text"
                    value={newItemDescription}
                    onChange={(e) => setNewItemDescription(e.target.value)}
                    placeholder="Brief compliance instruction for staff & applicants..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newItemRequired}
                    onChange={(e) => setNewItemRequired(e.target.checked)}
                    className="w-4 h-4 accent-indigo-600"
                  />
                  <span>Mark as Required before Compliance Submission</span>
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Checklist Item</span>
                </button>
              </div>
            </form>

            {/* Custom Items List */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Configured Custom Checklist Items ({customChecklistItems.length})
              </h4>
              {customChecklistItems.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 border border-dashed border-slate-300 rounded-xl text-center">
                  No additional custom checklist items configured yet.
                </p>
              ) : (
                customChecklistItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-bold text-slate-900">{item.title}</p>
                      <p className="text-xs text-slate-500">
                        {item.category} — {item.description}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.required}
                          onChange={(e) => handleToggleChecklistRequired(item.id, e.target.checked)}
                          className="w-4 h-4 accent-indigo-600"
                        />
                        <span>Required</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => handleRemoveChecklistItem(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'sheets' && (
          <div className="space-y-5">
            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/70 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-bold uppercase">
                    gid=0 Target Sheet
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">
                    Google Sheets Apps Script Bridge (v10.3)
                  </h3>
                </div>
                <p className="text-xs text-slate-700 mt-1">
                  Linked Spreadsheet:{' '}
                  <code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono text-emerald-900">
                    {linkedSheetIdDraft || COMPLIANCE_REVIEW_SPREADSHEET_ID}
                  </code>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                    isValidAppsScriptUrl(sheetEndpointDraft) ||
                    envSheetsStatus.envAppsScriptConfigured ||
                    envSheetsStatus.serviceAccountConfigured
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-amber-100 text-amber-800 border-amber-300'
                  }`}
                >
                  {isValidAppsScriptUrl(sheetEndpointDraft)
                    ? 'Web App URL Configured'
                    : envSheetsStatus.envAppsScriptConfigured
                    ? 'Server Env Script Ready'
                    : envSheetsStatus.serviceAccountConfigured
                    ? 'Service Account Ready'
                    : 'Script URL Required for Write Sync'}
                </span>
                <a
                  href={COMPLIANCE_REVIEW_SPREADSHEET_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-bold"
                >
                  <span>Open Sheet (gid=0)</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                1. Deploy Bridge Script in Your Google Spreadsheet
              </h4>
              <ol className="list-decimal list-inside text-xs text-slate-700 space-y-1">
                <li>
                  Open your spreadsheet (<strong>gid=0</strong>) via the button above and click{' '}
                  <strong>Extensions &rarr; Apps Script</strong>.
                </li>
                <li>
                  Replace any existing code with <strong>AmpcgSheetsBridge.gs (v10.3)</strong> using Copy or Download below, then save.
                </li>
                <li>
                  Click <strong>Deploy &rarr; New deployment &rarr; Web app</strong>, set{' '}
                  <strong>Execute as: Me</strong> and <strong>Who has access: Anyone</strong>, then authorize and deploy.
                </li>
                <li>
                  Paste the generated <code className="font-mono bg-white px-1 rounded">/exec</code> URL below and click{' '}
                  <strong>Save &amp; Test Connection</strong>.
                </li>
              </ol>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(APPS_SCRIPT_SETUP_SNIPPET);
                    setCopiedScript(true);
                    setTimeout(() => setCopiedScript(false), 2500);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedScript ? 'Copied Script v10.3!' : 'Copy Apps Script Code (v10.3)'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadAppsScript}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download AmpcgSheetsBridge.gs</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowScriptSnippet((v) => !v)}
                  className="px-3 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold"
                >
                  {showScriptSnippet ? 'Hide Code' : 'Preview Script Code'}
                </button>
              </div>
              {showScriptSnippet && (
                <pre className="p-3 rounded-lg bg-slate-950 text-emerald-200 text-[11px] font-mono overflow-x-auto max-h-60 border border-slate-800">
                  {APPS_SCRIPT_SETUP_SNIPPET}
                </pre>
              )}
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                2. Connect &amp; Verify Web App Endpoint
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Google Apps Script Web App URL (/exec)
                  </label>
                  <input
                    type="url"
                    value={sheetEndpointDraft}
                    onChange={(e) => setSheetEndpointDraft(e.target.value)}
                    placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Target Spreadsheet ID
                  </label>
                  <input
                    type="text"
                    value={linkedSheetIdDraft}
                    onChange={(e) => setLinkedSheetIdDraft(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isTestingSheets}
                    onClick={handleSaveAndTestSheetsScript}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg"
                  >
                    {isTestingSheets ? 'Verifying...' : 'Save & Test Connection'}
                  </button>
                  {onSyncAllToSheets && (
                    <button
                      type="button"
                      disabled={isSyncingAllSheets}
                      onClick={async () => {
                        if (onUpdateSheetsConfig) {
                          onUpdateSheetsConfig({
                            sheetsServiceEndpoint: sheetEndpointDraft.trim(),
                            linkedGoogleSheetId: linkedSheetIdDraft.trim() || COMPLIANCE_REVIEW_SPREADSHEET_ID,
                          });
                        }
                        setIsSyncingAllSheets(true);
                        try {
                          const msg = await onSyncAllToSheets();
                          setSheetsTestNotice({
                            type: 'success',
                            message: typeof msg === 'string' && msg ? msg : 'All portal datasets synced to Google Sheet.',
                          });
                        } catch (err) {
                          setSheetsTestNotice({
                            type: 'error',
                            message: err instanceof Error ? err.message : 'Sync failed.',
                          });
                        } finally {
                          setIsSyncingAllSheets(false);
                        }
                      }}
                      className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg"
                    >
                      {isSyncingAllSheets ? 'Syncing Tabs...' : 'Sync All Portal Tabs Now'}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAction('toggleSheetsDataManager');
                  }}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-bold rounded-lg"
                >
                  Open Sheets Workbook Manager
                </button>
              </div>

              {sheetsTestNotice && (
                <div
                  className={`p-3 rounded-lg border text-xs font-medium ${
                    sheetsTestNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-rose-50 border-rose-300 text-rose-900'
                  }`}
                >
                  <p className="font-bold">{sheetsTestNotice.message}</p>
                  {sheetsTestNotice.tabs && sheetsTestNotice.tabs.length > 0 && (
                    <p className="mt-1 text-[11px] text-emerald-800">
                      Live Sheet Tabs: {sheetsTestNotice.tabs.join(', ')}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'email' && (
          <div className="space-y-5">
            {/* Unlocked session notice */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Server className="w-4 h-4 text-teal-400" />
                  <h3 className="text-sm font-bold tracking-tight">
                    Email Client Server Configurations (SMTP · IMAP · POP3)
                  </h3>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  Manage outbound and inbound mailbox settings within this unlocked Configurations session. Exiting Configurations automatically re-locks PIN access.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleApplySpacemailPreset}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-teal-300 whitespace-nowrap shrink-0"
                >
                  Apply Spacemail Defaults
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAction('toggleEmailClient');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white whitespace-nowrap shrink-0"
                >
                  Open Email Client
                </button>
              </div>
            </div>

            {emailConfigNotice && (
              <div
                className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                  emailConfigNotice.type === 'success'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : emailConfigNotice.type === 'error'
                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                    : 'bg-sky-50 border-sky-300 text-sky-900'
                }`}
              >
                {emailConfigNotice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{emailConfigNotice.message}</span>
              </div>
            )}

            <form onSubmit={handleSaveEmailConfig} className="space-y-4">
              {/* General & Account Routing */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Mailbox Identity &amp; Portal Routing
                  </h4>
                  <span className="text-[11px] font-semibold text-slate-600">
                    {isLoadingEmailCfg
                      ? 'Loading server settings...'
                      : mailConfigStatus?.hasAnyPassword
                      ? 'Server Credentials Stored'
                      : 'Password Not Set Yet'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Primary Account Email
                    </label>
                    <input
                      type="email"
                      value={accountEmailDraft}
                      onChange={(e) => setAccountEmailDraft(e.target.value)}
                      placeholder="helpdesk@myampcg.online"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Outbound Sender Display Name
                    </label>
                    <input
                      type="text"
                      value={senderNameDraft}
                      onChange={(e) => setSenderNameDraft(e.target.value)}
                      placeholder="AMPCG Helpdesk"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Default Compliance BCC Address
                    </label>
                    <input
                      type="email"
                      value={emailBccDraft}
                      onChange={(e) => setEmailBccDraft(e.target.value)}
                      placeholder="helpdesk@myampcg.online"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Email Dispatch Endpoint
                    </label>
                    <input
                      type="text"
                      value={emailEndpointDraft}
                      onChange={(e) => setEmailEndpointDraft(e.target.value)}
                      placeholder="/api/email/send"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Update Mailbox Password (Applies to SMTP, IMAP &amp; POP3 unless overridden below)
                    </label>
                    <div className="relative">
                      <input
                        type={showSharedPass ? 'text' : 'password'}
                        value={sharedPasswordDraft}
                        onChange={(e) => setSharedPasswordDraft(e.target.value)}
                        autoComplete="new-password"
                        placeholder={
                          mailConfigStatus?.hasAnyPassword
                            ? 'Password already configured on server — leave blank to keep existing'
                            : 'Enter mailbox password'
                        }
                        className="w-full px-3 py-2 pr-10 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSharedPass((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                        aria-label={showSharedPass ? 'Hide password' : 'Show password'}
                      >
                        {showSharedPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Protocol Grid: Outgoing SMTP + Incoming IMAP + Incoming POP3 */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Outgoing SMTP */}
                <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <h5 className="text-xs font-bold text-slate-900">Outgoing SMTP</h5>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        mailConfigStatus?.smtp.passwordSet
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {mailConfigStatus?.smtp.passwordSet ? 'Auth Ready' : 'Password Needed'}
                    </span>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Server Host</label>
                    <input
                      type="text"
                      value={smtpHostDraft}
                      onChange={(e) => setSmtpHostDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Port</label>
                      <input
                        type="number"
                        value={smtpPortDraft}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSmtpPortDraft(val);
                          if (val === '465') setSmtpSecureDraft(true);
                          if (val === '587') setSmtpSecureDraft(false);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Encryption</label>
                      <select
                        value={smtpSecureDraft ? 'ssl' : 'tls'}
                        onChange={(e) => {
                          const isSsl = e.target.value === 'ssl';
                          setSmtpSecureDraft(isSsl);
                          if (isSsl && smtpPortDraft === '587') setSmtpPortDraft('465');
                          if (!isSsl && smtpPortDraft === '465') setSmtpPortDraft('587');
                        }}
                        className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="ssl">SSL (465)</option>
                        <option value="tls">STARTTLS (587)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Username</label>
                    <input
                      type="text"
                      value={smtpUserDraft}
                      onChange={(e) => setSmtpUserDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">SMTP Password Override</label>
                    <input
                      type="password"
                      value={smtpPassDraft}
                      onChange={(e) => setSmtpPassDraft(e.target.value)}
                      autoComplete="new-password"
                      placeholder={mailConfigStatus?.smtp.passwordSet ? '•••• saved on server' : 'Optional protocol override'}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {/* Incoming IMAP */}
                <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <h5 className="text-xs font-bold text-slate-900">Incoming IMAP</h5>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        mailConfigStatus?.imap.passwordSet
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {mailConfigStatus?.imap.passwordSet ? 'Auth Ready' : 'Password Needed'}
                    </span>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Server Host</label>
                    <input
                      type="text"
                      value={imapHostDraft}
                      onChange={(e) => setImapHostDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Port</label>
                      <input
                        type="number"
                        value={imapPortDraft}
                        onChange={(e) => setImapPortDraft(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Security</label>
                      <select
                        value={imapSecureDraft ? 'ssl' : 'plain'}
                        onChange={(e) => setImapSecureDraft(e.target.value === 'ssl')}
                        className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="ssl">SSL / TLS (993)</option>
                        <option value="plain">STARTTLS</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Username</label>
                    <input
                      type="text"
                      value={imapUserDraft}
                      onChange={(e) => setImapUserDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">IMAP Password Override</label>
                    <input
                      type="password"
                      value={imapPassDraft}
                      onChange={(e) => setImapPassDraft(e.target.value)}
                      autoComplete="new-password"
                      placeholder={mailConfigStatus?.imap.passwordSet ? '•••• saved on server' : 'Optional protocol override'}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {/* Incoming POP3 Fallback */}
                <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <h5 className="text-xs font-bold text-slate-900">Incoming POP3 Fallback</h5>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        mailConfigStatus?.pop3.passwordSet
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {mailConfigStatus?.pop3.passwordSet ? 'Auth Ready' : 'Password Needed'}
                    </span>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Server Host</label>
                    <input
                      type="text"
                      value={pop3HostDraft}
                      onChange={(e) => setPop3HostDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Port</label>
                      <input
                        type="number"
                        value={pop3PortDraft}
                        onChange={(e) => setPop3PortDraft(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Security</label>
                      <select
                        value={pop3SecureDraft ? 'ssl' : 'plain'}
                        onChange={(e) => setPop3SecureDraft(e.target.value === 'ssl')}
                        className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="ssl">SSL (995)</option>
                        <option value="plain">Plain (110)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Username</label>
                    <input
                      type="text"
                      value={pop3UserDraft}
                      onChange={(e) => setPop3UserDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">POP3 Password Override</label>
                    <input
                      type="password"
                      value={pop3PassDraft}
                      onChange={(e) => setPop3PassDraft(e.target.value)}
                      autoComplete="new-password"
                      placeholder={mailConfigStatus?.pop3.passwordSet ? '•••• saved on server' : 'Optional protocol override'}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={isSavingEmailCfg}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg whitespace-nowrap shrink-0"
                  >
                    {isSavingEmailCfg ? 'Saving Settings...' : 'Save Email Configurations'}
                  </button>
                  <button
                    type="button"
                    onClick={handleTestMailConnections}
                    disabled={isTestingMailConn}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingMailConn ? 'animate-spin' : ''}`} />
                    <span>{isTestingMailConn ? 'Testing SMTP/IMAP/POP3...' : 'Test Connections'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncMailboxNow}
                    disabled={isSyncingMailNow}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingMailNow ? 'animate-spin' : ''}`} />
                    <span>{isSyncingMailNow ? 'Syncing Inbox...' : 'Sync Inbox Now'}</span>
                  </button>
                </div>
                {mailConfigStatus?.updatedAt && (
                  <span className="text-[11px] font-mono text-slate-500">
                    Updated: {new Date(mailConfigStatus.updatedAt).toLocaleString()}
                  </span>
                )}
              </div>
            </form>

            {/* Live Connection Test Result */}
            {mailTestResult && (
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">
                    Connection Diagnostic Result ({mailTestResult.durationMs ? `${mailTestResult.durationMs}ms` : 'Completed'})
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                      mailTestResult.success
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {mailTestResult.status || (mailTestResult.success ? 'CONNECTED' : 'FAILED')}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <p className="font-bold text-slate-800">
                      SMTP ({mailTestResult.smtpHost || smtpHostDraft}:{mailTestResult.smtpPort || smtpPortDraft})
                    </p>
                    <p className={mailTestResult.smtpConnected ? 'text-emerald-700 font-semibold mt-0.5' : 'text-rose-700 mt-0.5'}>
                      {mailTestResult.smtpConnected ? 'Connected' : (mailTestResult.smtpError || 'Disconnected')}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <p className="font-bold text-slate-800">
                      IMAP ({mailTestResult.imapHost || imapHostDraft}:{mailTestResult.imapPort || imapPortDraft})
                    </p>
                    <p className={mailTestResult.imapConnected ? 'text-emerald-700 font-semibold mt-0.5' : 'text-rose-700 mt-0.5'}>
                      {mailTestResult.imapConnected ? 'Connected' : (mailTestResult.imapError || 'Disconnected')}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <p className="font-bold text-slate-800">
                      POP3 ({mailTestResult.pop3Host || pop3HostDraft}:{mailTestResult.pop3Port || pop3PortDraft})
                    </p>
                    <p className={mailTestResult.pop3Connected ? 'text-emerald-700 font-semibold mt-0.5' : 'text-rose-700 mt-0.5'}>
                      {mailTestResult.pop3Connected ? 'Connected' : (mailTestResult.pop3Error || 'Disconnected')}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Diagnostic Test Dispatch */}
            <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Send Diagnostic Test Email
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="email"
                  value={testMailTo}
                  onChange={(e) => setTestMailTo(e.target.value)}
                  placeholder="Recipient email..."
                  className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={testMailSubject}
                  onChange={(e) => setTestMailSubject(e.target.value)}
                  placeholder="Test subject..."
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleSendTestMail}
                  disabled={isSendingTestMail || !testMailTo.trim()}
                  className="px-4 py-2 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isSendingTestMail ? 'Sending...' : 'Send Test Email'}</span>
                </button>
              </div>
            </div>

            {/* Recent Mail Delivery Logs */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Recent Email Delivery &amp; Connection Logs ({emailDeliveryLogs.length})
                </h4>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={loadMailDeliveryLogs}
                    disabled={isLoadingMailLogs}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-slate-100 hover:bg-slate-200 rounded border border-slate-300 text-slate-700"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingMailLogs ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearMailLogs}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-rose-50 hover:bg-rose-100 rounded border border-rose-200 text-rose-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear Logs</span>
                  </button>
                </div>
              </div>
              {emailDeliveryLogs.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 border border-dashed border-slate-300 rounded-xl text-center">
                  No recent email delivery or connection diagnostic logs recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="min-w-full text-xs text-left divide-y divide-slate-200">
                    <thead className="bg-slate-50 text-slate-600 font-bold uppercase">
                      <tr>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Target / Subject</th>
                        <th className="px-3 py-2">Response</th>
                        <th className="px-3 py-2">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {emailDeliveryLogs.slice(0, 10).map((log) => (
                        <tr key={log.id}>
                          <td className="px-3 py-2 font-bold whitespace-nowrap">
                            <span className={log.status === 'SUCCESS' ? 'text-emerald-700' : 'text-rose-700'}>
                              {log.status}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <p className="font-semibold text-slate-900 truncate max-w-xs">{log.subject}</p>
                            <p className="text-[11px] text-slate-500 truncate max-w-xs">{log.details || log.to}</p>
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {log.responseCode || `${log.serverHost}:${log.serverPort}`}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {new Date(log.timestamp).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'portal' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Portal Functional Lock State</h4>
                <p className="text-xs text-slate-600">
                  Lock or unlock non-supervisor access across the AMPCG portal.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onTogglePortalLock(!isPortalLocked)}
                className={`px-4 py-2 rounded-lg text-xs font-bold text-white ${
                  isPortalLocked ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {isPortalLocked ? 'Unlock Portal Now' : 'Enable Portal Lock'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('email')}
                className="p-4 rounded-xl border border-slate-200 hover:border-slate-400 bg-white text-left transition-colors"
              >
                <p className="text-sm font-bold text-slate-900">Email Client Configurations</p>
                <p className="text-xs text-slate-500 mt-1">
                  Configure SMTP, IMAP, and POP3 hosts, ports, credentials, and live mailbox sync.
                </p>
              </button>
              {isSupervisorMode && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAction('toggleSupervisorPanel');
                  }}
                  className="p-4 rounded-xl border border-slate-200 hover:border-slate-400 bg-white text-left transition-colors"
                >
                  <p className="text-sm font-bold text-slate-900">Supervisor Control Panel</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Manage users, endpoints, announcements, groups, and system backups.
                  </p>
                </button>
              )}
              {isSupervisorMode && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAction('toggleComplianceAdmin');
                  }}
                  className="p-4 rounded-xl border border-slate-200 hover:border-slate-400 bg-white text-left transition-colors"
                >
                  <p className="text-sm font-bold text-slate-900">Compliance Admin Dashboard</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Review compliance queues, TIC filings, and admin checklist approvals.
                  </p>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenProgramsConfig}
                className="p-4 rounded-xl border border-slate-200 hover:border-slate-400 bg-white text-left transition-colors"
              >
                <p className="text-sm font-bold text-slate-900">AMPCAP CMS &amp; Client Profiles</p>
                <p className="text-xs text-slate-500 mt-1">
                  Open client program files, checklists, and Stripe credit check verification.
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAction('toggleSheetsDataManager');
                }}
                className="p-4 rounded-xl border border-slate-200 hover:border-slate-400 bg-white text-left transition-colors"
              >
                <p className="text-sm font-bold text-slate-900">Google Sheets Data Manager</p>
                <p className="text-xs text-slate-500 mt-1">
                  Configure linked Google Sheets synchronization and review worksheets.
                </p>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default FooterAdminConfigModal;
