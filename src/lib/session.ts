import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  SessionPayload,
  verifySessionToken,
} from "./auth";
import { getSessionSecret } from "./env";

export async function getServerSession(): Promise<SessionPayload | null> {
  const secret = getSessionSecret();
  if (!secret) return null;
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token, secret);
}

export async function requirePageSession(): Promise<SessionPayload> {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

export async function requireApiSession(): Promise<
  | { ok: true; session: SessionPayload }
  | { ok: false; response: NextResponse }
> {
  const secret = getSessionSecret();
  if (!secret || secret.length < 16) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: "server_misconfigured",
          message:
            "Server session configuration is missing or invalid. Configure SESSION_SECRET (>= 16 chars).",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  const session = await getServerSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: "unauthorized",
          message: "Authentication required. Please sign in to MyWave.",
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  return { ok: true, session };
}
