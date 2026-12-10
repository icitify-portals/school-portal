"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useDeveloperSubscription } from "@/components/finance/DeveloperSubscriptionGate";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { 
    Loader2, Save, ArrowRight, ArrowLeft, CheckCircle2, Lock, CreditCard, CheckSquare, GraduationCap, Users, Printer, AlertCircle, Check, RotateCw
} from "lucide-react";
import { 
    getApplicantApplication, 
    saveApplicationDraft, 
    submitApplicationFinal, 
    processAdmissionPayment,
    verifyNinAction,
    getExaminationBodies,
    saveOLevelResultsAction,
    getTemplateProgrammes
} from "@/actions/admission_v2";
import OLevelSubmission from "@/components/forms/OLevelSubmission";
import PhotoCapture from "@/components/forms/PhotoCapture";
import SignatureCapture from "@/components/forms/SignatureCapture";
// @ts-expect-error - TS7016: Auto-suppressed for build
import naija from 'naija-state-local-government';
import { COUNTRY_NAMES } from "@/lib/countries";
import { normalizeEmail, isValidEmailFormat } from "@/lib/email";
import { viewableAssetUrl } from "@/lib/assets";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

function FieldError({ error }: { error?: string }) {
    if (!error) return null;
    return <p className="text-xs text-rose-600 font-medium px-1 mt-1">{error}</p>;
}

const ProcessTracker = ({ currentStage, onStageClick }: { currentStage: number, onStageClick?: (stage: number) => void }) => {
    const stages = [
        { label: "Application Fee" },
        { label: "Processing Fee" },
        { label: "Programme" },
        { label: "Bio-Data Form" }
    ];
    return (
        <div className="max-w-4xl mx-auto mt-6 mb-4 px-4">
            <div className="flex items-center justify-between">
                {stages.map((stage, idx) => (
                    <div key={idx} onClick={() => onStageClick && onStageClick(idx)} className={cn("flex flex-col items-center relative flex-1 group", onStageClick ? "cursor-pointer" : "")}>
                        <div className={cn("w-10 h-10 rounded-full flex items-center justify-center z-10 transition-all duration-300 shadow-sm", currentStage > idx ? "bg-green-500 text-white" : currentStage === idx ? "bg-[#1a5b3a] text-white ring-4 ring-green-100" : "bg-gray-100 text-gray-400 border border-gray-200", onStageClick && currentStage !== idx ? "group-hover:scale-110 group-hover:bg-gray-200 group-hover:text-gray-700" : "")}>
                            {currentStage > idx ? <Check className="w-5 h-5" /> : <span className="font-bold text-sm">{idx + 1}</span>}
                        </div>
                        <p className={cn("text-[10px] sm:text-xs font-bold mt-3 uppercase tracking-wider text-center transition-all duration-300", currentStage === idx ? "text-[#1a5b3a]" : currentStage > idx ? "text-green-600" : "text-gray-400", onStageClick && currentStage !== idx ? "group-hover:text-[#1a5b3a] group-hover:font-black" : "")}>{stage.label}</p>
                        {idx < stages.length - 1 && (
                            <div className={cn("absolute top-5 left-1/2 w-full h-1 -z-10 transition-colors", currentStage > idx ? "bg-green-500" : "bg-gray-100")} />
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
};


export default function StatefulApplicationPage() {
    const params = useParams();
    const router = useRouter();
    const { data: session, status } = useSession();
    const { triggerSubscriptionGate, isGateLoading } = useDeveloperSubscription();
    
    const applicationId = parseInt(params.id as string);

    const [application, setApplication] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [currentStep, setCurrentStep] = useState(0);
    const [formData, setFormData] = useState<any>({});
    
    const [saving, setSaving] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [eligibilityError, setEligibilityError] = useState<string | null>(null);
    const [confirmed, setConfirmed] = useState(false); // Review Checkbox
    // Instructions/mode selection is now handled upfront on the dedicated
    // /admission/[slug]/instructions page, so this in-wizard step is skipped by default.
    const [hasAcknowledgedInstructions, setHasAcknowledgedInstructions] = useState(true);
    const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

    // NIN
    const [ninInput, setNinInput] = useState("");
    const [verifyingNin, setVerifyingNin] = useState(false);
    const [verifiedNinData, setVerifiedNinData] = useState<any>(null);

    // Payment
    const [paymentProcessing, setPaymentProcessing] = useState(false);
    const [examBodies, setExamBodies] = useState<any[]>([]);
    const [lockedFields, setLockedFields] = useState<Set<string>>(new Set());

    // Programme Selection
    const [templateProgrammes, setTemplateProgrammes] = useState<any[]>([]);
    const [selectedProgrammeId, setSelectedProgrammeId] = useState<number | null>(null);
    const [savingProgramme, setSavingProgramme] = useState(false);
    const [activeTabStage, setActiveTabStage] = useState<number | null>(null);

    useEffect(() => {
        if (status === "authenticated" && session?.user?.id) {
            fetchApplication();
        } else if (status === "unauthenticated") {
            router.push("/login");
        }
    }, [status, session]);

    const fetchApplication = async () => {
        setLoading(true);
        try {
            // @ts-expect-error - TS2345: Auto-suppressed for build
            const [data, bodies] = await Promise.all([
                getApplicantApplication(applicationId, parseInt(session!.user!.id)),
                getExaminationBodies()
            ]);
            if (data) {
                setApplication(data);
            // Always compute locked name fields from user account data
            const locked = new Set<string>();
            const userNameParts = data._userNameParts;
            const labelLower = (s: string) => s?.toLowerCase().replace(/[^a-z0-9]/gi, '');
            data.template?.sections?.forEach((sec: any) => {
                sec.fields?.forEach((field: any) => {
                    const sk = (field.systemKey || '').toLowerCase();
                    const ll = labelLower(field.label);
                    if ((sk === 'firstname' || ll === 'firstname' || ll === 'firstname') && userNameParts?.firstName) {
                        locked.add(field.label);
                    } else if ((sk === 'lastname' || sk === 'surname' || ll === 'lastname' || ll === 'surname' || ll === 'lastname') && userNameParts?.surname) {
                        locked.add(field.label);
                    } else if ((sk === 'middlename' || ll === 'middlename' || ll === 'middlename') && userNameParts?.middleName) {
                        locked.add(field.label);
                    }
                });
            });
            setLockedFields(locked);
            let initialData: any = {};
            if (data.data) {
                try {
                    initialData = typeof data.data === 'string' ? JSON.parse(data.data) : data.data;
                    if (initialData.__ninData) setVerifiedNinData(initialData.__ninData);
                } catch (e) {
                    initialData = {};
                }
                if (typeof initialData !== 'object' || initialData === null) {
                    initialData = {};
                }
            }
            
            // Always enforce locked name fields and apply defaults for missing fields
            data.template?.sections?.forEach((sec: any) => {
                sec.fields?.forEach((field: any) => {
                    const sk = (field.systemKey || '').toLowerCase();
                    const ll = labelLower(field.label);
                    
                    if (locked.has(field.label)) {
                        const userNameParts = data._userNameParts || {};
                        if (sk === 'firstname' || ll === 'firstname') {
                            initialData[field.label] = userNameParts.firstName || '';
                        } else if (sk === 'lastname' || sk === 'surname' || ll === 'lastname' || ll === 'surname') {
                            initialData[field.label] = userNameParts.surname || '';
                        } else if (sk === 'middlename' || ll === 'middlename') {
                            initialData[field.label] = userNameParts.middleName || '';
                        }
                    } else {
                        // Pre-fill email
                        if (sk === 'email' || ll === 'email' || ll === 'emailaddress' || ll === 'email address') {
                            if (!initialData[field.label]) initialData[field.label] = session!.user!.email || '';
                        } else if (field.defaultValue && !initialData[field.label]) {
                            initialData[field.label] = field.defaultValue;
                        }
                    }
                });
            });
            
            // Determine furthest incomplete step
            let startStep = 0;
            for (let i = 0; i < (data.template?.sections?.length || 0); i++) {
                const sec = data.template.sections[i];
                let sectionComplete = true;
                
                sec.fields?.forEach((f: any) => {
                    // Skip if conditional field is hidden (we do a rough check by looking for condition rules)
                    if (f.conditionalOn) return; 
                    if (f.systemKey === 'nin' && data?.ninVerificationMode === 'disabled') return;
                    
                    if (f.isRequired) {
                        const val = initialData[f.label];
                        if (!val || (typeof val === 'string' && val.trim() === '') || (Array.isArray(val) && val.length === 0)) {
                            sectionComplete = false;
                        }
                    }
                });

                if (!sectionComplete) {
                    startStep = i;
                    break;
                } else if (i === data.template.sections.length - 1) {
                    startStep = i + 1; // Review step
                }
            }
            setCurrentStep(startStep);
            
            setFormData({...initialData});
            setExamBodies(bodies);

            // Load linked programmes and pre-select if already assigned
            if (data.template?.programmes) {
                setTemplateProgrammes(data.template.programmes);
            }
            if (data.programmeId) {
                setSelectedProgrammeId(data.programmeId);
            }
        }
        } catch (error) {
            // Unhandled Server Action errors due to Next.js deployment mismatch
            console.error("Server Action failed:", error);
            if ('serviceWorker' in navigator) {
                navigator.serviceWorker.getRegistrations().then(function(registrations) {
                    for(let registration of registrations) {
                        registration.unregister();
                    }
                });
            }
            // Add a parameter to break cache if needed, but pathname is safer
            window.location.href = window.location.pathname + '?no-cache=' + new Date().getTime();
            return;
        } finally {
            setLoading(false);
        }
    };

    const handleSaveDraft = async () => {
        setSaving(true);
        const dataToSave = { ...formData, __ninData: verifiedNinData };
        // @ts-expect-error - TS2345: Auto-suppressed for build
        const res = await saveApplicationDraft(applicationId, parseInt(session!.user!.id), dataToSave);
        
        // Save OLevel data if present
        const olevelField = application?.template?.sections?.flatMap((s:any) => s.fields).find((f:any) => f.type === 'olevel_result');
        if (olevelField && formData[olevelField.label]) {
            // @ts-expect-error - TS2345: Auto-suppressed for build
            await saveOLevelResultsAction(applicationId, parseInt(session!.user!.id), formData[olevelField.label]);
        }

        if (res.success) {
            toast.success("Draft saved successfully!");
        } else {
            toast.error(res.error || "Failed to save draft.");
        }
        setSaving(false);
    };

    const handleInputChange = (key: string, value: any, systemKey?: string) => {
        setFormData((prev: any) => ({ ...prev, [key]: value }));
        
        if (systemKey === 'dob') {
            const age = calculateAge(value);
            if (application.template.minAge && age < application.template.minAge) {
                setEligibilityError(`Our system indicates you are ${age} years old. Minimum age for this admission is ${application.template.minAge}.`);
            } else {
                setEligibilityError(null);
            }
        }
    };

    const calculateAge = (dob: string) => {
        const birthday = new Date(dob);
        const ageDifMs = Date.now() - birthday.getTime();
        const ageDate = new Date(ageDifMs);
        return Math.abs(ageDate.getUTCFullYear() - 1970);
    };

    const validateField = (field: any, value: any): string | null => {
        // Required validation
        if (field.isRequired && (!value || (typeof value === 'string' && value.trim() === ''))) {
            return `${field.label} is required`;
        }

        // Skip further validation if empty and not required
        if (!value || (typeof value === 'string' && value.trim() === '')) {
            return null;
        }

        // Parse validation rules
        let rules: any = {};
        try {
            rules = typeof field.validationRules === 'string' ? JSON.parse(field.validationRules) : (field.validationRules || {});
        } catch {
            return null;
        }

        const strValue = String(value);

        // Min length
        if (rules.minLength && strValue.length < rules.minLength) {
            return `${field.label} must be at least ${rules.minLength} characters`;
        }

        // Max length
        if (rules.maxLength && strValue.length > rules.maxLength) {
            return `${field.label} must be no more than ${rules.maxLength} characters`;
        }

        // Min value (for numbers)
        if (rules.min !== undefined && !isNaN(Number(value)) && Number(value) < rules.min) {
            return `${field.label} must be at least ${rules.min}`;
        }

        // Max value (for numbers)
        if (rules.max !== undefined && !isNaN(Number(value)) && Number(value) > rules.max) {
            return `${field.label} must be no more than ${rules.max}`;
        }

        // Pattern (regex)
        if (rules.pattern) {
            try {
                const regex = new RegExp(rules.pattern);
                if (!regex.test(strValue)) {
                    return rules.patternMessage || `${field.label} does not match the required format`;
                }
            } catch {
                // Invalid regex, skip
            }
        }

        // Email validation — normalize first to strip invisible whitespace
        // (trailing spaces, NBSP, zero-width) that mobile paste often injects.
        if (field.type === 'email' && !isValidEmailFormat(normalizeEmail(strValue))) {
            return `${field.label} must be a valid email address`;
        }

        // Phone validation
        if (field.type === 'phone' && !/^[\d\s\-+()]{7,20}$/.test(strValue)) {
            return `${field.label} must be a valid phone number`;
        }

        // URL validation
        if (field.type === 'url' && strValue && !/^https?:\/\/.+/.test(strValue)) {
            return `${field.label} must be a valid URL starting with http:// or https://`;
        }

        return null;
    };

    const validateCurrentSection = (): boolean => {
        if (!application?.template?.sections?.[currentStep]) return true;
        
        const section = application.template.sections[currentStep];
        const errors: Record<string, string> = {};

        for (const field of section.fields) {
            // Skip NIN field if verification is disabled
            if (field.systemKey === 'nin' && application?.ninVerificationMode === 'disabled') continue;
            
            const error = validateField(field, formData[field.label]);
            if (error) {
                errors[field.id] = error;
            }
        }

        setValidationErrors(errors);
        if (Object.keys(errors).length > 0) {
            toast.error(Object.values(errors)[0]);
            return false;
        }
        return true;
    };

    const evaluateCondition = (field: any): boolean => {
        if (!field.conditionalLogic) return true;
        
        try {
            const logic = typeof field.conditionalLogic === 'string' ? JSON.parse(field.conditionalLogic) : field.conditionalLogic;
            if (!logic.enabled || !logic.sourceField) return true;

            const sourceValue = formData[logic.sourceField];
            const targetValue = logic.value;

            switch (logic.operator) {
                case 'equals':
                    return String(sourceValue).toLowerCase() === String(targetValue).toLowerCase();
                case 'notEquals':
                    return String(sourceValue).toLowerCase() !== String(targetValue).toLowerCase();
                case 'contains':
                    return String(sourceValue).toLowerCase().includes(String(targetValue).toLowerCase());
                case 'notEmpty':
                    return sourceValue !== undefined && sourceValue !== null && String(sourceValue).trim() !== '';
                case 'lessThan':
                    return Number(sourceValue) < Number(targetValue);
                case 'greaterThan':
                    return Number(sourceValue) > Number(targetValue);
                default:
                    return true;
            }
        } catch {
            return true;
        }
    };

    const handleVerifyNin = async () => {
        if (ninInput.length !== 11) {
            toast.error("Please enter a valid 11-digit NIN.");
            return;
        }
        setVerifyingNin(true);
        const res = await verifyNinAction(ninInput);
        if (res.success) {
            setVerifiedNinData(res);
            
            const updatedForm = { ...formData, NIN: ninInput };
            
            // Only overwrite the applicant's answers with NIN registry data if
            // the template's "Auto-fill from NIN" setting is enabled (default: on).
            if (application?.ninAutoFill !== false) {
                application.template.sections.forEach((sec: any) => {
                    sec.fields.forEach((f: any) => {
                        if (f.systemKey === 'firstName') updatedForm[f.label] = res.firstName;
                        if (f.systemKey === 'lastName') updatedForm[f.label] = res.lastName;
                        if (f.systemKey === 'dob') updatedForm[f.label] = res.dob;
                        if (f.systemKey === 'gender') updatedForm[f.label] = res.gender;
                    });
                });
            }

            setFormData(updatedForm);
            
            if (res.dob) {
                const age = calculateAge(res.dob);
                if (application.template.minAge && age < application.template.minAge) {
                    setEligibilityError(`Your NIN registry records indicate you are ${age} years old. Minimum age required is ${application.template.minAge}.`);
                } else {
                    setEligibilityError(null);
                }
            }

            toast.success("NIN Verified! Legal spelling names pre-filled and locked.");
        } else {
            toast.error(res.error || "NIN verification failed.");
        }
        setVerifyingNin(false);
    };

    const nextStep = async () => {
        if (eligibilityError) {
            toast.error("Please resolve eligibility issues before proceeding.");
            return;
        }
        
        // Validate current section
        if (!validateCurrentSection()) {
            return;
        }
        
        const currentSection = application.template.sections[currentStep];
        if (currentSection) {
            const hasNinField = currentSection.fields.some((f: any) => f.systemKey === 'nin');
            const ninIsRequired = application?.ninRequired !== false;
            if (hasNinField && ninIsRequired && application?.ninVerificationMode !== 'disabled' && !verifiedNinData?.verified && !verifiedNinData?.firstName) {
                toast.error("You must verify your NIN before proceeding.");
                return;
            }
        }

        // Auto save draft on next
        const dataToSave = { ...formData, __ninData: verifiedNinData };
        // @ts-expect-error - TS2345: Auto-suppressed for build
        const res = await saveApplicationDraft(applicationId, parseInt(session!.user!.id), dataToSave);
        if(!res.success) {
            toast.error(res.error || "Failed to save progress.");
            return;
        }

        if (currentStep < application.template.sections.length) {
            setCurrentStep(currentStep + 1);
            setValidationErrors({});
            window.scrollTo(0, 0);
        }
    };

    const prevStep = () => {
        if (currentStep > 0) {
            setCurrentStep(currentStep - 1);
            window.scrollTo(0, 0);
        }
    };

    const handleSubmitFinal = async () => {
        if (!confirmed) {
            toast.error("Please confirm that all information is correct.");
            return;
        }

        if (eligibilityError) {
            toast.error("Please resolve eligibility issues before submitting.");
            return;
        }

        // Validate all sections
        const allErrors: Record<string, string> = {};
        for (const section of application.template.sections) {
            for (const field of section.fields) {
                if (field.systemKey === 'nin' && application?.ninVerificationMode === 'disabled') continue;
                const error = validateField(field, formData[field.label]);
                if (error) {
                    allErrors[field.id] = error;
                }
            }
        }
        
        if (Object.keys(allErrors).length > 0) {
            setValidationErrors(allErrors);
            toast.error(Object.values(allErrors)[0]);
            return;
        }

        setSubmitting(true);
        
        const dataToSave = { ...formData, __ninData: verifiedNinData };
        // Final Save
        // @ts-expect-error - TS2345: Auto-suppressed for build
        const saveRes = await saveApplicationDraft(applicationId, parseInt(session!.user!.id), dataToSave);
        if(!saveRes.success) {
            toast.error(saveRes.error || "Failed to save final data");
            setSubmitting(false);
            return;
        }

        // Save OLevel data
        const olevelField = application.template.sections.flatMap((s:any) => s.fields).find((f:any) => f.type === 'olevel_result');
        if (olevelField && formData[olevelField.label]) {
            // @ts-expect-error - TS2345: Auto-suppressed for build
            await saveOLevelResultsAction(applicationId, parseInt(session!.user!.id), formData[olevelField.label]);
        }

        if (application.template.flowType === 'form_first' && application.paymentStatus !== 'paid') {
            handlePayment();
            setSubmitting(false);
        } else {
            // Application fee is paid or not required first.
            if (application.isProcessingFeePaid) {
                // @ts-expect-error - TS2345: Auto-suppressed for build
                const res = await submitApplicationFinal(applicationId, parseInt(session!.user!.id));
                if (res.success) {
                    toast.success("Application submitted successfully!");
                    router.push("/applicant");
                } else {
                    toast.error(res.error || "Failed to submit");
                    setSubmitting(false);
                }
            } else {
                // Stage 2: Enforce Paystack processing fee sequentially
                triggerSubscriptionGate({
                    identifier: applicationId.toString(),
                    email: session!.user!.email!,
                    type: 'admission_form',
                    onSuccess: async () => {
                        // @ts-expect-error - TS2345: Auto-suppressed for build
                        const res = await submitApplicationFinal(applicationId, parseInt(session!.user!.id));
                        if (res.success) {
                            toast.success("Application submitted successfully!");
                            router.push("/applicant");
                        } else {
                            toast.error(res.error || "Failed to submit");
                            setSubmitting(false);
                        }
                    },
                    onError: () => {
                        setSubmitting(false);
                    }
                });
            }
        }
    };

    const handlePayment = async () => {
        setPaymentProcessing(true);
        try {
            const feeToPay = application.template.calculatedFee || parseFloat(application.template.applicationFee || "0");
            if (application.template.feeStructureId || feeToPay > 0) {
                // Proceed directly to payment
                try {
                    const applicantPhone = application?.applicant?.phone || application?.phone || "";
                    const res = await processAdmissionPayment(applicationId, application.template.feeStructureId ?? null, session!.user!.email, session!.user!.name || "Applicant", applicantPhone);
                    if (res.success && res.checkoutUrl) {
                        window.location.href = res.checkoutUrl;
                    } else if (res.success && res.rrr) {
                        // Remita payment redirection — pass the applicant's real identity through
                        // so the inline checkout widget doesn't use dummy demo values
                        const amount = application.template.calculatedFee || parseFloat(application.template.applicationFee);
                        const nameParts = (session!.user!.name || "Applicant").trim().split(/\s+/);
                        const firstName = encodeURIComponent(nameParts[0] || "Applicant");
                        const lastName = encodeURIComponent(nameParts.slice(1).join(" ") || nameParts[0] || "Applicant");
                        const email = encodeURIComponent(session!.user!.email || "");
                        window.location.href = `/finance/checkout/simulate?gateway=remita&reference=${res.reference}&amount=${amount}&rrr=${res.rrr}&email=${email}&firstName=${firstName}&lastName=${lastName}&applicationId=${application.id}`;
                    } else {
                        toast.error(res.error || "Failed to initialize payment gateway");
                        setPaymentProcessing(false);
                    }
                } catch (error) {
                    toast.error("Payment error.");
                    setPaymentProcessing(false);
                }
            } else {
                // Mock payment
                await new Promise(resolve => setTimeout(resolve, 2000));
                toast.success("Payment successful!");
                fetchApplication();
            }
        } catch (error) {
            toast.error("Payment error.");
            setPaymentProcessing(false);
        }
    };

    const handleProcessingFee = () => {
        const processingFee = parseFloat(application?.template?.processingFee || "0");
        triggerSubscriptionGate({
            identifier: applicationId.toString(),
            email: session!.user!.email! || 'applicant@fssibadan.edu.ng',
            type: 'admission_form',
            customAmount: processingFee > 0 ? processingFee : undefined,
            onSuccess: async () => {
                toast.success("Processing fee paid successfully!");
                fetchApplication();
            }
        });
    };

    if (loading) return <div className="flex justify-center items-center h-64"><Loader2 className="w-8 h-8 animate-spin text-[#1a5b3a]" /></div>;
    if (!application) return <div>Application not found</div>;

    const applicationFeeToPay = application.template.calculatedFee || parseFloat(application.template.applicationFee || "0");
    const baseApplicationFee = application.template.baseApplicationFee ?? applicationFeeToPay;
    const lateApplicationFee = application.template.lateApplicationFee || 0;
    const isLateWindow = Boolean(application.template.isLateWindow);
    const isApplicationClosed = Boolean(application.template.isApplicationClosed);
    const closedReason = application.template.closedReason || "Admission applications are currently closed by the Office of the Registrar.";
    const processingFeeToPay = parseFloat(application.template.processingFee || "0");
    const maxStage = (() => {
        if (applicationFeeToPay > 0 && application.paymentStatus !== 'paid') return 0;
        if (processingFeeToPay > 0 && !application.isProcessingFeePaid) return 1;
        if (!selectedProgrammeId) return 2;
        if ((application.status === 'submitted' || application.status === 'admitted' || application.status === 'rejected') && application.paymentStatus === 'paid' && (processingFeeToPay === 0 || application.isProcessingFeePaid)) return 4;
        return 3;
    })();

    const currentProcessStage = activeTabStage !== null ? activeTabStage : maxStage;

    if (currentProcessStage === 0) {
        return (
            <div className="space-y-4">
                <ProcessTracker currentStage={currentProcessStage} onStageClick={setActiveTabStage} />
                <Card className="bg-white max-w-2xl mx-auto mt-4 p-12 text-center space-y-8 rounded-[2rem] shadow-xl border border-rose-100">
                    <div className="w-24 h-24 bg-rose-50 rounded-full flex items-center justify-center mx-auto">
                        <CreditCard className="w-10 h-10 text-rose-600" />
                    </div>
                    <div className="space-y-4">
                        <h2 className="text-3xl font-black text-gray-900 uppercase">Application Fee</h2>
                        <p className="text-gray-500 font-medium text-sm leading-relaxed">
                            You are required to pay an application fee of ₦{applicationFeeToPay.toLocaleString()} to continue with your application.
                        </p>
                        {isLateWindow && lateApplicationFee > 0 && (
                            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-left text-xs text-amber-900 space-y-1">
                                <p className="font-bold uppercase tracking-wider text-amber-800">Late Application Window Active</p>
                                <div className="flex justify-between">
                                    <span>Application Form Fee:</span>
                                    <span className="font-bold">₦{baseApplicationFee.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span>Late Application Fee:</span>
                                    <span className="font-bold">₦{lateApplicationFee.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between border-t border-amber-200 pt-1 text-sm font-black">
                                    <span>Total Payable:</span>
                                    <span>₦{applicationFeeToPay.toLocaleString()}</span>
                                </div>
                            </div>
                        )}
                        {isApplicationClosed && application.paymentStatus !== 'paid' && (
                            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-sm font-semibold text-rose-700">
                                {closedReason}
                            </div>
                        )}
                    </div>
                    {application.paymentStatus === 'paid' ? (
                        <>
                            <Button 
                                disabled
                                className="w-full bg-emerald-600 text-white font-bold py-6 rounded-xl uppercase text-sm tracking-widest flex items-center justify-center gap-3 mb-4"
                            >
                                <CheckCircle2 className="w-5 h-5" /> Fee Paid
                            </Button>
                            <Button onClick={() => setActiveTabStage(1)} className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-6 rounded-xl uppercase text-sm tracking-widest transition-all">
                                Proceed to Next Step <ArrowRight className="w-4 h-4 ml-2" />
                            </Button>
                        </>
                    ) : (
                        <Button 
                            onClick={handlePayment} disabled={paymentProcessing || isApplicationClosed}
                            className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-6 rounded-xl uppercase text-sm tracking-widest transition-all shadow-md flex items-center justify-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {paymentProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : isApplicationClosed ? "Applications Closed" : <><CreditCard className="w-5 h-5" /> Pay ₦{applicationFeeToPay.toLocaleString()}</>}
                        </Button>
                    )}
                </Card>
            </div>
        );
    }

    if (currentProcessStage === 1) {
        return (
            <div className="space-y-4">
                <ProcessTracker currentStage={currentProcessStage} onStageClick={setActiveTabStage} />
                <Card className="bg-white max-w-2xl mx-auto mt-4 p-12 text-center space-y-8 rounded-[2rem] shadow-xl border border-rose-100">
                    <div className="w-24 h-24 bg-rose-50 rounded-full flex items-center justify-center mx-auto">
                        <CreditCard className="w-10 h-10 text-rose-600" />
                    </div>
                    <div className="space-y-4">
                        <h2 className="text-3xl font-black text-gray-900 uppercase">Processing Fee</h2>
                        <p className="text-gray-500 font-medium text-sm leading-relaxed">
                            You are required to pay a processing fee of ₦{processingFeeToPay.toLocaleString()} to proceed.
                        </p>
                    </div>
                    {application.isProcessingFeePaid ? (
                        <>
                            <Button 
                                disabled
                                className="w-full bg-emerald-600 text-white font-bold py-6 rounded-xl uppercase text-sm tracking-widest flex items-center justify-center gap-3 mb-4"
                            >
                                <CheckCircle2 className="w-5 h-5" /> Fee Paid
                            </Button>
                            <div className="flex gap-4">
                                <Button onClick={() => setActiveTabStage(0)} variant="outline" className="flex-1 border-slate-200 text-slate-600 font-bold py-6 rounded-xl uppercase text-xs tracking-widest transition-all">
                                    <ArrowLeft className="w-4 h-4 mr-2" /> Previous
                                </Button>
                                <Button onClick={() => setActiveTabStage(2)} className="flex-1 bg-slate-900 hover:bg-slate-800 text-white font-bold py-6 rounded-xl uppercase text-xs tracking-widest transition-all">
                                    Next <ArrowRight className="w-4 h-4 ml-2" />
                                </Button>
                            </div>
                        </>
                    ) : (
                        <>
                            <Button 
                                onClick={handleProcessingFee} disabled={isGateLoading}
                                className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-6 rounded-xl uppercase text-sm tracking-widest transition-all shadow-md flex items-center justify-center gap-3 mb-4"
                            >
                                {isGateLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <><CreditCard className="w-5 h-5" /> Pay ₦{processingFeeToPay.toLocaleString()}</>}
                            </Button>
                            <Button onClick={() => setActiveTabStage(0)} variant="outline" className="w-full border-slate-200 text-slate-600 font-bold py-6 rounded-xl uppercase text-xs tracking-widest transition-all">
                                <ArrowLeft className="w-4 h-4 mr-2" /> Previous Step
                            </Button>
                        </>
                    )}
                </Card>
            </div>
        );
    }




    // Programme Selection Step (after both fees paid)
    if (currentProcessStage === 2) {
        const handleSelectProgramme = async (progId: number) => {
            setSavingProgramme(true);
            try {
                const res = await fetch(`/api/applicant/application/${applicationId}/programme`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ programmeId: progId })
                });
                const data = await res.json();
                if (data.success) {
                    setSelectedProgrammeId(progId);
                    toast.success("Programme selected! Proceeding to application form...");
                    setActiveTabStage(3);
                    fetchApplication();
                } else {
                    toast.error(data.error || "Failed to save programme selection");
                }
            } catch {
                toast.error("Failed to save programme selection");
            }
            setSavingProgramme(false);
        };

        return (
            <div className="space-y-4">
                <ProcessTracker currentStage={currentProcessStage} onStageClick={setActiveTabStage} />
                <Card className="bg-white max-w-2xl mx-auto mt-4 p-12 text-center space-y-8 rounded-[2rem] shadow-xl border border-indigo-100">
                <div className="w-24 h-24 bg-indigo-50 rounded-full flex items-center justify-center mx-auto">
                    <GraduationCap className="w-10 h-10 text-indigo-600" />
                </div>
                <div className="space-y-4">
                    <h2 className="text-3xl font-black text-gray-900 uppercase">Select Programme</h2>
                    <p className="text-gray-500 font-medium text-sm leading-relaxed">
                        Choose the programme you wish to apply for.
                    </p>
                </div>
                {templateProgrammes.length > 0 ? (
                    <div className="space-y-3 max-h-64 overflow-y-auto">
                        {templateProgrammes.map((prog: any) => (
                            <div
                                key={prog.id}
                                onClick={() => !savingProgramme && handleSelectProgramme(prog.id)}
                                className="p-4 rounded-2xl border-2 border-slate-100 hover:border-indigo-500 hover:bg-indigo-50 cursor-pointer transition-all text-left flex items-center gap-4"
                            >
                                <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center shrink-0">
                                    <GraduationCap className="w-5 h-5 text-indigo-600" />
                                </div>
                                <div>
                                    <p className="font-bold text-gray-900">{prog.name}</p>
                                    <p className="text-xs text-gray-500">{prog.code || ''} {prog.durationYears ? `(${prog.durationYears} yrs)` : ''}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="p-6 bg-amber-50 rounded-2xl border border-amber-200">
                        <p className="text-amber-800 font-bold text-sm">No programmes have been configured for this admission exercise yet.</p>
                        <p className="text-amber-600 text-xs font-medium mt-1">Please contact the admissions office.</p>
                    </div>
                )}
                {savingProgramme && <Loader2 className="w-6 h-6 animate-spin mx-auto text-indigo-600" />}
                
                <div className="flex gap-4 mt-6">
                    <Button onClick={() => setActiveTabStage(1)} variant="outline" className="flex-1 border-slate-200 text-slate-600 font-bold py-6 rounded-xl uppercase text-xs tracking-widest transition-all">
                        <ArrowLeft className="w-4 h-4 mr-2" /> Previous
                    </Button>
                    {selectedProgrammeId && (
                        <Button onClick={() => setActiveTabStage(3)} className="flex-1 bg-slate-900 hover:bg-slate-800 text-white font-bold py-6 rounded-xl uppercase text-xs tracking-widest transition-all">
                            Next <ArrowRight className="w-4 h-4 ml-2" />
                        </Button>
                    )}
                </div>
            </Card>
            </div>
        );
    }

    const isPastClosingDate = application.template?.endDate ? new Date() > new Date(application.template.endDate) : false;
    const isPermanentlyLocked = application.status === 'admitted' || application.status === 'rejected' || (application.status === 'submitted' && isPastClosingDate);

    if (isPermanentlyLocked) {
        return (
            <Card className="bg-white border border-gray-200 max-w-2xl mx-auto mt-12 p-12 text-center space-y-8 rounded-[2rem] shadow-xl">
                <div className="w-24 h-24 bg-green-50 rounded-full flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-10 h-10 text-green-600" />
                </div>
                <div className="space-y-4">
                    <h2 className="text-3xl font-black text-gray-900 uppercase">Application Completed</h2>
                    <p className="text-gray-500 font-medium uppercase text-sm leading-relaxed">
                        Your application is currently: <span className="text-[#1a5b3a] font-black">{application.status}</span>
                    </p>
                </div>
                <div className="flex gap-4">
                    <Button onClick={() => router.push(`/applicant/application/${applicationId}/slip`)} className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white py-6 rounded-xl uppercase font-bold text-xs tracking-widest shadow-xl">
                        <Printer className="w-4 h-4 mr-2" /> Print Slip
                    </Button>
                    <Button onClick={() => router.push('/applicant')} variant="outline" className="flex-1 bg-white border-gray-300 text-gray-800 hover:bg-gray-50 py-6 rounded-xl uppercase font-bold text-xs tracking-widest">
                        Return to Dashboard
                    </Button>
                </div>
            </Card>
        );
    }

    if (!application.template || !application.template.sections) {
        return (
            <Card className="bg-white border border-gray-200 max-w-2xl mx-auto mt-12 p-12 text-center space-y-8 rounded-[2rem] shadow-xl">
                <AlertCircle className="w-12 h-12 text-rose-500 mx-auto" />
                <h2 className="text-xl font-bold text-gray-900">Application Error</h2>
                <p className="text-gray-500">The application template could not be loaded or is incomplete. Please refresh the page or contact support.</p>
            </Card>
        );
    }

    const isReviewStep = currentStep === application.template.sections.length;
    const currentSection = application.template.sections[currentStep];
    const totalSteps = application.template.sections.length + 1; // including review
    const progress = ((currentStep + 1) / totalSteps) * 100;

    return (
        <div className="max-w-4xl mx-auto space-y-8 pb-12 mt-4">
            <ProcessTracker currentStage={currentProcessStage} onStageClick={setActiveTabStage} />
            <div className="flex justify-between items-end px-4 mt-8">
                <div className="space-y-1">
                    <div className="flex items-center gap-2">
                        <span className="text-xs font-bold uppercase tracking-widest text-[#1a5b3a]">{application.template.level}</span>
                        {application.applicationMode && (
                            <span className={cn(
                                "text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full border",
                                application.applicationMode === 'full_time'
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : application.applicationMode === 'elearning'
                                    ? "bg-cyan-50 text-cyan-700 border-cyan-200"
                                    : "bg-indigo-50 text-indigo-700 border-indigo-200"
                            )}>
                                {application.applicationMode === 'full_time' ? 'Full-Time' : application.applicationMode === 'elearning' ? 'E-Learning' : 'Part-Time'}
                                {application.jambRegNumber ? ` · JAMB: ${application.jambRegNumber}` : ''}
                            </span>
                        )}
                    </div>
                    <h1 className="text-3xl font-black text-gray-900 uppercase tracking-tight">{application.template.name}</h1>
                </div>
                <Button 
                    onClick={handleSaveDraft} disabled={saving} variant="outline"
                    className="bg-white border-gray-300 text-gray-700 hover:bg-gray-50 flex items-center gap-2 rounded-xl"
                >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save Draft
                </Button>
            </div>

            <Card className="border border-gray-200 bg-white overflow-hidden rounded-[2rem] shadow-sm">
                <div className="bg-gray-50 p-4 border-b border-gray-200 overflow-x-auto no-scrollbar">
                    <div className="flex items-center gap-2 min-w-max">
                        {application.template.sections.map((sec: any, idx: number) => (
                            <button
                                key={idx}
                                onClick={() => {
                                    setCurrentStep(idx);
                                    setValidationErrors({});
                                }}
                                className={cn(
                                    "px-4 py-2 rounded-full text-xs font-bold uppercase tracking-wider transition-all cursor-pointer",
                                    currentStep === idx 
                                        ? "bg-[#1a5b3a] text-white shadow-md" 
                                        : "bg-white text-gray-500 border border-gray-200 hover:bg-gray-100"
                                )}
                            >
                                {sec.title}
                            </button>
                        ))}
                        <button
                            onClick={() => {
                                setCurrentStep(application.template.sections.length);
                                setValidationErrors({});
                            }}
                            className={cn(
                                "px-4 py-2 rounded-full text-xs font-bold uppercase tracking-wider transition-all cursor-pointer",
                                isReviewStep 
                                    ? "bg-[#1a5b3a] text-white shadow-md" 
                                    : "bg-white text-gray-500 border border-gray-200 hover:bg-gray-100"
                            )}
                        >
                            Review
                        </button>
                    </div>
                </div>

                <CardContent className="p-8 space-y-8">
                    {!isReviewStep && (
                        <>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                {currentSection?.fields?.map((field: any) => {
                                    // Check conditional logic
                                    if (!evaluateCondition(field)) return null;

                                    const isNameLocked = lockedFields.has(field.label);
                                    const isNinLocked = application?.ninVerificationMode !== 'disabled' && application?.ninAutoFill !== false && verifiedNinData && (
                                        field.systemKey === 'firstName' || field.systemKey === 'lastName' ||
                                        field.systemKey === 'dob' || field.systemKey === 'gender'
                                    );
                                    const isSystemLocked = isNameLocked || isNinLocked;

                                    const displayValue = isNinLocked
                                        ? (field.systemKey === 'firstName' ? verifiedNinData.firstName :
                                           field.systemKey === 'lastName' ? verifiedNinData.lastName :
                                           field.systemKey === 'dob' ? verifiedNinData.dob :
                                           field.systemKey === 'gender' ? verifiedNinData.gender : "")
                                        : (formData[field.label] || "");

                                    if (field.systemKey === 'nin' && application?.ninVerificationMode !== 'disabled') {
                                        const ninIsRequired = application?.ninRequired !== false;
                                        return (
                                            <div key={field.id} className="space-y-4 col-span-1 md:col-span-2 bg-gray-50 p-6 rounded-2xl border border-gray-200">
                                                <div className="flex flex-col md:flex-row gap-4 items-end">
                                                    <div className="flex-1 space-y-2">
                                                        <label className="text-xs font-bold text-gray-700 px-1">
                                                            {field.label} {ninIsRequired ? <span className="text-rose-500">*</span> : <span className="text-gray-400 normal-case">(Optional)</span>}
                                                        </label>
                                                        <input 
                                                            type="text" maxLength={11} disabled={verifiedNinData?.firstName}
                                                            className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 placeholder-gray-400 focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all"
                                                            placeholder="Enter 11-digit NIN" value={ninInput}
                                                            onChange={(e) => setNinInput(e.target.value.replace(/\D/g, ''))}
                                                        />
                                                    </div>
                                                    <Button 
                                                        type="button" disabled={verifyingNin || verifiedNinData?.firstName || ninInput.length !== 11} onClick={handleVerifyNin}
                                                        className="bg-[#1a5b3a] hover:bg-[#134229] text-white font-bold py-6 px-8 rounded-xl disabled:bg-gray-300 disabled:text-gray-500 transition-all"
                                                    >
                                                        {verifyingNin ? <Loader2 className="w-4 h-4 animate-spin" /> : "Verify Identity"}
                                                    </Button>
                                                </div>
                                                {!ninIsRequired && !verifiedNinData?.firstName && (
                                                    <p className="text-[11px] text-gray-500">NIN verification is optional for this form — you may skip this and continue.</p>
                                                )}
                                            </div>
                                        );
                                    }

                                    return (
                                        <div key={field.id} className={cn("space-y-2", field.width === 'half' ? "col-span-1" : "col-span-1 md:col-span-2")}>
                                            <label className="text-xs font-bold text-gray-700 px-1 flex items-center gap-1.5">
                                                {field.label} {field.isRequired && <span className="text-rose-500">*</span>}
                                                {isNameLocked && <Lock className="w-3 h-3 text-gray-400" />}
                                            </label>
                                            {field.helpText && (
                                                <p className="text-[11px] text-gray-500 px-1">{field.helpText}</p>
                                            )}
                                            
                                            {field.type === 'text' || field.type === 'email' || field.type === 'phone' || field.type === 'number' || field.type === 'date' || field.type === 'time' || field.type === 'url' ? (
                                                <>
                                                    <input 
                                                        type={field.type} readOnly={isSystemLocked}
                                                        className={cn(
                                                            "w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all",
                                                            isSystemLocked && "opacity-60 bg-gray-50 cursor-not-allowed",
                                                            validationErrors[field.id] && "border-rose-300 focus:ring-rose-500"
                                                        )}
                                                        placeholder={field.placeholder} required={field.isRequired && !isSystemLocked}
                                                        value={displayValue} onChange={(e) => handleInputChange(field.label, field.type === 'email' ? e.target.value.replace(/[\s\u200B-\u200D\uFEFF]+/g, "") : e.target.value, field.systemKey)}
                                                    />
                                                    <FieldError error={validationErrors[field.id]} />
                                                </>
                                            ) : field.type === 'select' ? (
                                                <>
                                                    <select 
                                                        disabled={isSystemLocked}
                                                        className={cn(
                                                            "w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all",
                                                            isSystemLocked && "opacity-60 bg-gray-50 cursor-not-allowed",
                                                            validationErrors[field.id] && "border-rose-300 focus:ring-rose-500"
                                                        )}
                                                        required={field.isRequired && !isSystemLocked} value={displayValue}
                                                        onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                    >
                                                        <option value="">Select...</option>
                                                        {(field.options || "").split(',').filter(Boolean).map((opt: string) => (
                                                            <option key={opt} value={opt.trim()}>{opt.trim()}</option>
                                                        ))}
                                                    </select>
                                                    <FieldError error={validationErrors[field.id]} />
                                                </>
                                            ) : field.type === 'gender' ? (
                                                <select
                                                    className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all"
                                                    required={field.isRequired}
                                                    value={displayValue || ""}
                                                    onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                >
                                                    <option value="">Select Sex...</option>
                                                    <option value="Male">Male</option>
                                                    <option value="Female">Female</option>
                                                </select>
                                            ) : field.type === 'blood_group' ? (
                                                <select
                                                    className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all"
                                                    required={field.isRequired}
                                                    value={displayValue || ""}
                                                    onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                >
                                                    <option value="">Select Blood Group...</option>
                                                    {(field.options || "A+, A-, B+, B-, AB+, AB-, O+, O-").split(/[,\n]/).map((o: string) => o.trim()).filter(Boolean).map((opt: string) => (
                                                        <option key={opt} value={opt}>{opt}</option>
                                                    ))}
                                                </select>
                                            ) : field.type === 'phenotype' ? (
                                                <select
                                                    className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all"
                                                    required={field.isRequired}
                                                    value={displayValue || ""}
                                                    onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                >
                                                    <option value="">Select Phenotype...</option>
                                                    {(field.options || "AA, AS, AC, SS, SC, CC").split(/[,\n]/).map((o: string) => o.trim()).filter(Boolean).map((opt: string) => (
                                                        <option key={opt} value={opt}>{opt}</option>
                                                    ))}
                                                </select>
                                            ) : field.type === 'nationality' ? (
                                                <select 
                                                    className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all"
                                                    required={field.isRequired} 
                                                    value={displayValue || ""}
                                                    onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                >
                                                    <option value="">Select Nationality...</option>
                                                    {COUNTRY_NAMES.map((country) => (
                                                        <option key={country} value={country}>{country}</option>
                                                    ))}
                                                </select>
                                            ) : field.type === 'state' ? (
                                                <select 
                                                    className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all"
                                                    required={field.isRequired} 
                                                    value={displayValue}
                                                    onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                >
                                                    <option value="">Select State...</option>
                                                    {naija.states().map((state: string) => (
                                                        <option key={state} value={state}>{state}</option>
                                                    ))}
                                                </select>
                                            ) : field.type === 'lga' ? (
                                                <select 
                                                    className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all"
                                                    required={field.isRequired} 
                                                    value={displayValue}
                                                    onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                >
                                                    <option value="">Select LGA...</option>
                                                    {(() => {
                                                        // Find the corresponding state selected by the user
                                                        // We assume the state field is named "State of Origin" or we search for the first state field value
                                                        const stateField = currentSection?.fields?.find((f:any) => f.type === 'state');
                                                        const selectedState = stateField ? formData[stateField.label] : null;
                                                        if (selectedState) {
                                                            try {
                                                                let lgas = naija.lgas(selectedState).lgas;
                                                                if (selectedState === "Benue" && !lgas.includes("Obi")) {
                                                                    lgas = [...lgas, "Obi"].sort();
                                                                }
                                                                return lgas.map((lga: string) => (
                                                                    <option key={lga} value={lga}>{lga}</option>
                                                                ));
                                                            } catch (e) {
                                                                return null;
                                                            }
                                                        }
                                                        return null;
                                                    })()}
                                                </select>
                                            ) : field.type === 'image' ? (
                                                <div className="md:col-span-2">
                                                    {field.options && (
                                                        <div className="bg-white border border-gray-200 rounded-xl p-4">
                                                            <img
                                                                src={viewableAssetUrl(field.options) || field.options}
                                                                alt={field.label}
                                                                className="max-w-full h-auto max-h-64 rounded-lg object-contain mx-auto"
                                                            />
                                                        </div>
                                                    )}
                                                </div>
                                            ) : field.type === 'olevel_result' ? (
                                                <div className="md:col-span-2 space-y-6">
                                                    <div className="bg-white border-2 border-slate-100 rounded-3xl p-6 shadow-sm space-y-4">
                                                        <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide">
                                                            Mode of Study & UTME
                                                        </h3>
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                            <div className="space-y-2">
                                                                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1">
                                                                    Mode of Study *
                                                                </label>
                                                                <select 
                                                                    className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 font-bold text-sm text-gray-900 appearance-none focus:ring-2 focus:ring-[#1a5b3a] outline-none transition-all"
                                                                    value={formData["Mode of Study"] || ""}
                                                                    onChange={async (e) => {
                                                                        const val = e.target.value;
                                                                        handleInputChange("Mode of Study", val);
                                                                        // Sync to DB column so backend JAMB check uses correct mode (fixes Part-time incorrectly requiring JAMB)
                                                                        try {
                                                                            const jambVal = formData["JAMB Registration Number"] || formData["JAMB Score"] ? String(formData["JAMB Registration Number"] || "").trim() : undefined;
                                                                            await fetch("/api/admission/update-jamb", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId, mode: val, jambNumber: jambVal }) });
                                                                        } catch {}
                                                                    }}
                                                                    required={!isSystemLocked}
                                                                    disabled={isSystemLocked}
                                                                >
                                                                    <option value="">Select Mode of Study...</option>
                                                                    <option value="Full-time">Full-time</option>
                                                                    <option value="Part-time">Part-time</option>
                                                                </select>
                                                            </div>
                                                            {formData["Mode of Study"] === "Full-time" && (
                                                                <>
                                                                    <div className="space-y-2">
                                                                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1">
                                                                            JAMB Registration Number (Required for Full-Time)
                                                                        </label>
                                                                        <input 
                                                                            type="text"
                                                                            className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 font-bold text-sm text-gray-900 focus:ring-2 focus:ring-[#1a5b3a] outline-none transition-all"
                                                                            placeholder="e.g. 12345678AB"
                                                                            value={formData["JAMB Registration Number"] || ""}
                                                                            onChange={(e) => handleInputChange("JAMB Registration Number", e.target.value)}
                                                                            disabled={isSystemLocked}
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-2">
                                                                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1">
                                                                            JAMB Score (Required for Full-Time)
                                                                        </label>
                                                                        <input 
                                                                            type="number"
                                                                            className="w-full bg-slate-50 border-none rounded-xl px-4 py-3 font-bold text-sm text-gray-900 focus:ring-2 focus:ring-[#1a5b3a] outline-none transition-all"
                                                                            placeholder="e.g. 250"
                                                                            value={formData["JAMB Score"] || ""}
                                                                            onChange={(e) => handleInputChange("JAMB Score", e.target.value)}
                                                                            disabled={isSystemLocked}
                                                                        />
                                                                    </div>
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <OLevelSubmission 
                                                        value={formData[field.label] || []}
                                                        onChange={(val) => handleInputChange(field.label, val)}
                                                        examBodies={examBodies}
                                                    />
                                                </div>
                                            ) : field.type === 'file' ? (
                                                <div className="col-span-1 md:col-span-1">
                                                    <PhotoCapture 
                                                        value={formData[field.label] || ""}
                                                        onChange={(val) => handleInputChange(field.label, val)}
                                                        label={field.label}
                                                        applicationId={applicationId}
                                                    />
                                                </div>
                                            ) : field.type === 'signature' ? (
                                                <div className="col-span-1 md:col-span-1">
                                                    <SignatureCapture 
                                                        value={formData[field.label] || ""}
                                                        onChange={(val) => handleInputChange(field.label, val)}
                                                        label={field.label}
                                                        applicationId={applicationId}
                                                    />
                                                </div>
                                            ) : field.type === 'textarea' ? (
                                                <>
                                                    <textarea 
                                                        className={cn(
                                                            "w-full bg-white border border-gray-300 rounded-xl px-4 py-3 font-medium text-gray-900 min-h-[100px] focus:ring-2 focus:ring-[#1a5b3a] focus:border-transparent outline-none transition-all",
                                                            validationErrors[field.id] && "border-rose-300 focus:ring-rose-500"
                                                        )}
                                                        placeholder={field.placeholder} required={field.isRequired && !isSystemLocked} readOnly={isSystemLocked}
                                                        value={formData[field.label] || ""} onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                    />
                                                    <FieldError error={validationErrors[field.id]} />
                                                </>
                                            ) : field.type === 'radio' ? (
                                                <div className="space-y-2 mt-2">
                                                    {(field.options || "").split(',').filter(Boolean).map((opt: string) => (
                                                        <label key={opt} className="flex items-center space-x-3 cursor-pointer">
                                                            <input 
                                                                type="radio" 
                                                                name={field.label}
                                                                value={opt.trim()}
                                                                checked={formData[field.label] === opt.trim()}
                                                                onChange={(e) => handleInputChange(field.label, e.target.value)}
                                                                disabled={isSystemLocked}
                                                                required={field.isRequired && !formData[field.label] && !isSystemLocked}
                                                                className="w-5 h-5 text-[#1a5b3a] focus:ring-[#1a5b3a] border-gray-300"
                                                            />
                                                            <span className="text-gray-700">{opt.trim()}</span>
                                                        </label>
                                                    ))}
                                                </div>
                                            ) : field.type === 'checkbox' ? (
                                                <label className="flex items-center space-x-3 cursor-pointer mt-2">
                                                    <input 
                                                        type="checkbox"
                                                        checked={formData[field.label] === true || formData[field.label] === 'true'}
                                                        onChange={(e) => handleInputChange(field.label, e.target.checked)}
                                                        disabled={isSystemLocked}
                                                        required={field.isRequired && !isSystemLocked}
                                                        className="w-5 h-5 text-[#1a5b3a] focus:ring-[#1a5b3a] rounded border-gray-300"
                                                    />
                                                    <span className="text-gray-700">{field.placeholder || "Yes"}</span>
                                                </label>
                                            ) : field.type === 'checkbox_group' ? (
                                                <div className="space-y-2 mt-2">
                                                    {(field.options || "").split(',').filter(Boolean).map((opt: string) => {
                                                        const currentValues = Array.isArray(formData[field.label]) ? formData[field.label] : [];
                                                        const isChecked = currentValues.includes(opt.trim());
                                                        return (
                                                            <label key={opt} className="flex items-center space-x-3 cursor-pointer">
                                                                <input 
                                                                    type="checkbox"
                                                                    value={opt.trim()}
                                                                    checked={isChecked}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value;
                                                                        let newValues = [...currentValues];
                                                                        if (e.target.checked) {
                                                                            newValues.push(val);
                                                                        } else {
                                                                            newValues = newValues.filter(v => v !== val);
                                                                        }
                                                                        handleInputChange(field.label, newValues);
                                                                    }}
                                                                    disabled={isSystemLocked}
                                                                    className="w-5 h-5 text-[#1a5b3a] focus:ring-[#1a5b3a] rounded border-gray-300"
                                                                />
                                                                <span className="text-gray-700">{opt.trim()}</span>
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                            ) : null}
                                        </div>
                                    );
                                })}
                            </div>
                        </>
                    )}

                    {isReviewStep && (
                        <div className="space-y-6">
                            <div className="bg-blue-50 border border-blue-100 p-6 rounded-2xl mb-6">
                                <div className="flex items-center gap-3 text-blue-700 mb-4">
                                    <CheckCircle2 className="w-6 h-6" />
                                    <h4 className="font-black text-lg">Review Your Application</h4>
                                </div>
                                <p className="text-sm text-blue-600">Please review all your information before submitting. Click on any section to make changes.</p>
                            </div>

                            {application.template.sections.map((section: any, sectionIndex: number) => (
                                <div key={section.id} className="bg-[#f8fbf9] border border-green-100 p-6 rounded-2xl mb-4">
                                    <div className="flex items-center justify-between mb-4">
                                        <div className="flex items-center gap-3 text-[#1a5b3a]">
                                            <div className="w-8 h-8 bg-[#1a5b3a] text-white rounded-full flex items-center justify-center text-sm font-black">
                                                {sectionIndex + 1}
                                            </div>
                                            <h4 className="font-black text-lg">{section.title}</h4>
                                        </div>
                                        <Button 
                                            type="button"
                                            onClick={() => setCurrentStep(sectionIndex)}
                                            variant="ghost" 
                                            className="text-[#1a5b3a] hover:bg-green-50 text-xs font-bold uppercase"
                                        >
                                            Edit
                                        </Button>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                                        {section.fields.map((field: any) => {
                                            // Skip conditional fields that shouldn't show
                                            if (!evaluateCondition(field)) return null;
                                            
                                            const value = formData[field.label];
                                            const displayValue = Array.isArray(value) ? value.join(', ') 
                                                : field.type === 'checkbox' ? (value ? 'Yes' : 'No')
                                                : field.type === 'olevel_result' ? null
                                                : field.type === 'file' ? (value ? 'Uploaded' : 'Not uploaded')
                                                : field.type === 'signature' ? null
                                                : value || 'N/A';

                                            if (field.type === 'olevel_result') {
                                                if (Array.isArray(value) && value.length > 0) {
                                                    return (
                                                        <div key={field.id} className="md:col-span-2 space-y-3">
                                                            <span className="text-xs font-bold text-gray-500 uppercase">{field.label}</span>
                                                            {value.map((sitting: any, sIdx: number) => (
                                                                <div key={sIdx} className="bg-gray-50 rounded-xl p-4 space-y-2">
                                                                    <div className="flex items-center gap-3 text-xs font-bold text-gray-600">
                                                                        <span className="bg-indigo-600 text-white w-6 h-6 rounded-lg flex items-center justify-center text-[10px]">{sIdx + 1}</span>
                                                                        <span>{sitting.examBodyId ? examBodies.find((b: any) => b.id.toString() === sitting.examBodyId.toString())?.name || 'N/A' : 'N/A'}</span>
                                                                        <span>|</span>
                                                                        <span>{sitting.examYear || 'N/A'}</span>
                                                                        <span>|</span>
                                                                        <span>Reg: {sitting.examNumber || 'N/A'}</span>
                                                                    </div>
                                                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1">
                                                                        {(sitting.subjects || []).filter((s: any) => s.subjectName).map((sub: any, subIdx: number) => (
                                                                            <div key={subIdx} className="flex items-center gap-2 text-[11px]">
                                                                                <span className="font-semibold text-gray-700">{sub.subjectName}</span>
                                                                                <span className="font-black text-indigo-600">{sub.grade}</span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    );
                                                }
                                                return (
                                                    <div key={field.id} className="md:col-span-2 flex flex-col">
                                                        <span className="text-xs font-bold text-gray-500 uppercase">{field.label}</span>
                                                        <span className="text-gray-400 italic text-sm">Not submitted</span>
                                                    </div>
                                                );
                                            }

                                            if (field.type === 'image') {
                                                return null;
                                            }

                                            if (field.type === 'signature') {
                                                return (
                                                    <div key={field.id} className="flex flex-col">
                                                        <span className="text-xs font-bold text-gray-500 uppercase">{field.label}</span>
                                                        {value ? <img src={viewableAssetUrl(value) || value} alt="Signature" className="h-12 object-contain mt-2 border rounded-xl bg-white p-1" /> : <span className="text-gray-400 italic text-sm">Not uploaded</span>}
                                                    </div>
                                                );
                                            }
                                            
                                            return (
                                                <div key={field.id} className={field.type === 'olevel_result' ? "" : "flex flex-col"}>
                                                    {field.type === 'olevel_result' ? null : (
                                                        <>
                                                            <span className="text-xs font-bold text-gray-500 uppercase">{field.label}</span>
                                                            <span className="text-gray-800 font-medium">{displayValue}</span>
                                                        </>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}

                            <div className="mt-8 pt-8 border-t border-gray-200">
                                <label className="flex items-start gap-3 cursor-pointer group">
                                    <div className="relative flex items-center justify-center mt-1">
                                        <input 
                                            type="checkbox" 
                                            className="peer sr-only"
                                            checked={confirmed}
                                            onChange={(e) => setConfirmed(e.target.checked)}
                                        />
                                        <div className="w-5 h-5 rounded border-2 border-gray-300 peer-checked:bg-[#1a5b3a] peer-checked:border-[#1a5b3a] transition-colors"></div>
                                        <CheckSquare className="w-3.5 h-3.5 text-white absolute opacity-0 peer-checked:opacity-100 transition-opacity" />
                                    </div>
                                    <span className="text-sm font-medium text-gray-700 group-hover:text-gray-900 transition-colors">
                                        I confirm that all the information provided above is correct and accurate.
                                    </span>
                                </label>
                            </div>
                        </div>
                    )}

                    <div className="flex gap-4 pt-8 mt-8 border-t border-gray-100">
                        {currentStep > 0 && (
                            <Button onClick={prevStep} variant="ghost" className="flex-1 py-6 bg-white text-gray-600 hover:text-gray-900 hover:bg-gray-50 uppercase font-bold text-xs tracking-widest border border-gray-200 rounded-xl transition-all">
                                <ArrowLeft className="w-4 h-4 mr-2" /> Previous
                            </Button>
                        )}
                        
                        {!isReviewStep && (
                            <Button 
                                onClick={handleSaveDraft} disabled={saving} variant="outline"
                                className="flex-1 py-6 bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100 uppercase font-bold text-xs tracking-widest rounded-xl transition-all"
                            >
                                {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />} Save Draft
                            </Button>
                        )}
                        
                        {!isReviewStep ? (
                            <Button 
                                onClick={nextStep} disabled={submitting}
                                className="flex-[2] py-6 bg-[#1a5b3a] hover:bg-[#134229] text-white uppercase font-bold text-xs tracking-widest rounded-xl transition-all"
                            >
                                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : "Next"} 
                                {!submitting && <ArrowRight className="w-4 h-4 ml-2" />}
                            </Button>
                        ) : (
                            <Button 
                                onClick={handleSubmitFinal} disabled={submitting || !confirmed || paymentProcessing || isGateLoading || !!eligibilityError}
                                className="flex-[2] py-6 bg-[#1a5b3a] hover:bg-[#134229] text-white uppercase font-bold text-xs tracking-widest rounded-xl transition-all shadow-md disabled:opacity-50"
                            >
                                {submitting || paymentProcessing || isGateLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
                                COMPLETE REGISTRATION
                            </Button>
                        )}
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
