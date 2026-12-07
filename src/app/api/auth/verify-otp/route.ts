import { NextRequest, NextResponse } from "next/server";
import { verifyOTPCode, OTPType } from "@/lib/otp";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { createSession } from "@/lib/auth";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const VALID_OTP_TYPES = new Set<OTPType>(["signup_verification", "first_login_mfa"]);

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request payload." }, { status: 400 });
  }

  const cleanEmail = String(body?.email || "").trim().toLowerCase();
  const code = String(body?.code || "").trim();
  const type = String(body?.type || "").trim() as OTPType;

  if (!cleanEmail || !/^\d{6}$/.test(code) || !VALID_OTP_TYPES.has(type)) {
    return NextResponse.json({ success: false, error: "Valid email, 6-digit code, and type are required." }, { status: 400 });
  }

  const ip = getClientIp(req);
  const ipLimit = checkRateLimit(`verify-otp:ip:${ip}`, 15, 15 * 60 * 1000);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSec);

  const emailLimit = checkRateLimit(`verify-otp:email:${cleanEmail}`, 10, 15 * 60 * 1000);
  if (!emailLimit.allowed) return rateLimitResponse(emailLimit.retryAfterSec);

  try {
    const verifyResult = await verifyOTPCode(cleanEmail, code, type);

    if (!verifyResult.success) {
      return NextResponse.json({ success: false, error: verifyResult.error }, { status: 400 });
    }

    const updatedUsers = await db
      .update(users)
      .set({
        emailVerified: true,
        firstLoginCompleted: true,
      })
      .where(eq(users.email, cleanEmail))
      .returning();

    if (updatedUsers.length === 0) {
      return NextResponse.json({ success: false, error: "User account not found." }, { status: 404 });
    }

    const user = updatedUsers[0];

    if (!user.approved) {
      return NextResponse.json({
        success: true,
        pendingApproval: true,
        message: "Email verified successfully! Your account is now pending administrator approval. Please wait for an administrator to activate your account.",
        user: { id: user.id, email: user.email, name: user.name, role: user.role, approved: false },
      });
    }

    await createSession({ id: user.id, email: user.email, name: user.name, role: user.role });

    return NextResponse.json({
      success: true,
      pendingApproval: false,
      message: "Verification successful! You are now logged in.",
      user: { id: user.id, email: user.email, name: user.name, role: user.role, approved: true },
    });
  } catch (error) {
    console.error("Verify OTP error:", error);
    return NextResponse.json({ success: false, error: "Failed to verify security code. Please try again." }, { status: 500 });
  }
}
