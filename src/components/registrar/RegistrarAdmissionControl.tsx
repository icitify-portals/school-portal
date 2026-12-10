"use client";

import React, { useState, useTransition } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Lock,
  Unlock,
  Clock,
  Edit3,
  Save,
  X,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Coins,
  Calendar,
} from "lucide-react";
import { toast } from "sonner";
import {
  setAdmissionPortalClosureAction,
  toggleAdmissionTemplateStatusAction,
  reviewAdmissionTemplateFeesAction,
  type AdmissionPortalStatus,
} from "@/actions/registrar-admission";
import type { AdmissionFeeComputation } from "@/lib/admission-window";

export interface RegistrarTemplateSummary {
  id: number;
  name: string;
  slug: string;
  level: string;
  isActive: boolean;
  feeStructureId: number | null;
  applicationFee: number;
  feeStructureTotal: number;
  lateFee: number;
  processingFee: number;
  startDate: string | null;
  endDate: string | null;
  lateEndDate: string | null;
  applicationCount: number;
  window: AdmissionFeeComputation;
}

interface RegistrarAdmissionControlProps {
  initialPortalStatus: AdmissionPortalStatus;
  initialTemplates: RegistrarTemplateSummary[];
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function formatDateShort(iso: string | null): string {
  if (!iso) return "Not set";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Not set";
  return d.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function RegistrarAdmissionControl({
  initialPortalStatus,
  initialTemplates,
}: RegistrarAdmissionControlProps) {
  const [portalStatus, setPortalStatus] = useState<AdmissionPortalStatus>(initialPortalStatus);
  const [closedMessage, setClosedMessage] = useState<string>(initialPortalStatus.closedMessage);
  const [templates, setTemplates] = useState<RegistrarTemplateSummary[]>(initialTemplates);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({
    applicationFee: "",
    lateFee: "",
    endDate: "",
    lateEndDate: "",
  });
  const [isPending, startTransition] = useTransition();
  const [busyTemplateId, setBusyTemplateId] = useState<number | null>(null);

  const handlePortalToggle = (nextClosed: boolean) => {
    const confirmText = nextClosed
      ? "Close the entire admission application portal now? New applicants will not be able to register, start, pay for, or submit applications until you reopen it."
      : "Reopen the admission application portal? Active programmes within their open/late dates will immediately accept applications again.";

    if (!window.confirm(confirmText)) return;

    startTransition(async () => {
      const res = await setAdmissionPortalClosureAction(nextClosed, closedMessage);
      if (res.success) {
        setPortalStatus({
          isClosed: Boolean(res.isClosed),
          closedMessage: res.closedMessage || closedMessage,
        });
        toast.success(
          nextClosed
            ? "Admission application portal is now CLOSED."
            : "Admission application portal has been REOPENED."
        );
        window.location.reload();
      } else {
        toast.error(res.error || "Failed to update admission portal status.");
      }
    });
  };

  const handleSaveClosureMessage = () => {
    startTransition(async () => {
      const res = await setAdmissionPortalClosureAction(portalStatus.isClosed, closedMessage);
      if (res.success) {
        setPortalStatus({
          isClosed: Boolean(res.isClosed),
          closedMessage: res.closedMessage || closedMessage,
        });
        toast.success("Closure notice updated.");
      } else {
        toast.error(res.error || "Failed to update notice.");
      }
    });
  };

  const handleTemplateToggle = (tpl: RegistrarTemplateSummary) => {
    const nextActive = !tpl.isActive;
    setBusyTemplateId(tpl.id);
    startTransition(async () => {
      const res = await toggleAdmissionTemplateStatusAction(tpl.id, nextActive);
      setBusyTemplateId(null);
      if (res.success) {
        setTemplates((prev) =>
          prev.map((t) => (t.id === tpl.id ? { ...t, isActive: nextActive } : t))
        );
        toast.success(
          nextActive
            ? `${tpl.name} reopened for applications.`
            : `${tpl.name} closed for applications.`
        );
        window.location.reload();
      } else {
        toast.error(res.error || "Failed to update programme status.");
      }
    });
  };

  const openEditor = (tpl: RegistrarTemplateSummary) => {
    const currentBase = tpl.applicationFee > 0 ? tpl.applicationFee : tpl.feeStructureTotal;
    setEditingId(tpl.id);
    setEditForm({
      applicationFee: String(currentBase),
      lateFee: String(tpl.lateFee || 0),
      endDate: toDateInputValue(tpl.endDate),
      lateEndDate: toDateInputValue(tpl.lateEndDate),
    });
  };

  const handleSaveFees = (tpl: RegistrarTemplateSummary) => {
    const appFee = Number.parseFloat(editForm.applicationFee);
    const lateFee = Number.parseFloat(editForm.lateFee || "0");

    if (!Number.isFinite(appFee) || appFee < 0) {
      toast.error("Enter a valid application form fee.");
      return;
    }
    if (!Number.isFinite(lateFee) || lateFee < 0) {
      toast.error("Enter a valid late application fee.");
      return;
    }
    if (!editForm.endDate) {
      toast.error("Please set a regular closing date.");
      return;
    }

    setBusyTemplateId(tpl.id);
    startTransition(async () => {
      const res = await reviewAdmissionTemplateFeesAction({
        templateId: tpl.id,
        applicationFee: appFee,
        lateFee,
        endDate: editForm.endDate,
        lateEndDate: editForm.lateEndDate || null,
      });
      setBusyTemplateId(null);
      if (res.success) {
        toast.success(`Updated fees & deadlines for ${tpl.name}.`);
        setEditingId(null);
        window.location.reload();
      } else {
        toast.error(res.error || "Failed to save fee review.");
      }
    });
  };

  const previewBase = Number.parseFloat(editForm.applicationFee) || 0;
  const previewLate = Number.parseFloat(editForm.lateFee) || 0;

  return (
    <Card className="border-none shadow-xl rounded-[2rem] bg-white overflow-hidden">
      <CardHeader
        className={`border-b p-6 ${
          portalStatus.isClosed
            ? "bg-rose-50/80 border-rose-100"
            : "bg-emerald-50/60 border-emerald-100"
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-3 flex-wrap">
              <CardTitle className="text-xl font-bold text-slate-900">
                Admission Application Control &amp; Fee Review
              </CardTitle>
              {portalStatus.isClosed ? (
                <Badge className="bg-rose-600 text-white hover:bg-rose-600 gap-1 px-3 py-1">
                  <Lock className="w-3.5 h-3.5" />
                  PORTAL CLOSED
                </Badge>
              ) : (
                <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 gap-1 px-3 py-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  APPLICATIONS OPEN
                </Badge>
              )}
            </div>
            <p className="text-sm text-slate-600">
              Close or reopen the admission application process, review application form fees, and configure late application fees &amp; deadlines.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {portalStatus.isClosed ? (
              <Button
                onClick={() => handlePortalToggle(false)}
                disabled={isPending}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl px-5 py-5 gap-2"
              >
                {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                Reopen Admission Applications
              </Button>
            ) : (
              <Button
                onClick={() => handlePortalToggle(true)}
                disabled={isPending}
                className="bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl px-5 py-5 gap-2"
              >
                {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                Close Admission Applications
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-6 space-y-6">
        {/* Public Closure Notice */}
        <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 space-y-2">
          <Label htmlFor="registrar-closure-msg" className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Public Closure Notice (shown to applicants when admission is closed)
          </Label>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              id="registrar-closure-msg"
              value={closedMessage}
              onChange={(e) => setClosedMessage(e.target.value)}
              placeholder="e.g., 2026/2027 Admission applications are now closed by the Office of the Registrar."
              className="bg-white"
            />
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={handleSaveClosureMessage}
              className="shrink-0 font-semibold"
            >
              Save Notice
            </Button>
          </div>
        </div>

        {/* Programme Forms & Fee Review List */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-700">
              Admission Forms, Application Fees &amp; Late Fees ({templates.length})
            </h3>
          </div>

          {templates.length === 0 ? (
            <div className="text-center py-8 text-sm text-slate-500 border border-dashed border-slate-200 rounded-2xl">
              No admission form templates configured yet.
            </div>
          ) : (
            <div className="space-y-3">
              {templates.map((tpl) => {
                const isEditing = editingId === tpl.id;
                const isBusy = busyTemplateId === tpl.id && isPending;
                const phase = tpl.window.phase;

                return (
                  <div
                    key={tpl.id}
                    className="border border-slate-200 rounded-2xl p-4 bg-white hover:border-slate-300 transition-colors space-y-4"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 text-base">{tpl.name}</span>
                          <Badge variant="outline" className="uppercase text-[10px]">
                            {tpl.level}
                          </Badge>
                          {phase === "regular" && (
                            <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100">
                              Open (Regular)
                            </Badge>
                          )}
                          {phase === "late" && (
                            <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 gap-1">
                              <Clock className="w-3 h-3" />
                              Late Window Active
                            </Badge>
                          )}
                          {phase === "not_started" && (
                            <Badge className="bg-blue-100 text-blue-700 hover:bg-blue-100">
                              Scheduled
                            </Badge>
                          )}
                          {phase === "closed" && (
                            <Badge className="bg-rose-100 text-rose-700 hover:bg-rose-100">
                              Closed
                            </Badge>
                          )}
                          <span className="text-xs text-slate-500">
                            {tpl.applicationCount.toLocaleString()} applications
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Coins className="w-3.5 h-3.5 text-indigo-500" />
                            Form Fee:{" "}
                            <strong className="text-slate-900">
                              ₦{tpl.window.baseFee.toLocaleString()}
                            </strong>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                            Late Fee:{" "}
                            <strong className="text-amber-700">
                              ₦{tpl.lateFee.toLocaleString()}
                            </strong>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            Current Payable:{" "}
                            <strong className="text-emerald-700">
                              ₦{tpl.window.effectiveFee.toLocaleString()}
                            </strong>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            Closes: <strong>{formatDateShort(tpl.endDate)}</strong>
                            {tpl.lateEndDate && (
                              <>
                                {" "}
                                | Late Closes:{" "}
                                <strong className="text-amber-700">
                                  {formatDateShort(tpl.lateEndDate)}
                                </strong>
                              </>
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => (isEditing ? setEditingId(null) : openEditor(tpl))}
                          className="gap-1.5 font-semibold"
                        >
                          {isEditing ? (
                            <>
                              <X className="w-3.5 h-3.5" /> Cancel
                            </>
                          ) : (
                            <>
                              <Edit3 className="w-3.5 h-3.5" /> Review Fees &amp; Dates
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleTemplateToggle(tpl)}
                          className={`gap-1.5 font-semibold ${
                            tpl.isActive
                              ? "bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200"
                              : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : tpl.isActive ? (
                            <>
                              <Lock className="w-3.5 h-3.5" /> Close Form
                            </>
                          ) : (
                            <>
                              <Unlock className="w-3.5 h-3.5" /> Reopen Form
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="pt-4 border-t border-slate-100 bg-slate-50/70 -mx-4 -mb-4 px-4 pb-4 rounded-b-2xl space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                          <div className="space-y-1.5">
                            <Label className="text-xs font-bold text-slate-700">
                              Application Form Fee (₦)
                            </Label>
                            <Input
                              type="number"
                              min="0"
                              step="100"
                              value={editForm.applicationFee}
                              onChange={(e) =>
                                setEditForm((f) => ({ ...f, applicationFee: e.target.value }))
                              }
                              className="bg-white font-semibold"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-xs font-bold text-slate-700">
                              Late Application Fee (₦)
                            </Label>
                            <Input
                              type="number"
                              min="0"
                              step="100"
                              value={editForm.lateFee}
                              onChange={(e) =>
                                setEditForm((f) => ({ ...f, lateFee: e.target.value }))
                              }
                              className="bg-white font-semibold"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-xs font-bold text-slate-700">
                              Regular Closing Date
                            </Label>
                            <Input
                              type="date"
                              value={editForm.endDate}
                              onChange={(e) =>
                                setEditForm((f) => ({ ...f, endDate: e.target.value }))
                              }
                              className="bg-white"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-xs font-bold text-slate-700">
                              Late Application Closing Date
                            </Label>
                            <Input
                              type="date"
                              value={editForm.lateEndDate}
                              onChange={(e) =>
                                setEditForm((f) => ({ ...f, lateEndDate: e.target.value }))
                              }
                              className="bg-white"
                            />
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                          <div className="text-xs text-slate-600 space-x-3">
                            <span>
                              Regular Total:{" "}
                              <strong className="text-slate-900">
                                ₦{previewBase.toLocaleString()}
                              </strong>
                            </span>
                            <span>•</span>
                            <span>
                              Late Window Total (Form + Late Fee):{" "}
                              <strong className="text-amber-700">
                                ₦{(previewBase + previewLate).toLocaleString()}
                              </strong>
                            </span>
                          </div>

                          <Button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSaveFees(tpl)}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold gap-1.5"
                          >
                            {isBusy ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Save className="w-4 h-4" />
                            )}
                            Save Fee Review
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
