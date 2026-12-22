"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Loader2, Send } from "lucide-react";

interface ServiceOption {
  id: string;
  code: string;
  name: string;
  description: string;
}

interface RequestServiceFormProps {
  services: ServiceOption[];
}

interface FormState {
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId: string;
  description: string;
}

const INITIAL_FORM: FormState = {
  customerName: "",
  mobileNumber: "",
  city: "",
  serviceId: "", // Explicitly NOT preselected per assignment requirement
  description: "",
};

export function RequestServiceForm({ services }: RequestServiceFormProps) {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    message: string;
    status: string;
    serviceName: string;
    assignedCount: number;
  } | null>(null);

  function updateField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  function validateClient(): boolean {
    const errors: Record<string, string> = {};
    if (form.customerName.trim().length < 2) {
      errors.customerName = "Customer name must be at least 2 characters.";
    }
    const digits = form.mobileNumber.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) {
      errors.mobileNumber = "Enter a valid mobile number (10 to 15 digits).";
    }
    if (form.city.trim().length < 2) {
      errors.city = "City must be at least 2 characters.";
    }
    if (!form.serviceId) {
      errors.serviceId = "Please select a service.";
    }
    if (form.description.trim().length < 10) {
      errors.description = "Please provide at least 10 characters describing your requirement.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setGlobalError(null);
    setSuccess(null);

    if (!validateClient()) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json();

      if (!res.ok) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        setGlobalError(json.error ?? "Unable to submit your request.");
        return;
      }

      setSuccess({
        message: json.message,
        status: json.lead.status,
        serviceName: json.lead.serviceName,
        assignedCount: json.lead.assignedCount,
      });
      setForm(INITIAL_FORM);
      setFieldErrors({});
    } catch {
      setGlobalError("Network error while submitting your request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-8">
      {success && (
        <div
          className={`mb-6 rounded-xl border p-4 flex items-start gap-3 ${
            success.status === "ALLOCATED"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          {success.status === "ALLOCATED" ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />
          ) : (
            <Clock className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
          )}
          <div className="text-sm">
            <div className="font-semibold">
              {success.status === "ALLOCATED"
                ? "Request Submitted & Assigned"
                : "Request Submitted (Pending Allocation)"}
            </div>
            <p className="mt-1 opacity-90">{success.message}</p>
          </div>
        </div>
      )}

      {globalError && (
        <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3 text-rose-800 text-sm">
          <AlertCircle className="h-5 w-5 text-rose-600 mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold">Submission Failed</div>
            <p className="mt-0.5">{globalError}</p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label htmlFor="customerName" className="block text-sm font-medium text-slate-700 mb-1.5">
              Customer Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="customerName"
              type="text"
              value={form.customerName}
              onChange={(e) => updateField("customerName", e.target.value)}
              placeholder="e.g. Aarav Sharma"
              className={`w-full rounded-lg border px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                fieldErrors.customerName
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/20"
                  : "border-slate-300 focus:border-brand-500 focus:ring-brand-500/20"
              }`}
            />
            {fieldErrors.customerName && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors.customerName}</p>
            )}
          </div>

          <div>
            <label htmlFor="mobileNumber" className="block text-sm font-medium text-slate-700 mb-1.5">
              Mobile Number <span className="text-rose-500">*</span>
            </label>
            <input
              id="mobileNumber"
              type="tel"
              value={form.mobileNumber}
              onChange={(e) => updateField("mobileNumber", e.target.value)}
              placeholder="e.g. 9876543210"
              className={`w-full rounded-lg border px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                fieldErrors.mobileNumber
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/20"
                  : "border-slate-300 focus:border-brand-500 focus:ring-brand-500/20"
              }`}
            />
            {fieldErrors.mobileNumber && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors.mobileNumber}</p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label htmlFor="city" className="block text-sm font-medium text-slate-700 mb-1.5">
              City <span className="text-rose-500">*</span>
            </label>
            <input
              id="city"
              type="text"
              value={form.city}
              onChange={(e) => updateField("city", e.target.value)}
              placeholder="e.g. Mumbai"
              className={`w-full rounded-lg border px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                fieldErrors.city
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/20"
                  : "border-slate-300 focus:border-brand-500 focus:ring-brand-500/20"
              }`}
            />
            {fieldErrors.city && <p className="mt-1 text-xs text-rose-600">{fieldErrors.city}</p>}
          </div>

          <div>
            <label htmlFor="serviceId" className="block text-sm font-medium text-slate-700 mb-1.5">
              Service Type <span className="text-rose-500">*</span>
            </label>
            <select
              id="serviceId"
              value={form.serviceId}
              onChange={(e) => updateField("serviceId", e.target.value)}
              className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 ${
                !form.serviceId ? "text-slate-400" : "text-slate-900"
              } ${
                fieldErrors.serviceId
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/20"
                  : "border-slate-300 focus:border-brand-500 focus:ring-brand-500/20"
              }`}
            >
              <option value="" disabled>
                Select a service...
              </option>
              {services.map((svc) => (
                <option key={svc.id} value={svc.id} className="text-slate-900">
                  {svc.name}
                </option>
              ))}
            </select>
            {fieldErrors.serviceId && (
              <p className="mt-1 text-xs text-rose-600">{fieldErrors.serviceId}</p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="description" className="block text-sm font-medium text-slate-700 mb-1.5">
            Description <span className="text-rose-500">*</span>
          </label>
          <textarea
            id="description"
            rows={4}
            value={form.description}
            onChange={(e) => updateField("description", e.target.value)}
            placeholder="Describe what you need help with, preferred timeline, and any important details..."
            className={`w-full rounded-lg border px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
              fieldErrors.description
                ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/20"
                : "border-slate-300 focus:border-brand-500 focus:ring-brand-500/20"
            }`}
          />
          {fieldErrors.description && (
            <p className="mt-1 text-xs text-rose-600">{fieldErrors.description}</p>
          )}
        </div>

        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-xs text-slate-500">
            Note: The same mobile number cannot submit the same service twice, though it may
            request different services.
          </p>
          <button
            type="submit"
            disabled={submitting || services.length === 0}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 transition-colors disabled:opacity-60 shrink-0"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Submitting...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Submit Request
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
