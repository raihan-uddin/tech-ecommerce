import { NextResponse } from "next/server";
import { SIGN_IN_ERRORS } from "../../../lib/messages.ts";
import { readStaff } from "../../../lib/staff.ts";

export async function GET() {
  const staff = await readStaff();
  if (staff.kind === "ok") return NextResponse.json(staff.permissions);
  if (staff.kind === "down") {
    return NextResponse.json({ error: SIGN_IN_ERRORS.unavailable }, { status: 503 });
  }
  return NextResponse.json({ error: SIGN_IN_ERRORS.expired }, { status: 401 });
}
