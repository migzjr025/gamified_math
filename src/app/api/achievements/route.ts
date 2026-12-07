import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { achievements } from "@/db/schema";
import { requireApiAuth } from "@/lib/auth";

const ALLOWED_RARITIES = new Set(["common", "rare", "epic", "legendary"]);

export async function GET(req: NextRequest) {
  const { error } = await requireApiAuth(req);
  if (error) return error;

  try {
    const data = await db.select().from(achievements);
    return NextResponse.json(data);
  } catch (err) {
    console.error("Achievements fetch error", err);
    return NextResponse.json([], { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const { error } = await requireApiAuth(req, { allowedRoles: ["teacher", "admin"] });
  if (error) return error;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  try {
    const title = String(body?.title || "").trim();
    const description = String(body?.description || "").trim();
    if (!title || !description) {
      return NextResponse.json({ error: "Achievement title and description are required." }, { status: 400 });
    }

    const icon = String(body?.icon || "trophy").trim().slice(0, 50);
    const rawRarity = String(body?.rarity || "common").trim().toLowerCase();
    const rarity = ALLOWED_RARITIES.has(rawRarity) ? rawRarity : "common";
    const points = Number.isFinite(Number(body?.points))
      ? Math.max(0, Math.min(10000, Math.trunc(Number(body.points))))
      : 10;

    const result = await db
      .insert(achievements)
      .values({ title: title.slice(0, 255), description, icon, rarity, points })
      .returning();
    return NextResponse.json(result[0]);
  } catch (err) {
    console.error("Achievements create error", err);
    return NextResponse.json({ error: "Failed to create achievement" }, { status: 500 });
  }
}
