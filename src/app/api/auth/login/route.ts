import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { createSession } from "@/lib/auth";
import { verifyPassword, hashPassword, needsRehash } from "@/lib/password";
import { createAndSendOTP } from "@/lib/otp";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export async function POST(req: NextRequest) {
  const fallbackDemoUser = { id: 1, email: "teacher@matatag.edu.ph", name: "Arminda Villeno", role: "teacher" };
  const fallbackDemoAdmin = { id: 999, email: "admin@matatag.edu.ph", name: "System Administrator", role: "admin" };

  let email = "";
  let password = "";

  try {
    const body = await req.json();
    email = String(body?.email || "").trim().toLowerCase();
    password = String(body?.password || "");
  } catch {
    return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
  }

  const ip = getClientIp(req);
  const ipLimit = checkRateLimit(`login:ip:${ip}`, 20, FIFTEEN_MINUTES_MS);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfterSec);

  if (email) {
    const emailLimit = checkRateLimit(`login:email:${email}`, 10, FIFTEEN_MINUTES_MS);
    if (!emailLimit.allowed) return rateLimitResponse(emailLimit.retryAfterSec);
  }

  if (!email || !password) {
    return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
  }

  try {
    // 1. Check if database user exists
    const result = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (result.length > 0 && verifyPassword(password, result[0].password)) {
      const user = result[0];

      // Auto-upgrade password hash to modern salted scrypt if stored with legacy hash
      if (needsRehash(user.password)) {
        try {
          const upgradedHash = hashPassword(password);
          await db.update(users).set({ password: upgradedHash }).where(eq(users.id, user.id));
        } catch (upgradeErr) {
          console.warn("Could not upgrade user password hash:", upgradeErr);
        }
      }

      // If user hasn't completed email verification or first-time login MFA
      if (!user.emailVerified || !user.firstLoginCompleted) {
        const otpType = !user.emailVerified ? "signup_verification" : "first_login_mfa";
        const otpResult = await createAndSendOTP(user.email, otpType, user.name);

        return NextResponse.json({
          success: true,
          requiresMFA: true,
          email: user.email,
          type: otpType,
          message: otpType === "signup_verification"
            ? `Please verify your email. A 6-digit security code has been sent to ${user.email}.`
            : `First-time login verification required. A 6-digit security code has been sent to ${user.email}.`,
          deliveryMethod: otpResult.deliveryMethod,
          ...(otpResult.previewCode ? { previewCode: otpResult.previewCode } : {}),
        });
      }

      // Check if user is approved by admin
      if (!user.approved) {
        return NextResponse.json({
          error: "Your account is pending administrator approval. Please wait for an administrator to activate your account."
        }, { status: 403 });
      }

      // Verified and approved user -> Establish session
      await createSession({ id: user.id, email: user.email, name: user.name, role: user.role });
      return NextResponse.json({ success: true, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
    }

    // 2. Demo fallback accounts (only when enabled)
    if (process.env.ALLOW_DEMO_LOGIN !== "false") {
      if (email === fallbackDemoAdmin.email && (password === "admin123" || password === "password123")) {
        await createSession({ ...fallbackDemoAdmin });
        return NextResponse.json({ success: true, user: fallbackDemoAdmin });
      }

      if (email === fallbackDemoUser.email && password === "password123") {
        await createSession({ ...fallbackDemoUser });
        return NextResponse.json({ success: true, user: fallbackDemoUser });
      }
    }

    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  } catch (e) {
    console.error("Login DB error:", e);
    if (process.env.ALLOW_DEMO_LOGIN !== "false") {
      if (email === fallbackDemoAdmin.email && (password === "admin123" || password === "password123")) {
        await createSession({ ...fallbackDemoAdmin });
        return NextResponse.json({ success: true, user: fallbackDemoAdmin });
      }
      if (email === fallbackDemoUser.email && password === "password123") {
        await createSession({ ...fallbackDemoUser });
        return NextResponse.json({ success: true, user: fallbackDemoUser });
      }
    }
    return NextResponse.json({ error: "Authentication service temporarily unavailable. Please try again shortly." }, { status: 500 });
  }
}
