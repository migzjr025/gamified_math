import { NextRequest, NextResponse } from "next/server";
import { eq, and, or, isNull, inArray } from "drizzle-orm";
import { db } from "@/db";
import { grades, gameResults, students, assessments, units } from "@/db/schema";
import { requireApiAuth } from "@/lib/auth";

const DEMO_GRADES = [
  {
    id: 328,
    userId: 1,
    studentId: 8,
    assessmentId: 9,
    score: 60,
    pointsEarned: 60,
    feedback: "Completed Quarter 1. Answered 3 of 5 questions correctly on the first attempt.",
    createdAt: "2026-11-08T15:55:03.063Z",
    updatedAt: "2026-11-08T15:55:03.063Z",
    studentName: "Sofia Lim",
    studentNumber: "2026-008",
    assessmentTitle: "Cognitive Maze - Quarter 1 Assessment",
    quarter: "Quarter 1",
  },
  {
    id: 329,
    userId: 1,
    studentId: 8,
    assessmentId: 10,
    score: 20,
    pointsEarned: 20,
    feedback: "Completed Quarter 2 (Barangay Geometry). Answered 1 of 5 questions correctly on the first attempt.",
    createdAt: "2026-11-08T15:56:45.670Z",
    updatedAt: "2026-11-08T15:56:45.670Z",
    studentName: "Sofia Lim",
    studentNumber: "2026-008",
    assessmentTitle: "Cognitive Maze - Quarter 2 Assessment",
    quarter: "Quarter 2",
  },
  {
    id: 330,
    userId: 1,
    studentId: 8,
    assessmentId: 11,
    score: 20,
    pointsEarned: 20,
    feedback: "Completed Quarter 3 (Math Explorations). Answered 1 of 5 questions correctly on the first attempt.",
    createdAt: "2026-11-08T16:28:27.444Z",
    updatedAt: "2026-11-08T16:28:27.444Z",
    studentName: "Sofia Lim",
    studentNumber: "2026-008",
    assessmentTitle: "Cognitive Maze - Quarter 3 Assessment",
    quarter: "Quarter 3",
  },
  {
    id: 331,
    userId: 1,
    studentId: 8,
    assessmentId: 12,
    score: 0,
    pointsEarned: 0,
    feedback: "Completed Summative Assessment (Water Temple). Answered 0 of 1 questions correctly on the first attempt.",
    createdAt: "2026-11-08T16:29:02.975Z",
    updatedAt: "2026-11-08T16:29:02.975Z",
    studentName: "Sofia Lim",
    studentNumber: "2026-008",
    assessmentTitle: "Cognitive Maze - Summative Assessment",
    quarter: "Summative",
  },
  {
    id: 332,
    userId: 1,
    studentId: 4,
    assessmentId: 9,
    score: 100,
    pointsEarned: 100,
    feedback: "Completed Quarter 1. Answered 5 of 5 questions correctly on the first attempt.",
    createdAt: "2026-11-08T14:30:00.000Z",
    updatedAt: "2026-11-08T14:30:00.000Z",
    studentName: "Ana Mendoza",
    studentNumber: "2026-004",
    assessmentTitle: "Cognitive Maze - Quarter 1 Assessment",
    quarter: "Quarter 1",
  },
];

const globalForGrades = globalThis as typeof globalThis & {
  __inMemoryGrades?: any[];
};

function getFallbackGrades(): any[] {
  if (!globalForGrades.__inMemoryGrades) {
    globalForGrades.__inMemoryGrades = [...DEMO_GRADES];
  }
  return globalForGrades.__inMemoryGrades;
}

export async function GET(req: NextRequest) {
  const { user: sessionUser, error } = await requireApiAuth(req);
  if (error) return error;

  try {
    const userId = sessionUser.id;
    const isTeacher = sessionUser.role === "teacher" && !sessionUser.isGameClient;

    const query = db
      .select({
        id: grades.id,
        userId: grades.userId,
        studentId: grades.studentId,
        assessmentId: grades.assessmentId,
        score: grades.score,
        pointsEarned: grades.pointsEarned,
        feedback: grades.feedback,
        createdAt: grades.createdAt,
        updatedAt: grades.updatedAt,
        studentName: students.fullName,
        studentNumber: students.studentId,
        assessmentTitle: assessments.title,
        quarter: units.quarter,
      })
      .from(grades)
      .innerJoin(students, eq(grades.studentId, students.id))
      .leftJoin(assessments, eq(grades.assessmentId, assessments.id))
      .leftJoin(units, eq(assessments.unitId, units.id));

    const data = isTeacher
      ? await query.where(
        or(
          eq(grades.userId, userId),
          isNull(grades.userId),
          eq(students.userId, userId),
          isNull(students.userId)
        )
      )
      : await query;

    return NextResponse.json(data);
  } catch (error) {
    console.warn("Grades DB fetch error (offline fallback):", error);
    return NextResponse.json([]);
  }
}

export async function POST(req: NextRequest) {
  const { user: sessionUser, error } = await requireApiAuth(req, { allowedRoles: ["teacher", "admin"] });
  if (error) return error;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  try {
    const isPrivileged = sessionUser.role === "admin" || Boolean(sessionUser.isGameClient);
    const rawStudentId = Number(body.studentId);
    if (!rawStudentId || isNaN(rawStudentId) || rawStudentId <= 0) {
      return NextResponse.json({ error: "A valid positive studentId is required." }, { status: 400 });
    }

    const assessmentId = Number(body.assessmentId);
    if (!assessmentId || isNaN(assessmentId) || assessmentId <= 0) {
      return NextResponse.json({ error: "A valid positive assessmentId is required." }, { status: 400 });
    }

    // Resolve student record to ensure valid foreign key
    let targetStudent = await db
      .select({ id: students.id, userId: students.userId, studentId: students.studentId })
      .from(students)
      .where(eq(students.id, rawStudentId))
      .limit(1);

    if (targetStudent.length === 0) {
      const studentCode = String(body.studentCode || body.student_id || body.studentNumber || "");
      if (studentCode) {
        targetStudent = await db
          .select({ id: students.id, userId: students.userId, studentId: students.studentId })
          .from(students)
          .where(eq(students.studentId, studentCode))
          .limit(1);
      }
      if (targetStudent.length === 0 && rawStudentId <= 20) {
        const paddedCode = `2026-${String(rawStudentId).padStart(3, "0")}`;
        targetStudent = await db
          .select({ id: students.id, userId: students.userId, studentId: students.studentId })
          .from(students)
          .where(eq(students.studentId, paddedCode))
          .limit(1);
      }
    }

    if (targetStudent.length === 0) {
      return NextResponse.json(
        { error: "Unregistered Student: Student profile does not exist in teacher's roster" },
        { status: 404 }
      );
    }

    if (!isPrivileged && targetStudent[0].userId && targetStudent[0].userId !== sessionUser.id) {
      return NextResponse.json({ error: "Forbidden. You cannot modify grades for another teacher's student." }, { status: 403 });
    }

    const resolvedStudentId = targetStudent[0].id;
    const effectiveUserId = targetStudent[0]?.userId || sessionUser.id;

    const score = Number.isFinite(Number(body.score)) ? Math.max(0, Math.min(100, Number(body.score))) : 0;
    const pointsEarned = Number.isFinite(Number(body.pointsEarned)) ? Math.max(0, Math.min(1000, Number(body.pointsEarned))) : score;

    const payload = {
      studentId: resolvedStudentId,
      assessmentId,
      score,
      pointsEarned,
      feedback: String(body.feedback || "").slice(0, 4000),
      userId: effectiveUserId,
    };

    try {
      const existingGrade = await db
        .select()
        .from(grades)
        .where(and(eq(grades.studentId, payload.studentId), eq(grades.assessmentId, payload.assessmentId)))
        .limit(1);

      if (existingGrade.length > 0) {
        if (payload.score >= Number(existingGrade[0].score)) {
          const updated = await db
            .update(grades)
            .set({
              score: payload.score,
              pointsEarned: payload.pointsEarned,
              feedback: payload.feedback || existingGrade[0].feedback,
              updatedAt: new Date(),
            })
            .where(eq(grades.id, existingGrade[0].id))
            .returning();
          return NextResponse.json(updated[0]);
        }
        return NextResponse.json(existingGrade[0]);
      }

      try {
        const result = await db.insert(grades).values(payload).returning();
        return NextResponse.json(result[0]);
      } catch (insertErr: any) {
        if (insertErr?.code === "23505" || String(insertErr).toLowerCase().includes("unique")) {
          const conflict = await db
            .select()
            .from(grades)
            .where(and(eq(grades.studentId, payload.studentId), eq(grades.assessmentId, payload.assessmentId)))
            .limit(1);
          if (conflict.length > 0) {
            if (payload.score >= Number(conflict[0].score)) {
              const updated = await db
                .update(grades)
                .set({
                  score: payload.score,
                  pointsEarned: payload.pointsEarned,
                  feedback: payload.feedback || conflict[0].feedback,
                  updatedAt: new Date(),
                })
                .where(eq(grades.id, conflict[0].id))
                .returning();
              return NextResponse.json(updated[0]);
            }
            return NextResponse.json(conflict[0]);
          }
        }
        throw insertErr;
      }
    } catch (dbErr) {
      console.warn("Grades DB offline on create, saving to memory fallback list");
      const list = getFallbackGrades();
      const nextId = list.reduce((max, g) => Math.max(max, Number(g.id) || 0), 0) + 1;
      const newGrade = {
        id: nextId,
        ...payload,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      list.push(newGrade);
      return NextResponse.json(newGrade);
    }
  } catch (error) {
    console.error("Grades create error", error);
    return NextResponse.json({ error: "Failed to create grade" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const { user: sessionUser, error } = await requireApiAuth(req, { allowedRoles: ["teacher", "admin"] });
  if (error) return error;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  try {
    const userId = sessionUser.id;
    const isAdmin = sessionUser.role === "admin" || Boolean(sessionUser.isGameClient);
    const id = Number(body.id);

    if (!id || !Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "A valid Grade ID is required." }, { status: 400 });
    }

    const updates: Record<string, any> = { updatedAt: new Date() };
    if (body.score !== undefined && Number.isFinite(Number(body.score))) {
      updates.score = Math.max(0, Math.min(100, Number(body.score)));
    }
    if (body.pointsEarned !== undefined && Number.isFinite(Number(body.pointsEarned))) {
      updates.pointsEarned = Math.max(0, Math.min(1000, Number(body.pointsEarned)));
    }
    if (body.feedback !== undefined) {
      updates.feedback = String(body.feedback || "").slice(0, 4000);
    }
    if (body.studentId !== undefined && Number(body.studentId) > 0) {
      updates.studentId = Number(body.studentId);
    }
    if (body.assessmentId !== undefined && Number(body.assessmentId) > 0) {
      updates.assessmentId = Number(body.assessmentId);
    }

    const whereClause = isAdmin
      ? eq(grades.id, id)
      : and(eq(grades.id, id), or(eq(grades.userId, userId), isNull(grades.userId)));

    try {
      const result = await db.update(grades).set(updates).where(whereClause).returning();
      return NextResponse.json(result[0] || { id, ...updates });
    } catch {
      console.warn("Grades DB offline on update, updating memory fallback list");
      const list = getFallbackGrades();
      const idx = list.findIndex(g => g.id === id);
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...updates, id };
        return NextResponse.json(list[idx]);
      }
      return NextResponse.json({ id, ...updates });
    }
  } catch (err) {
    console.error("Grades update error", err);
    return NextResponse.json({ error: "Failed to update grade" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const { user: sessionUser, error } = await requireApiAuth(req, { allowedRoles: ["teacher", "admin"] });
  if (error) return error;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    // Body is optional if query params are supplied
  }

  try {
    const userId = sessionUser.id;
    const isAdmin = sessionUser.role === "admin" || Boolean(sessionUser.isGameClient);

    const { searchParams } = new URL(req.url);
    const idParam = searchParams.get("id") || body?.id;
    const studentIdParam = searchParams.get("studentId") || body?.studentId;
    const cleanOrphaned = searchParams.get("cleanOrphaned") === "true" || body?.cleanOrphaned === true;

    if (cleanOrphaned) {
      if (!isAdmin) {
        return NextResponse.json({ error: "Forbidden. Admin privileges required for global cleanup." }, { status: 403 });
      }
      try {
        const allStudents = await db.select({ id: students.id }).from(students);
        const validStudentIds = new Set(allStudents.map((s) => s.id));
        const allGrades = await db.select({ id: grades.id, studentId: grades.studentId }).from(grades);
        const orphaned = allGrades.filter((g) => !validStudentIds.has(g.studentId));

        for (const item of orphaned) {
          await db.delete(grades).where(eq(grades.id, item.id));
        }

        return NextResponse.json({
          success: true,
          message: `Cleaned up ${orphaned.length} orphaned grades.`,
          deletedCount: orphaned.length,
        });
      } catch (cleanErr) {
        console.warn("Orphaned grades cleanup error:", cleanErr);
        return NextResponse.json({ success: true, deletedCount: 0 });
      }
    }

    const deleteAll = searchParams.get("all") === "true" || body?.all === true || body?.deleteAll === true;
    if (deleteAll) {
      if (!isAdmin) {
        return NextResponse.json({ error: "Forbidden. Admin privileges required to delete all grades." }, { status: 403 });
      }
      try {
        await db.delete(grades);
        await db.delete(gameResults);
      } catch (allErr) {
        console.warn("Error deleting all grades and results:", allErr);
      }
      if (globalForGrades.__inMemoryGrades) {
        globalForGrades.__inMemoryGrades = [];
      }
      return NextResponse.json({ success: true, message: "All grades and game results cleared." });
    }

    // Bulk delete grades by studentIds
    const rawStudentIds = body?.studentIds || (searchParams.get("studentIds") ? searchParams.get("studentIds")?.split(",") : null);
    if (Array.isArray(rawStudentIds) && rawStudentIds.length > 0) {
      const studentIds = rawStudentIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (studentIds.length > 0) {
        try {
          const gradeScope = isAdmin
            ? inArray(grades.studentId, studentIds)
            : and(inArray(grades.studentId, studentIds), or(eq(grades.userId, userId), isNull(grades.userId)));
          const resultScope = isAdmin
            ? inArray(gameResults.studentId, studentIds)
            : and(inArray(gameResults.studentId, studentIds), or(eq(gameResults.userId, userId), isNull(gameResults.userId)));
          await db.delete(grades).where(gradeScope);
          await db.delete(gameResults).where(resultScope);
        } catch (delErr) {
          console.warn("Grades bulk delete by studentIds error:", delErr);
        }

        if (globalForGrades.__inMemoryGrades) {
          const idSet = new Set(studentIds);
          globalForGrades.__inMemoryGrades = globalForGrades.__inMemoryGrades.filter(
            (g) => !idSet.has(g.studentId)
          );
        }

        return NextResponse.json({ success: true, deletedStudentIds: studentIds, count: studentIds.length });
      }
    }

    // Bulk delete individual grades by grade IDs
    const rawIds = body?.ids || (searchParams.get("ids") ? searchParams.get("ids")?.split(",") : null);
    if (Array.isArray(rawIds) && rawIds.length > 0) {
      const ids = rawIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (ids.length > 0) {
        try {
          const gradeScope = isAdmin
            ? inArray(grades.id, ids)
            : and(inArray(grades.id, ids), or(eq(grades.userId, userId), isNull(grades.userId)));
          const targetGrades = await db
            .select({ id: grades.id, studentId: grades.studentId, assessmentId: grades.assessmentId })
            .from(grades)
            .where(gradeScope);

          const allowedIds = targetGrades.map((g) => g.id);
          if (allowedIds.length > 0) {
            await db.delete(grades).where(inArray(grades.id, allowedIds));
          }

          for (const tg of targetGrades) {
            if (tg.studentId && tg.assessmentId) {
              await db.delete(gameResults).where(
                and(
                  eq(gameResults.studentId, tg.studentId),
                  eq(gameResults.assessmentId, tg.assessmentId)
                )
              );
            }
          }
        } catch (err) {
          console.warn("Grades bulk delete by ids error:", err);
        }

        const idSet = new Set(ids);
        const list = getFallbackGrades();
        globalForGrades.__inMemoryGrades = list.filter((g) => !idSet.has(g.id));

        return NextResponse.json({ success: true, deletedIds: ids, count: ids.length });
      }
    }

    if (studentIdParam) {
      const studentId = Number(studentIdParam);
      if (!studentId || !Number.isInteger(studentId) || studentId <= 0) {
        return NextResponse.json({ error: "A valid positive studentId is required." }, { status: 400 });
      }

      try {
        const gradeScope = isAdmin
          ? eq(grades.studentId, studentId)
          : and(eq(grades.studentId, studentId), or(eq(grades.userId, userId), isNull(grades.userId)));
        const resultScope = isAdmin
          ? eq(gameResults.studentId, studentId)
          : and(eq(gameResults.studentId, studentId), or(eq(gameResults.userId, userId), isNull(gameResults.userId)));
        await db.delete(grades).where(gradeScope);
        await db.delete(gameResults).where(resultScope);
      } catch (delErr) {
        console.warn("Grades delete by studentId error:", delErr);
      }

      if (globalForGrades.__inMemoryGrades) {
        globalForGrades.__inMemoryGrades = globalForGrades.__inMemoryGrades.filter(
          (g) => g.studentId !== studentId
        );
      }

      return NextResponse.json({ success: true, deletedStudentId: studentId });
    }

    if (idParam) {
      const id = Number(idParam);
      if (!id || !Number.isInteger(id) || id <= 0) {
        return NextResponse.json({ error: "A valid Grade ID is required." }, { status: 400 });
      }

      let targetGrade: any = null;
      const gradeScope = isAdmin
        ? eq(grades.id, id)
        : and(eq(grades.id, id), or(eq(grades.userId, userId), isNull(grades.userId)));
      try {
        const found = await db.select().from(grades).where(gradeScope).limit(1);
        if (found.length > 0) targetGrade = found[0];
      } catch { }

      try {
        await db.delete(grades).where(gradeScope);
        if (targetGrade && targetGrade.studentId && targetGrade.assessmentId) {
          await db.delete(gameResults).where(
            and(
              eq(gameResults.studentId, targetGrade.studentId),
              eq(gameResults.assessmentId, targetGrade.assessmentId)
            )
          );
        }
      } catch (err) {
        console.warn("Grades DB offline on delete, removing from memory fallback list:", err);
      }

      const list = getFallbackGrades();
      globalForGrades.__inMemoryGrades = list.filter((g) => g.id !== id);

      return NextResponse.json({ success: true, deletedId: id });
    }

    return NextResponse.json(
      { error: "Missing parameter: provide id, studentId, or cleanOrphaned=true" },
      { status: 400 }
    );
  } catch (err) {
    console.error("Grades delete error", err);
    return NextResponse.json({ error: "Failed to delete grade" }, { status: 500 });
  }
}

