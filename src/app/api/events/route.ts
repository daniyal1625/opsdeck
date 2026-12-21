import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth";
import { createEventStream } from "@/lib/events";
import { withApi } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (request: NextRequest) => {
  const { user } = await requireAuth(request);
  const stream = createEventStream({
    actor: { id: user.id, role: user.role },
    signal: request.signal,
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});
