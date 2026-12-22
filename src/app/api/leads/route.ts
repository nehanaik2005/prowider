import { NextRequest, NextResponse } from "next/server";
import { leadSubmissionSchema } from "@/lib/validation";
import {
  DuplicateLeadError,
  ServiceNotFoundError,
  submitAndDistributeLead,
} from "@/lib/distribution";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = leadSubmissionSchema.safeParse(body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] ? String(issue.path[0]) : "form";
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return NextResponse.json(
      { error: "Please fix the highlighted form errors.", fieldErrors },
      { status: 400 }
    );
  }

  try {
    const result = await submitAndDistributeLead(parsed.data);

    const message =
      result.status === "ALLOCATED"
        ? `Your request for ${result.service.name} has been received and assigned to 3 service providers.`
        : `Your request for ${result.service.name} has been received and placed in pending allocation.`;

    return NextResponse.json(
      {
        message,
        lead: {
          id: result.leadId,
          status: result.status,
          serviceName: result.service.name,
          assignedCount: result.assignedProviders.length,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof DuplicateLeadError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ServiceNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("POST /api/leads error:", err);
    return NextResponse.json(
      { error: "We could not submit your request right now. Please try again." },
      { status: 500 }
    );
  }
}
