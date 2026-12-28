import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CertificationChecklistItem,
  CreditCheckRecord,
  CustomComplianceChecklistTemplate,
  EmploymentDisclosureInfo,
  GeneratedAttachmentDoc,
  LihtcTicFormData,
  StripeCreditCheckConfig,
  SubmitterInfo,
  TicAsset,
  TicHouseholdMember,
  TicIncome,
  TosAgreementInfo,
} from '../types';
import SignaturePad from './SignaturePad';
import PdfCanvasViewer from './PdfCanvasViewer';
import {
  PAYMENT_STANDARDS_TABLE,
  evaluatePaymentStandardIncome,
  normalizeBedroomKey,
} from '../utils/paymentStandards';
import {
  ID_DOCUMENT_TYPE_OPTIONS,
  POST_SUBMIT_POLICY_DOCUMENTS,
  PROOF_OF_ID_CHECKLIST_KEY,
  PROOF_OF_ID_DEFINITION,
  buildCertificationChecklistItems,
  compileApplicationPacket,
  generateChecklistCoverPdfBytes,
  generateChecklistDocumentPreviewBytes,
  generatePostSubmitPolicySignedPdfBytes,
} from '../services/applicationPacketPdfService';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Check,
  CheckCircle2,
  ClipboardList,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Home,
  Info,
  Landmark,
  Lock,
  LogOut,
  Plus,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';

const AMPCG_LOGO_URL = '/ampcgfoundationlogo.png';
const AMPCG_LOGO_FALLBACK_URL = '/amp_compliance_cms_logo.png';
const EHO_LOGO_URL = '/eho-logo.svg';

export function isPublic0059ApplicationRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const search = new URLSearchParams(window.location.search);
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  return (
    search.get('apply') === '0059' ||
    search.get('page') === 'apply-0059' ||
    path.includes('/apply-0059') ||
    path.includes('/apply/0059') ||
    hash.includes('apply-0059') ||
    hash.includes('apply/0059')
  );
}

interface PublicProgramOption {
  id: string;
  name: string;
  awardAmount?: string;
  requirements?: string;
}

interface PublicPropertyOption {
  id: string;
  name: string;
  address?: string;
}

type ApplicationTypeChoice =
  | 'Initial Certification ** New M/I'
  | 'Recertification'
  | 'Report a Change';

const createBlankMember = (index: number): TicHouseholdMember => ({
  id: `m-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
  lastName: '',
  firstName: '',
  relationship: index === 0 ? 'HEAD' : '',
  dob: '',
  email: '',
  studentStatus: 'NA',
  ssnLastFour: '',
  sex: '',
  ethnicity: '',
  race: [],
  disabled: '',
});

const RACE_OPTIONS = [
  { code: '1', label: 'White' },
  { code: '2', label: 'Black/African American' },
  { code: '3', label: 'American Indian/Alaska Native' },
  { code: '4', label: 'Asian' },
  { code: '5', label: 'Native Hawaiian/Pacific Islander' },
];

type SigPadHandle = { clear: () => void; isEmpty: () => boolean; toDataURL: () => string | null } | null;

export interface RegisteredClientIdentity {
  email: string;
  name: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
}

const APPLICATION_HEADER_LABEL: Record<ApplicationTypeChoice, 'New Application' | 'Recertification' | 'Change'> = {
  'Initial Certification ** New M/I': 'New Application',
  Recertification: 'Recertification',
  'Report a Change': 'Change',
};

interface PublicTic0059ApplicationProps {
  embeddedInPortal?: boolean;
  onNavigatePortal?: (mode: 'client' | 'helpdesk', prefill?: { email?: string; fileNumber?: string }) => void;
  initialAuthToken?: string | null;
  initialClient?: RegisteredClientIdentity | null;
  onAuthenticated?: (payload: { token: string; client: RegisteredClientIdentity }) => void;
  onSignOut?: () => void;
}

const PublicTic0059Application: React.FC<PublicTic0059ApplicationProps> = ({
  embeddedInPortal = false,
  onNavigatePortal,
  initialAuthToken = null,
  initialClient = null,
  onAuthenticated,
  onSignOut,
}) => {
  const todayStr = new Date().toISOString().split('T')[0];

  // Registration / Sign-In Gate State (token kept strictly in React memory)
  const [authToken, setAuthToken] = useState<string | null>(initialAuthToken || null);
  const [registeredClient, setRegisteredClient] = useState<RegisteredClientIdentity | null>(initialClient || null);
  const [gateMode, setGateMode] = useState<'register' | 'signin'>('register');
  const [regFirstName, setRegFirstName] = useState('');
  const [regLastName, setRegLastName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [signInEmail, setSignInEmail] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Guided quick-start question state (auto-populates header type)
  const [hasSelectedHeaderType, setHasSelectedHeaderType] = useState(false);

  const [programs, setPrograms] = useState<PublicProgramOption[]>([]);
  const [properties, setProperties] = useState<PublicPropertyOption[]>([]);
  const [customChecklistItems, setCustomChecklistItems] = useState<CustomComplianceChecklistTemplate[]>([]);
  const [creditCheckConfig, setCreditCheckConfig] = useState<StripeCreditCheckConfig | null>(null);
  const [creditCheckRecord] = useState<CreditCheckRecord | null>(null);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('prog-lihtc-0059');
  const [selectedProgramName, setSelectedProgramName] = useState<string>(
    '0059 Tenant Income Certification (LIHTC / HCVP)'
  );

  const [applicationType, setApplicationType] = useState<ApplicationTypeChoice>(
    'Initial Certification ** New M/I'
  );
  const [applicantEmail, setApplicantEmail] = useState(initialClient?.email || '');
  const [applicantPhone, setApplicantPhone] = useState(initialClient?.phone || '');
  const [portalPassword, setPortalPassword] = useState('');

  // LEP, Head identifiers & Contact details (HCVP Housing Application)
  const [needsOtherLanguage, setNeedsOtherLanguage] = useState<'Yes' | 'No' | ''>('No');
  const [preferredLanguage, setPreferredLanguage] = useState('');
  const [legalNameMatchesSsc, setLegalNameMatchesSsc] = useState<'Yes' | 'No' | ''>('No');
  const [usedOtherNamesOrSsn, setUsedOtherNamesOrSsn] = useState<'Yes' | 'No' | ''>('No');
  const [otherNamesExplanation, setOtherNamesExplanation] = useState('');
  const [currentAddress, setCurrentAddress] = useState('');
  const [aptNo, setAptNo] = useState('');
  const [city, setCity] = useState('');
  const [addrState, setAddrState] = useState('');
  const [zip, setZip] = useState('');
  const [homePhone, setHomePhone] = useState('');
  const [workPhone, setWorkPhone] = useState('');

  // Emergency Contact
  const [emgName, setEmgName] = useState('');
  const [emgRelationship, setEmgRelationship] = useState('');
  const [emgAddress, setEmgAddress] = useState('');
  const [emgCity, setEmgCity] = useState('');
  const [emgState, setEmgState] = useState('');
  const [emgZip, setEmgZip] = useState('');
  const [emgPhone, setEmgPhone] = useState('');
  const [emgEmail, setEmgEmail] = useState('');

  // Household Follow-Up Questions
  const [ftStudentOver18, setFtStudentOver18] = useState<'Yes' | 'No' | ''>('No');
  const [ftStudentSchool, setFtStudentSchool] = useState('');
  const [spouseAbsent, setSpouseAbsent] = useState<'Yes' | 'No' | ''>('No');
  const [spouseAbsentWhere, setSpouseAbsentWhere] = useState('');
  const [spouseAbsentReturn, setSpouseAbsentReturn] = useState('');
  const [spouseAbsentIncome, setSpouseAbsentIncome] = useState<'Yes' | 'No' | ''>('');
  const [needsSpecialAccom, setNeedsSpecialAccom] = useState<'Yes' | 'No' | ''>('No');
  const [specialAccomDetails, setSpecialAccomDetails] = useState('');
  const [needsLiveInAide, setNeedsLiveInAide] = useState<'Yes' | 'No' | ''>('No');

  // Expenses & Rental / History (Optional / Leave blank if unknown)
  const [previousYearTaxIncome, setPreviousYearTaxIncome] = useState('');
  const [outsideBillAssistance, setOutsideBillAssistance] = useState<'Yes' | 'No' | ''>('');
  const [outsideBillDetails, setOutsideBillDetails] = useState('');
  const [pendingBenefits, setPendingBenefits] = useState<'Yes' | 'No' | ''>('');
  const [pendingBenefitsDetails, setPendingBenefitsDetails] = useState('');
  const [medicalExpensesAnnual, setMedicalExpensesAnnual] = useState<number>(0);
  const [attendantCareExpenses, setAttendantCareExpenses] = useState('');
  const [childCareMonthly, setChildCareMonthly] = useState<number>(0);
  const [childCareProvider, setChildCareProvider] = useState('');
  const [previousHousingAssistance, setPreviousHousingAssistance] = useState<'Yes' | 'No' | ''>('');
  const [previousHousingDetails, setPreviousHousingDetails] = useState('');
  const [evictedOrAskedToMove, setEvictedOrAskedToMove] = useState<'Yes' | 'No' | ''>('');
  const [currentLandlordName, setCurrentLandlordName] = useState('');
  const [currentLandlordContact, setCurrentLandlordContact] = useState('');
  const [currentLandlordEmail, setCurrentLandlordEmail] = useState('');
  const [previousLandlordName, setPreviousLandlordName] = useState('');
  const [previousLandlordContact, setPreviousLandlordContact] = useState('');
  const [previousLandlordEmail, setPreviousLandlordEmail] = useState('');
  const [personalReference1, setPersonalReference1] = useState('');
  const [personalReference2, setPersonalReference2] = useState('');
  const [vehicles, setVehicles] = useState('');
  const [hasPet, setHasPet] = useState<'Yes' | 'No' | ''>('');
  const [petDescription, setPetDescription] = useState('');

  // Zero Income Affidavit State
  const [declaredZeroIncome, setDeclaredZeroIncome] = useState(false);
  const [zeroAffidavitPrintName, setZeroAffidavitPrintName] = useState('');
  const [zeroAffidavitSsnLast4, setZeroAffidavitSsnLast4] = useState('');
  const [zeroAffidavitDate, setZeroAffidavitDate] = useState(todayStr);
  const [includeSoleSupport, setIncludeSoleSupport] = useState(false);
  const [soleSupportName, setSoleSupportName] = useState('');
  const [soleSupportDate, setSoleSupportDate] = useState(todayStr);

  // Submitter details are no longer collected from the applicant; server & PDF auto-derive from Head of Household.

  // Employment & Self-Employment Radio Disclosure
  const [employmentSelection, setEmploymentSelection] =
    useState<EmploymentDisclosureInfo['employmentSelection']>('not_employed');
  const [employerName, setEmployerName] = useState('');
  const [employerAddress, setEmployerAddress] = useState('');
  const [employerPhone, setEmployerPhone] = useState('');
  const [employerEmail, setEmployerEmail] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [empStartDate, setEmpStartDate] = useState('');
  const [payFrequency, setPayFrequency] = useState('Bi-Weekly');
  const [estimatedGrossAnnual, setEstimatedGrossAnnual] = useState<number>(0);

  const [businessName, setBusinessName] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [businessStartDate, setBusinessStartDate] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [estimatedNetAnnual, setEstimatedNetAnnual] = useState<number>(0);
  const [businessDescription, setBusinessDescription] = useState('');

  // Agreements & Authorizations
  const [reasonableAccomAck, setReasonableAccomAck] = useState(false);
  const [eligibilityHearingAck, setEligibilityHearingAck] = useState(false);
  const [criminalAuthAck, setCriminalAuthAck] = useState(false);
  const [criminalLegalName, setCriminalLegalName] = useState('');
  const [criminalMaidenNames, setCriminalMaidenNames] = useState('');
  const [criminalDob, setCriminalDob] = useState('');
  const [tosAccepted, setTosAccepted] = useState(false);
  const [programRulesAccepted, setProgramRulesAccepted] = useState(false);
  const [creditCheckConsentAck, setCreditCheckConsentAck] = useState(false);
  const [certifyAccuracy, setCertifyAccuracy] = useState(false);

  // PDF Preview Modal State (for Cover Checklist / Per-Document / Packet preview)
  const [previewPdf, setPreviewPdf] = useState<{ title: string; filename: string; url: string; mimeType?: string } | null>(null);
  const [isPreviewGenerating, setIsPreviewGenerating] = useState(false);
  const [previewingDocKey, setPreviewingDocKey] = useState<string | null>(null);

  // Per-Document Required Checklist Signatures
  const [documentSignatures, setDocumentSignatures] = useState<Record<string, string>>({});
  const [documentSignatureDates, setDocumentSignatureDates] = useState<Record<string, string>>({});
  const [appliedFromPrimaryKeys, setAppliedFromPrimaryKeys] = useState<Record<string, boolean>>({});
  const [primaryHeadSigUrl, setPrimaryHeadSigUrl] = useState<string | null>(null);

  // Additional Adult Signatures
  const [showSpouseSig, setShowSpouseSig] = useState(false);
  const [spousePrintedName, setSpousePrintedName] = useState('');
  const [showOtherAdultSig, setShowOtherAdultSig] = useState(false);
  const [otherAdultPrintedName, setOtherAdultPrintedName] = useState('');

  const [formData, setFormData] = useState<LihtcTicFormData>(() => {
    const head = createBlankMember(0);
    return {
      certificationOption: 'Initial Certification',
      otherTransferUnit: '',
      effectiveDate: todayStr,
      moveInDate: todayStr,
      propertyId: '',
      propertyName: '',
      county: '',
      bin: '',
      cmts: '',
      unitNumber: '',
      bedrooms: '1',
      address: '',
      householdMembers: [head],
      incomes: [
        {
          memberId: head.id,
          employmentWages: 0,
          socSecurityPensions: 0,
          publicAssistance: 0,
          otherIncome: 0,
        },
      ],
      assets: [],
      totalNonNecessaryPersonalProperty: 0,
      currentIncomeLimit: 0,
      programSelections: {},
      isOverIncome: false,
      tenantPaidRent: 0,
      utilityAllowance: 0,
      rentalAssistance: 0,
      otherFees: 0,
      applicableRentLimit: 0,
      isFederalAssistance: 'No',
      federalAssistanceType: '',
      otherFederalAssistance: '',
      areAllFullTimeStudents: 'No',
      studentExplanationCode: '',
      studentExplanationDocAttached: false,
      doNotWishToFurnishDemographics: false,
      tenantSignatureDates: [todayStr],
      ownerSignatureDate: '',
      incomeWorksheets: [],
    };
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    applicationId?: string;
    fileNumber: string;
    applicantName: string;
    applicantEmail: string;
    status: string;
    programName: string;
    applicationType: string;
    helpdeskEmail: string;
    submittedAt: string;
    isOverIncome?: boolean;
    overIncomeComment?: string;
    zeroIncomeSigned?: boolean;
    combinedPacketDoc?: GeneratedAttachmentDoc;
    individualDocs?: GeneratedAttachmentDoc[];
    checklistItems?: CertificationChecklistItem[];
    employmentSelection?: string;
  } | null>(null);

  // Post-submission Proof of Identification (encrypted upload, required BEFORE rules)
  const [idDocType, setIdDocType] = useState<string>(ID_DOCUMENT_TYPE_OPTIONS[0]);
  const [idConsentChecked, setIdConsentChecked] = useState(false);
  const [idSelectedFile, setIdSelectedFile] = useState<{
    name: string;
    mimeType: string;
    size: number;
    content: string;
  } | null>(null);
  const [idUploading, setIdUploading] = useState(false);
  const [idRemoving, setIdRemoving] = useState(false);
  const [idReplaceMode, setIdReplaceMode] = useState(false);
  const [idError, setIdError] = useState<string | null>(null);
  const [idNotice, setIdNotice] = useState<string | null>(null);
  const [uploadedProofOfId, setUploadedProofOfId] = useState<{
    id: string;
    filename: string;
    mimeType: string;
    size: number;
    idDocumentType: string;
    sha256Checksum?: string;
    uploadDate?: string;
  } | null>(null);
  const idFileInputRef = useRef<HTMLInputElement | null>(null);

  // Post-submission attached policy document review & e-signature states
  const [postSubmitReviewed, setPostSubmitReviewed] = useState<Record<string, boolean>>({});
  const [postSubmitSignedDocs, setPostSubmitSignedDocs] = useState<Record<string, { date: string; pdfUrl: string; filename: string }>>({});
  const [activePostSubmitDocKey, setActivePostSubmitDocKey] = useState<string | null>(POST_SUBMIT_POLICY_DOCUMENTS[0]?.key || null);
  const [postSubmitSigningKey, setPostSubmitSigningKey] = useState<string | null>(null);
  const [postSubmitError, setPostSubmitError] = useState<string | null>(null);
  const [postSubmitNotice, setPostSubmitNotice] = useState<string | null>(null);
  const postSubmitSigPadRefs = useRef<Record<string, SigPadHandle | null>>({});

  const sigPadRef = useRef<SigPadHandle>(null);
  const spouseSigPadRef = useRef<SigPadHandle>(null);
  const otherAdultSigPadRef = useRef<SigPadHandle>(null);
  const zeroIncomeSigPadRef = useRef<SigPadHandle>(null);
  const soleSupportSigPadRef = useRef<SigPadHandle>(null);
  const criminalSigPadRef = useRef<SigPadHandle>(null);
  const docSigPadRefs = useRef<Record<string, SigPadHandle | null>>({});

  useEffect(() => {
    let active = true;
    fetch('/api/public/programs')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const progs: PublicProgramOption[] = Array.isArray(data.programs) ? data.programs : [];
        const props: PublicPropertyOption[] = Array.isArray(data.properties) ? data.properties : [];
        const customItems: CustomComplianceChecklistTemplate[] = Array.isArray(data.customChecklistItems)
          ? data.customChecklistItems
          : [];
        setPrograms(progs);
        setProperties(props);
        setCustomChecklistItems(customItems);
        if (data.stripeCreditCheckConfig) {
          setCreditCheckConfig(data.stripeCreditCheckConfig);
        }
        if (progs.length > 0) {
          setSelectedProgramId(progs[0].id);
          setSelectedProgramName(progs[0].name);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const applyAuthenticatedClient = (token: string, client: RegisteredClientIdentity) => {
    setAuthToken(token);
    setRegisteredClient(client);
    setAuthError(null);
    setAuthNotice(null);

    if (client.email) {
      setApplicantEmail(client.email);
    }
    if (client.phone) {
      setApplicantPhone((prev) => prev || client.phone || '');
    }

    const nameParts = (client.name || '').trim().split(/\s+/).filter(Boolean);
    const derivedFirst = client.firstName || (nameParts.length > 0 && client.name !== 'Client' ? nameParts[0] : '');
    const derivedLast =
      client.lastName || (nameParts.length > 1 && client.name !== 'Client' ? nameParts.slice(1).join(' ') : '');

    setFormData((prev) => {
      if (!prev.householdMembers.length) return prev;
      const head = prev.householdMembers[0];
      const nextHead = {
        ...head,
        firstName: head.firstName || derivedFirst,
        lastName: head.lastName || derivedLast,
        email: client.email || head.email,
      };
      return {
        ...prev,
        householdMembers: [nextHead, ...prev.householdMembers.slice(1)],
      };
    });

    onAuthenticated?.({ token, client });
  };

  // Keep synced if parent ClientPortalApp signs in or signs out
  useEffect(() => {
    if (initialAuthToken && initialClient && initialAuthToken !== authToken) {
      applyAuthenticatedClient(initialAuthToken, initialClient);
    } else if (!initialAuthToken && embeddedInPortal && authToken) {
      setAuthToken(null);
      setRegisteredClient(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAuthToken, initialClient?.email, embeddedInPortal]);

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    const firstName = regFirstName.trim();
    const lastName = regLastName.trim();
    const email = regEmail.trim().toLowerCase();
    const phone = regPhone.trim();

    if (!firstName || !lastName) {
      setAuthError('Please enter your legal first and last name.');
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    if (regPassword.length < 6) {
      setAuthError('Please create a password of at least 6 characters.');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setAuthError('Passwords do not match. Please re-enter your password.');
      return;
    }

    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName,
          lastName,
          email,
          phone,
          password: regPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (res.status === 409 || data.alreadyRegistered) {
          setGateMode('signin');
          setSignInEmail(email);
          setAuthNotice('This email is already registered. Please sign in with your password to continue.');
          setAuthError(null);
          return;
        }
        setAuthError(data.error || 'Registration failed. Please check your information and try again.');
        return;
      }

      setRegPassword('');
      setRegConfirmPassword('');
      applyAuthenticatedClient(data.token, data.client);
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to reach server. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    const email = signInEmail.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    if (!signInPassword) {
      setAuthError('Please enter your password.');
      return;
    }

    setAuthLoading(true);
    try {
      const res = await fetch('/api/public/client-portal/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'password',
          email,
          password: signInPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuthError(data.error || 'Sign in failed. Please verify your email and password.');
        return;
      }

      setSignInPassword('');
      applyAuthenticatedClient(data.token, data.client);
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to reach server. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGateSignOut = () => {
    setAuthToken(null);
    setRegisteredClient(null);
    setHasSelectedHeaderType(false);
    setGateMode('signin');
    setSignInEmail(applicantEmail || '');
    onSignOut?.();
  };

  // Sync top certification drop select & guided quick-start cards into TIC certificationOption
  const handleApplicationTypeSelect = (choice: ApplicationTypeChoice, markConfirmed = true) => {
    setApplicationType(choice);
    if (markConfirmed) {
      setHasSelectedHeaderType(true);
    }
    setFormData((prev) => ({
      ...prev,
      certificationOption:
        choice === 'Initial Certification ** New M/I'
          ? 'Initial Certification'
          : choice === 'Recertification'
          ? 'Recertification'
          : 'Other',
      otherTransferUnit:
        choice === 'Report a Change'
          ? prev.otherTransferUnit || ''
          : prev.otherTransferUnit === 'Report a Change'
          ? ''
          : prev.otherTransferUnit,
    }));
  };

  // Keep incomes synced with household members
  useEffect(() => {
    setFormData((prev) => {
      const syncedIncomes: TicIncome[] = prev.householdMembers.map((m) => {
        const found = prev.incomes.find((i) => i.memberId === m.id);
        return (
          found || {
            memberId: m.id,
            employmentWages: 0,
            socSecurityPensions: 0,
            publicAssistance: 0,
            otherIncome: 0,
          }
        );
      });
      if (
        syncedIncomes.length === prev.incomes.length &&
        syncedIncomes.every((s, idx) => s.memberId === prev.incomes[idx]?.memberId)
      ) {
        return prev;
      }
      return { ...prev, incomes: syncedIncomes };
    });
  }, [formData.householdMembers]);

  // Auto-toggle spouse/additional adult signature panels if spouse/co-head or 2+ adults exist
  useEffect(() => {
    const hasSpouseOrCoHead = formData.householdMembers.some((m, idx) => {
      if (idx === 0) return false;
      const rel = (m.relationship || '').toLowerCase();
      return rel.includes('spouse') || rel.includes('co-head') || rel.includes('cohead');
    });
    if (hasSpouseOrCoHead && !showSpouseSig) {
      setShowSpouseSig(true);
    }
    if (formData.householdMembers.length >= 3 && !showOtherAdultSig) {
      setShowOtherAdultSig(true);
    }
  }, [formData.householdMembers, showSpouseSig, showOtherAdultSig]);

  const totalAnnualIncome = useMemo(
    () =>
      formData.incomes.reduce(
        (sum, i) =>
          sum +
          (i.employmentWages || 0) +
          (i.socSecurityPensions || 0) +
          (i.publicAssistance || 0) +
          (i.otherIncome || 0),
        0
      ),
    [formData.incomes]
  );

  const isZeroIncomeRequired = declaredZeroIncome || totalAnnualIncome === 0;

  const paymentStandardEval = useMemo(
    () =>
      evaluatePaymentStandardIncome(
        totalAnnualIncome,
        formData.bedrooms,
        formData.currentIncomeLimit
      ),
    [totalAnnualIncome, formData.bedrooms, formData.currentIncomeLimit]
  );

  const totalAssetCashValue = useMemo(
    () =>
      formData.assets.reduce((sum, a) => sum + (a.cashValue || 0), 0) +
      (formData.totalNonNecessaryPersonalProperty || 0),
    [formData.assets, formData.totalNonNecessaryPersonalProperty]
  );

  const totalAssetAnnualIncome = useMemo(
    () =>
      formData.assets.reduce(
        (sum, a) => sum + (a.cashValue || 0) * ((a.ai || 0) > 1 ? (a.ai || 0) / 100 : a.ai || 0),
        0
      ),
    [formData.assets]
  );

  const totalMonthlyTenantRent = useMemo(
    () => (formData.tenantPaidRent || 0) + (formData.utilityAllowance || 0) + (formData.otherFees || 0),
    [formData.tenantPaidRent, formData.utilityAllowance, formData.otherFees]
  );

  // Sync Head of Household defaults into Zero Income Affidavit, Criminal Auth & Submitter Info
  useEffect(() => {
    const head = formData.householdMembers[0];
    const fullName = `${head.firstName} ${head.lastName}`.trim();
    if (fullName && !zeroAffidavitPrintName) setZeroAffidavitPrintName(fullName);
    if (head.ssnLastFour && !zeroAffidavitSsnLast4) setZeroAffidavitSsnLast4(head.ssnLastFour);
    if (fullName && !criminalLegalName) setCriminalLegalName(fullName);
    if (head.dob && !criminalDob) setCriminalDob(head.dob);
  }, [
    formData.householdMembers,
    zeroAffidavitPrintName,
    zeroAffidavitSsnLast4,
    criminalLegalName,
    criminalDob,
  ]);

  const submitterInfoObj: SubmitterInfo = useMemo(() => {
    const head = formData.householdMembers[0];
    const headFull = `${head.firstName} ${head.lastName}`.trim();
    return {
      submittedByType: 'Applicant (Self)',
      submitterName: headFull,
      submitterRole: 'Head of Household',
      submitterOrganization: 'Direct Client Submission',
      submitterEmail: applicantEmail.trim(),
      submitterPhone: applicantPhone.trim() || homePhone.trim(),
    };
  }, [
    formData.householdMembers,
    applicantEmail,
    applicantPhone,
    homePhone,
  ]);

  const employmentInfoObj: EmploymentDisclosureInfo = useMemo(() => {
    const isCurrentlyEmployed = employmentSelection === 'employed' || employmentSelection === 'both';
    const isSelfEmployed = employmentSelection === 'self_employed' || employmentSelection === 'both';
    return {
      employmentSelection,
      isCurrentlyEmployed,
      isSelfEmployed,
      employerName: employerName.trim(),
      employerAddress: employerAddress.trim(),
      employerPhone: employerPhone.trim(),
      employerEmail: employerEmail.trim(),
      jobTitle: jobTitle.trim(),
      startDate: empStartDate,
      payFrequency,
      estimatedGrossAnnual,
      businessName: businessName.trim(),
      businessType: businessType.trim(),
      businessStartDate,
      businessAddress: businessAddress.trim(),
      estimatedNetAnnual,
      businessDescription: businessDescription.trim(),
    };
  }, [
    employmentSelection,
    employerName,
    employerAddress,
    employerPhone,
    employerEmail,
    jobTitle,
    empStartDate,
    payFrequency,
    estimatedGrossAnnual,
    businessName,
    businessType,
    businessStartDate,
    businessAddress,
    estimatedNetAnnual,
    businessDescription,
  ]);

  const tosAgreementObj: TosAgreementInfo = useMemo(
    () => ({
      accepted: tosAccepted,
      url: 'https://TOS.myampcg.online',
      acceptedAt: tosAccepted ? new Date().toISOString() : undefined,
      signedName: submitterInfoObj.submitterName || undefined,
    }),
    [tosAccepted, submitterInfoObj.submitterName]
  );

  const liveChecklistItems = useMemo(() => {
    const head = formData.householdMembers[0];
    const headFull = `${head.firstName} ${head.lastName}`.trim() || 'Applicant';
    return buildCertificationChecklistItems({
      fileNumber: 'PREVIEW',
      applicantName: headFull,
      applicantEmail: applicantEmail.trim() || 'pending@applicant',
      applicantPhone: applicantPhone.trim(),
      programId: selectedProgramId,
      programName: selectedProgramName,
      applicationType,
      ticData: formData,
      submitterInfo: submitterInfoObj,
      employmentInfo: employmentInfoObj,
      tosAgreement: tosAgreementObj,
      isZeroIncomeRequired,
      customChecklistItems,
      creditCheck: creditCheckRecord || undefined,
      creditCheckConfig: creditCheckConfig || undefined,
    });
  }, [
    formData,
    applicantEmail,
    applicantPhone,
    selectedProgramId,
    selectedProgramName,
    applicationType,
    submitterInfoObj,
    employmentInfoObj,
    tosAgreementObj,
    isZeroIncomeRequired,
    customChecklistItems,
    creditCheckRecord,
    creditCheckConfig,
  ]);

  const collectLiveDocumentSignatures = () => {
    const mergedSigs: Record<string, string> = { ...documentSignatures };
    const mergedDates: Record<string, string> = { ...documentSignatureDates };
    for (const item of liveChecklistItems) {
      if (!item.included) continue;
      if (!mergedSigs[item.key]) {
        const pad = docSigPadRefs.current[item.key];
        const padUrl = pad && !pad.isEmpty() ? pad.toDataURL() : null;
        if (padUrl) {
          mergedSigs[item.key] = padUrl;
          mergedDates[item.key] = mergedDates[item.key] || todayStr;
        }
      }
    }
    return { mergedSigs, mergedDates };
  };

  const buildDraftPacketInput = (
    fileNumber = 'PREVIEW',
    sigOverrides?: Record<string, string>,
    dateOverrides?: Record<string, string>
  ) => {
    const head = formData.householdMembers[0];
    const headFull = `${head.firstName} ${head.lastName}`.trim() || 'Applicant';
    const { mergedSigs, mergedDates } = collectLiveDocumentSignatures();
    const docSigs = sigOverrides || mergedSigs;
    const docDates = dateOverrides || mergedDates;
    const fallbackPrimarySig =
      (sigPadRef.current && !sigPadRef.current.isEmpty() ? sigPadRef.current.toDataURL() : null) ||
      primaryHeadSigUrl ||
      docSigs.tic_0059 ||
      docSigs.cover_checklist ||
      undefined;
    const criminalSig =
      (criminalSigPadRef.current && !criminalSigPadRef.current.isEmpty()
        ? criminalSigPadRef.current.toDataURL()
        : null) || undefined;
    const zeroSig =
      (zeroIncomeSigPadRef.current && !zeroIncomeSigPadRef.current.isEmpty()
        ? zeroIncomeSigPadRef.current.toDataURL()
        : null) || docSigs.zero_income_affidavit || undefined;

    const draftTicData: LihtcTicFormData = {
      ...formData,
      applicationType,
      tenantSignatureUrl: fallbackPrimarySig,
      tenantSignatureDates: [todayStr],
      lepInfo: {
        needsOtherLanguage,
        preferredLanguage,
        legalNameMatchesSsc,
        usedOtherNamesOrSsn,
        otherNamesExplanation,
        currentAddress,
        aptNo,
        city,
        state: addrState,
        zip,
        homePhone,
        workPhone,
        cellPhone: applicantPhone,
      },
      emergencyContact: {
        name: emgName,
        relationship: emgRelationship,
        address: emgAddress,
        city: emgCity,
        state: emgState,
        zip: emgZip,
        phone: emgPhone,
        email: emgEmail,
      },
      householdQuestions: {
        fullTimeStudentOver18: ftStudentOver18,
        studentSchoolName: ftStudentSchool,
        spouseTemporarilyAbsent: spouseAbsent,
        absentSpouseWhere: spouseAbsentWhere,
        absentSpouseReturnDate: spouseAbsentReturn,
        absentSpouseHasIncome: spouseAbsentIncome,
        needsSpecialAccommodation: needsSpecialAccom,
        specialAccommodationDetails: specialAccomDetails,
        needsLiveInAide,
      },
      expensesAndHistory: {
        previousYearTaxIncome,
        outsideBillAssistance,
        outsideBillDetails,
        pendingBenefits,
        pendingBenefitsDetails,
        medicalExpensesAnnual,
        attendantCareExpenses,
        childCareMonthly,
        childCareProvider,
        previousHousingAssistance,
        previousHousingDetails,
        evictedOrAskedToMove,
        currentLandlordName,
        currentLandlordContact,
        currentLandlordEmail,
        previousLandlordName,
        previousLandlordContact,
        previousLandlordEmail,
        personalReference1,
        personalReference2,
        vehicles,
        hasPet,
        petDescription,
      },
      agreements: {
        criminalHistoryAck: criminalAuthAck,
        criminalLegalName: criminalLegalName || headFull,
        criminalDob: criminalDob || head.dob,
        criminalMaidenNames,
        criminalSignatureUrl: criminalSig,
        eligibilityRequirementsAck: eligibilityHearingAck,
        texasHearingRightsAck: eligibilityHearingAck,
        reasonableAccommodationsAck: reasonableAccomAck,
        accuracyCertificationAck: certifyAccuracy,
        spousePrintedName,
        otherAdultPrintedName,
      },
      zeroIncomeAffidavit: isZeroIncomeRequired
        ? {
            required: true,
            declaredZeroIncome: true,
            printName: zeroAffidavitPrintName.trim() || headFull,
            ssnLastFour: zeroAffidavitSsnLast4.trim() || head.ssnLastFour,
            date: zeroAffidavitDate || todayStr,
            signatureUrl: zeroSig,
          }
        : undefined,
      submitterInfo: submitterInfoObj,
      employmentInfo: employmentInfoObj,
      tosAgreement: tosAgreementObj,
      certificationChecklist: liveChecklistItems,
      documentSignatures: docSigs,
      documentSignatureDates: docDates,
      creditCheck: creditCheckRecord || undefined,
    };

    return {
      fileNumber,
      applicantName: headFull,
      applicantEmail: applicantEmail.trim() || 'Not Yet Entered',
      applicantPhone: applicantPhone.trim() || homePhone.trim(),
      programId: selectedProgramId,
      programName: selectedProgramName,
      applicationType,
      ticData: draftTicData,
      submitterInfo: submitterInfoObj,
      employmentInfo: employmentInfoObj,
      tosAgreement: tosAgreementObj,
      isZeroIncomeRequired,
      documentSignatures: docSigs,
      documentSignatureDates: docDates,
      customChecklistItems,
      creditCheck: creditCheckRecord || undefined,
      creditCheckConfig: creditCheckConfig || undefined,
    };
  };

  const bytesToPdfDataUrl = (bytes: Uint8Array): string => {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return `data:application/pdf;base64,${btoa(binary)}`;
  };

  const handlePreviewChecklistCoverPdf = async () => {
    setIsPreviewGenerating(true);
    try {
      const packetInput = buildDraftPacketInput('PREVIEW');
      const bytes = await generateChecklistCoverPdfBytes(packetInput, liveChecklistItems);
      setPreviewPdf({
        title: 'Client Certification Checklist — Cover Page Preview',
        filename: 'Client_Certification_Checklist_Cover_Preview.pdf',
        url: bytesToPdfDataUrl(bytes),
      });
    } catch (err) {
      console.error('Cover page preview error:', err);
    } finally {
      setIsPreviewGenerating(false);
    }
  };

  const handlePreviewChecklistDoc = async (item: CertificationChecklistItem) => {
    setPreviewingDocKey(item.key);
    try {
      const packetInput = buildDraftPacketInput('PREVIEW');
      const bytes = await generateChecklistDocumentPreviewBytes(item.key, packetInput, liveChecklistItems);
      setPreviewPdf({
        title: `#${item.order} ${item.title}`,
        filename: item.filename || `${item.key}_Preview.pdf`,
        url: bytesToPdfDataUrl(bytes),
      });
    } catch (err) {
      console.error('Checklist document preview error:', err);
    } finally {
      setPreviewingDocKey(null);
    }
  };

  const handleApplyPrimarySigToUnsigned = () => {
    const primaryUrl =
      (sigPadRef.current && !sigPadRef.current.isEmpty() ? sigPadRef.current.toDataURL() : null) ||
      primaryHeadSigUrl;
    if (!primaryUrl) {
      setSubmitError('Please sign the Head of Household signature pad in Section 8D first before applying.');
      return;
    }
    setSubmitError(null);
    const nextSigs: Record<string, string> = { ...documentSignatures };
    const nextDates: Record<string, string> = { ...documentSignatureDates };
    const nextApplied: Record<string, boolean> = { ...appliedFromPrimaryKeys };
    for (const item of liveChecklistItems) {
      if (!item.included || item.requiresPostSubmitReview) continue;
      if (!nextSigs[item.key]) {
        nextSigs[item.key] = primaryUrl;
        nextDates[item.key] = todayStr;
        nextApplied[item.key] = true;
      }
    }
    setDocumentSignatures(nextSigs);
    setDocumentSignatureDates(nextDates);
    setAppliedFromPrimaryKeys(nextApplied);
  };

  const clearDocumentSignature = (docKey: string) => {
    docSigPadRefs.current[docKey]?.clear();
    setDocumentSignatures((prev) => {
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
    setDocumentSignatureDates((prev) => {
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
    setAppliedFromPrimaryKeys((prev) => {
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
  };

  const getDocumentSummaryLines = (item: CertificationChecklistItem): string[] => {
    const head = formData.householdMembers[0];
    const headFull = `${head.firstName} ${head.lastName}`.trim() || 'Head of Household';
    const fullAddr =
      [currentAddress, aptNo ? `Apt ${aptNo}` : '', city, addrState, zip].filter(Boolean).join(', ') ||
      'Address on file';

    switch (item.key) {
      case 'cover_checklist':
        return [
          `Action: ${applicationType} · Program: ${selectedProgramName}`,
          `Applicant: ${headFull} (${applicantEmail || 'Email pending'}) · ${fullAddr}`,
          `Submitter: ${submitterInfoObj.submitterName || headFull} (${submitterInfoObj.submittedByType})`,
        ];
      case 'tic_0059':
        return [
          `Property: ${formData.propertyName || 'Pending'} · Unit #${formData.unitNumber || 'TBD'} (${formData.bedrooms} BR)`,
          `Household Members: ${formData.householdMembers.length} · Gross Annual Income: $${totalAnnualIncome.toLocaleString()}`,
          `Total Cash Assets: $${totalAssetCashValue.toLocaleString()} · Tenant Rent: $${Number(formData.tenantPaidRent || 0).toLocaleString()}/mo`,
        ];
      case 'application_pdf':
        return [
          `Applicant Contact: ${headFull} · Phone: ${applicantPhone || homePhone || 'Pending'}`,
          `Emergency Contact: ${emgName || 'Optional / Blank'} · LEP Language: ${needsOtherLanguage === 'Yes' ? preferredLanguage || 'Requested' : 'English'}`,
          `Rental History & Criminal Auth (PL 104-120): ${criminalAuthAck ? 'Authorized' : 'Pending'}`,
        ];
      case 'student_status_pdf':
        return [
          `All Household Members Full-Time Students?: ${formData.areAllFullTimeStudents || 'No'}`,
          `Full-Time Student Age 18+?: ${ftStudentOver18 || 'No'}${ftStudentSchool ? ` (${ftStudentSchool})` : ''}`,
          `LIHTC Section 42 Exception Code: ${formData.areAllFullTimeStudents === 'Yes' ? formData.studentExplanationCode || 'Required' : 'N/A'}`,
        ];
      case 'consent_to_release':
        return [
          `HUD-9887 / Form L-30 Authorization for ${headFull} (${fullAddr})`,
          `Authorizes third-party verification of wages, bank accounts, benefits & housing compliance`,
          `Corresponds directly with AMPCG Compliance Desk (helpdesk@myampcg.online)`,
        ];
      case 'program_guidelines':
        return [
          `14-Day Mandatory Change Reporting, Annual Recertification, Fair Housing, VAWA & ADA Notice`,
          `Texas Property Code §92.3515 Hearing Rights & Habitability Standards`,
          `Terms of Service (https://TOS.myampcg.online): ${tosAccepted ? 'Agreed & Accepted' : 'Check Box Required in 8E'}`,
        ];
      case 'acceptance_of_program_rules':
        return [
          `Participant Acceptance of Occupancy Standards, Lease Compliance & Annual Recertification`,
          `Mandatory 14-Day Household Composition & Income Change Reporting · Fair Housing & VAWA Protections`,
          `Program Rules Agreement: ${programRulesAccepted ? 'Accepted & Acknowledged' : 'Check Box Required in 8E'}`,
        ];
      case 'employment_verification':
        return [
          `Employer: ${employerName || 'Pending'} (${employerPhone || employerEmail || 'Contact Pending'})`,
          `Position: ${jobTitle || 'Employed'} · Pay Frequency: ${payFrequency || 'Bi-Weekly'}`,
          `Estimated Annual Gross Wages: $${Number(estimatedGrossAnnual || 0).toLocaleString()} (EV-300 / HUD 4350.3)`,
        ];
      case 'self_employment_affidavit':
        return [
          `Business / Trade Name: ${businessName || `${headFull} (Sole Proprietor)`} · ${businessType || 'Independent'}`,
          `Business Address: ${businessAddress || fullAddr}`,
          `Estimated Anticipated Annual Net Income: $${Number(estimatedNetAnnual || 0).toLocaleString()} (24 CFR 5.609)`,
        ];
      case 'zero_income_affidavit':
        return [
          `Sworn $0.00 Income Declaration for ${zeroAffidavitPrintName || headFull}`,
          `Penalty of Perjury under 18 U.S.C. §1001 & 10-Business-Day Income Change Notice`,
          `Sole Support Contributor: ${includeSoleSupport ? soleSupportName || 'Included' : 'None Reported'}`,
        ];
      case 'credit_check_verification':
        return [
          `Credit Check & Financial Screening Consent: ${creditCheckConsentAck ? 'CONSENTED & ACKNOWLEDGED' : 'Acknowledgment Required in Section 8F'}`,
          `Authorization covers identity, rental history, and financial standing verification under FCRA (15 U.S.C. §1681 et seq.)`,
          `Applicant / Signer: ${headFull}`,
        ];
      default:
        if (item.isCustom) {
          return [
            item.description || 'Compliance Admin Additional Checklist Document',
            `Requirement: ${item.required ? 'Required Document' : 'Optional Document'} · Category: ${item.category}`,
            `Applicant: ${headFull} · Program: ${selectedProgramName}`,
          ];
        }
        return [item.title];
    }
  };

  const handleToggleZeroIncome = (checked: boolean) => {
    setDeclaredZeroIncome(checked);
    if (checked) {
      setFormData((prev) => ({
        ...prev,
        incomes: prev.incomes.map((i) => ({
          ...i,
          employmentWages: 0,
          socSecurityPensions: 0,
          publicAssistance: 0,
          otherIncome: 0,
        })),
      }));
    }
  };

  const handleFieldChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setFormData((prev) => ({ ...prev, [name]: checked }));
    } else if (type === 'number') {
      setFormData((prev) => ({ ...prev, [name]: parseFloat(value) || 0 }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const toggleProgramSelection = (programKey: string, pctKey: string) => {
    setFormData((prev) => {
      const currentProg = prev.programSelections?.[programKey] || {};
      const nextVal = !currentProg[pctKey];
      return {
        ...prev,
        programSelections: {
          ...(prev.programSelections || {}),
          [programKey]: {
            ...currentProg,
            [pctKey]: nextVal,
          },
        },
      };
    });
  };

  const handlePropertyNameChange = (val: string) => {
    const matched = properties.find((p) => p.name.toLowerCase() === val.trim().toLowerCase());
    setFormData((prev) => ({
      ...prev,
      propertyId: matched ? matched.id : '',
      propertyName: val,
      address: matched?.address ? matched.address : prev.address,
    }));
  };

  const updateMember = (id: string, field: keyof TicHouseholdMember, value: any) => {
    setFormData((prev) => ({
      ...prev,
      householdMembers: prev.householdMembers.map((m) => (m.id === id ? { ...m, [field]: value } : m)),
    }));
  };

  const toggleMemberRace = (id: string, raceCode: string) => {
    setFormData((prev) => ({
      ...prev,
      householdMembers: prev.householdMembers.map((m) => {
        if (m.id !== id) return m;
        const exists = m.race.includes(raceCode);
        return { ...m, race: exists ? m.race.filter((r) => r !== raceCode) : [...m.race, raceCode] };
      }),
    }));
  };

  const addMember = () => {
    if (formData.householdMembers.length >= 7) return;
    const newMem = createBlankMember(formData.householdMembers.length);
    setFormData((prev) => ({
      ...prev,
      householdMembers: [...prev.householdMembers, newMem],
    }));
  };

  const removeMember = (id: string) => {
    if (formData.householdMembers.length <= 1) return;
    setFormData((prev) => ({
      ...prev,
      householdMembers: prev.householdMembers.filter((m) => m.id !== id),
      assets: prev.assets.filter((a) => a.memberId !== id),
    }));
  };

  const updateIncome = (memberId: string, field: keyof Omit<TicIncome, 'memberId'>, val: number) => {
    if (val > 0 && declaredZeroIncome) {
      setDeclaredZeroIncome(false);
    }
    setFormData((prev) => ({
      ...prev,
      incomes: prev.incomes.map((i) => (i.memberId === memberId ? { ...i, [field]: val } : i)),
    }));
  };

  const addAsset = (memberId: string) => {
    const newAsset: TicAsset = {
      id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      memberId,
      type: '',
      cd: 'C',
      nr: 'N',
      cashValue: 0,
      ai: 0,
    };
    setFormData((prev) => ({ ...prev, assets: [...prev.assets, newAsset] }));
  };

  const updateAsset = (assetId: string, field: keyof TicAsset, val: any) => {
    setFormData((prev) => ({
      ...prev,
      assets: prev.assets.map((a) => (a.id === assetId ? { ...a, [field]: val } : a)),
    }));
  };

  const removeAsset = (assetId: string) => {
    setFormData((prev) => ({ ...prev, assets: prev.assets.filter((a) => a.id !== assetId) }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const head = formData.householdMembers[0];
    if (!head.firstName.trim() || !head.lastName.trim()) {
      setSubmitError('Please enter the Head of Household First Name and Last Name.');
      return;
    }
    if (!applicantEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicantEmail.trim())) {
      setSubmitError('Please enter a valid email address so we can send your confirmation.');
      return;
    }
    if (!formData.propertyName.trim() || !formData.unitNumber.trim()) {
      setSubmitError('Please provide the Property / Development Name and Unit Number (or enter TBD if pending).');
      return;
    }
    if (isZeroIncomeRequired) {
      if (!zeroAffidavitPrintName.trim()) {
        setSubmitError('Because $0 household income is reported, please enter your Print Name on the Zero Income Affidavit.');
        return;
      }
      if (!zeroIncomeSigPadRef.current || zeroIncomeSigPadRef.current.isEmpty()) {
        setSubmitError('Because $0 household income is reported, please sign the Zero Income Affidavit before submitting.');
        return;
      }
    }
    if (!reasonableAccomAck || !eligibilityHearingAck || !criminalAuthAck) {
      setSubmitError(
        'Please acknowledge the Reasonable Accommodations Notice, Eligibility & Hearing Notice, and Criminal History Background Check Authorization.'
      );
      return;
    }
    if (!tosAccepted) {
      setSubmitError(
        'Please review and agree to the Terms of Service at TOS.myampcg.online before submitting.'
      );
      return;
    }
    if (!programRulesAccepted) {
      setSubmitError(
        'Please review and acknowledge the Acceptance of Program Rules Agreement in Section 8E before submitting.'
      );
      return;
    }
    if (!creditCheckConsentAck) {
      setSubmitError(
        'Please review and acknowledge the Credit Check & Financial Screening Consent in Section 8F before submitting.'
      );
      return;
    }
    if (!criminalSigPadRef.current || criminalSigPadRef.current.isEmpty()) {
      setSubmitError('Please sign the Criminal History Background Check Authorization.');
      return;
    }
    const { mergedSigs, mergedDates } = collectLiveDocumentSignatures();
    const requiredChecklistDocs = liveChecklistItems.filter(
      (i) => i.included && i.required && !i.requiresPostSubmitReview
    );

    const headSigFrom8D =
      sigPadRef.current && !sigPadRef.current.isEmpty() ? sigPadRef.current.toDataURL() || undefined : undefined;
    const signatureDataUrl =
      headSigFrom8D ||
      mergedSigs.tic_0059 ||
      mergedSigs.cover_checklist ||
      Object.values(mergedSigs)[0];

    if (!signatureDataUrl) {
      setSubmitError('Please sign in the Head of Household Applicant E-Signature box before submitting.');
      return;
    }

    const unsignedChecklistDocs = requiredChecklistDocs.filter((item) => !mergedSigs[item.key]);
    if (unsignedChecklistDocs.length > 0) {
      setSubmitError(
        `Please sign every required document in Section 9 before submitting (${unsignedChecklistDocs
          .map((d) => `#${d.order} ${d.title}`)
          .join(', ')}).`
      );
      return;
    }

    if (!certifyAccuracy) {
      setSubmitError('Please check the Applicant Certification & Truthfulness statement before submitting.');
      return;
    }

    const spouseSignatureUrl =
      showSpouseSig && spouseSigPadRef.current && !spouseSigPadRef.current.isEmpty()
        ? spouseSigPadRef.current.toDataURL() || undefined
        : undefined;
    const otherAdultSignatureUrl =
      showOtherAdultSig && otherAdultSigPadRef.current && !otherAdultSigPadRef.current.isEmpty()
        ? otherAdultSigPadRef.current.toDataURL() || undefined
        : undefined;
    const zeroIncomeSigUrl =
      isZeroIncomeRequired && zeroIncomeSigPadRef.current && !zeroIncomeSigPadRef.current.isEmpty()
        ? zeroIncomeSigPadRef.current.toDataURL() || undefined
        : mergedSigs.zero_income_affidavit;
    const soleSupportSigUrl =
      isZeroIncomeRequired &&
      includeSoleSupport &&
      soleSupportSigPadRef.current &&
      !soleSupportSigPadRef.current.isEmpty()
        ? soleSupportSigPadRef.current.toDataURL() || undefined
        : undefined;
    const criminalSignatureUrl =
      criminalSigPadRef.current && !criminalSigPadRef.current.isEmpty()
        ? criminalSigPadRef.current.toDataURL() || undefined
        : undefined;

    const applicantFullName = `${head.firstName.trim()} ${head.lastName.trim()}`;
    const provisionalFileNumber = `CF-${Math.floor(100000 + Math.random() * 900000)}`;
    const submittedTimestamp = new Date().toISOString();

    setIsSubmitting(true);
    try {
      const finalizedTos: TosAgreementInfo = {
        accepted: true,
        url: 'https://TOS.myampcg.online',
        acceptedAt: submittedTimestamp,
        signedName: submitterInfoObj.submitterName || applicantFullName,
      };

      const enrichedTicData: LihtcTicFormData = {
        ...formData,
        clientFileNumber: provisionalFileNumber,
        applicationType,
        isOverIncome: paymentStandardEval.isOverIncome,
        overIncomeComment: paymentStandardEval.overIncomeComment,
        paymentStandardMonthly: paymentStandardEval.monthlyStandard,
        paymentStandardAnnual: paymentStandardEval.annualStandard,
        tenantSignatureUrl: signatureDataUrl,
        spouseSignatureUrl,
        otherAdultSignatureUrl,
        tenantSignatureDates: [todayStr],
        lepInfo: {
          needsOtherLanguage,
          preferredLanguage,
          legalNameMatchesSsc,
          usedOtherNamesOrSsn,
          otherNamesExplanation,
          currentAddress,
          aptNo,
          city,
          state: addrState,
          zip,
          homePhone,
          workPhone,
          cellPhone: applicantPhone,
        },
        emergencyContact: {
          name: emgName,
          relationship: emgRelationship,
          address: emgAddress,
          city: emgCity,
          state: emgState,
          zip: emgZip,
          phone: emgPhone,
          email: emgEmail,
        },
        householdQuestions: {
          fullTimeStudentOver18: ftStudentOver18,
          studentSchoolName: ftStudentSchool,
          spouseTemporarilyAbsent: spouseAbsent,
          absentSpouseWhere: spouseAbsentWhere,
          absentSpouseReturnDate: spouseAbsentReturn,
          absentSpouseHasIncome: spouseAbsentIncome,
          needsSpecialAccommodation: needsSpecialAccom,
          specialAccommodationDetails: specialAccomDetails,
          needsLiveInAide,
        },
        expensesAndHistory: {
          previousYearTaxIncome,
          outsideBillAssistance,
          outsideBillDetails,
          pendingBenefits,
          pendingBenefitsDetails,
          medicalExpensesAnnual,
          attendantCareExpenses,
          childCareMonthly,
          childCareProvider,
          previousHousingAssistance,
          previousHousingDetails,
          evictedOrAskedToMove,
          currentLandlordName,
          currentLandlordContact,
          currentLandlordEmail,
          previousLandlordName,
          previousLandlordContact,
          previousLandlordEmail,
          personalReference1,
          personalReference2,
          vehicles,
          hasPet,
          petDescription,
        },
        agreements: {
          criminalHistoryAck: criminalAuthAck,
          criminalLegalName: criminalLegalName || applicantFullName,
          criminalDob: criminalDob || head.dob,
          criminalMaidenNames,
          criminalSignatureUrl,
          eligibilityRequirementsAck: eligibilityHearingAck,
          texasHearingRightsAck: eligibilityHearingAck,
          reasonableAccommodationsAck: reasonableAccomAck,
          accuracyCertificationAck: certifyAccuracy,
          creditCheckConsentAck,
          creditCheckConsentLegalName: applicantFullName,
          spousePrintedName,
          otherAdultPrintedName,
        },
        zeroIncomeAffidavit: isZeroIncomeRequired
          ? {
              required: true,
              declaredZeroIncome: true,
              printName: zeroAffidavitPrintName.trim(),
              ssnLastFour: zeroAffidavitSsnLast4.trim(),
              date: zeroAffidavitDate || todayStr,
              signatureUrl: zeroIncomeSigUrl,
              soleSupportName: includeSoleSupport ? soleSupportName.trim() : undefined,
              soleSupportSignatureUrl: includeSoleSupport ? soleSupportSigUrl : undefined,
              soleSupportDate: includeSoleSupport ? soleSupportDate : undefined,
            }
          : {
              required: false,
              declaredZeroIncome: false,
              printName: '',
              ssnLastFour: '',
              date: '',
            },
        submitterInfo: submitterInfoObj,
        employmentInfo: employmentInfoObj,
        tosAgreement: finalizedTos,
        documentSignatures: mergedSigs,
        documentSignatureDates: mergedDates,
        creditCheck: creditCheckRecord || undefined,
      };

      // Compile all applicable documents in checklist order into one Combined PDF + ordered individual PDFs
      const compiledPacket = await compileApplicationPacket({
        fileNumber: provisionalFileNumber,
        applicantName: applicantFullName,
        applicantEmail: applicantEmail.trim(),
        applicantPhone: applicantPhone.trim() || homePhone.trim() || workPhone.trim(),
        programId: selectedProgramId,
        programName: selectedProgramName,
        applicationType,
        submittedAt: submittedTimestamp,
        ticData: enrichedTicData,
        submitterInfo: submitterInfoObj,
        employmentInfo: employmentInfoObj,
        tosAgreement: finalizedTos,
        isZeroIncomeRequired,
        documentSignatures: mergedSigs,
        documentSignatureDates: mergedDates,
        customChecklistItems,
        creditCheck: creditCheckRecord || undefined,
        creditCheckConfig: creditCheckConfig || undefined,
      });

      enrichedTicData.certificationChecklist = compiledPacket.checklistItems;

      const response = await fetch('/api/public/tic-applications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          fileNumber: provisionalFileNumber,
          applicantName: applicantFullName,
          applicantEmail: applicantEmail.trim(),
          applicantPhone: applicantPhone.trim() || homePhone.trim() || workPhone.trim(),
          ...(portalPassword.trim().length >= 6 ? { portalPassword: portalPassword.trim() } : {}),
          programId: selectedProgramId,
          programName: selectedProgramName,
          ticData: enrichedTicData,
          submitterInfo: submitterInfoObj,
          employmentInfo: employmentInfoObj,
          tosAgreement: finalizedTos,
          certificationChecklist: compiledPacket.checklistItems,
          customChecklistItems,
          creditCheck: creditCheckRecord || undefined,
          documentSignatures: mergedSigs,
          documentSignatureDates: mergedDates,
          generatedAttachments: [compiledPacket.combinedDoc, ...compiledPacket.individualDocs],
        }),
      });

      const result = await response.json();
      if (!response.ok || !result.success) {
        if (response.status === 401 || result.requiresRegistration) {
          setAuthToken(null);
          setRegisteredClient(null);
          setAuthError(result.error || 'Please register or sign in before submitting your application.');
          return;
        }
        setSubmitError(result.error || 'Submission failed. Please verify required fields and try again.');
        return;
      }

      setSubmittedReceipt({
        applicationId: result.application.id,
        fileNumber: result.application.clientFileNumber,
        applicantName: result.application.clientName,
        applicantEmail: result.application.email,
        status: result.application.status,
        programName: result.application.programName || selectedProgramName,
        applicationType,
        helpdeskEmail: result.helpdeskEmail || 'helpdesk@myampcg.online',
        submittedAt: result.application.submittedAt || submittedTimestamp,
        isOverIncome: Boolean(result.application?.ticData?.isOverIncome),
        overIncomeComment: result.application?.ticData?.overIncomeComment || '',
        zeroIncomeSigned: Boolean(isZeroIncomeRequired && zeroIncomeSigUrl),
        combinedPacketDoc: compiledPacket.combinedDoc,
        individualDocs: compiledPacket.individualDocs,
        checklistItems: compiledPacket.checklistItems,
        employmentSelection,
      });
    } catch (err: any) {
      setSubmitError(err?.message || 'Network error while submitting application.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openGeneratedDocPreview = (doc: GeneratedAttachmentDoc) => {
    const contentUrl = doc.content?.startsWith('data:')
      ? doc.content
      : `data:application/pdf;base64,${doc.content || ''}`;
    setPreviewPdf({ title: doc.title, filename: doc.filename, url: contentUrl });
  };

  const printPdfSource = (srcUrl: string) => {
    if (!srcUrl) {
      window.print();
      return;
    }
    let printUrl = srcUrl;
    let revokeLater = false;
    if (!srcUrl.startsWith('blob:')) {
      try {
        const b64 = srcUrl.includes('base64,') ? srcUrl.split('base64,')[1] : srcUrl;
        const raw = atob(b64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        printUrl = URL.createObjectURL(blob);
        revokeLater = true;
      } catch {
        printUrl = srcUrl;
      }
    }

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.src = printUrl;
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.print();
      }
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        if (revokeLater) URL.revokeObjectURL(printUrl);
      }, 60000);
    };
    document.body.appendChild(iframe);
  };

  const handlePrintFullSignedPacket = () => {
    if (submittedReceipt?.combinedPacketDoc?.content) {
      printPdfSource(submittedReceipt.combinedPacketDoc.content);
      return;
    }
    window.print();
  };

  const handleSignPostSubmitPolicy = async (policyKey: string) => {
    if (!submittedReceipt?.applicationId) {
      setPostSubmitError('Unable to locate your submitted application ID. Please open portal.myampcg.online to sign.');
      return;
    }
    if (!authToken) {
      setPostSubmitError('Your session has expired. Please open portal.myampcg.online and sign in to finish signing.');
      return;
    }
    if (!uploadedProofOfId) {
      setPostSubmitError('Please upload your Proof of Identification document above before signing the House Rules and Policies.');
      return;
    }
    const policy = POST_SUBMIT_POLICY_DOCUMENTS.find((p) => p.key === policyKey);
    if (!policy) return;

    if (!postSubmitReviewed[policyKey]) {
      setPostSubmitError(`Please check the box confirming you reviewed "${policy.title}" before signing.`);
      return;
    }
    const pad = postSubmitSigPadRefs.current[policyKey];
    if (!pad || pad.isEmpty()) {
      setPostSubmitError(`Please draw your electronic signature for "${policy.title}".`);
      return;
    }
    const sigDataUrl = pad.toDataURL();
    if (!sigDataUrl) {
      setPostSubmitError('Could not capture your signature image. Please try drawing again.');
      return;
    }

    setPostSubmitError(null);
    setPostSubmitNotice(null);
    setPostSubmitSigningKey(policyKey);

    try {
      const signedDate = new Date().toISOString().split('T')[0];
      const pdfBytes = await generatePostSubmitPolicySignedPdfBytes(policyKey, {
        fileNumber: submittedReceipt.fileNumber,
        applicantName: submittedReceipt.applicantName,
        applicantEmail: submittedReceipt.applicantEmail,
        signatureDataUrl: sigDataUrl,
        signedDate,
      });
      const pdfDataUrl = bytesToDataUrl(pdfBytes);
      const safeFileNo = submittedReceipt.fileNumber.replace(/[^A-Za-z0-9_-]/g, '') || 'FILE';
      const filename = `${policy.filenamePrefix}_Signed_${safeFileNo}.pdf`;

      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(submittedReceipt.applicationId)}/sign`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            signatureDataUrl: sigDataUrl,
            docKey: policyKey,
            signAllPending: false,
            signerName: submittedReceipt.applicantName,
            upsertAttachment: {
              id: `att-${policyKey}-${Date.now()}`,
              order: (submittedReceipt.checklistItems?.find((c) => c.key === policyKey)?.order) || 14,
              key: policyKey,
              title: `${policy.title} (Signed)`,
              filename,
              mimeType: 'application/pdf',
              size: pdfBytes.length,
              content: pdfDataUrl,
              isCombinedPacket: false,
              uploadDate: new Date().toLocaleDateString('en-US'),
              signatureDate: signedDate,
            },
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setPostSubmitError(data.error || 'Could not save your signature. Please try again.');
        return;
      }

      setPostSubmitSignedDocs((prev) => ({
        ...prev,
        [policyKey]: { date: signedDate, pdfUrl: pdfDataUrl, filename },
      }));
      setSubmittedReceipt((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          checklistItems: (data.application?.certificationChecklist || prev.checklistItems || []).map((item: CertificationChecklistItem) =>
            item.key === policyKey ? { ...item, status: 'Included' } : item
          ),
        };
      });
      setPostSubmitNotice(`Signed "${policy.title}" and attached it to your application file.`);

      // Advance to next unsigned post-submission document if any
      const nextUnsigned = POST_SUBMIT_POLICY_DOCUMENTS.find(
        (p) => p.key !== policyKey && !postSubmitSignedDocs[p.key]
      );
      setActivePostSubmitDocKey(nextUnsigned?.key || null);
    } catch (err: any) {
      setPostSubmitError(err?.message || 'Error recording your signature. Please try again.');
    } finally {
      setPostSubmitSigningKey(null);
    }
  };

  const closeReceiptPreview = () => {
    if (previewPdf?.url?.startsWith('blob:')) {
      URL.revokeObjectURL(previewPdf.url);
    }
    setPreviewPdf(null);
  };

  const handleSelectProofOfIdFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIdError(null);
    setIdNotice(null);
    const file = e.target.files?.[0];
    if (!file) {
      setIdSelectedFile(null);
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setIdError('Only PDF, PNG, JPEG, or WEBP files are accepted for Proof of Identification.');
      e.target.value = '';
      return;
    }
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      setIdError('File must be between 1 byte and 10 MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setIdSelectedFile({
        name: file.name,
        mimeType: file.type,
        size: file.size,
        content: String(reader.result || ''),
      });
    };
    reader.onerror = () => setIdError('Could not read the selected file. Please try again.');
    reader.readAsDataURL(file);
  };

  const handleUploadProofOfId = async () => {
    if (!submittedReceipt?.applicationId || !authToken) {
      setIdError('Your session has expired. Please sign in at portal.myampcg.online to upload your ID.');
      return;
    }
    if (!idSelectedFile) {
      setIdError('Please select a valid government-issued ID file (PDF, PNG, JPEG, or WEBP).');
      return;
    }
    if (!idConsentChecked) {
      setIdError('Please check the privacy and security consent box before uploading your ID.');
      return;
    }
    setIdError(null);
    setIdNotice(null);
    setIdUploading(true);
    try {
      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(submittedReceipt.applicationId)}/upload`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            checklistKey: PROOF_OF_ID_CHECKLIST_KEY,
            idDocumentType: idDocType,
            consentAcknowledged: true,
            title: `Proof of Identification — ${idDocType}`,
            filename: idSelectedFile.name,
            content: idSelectedFile.content,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setIdError(data.error || 'Could not upload your Proof of Identification. Please try again.');
        return;
      }
      const savedAtt = (data.application?.generatedAttachments || []).find(
        (a: GeneratedAttachmentDoc) => a.key === PROOF_OF_ID_CHECKLIST_KEY
      );
      if (savedAtt) {
        setUploadedProofOfId({
          id: savedAtt.id,
          filename: savedAtt.filename,
          mimeType: savedAtt.mimeType,
          size: savedAtt.size,
          idDocumentType: savedAtt.idDocumentType || idDocType,
          sha256Checksum: savedAtt.sha256Checksum,
          uploadDate: savedAtt.uploadDate,
        });
      }
      setSubmittedReceipt((prev) =>
        prev
          ? {
              ...prev,
              checklistItems: data.application?.certificationChecklist || prev.checklistItems,
            }
          : prev
      );
      setIdSelectedFile(null);
      setIdReplaceMode(false);
      if (idFileInputRef.current) idFileInputRef.current.value = '';
      setIdNotice('Proof of Identification uploaded and encrypted securely. You may now review and sign the rules and policies below.');
      setPostSubmitError(null);
    } catch (err: any) {
      setIdError(err?.message || 'Error uploading Proof of Identification.');
    } finally {
      setIdUploading(false);
    }
  };

  const handlePreviewUploadedId = async () => {
    if (!submittedReceipt?.applicationId || !authToken || !uploadedProofOfId) return;
    setIdError(null);
    try {
      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(submittedReceipt.applicationId)}/attachments/${encodeURIComponent(uploadedProofOfId.id)}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
      if (!res.ok) {
        setIdError('Unable to load protected preview. Please try again.');
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      setPreviewPdf({
        title: `Proof of Identification — ${uploadedProofOfId.idDocumentType}`,
        filename: uploadedProofOfId.filename,
        url: blobUrl,
        mimeType: uploadedProofOfId.mimeType,
      });
    } catch {
      setIdError('Unable to load protected preview.');
    }
  };

  const handleRemoveUploadedId = async () => {
    if (!submittedReceipt?.applicationId || !authToken || !uploadedProofOfId) return;
    setIdError(null);
    setIdNotice(null);
    setIdRemoving(true);
    try {
      const res = await fetch(
        `/api/public/client-portal/applications/${encodeURIComponent(submittedReceipt.applicationId)}/attachments/${encodeURIComponent(uploadedProofOfId.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setIdError(data.error || 'Could not remove the uploaded document.');
        return;
      }
      setUploadedProofOfId(null);
      setIdReplaceMode(false);
      setIdConsentChecked(false);
      setSubmittedReceipt((prev) =>
        prev
          ? {
              ...prev,
              checklistItems: data.application?.certificationChecklist || prev.checklistItems,
            }
          : prev
      );
      setIdNotice('Uploaded ID document removed. Please upload a valid Proof of Identification before signing the rules and policies.');
    } catch {
      setIdError('Could not remove the uploaded document.');
    } finally {
      setIdRemoving(false);
    }
  };

  if (submittedReceipt) {
    const remainingPostDocs = POST_SUBMIT_POLICY_DOCUMENTS.filter((p) => !postSubmitSignedDocs[p.key]);
    const remainingTotalCount = remainingPostDocs.length + (uploadedProofOfId ? 0 : 1);
    const proofOfIdOrder =
      submittedReceipt.checklistItems?.find((c) => c.key === PROOF_OF_ID_CHECKLIST_KEY)?.order ||
      (submittedReceipt.individualDocs?.length || 11) + 1;
    return (
      <div className={embeddedInPortal ? 'flex justify-center' : 'min-h-screen bg-slate-100 py-10 px-4 flex items-center justify-center'}>
        <div className="max-w-3xl w-full bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
          <div className="bg-slate-900 text-white px-8 py-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2 shrink-0">
                <img
                  src={AMPCG_LOGO_URL}
                  alt="AMPCG Foundation"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = AMPCG_LOGO_FALLBACK_URL;
                  }}
                  className="h-24 w-auto bg-white rounded-lg p-1.5 shrink-0"
                />
                <img
                  src={EHO_LOGO_URL}
                  alt="Equal Housing Opportunity"
                  className="h-24 w-auto bg-white rounded-lg p-1.5 shrink-0"
                />
              </div>
              <div>
                <p className="text-xs uppercase tracking-widest text-emerald-400 font-bold">
                  Application Submitted · {submittedReceipt.applicationType}
                </p>
                <h1 className="text-xl sm:text-2xl font-bold mt-0.5">
                  Program Application Received
                </h1>
              </div>
            </div>
            <CheckCircle2 className="w-10 h-10 text-emerald-400 shrink-0" />
          </div>
          <div className="p-8 space-y-5">
            <p className="text-slate-700 leading-relaxed text-sm">
              Thank you, <strong>{submittedReceipt.applicantName}</strong>. Your Program Application (0059 Tenant
              Income Certification) and compiled packet have been submitted to our{' '}
              <strong>Applications / Waitlist</strong> queue, and a confirmation email has been sent to{' '}
              <strong className="font-mono">{submittedReceipt.applicantEmail}</strong>.
            </p>

            {submittedReceipt.isOverIncome && (
              <div className="p-4 rounded-xl border-2 border-red-600 bg-red-50 text-red-700">
                <p className="text-sm font-extrabold uppercase tracking-wide">
                  OVER INCOME NOTICE
                </p>
                <p className="text-xs font-bold mt-1">
                  {submittedReceipt.overIncomeComment ||
                    'Reported household income exceeds the HCHA Payment Standard for the selected unit size.'}
                </p>
              </div>
            )}

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs uppercase font-bold text-slate-500">Confirmation / File #</p>
                <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {submittedReceipt.fileNumber}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase font-bold text-slate-500">Waitlist Status</p>
                <p className="font-bold text-amber-800 mt-1">{submittedReceipt.status}</p>
              </div>
              <div>
                <p className="text-xs uppercase font-bold text-slate-500">Program</p>
                <p className="font-medium text-slate-800">{submittedReceipt.programName}</p>
              </div>
              <div>
                <p className="text-xs uppercase font-bold text-slate-500">Terms of Service</p>
                <p className="font-medium text-emerald-800">Agreed (TOS.myampcg.online)</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs uppercase font-bold text-slate-500">Submitted Timestamp</p>
                <p className="text-xs font-mono text-slate-600 tabular-nums">
                  {new Date(submittedReceipt.submittedAt).toLocaleString()}
                </p>
              </div>
            </div>

            {submittedReceipt.combinedPacketDoc && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Compiled Application Packet PDF (Checklist Order)
                    </h2>
                    <p className="text-xs text-slate-600">
                      Attached directly to your Applicant File &amp; Compliance Waitlist Record ({submittedReceipt.individualDocs?.length || 0} documents compiled).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handlePrintFullSignedPacket}
                      className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print Signed Copy (PDF)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openGeneratedDocPreview(submittedReceipt.combinedPacketDoc!)}
                      className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Preview Combined PDF</span>
                    </button>
                    <a
                      href={submittedReceipt.combinedPacketDoc.content}
                      download={submittedReceipt.combinedPacketDoc.filename}
                      className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Combined PDF</span>
                    </a>
                  </div>
                </div>

                {submittedReceipt.individualDocs && submittedReceipt.individualDocs.length > 0 && (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                    {submittedReceipt.individualDocs.map((doc) => (
                      <div key={doc.id} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-slate-500 mr-2">#{doc.order}</span>
                          <span className="font-semibold text-slate-800">{doc.title}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() => openGeneratedDocPreview(doc)}
                            className="text-blue-600 hover:underline font-semibold"
                          >
                            View
                          </button>
                          <a
                            href={doc.content}
                            download={doc.filename}
                            className="text-slate-600 hover:text-slate-900 font-semibold"
                          >
                            Download
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Post-Submission Certification Checklist — Proof of ID FIRST (Encrypted), then Attached Policy Documents */}
            <div className="border-2 border-amber-300 bg-amber-50/40 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                    Certification Checklist · Action Required After Submission
                  </p>
                  <h2 className="text-base font-bold text-slate-900 mt-0.5">
                    1. Upload Proof of Identification &nbsp;&rarr;&nbsp; 2. Review &amp; Sign Rules &amp; Policies
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Upload your government-issued photo ID securely first, then review and electronically sign the attached policy documents below. You can also finish anytime in{' '}
                    <span className="font-mono font-semibold text-slate-800">portal.myampcg.online</span>.
                  </p>
                </div>
                <span
                  className={`text-xs font-bold px-3 py-1 rounded-lg border whitespace-nowrap shrink-0 ${
                    remainingTotalCount === 0
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-amber-100 text-amber-900 border-amber-300'
                  }`}
                >
                  {remainingTotalCount === 0
                    ? 'All Checklist Steps Complete'
                    : `${remainingTotalCount} Not yet started`}
                </span>
              </div>

              {/* Step A — Proof of Identification (Encrypted Upload, BEFORE Rules) */}
              <div
                className={`rounded-xl border-2 overflow-hidden bg-white ${
                  uploadedProofOfId ? 'border-emerald-300' : 'border-blue-300'
                }`}
              >
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 border-b border-slate-200">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-500">#{proofOfIdOrder}</span>
                      <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-emerald-700" />
                        <span>{PROOF_OF_ID_DEFINITION.title}</span>
                      </h3>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">{PROOF_OF_ID_DEFINITION.description}</p>
                  </div>
                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-md border whitespace-nowrap shrink-0 ${
                      uploadedProofOfId
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-amber-50 text-amber-800 border-amber-300'
                    }`}
                  >
                    {uploadedProofOfId ? 'Uploaded (Encrypted)' : 'Not yet started'}
                  </span>
                </div>

                <div className="p-4 space-y-3">
                  <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      <strong>Data Protection:</strong> Encrypted at rest (AES-256-GCM) · Private authenticated access only · Never emailed or bundled in general packets.
                    </span>
                  </div>

                  {idError && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <span>{idError}</span>
                    </div>
                  )}
                  {idNotice && (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <span>{idNotice}</span>
                    </div>
                  )}

                  {uploadedProofOfId && !idReplaceMode ? (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">{uploadedProofOfId.idDocumentType}</p>
                        <p className="text-[11px] text-slate-600 font-mono truncate mt-0.5">
                          {uploadedProofOfId.filename} · {Math.max(1, Math.round((uploadedProofOfId.size || 0) / 1024))} KB
                          {uploadedProofOfId.sha256Checksum ? ` · ref ${uploadedProofOfId.sha256Checksum}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handlePreviewUploadedId}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIdReplaceMode(true);
                            setIdError(null);
                            setIdNotice(null);
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          disabled={idRemoving}
                          onClick={handleRemoveUploadedId}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{idRemoving ? 'Removing...' : 'Remove'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            ID Document Type *
                          </label>
                          <select
                            value={idDocType}
                            onChange={(e) => setIdDocType(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                          >
                            {ID_DOCUMENT_TYPE_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Select ID File (PDF, PNG, JPEG, WEBP · Max 10 MB) *
                          </label>
                          <input
                            ref={idFileInputRef}
                            type="file"
                            accept=".pdf,image/png,image/jpeg,image/webp"
                            onChange={handleSelectProofOfIdFile}
                            className="block w-full text-xs text-slate-600 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100 cursor-pointer"
                          />
                        </div>
                      </div>

                      {idSelectedFile && (
                        <p className="text-[11px] font-mono text-slate-600">
                          Ready to encrypt &amp; upload: {idSelectedFile.name} ({Math.max(1, Math.round(idSelectedFile.size / 1024))} KB)
                        </p>
                      )}

                      <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={idConsentChecked}
                          onChange={(e) => setIdConsentChecked(e.target.checked)}
                          className="mt-0.5 w-4 h-4 text-blue-600 rounded border-slate-300"
                        />
                        <span>
                          I consent to the encrypted storage of my identification document solely for program eligibility verification under strict privacy controls.
                        </span>
                      </label>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {idReplaceMode && (
                          <button
                            type="button"
                            onClick={() => {
                              setIdReplaceMode(false);
                              setIdSelectedFile(null);
                              setIdError(null);
                            }}
                            className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={idUploading || !idSelectedFile || !idConsentChecked}
                          onClick={handleUploadProofOfId}
                          className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{idUploading ? 'Encrypting & Uploading...' : 'Upload ID Securely'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {!uploadedProofOfId && (
                <div className="p-3 rounded-lg bg-amber-100/80 border border-amber-300 text-amber-950 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Upload your <strong>Proof of Identification</strong> above first before signing the Program House Rules and Policies below.
                  </span>
                </div>
              )}

              {postSubmitError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{postSubmitError}</span>
                </div>
              )}
              {postSubmitNotice && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>{postSubmitNotice}</span>
                </div>
              )}

              <div className="space-y-3">
                {POST_SUBMIT_POLICY_DOCUMENTS.map((policy, idx) => {
                  const signedInfo = postSubmitSignedDocs[policy.key];
                  const isExpanded = activePostSubmitDocKey === policy.key;
                  const isSigningThis = postSubmitSigningKey === policy.key;
                  const checklistOrder =
                    submittedReceipt.checklistItems?.find((c) => c.key === policy.key)?.order ||
                    proofOfIdOrder + idx + 1;

                  return (
                    <div
                      key={policy.key}
                      className={`rounded-xl border overflow-hidden bg-white ${
                        signedInfo ? 'border-emerald-300' : 'border-slate-300'
                      }`}
                    >
                      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-500">#{checklistOrder}</span>
                            <h3 className="text-sm font-bold text-slate-900">{policy.title}</h3>
                            <span className="text-[11px] text-slate-500">({policy.pageCountLabel})</span>
                          </div>
                          <p className="text-xs text-slate-600 mt-0.5">{policy.description}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span
                            className={`text-xs font-bold px-2.5 py-1 rounded-md border ${
                              signedInfo
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : 'bg-amber-50 text-amber-800 border-amber-300'
                            }`}
                          >
                            {signedInfo ? `Signed (${signedInfo.date})` : 'Not yet started'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPdf({
                                title: policy.title,
                                filename: signedInfo?.filename || `${policy.filenamePrefix}.pdf`,
                                url: signedInfo?.pdfUrl || policy.sourcePdfUrl,
                                mimeType: 'application/pdf',
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
                            <span>{signedInfo ? 'View Signed PDF' : 'Review PDF'}</span>
                          </button>
                          {!signedInfo && (
                            <button
                              type="button"
                              onClick={() => {
                                setActivePostSubmitDocKey(isExpanded ? null : policy.key);
                                setPostSubmitError(null);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold"
                            >
                              {isExpanded ? 'Hide' : 'Review & Sign'}
                            </button>
                          )}
                        </div>
                      </div>

                      {!signedInfo && isExpanded && (
                        <div className="px-4 pb-4 pt-3 border-t border-slate-200 bg-slate-50 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <a
                              href={policy.sourcePdfUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-700 hover:underline font-semibold inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Open {policy.title} in New Tab ({policy.pageCountLabel})</span>
                            </a>
                          </div>

                          <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(postSubmitReviewed[policy.key])}
                              onChange={(e) =>
                                setPostSubmitReviewed((prev) => ({
                                  ...prev,
                                  [policy.key]: e.target.checked,
                                }))
                              }
                              className="mt-0.5 w-4 h-4 text-blue-600 rounded border-slate-300"
                            />
                            <span>
                              I confirm that I have reviewed, understood, and received a copy of{' '}
                              <strong>{policy.title}</strong> and agree to its terms and requirements.*
                            </span>
                          </label>

                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-xs font-bold text-slate-800">
                                Draw Electronic Signature ({submittedReceipt.applicantName})*
                              </span>
                              <button
                                type="button"
                                onClick={() => postSubmitSigPadRefs.current[policy.key]?.clear()}
                                className="text-xs text-blue-700 hover:underline font-semibold"
                              >
                                Clear
                              </button>
                            </div>
                            <div className="h-24 w-full border-2 border-dashed border-slate-300 rounded-xl bg-white overflow-hidden">
                              <SignaturePad
                                ref={(el) => {
                                  postSubmitSigPadRefs.current[policy.key] = el;
                                }}
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {!uploadedProofOfId ? (
                              <span className="text-[11px] font-semibold text-amber-800">
                                Upload your Proof of Identification above to enable signing.
                              </span>
                            ) : <span />}
                            <button
                              type="button"
                              disabled={isSigningThis || !uploadedProofOfId}
                              onClick={() => handleSignPostSubmitPolicy(policy.key)}
                              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <FileCheck2 className="w-3.5 h-3.5" />
                              <span>{isSigningThis ? 'Saving Signed PDF...' : 'Sign & Complete Document'}</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-slate-900 text-white rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-sky-300">
                    Client Self-Service &amp; Support Portals
                  </p>
                  <h3 className="text-base font-bold mt-0.5">
                    Track Application Status, Upload Documents, Sign &amp; Contact Helpdesk
                  </h3>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    Sign in at <span className="font-mono text-white">portal.myampcg.online</span> using{' '}
                    <span className="font-mono text-sky-200">{submittedReceipt.applicantEmail}</span> and File #{' '}
                    <span className="font-mono text-sky-200">{submittedReceipt.fileNumber}</span> to review your application, check status, upload supporting documents, e-sign forms, or submit inquiries at{' '}
                    <span className="font-mono text-emerald-300">helpdesk.myampcg.online</span>.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {onNavigatePortal ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigatePortal('client', {
                          email: submittedReceipt.applicantEmail,
                          fileNumber: submittedReceipt.fileNumber,
                        })
                      }
                      className="px-4 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open portal.myampcg.online</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigatePortal('helpdesk', {
                          email: submittedReceipt.applicantEmail,
                          fileNumber: submittedReceipt.fileNumber,
                        })
                      }
                      className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open helpdesk.myampcg.online</span>
                    </button>
                  </>
                ) : (
                  <>
                    <a
                      href={`/?portal=client&email=${encodeURIComponent(submittedReceipt.applicantEmail)}&fileNumber=${encodeURIComponent(submittedReceipt.fileNumber)}`}
                      className="px-4 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open portal.myampcg.online</span>
                    </a>
                    <a
                      href={`/?portal=helpdesk&email=${encodeURIComponent(submittedReceipt.applicantEmail)}&fileNumber=${encodeURIComponent(submittedReceipt.fileNumber)}`}
                      className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open helpdesk.myampcg.online</span>
                    </a>
                  </>
                )}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
              <strong>What happens next?</strong> A compliance specialist will select your waitlist file and begin{' '}
              <strong>Application Review</strong>. For updates, reasonable accommodations, or supporting documents, reply
              to your confirmation email or contact{' '}
              <a href={`mailto:${submittedReceipt.helpdeskEmail}`} className="text-blue-600 font-bold underline">
                {submittedReceipt.helpdeskEmail}
              </a>
              .
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              {submittedReceipt.combinedPacketDoc && (
                <a
                  href={submittedReceipt.combinedPacketDoc.content}
                  download={submittedReceipt.combinedPacketDoc.filename}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Full Signed Packet (PDF)</span>
                </a>
              )}
              <button
                type="button"
                onClick={handlePrintFullSignedPacket}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>Print Full Signed Application &amp; Agreements (PDF)</span>
              </button>
            </div>
          </div>
        </div>

        {previewPdf && (
          <div className="fixed inset-0 bg-slate-900/75 flex items-center justify-center p-4 z-[4000]">
            <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{previewPdf.title}</p>
                  <p className="text-xs text-slate-300 font-mono truncate">{previewPdf.filename}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {(!previewPdf.mimeType || previewPdf.mimeType === 'application/pdf') && (
                    <button
                      type="button"
                      onClick={() => printPdfSource(previewPdf.url)}
                      className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print PDF</span>
                    </button>
                  )}
                  <a
                    href={previewPdf.url}
                    download={previewPdf.filename}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg"
                  >
                    Download
                  </a>
                  <button
                    type="button"
                    onClick={closeReceiptPreview}
                    className="p-1.5 text-slate-300 hover:text-white rounded-lg"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              {previewPdf.mimeType && previewPdf.mimeType.startsWith('image/') ? (
                <div className="flex-1 overflow-auto bg-slate-100 flex items-center justify-center p-4">
                  <img
                    src={previewPdf.url}
                    alt={previewPdf.title}
                    className="max-w-full max-h-full object-contain rounded-lg shadow border border-slate-200"
                  />
                </div>
              ) : (
                <PdfCanvasViewer src={previewPdf.url} title={previewPdf.title} className="w-full flex-1" />
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (!authToken) {
    return (
      <div className={embeddedInPortal ? 'text-slate-900' : 'min-h-screen bg-slate-100 py-6 px-4 text-slate-900'}>
        <div className={embeddedInPortal ? 'max-w-3xl mx-auto space-y-6' : 'max-w-3xl mx-auto space-y-6'}>
          {!embeddedInPortal && (
            <nav className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0">
                AMPCG Client Self-Service Portals
              </span>
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                <a
                  href="/?portal=client"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-sky-300" />
                  <span>Client Login &amp; Status</span>
                </a>
                <a
                  href="/?portal=helpdesk"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Support Helpdesk</span>
                </a>
              </div>
            </nav>
          )}

          <header className="bg-slate-900 text-white rounded-2xl shadow-lg border border-slate-800 p-6 flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="bg-white rounded-lg p-1.5 border border-slate-300 h-14 w-24 flex items-center justify-center overflow-hidden">
                <img
                  src={AMPCG_LOGO_URL}
                  alt="AMPCG Foundation Emblem"
                  onError={(e) => {
                    const img = e.currentTarget as HTMLImageElement;
                    if (!img.dataset.fallbackApplied) {
                      img.dataset.fallbackApplied = 'true';
                      img.src = AMPCG_LOGO_FALLBACK_URL;
                    } else {
                      img.src = EHO_LOGO_URL;
                    }
                  }}
                  className="h-full w-full object-contain"
                />
              </div>
              <div className="bg-white rounded-lg p-1.5 border border-slate-300 h-14 w-20 flex items-center justify-center overflow-hidden">
                <img src={EHO_LOGO_URL} alt="Equal Housing Opportunity" className="h-full w-full object-contain" />
              </div>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold tracking-wide text-sky-300 uppercase">
                AMPCGFoundation.org · Step 1 of 2
              </p>
              <h1 className="text-2xl font-bold tracking-tight text-white mt-0.5">
                Register Before Starting Your Program Application
              </h1>
              <p className="text-xs text-slate-300 mt-1">
                Create a free client account so you can track status, upload documents, and receive updates from{' '}
                <span className="font-mono text-emerald-300 font-semibold">helpdesk@myampcg.online</span>.
              </p>
            </div>
          </header>

          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => {
                  setGateMode('register');
                  setAuthError(null);
                  setAuthNotice(null);
                }}
                className={`py-3.5 px-4 text-sm font-bold inline-flex items-center justify-center gap-2 border-b-2 transition-colors ${
                  gateMode === 'register'
                    ? 'bg-white text-slate-900 border-blue-600'
                    : 'text-slate-500 border-transparent hover:text-slate-800'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                <span>Create Account (Register)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setGateMode('signin');
                  setAuthError(null);
                  setAuthNotice(null);
                }}
                className={`py-3.5 px-4 text-sm font-bold inline-flex items-center justify-center gap-2 border-b-2 transition-colors ${
                  gateMode === 'signin'
                    ? 'bg-white text-slate-900 border-blue-600'
                    : 'text-slate-500 border-transparent hover:text-slate-800'
                }`}
              >
                <Lock className="w-4 h-4" />
                <span>Already Registered? Sign In</span>
              </button>
            </div>

            <div className="p-6 sm:p-7 space-y-5">
              {authNotice && (
                <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-sm flex items-start gap-2.5">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <span>{authNotice}</span>
                </div>
              )}
              {authError && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              {gateMode === 'register' ? (
                <form onSubmit={handleRegisterSubmit} className="space-y-4" noValidate>
                  <p className="text-sm text-slate-600">
                    Complete your quick registration below to unlock the Program Application. Your name, email, and phone
                    will be filled in for you automatically.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="reg-first-name" className="block text-xs font-semibold text-slate-700 mb-1">
                        Legal First Name*
                      </label>
                      <input
                        id="reg-first-name"
                        type="text"
                        required
                        value={regFirstName}
                        onChange={(e) => setRegFirstName(e.target.value)}
                        placeholder="Jane"
                        className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-last-name" className="block text-xs font-semibold text-slate-700 mb-1">
                        Legal Last Name*
                      </label>
                      <input
                        id="reg-last-name"
                        type="text"
                        required
                        value={regLastName}
                        onChange={(e) => setRegLastName(e.target.value)}
                        placeholder="Doe"
                        className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700 mb-1">
                        Email Address*
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                        Phone Number
                      </label>
                      <input
                        id="reg-phone"
                        type="tel"
                        autoComplete="tel"
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        placeholder="(555) 123-4567"
                        className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="reg-password" className="block text-xs font-semibold text-slate-700 mb-1">
                        Create Password* (min 6 characters)
                      </label>
                      <div className="relative">
                        <input
                          id="reg-password"
                          type={showRegPassword ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Create a password"
                          className="w-full px-3.5 py-2.5 pr-10 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword((s) => !s)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                          aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                        >
                          {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="reg-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1">
                        Confirm Password*
                      </label>
                      <input
                        id="reg-confirm-password"
                        type={showRegPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>{authLoading ? 'Creating Your Account...' : 'Complete Registration & Start Application'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <form onSubmit={handleSignInSubmit} className="space-y-4" noValidate>
                  <p className="text-sm text-slate-600">
                    Sign in with your registered <span className="font-mono text-slate-900">portal.myampcg.online</span>{' '}
                    account to start or submit a Program Application.
                  </p>
                  <div>
                    <label htmlFor="signin-email" className="block text-xs font-semibold text-slate-700 mb-1">
                      Registered Email Address*
                    </label>
                    <input
                      id="signin-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={signInEmail}
                      onChange={(e) => setSignInEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="signin-password" className="block text-xs font-semibold text-slate-700 mb-1">
                      Password*
                    </label>
                    <div className="relative">
                      <input
                        id="signin-password"
                        type={showSignInPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={signInPassword}
                        onChange={(e) => setSignInPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full px-3.5 py-2.5 pr-10 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignInPassword((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        aria-label={showSignInPassword ? 'Hide password' : 'Show password'}
                      >
                        {showSignInPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>{authLoading ? 'Signing In...' : 'Sign In & Continue to Application'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              <p className="text-[11px] text-slate-500 text-center pt-1">
                Need help registering? Contact{' '}
                <a href="mailto:helpdesk@myampcg.online" className="text-blue-700 hover:underline font-medium">
                  helpdesk@myampcg.online
                </a>{' '}
                or review terms at{' '}
                <a
                  href="https://TOS.myampcg.online"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-700 hover:underline font-medium"
                >
                  TOS.myampcg.online
                </a>
                .
              </p>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className={embeddedInPortal ? 'text-slate-900' : 'min-h-screen bg-slate-100 py-6 px-4 text-slate-900'}>
      <div className={embeddedInPortal ? 'space-y-6' : 'max-w-5xl mx-auto space-y-6'}>
        {!embeddedInPortal && (
          <nav className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0">
              AMPCG Client Self-Service Portals
            </span>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <a
                href="/?portal=client"
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-sky-300" />
                <span>Client Login &amp; Status (portal.myampcg.online)</span>
              </a>
              <a
                href="/?portal=helpdesk"
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-emerald-700" />
                <span>Support Helpdesk (helpdesk.myampcg.online)</span>
              </a>
            </div>
          </nav>
        )}
        {/* Simplified Institutional Header */}
        <header className="bg-slate-900 text-white rounded-2xl shadow-lg border border-slate-800 overflow-hidden">
          <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 min-w-0">
              <div className="flex items-center gap-2.5 shrink-0">
                <div className="bg-white rounded-lg p-1.5 border border-slate-300 h-16 w-28 flex items-center justify-center overflow-hidden">
                  <img
                    src={AMPCG_LOGO_URL}
                    alt="AMPCG Foundation Emblem"
                    onError={(e) => {
                      const img = e.currentTarget as HTMLImageElement;
                      if (!img.dataset.fallbackApplied) {
                        img.dataset.fallbackApplied = 'true';
                        img.src = AMPCG_LOGO_FALLBACK_URL;
                      } else {
                        img.src = EHO_LOGO_URL;
                      }
                    }}
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="bg-white rounded-lg p-1.5 border border-slate-300 h-16 w-24 flex items-center justify-center overflow-hidden">
                  <img
                    src={EHO_LOGO_URL}
                    alt="Equal Housing Opportunity"
                    className="h-full w-full object-contain"
                  />
                </div>
              </div>

              <div className="min-w-0">
                <p className="text-xs font-semibold tracking-wide text-sky-300 uppercase">
                  AMPCGFoundation.org · 0059 Tenant Income Certification
                </p>
                <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                    Program Application
                  </h1>
                  <span className="px-2.5 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-200 text-xs font-bold uppercase tracking-wide">
                    {APPLICATION_HEADER_LABEL[applicationType]}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  Confirmation &amp; status notices sent from{' '}
                  <span className="font-mono text-emerald-300 font-semibold">helpdesk@myampcg.online</span>
                </p>
              </div>
            </div>

            {/* Application Header Type Selector (auto-filled by guided questions below) */}
            <div className="bg-slate-800 border border-slate-700 rounded-xl p-3 w-full lg:w-72 shrink-0">
              <label
                htmlFor="top-application-type-select"
                className="block text-xs font-semibold text-slate-300 mb-1"
              >
                Application Header Type*
              </label>
              <select
                id="top-application-type-select"
                value={applicationType}
                onChange={(e) => handleApplicationTypeSelect(e.target.value as ApplicationTypeChoice)}
                className="w-full px-3 py-2 rounded-lg bg-white text-slate-900 text-sm font-semibold border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Initial Certification ** New M/I">New Application</option>
                <option value="Recertification">Recertification</option>
                <option value="Report a Change">Change</option>
              </select>
            </div>
          </div>

          {/* Registered Client Status Strip */}
          <div className="bg-slate-950/60 border-t border-slate-800 px-5 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-2 text-emerald-300 font-medium">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                Registered as <strong className="text-white">{registeredClient?.name || 'Client'}</strong> (
                <span className="font-mono text-slate-300">{registeredClient?.email || applicantEmail}</span>)
              </span>
            </span>
            <button
              type="button"
              onClick={handleGateSignOut}
              className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Switch Account / Sign Out</span>
            </button>
          </div>
        </header>

        {/* Guided Quick-Start Questions (auto-populates Application Header Type) */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
                Step 2 of 2 · Quick Start
              </p>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                {hasSelectedHeaderType
                  ? `Header Set to: ${APPLICATION_HEADER_LABEL[applicationType]}`
                  : 'What do you need help with today?'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Select the option that best matches your request and we will automatically set your application header type.
              </p>
            </div>
            {hasSelectedHeaderType && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-lg">
                <Check className="w-3.5 h-3.5" />
                <span>Applied to Header</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {[
              {
                value: 'Initial Certification ** New M/I' as ApplicationTypeChoice,
                headerLabel: 'New Application',
                question: 'Are you needing to submit a new application for a program?',
                helper: 'First-time program applicants or new move-ins.',
                icon: FileText,
              },
              {
                value: 'Recertification' as ApplicationTypeChoice,
                headerLabel: 'Recertification',
                question: 'Are you completing a recertification or annual renewal?',
                helper: 'Current participants renewing eligibility.',
                icon: RefreshCw,
              },
              {
                value: 'Report a Change' as ApplicationTypeChoice,
                headerLabel: 'Change',
                question: 'Do you need to report a change or update your information?',
                helper: 'Income, household, contact, or unit transfer update.',
                icon: ClipboardList,
              },
            ].map((option) => {
              const Icon = option.icon;
              const isSelected = hasSelectedHeaderType && applicationType === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => handleApplicationTypeSelect(option.value, true)}
                  className={`text-left p-4 rounded-xl border-2 transition-all flex flex-col justify-between gap-3 ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/60 shadow-sm ring-1 ring-blue-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`w-8 h-8 rounded-lg inline-flex items-center justify-center ${
                          isSelected ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wide ${
                          isSelected ? 'text-blue-700' : 'text-slate-500'
                        }`}
                      >
                        {option.headerLabel}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-slate-900 leading-snug">{option.question}</p>
                    <p className="text-xs text-slate-600">{option.helper}</p>
                  </div>
                  <div
                    className={`text-xs font-semibold inline-flex items-center gap-1 ${
                      isSelected ? 'text-blue-700' : 'text-slate-500'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Selected for header</span>
                      </>
                    ) : (
                      <>
                        <span>Select {option.headerLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {hasSelectedHeaderType && applicationType === 'Report a Change' && (
            <div className="pt-2 border-t border-slate-100">
              <label
                htmlFor="quick-change-reason"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                What information changed or which unit are you transferring from?
              </label>
              <input
                id="quick-change-reason"
                name="otherTransferUnit"
                value={formData.otherTransferUnit}
                onChange={handleFieldChange}
                placeholder="Example: Change in employment income, added household member, or transferring from Unit #102"
                className="w-full p-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>
          )}
        </section>

        {!hasSelectedHeaderType ? (
          <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-6 text-center text-sm text-slate-600">
            Select one of the three options above to set your application header type (
            <strong>New Application</strong>, <strong>Recertification</strong>, or <strong>Change</strong>) and open the
            form.
          </div>
        ) : (
        <>
        {/* Concise Applicant Note */}
        <section className="bg-white rounded-xl border border-slate-200 px-5 py-3.5 text-xs sm:text-sm text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              Complete all fields you know for the <strong>0059 Tenant Income Certification</strong>. Leave unclear or
              unavailable fields blank—a compliance specialist will review them with you. No submitter details are required.
            </span>
          </p>
          <details className="text-xs shrink-0">
            <summary className="cursor-pointer font-semibold text-blue-700 hover:underline whitespace-nowrap">
              Reference PDFs
            </summary>
            <div className="mt-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
              <a
                href="/assets/aistudio/HOUSING_APPLICATION_HCVP-Application_ce8e7ace.pdf"
                target="_blank"
                rel="noopener noreferrer"
                className="block text-blue-700 hover:underline font-medium"
              >
                HCVP Housing Application Packet (PDF)
              </a>
              <a
                href="/assets/aistudio/Non-Income-Affidavit-1_04f826dd.pdf"
                target="_blank"
                rel="noopener noreferrer"
                className="block text-blue-700 hover:underline font-medium"
              >
                Zero Income Affidavit Form (PDF)
              </a>
              <a
                href="/assets/aistudio/Payment-Standards-Eff-November-1-2026_1a802697.pdf"
                target="_blank"
                rel="noopener noreferrer"
                className="block text-blue-700 hover:underline font-medium"
              >
                Payment Standards Nov 1, 2026 (PDF)
              </a>
            </div>
          </details>
        </section>

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          {submitError && (
            <div className="bg-red-50 border border-red-300 text-red-800 rounded-xl p-4 flex items-start gap-3 shadow-sm">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm font-medium">{submitError}</div>
            </div>
          )}

          {/* Compact Collapsible Packet Checklist Summary (Submitter Details Removed) */}
          <details className="bg-white rounded-xl border border-slate-200 overflow-hidden group">
            <summary className="px-5 py-3.5 cursor-pointer flex flex-wrap items-center justify-between gap-3 bg-slate-50 hover:bg-slate-100 transition-colors list-none">
              <div className="flex items-center gap-2.5 text-sm font-bold text-slate-900">
                <ClipboardList className="w-4 h-4 text-blue-600 shrink-0" />
                <span>Packet Checklist &amp; Cover Page Preview</span>
                <span className="text-xs font-mono font-semibold text-emerald-700 tabular-nums">
                  ({liveChecklistItems.filter((i) => i.included && Boolean(documentSignatures[i.key])).length}/
                  {liveChecklistItems.filter((i) => i.included).length} Signed)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    handlePreviewChecklistCoverPdf();
                  }}
                  disabled={isPreviewGenerating}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{isPreviewGenerating ? 'Generating...' : 'Preview Cover PDF'}</span>
                </button>
              </div>
            </summary>

            <div className="p-4 space-y-3 border-t border-slate-200">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                  <p className="font-bold uppercase tracking-wide text-[10px] text-slate-500">Certification</p>
                  <p className="font-bold text-slate-900">{applicationType}</p>
                  <p className="text-slate-600">
                    {formData.propertyName || 'Property Pending'}
                    {formData.unitNumber ? ` · Unit #${formData.unitNumber}` : ''} · Effective {formData.effectiveDate || todayStr}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                  <p className="font-bold uppercase tracking-wide text-[10px] text-slate-500">Applicant &amp; Income</p>
                  <p className="font-bold text-slate-900">
                    {`${formData.householdMembers[0]?.firstName || ''} ${formData.householdMembers[0]?.lastName || ''}`.trim() ||
                      'Head of Household (Pending)'}
                  </p>
                  <p className="text-slate-600 font-mono tabular-nums">
                    {applicantEmail || 'Email pending'} · {formData.householdMembers.length} Member(s) · ${totalAnnualIncome.toLocaleString()}/yr
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden divide-y divide-slate-200 text-xs bg-white">
                {liveChecklistItems.map((item) => {
                  const isSigned = Boolean(documentSignatures[item.key]);
                  return (
                    <div
                      key={item.key}
                      className={`px-3.5 py-2 flex items-center justify-between gap-3 ${
                        item.included ? 'bg-white' : 'bg-slate-50 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-slate-500 w-5 shrink-0">#{item.order}</span>
                        <span className={`font-semibold truncate ${item.included ? 'text-slate-900' : 'text-slate-400'}`}>
                          {item.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {item.included && (
                          <button
                            type="button"
                            onClick={() => handlePreviewChecklistDoc(item)}
                            disabled={previewingDocKey === item.key}
                            className="text-blue-600 hover:underline font-semibold"
                          >
                            {previewingDocKey === item.key ? 'Loading...' : 'Preview PDF'}
                          </button>
                        )}
                        <span
                          className={`font-semibold ${
                            !item.included
                              ? 'text-slate-400'
                              : isSigned
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {!item.included ? 'N/A' : isSigned ? 'Signed' : 'Signature Required'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </details>

          {/* Section 1: Applicant Contact, Certification Dates & Optional LEP / Emergency Contact */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <FileText className="w-5 h-5 text-blue-600" />
                1. Program &amp; Applicant Contact
              </h2>
              <span className="text-xs font-medium text-slate-500">{applicationType}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Program Applying For*</label>
                <select
                  value={selectedProgramId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedProgramId(id);
                    const found = programs.find((p) => p.id === id);
                    setSelectedProgramName(
                      found ? found.name : '0059 Tenant Income Certification (LIHTC / HCVP)'
                    );
                  }}
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  {programs.length > 0 ? (
                    programs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))
                  ) : (
                    <option value="prog-lihtc-0059">0059 Tenant Income Certification (LIHTC / HCVP)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Applicant Email (Confirmation Receipt)*
                </label>
                <input
                  type="email"
                  value={applicantEmail}
                  onChange={(e) => setApplicantEmail(e.target.value)}
                  placeholder="applicant@example.com"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Primary / Cell Phone</label>
                <input
                  type="tel"
                  value={applicantPhone}
                  onChange={(e) => setApplicantPhone(e.target.value)}
                  placeholder="(555) 123-4567"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Effective Date (0059 Header)</label>
                <input
                  type="date"
                  name="effectiveDate"
                  value={formData.effectiveDate}
                  onChange={handleFieldChange}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Move-In Date (0059 Header)</label>
                <input
                  type="date"
                  name="moveInDate"
                  value={formData.moveInDate}
                  onChange={handleFieldChange}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Transfer Unit # / Other Explanation
                </label>
                <input
                  name="otherTransferUnit"
                  value={formData.otherTransferUnit}
                  onChange={handleFieldChange}
                  placeholder="Only if Other / Transfer"
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
            </div>

            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-800">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Your registered <span className="font-mono font-semibold">portal.myampcg.online</span> account is linked — this application will appear in your portal immediately after submission.
              </span>
            </div>

            {/* Optional Mailing Address, Language Access & Emergency Contact (Collapsible to keep form simple) */}
            <details className="rounded-xl border border-slate-200 bg-slate-50/60 overflow-hidden">
              <summary className="px-4 py-2.5 text-xs font-semibold text-slate-700 cursor-pointer hover:bg-slate-100">
                + Optional: Current Mailing Address, Additional Phones, Language Access &amp; Emergency Contact
              </summary>
              <div className="p-4 bg-white border-t border-slate-200 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-3">
                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Current Street Address</label>
                    <input
                      value={currentAddress}
                      onChange={(e) => setCurrentAddress(e.target.value)}
                      placeholder="Street address"
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Apt. No.</label>
                    <input
                      value={aptNo}
                      onChange={(e) => setAptNo(e.target.value)}
                      placeholder="Apt"
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                    <input
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="City"
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">State</label>
                      <input
                        value={addrState}
                        onChange={(e) => setAddrState(e.target.value)}
                        placeholder="TX"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">ZIP</label>
                      <input
                        value={zip}
                        onChange={(e) => setZip(e.target.value)}
                        placeholder="77001"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                      />
                    </div>
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Home Phone #</label>
                    <input
                      type="tel"
                      value={homePhone}
                      onChange={(e) => setHomePhone(e.target.value)}
                      placeholder="Optional"
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Work Phone #</label>
                    <input
                      type="tel"
                      value={workPhone}
                      onChange={(e) => setWorkPhone(e.target.value)}
                      placeholder="Optional"
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                </div>

                {/* LEP & SSC Name Questions */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-100 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Need info in another language?
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={needsOtherLanguage}
                        onChange={(e) => setNeedsOtherLanguage(e.target.value as 'Yes' | 'No' | '')}
                        className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                      >
                        <option value="">Leave Blank</option>
                        <option value="No">No</option>
                        <option value="Yes">Yes</option>
                      </select>
                      {needsOtherLanguage === 'Yes' && (
                        <input
                          value={preferredLanguage}
                          onChange={(e) => setPreferredLanguage(e.target.value)}
                          placeholder="Specify language"
                          className="flex-1 p-2 border border-slate-300 rounded-lg text-sm"
                        />
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Legal name differs from Social Security Card?
                    </label>
                    <select
                      value={legalNameMatchesSsc}
                      onChange={(e) => setLegalNameMatchesSsc(e.target.value as 'Yes' | 'No' | '')}
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm"
                    >
                      <option value="">Leave Blank</option>
                      <option value="No">No</option>
                      <option value="Yes">Yes</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Used another name or SSN?
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={usedOtherNamesOrSsn}
                        onChange={(e) => setUsedOtherNamesOrSsn(e.target.value as 'Yes' | 'No' | '')}
                        className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                      >
                        <option value="">Leave Blank</option>
                        <option value="No">No</option>
                        <option value="Yes">Yes</option>
                      </select>
                      {usedOtherNamesOrSsn === 'Yes' && (
                        <input
                          value={otherNamesExplanation}
                          onChange={(e) => setOtherNamesExplanation(e.target.value)}
                          placeholder="Explain"
                          className="flex-1 p-2 border border-slate-300 rounded-lg text-sm"
                        />
                      )}
                    </div>
                  </div>
                </div>

                {/* Emergency Contact */}
                <div className="pt-3 border-t border-slate-100">
                  <p className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-2">
                    Emergency Contact
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                    <input
                      value={emgName}
                      onChange={(e) => setEmgName(e.target.value)}
                      placeholder="Contact Full Name"
                      className="p-2 border border-slate-300 rounded-lg text-sm"
                    />
                    <input
                      value={emgRelationship}
                      onChange={(e) => setEmgRelationship(e.target.value)}
                      placeholder="Relationship"
                      className="p-2 border border-slate-300 rounded-lg text-sm"
                    />
                    <input
                      type="tel"
                      value={emgPhone}
                      onChange={(e) => setEmgPhone(e.target.value)}
                      placeholder="Phone #"
                      className="p-2 border border-slate-300 rounded-lg text-sm"
                    />
                    <input
                      type="email"
                      value={emgEmail}
                      onChange={(e) => setEmgEmail(e.target.value)}
                      placeholder="Email Address"
                      className="p-2 border border-slate-300 rounded-lg text-sm"
                    />
                    <input
                      value={emgAddress}
                      onChange={(e) => setEmgAddress(e.target.value)}
                      placeholder="Street Address"
                      className="sm:col-span-2 p-2 border border-slate-300 rounded-lg text-sm"
                    />
                    <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                      <input
                        value={emgCity}
                        onChange={(e) => setEmgCity(e.target.value)}
                        placeholder="City"
                        className="p-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <input
                        value={emgState}
                        onChange={(e) => setEmgState(e.target.value)}
                        placeholder="State"
                        className="p-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <input
                        value={emgZip}
                        onChange={(e) => setEmgZip(e.target.value)}
                        placeholder="ZIP"
                        className="p-2 border border-slate-300 rounded-lg text-sm font-mono"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </details>
          </section>

          {/* Section 2: Development / Property Data & Bedroom Size */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2 border-b border-slate-200 pb-3 mb-4">
              <Home className="w-5 h-5 text-blue-600" />
              2. Development / Property Data &amp; Unit Selection
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Property / Development Name*
                </label>
                <input
                  list="public-tic-properties"
                  value={formData.propertyName}
                  onChange={(e) => handlePropertyNameChange(e.target.value)}
                  placeholder="Enter or select property name"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm bg-white"
                />
                <datalist id="public-tic-properties">
                  {properties.map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
                  <option value="TBD" />
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Unit #*</label>
                <input
                  name="unitNumber"
                  value={formData.unitNumber}
                  onChange={handleFieldChange}
                  placeholder="e.g., 104B or TBD"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bedroom Size (Payment Standard)*
                </label>
                <select
                  name="bedrooms"
                  value={normalizeBedroomKey(formData.bedrooms)}
                  onChange={handleFieldChange}
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm bg-white font-semibold"
                >
                  {PAYMENT_STANDARDS_TABLE.map((row) => (
                    <option key={row.bedrooms} value={row.bedrooms}>
                      {row.label} (${row.monthly.toLocaleString()}/mo Std)
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Property Street Address, City, State, ZIP (leave blank if unknown)
                </label>
                <input
                  name="address"
                  value={formData.address}
                  onChange={handleFieldChange}
                  placeholder="Street Address, City, State, ZIP"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">County</label>
                <input
                  name="county"
                  value={formData.county}
                  onChange={handleFieldChange}
                  placeholder="Optional"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">BIN #</label>
                <input
                  name="bin"
                  value={formData.bin}
                  onChange={handleFieldChange}
                  placeholder="Leave blank if unknown"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">CMTS #</label>
                <input
                  name="cmts"
                  value={formData.cmts}
                  onChange={handleFieldChange}
                  placeholder="Leave blank if unknown"
                  className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
            </div>
          </section>

          {/* Section 3: All Applicants & Household Composition */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  3. Household Composition — All Applicants &amp; Family Members (Adults 18+ &amp; Minors)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  List all persons who will reside in the unit. Leave fields blank if unknown.
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  name="doNotWishToFurnishDemographics"
                  checked={formData.doNotWishToFurnishDemographics}
                  onChange={handleFieldChange}
                  className="rounded border-slate-300"
                />
                Applicant(s) do not wish to furnish demographic info
              </label>
            </div>

            <div className="space-y-4">
              {formData.householdMembers.map((member, index) => (
                <div key={member.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-bold text-slate-900">
                      Applicant / Member #{index + 1}{' '}
                      {index === 0 ? '(Head of Household)' : ''}
                    </span>
                    {index > 0 && (
                      <button
                        type="button"
                        onClick={() => removeMember(member.id)}
                        className="text-xs text-red-600 hover:text-red-800 font-semibold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove Member
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Legal First Name &amp; M.I.{index === 0 ? '*' : ''}
                      </label>
                      <input
                        value={member.firstName}
                        onChange={(e) => updateMember(member.id, 'firstName', e.target.value)}
                        placeholder="First Name & M.I."
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Legal Last Name{index === 0 ? '*' : ''}
                      </label>
                      <input
                        value={member.lastName}
                        onChange={(e) => updateMember(member.id, 'lastName', e.target.value)}
                        placeholder="Last Name"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Relationship to Head</label>
                      <input
                        disabled={index === 0}
                        value={member.relationship}
                        onChange={(e) => updateMember(member.id, 'relationship', e.target.value)}
                        placeholder="Spouse, Co-Head, Child, Adult..."
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white disabled:bg-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Date of Birth</label>
                      <input
                        type="date"
                        value={member.dob}
                        onChange={(e) => updateMember(member.id, 'dob', e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Student Status</label>
                      <select
                        value={member.studentStatus}
                        onChange={(e) => updateMember(member.id, 'studentStatus', e.target.value as 'FT' | 'PT' | 'NA')}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      >
                        <option value="NA">Not a Student (N/A)</option>
                        <option value="FT">Full-Time Student (FT)</option>
                        <option value="PT">Part-Time Student (PT)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Last 4 of SSN (leave blank if none)
                      </label>
                      <input
                        maxLength={4}
                        value={member.ssnLastFour}
                        onChange={(e) =>
                          updateMember(member.id, 'ssnLastFour', e.target.value.replace(/\D/g, '').slice(0, 4))
                        }
                        placeholder="1234"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Email Address (Optional{index === 0 ? ' if same as Section 1' : ''})
                      </label>
                      <input
                        type="email"
                        value={member.email || ''}
                        onChange={(e) => updateMember(member.id, 'email', e.target.value)}
                        placeholder="member@example.com"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                    </div>
                    {!formData.doNotWishToFurnishDemographics && (
                      <>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">Sex</label>
                          <select
                            value={member.sex}
                            onChange={(e) => updateMember(member.id, 'sex', e.target.value as 'M' | 'F' | '')}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                          >
                            <option value="">Leave Blank</option>
                            <option value="M">Male</option>
                            <option value="F">Female</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">Ethnicity</label>
                          <select
                            value={member.ethnicity}
                            onChange={(e) => updateMember(member.id, 'ethnicity', e.target.value as '1' | '2' | '3' | '')}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                          >
                            <option value="">Leave Blank</option>
                            <option value="1">1 - Hispanic / Latino</option>
                            <option value="2">2 - Not Hispanic / Latino</option>
                            <option value="3">3 - Did Not Respond</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Disabled? (Optional disclosure)
                          </label>
                          <select
                            value={member.disabled}
                            onChange={(e) => updateMember(member.id, 'disabled', e.target.value as '1' | '2' | '3' | '')}
                            className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                          >
                            <option value="">Leave Blank</option>
                            <option value="1">1 - Yes</option>
                            <option value="2">2 - No</option>
                            <option value="3">3 - Did Not Respond</option>
                          </select>
                        </div>
                        <div className="sm:col-span-2 md:col-span-3">
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Race (Optional — check all that apply)
                          </label>
                          <div className="flex flex-wrap gap-3 bg-white p-2 rounded-lg border border-slate-300">
                            {RACE_OPTIONS.map((opt) => (
                              <label key={opt.code} className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={member.race.includes(opt.code)}
                                  onChange={() => toggleMemberRace(member.id, opt.code)}
                                  className="rounded border-slate-300"
                                />
                                {opt.code} - {opt.label}
                              </label>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {formData.householdMembers.length < 7 && (
              <button
                type="button"
                onClick={addMember}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg border border-slate-300 transition-colors"
              >
                <Plus className="w-4 h-4" /> Add Household Member / Applicant ({formData.householdMembers.length}/7)
              </button>
            )}

            {/* Household Composition Follow-up Questions */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                <label className="block font-semibold text-slate-800">
                  Is any household member over 18 a full-time student (other than Head or Spouse)?
                </label>
                <div className="flex gap-2">
                  <select
                    value={ftStudentOver18}
                    onChange={(e) => setFtStudentOver18(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                  >
                    <option value="">Leave Blank</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                  {ftStudentOver18 === 'Yes' && (
                    <input
                      value={ftStudentSchool}
                      onChange={(e) => setFtStudentSchool(e.target.value)}
                      placeholder="Student name & school"
                      className="flex-1 p-2 border border-slate-300 rounded-lg text-sm bg-white"
                    />
                  )}
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                <label className="block font-semibold text-slate-800">
                  Is the Spouse of Head of Household temporarily absent from the home?
                </label>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={spouseAbsent}
                    onChange={(e) => setSpouseAbsent(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                  >
                    <option value="">Leave Blank</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                  {spouseAbsent === 'Yes' && (
                    <>
                      <input
                        value={spouseAbsentWhere}
                        onChange={(e) => setSpouseAbsentWhere(e.target.value)}
                        placeholder="Where?"
                        className="flex-1 p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                      <input
                        value={spouseAbsentReturn}
                        onChange={(e) => setSpouseAbsentReturn(e.target.value)}
                        placeholder="Return date"
                        className="w-28 p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                      <select
                        value={spouseAbsentIncome}
                        onChange={(e) => setSpouseAbsentIncome(e.target.value as 'Yes' | 'No' | '')}
                        className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                      >
                        <option value="">Has Income?</option>
                        <option value="No">No Income</option>
                        <option value="Yes">Has Income</option>
                      </select>
                    </>
                  )}
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                <label className="block font-semibold text-slate-800">
                  Does anyone require special accommodations due to a disability?
                </label>
                <div className="flex gap-2">
                  <select
                    value={needsSpecialAccom}
                    onChange={(e) => setNeedsSpecialAccom(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                  >
                    <option value="">Leave Blank</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                  {needsSpecialAccom === 'Yes' && (
                    <input
                      value={specialAccomDetails}
                      onChange={(e) => setSpecialAccomDetails(e.target.value)}
                      placeholder="Specify requirements"
                      className="flex-1 p-2 border border-slate-300 rounded-lg text-sm bg-white"
                    />
                  )}
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                <label className="block font-semibold text-slate-800">
                  Does any elderly or disabled household member require a Live-in Aide?
                </label>
                <select
                  value={needsLiveInAide}
                  onChange={(e) => setNeedsLiveInAide(e.target.value as 'Yes' | 'No' | '')}
                  className="w-full p-2 border border-slate-300 rounded-lg bg-white text-sm"
                >
                  <option value="">Leave Blank</option>
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                </select>
              </div>
            </div>
          </section>

          {/* Section 4: Gross Annual Income & Payment Standards Comparison */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <DollarSign className="w-5 h-5 text-blue-600" />
                  4. Household Income &amp; Payment Standard Comparison
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  List gross annual income for every household member. Enter 0 if none (Zero Income Affidavit will open).
                </p>
              </div>

              <div className="text-right font-mono tabular-nums">
                <div className="text-xs text-slate-500">Total Reported Income</div>
                <div className="text-lg font-bold text-slate-900">
                  ${totalAnnualIncome.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/yr
                  <span className="text-xs font-normal text-slate-500 ml-1">
                    (${(totalAnnualIncome / 12).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/mo)
                  </span>
                </div>
              </div>
            </div>

            {/* Employment & Self-Employment Status Radio Boxes (Auto-Generates Verification / Affidavit PDFs) */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-blue-600" />
                  Employment &amp; Self-Employment Verification Question
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Does the Applicant or household currently have employment or self-employment income? Selecting{' '}
                  <strong>Currently Employed</strong> auto-generates an{' '}
                  <strong>Affordable Housing Employment Verification Form (PDF)</strong>; selecting{' '}
                  <strong>Self-Employed</strong> auto-generates a <strong>Self-Employment Affidavit (PDF)</strong>{' '}
                  included in your total PDF packet.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                {(
                  [
                    {
                      value: 'employed',
                      label: 'Yes — Currently Employed',
                      hint: 'Generates Employment Verification PDF',
                    },
                    {
                      value: 'self_employed',
                      label: 'Self-Employed / Contractor',
                      hint: 'Generates Self-Employment Affidavit PDF',
                    },
                    {
                      value: 'both',
                      label: 'Both Employed & Self-Employed',
                      hint: 'Generates Both Verification & Affidavit',
                    },
                    {
                      value: 'not_employed',
                      label: 'Not Currently Employed',
                      hint: 'No employment form required',
                    },
                  ] as const
                ).map((opt) => {
                  const active = employmentSelection === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                        active
                          ? 'bg-blue-50 border-blue-600 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <input
                        type="radio"
                        name="employmentSelection"
                        value={opt.value}
                        checked={active}
                        onChange={() => {
                          setEmploymentSelection(opt.value);
                          if (opt.value !== 'not_employed' && declaredZeroIncome) {
                            setDeclaredZeroIncome(false);
                          }
                        }}
                        className="mt-0.5 text-blue-600"
                      />
                      <div>
                        <span className="font-bold block">{opt.label}</span>
                        <span className="text-[11px] text-slate-500 block mt-0.5">{opt.hint}</span>
                      </div>
                    </label>
                  );
                })}
              </div>

              {(employmentSelection === 'employed' || employmentSelection === 'both') && (
                <div className="p-4 rounded-xl bg-white border border-blue-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-blue-900">
                      Employer Details (Auto-Populates Affordable Housing Employment Verification Form PDF)
                    </span>
                    <span className="text-[11px] font-semibold text-emerald-700">
                      Included in Combined PDF Packet
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Employer / Company Name</label>
                      <input
                        value={employerName}
                        onChange={(e) => setEmployerName(e.target.value)}
                        placeholder="Employer Name"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Job Title / Position</label>
                      <input
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder="Role / Position"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Employer Phone</label>
                      <input
                        type="tel"
                        value={employerPhone}
                        onChange={(e) => setEmployerPhone(e.target.value)}
                        placeholder="(555) 000-0000"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">HR / Employer Email</label>
                      <input
                        type="email"
                        value={employerEmail}
                        onChange={(e) => setEmployerEmail(e.target.value)}
                        placeholder="hr@employer.com"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Employer Address</label>
                      <input
                        value={employerAddress}
                        onChange={(e) => setEmployerAddress(e.target.value)}
                        placeholder="Street, City, State, ZIP"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Hire Date</label>
                      <input
                        type="date"
                        value={empStartDate}
                        onChange={(e) => setEmpStartDate(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Est. Annual Gross Wages ($)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={estimatedGrossAnnual}
                        onChange={(e) => setEstimatedGrossAnnual(parseFloat(e.target.value) || 0)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              {(employmentSelection === 'self_employed' || employmentSelection === 'both') && (
                <div className="p-4 rounded-xl bg-white border border-indigo-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-indigo-900">
                      Self-Employment Details (Auto-Populates Self-Employment Affidavit PDF)
                    </span>
                    <span className="text-[11px] font-semibold text-emerald-700">
                      Included in Combined PDF Packet
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Business / DBA Name</label>
                      <input
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder="Business or DBA Name"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Type of Trade / Services</label>
                      <input
                        value={businessType}
                        onChange={(e) => setBusinessType(e.target.value)}
                        placeholder="Rideshare, Consulting, Trade..."
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Business Start Date</label>
                      <input
                        type="date"
                        value={businessStartDate}
                        onChange={(e) => setBusinessStartDate(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Est. Annual Net Income ($)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={estimatedNetAnnual}
                        onChange={(e) => setEstimatedNetAnnual(parseFloat(e.target.value) || 0)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Business Address</label>
                      <input
                        value={businessAddress}
                        onChange={(e) => setBusinessAddress(e.target.value)}
                        placeholder="Business or Home Office Address"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Brief Description of Self-Employment</label>
                      <input
                        value={businessDescription}
                        onChange={(e) => setBusinessDescription(e.target.value)}
                        placeholder="Optional summary of business activities"
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Zero Income Option Banner */}
            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-300 bg-slate-50 cursor-pointer hover:bg-slate-100 transition-colors">
              <input
                type="checkbox"
                checked={isZeroIncomeRequired}
                onChange={(e) => handleToggleZeroIncome(e.target.checked)}
                className="mt-0.5 w-4 h-4 text-blue-600 rounded border-slate-400"
              />
              <div className="text-xs sm:text-sm">
                <span className="font-bold text-slate-900">
                  Applicant / Household has $0 (Zero) Earned or Benefit Income
                </span>
                <p className="text-xs text-slate-600 mt-0.5">
                  Check this box (or leave all income fields at $0) to complete and sign the required{' '}
                  <strong>Zero Income Affidavit</strong> below.
                </p>
              </div>
            </label>

            <div className="space-y-3">
              {formData.incomes.map((inc) => {
                const mem = formData.householdMembers.find((m) => m.id === inc.memberId);
                const memberTotal =
                  (inc.employmentWages || 0) +
                  (inc.socSecurityPensions || 0) +
                  (inc.publicAssistance || 0) +
                  (inc.otherIncome || 0);
                return (
                  <div key={inc.memberId} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-sm font-bold text-slate-800">
                        {mem?.firstName || 'Member'} {mem?.lastName || ''} ({mem?.relationship || 'Household'})
                      </span>
                      <span className="text-xs font-mono font-bold text-slate-700 tabular-nums">
                        Subtotal: ${memberTotal.toLocaleString()}/yr
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          (A) Wages / Self-Employed ($/yr)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={inc.employmentWages}
                          onChange={(e) =>
                            updateIncome(inc.memberId, 'employmentWages', parseFloat(e.target.value) || 0)
                          }
                          className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          (B) Soc. Sec / SSI / Pensions ($/yr)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={inc.socSecurityPensions}
                          onChange={(e) =>
                            updateIncome(inc.memberId, 'socSecurityPensions', parseFloat(e.target.value) || 0)
                          }
                          className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          (C) TANF / Unemployment ($/yr)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={inc.publicAssistance}
                          onChange={(e) =>
                            updateIncome(inc.memberId, 'publicAssistance', parseFloat(e.target.value) || 0)
                          }
                          className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          (D) Child Support / Alimony / Other ($/yr)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={inc.otherIncome}
                          onChange={(e) =>
                            updateIncome(inc.memberId, 'otherIncome', parseFloat(e.target.value) || 0)
                          }
                          className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white font-mono"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Optional Tax Return & Outside Support Questions */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Previous Year Tax Return Gross Income (leave blank if N/A)
                </label>
                <input
                  value={previousYearTaxIncome}
                  onChange={(e) => setPreviousYearTaxIncome(e.target.value)}
                  placeholder="e.g., $24,000 or N/A"
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Does anyone outside help pay bills regularly?
                </label>
                <div className="flex gap-2">
                  <select
                    value={outsideBillAssistance}
                    onChange={(e) => setOutsideBillAssistance(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                  >
                    <option value="">Leave Blank</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                  {outsideBillAssistance === 'Yes' && (
                    <input
                      value={outsideBillDetails}
                      onChange={(e) => setOutsideBillDetails(e.target.value)}
                      placeholder="Person/Agency"
                      className="flex-1 p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  )}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Any pending benefits awaiting approval?
                </label>
                <div className="flex gap-2">
                  <select
                    value={pendingBenefits}
                    onChange={(e) => setPendingBenefits(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg bg-white text-sm"
                  >
                    <option value="">Leave Blank</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                  {pendingBenefits === 'Yes' && (
                    <input
                      value={pendingBenefitsDetails}
                      onChange={(e) => setPendingBenefitsDetails(e.target.value)}
                      placeholder="Explain"
                      className="flex-1 p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Live HCHA Payment Standards Schedule & Over-Income Check */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">
                    HCHA Payment Standard Comparison — Effective November 1, 2026 (100% Percentile)
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    Housing Choice Voucher (HCV) · Veterans Affairs Supportive Housing · Homeownership &amp; Special Programs
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-200 tabular-nums">
                  Selected Unit: {paymentStandardEval.bedroomLabel} (${paymentStandardEval.monthlyStandard.toLocaleString()}/mo · $
                  {paymentStandardEval.annualStandard.toLocaleString()}/yr)
                </span>
              </div>

              <div className="overflow-x-auto bg-white">
                <table className="w-full text-xs text-center border-collapse font-mono tabular-nums">
                  <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Bedroom Size</th>
                      {PAYMENT_STANDARDS_TABLE.map((col) => (
                        <th
                          key={col.bedrooms}
                          className={`px-3 py-2 font-semibold ${
                            col.bedrooms === paymentStandardEval.bedroomKey ? 'bg-blue-100 text-blue-900' : ''
                          }`}
                        >
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-slate-100">
                      <td className="px-3 py-2 text-left font-sans font-semibold text-slate-700">Monthly Standard</td>
                      {PAYMENT_STANDARDS_TABLE.map((col) => (
                        <td
                          key={col.bedrooms}
                          className={`px-3 py-2 ${
                            col.bedrooms === paymentStandardEval.bedroomKey ? 'bg-blue-50 font-bold text-blue-900' : ''
                          }`}
                        >
                          ${col.monthly.toLocaleString()}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-left font-sans font-semibold text-slate-700">12-Mo Annual Equiv.</td>
                      {PAYMENT_STANDARDS_TABLE.map((col) => (
                        <td
                          key={col.bedrooms}
                          className={`px-3 py-2 text-slate-600 ${
                            col.bedrooms === paymentStandardEval.bedroomKey ? 'bg-blue-50 font-bold text-blue-900' : ''
                          }`}
                        >
                          ${col.annual.toLocaleString()}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Real-Time Comparison Result Banner */}
              <div
                className={`px-4 py-3 border-t flex flex-wrap items-center justify-between gap-2 text-xs ${
                  paymentStandardEval.isOverIncome
                    ? 'bg-red-50 border-red-300 text-red-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                {paymentStandardEval.isOverIncome ? (
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-extrabold text-red-700 uppercase">
                        OVER INCOME — Exceeds Payment Standard
                      </span>
                      <p className="font-semibold text-red-700 mt-0.5">{paymentStandardEval.overIncomeComment}</p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      Within {paymentStandardEval.bedroomLabel} Payment Standard ($
                      {paymentStandardEval.monthlyIncome.toLocaleString('en-US', { maximumFractionDigits: 2 })}/mo vs $
                      {paymentStandardEval.monthlyStandard.toLocaleString()}/mo limit).
                    </span>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Conditional Section 5: ZERO INCOME AFFIDAVIT */}
          {isZeroIncomeRequired && (
            <section className="bg-white rounded-2xl shadow-sm border-2 border-amber-400 p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <FileCheck2 className="w-5 h-5 text-amber-600" />
                    ZERO INCOME AFFIDAVIT (Required for $0 Household Income)
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Harris County Housing Authority Standard Non-Income Affidavit Certification
                  </p>
                </div>
                <span className="text-xs font-bold text-amber-800 uppercase">Signature Required</span>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-700 space-y-2 leading-relaxed">
                <p>
                  <strong>I do hereby certify and affirm</strong> that I do not have any earned wages and/or any other
                  source of income at the present time. This includes but is not limited to income from any of the
                  following:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 text-[11px] pl-2">
                  <span>• Wages, salaries, tips, commissions, overtime, bonuses</span>
                  <span>• Military pay or Odd jobs</span>
                  <span>• Operation of a business (Self-employment)</span>
                  <span>• Social Security or SSI income</span>
                  <span>• Welfare assistance payments (TANF)</span>
                  <span>• Retirement funds or pensions</span>
                  <span>• Unemployment compensation</span>
                  <span>• Child support or Alimony payments</span>
                  <span>• Disability or Death benefits</span>
                  <span>• Insurance policies or Annuities/investments</span>
                  <span>• Interest, dividends, or property income</span>
                  <span>• Outside contributions/gifts for bills or expenses</span>
                </div>
                <p className="pt-1">
                  By signing below, I understand that I am required to notify the housing authority of any changes in my
                  income within <strong>ten (10) business days</strong> of such change, and I grant permission to obtain
                  copies of any tax returns submitted to the Internal Revenue Service (IRS).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Print Name*</label>
                  <input
                    value={zeroAffidavitPrintName}
                    onChange={(e) => setZeroAffidavitPrintName(e.target.value)}
                    placeholder="Full Legal Name"
                    className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Last 4 of Social Security Number
                  </label>
                  <input
                    maxLength={4}
                    value={zeroAffidavitSsnLast4}
                    onChange={(e) => setZeroAffidavitSsnLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="1234 (or leave blank)"
                    className="w-full p-2.5 border border-slate-300 rounded-lg text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Affidavit Date*</label>
                  <input
                    type="date"
                    value={zeroAffidavitDate}
                    onChange={(e) => setZeroAffidavitDate(e.target.value)}
                    className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="text-xs font-bold text-slate-700">Zero Income Affidavit Signature*</label>
                  <button
                    type="button"
                    onClick={() => zeroIncomeSigPadRef.current?.clear()}
                    className="text-xs text-blue-600 hover:underline font-semibold"
                  >
                    Clear Signature
                  </button>
                </div>
                <div className="h-32 w-full border-2 border-dashed border-amber-400 rounded-xl bg-white overflow-hidden">
                  <SignaturePad ref={zeroIncomeSigPadRef} />
                </div>
              </div>

              {/* Optional Statement of Sole Support */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSoleSupport}
                    onChange={(e) => setIncludeSoleSupport(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Include Statement of Sole Support (if someone 18+ outside or inside provides support for the zero-income adult)
                </label>
                {includeSoleSupport && (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                    <p className="text-xs text-slate-700">
                      <em>
                        &ldquo;I hereby certify and affirm that I provide support for the above household member 18
                        years or older who does not have any source of income at the present time.&rdquo;
                      </em>
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        value={soleSupportName}
                        onChange={(e) => setSoleSupportName(e.target.value)}
                        placeholder="Supporter Print Name"
                        className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                      <input
                        type="date"
                        value={soleSupportDate}
                        onChange={(e) => setSoleSupportDate(e.target.value)}
                        className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between items-center mb-1">
                        <label className="text-xs font-semibold text-slate-700">Sole Support Signature</label>
                        <button
                          type="button"
                          onClick={() => soleSupportSigPadRef.current?.clear()}
                          className="text-xs text-blue-600 hover:underline font-semibold"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="h-28 w-full border border-dashed border-slate-300 rounded-lg bg-white overflow-hidden">
                        <SignaturePad ref={soleSupportSigPadRef} />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <p className="text-[11px] font-bold text-slate-700">
                Title 18 Section 1001 of the US Code states that a person is guilty of a felony for knowingly and
                willingly making false or fraudulent statements to any department of the U.S. government.
              </p>
            </section>
          )}

          {/* Section 6: Assets, Expenses, Rental & References */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Landmark className="w-5 h-5 text-blue-600" />
                  5. Part IV — Income from Assets
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Leave any field blank if it does not apply or you are unsure.
                </p>
              </div>
              <div className="flex gap-4 text-xs font-mono font-bold tabular-nums">
                <span className="text-slate-700">Cash Value: ${totalAssetCashValue.toLocaleString()}</span>
                <span className="text-emerald-700">Asset Income: ${totalAssetAnnualIncome.toFixed(2)}</span>
              </div>
            </div>

            {/* Assets by Member */}
            <div className="space-y-3">
              {formData.householdMembers.map((member) => {
                const memberAssets = formData.assets.filter((a) => a.memberId === member.id);
                return (
                  <div key={member.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-bold text-slate-800">
                        {member.firstName || 'Member'} {member.lastName || ''}&apos;s Assets
                      </span>
                      <button
                        type="button"
                        onClick={() => addAsset(member.id)}
                        className="text-xs px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 font-semibold border border-slate-300 rounded-lg inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Asset
                      </button>
                    </div>
                    {memberAssets.length === 0 ? (
                      <p className="text-xs text-slate-500">No assets entered for this member.</p>
                    ) : (
                      <div className="space-y-2">
                        {memberAssets.map((asset) => (
                          <div
                            key={asset.id}
                            className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end bg-white p-3 rounded-lg border border-slate-200"
                          >
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Asset Type</label>
                              <input
                                value={asset.type}
                                onChange={(e) => updateAsset(asset.id, 'type', e.target.value)}
                                placeholder="Checking, Savings, Real Estate..."
                                className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
                              <select
                                value={asset.cd}
                                onChange={(e) => updateAsset(asset.id, 'cd', e.target.value as 'C' | 'D' | '')}
                                className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                              >
                                <option value="C">Current (C)</option>
                                <option value="D">Disposed (D)</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">N/R</label>
                              <select
                                value={asset.nr}
                                onChange={(e) => updateAsset(asset.id, 'nr', e.target.value as 'N' | 'R' | '')}
                                className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                              >
                                <option value="N">Necessary (N)</option>
                                <option value="R">Retained (R)</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cash Value ($)</label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={asset.cashValue}
                                onChange={(e) =>
                                  updateAsset(asset.id, 'cashValue', parseFloat(e.target.value) || 0)
                                }
                                className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                              />
                            </div>
                            <div className="flex items-end gap-2">
                              <div className="flex-1">
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Interest %</label>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.001"
                                  value={asset.ai}
                                  onChange={(e) => updateAsset(asset.id, 'ai', parseFloat(e.target.value) || 0)}
                                  placeholder="0.02"
                                  className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => removeAsset(asset.id)}
                                className="p-2 text-red-500 hover:text-red-700"
                                title="Remove Asset"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* 0059 Part IV (L) Total Non-Necessary Personal Property */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <label htmlFor="tic-personal-property" className="block text-xs font-bold text-slate-800">
                  (L) Total Non-Necessary Personal Property ($)
                </label>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  e.g., jewelry, artwork, collectibles, non-essential vehicles (enter 0 if none or unknown).
                </p>
              </div>
              <input
                id="tic-personal-property"
                type="number"
                min="0"
                step="0.01"
                name="totalNonNecessaryPersonalProperty"
                value={formData.totalNonNecessaryPersonalProperty}
                onChange={handleFieldChange}
                className="w-full sm:w-48 p-2 border border-slate-300 rounded-lg text-sm bg-white font-mono"
              />
            </div>

            {/* Optional Supplemental Expenses, Rental History & References */}
            <details className="rounded-xl border border-slate-200 bg-slate-50/60 overflow-hidden">
              <summary className="px-4 py-2.5 text-xs font-semibold text-slate-700 cursor-pointer hover:bg-slate-100">
                + Optional: Medical/Child Care Expenses, Landlord History, References, Vehicles &amp; Pets
              </summary>
              <div className="p-4 bg-white border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-3">
                <h3 className="font-bold text-slate-800 uppercase tracking-wide">
                  Medical, Disability &amp; Child Care Expenses
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      Anticipated Annual Unreimbursed Medical ($)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={medicalExpensesAnnual}
                      onChange={(e) => setMedicalExpensesAnnual(parseFloat(e.target.value) || 0)}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      Monthly Child Care (age 12 &amp; under) ($)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={childCareMonthly}
                      onChange={(e) => setChildCareMonthly(parseFloat(e.target.value) || 0)}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                </div>
                <input
                  value={attendantCareExpenses}
                  onChange={(e) => setAttendantCareExpenses(e.target.value)}
                  placeholder="Disability attendant care / apparatus details (leave blank if N/A)"
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                />
                <input
                  value={childCareProvider}
                  onChange={(e) => setChildCareProvider(e.target.value)}
                  placeholder="Child care provider name & address (leave blank if N/A)"
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>

              <div className="space-y-3">
                <h3 className="font-bold text-slate-800 uppercase tracking-wide">
                  Previous Housing, Landlord &amp; Miscellaneous
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={previousHousingAssistance}
                    onChange={(e) => setPreviousHousingAssistance(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="">Prior Section 8 / Public Housing?</option>
                    <option value="No">No prior assistance</option>
                    <option value="Yes">Yes — prior HUD/PHA</option>
                  </select>
                  <select
                    value={evictedOrAskedToMove}
                    onChange={(e) => setEvictedOrAskedToMove(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="">Ever evicted / asked to move?</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
                {previousHousingAssistance === 'Yes' && (
                  <input
                    value={previousHousingDetails}
                    onChange={(e) => setPreviousHousingDetails(e.target.value)}
                    placeholder="Prior housing agency, dates, name on lease"
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                  />
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  <input
                    value={currentLandlordName}
                    onChange={(e) => setCurrentLandlordName(e.target.value)}
                    placeholder="Current Landlord Name"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    value={currentLandlordContact}
                    onChange={(e) => setCurrentLandlordContact(e.target.value)}
                    placeholder="Current Landlord Phone #"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    type="email"
                    value={currentLandlordEmail}
                    onChange={(e) => setCurrentLandlordEmail(e.target.value)}
                    placeholder="Current Landlord Email"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    value={previousLandlordName}
                    onChange={(e) => setPreviousLandlordName(e.target.value)}
                    placeholder="Previous Landlord Name"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    value={previousLandlordContact}
                    onChange={(e) => setPreviousLandlordContact(e.target.value)}
                    placeholder="Previous Landlord Phone #"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    type="email"
                    value={previousLandlordEmail}
                    onChange={(e) => setPreviousLandlordEmail(e.target.value)}
                    placeholder="Previous Landlord Email"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    value={personalReference1}
                    onChange={(e) => setPersonalReference1(e.target.value)}
                    placeholder="Personal Reference #1 (Name & Phone)"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    value={personalReference2}
                    onChange={(e) => setPersonalReference2(e.target.value)}
                    placeholder="Personal Reference #2 (Name & Phone)"
                    className="p-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    value={vehicles}
                    onChange={(e) => setVehicles(e.target.value)}
                    placeholder="Vehicle Make/Model/Plate"
                    className="col-span-2 p-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <select
                    value={hasPet}
                    onChange={(e) => setHasPet(e.target.value as 'Yes' | 'No' | '')}
                    className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="">Pet?</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
                {hasPet === 'Yes' && (
                  <input
                    value={petDescription}
                    onChange={(e) => setPetDescription(e.target.value)}
                    placeholder="Describe pet(s)"
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                  />
                )}
              </div>
              </div>
            </details>
          </section>

          {/* Section 6: 0059 Part VI (Eligibility & Program Selections), Part VII (Rent) & Part VIII (Student Status) */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-6">
            {/* Part VI: Determination of Program Eligibility */}
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-2">
                6. Part VI — Determination of Program Eligibility
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Current Income Limit ($/yr — leave 0 if unknown)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    name="currentIncomeLimit"
                    value={formData.currentIncomeLimit}
                    onChange={handleFieldChange}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Applicable Program / Set-Aside Percentage(s) (check any that apply)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                    {[
                      { key: 'HTC', label: 'HTC / LIHTC', pcts: ['30%', '40%', '50%', '60%', '80%'] },
                      { key: 'HOME', label: 'HOME', pcts: ['30%', '50%', '60%', '80%'] },
                      { key: 'TEB', label: 'Tax-Exempt Bond', pcts: ['50%', '60%', '80%'] },
                      { key: 'HTF', label: 'HTF / Other', pcts: ['30%', '50%', '60%', '80%'] },
                    ].map((prog) => (
                      <div key={prog.key} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="font-bold text-slate-700 w-24 shrink-0">{prog.label}</span>
                        {prog.pcts.map((pct) => (
                          <label key={pct} className="inline-flex items-center gap-1 cursor-pointer text-slate-600">
                            <input
                              type="checkbox"
                              checked={Boolean(formData.programSelections?.[prog.key]?.[pct])}
                              onChange={() => toggleProgramSelection(prog.key, pct)}
                              className="rounded border-slate-300"
                            />
                            <span>{pct}</span>
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-slate-100">
              {/* Part VII: Rent & Federal Assistance */}
              <div>
                <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-2 mb-3">
                  Part VII — Rent &amp; Assistance Details
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tenant Paid Rent ($/mo)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      name="tenantPaidRent"
                      value={formData.tenantPaidRent}
                      onChange={handleFieldChange}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Utility Allowance ($/mo)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      name="utilityAllowance"
                      value={formData.utilityAllowance}
                      onChange={handleFieldChange}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Rental Assistance ($/mo)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      name="rentalAssistance"
                      value={formData.rentalAssistance}
                      onChange={handleFieldChange}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Other Non-Optional Fees ($)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      name="otherFees"
                      value={formData.otherFees}
                      onChange={handleFieldChange}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Applicable Rent Limit ($/mo — leave 0 if unknown)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      name="applicableRentLimit"
                      value={formData.applicableRentLimit}
                      onChange={handleFieldChange}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Federal Rent Assistance?</label>
                    <select
                      name="isFederalAssistance"
                      value={formData.isFederalAssistance}
                      onChange={handleFieldChange}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                    >
                      <option value="No">No</option>
                      <option value="Yes">Yes</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Assistance Type (if Yes)</label>
                    <input
                      name="federalAssistanceType"
                      value={formData.federalAssistanceType}
                      onChange={handleFieldChange}
                      disabled={formData.isFederalAssistance !== 'Yes'}
                      placeholder="Section 8 HCV, HOME, VASH..."
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm disabled:bg-slate-100"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Other Federal Assistance Details (optional)
                    </label>
                    <input
                      name="otherFederalAssistance"
                      value={formData.otherFederalAssistance}
                      onChange={handleFieldChange}
                      disabled={formData.isFederalAssistance !== 'Yes'}
                      placeholder="Specify if Other"
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm disabled:bg-slate-100"
                    />
                  </div>
                </div>
                <p className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
                  Estimated Tenant Payment + Allowance: <strong>${totalMonthlyTenantRent.toFixed(2)}/mo</strong>
                </p>
              </div>

              {/* Part VIII: Student Status Verification */}
              <div>
                <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-2 mb-3">
                  Part VIII — Student Status Verification
                </h2>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Are ALL Household Members Full-Time Students?
                    </label>
                    <select
                      name="areAllFullTimeStudents"
                      value={formData.areAllFullTimeStudents}
                      onChange={handleFieldChange}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                    >
                      <option value="No">No</option>
                      <option value="Yes">Yes</option>
                    </select>
                  </div>
                  {formData.areAllFullTimeStudents === 'Yes' && (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Student Exception Explanation Code
                        </label>
                        <select
                          name="studentExplanationCode"
                          value={formData.studentExplanationCode}
                          onChange={handleFieldChange}
                          className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white"
                        >
                          <option value="">-- Select Exception Code --</option>
                          <option value="1">1 - Receiving TANF assistance</option>
                          <option value="2">2 - Enrolled in job training program (JTPA/WIOA)</option>
                          <option value="3">3 - Married &amp; filing joint tax return</option>
                          <option value="4">4 - Single parent &amp; children not claimed by another</option>
                          <option value="5">5 - Previously under foster care (ages 18–24)</option>
                        </select>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          name="studentExplanationDocAttached"
                          checked={formData.studentExplanationDocAttached}
                          onChange={handleFieldChange}
                          className="rounded border-slate-300"
                        />
                        <span>Student exception explanation / supporting documentation attached</span>
                      </label>
                    </>
                  )}
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                    A formal <strong>Student Status Certification PDF</strong> is automatically generated from your
                    household student selections and included in your packet.
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 8: Agreements, Acknowledgements, Background Check & Multi-Applicant Signatures */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-5">
            <h2 className="text-lg font-bold text-slate-900 border-b border-slate-200 pb-3 flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-blue-600" />
              8. Applicable Agreements, Acknowledgements &amp; Adult Applicant Signatures
            </h2>

            {/* 1. Reasonable Accommodations & ADA Notice */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs text-slate-700">
              <p className="font-bold text-slate-900">
                A. Notice to All Applicants — Reasonable Accommodations (ADA) &amp; Fair Housing
              </p>
              <p className="leading-relaxed">
                The Housing Authority provides low-rent housing assistance without discrimination based on race, religion,
                sex, color, national origin, age, disability, or familial status. Applicants with disabilities have the
                right to request reasonable accommodations at any time during the application or tenancy process. Fair
                Housing &amp; Equal Opportunity Hotline: <span className="font-mono">1-800-669-9777</span>.
              </p>
              <label className="flex items-start gap-2.5 font-semibold text-slate-800 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={reasonableAccomAck}
                  onChange={(e) => setReasonableAccomAck(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-400 text-blue-600"
                />
                <span>I acknowledge receipt of the Reasonable Accommodations &amp; Equal Housing Opportunity Notice.*</span>
              </label>
            </div>

            {/* 2. Notice of Eligibility Requirements & Right to a Hearing */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs text-slate-700">
              <p className="font-bold text-slate-900">
                B. Notice of Eligibility Requirements &amp; Right to a Hearing (Texas Property Code §92.3515)
              </p>
              <p className="leading-relaxed">
                Eligibility requires meeting family definition (24 CFR 5.403), citizenship/immigration requirements (24
                CFR 5.500–5.528), income limits, SSN documentation (24 CFR 5.216), and Applicant Suitability Screening
                (rental, credit, criminal, and housekeeping standards). Denied applicants may request an informal hearing in
                writing within ten (10) days of denial. Misrepresentations may result in denial, termination, or
                repayment of housing assistance.
              </p>
              <label className="flex items-start gap-2.5 font-semibold text-slate-800 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={eligibilityHearingAck}
                  onChange={(e) => setEligibilityHearingAck(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-400 text-blue-600"
                />
                <span>
                  I have reviewed the Tenant Eligibility &amp; Selection Criteria and understand that inaccurate or
                  incomplete information may result in application denial.*
                </span>
              </label>
            </div>

            {/* 3. Criminal History Background Check Authorization */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs text-slate-700">
              <p className="font-bold text-slate-900">
                C. Criminal History Background Check Authorization (Section 9(b), Public Law 104-120)
              </p>
              <p className="leading-relaxed">
                Housing Authorities are authorized under Section 9(b) of Public Law 104-120 to obtain national criminal
                history and sex-offender registration checks for all adult household members (including live-in aides).
                Applicant/Tenant authorizes criminal history checks during both the application process and continued
                occupancy.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  value={criminalLegalName}
                  onChange={(e) => setCriminalLegalName(e.target.value)}
                  placeholder="Full Legal Name (Last, First, Middle)"
                  className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                />
                <input
                  value={criminalMaidenNames}
                  onChange={(e) => setCriminalMaidenNames(e.target.value)}
                  placeholder="Maiden / Other Names Used (or N/A)"
                  className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                />
                <input
                  type="date"
                  value={criminalDob}
                  onChange={(e) => setCriminalDob(e.target.value)}
                  className="p-2 border border-slate-300 rounded-lg text-sm bg-white"
                />
              </div>
              <label className="flex items-start gap-2.5 font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={criminalAuthAck}
                  onChange={(e) => setCriminalAuthAck(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-400 text-blue-600"
                />
                <span>I authorize Criminal History &amp; Sex-Offender Background Verification for adult applicants.*</span>
              </label>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-xs font-bold text-slate-700">
                    Criminal History Authorization Signature*
                  </label>
                  <button
                    type="button"
                    onClick={() => criminalSigPadRef.current?.clear()}
                    className="text-xs text-blue-600 hover:underline font-semibold"
                  >
                    Clear Signature
                  </button>
                </div>
                <div className="h-28 w-full border-2 border-dashed border-slate-300 rounded-xl bg-white overflow-hidden">
                  <SignaturePad ref={criminalSigPadRef} />
                </div>
              </div>
            </div>

            {/* 4. Applicant Certification & All Adult Signatures */}
            <div className="space-y-4 pt-2 border-t border-slate-200">
              <div className="text-xs text-slate-700 bg-slate-50 p-3.5 rounded-lg border border-slate-200 leading-relaxed">
                <strong>D. Applicant Certification (Form 0059 &amp; Housing Application):</strong> By signing below, I/we
                swear and attest under penalties of perjury that all information in this application and Form 0059
                Tenant Income Certification is true and complete, and authorize verification of income, assets, and
                eligibility. I understand I must report changes in income, assets, household composition, address, or
                phone within 14 days (10 business days for Zero Income Affidavit).{' '}
                <strong>
                  WARNING (Title 18, U.S.C. Section 1001): Knowingly making false or fraudulent statements is a federal
                  felony.
                </strong>
              </div>

              {/* Head of Household Signature */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="text-xs font-bold text-slate-800">
                    Signature of Head of Household* ({formData.householdMembers[0]?.firstName || 'Primary'}{' '}
                    {formData.householdMembers[0]?.lastName || 'Applicant'})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      sigPadRef.current?.clear();
                      setPrimaryHeadSigUrl(null);
                    }}
                    className="text-xs text-blue-600 hover:underline font-semibold"
                  >
                    Clear Signature
                  </button>
                </div>
                <div className="h-32 w-full border-2 border-dashed border-slate-300 rounded-xl bg-white overflow-hidden">
                  <SignaturePad
                    ref={sigPadRef}
                    onEnd={(dataUrl) => setPrimaryHeadSigUrl(dataUrl)}
                    onClear={() => setPrimaryHeadSigUrl(null)}
                  />
                </div>
              </div>

              {/* Spouse / Co-Head & Other Adult Signatures */}
              <div className="flex flex-wrap gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => setShowSpouseSig((v) => !v)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg font-semibold text-slate-800"
                >
                  {showSpouseSig ? 'Hide Spouse / Co-Head Signature' : '+ Add Spouse / Co-Head Signature'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowOtherAdultSig((v) => !v)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg font-semibold text-slate-800"
                >
                  {showOtherAdultSig ? 'Hide Other Adult (18+) Signature' : '+ Add Other Adult (18+) Signature'}
                </button>
              </div>

              {showSpouseSig && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <label className="text-xs font-bold text-slate-800">
                      Signature of Spouse of Head of Household or Co-Head
                    </label>
                    <button
                      type="button"
                      onClick={() => spouseSigPadRef.current?.clear()}
                      className="text-xs text-blue-600 hover:underline font-semibold"
                    >
                      Clear
                    </button>
                  </div>
                  <input
                    value={spousePrintedName}
                    onChange={(e) => setSpousePrintedName(e.target.value)}
                    placeholder="Spouse / Co-Head Printed Name"
                    className="w-full sm:w-80 p-2 border border-slate-300 rounded-lg text-sm bg-white"
                  />
                  <div className="h-28 w-full border border-dashed border-slate-300 rounded-xl bg-white overflow-hidden">
                    <SignaturePad ref={spouseSigPadRef} />
                  </div>
                </div>
              )}

              {showOtherAdultSig && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <label className="text-xs font-bold text-slate-800">Signature of Other Adult (Age 18+)</label>
                    <button
                      type="button"
                      onClick={() => otherAdultSigPadRef.current?.clear()}
                      className="text-xs text-blue-600 hover:underline font-semibold"
                    >
                      Clear
                    </button>
                  </div>
                  <input
                    value={otherAdultPrintedName}
                    onChange={(e) => setOtherAdultPrintedName(e.target.value)}
                    placeholder="Other Adult (18+) Printed Name"
                    className="w-full sm:w-80 p-2 border border-slate-300 rounded-lg text-sm bg-white"
                  />
                  <div className="h-28 w-full border border-dashed border-slate-300 rounded-xl bg-white overflow-hidden">
                    <SignaturePad ref={otherAdultSigPadRef} />
                  </div>
                </div>
              )}

              {/* 5. Terms of Service Agreement @ TOS.myampcg.online */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs text-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-900">
                    E. Terms of Service &amp; Electronic Submission Agreement — TOS.myampcg.online
                  </p>
                  <a
                    href="https://TOS.myampcg.online"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 hover:underline font-bold"
                  >
                    <span>Read Terms at TOS.myampcg.online</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <p className="leading-relaxed">
                  By checking below, you acknowledge and agree to the AMPCG Foundation &amp; Compliance Portal Terms of
                  Service published at{' '}
                  <a
                    href="https://TOS.myampcg.online"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-700 underline font-semibold"
                  >
                    https://TOS.myampcg.online
                  </a>
                  , including electronic record retention, ESIGN verification, and privacy disclosures.
                </p>
                <label className="flex items-start gap-2.5 font-semibold text-slate-900 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={tosAccepted}
                    onChange={(e) => setTosAccepted(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-400 text-blue-600"
                  />
                  <span>
                    I have read and agree to the Terms of Service at <strong>TOS.myampcg.online</strong>.*
                  </span>
                </label>
              </div>

              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 text-xs text-slate-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-900">
                    Acceptance of Program Rules &amp; Occupancy Obligations (Required)
                  </p>
                  <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold uppercase tracking-wider">
                    Required Document
                  </span>
                </div>
                <p className="leading-relaxed">
                  I agree to comply with all AMPCG Affordable Housing Program Rules, including occupancy standards,
                  annual income recertification, mandatory 14-day written notice of any household composition or income
                  changes to <span className="font-semibold">helpdesk@myampcg.online</span>, lease &amp; housekeeping
                  standards, Fair Housing rules, and VAWA protections.
                </p>
                <label className="flex items-start gap-2.5 font-semibold text-slate-900 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={programRulesAccepted}
                    onChange={(e) => setProgramRulesAccepted(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-400 text-emerald-600"
                  />
                  <span>
                    I have read, understand, and agree to the <strong>Acceptance of Program Rules</strong>.*
                  </span>
                </label>
              </div>

              {/* 6. Credit Check & Financial Screening Consent & Acknowledgment */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs text-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-900">
                    F. Credit Check &amp; Financial Screening Consent &amp; Acknowledgment
                  </p>
                  <span className="text-[11px] font-semibold text-slate-500">FCRA Notice</span>
                </div>
                <p className="leading-relaxed">
                  I understand that as part of the housing eligibility review, AMPCG Community Development Partners and
                  its compliance administrators may request and verify credit history, identity, rental history, and
                  financial standing in accordance with the Fair Credit Reporting Act (15 U.S.C. &sect;1681 et seq.),
                  HUD Handbook 4350.3, and Fair Housing regulations. I acknowledge I have the right to dispute
                  inaccurate information and will be notified of any adverse determination as required by law.
                </p>
                <label className="flex items-start gap-2.5 font-semibold text-slate-900 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={creditCheckConsentAck}
                    onChange={(e) => setCreditCheckConsentAck(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-400 text-blue-600"
                  />
                  <span>
                    I consent to and acknowledge authorization for credit check and financial screening verification as
                    part of this Program Application.*
                  </span>
                </label>
              </div>

            </div>
          </section>

          {/* Section 9: Required Checklist Documents — Display, Live PDF Preview & Individual Client Signatures */}
          <section className="bg-white rounded-2xl shadow-sm border-2 border-slate-900 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                  Individual Document Execution · Required Before Submission
                </p>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2 mt-0.5">
                  <FileCheck2 className="w-5 h-5 text-blue-600" />
                  9. Required Certification Documents — Review &amp; Sign Each Document
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Review each document included in your packet below, preview its generated PDF, and sign
                  directly inside each required document&apos;s signature box.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="text-xs font-mono font-bold px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-800 tabular-nums">
                  {liveChecklistItems.filter((i) => i.included && i.required && !i.requiresPostSubmitReview && Boolean(documentSignatures[i.key])).length} /{' '}
                  {liveChecklistItems.filter((i) => i.included && i.required && !i.requiresPostSubmitReview).length} Required Signed
                </span>
                {primaryHeadSigUrl && (
                  <button
                    type="button"
                    onClick={handleApplyPrimarySigToUnsigned}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Apply Section 8D Signature to Unsigned
                  </button>
                )}
              </div>
            </div>

            <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <strong>After Submission:</strong> Your encrypted <em>Proof of Identification</em> upload will appear first as{' '}
              <strong>Not yet started</strong>, followed by <em>Program House Rules &amp; Resident Guidelines</em> and{' '}
              <em>AMPCGLLP Terms, Agreements &amp; Policies</em> for review and electronic signature.
            </div>

            <div className="space-y-4">
              {liveChecklistItems
                .filter((item) => item.included && !item.requiresPostSubmitReview)
                .map((item) => {
                  const sigUrl = documentSignatures[item.key];
                  const isSigned = Boolean(sigUrl);
                  const isApplied = Boolean(appliedFromPrimaryKeys[item.key]);
                  const summaryLines = getDocumentSummaryLines(item);

                  return (
                    <div
                      key={item.key}
                      className={`rounded-xl border p-4 sm:p-5 space-y-3 transition-colors ${
                        isSigned ? 'border-emerald-300 bg-emerald-50/30' : 'border-slate-300 bg-slate-50/70'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono font-bold text-slate-500">#{item.order}</span>
                            <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                            <span className="text-[11px] font-medium text-slate-500">({item.category})</span>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded border ${
                                item.required
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-300'
                              }`}
                            >
                              {item.required ? 'Required Document' : 'Optional'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">{item.filename}</p>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span
                            className={`text-xs font-bold px-2.5 py-1 rounded-md border ${
                              isSigned
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : item.required
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : 'bg-slate-100 text-slate-600 border-slate-300'
                            }`}
                          >
                            {isSigned
                              ? `Signed (${documentSignatureDates[item.key] || todayStr})`
                              : item.required
                              ? 'Client Signature Required'
                              : 'Optional — Sign if Applicable'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handlePreviewChecklistDoc(item)}
                            disabled={previewingDocKey === item.key}
                            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{previewingDocKey === item.key ? 'Rendering...' : 'Preview PDF'}</span>
                          </button>
                        </div>
                      </div>

                      <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-700 space-y-1">
                        {summaryLines.map((line, idx) => (
                          <p key={idx} className="leading-relaxed">
                            &bull; {line}
                          </p>
                        ))}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-bold text-slate-800">
                            Client E-Signature for Document #{item.order}: {item.title}
                            {item.required ? '*' : ' (Optional)'}
                          </label>
                          <button
                            type="button"
                            onClick={() => clearDocumentSignature(item.key)}
                            className="text-xs text-blue-600 hover:underline font-semibold"
                          >
                            {isApplied ? 'Clear & Sign Manually' : 'Clear Signature'}
                          </button>
                        </div>

                        {isApplied && sigUrl ? (
                          <div className="h-24 w-full border border-emerald-300 rounded-xl bg-white flex items-center justify-between px-4">
                            <img
                              src={sigUrl}
                              alt={`Signature for ${item.title}`}
                              className="h-20 max-w-xs object-contain"
                            />
                            <span className="text-xs font-semibold text-emerald-700">
                              Applied from Section 8D ({documentSignatureDates[item.key] || todayStr})
                            </span>
                          </div>
                        ) : (
                          <div className="h-24 w-full border-2 border-dashed border-slate-300 rounded-xl bg-white overflow-hidden">
                            <SignaturePad
                              ref={(el) => {
                                docSigPadRefs.current[item.key] = el;
                              }}
                              onEnd={(dataUrl) => {
                                setDocumentSignatures((prev) => ({ ...prev, [item.key]: dataUrl }));
                                setDocumentSignatureDates((prev) => ({ ...prev, [item.key]: todayStr }));
                              }}
                              onClear={() => {
                                setDocumentSignatures((prev) => {
                                  const next = { ...prev };
                                  delete next[item.key];
                                  return next;
                                });
                                setDocumentSignatureDates((prev) => {
                                  const next = { ...prev };
                                  delete next[item.key];
                                  return next;
                                });
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-4">
              <label className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={certifyAccuracy}
                  onChange={(e) => setCertifyAccuracy(e.target.checked)}
                  className="mt-1 w-4 h-4 text-blue-600 rounded border-slate-300"
                />
                <span>
                  I certify that all applicants, household members, income/zero-income declarations, assets, employment
                  disclosures, and individual document signatures provided above are accurate and complete.*
                </span>
              </label>

              {paymentStandardEval.isOverIncome && (
                <div className="p-3.5 rounded-xl bg-red-50 border-2 border-red-600 text-red-700 text-xs font-extrabold uppercase">
                  OVER INCOME WARNING: {paymentStandardEval.overIncomeComment}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
                <span className="text-xs text-slate-500">
                  Upon submission, all {liveChecklistItems.filter((i) => i.included).length} signed checklist documents
                  are compiled into a single PDF packet, loaded into Applicant Details / Attachments, and emailed from{' '}
                  <strong>helpdesk@myampcg.online</strong>.
                </span>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center justify-center gap-2 px-7 py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white font-bold rounded-xl shadow-md transition-colors text-sm whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>{isSubmitting ? 'Submitting Program Application...' : 'Submit Program Application'}</span>
                </button>
              </div>
            </div>
          </section>
        </form>
        </>
        )}
      </div>

      {previewPdf && (
        <div className="fixed inset-0 bg-slate-900/75 flex items-center justify-center p-4 z-[4000]">
          <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">{previewPdf.title}</p>
                <p className="text-xs text-slate-300 font-mono truncate">{previewPdf.filename}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewPdf.url}
                  download={previewPdf.filename}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg"
                >
                  Download
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewPdf(null)}
                  className="p-1.5 text-slate-300 hover:text-white rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <PdfCanvasViewer src={previewPdf.url} title={previewPdf.title} className="w-full flex-1" />
          </div>
        </div>
      )}
    </div>
  );
};

export default PublicTic0059Application;
