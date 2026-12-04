import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/apiAuth";
import { clientNetwork } from "@/lib/clientNetwork";
import { getDb } from "@/lib/db";
import { getAllLinks } from "@/lib/repositories/links";
import { linkUrls } from "@/lib/resolveLink";
import { healthStream } from "./handler";

/**
 * The dashboard's status feed. It checks the caller's own saved links, so it
 * probes nothing a caller names, and it streams, so each status shows as soon
 * as it is known.
 */
export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const urls = [
    ...new Set(getAllLinks(getDb(), user.userId).flatMap(linkUrls)),
  ];

  return new Response(healthStream(clientNetwork(request.headers), urls), {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
