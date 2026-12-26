import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/**
 * Verifies a cron endpoint request against CRON_SECRET (or NEXTAUTH_SECRET fallback).
 *
 * Fails closed when no secret is configured so an unset secret never matches
 * "Bearer undefined", and compares the Authorization header in constant time.
 */
export function verifyCronRequest(request: Request): NextResponse | null {
  const cronSecret =
    process.env.CRON_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();

  if (!cronSecret) {
    return NextResponse.json(
      { success: false, error: "Cron authentication is not configured" },
      { status: 500 }
    );
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  const expected = `Bearer ${cronSecret}`;
  if (
    Buffer.byteLength(authHeader, "utf8") !==
    Buffer.byteLength(expected, "utf8")
  ) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  const actualBuf = Buffer.from(authHeader, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (!timingSafeEqual(actualBuf, expectedBuf)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  return null;
}
