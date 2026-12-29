import { connection } from "next/server";
import { jsonNoStore } from "@/lib/api-response";
import { getServerSession } from "@/lib/session";

export async function GET() {
  await connection();
  const session = await getServerSession();
  if (!session) {
    return jsonNoStore({ authenticated: false });
  }
  return jsonNoStore({
    authenticated: true,
    expiresAt: session.exp,
  });
}
