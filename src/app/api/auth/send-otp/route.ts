import { NextRequest, NextResponse } from "next/server";
import { createAndSendOTP, OTPType } from "@/lib/otp";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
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
  const type = String(body?.type || "").trim() as OTPType;

  if (!cleanEmail || !VALID_OTP_TYPES.has(type)) {
    return NextResponse.json({ success: false, error: "Valid email and verification type are required." }, { status: 400 });
  }

  const ip = getClientIp(req);
  const ipLimit = checkRateLimit(`send-otp:ip:${ip}`, 10, 15 * 60 * 1000);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSec);

  const emailLimit = checkRateLimit(`send-otp:email:${cleanEmail}`, 5, 15 * 60 * 1000);
  if (!emailLimit.allowed) return rateLimitResponse(emailLimit.retryAfterSec);

  try {
    const user = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.email, cleanEmail)).limit(1);
    if (user.length === 0) {
      // Uniform response avoids user enumeration & prevents sending spam to non-users
      return NextResponse.json({
        success: true,
        message: `If an account exists for ${cleanEmail}, a verification code has been sent.`,
      });
    }

    const otpResult = await createAndSendOTP(cleanEmail, type, user[0].name);

    return NextResponse.json({
      success: true,
      message: `A 6-digit verification code has been sent to ${cleanEmail}.`,
      expiresAt: otpResult.expiresAt,
      deliveryMethod: otpResult.deliveryMethod,
      ...(otpResult.previewCode ? { previewCode: otpResult.previewCode } : {}),
    });
  } catch (error) {
    console.error("Send OTP error:", error);
    return NextResponse.json({ success: false, error: "Failed to send verification code. Please try again." }, { status: 500 });
  }
}
