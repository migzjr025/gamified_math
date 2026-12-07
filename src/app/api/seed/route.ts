import { NextRequest, NextResponse } from "next/server";
import { seedData } from "@/lib/seed";
import { requireApiAuth } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const { error } = await requireApiAuth(req, {
    allowedRoles: ["admin"],
    allowGameClient: false,
  });
  if (error) return error;

  try {
    await seedData();
    return NextResponse.json({ success: true, message: "Database seeded successfully" });
  } catch (err) {
    console.error("Seed error", err);
    return NextResponse.json({ success: false, error: "Failed to seed database" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const { error } = await requireApiAuth(req, {
    allowedRoles: ["admin"],
    allowGameClient: false,
  });
  if (error) return error;

  try {
    await seedData();
    return NextResponse.json({ success: true, message: "Database seeded successfully with Units, Students, Questions, and Assessments!" });
  } catch (err) {
    console.error("Seed error", err);
    return NextResponse.json({ success: false, error: "Failed to seed database" }, { status: 500 });
  }
}
