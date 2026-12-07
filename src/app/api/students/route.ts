import { NextRequest, NextResponse } from "next/server";
import { eq, and, or, isNull, inArray } from "drizzle-orm";
import { db } from "@/db";
import { students, gameResults, grades, studentAchievements } from "@/db/schema";
import { requireApiAuth } from "@/lib/auth";

function computeAge(birthdayStr?: string | null): number | null {
  if (!birthdayStr) return null;
  const birthDate = new Date(birthdayStr);
  if (isNaN(birthDate.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

const DEMO_STUDENTS = [
  { id: 1, studentId: "2026-001", fullName: "Juan Dela Cruz", birthday: "2018-05-14", age: 8, gradeLevel: "Grade 2", section: "A", gender: "Male", avatarColor: "#f97316" },
  { id: 2, studentId: "2026-002", fullName: "Maria Santos", birthday: "2018-09-20", age: 8, gradeLevel: "Grade 2", section: "A", gender: "Female", avatarColor: "#ec4899" },
  { id: 3, studentId: "2026-003", fullName: "Pedro Garcia", birthday: "2018-02-11", age: 8, gradeLevel: "Grade 2", section: "B", gender: "Male", avatarColor: "#3b82f6" },
  { id: 4, studentId: "2026-004", fullName: "Ana Mendoza", birthday: "2018-11-05", age: 7, gradeLevel: "Grade 2", section: "B", gender: "Female", avatarColor: "#10b981" },
  { id: 5, studentId: "2026-005", fullName: "Carlos Reyes", birthday: "2019-04-18", age: 7, gradeLevel: "Grade 1", section: "A", gender: "Male", avatarColor: "#8b5cf6" },
  { id: 6, studentId: "2026-006", fullName: "Elena Ramos", birthday: "2019-08-30", age: 7, gradeLevel: "Grade 1", section: "A", gender: "Female", avatarColor: "#f43f5e" },
  { id: 7, studentId: "2026-007", fullName: "Jose Villanueva", birthday: "2018-07-22", age: 8, gradeLevel: "Grade 2", section: "B", gender: "Male", avatarColor: "#14b8a6" },
  { id: 8, studentId: "2026-008", fullName: "Sofia Lim", birthday: "2018-12-14", age: 7, gradeLevel: "Grade 2", section: "A", gender: "Female", avatarColor: "#eab308" },
];

export interface InMemStudent {
  id: number;
  studentId: string;
  fullName: string;
  birthday?: string | null;
  age?: number | null;
  gradeLevel: string;
  section: string;
  gender: string;
  avatarColor: string;
  userId?: number;
}

const globalForStudents = globalThis as typeof globalThis & {
  __inMemoryStudents?: InMemStudent[];
};

function getFallbackStudents(): InMemStudent[] {
  if (!globalForStudents.__inMemoryStudents) {
    globalForStudents.__inMemoryStudents = [...DEMO_STUDENTS];
  }
  return globalForStudents.__inMemoryStudents;
}

function normalizeStudentId(rawId: string | null | undefined, fallbackIndex: number = 0): string {
  let id = String(rawId || "").trim();
  if (!id) {
    return `2026-${String(fallbackIndex + 1).padStart(3, "0")}`;
  }
  // Strip S- or s- prefix (e.g. S-2024-001 -> 2024-001)
  if (/^s-/i.test(id)) {
    id = id.replace(/^s-/i, "").trim();
  }
  // If it's pure digits like "1", "11", "12" -> convert to 2026-001, 2026-011, 2026-012
  if (/^\d{1,3}$/.test(id)) {
    return `2026-${id.padStart(3, "0")}`;
  }
  // If it has a year prefix (e.g. 2024-001), modernize to 2026-001
  if (/^\d{4}-\d{3,}$/.test(id)) {
    return id.replace(/^\d{4}-/, "2026-");
  }
  return id;
}

export async function GET(req: NextRequest) {
  const { user: sessionUser, error } = await requireApiAuth(req);
  if (error) return error;

  try {
    const userId = sessionUser.id;
    const isTeacher = sessionUser.role === "teacher" && !sessionUser.isGameClient;

    let data = isTeacher
      ? await db
        .select()
        .from(students)
        .where(or(eq(students.userId, userId), isNull(students.userId)))
        .orderBy(students.id)
      : await db.select().from(students).orderBy(students.id);

    // Auto-seed default students into database if empty
    if (data.length === 0) {
      for (const s of DEMO_STUDENTS) {
        try {
          const { id: _, ...payload } = s;
          await db.insert(students).values({ ...payload, userId: 1 });
        } catch { }
      }
      data = await db.select().from(students).orderBy(students.id);
    }

    const enriched = data.map((s, idx) => ({
      ...s,
      studentId: normalizeStudentId(s.studentId, idx),
      age: s.age ?? computeAge(s.birthday),
    }));

    // Auto-migrate legacy IDs and unassigned userIds in the database so they persist permanently
    for (const s of data) {
      const normalized = normalizeStudentId(s.studentId);
      const updates: any = {};
      if (normalized !== s.studentId) {
        updates.studentId = normalized;
      }
      if (s.userId === null || s.userId === undefined) {
        updates.userId = 1;
      }
      if (Object.keys(updates).length > 0) {
        db.update(students).set(updates).where(eq(students.id, s.id)).catch(() => { });
      }
    }

    return NextResponse.json(enriched.length > 0 ? enriched : getFallbackStudents());
  } catch (error) {
    console.warn("Students DB offline, using demo fallback data");
    return NextResponse.json(getFallbackStudents());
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
    const userId = sessionUser.id;
    const fullName = String(body.fullName || "").trim().slice(0, 255);
    const birthday = body.birthday ? String(body.birthday).trim().slice(0, 50) : null;
    const gradeLevel = String(body.gradeLevel || "Grade 2").trim().slice(0, 50);
    const section = String(body.section || "A").trim().slice(0, 50);
    const gender = String(body.gender || "Male").trim().slice(0, 20);
    const rawColor = String(body.avatarColor || "#6366f1").trim();
    const avatarColor = /^#[0-9a-fA-F]{3,8}$/.test(rawColor) ? rawColor : "#6366f1";

    if (!fullName) {
      return NextResponse.json({ error: "Student name is required." }, { status: 400 });
    }
    if (!birthday) {
      return NextResponse.json({ error: "Birthdate is required." }, { status: 400 });
    }
    const birthDate = new Date(birthday);
    if (isNaN(birthDate.getTime())) {
      return NextResponse.json({ error: "Please enter a valid birthdate (YYYY-MM-DD)." }, { status: 400 });
    }
    if (birthDate > new Date()) {
      return NextResponse.json({ error: "Birthdate cannot be in the future." }, { status: 400 });
    }
    const age = computeAge(birthday);
    if (age === null || age < 0) {
      return NextResponse.json({ error: "Please enter a valid birthdate." }, { status: 400 });
    }

    let studentId = String(body.studentId || "").trim().slice(0, 50);

    if (!studentId) {
      const currentYear = new Date().getFullYear();
      try {
        const existingList = await db.select({ studentId: students.studentId }).from(students);
        let maxSeq = 0;
        for (const item of existingList) {
          const m = item.studentId?.match(/(\d{4})-(\d+)/);
          if (m && parseInt(m[1], 10) === currentYear) {
            const seq = parseInt(m[2], 10);
            if (seq > maxSeq) maxSeq = seq;
          }
        }
        studentId = `${currentYear}-${String(maxSeq + 1).padStart(3, "0")}`;
      } catch {
        studentId = `${currentYear}-001`;
      }
    }

    const STUDENT_ID_REGEX = /^([a-zA-Z]-)?\d{2,4}-\d{3,}$/;
    if (!STUDENT_ID_REGEX.test(studentId)) {
      return NextResponse.json({
        error: "Invalid format! Must follow YYYY-001 or YY-001 (e.g. 2026-001 or 23-0095)",
      }, { status: 400 });
    }

    try {
      const duplicateCheck = await db.select().from(students).where(eq(students.studentId, studentId)).limit(1);
      if (duplicateCheck.length > 0) {
        return NextResponse.json({
          error: `Student ID "${studentId}" is already registered.`,
        }, { status: 409 });
      }

      const result = await db.insert(students).values({
        studentId,
        fullName,
        birthday,
        age,
        gradeLevel,
        section,
        gender,
        avatarColor,
        userId,
      }).returning();

      return NextResponse.json(result[0]);
    } catch (dbErr: any) {
      if (dbErr?.code === "23505" || String(dbErr?.message || "").toLowerCase().includes("unique")) {
        return NextResponse.json({
          error: `Student ID "${studentId}" is already registered.`,
        }, { status: 409 });
      }
      const list = getFallbackStudents();
      if (list.some((s) => s.studentId.toLowerCase() === studentId.toLowerCase())) {
        return NextResponse.json({
          error: `Student ID "${studentId}" is already registered.`,
        }, { status: 409 });
      }
      const nextId = list.reduce((max, s) => Math.max(max, Number(s.id) || 0), 0) + 1;
      const newStudent: InMemStudent = {
        id: nextId,
        studentId,
        fullName,
        birthday,
        age,
        userId,
        gradeLevel,
        section,
        gender,
        avatarColor,
      };
      list.push(newStudent);
      console.warn("Students DB offline during create, saved into memory fallback list:", newStudent.studentId);
      return NextResponse.json(newStudent);
    }
  } catch (err) {
    console.error("Students create error", err);
    return NextResponse.json({ error: "Failed to create student" }, { status: 500 });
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
      return NextResponse.json({ error: "A valid positive student ID is required." }, { status: 400 });
    }

    const updates: Record<string, any> = { updatedAt: new Date() };
    if (body.fullName !== undefined) {
      const cleanName = String(body.fullName).trim().slice(0, 255);
      if (!cleanName) return NextResponse.json({ error: "Student name cannot be empty." }, { status: 400 });
      updates.fullName = cleanName;
    }
    if (body.gradeLevel !== undefined) updates.gradeLevel = String(body.gradeLevel).trim().slice(0, 50);
    if (body.section !== undefined) updates.section = String(body.section).trim().slice(0, 50);
    if (body.gender !== undefined) updates.gender = String(body.gender).trim().slice(0, 20);
    if (body.avatarColor !== undefined) {
      const rawColor = String(body.avatarColor).trim();
      if (/^#[0-9a-fA-F]{3,8}$/.test(rawColor)) updates.avatarColor = rawColor;
    }

    if (body.studentId) {
      const cleanStudentId = String(body.studentId).trim().slice(0, 50);
      const STUDENT_ID_REGEX = /^([a-zA-Z]-)?\d{2,4}-\d{3,}$/;
      if (!STUDENT_ID_REGEX.test(cleanStudentId)) {
        return NextResponse.json({
          error: "Invalid format! Must follow YYYY-001 or YY-001 (e.g. 2026-001 or 23-0095)",
        }, { status: 400 });
      }
      try {
        const duplicateCheck = await db.select().from(students).where(eq(students.studentId, cleanStudentId)).limit(1);
        if (duplicateCheck.length > 0 && duplicateCheck[0].id !== id) {
          return NextResponse.json({
            error: `Student ID "${cleanStudentId}" is already assigned to another student.`,
          }, { status: 409 });
        }
      } catch (checkErr: any) {
        if (checkErr?.code === "23505" || String(checkErr?.message || "").toLowerCase().includes("unique")) {
          return NextResponse.json({
            error: `Student ID "${cleanStudentId}" is already assigned to another student.`,
          }, { status: 409 });
        }
        const list = getFallbackStudents();
        if (list.some((s) => s.studentId === cleanStudentId && s.id !== id)) {
          return NextResponse.json({
            error: `Student ID "${cleanStudentId}" is already assigned to another student.`,
          }, { status: 409 });
        }
      }
      updates.studentId = cleanStudentId;
    }

    if (body.birthday !== undefined) {
      const bdayStr = body.birthday ? String(body.birthday).trim().slice(0, 50) : "";
      if (!bdayStr) {
        return NextResponse.json({ error: "Birthdate is required." }, { status: 400 });
      }
      const bDate = new Date(bdayStr);
      if (isNaN(bDate.getTime())) {
        return NextResponse.json({ error: "Please enter a valid birthdate (YYYY-MM-DD)." }, { status: 400 });
      }
      if (bDate > new Date()) {
        return NextResponse.json({ error: "Birthdate cannot be in the future." }, { status: 400 });
      }
      updates.birthday = bdayStr;
      updates.age = computeAge(bdayStr);
    }

    if ("age" in body && body.age !== null && body.age !== undefined && body.age !== "" && updates.age === undefined) {
      const parsedAge = Number(body.age);
      if (!Number.isInteger(parsedAge) || parsedAge < 0) {
        return NextResponse.json({ error: "Age must be a non-negative whole number." }, { status: 400 });
      }
      updates.age = parsedAge;
    }

    const whereClause = isAdmin
      ? eq(students.id, id)
      : and(eq(students.id, id), or(eq(students.userId, userId), isNull(students.userId)));

    try {
      const result = await db.update(students).set(updates).where(whereClause).returning();
      return NextResponse.json(result[0] || { id, ...updates });
    } catch (dbErr: any) {
      if (dbErr?.code === "23505" || String(dbErr?.message || "").toLowerCase().includes("unique")) {
        return NextResponse.json({
          error: `Student ID "${updates.studentId}" is already assigned to another student.`,
        }, { status: 409 });
      }
      console.warn("Students DB offline during update, updating memory fallback list");
      const list = getFallbackStudents();
      const idx = list.findIndex((s) => s.id === id);
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...updates, id };
        return NextResponse.json(list[idx]);
      }
      return NextResponse.json({ id, ...updates });
    }
  } catch (err) {
    console.error("Students update error", err);
    return NextResponse.json({ error: "Failed to update student" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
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

    // Support bulk delete via { ids: number[] }
    if (Array.isArray(body?.ids)) {
      const targetIds = body.ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
      if (targetIds.length === 0) {
        return NextResponse.json({ error: "At least one valid positive student ID is required." }, { status: 400 });
      }

      const whereClause = isAdmin
        ? inArray(students.id, targetIds)
        : and(inArray(students.id, targetIds), or(eq(students.userId, userId), isNull(students.userId)));

      let authorizedIds = targetIds;
      try {
        const ownedRows = await db.select({ id: students.id }).from(students).where(whereClause);
        authorizedIds = ownedRows.map((r) => r.id);
        if (authorizedIds.length > 0) {
          try {
            await db.delete(gameResults).where(inArray(gameResults.studentId, authorizedIds));
          } catch (childErr) {
            console.warn("Could not cascade delete gameResults for bulk delete:", childErr);
          }
          try {
            await db.delete(grades).where(inArray(grades.studentId, authorizedIds));
          } catch (childErr) {
            console.warn("Could not cascade delete grades for bulk delete:", childErr);
          }
          try {
            await db.delete(studentAchievements).where(inArray(studentAchievements.studentId, authorizedIds));
          } catch (childErr) {
            console.warn("Could not cascade delete studentAchievements for bulk delete:", childErr);
          }

          await db.delete(students).where(inArray(students.id, authorizedIds));
        }
      } catch {
        console.warn("Students DB offline during bulk delete, removing from memory fallback list");
        const idSet = new Set(targetIds);
        globalForStudents.__inMemoryStudents = getFallbackStudents().filter((s) => !idSet.has(s.id));
      }

      const globalForGrades = globalThis as typeof globalThis & {
        __inMemoryGrades?: any[];
      };
      if (globalForGrades.__inMemoryGrades) {
        const idSet = new Set(authorizedIds);
        globalForGrades.__inMemoryGrades = globalForGrades.__inMemoryGrades.filter(
          (g) => !idSet.has(g.studentId)
        );
      }

      return NextResponse.json({ success: true, count: authorizedIds.length, deletedIds: authorizedIds });
    }

    const targetId = Number(body.id);
    if (!targetId || !Number.isInteger(targetId) || targetId <= 0) {
      return NextResponse.json({ error: "A valid positive student ID is required." }, { status: 400 });
    }

    const whereClause = isAdmin
      ? eq(students.id, targetId)
      : and(eq(students.id, targetId), or(eq(students.userId, userId), isNull(students.userId)));

    try {
      const owned = await db.select({ id: students.id }).from(students).where(whereClause).limit(1);
      if (owned.length === 0) {
        return NextResponse.json({ error: "Student not found or permission denied." }, { status: 404 });
      }
      // Explicitly delete associated records first to prevent orphaned data in PostgreSQL
      try {
        await db.delete(gameResults).where(eq(gameResults.studentId, targetId));
      } catch (childErr) {
        console.warn("Could not cascade delete gameResults:", childErr);
      }
      try {
        await db.delete(grades).where(eq(grades.studentId, targetId));
      } catch (childErr) {
        console.warn("Could not cascade delete grades:", childErr);
      }
      try {
        await db.delete(studentAchievements).where(eq(studentAchievements.studentId, targetId));
      } catch (childErr) {
        console.warn("Could not cascade delete studentAchievements:", childErr);
      }

      await db.delete(students).where(eq(students.id, targetId));
    } catch {
      console.warn("Students DB offline during delete, removing from memory fallback list");
      globalForStudents.__inMemoryStudents = getFallbackStudents().filter((s) => s.id !== targetId);
    }

    // Also purge from in-memory fallback grades if present
    const globalForGrades = globalThis as typeof globalThis & {
      __inMemoryGrades?: any[];
    };
    if (globalForGrades.__inMemoryGrades) {
      globalForGrades.__inMemoryGrades = globalForGrades.__inMemoryGrades.filter(
        (g) => g.studentId !== targetId
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Students delete error", err);
    return NextResponse.json({ error: "Failed to delete student" }, { status: 500 });
  }
}

