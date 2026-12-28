import nodemailer from 'nodemailer';
import { getDoc, setDoc } from './db.ts';

export interface MailServerConfig {
  username: string;
  password: string;
  senderName: string;
  imap: {
    host: string;
    port: number;
    secure: boolean;
    securityLabel: string;
    username: string;
    password: string;
  };
  smtp: {
    host: string;
    port: number;
    fallbackPort: number;
    secure: boolean;
    requireTLS: boolean;
    securityLabel: string;
    username: string;
    password: string;
  };
  pop3: {
    host: string;
    port: number;
    secure: boolean;
    securityLabel: string;
    username: string;
    password: string;
  };
}

export interface PersistedMailConfig {
  accountEmail?: string;
  senderName?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUsername?: string;
  smtpPassword?: string;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  imapUsername?: string;
  imapPassword?: string;
  pop3Host?: string;
  pop3Port?: number;
  pop3Secure?: boolean;
  pop3Username?: string;
  pop3Password?: string;
  updatedAt?: string;
}

export interface PublicMailConfig {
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
  envConfigured: {
    smtp: boolean;
    imap: boolean;
    pop3: boolean;
  };
  updatedAt?: string;
}

export const DEFAULT_HELPDESK_EMAIL = 'helpdesk@myampcg.online';
export const DEFAULT_MAIL_HOST = 'mail.spacemail.com';
export const DEFAULT_SENDER_NAME = 'AMPCG Helpdesk';

let runtimeMailOverride: PersistedMailConfig | null = null;
let mailConfigLoaded = false;

export function sanitizeSmtpPort(portInput?: any): number {
  const p = parseInt(String(portInput || process.env.SMTP_PORT || '465'), 10);
  if (Number.isNaN(p) || p < 1 || p > 65535 || p === 993 || p === 995) {
    if (p === 993 || p === 995) {
      console.warn(`[SMTP Config] Port ${p} is incoming mail. Routing outbound SMTP to port 465 (SSL).`);
    }
    return 465;
  }
  return p;
}

function sanitizeIncomingPort(portInput: any, fallback: number): number {
  const p = parseInt(String(portInput || ''), 10);
  if (Number.isNaN(p) || p < 1 || p > 65535) {
    return fallback;
  }
  return p;
}

function normalizeHost(hostInput: unknown, fallback: string): string {
  if (typeof hostInput !== 'string') return fallback;
  const trimmed = hostInput.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  return trimmed || fallback;
}

function normalizeEmailOrUser(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const trimmed = input.trim();
  return trimmed || fallback;
}

export async function loadMailConfigFromDb(): Promise<PersistedMailConfig | null> {
  try {
    const doc = await getDoc('system', 'mail_config');
    if (doc && typeof doc === 'object') {
      runtimeMailOverride = doc as PersistedMailConfig;
    }
  } catch (err) {
    console.warn('[Mail Config] Could not load persisted mail_config from DB:', err);
  } finally {
    mailConfigLoaded = true;
  }
  return runtimeMailOverride;
}

export async function ensureMailConfigLoaded(): Promise<void> {
  if (!mailConfigLoaded) {
    await loadMailConfigFromDb();
  }
}

export async function saveMailConfigOverride(input: {
  accountEmail?: string;
  senderName?: string;
  sharedPassword?: string;
  clearPasswords?: boolean;
  smtp?: { host?: string; port?: number | string; secure?: boolean; username?: string; password?: string };
  imap?: { host?: string; port?: number | string; secure?: boolean; username?: string; password?: string };
  pop3?: { host?: string; port?: number | string; secure?: boolean; username?: string; password?: string };
}): Promise<PublicMailConfig> {
  await ensureMailConfigLoaded();
  const prev = runtimeMailOverride || {};
  const sharedPass = typeof input.sharedPassword === 'string' && input.sharedPassword.trim()
    ? input.sharedPassword.trim()
    : undefined;

  const accountEmail = normalizeEmailOrUser(
    input.accountEmail,
    prev.accountEmail || DEFAULT_HELPDESK_EMAIL
  );
  const senderName =
    typeof input.senderName === 'string' && input.senderName.trim()
      ? input.senderName.trim().slice(0, 120)
      : (prev.senderName || DEFAULT_SENDER_NAME);

  const resolvePassword = (
    protocolPass: unknown,
    previousPass: string | undefined
  ): string | undefined => {
    if (input.clearPasswords) return undefined;
    if (typeof protocolPass === 'string' && protocolPass.trim()) {
      return protocolPass.trim();
    }
    if (sharedPass) return sharedPass;
    return previousPass;
  };

  const nextSmtpPort = sanitizeSmtpPort(
    input.smtp?.port ?? prev.smtpPort ?? process.env.SMTP_PORT ?? 465
  );
  const nextSmtpSecure =
    typeof input.smtp?.secure === 'boolean'
      ? input.smtp.secure
      : nextSmtpPort === 465;

  const nextImapPort = sanitizeIncomingPort(
    input.imap?.port ?? prev.imapPort ?? process.env.IMAP_PORT,
    993
  );
  const nextImapSecure =
    typeof input.imap?.secure === 'boolean'
      ? input.imap.secure
      : (prev.imapSecure ?? process.env.IMAP_SECURE !== 'false');

  const nextPop3Port = sanitizeIncomingPort(
    input.pop3?.port ?? prev.pop3Port ?? process.env.POP3_PORT,
    995
  );
  const nextPop3Secure =
    typeof input.pop3?.secure === 'boolean'
      ? input.pop3.secure
      : (prev.pop3Secure ?? process.env.POP3_SECURE !== 'false');

  const next: PersistedMailConfig = {
    accountEmail,
    senderName,
    smtpHost: normalizeHost(input.smtp?.host ?? prev.smtpHost, process.env.SMTP_HOST || DEFAULT_MAIL_HOST),
    smtpPort: nextSmtpPort,
    smtpSecure: nextSmtpSecure,
    smtpUsername: normalizeEmailOrUser(input.smtp?.username, accountEmail),
    smtpPassword: resolvePassword(input.smtp?.password, prev.smtpPassword),
    imapHost: normalizeHost(input.imap?.host ?? prev.imapHost, process.env.IMAP_HOST || DEFAULT_MAIL_HOST),
    imapPort: nextImapPort,
    imapSecure: nextImapSecure,
    imapUsername: normalizeEmailOrUser(input.imap?.username, accountEmail),
    imapPassword: resolvePassword(input.imap?.password, prev.imapPassword),
    pop3Host: normalizeHost(input.pop3?.host ?? prev.pop3Host, process.env.POP3_HOST || DEFAULT_MAIL_HOST),
    pop3Port: nextPop3Port,
    pop3Secure: nextPop3Secure,
    pop3Username: normalizeEmailOrUser(input.pop3?.username, accountEmail),
    pop3Password: resolvePassword(input.pop3?.password, prev.pop3Password),
    updatedAt: new Date().toISOString(),
  };

  runtimeMailOverride = next;
  mailConfigLoaded = true;
  await setDoc('system', 'mail_config', next);
  return getPublicMailConfig();
}

export function getMailConfig(): MailServerConfig {
  const ov = runtimeMailOverride || {};
  const fallbackAccount = (ov.accountEmail || DEFAULT_HELPDESK_EMAIL).trim();

  const smtpUser = (
    ov.smtpUsername ||
    process.env.SMTP_USER ||
    ov.imapUsername ||
    process.env.IMAP_USER ||
    ov.pop3Username ||
    process.env.POP3_USER ||
    fallbackAccount
  ).trim();
  const smtpPass = (
    ov.smtpPassword ||
    process.env.SMTP_PASS ||
    ov.imapPassword ||
    process.env.IMAP_PASS ||
    ov.pop3Password ||
    process.env.POP3_PASS ||
    ''
  ).trim();

  const imapUser = (
    ov.imapUsername ||
    process.env.IMAP_USER ||
    ov.smtpUsername ||
    process.env.SMTP_USER ||
    ov.pop3Username ||
    process.env.POP3_USER ||
    fallbackAccount
  ).trim();
  const imapPass = (
    ov.imapPassword ||
    process.env.IMAP_PASS ||
    ov.smtpPassword ||
    process.env.SMTP_PASS ||
    ov.pop3Password ||
    process.env.POP3_PASS ||
    ''
  ).trim();

  const pop3User = (
    ov.pop3Username ||
    process.env.POP3_USER ||
    ov.imapUsername ||
    process.env.IMAP_USER ||
    ov.smtpUsername ||
    process.env.SMTP_USER ||
    fallbackAccount
  ).trim();
  const pop3Pass = (
    ov.pop3Password ||
    process.env.POP3_PASS ||
    ov.imapPassword ||
    process.env.IMAP_PASS ||
    ov.smtpPassword ||
    process.env.SMTP_PASS ||
    ''
  ).trim();

  const smtpHost = (ov.smtpHost || process.env.SMTP_HOST || DEFAULT_MAIL_HOST).trim();
  const smtpPort = sanitizeSmtpPort(ov.smtpPort ?? process.env.SMTP_PORT);
  const smtpSecure = typeof ov.smtpSecure === 'boolean' ? ov.smtpSecure : smtpPort === 465;

  const imapHost = (ov.imapHost || process.env.IMAP_HOST || DEFAULT_MAIL_HOST).trim();
  const imapPort = sanitizeIncomingPort(ov.imapPort ?? process.env.IMAP_PORT, 993);
  const imapSecure = typeof ov.imapSecure === 'boolean' ? ov.imapSecure : process.env.IMAP_SECURE !== 'false';

  const pop3Host = (ov.pop3Host || process.env.POP3_HOST || DEFAULT_MAIL_HOST).trim();
  const pop3Port = sanitizeIncomingPort(ov.pop3Port ?? process.env.POP3_PORT, 995);
  const pop3Secure = typeof ov.pop3Secure === 'boolean' ? ov.pop3Secure : process.env.POP3_SECURE !== 'false';

  return {
    username: fallbackAccount || smtpUser,
    password: smtpPass,
    senderName: ov.senderName || DEFAULT_SENDER_NAME,
    imap: {
      host: imapHost,
      port: imapPort,
      secure: imapSecure,
      securityLabel: imapSecure ? 'SSL' : 'STARTTLS',
      username: imapUser,
      password: imapPass,
    },
    smtp: {
      host: smtpHost,
      port: smtpPort,
      fallbackPort: smtpPort === 465 ? 587 : 465,
      secure: smtpSecure,
      requireTLS: smtpPort === 587,
      securityLabel: smtpSecure ? 'SSL' : 'STARTTLS',
      username: smtpUser,
      password: smtpPass,
    },
    pop3: {
      host: pop3Host,
      port: pop3Port,
      secure: pop3Secure,
      securityLabel: pop3Secure ? 'SSL' : 'Plain',
      username: pop3User,
      password: pop3Pass,
    },
  };
}

export function getPublicMailConfig(): PublicMailConfig {
  const cfg = getMailConfig();
  const ov = runtimeMailOverride;
  return {
    accountEmail: cfg.username || DEFAULT_HELPDESK_EMAIL,
    senderName: cfg.senderName || DEFAULT_SENDER_NAME,
    smtp: {
      host: cfg.smtp.host,
      port: cfg.smtp.port,
      fallbackPort: cfg.smtp.fallbackPort,
      secure: cfg.smtp.secure,
      requireTLS: cfg.smtp.requireTLS,
      securityLabel: cfg.smtp.securityLabel,
      username: cfg.smtp.username,
      passwordSet: Boolean(cfg.smtp.password),
    },
    imap: {
      host: cfg.imap.host,
      port: cfg.imap.port,
      secure: cfg.imap.secure,
      securityLabel: cfg.imap.securityLabel,
      username: cfg.imap.username,
      passwordSet: Boolean(cfg.imap.password),
    },
    pop3: {
      host: cfg.pop3.host,
      port: cfg.pop3.port,
      secure: cfg.pop3.secure,
      securityLabel: cfg.pop3.securityLabel,
      username: cfg.pop3.username,
      passwordSet: Boolean(cfg.pop3.password),
    },
    hasAnyPassword: Boolean(cfg.smtp.password || cfg.imap.password || cfg.pop3.password),
    hasPersistedOverride: Boolean(ov),
    envConfigured: {
      smtp: Boolean((process.env.SMTP_PASS || '').trim()),
      imap: Boolean((process.env.IMAP_PASS || '').trim()),
      pop3: Boolean((process.env.POP3_PASS || '').trim()),
    },
    updatedAt: ov?.updatedAt,
  };
}

export function hasConfiguredSmtpAuth(): boolean {
  const cfg = getMailConfig();
  return Boolean(cfg.smtp.host && cfg.smtp.username && (cfg.smtp.password || cfg.imap.password || cfg.pop3.password));
}

function getSmtpPasswordCandidates(cfg: MailServerConfig): string[] {
  const list: string[] = [];
  if (cfg.smtp.password) list.push(cfg.smtp.password);
  if (cfg.imap.password && cfg.imap.username.toLowerCase() === cfg.smtp.username.toLowerCase()) {
    list.push(cfg.imap.password);
  }
  if (cfg.pop3.password && cfg.pop3.username.toLowerCase() === cfg.smtp.username.toLowerCase()) {
    list.push(cfg.pop3.password);
  }
  return Array.from(new Set(list.filter(Boolean)));
}

export function createSmtpTransporter(portOverride?: number, passwordOverride?: string) {
  const cfg = getMailConfig();
  const port = portOverride ?? cfg.smtp.port;
  const isSsl = portOverride ? portOverride === 465 : cfg.smtp.secure;

  // Spacemail TLS/SMTP greetings commonly take ~5s, so allow generous 15-20s timeouts
  return nodemailer.createTransport({
    host: cfg.smtp.host,
    port,
    secure: isSsl,
    requireTLS: port === 587,
    auth: {
      user: cfg.smtp.username,
      pass: passwordOverride ?? cfg.smtp.password,
    },
    tls: {
      rejectUnauthorized: false,
      servername: cfg.smtp.host,
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
}

export async function verifySmtpConnection(): Promise<{
  connected: boolean;
  portUsed: number;
  host: string;
  username: string;
  missingCredentials?: boolean;
  error?: string;
}> {
  const cfg = getMailConfig();
  const passwordCandidates = getSmtpPasswordCandidates(cfg);
  if (!cfg.smtp.host || !cfg.smtp.username || passwordCandidates.length === 0) {
    return {
      connected: false,
      portUsed: cfg.smtp.port,
      host: cfg.smtp.host,
      username: cfg.smtp.username,
      missingCredentials: true,
      error: 'Email password (SMTP_PASS) is not set in Email Configurations or environment secrets.',
    };
  }

  const ports = Array.from(new Set([cfg.smtp.port, cfg.smtp.fallbackPort]));
  let lastError: any = null;

  for (const passCandidate of passwordCandidates) {
    for (const port of ports) {
      try {
        const transporter = createSmtpTransporter(port, passCandidate);
        await transporter.verify();
        return {
          connected: true,
          portUsed: port,
          host: cfg.smtp.host,
          username: cfg.smtp.username,
        };
      } catch (err: any) {
        lastError = err;
      }
    }
  }

  return {
    connected: false,
    portUsed: cfg.smtp.port,
    host: cfg.smtp.host,
    username: cfg.smtp.username,
    error: lastError?.message || 'SMTP verification failed',
  };
}

export async function sendMailViaConfiguredSmtp(mailOptions: nodemailer.SendMailOptions): Promise<{
  sentViaSmtp: boolean;
  messageId: string;
  portUsed: number;
  missingCredentials?: boolean;
  error?: string;
}> {
  const cfg = getMailConfig();
  const fallbackId = `relay-${Date.now()}`;
  const passwordCandidates = getSmtpPasswordCandidates(cfg);

  if (!cfg.smtp.host || !cfg.smtp.username || passwordCandidates.length === 0) {
    return {
      sentViaSmtp: false,
      messageId: fallbackId,
      portUsed: cfg.smtp.port,
      missingCredentials: true,
      error: 'Email account password (SMTP_PASS) is not configured in Email Configurations or environment secrets.',
    };
  }

  const activeFromAddress = DEFAULT_HELPDESK_EMAIL;
  const toSerialized = Array.isArray(mailOptions.to)
    ? mailOptions.to.map((item) => String(item)).join(', ')
    : String(mailOptions.to || '');
  const toIncludesHelpdesk = toSerialized.toLowerCase().includes(DEFAULT_HELPDESK_EMAIL.toLowerCase());
  const normalizedOptions: nodemailer.SendMailOptions = {
    ...mailOptions,
    from: mailOptions.from || `"${cfg.senderName || DEFAULT_SENDER_NAME}" <${activeFromAddress}>`,
    replyTo: mailOptions.replyTo || activeFromAddress,
    ...(!mailOptions.bcc && !toIncludesHelpdesk ? { bcc: activeFromAddress } : {}),
  };

  const ports = Array.from(new Set([cfg.smtp.port, cfg.smtp.fallbackPort]));
  let lastError: any = null;

  for (const passCandidate of passwordCandidates) {
    for (const port of ports) {
      try {
        const transporter = createSmtpTransporter(port, passCandidate);
        const info = await transporter.sendMail(normalizedOptions);
        return {
          sentViaSmtp: true,
          messageId: info.messageId || fallbackId,
          portUsed: port,
        };
      } catch (err: any) {
        lastError = err;
      }
    }
  }

  return {
    sentViaSmtp: false,
    messageId: fallbackId,
    portUsed: cfg.smtp.port,
    error: lastError?.message || 'SMTP connection error',
  };
}

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
