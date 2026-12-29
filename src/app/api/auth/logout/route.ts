import { jsonNoStore } from "@/lib/api-response";
import { getSessionCookieOptions } from "@/lib/auth";
import { validateSameOrigin } from "@/lib/validation";

export async function POST(request: Request) {
  if (!validateSameOrigin(request)) {
    return jsonNoStore(
      {
        success: false,
        error: "forbidden_origin",
        message: "Cross-origin sign-out rejected.",
      },
      { status: 403 }
    );
  }

  const cookieOpts = getSessionCookieOptions(0);
  const response = jsonNoStore({ success: true });
  response.cookies.set(cookieOpts.name, "", {
    httpOnly: cookieOpts.httpOnly,
    sameSite: cookieOpts.sameSite,
    secure: cookieOpts.secure,
    path: cookieOpts.path,
    maxAge: 0,
  });
  return response;
}
