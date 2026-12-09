import { NextResponse, type NextRequest } from "next/server";
import { supportsOfflineWorkspace } from '@/lib/offline/device';
import { isActiveSystemRoute } from "@/lib/systemScope";
import { usesMobileWorkspace, isMobileWorkspaceRoute } from "@/lib/auth/mobileAccess";
import {
  canAccessRoute,
  defaultRouteForRole,
  type AppRole,
} from "@/lib/auth/permissions";
import { isFinanceRole, normalizeAppRole } from "@/lib/auth/roles";
import { hasSupabaseConfig } from "@/lib/supabase/config";
import { createProxyClient } from "@/lib/supabase/proxy";

const publicRoutes = ["/login", "/auth/callback", "/mobile-required"];
const supabaseAuthCookiePattern = /^sb-.+-auth-token(?:\.\d+)?$/;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPublicRoute(pathname: string) {
  return publicRoutes.some((route) => pathname.startsWith(route));
}

function isInvalidRefreshTokenError(error: { message?: string } | null) {
  return error?.message?.toLowerCase().includes("invalid refresh token") === true;
}

function clearSupabaseAuthCookies(request: NextRequest, response: NextResponse) {
  request.cookies
    .getAll()
    .filter((cookie) => supabaseAuthCookiePattern.test(cookie.name))
    .forEach((cookie) => {
      response.cookies.delete(cookie.name);
    });

  return response;
}

function measurementProjectIdFromPath(pathname: string) {
  const [, section, projectId] = pathname.split("/");

  return section === "site-measurements" && uuidPattern.test(projectId ?? "")
    ? projectId
    : null;
}

async function publicWorkspaceResponse(request: NextRequest) {
  if (!hasSupabaseConfig()) return NextResponse.next();
  const { supabase, response } = createProxyClient(request);
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    const { data: profile } = await supabase.from('profiles').select('role,is_active,status').eq('id', user.id).single();
    if (profile?.is_active === true && profile.status !== 'Inactive' && isFinanceRole(normalizeAppRole(profile.role))) {
      return NextResponse.redirect(new URL('/finance', request.url));
    }
  }
  return response;
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (pathname === "/mobile-required") return NextResponse.redirect(new URL("/dashboard", request.url));
  // The standalone calculator uses local inputs only and does not need a session.
  // Keep this exact exception ahead of both retired-page and authentication checks.
  if (pathname === "/skylight") {
    const response = await publicWorkspaceResponse(request);
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return response;
  }
  if (pathname === "/offline" && !supportsOfflineWorkspace(request.headers)) return NextResponse.redirect(new URL('/dashboard', request.url));
  if (pathname === "/offline") return publicWorkspaceResponse(request);
  if (pathname === "/sw.js") return NextResponse.next();
  // Retired pages cannot expose the old UI, even through saved URLs.
  if (pathname !== '/admin/chat' && !isActiveSystemRoute(pathname) && !["/login", "/auth/callback", "/auth/logout", "/mobile-required"].includes(pathname)) {
    return NextResponse.redirect(new URL("/intake", request.url));
  }
  if (pathname === "/unauthorized") return NextResponse.next();

  if (!hasSupabaseConfig()) {
    if (isPublicRoute(pathname) || pathname === "/unauthorized") {
      return NextResponse.next();
    }

    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirectTo", pathname);
    loginUrl.searchParams.set("configuration", "missing");
    return NextResponse.redirect(loginUrl);
  }

  const { supabase, response } = createProxyClient(request);
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (isInvalidRefreshTokenError(userError)) {
    if (isPublicRoute(pathname)) {
      return clearSupabaseAuthCookies(request, response);
    }

    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirectTo", pathname);
    return clearSupabaseAuthCookies(
      request,
      NextResponse.redirect(loginUrl),
    );
  }

  if (isPublicRoute(pathname)) {
    if (!user || pathname !== "/login") {
      return response;
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, is_active, status")
      .eq("id", user.id)
      .single();
    const profileData = profile as unknown as {
      role: AppRole | "Sales User" | null;
      is_active?: boolean | null;
      status?: string | null;
    } | null;
    const role =
      profileData?.is_active !== true || profileData?.status === "Inactive"
        ? null
        : user.email?.toLowerCase() === "admin@alumex.com"
          ? "Admin"
          : normalizeAppRole(profileData?.role);

    return NextResponse.redirect(new URL(defaultRouteForRole(role), request.url));
  }

  if (!user) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirectTo", pathname);
    return NextResponse.redirect(loginUrl);
  }

  const isAdminEmail = user.email?.toLowerCase() === "admin@alumex.com";
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active, status")
    .eq("id", user.id)
    .single();
  const profileData = profile as unknown as {
    role: AppRole | "Sales User" | null;
    is_active?: boolean | null;
    status?: string | null;
  } | null;
  const isInactive =
    profileData?.is_active !== true || profileData?.status === "Inactive";
  const role =
    isInactive
      ? null
      : isAdminEmail
        ? "Admin"
      : normalizeAppRole(profileData?.role);

  if (pathname === "/auth/logout") return response;
  // Chat monitoring uses a separate explicit permission, including delegated roles.
  if (pathname === '/admin/chat') {
    const { data, error } = await supabase.rpc('chat_bootstrap');
    if (error || (!data?.canMonitor && !data?.canManage)) return NextResponse.redirect(new URL('/unauthorized', request.url));
    return response;
  }
  if (isFinanceRole(role) && !canAccessRoute(pathname, role)) return NextResponse.redirect(new URL('/finance', request.url));
  if (usesMobileWorkspace(role, request.headers) && !isMobileWorkspaceRoute(pathname)) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  if (pathname === "/") {
    return NextResponse.redirect(new URL(defaultRouteForRole(role), request.url));
  }

  const measurementProjectId = measurementProjectIdFromPath(pathname);

  if (
    measurementProjectId &&
    (role === "Project Engineer" || role === "Site Engineer")
  ) {
    const { data: assignedProject } = await supabase
      .from("projects")
      .select("project_engineer_id, site_engineer_id")
      .eq("id", measurementProjectId)
      .maybeSingle();
    const projectAssignment = assignedProject as {
      project_engineer_id: string | null;
      site_engineer_id: string | null;
    } | null;
    const canOpenAssignedMeasurement =
      (role === "Project Engineer" &&
        projectAssignment?.project_engineer_id === user.id) ||
      (role === "Site Engineer" &&
        projectAssignment?.site_engineer_id === user.id);

    if (canOpenAssignedMeasurement) {
      return response;
    }
  }

  if (!canAccessRoute(pathname, role)) {
    return NextResponse.redirect(new URL("/unauthorized", request.url));
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
