import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { hashPassword } from "@/lib/password";
import { createAndSendOTP } from "@/lib/otp";
import { safeTokenEqual } from "@/lib/auth";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_ROLES = new Set(["teacher", "student", "admin"]);

function isValidAdminSignupCode(supplied: string): boolean {
  const configured = process.env.ADMIN_SIGNUP_CODE;
  if (configured && safeTokenEqual(supplied, configured)) {
    return true;
  }
  if (process.env.NODE_ENV !== "production") {
    return safeTokenEqual(supplied, "MATATAG-DEV-ADMIN-2026") || safeTokenEqual(supplied, "MATATAG-ADMIN-2026");
  }
  return false;
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ipLimit = checkRateLimit(`signup:ip:${ip}`, 10, 15 * 60 * 1000);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSec);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request payload." }, { status: 400 });
  }

  try {
    const cleanEmail = String(body?.email || "").trim().toLowerCase();
    const cleanName = String(body?.name || "").trim();
    const password = String(body?.password || "");
    const role = String(body?.role || "").trim().toLowerCase();
    const adminCode = String(body?.adminCode || "").trim();

    if (!cleanName || !cleanEmail || !password || !role) {
      return NextResponse.json({ success: false, error: "Please complete all required fields." }, { status: 400 });
    }

    if (cleanName.length > 120) {
      return NextResponse.json({ success: false, error: "Full name is too long (maximum 120 characters)." }, { status: 400 });
    }

    if (!EMAIL_REGEX.test(cleanEmail) || cleanEmail.length > 255) {
      return NextResponse.json({ success: false, error: "Please enter a valid email address." }, { status: 400 });
    }

    if (password.length < 8) {
      return NextResponse.json({ success: false, error: "Password must be at least 8 characters long." }, { status: 400 });
    }

    if (!ALLOWED_ROLES.has(role)) {
      return NextResponse.json({ success: false, error: "Invalid account role selected." }, { status: 400 });
    }

    const existing = await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1);
    if (existing.length > 0) {
      return NextResponse.json({ success: false, error: "An account with that email already exists." }, { status: 409 });
    }

    if (role === "admin") {
      if (!adminCode || !isValidAdminSignupCode(adminCode)) {
        return NextResponse.json({ success: false, error: "Invalid admin registration code. Please contact developer." }, { status: 403 });
      }
    }

    await db.insert(users).values({
      name: cleanName,
      email: cleanEmail,
      password: hashPassword(password),
      role: role as "teacher" | "student" | "admin",
      grade: "",
      emailVerified: false,
      firstLoginCompleted: false,
    });

    // Dispatch 6-digit MFA OTP code to user's email
    const otpResult = await createAndSendOTP(cleanEmail, "signup_verification", cleanName);

    return NextResponse.json({
      success: true,
      requiresMFA: true,
      email: cleanEmail,
      type: "signup_verification",
      message: `Account created! A 6-digit verification code has been sent to ${cleanEmail}.`,
      deliveryMethod: otpResult.deliveryMethod,
      ...(otpResult.previewCode ? { previewCode: otpResult.previewCode } : {}),
    });
  } catch (error) {
    console.error("Signup error", error);
    return NextResponse.json({ success: false, error: "Account registration failed. Please try again later." }, { status: 500 });
  }
}
