import { NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const sinceParam = Number(req.nextUrl.searchParams.get("sinceId") ?? "0");
  let lastSeenId = Number.isFinite(sinceParam) && sinceParam > 0 ? Math.floor(sinceParam) : 0;

  if (lastSeenId === 0) {
    const latest = await prisma.realtimeEvent.findFirst({
      orderBy: { id: "desc" },
      select: { id: true },
    });
    lastSeenId = latest?.id ?? 0;
  }

  const encoder = new TextEncoder();
  let closed = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      sendEvent("connected", { lastEventId: lastSeenId, ts: new Date().toISOString() });

      const poll = async () => {
        if (closed) return;
        try {
          const newEvents = await prisma.realtimeEvent.findMany({
            where: { id: { gt: lastSeenId } },
            orderBy: { id: "asc" },
            take: 25,
          });
          if (newEvents.length > 0) {
            lastSeenId = newEvents[newEvents.length - 1].id;
            sendEvent("update", {
              latestEventId: lastSeenId,
              events: newEvents.map((e) => ({
                id: e.id,
                type: e.type,
                summary: e.summary,
                createdAt: e.createdAt.toISOString(),
              })),
            });
          }
        } catch {
          // Ignore transient polling error; next tick retries cleanly.
        }
      };

      // Poll DB every 1.5s for low-latency SSE across multi-instance / serverless setups
      timer = setInterval(poll, 1500);
      heartbeatTimer = setInterval(() => {
        sendEvent("heartbeat", { ts: new Date().toISOString() });
      }, 15000);

      req.signal.addEventListener("abort", () => {
        closed = true;
        if (timer) clearInterval(timer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      closed = true;
      if (timer) clearInterval(timer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
