import { leadershipRoles } from '@/lib/auth/permissions';
import { hasGlobalProjectAccess } from '@/lib/auth/projectBranchAccess';
import { employeeBranches } from '@/lib/intake/projectBranch';
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/adminServer";
import { financeRoles, isAppRole, isBranchAccountant, isFinanceRole } from "@/lib/auth/roles";
import {
  authEmailForUsername,
  isValidUsername,
  normalizeUsername,
} from "@/lib/auth/username";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  hasSupabaseServiceRoleKey,
  supabaseServiceRoleError,
} from "@/lib/supabase/config";

const usernameColumnMissingError =
  "Username login is not installed in Supabase yet. Run supabase/manual_sql/20260622_login_username.sql.";

function isMissingUsernameColumn(error: { message?: string; code?: string }) {
  return (
    error.code === "42703" ||
    error.message?.toLowerCase().includes("profiles.username does not exist") ||
    error.message?.toLowerCase().includes("column profiles.username does not exist") ||
    error.message?.toLowerCase().includes("could not find the 'username' column")
  );
}

export async function GET() {
  const roleCheck = await requireRole([...leadershipRoles, "HR"]);

  if (!roleCheck.ok) {
    return NextResponse.json(
      { error: roleCheck.error },
      { status: roleCheck.status },
    );
  }

  if (!hasSupabaseServiceRoleKey()) {
    return NextResponse.json(
      { error: supabaseServiceRoleError },
      { status: 500 },
    );
  }

  const admin = createAdminClient(roleCheck.user.id);
  const directoryBranch = roleCheck.profile?.branch;
  if (!hasGlobalProjectAccess(roleCheck.role) && !employeeBranches.some(branch => branch === directoryBranch)) {
    return NextResponse.json({ users: [] }, { headers: { "Cache-Control": "private, no-store" } });
  }
  let directory = admin
    .from("profiles")
    .select("id, email, username, full_name, role, branch, status, is_active, created_at, updated_at")
    .order("created_at", { ascending: false });
  if (!hasGlobalProjectAccess(roleCheck.role)) directory = directory.eq("branch", directoryBranch);
  const { data, error } = await directory;

  if (error) {
    if (isMissingUsernameColumn(error)) {
      let fallbackDirectory = admin
        .from("profiles")
        .select("id, email, full_name, role, branch, status, is_active, created_at, updated_at")
        .order("created_at", { ascending: false });
      if (!hasGlobalProjectAccess(roleCheck.role)) fallbackDirectory = fallbackDirectory.eq("branch", directoryBranch);
      const { data: fallbackData, error: fallbackError } = await fallbackDirectory;

      if (fallbackError) {
        return NextResponse.json({ error: fallbackError.message }, { status: 500 });
      }

      return NextResponse.json({
        users: (fallbackData ?? []).map((user) => ({
          ...user,
          username: null,
        })),
        warning: usernameColumnMissingError,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }

    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ users: data ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const roleCheck = await requireRole(["Admin", "HR"]);

  if (!roleCheck.ok) {
    return NextResponse.json(
      { error: roleCheck.error },
      { status: roleCheck.status },
    );
  }

  if (!hasSupabaseServiceRoleKey()) {
    return NextResponse.json(
      { error: supabaseServiceRoleError },
      { status: 500 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
    username?: unknown;
    password?: unknown;
    role?: unknown;
    fullName?: unknown;
    branch?: unknown;
  } | null;
  const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
  const username = typeof body?.username === "string" ? normalizeUsername(body.username) : "";
  const email = authEmailForUsername(username);
  const password = typeof body?.password === "string" ? body.password : "";
  const role = isAppRole(body?.role) ? body.role : null;

  if (!fullName || fullName.length > 150 || !username || password.length < 8 || !role || !["Admin","HR","Sales Director","CEO","Company Owner","Sales Manager","Branch Manager","Indoor Sales","Outdoor Sales","Operations Manager","Project Manager","Project Engineer",...financeRoles].includes(role)) {
    return NextResponse.json(
      { error: "Enter employee name, username, role, and a password of at least 8 characters." },
      { status: 400 },
    );
  }

  const globalRole = hasGlobalProjectAccess(role);
  const financeRole = isFinanceRole(role);
  const centralFinanceRole = financeRole && !isBranchAccountant(role);
  if (roleCheck.role !== "Admin" && financeRole) {
    return NextResponse.json({ error: "Only Admin can create Finance department accounts." }, { status: 403 });
  }
  if (roleCheck.role !== "Admin" && globalRole) {
    return NextResponse.json({ error: "Only Admin can create accounts with access to all branches." }, { status: 403 });
  }
  const requestedBranch = body?.branch === "" || body?.branch == null ? null : body.branch;
  const branch = globalRole || centralFinanceRole ? null : roleCheck.role === "Admin" ? requestedBranch : roleCheck.profile?.branch ?? null;
  const centralEngineer = role === 'Project Engineer' && roleCheck.role === 'Admin' && branch === null;
  if (!globalRole && !centralFinanceRole && !centralEngineer && !employeeBranches.some(value => value === branch)) {
    return NextResponse.json({ error: "Choose Karkh, Rasafa or Najaf." }, { status: 400 });
  }
  if (roleCheck.role !== "Admin" && requestedBranch !== null && requestedBranch !== branch) {
    return NextResponse.json({ error: "Only Admin can assign employee branches." }, { status: 403 });
  }

  if (!isValidUsername(username)) {
    return NextResponse.json(
      {
        error:
          "Username must be 3-64 lowercase letters, numbers, dots, dashes, or underscores.",
      },
      { status: 400 },
    );
  }

  if (roleCheck.role !== "Admin" && (role === "Admin" || role === "Company Owner")) {
    return NextResponse.json(
      { error: "Only Admin can create Admin or Company Owner users." },
      { status: 403 },
    );
  }

  const admin = createAdminClient(roleCheck.user.id);
  if (role === 'Project Engineer') {
    const readiness = await admin.from('skylight_engineer_routing').select('scope_key').limit(1);
    if (readiness.error) return NextResponse.json({ error: 'Apply the Project Engineer dashboard database update before adding engineers.' }, { status: 503 });
  }
  if (financeRole) {
    const readiness = await admin.rpc("finance_workflow_ready", {});
    if (readiness.error || readiness.data !== true) return NextResponse.json({ error: "Apply the Finance database migrations before adding Finance users." }, { status: 503 });
    if (isBranchAccountant(role)) {
      const branchReadiness = await admin.rpc("accountant_branch_access_ready", {});
      if (branchReadiness.error || branchReadiness.data !== true) return NextResponse.json({ error: "Apply the accountant branch access database migration before adding accountants." }, { status: 503 });
    }
  }
  if (role === "Company Owner") {
    const readiness = await admin.rpc("company_owner_ready", {});
    if (readiness.error || readiness.data !== true) return NextResponse.json({error:"Apply the Company Owner database migrations before adding owner accounts."}, {status:503});
  }
  if (role === "Sales Director" || role === "CEO") {
    const readiness = await admin.rpc("sales_leadership_ready", {});
    if (readiness.error || readiness.data !== true) {
      return NextResponse.json({error:"Apply the sales leadership database migrations before adding Sales Director or CEO accounts."}, {status:503});
    }
  }
  if (role === "Operations Manager" || role === "Project Manager") {
    const privacy = await admin.rpc("commercial_privacy_ready", {});
    if (privacy.error || privacy.data !== true) return NextResponse.json({error:"Apply the commercial privacy database migration before adding manager accounts."}, {status:503});
  }
  const { data: existingUsername, error: usernameError } = await admin
    .from("profiles")
    .select("id")
    .eq("username", username)
    .maybeSingle();

  if (usernameError) {
    if (isMissingUsernameColumn(usernameError)) {
      return NextResponse.json(
        { error: usernameColumnMissingError },
        { status: 500 },
      );
    }

    return NextResponse.json({ error: usernameError.message }, { status: 500 });
  }

  if (existingUsername) {
    return NextResponse.json(
      { error: "Username already exists." },
      { status: 409 },
    );
  }

  const { data: created, error: createError } =
    await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        role,
        full_name: fullName || undefined,
        username,
        branch,
        requires_password_change: false,
      },
    });

  if (createError || !created.user) {
    return NextResponse.json(
      { error: createError?.message ?? "Unable to create user." },
      { status: 500 },
    );
  }

  const { error: profileError } = await admin.from("profiles").upsert(
    {
      id: created.user.id,
      email: email.toLowerCase(),
      username,
      full_name: fullName || null,
      branch,
      role,
      status: "Active",
      is_active: true,
    },
    { onConflict: "id" },
  );

  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id);
    if (isMissingUsernameColumn(profileError)) {
      return NextResponse.json(
        { error: usernameColumnMissingError },
        { status: 500 },
      );
    }

    return NextResponse.json(
      { error: profileError.message },
      { status: 500 },
    );
  }

  return NextResponse.json(
    { user: { id: created.user.id, username, full_name: fullName, role, branch } },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const actor = await requireRole(["Admin", "HR"]);
  if (!actor.ok) return NextResponse.json({ error: actor.error }, { status: actor.status });
  if (!hasSupabaseServiceRoleKey()) {
    return NextResponse.json({ error: supabaseServiceRoleError }, { status: 503 });
  }
  const body = (await request.json().catch(() => null)) as {
    id?: unknown; action?: unknown; password?: unknown; fullName?: unknown;
    username?: unknown; role?: unknown; isActive?: unknown; updatedAt?: unknown; branch?: unknown;
  } | null;
  if (!body || typeof body.id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id)) {
    return NextResponse.json({ error: "Employee is required." }, { status: 400 });
  }
  const admin = createAdminClient(actor.user.id);

  // Password resets are a separate action: a profile save never changes Auth
  // credentials, and a failed reset never silently saves part of a profile edit.
  if (body.action === "reset-password") {
    if (actor.role !== "Admin") {
      return NextResponse.json({ error: "Only Admin can reset employee passwords." }, { status: 403 });
    }
    if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) {
      return NextResponse.json({ error: "Enter a new password of 8–128 characters." }, { status: 400 });
    }
    const { data: employee, error: lookupError } = await admin.from("profiles")
      .select("id").eq("id", body.id).maybeSingle();
    if (lookupError) return NextResponse.json({ error: "Unable to load employee." }, { status: 500 });
    if (!employee) return NextResponse.json({ error: "Employee not found." }, { status: 404 });
    const { error } = await admin.auth.admin.updateUserById(employee.id, { password: body.password });
    if (error) {
      return NextResponse.json({ error: "Unable to reset password. Use a different password and try again." }, { status: 400 });
    }
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  }
  if (body.action !== "update-profile") {
    return NextResponse.json({ error: "Invalid employee action." }, { status: 400 });
  }
  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  const username = typeof body.username === "string" ? normalizeUsername(body.username) : "";
  if (!fullName || fullName.length > 150 || !isValidUsername(username) ||
      (!isAppRole(body.role) && body.role !== "Sales User") || typeof body.isActive !== "boolean" ||
      typeof body.updatedAt !== "string" || !Number.isFinite(Date.parse(body.updatedAt))) {
    return NextResponse.json({ error: "Enter a valid employee name, username, role and status." }, { status: 400 });
  }
  if (actor.role !== "Admin" && hasGlobalProjectAccess(body.role)) {
    return NextResponse.json({ error: "Only Admin can assign roles with access to all branches." }, { status: 403 });
  }
  const financeRole = isFinanceRole(body.role);
  const centralFinanceRole = financeRole && !isBranchAccountant(body.role);
  if (actor.role !== "Admin" && financeRole) {
    return NextResponse.json({ error: "Only Admin can assign Finance department roles." }, { status: 403 });
  }
  const hasBranch = Object.hasOwn(body, "branch") || financeRole;
  const branch = hasGlobalProjectAccess(body.role) || centralFinanceRole ? null : body.branch === "" || body.branch == null ? null : body.branch;
  if (hasBranch && actor.role !== "Admin") {
    return NextResponse.json({ error: "Only Admin can assign employee branches." }, { status: 403 });
  }
  const centralEngineer = body.role === 'Project Engineer' && branch === null;
  if (hasBranch && !hasGlobalProjectAccess(body.role) && !centralFinanceRole && !centralEngineer && !employeeBranches.some(value => value === branch)) {
    return NextResponse.json({ error: "Choose Karkh, Rasafa or Najaf." }, { status: 400 });
  }
  if (financeRole) {
    const readiness = await admin.rpc("finance_workflow_ready", {});
    if (readiness.error || readiness.data !== true) return NextResponse.json({ error: "Apply the Finance database migrations before assigning Finance roles." }, { status: 503 });
    if (isBranchAccountant(body.role)) {
      const branchReadiness = await admin.rpc("accountant_branch_access_ready", {});
      if (branchReadiness.error || branchReadiness.data !== true) return NextResponse.json({ error: "Apply the accountant branch access database migration before assigning accountants." }, { status: 503 });
    }
  }
  if (body.role === 'Project Engineer') {
    const readiness = await admin.from('skylight_engineer_routing').select('scope_key').limit(1);
    if (readiness.error) return NextResponse.json({ error: 'Apply the Project Engineer dashboard database update before assigning engineer roles.' }, { status: 503 });
  }
  const args = {
    p_actor: actor.user.id, p_employee: body.id, p_expected_updated_at: body.updatedAt,
    p_full_name: fullName, p_username: username, p_role: body.role, p_is_active: body.isActive,
  };
  const { data, error } = hasBranch
    ? await admin.rpc("update_employee_profile_with_branch", { ...args, p_branch: branch })
    : await admin.rpc("update_employee_profile", args);
  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: "Username already exists." }, { status: 409 });
    if (error.code === "PGRST202" || error.code === "42883") {
      return NextResponse.json({ error: "Apply the employee editing database migration before saving changes." }, { status: 503 });
    }
    const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : (error.code === "40001" || error.code === "PT409") ? 409 : error.code === "22023" ? 400 : 500;
    return NextResponse.json({ error: status === 500 ? "Unable to update employee. Please try again." : error.message }, { status });
  }
  return NextResponse.json({ user: data }, { headers: { "Cache-Control": "no-store" } });
}
