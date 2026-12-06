import { LoginScreen } from "@/components/auth/LoginScreen";

type LoginSearchParams = {
  redirectTo?: string | string[];
  configuration?: string | string[];
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<LoginSearchParams>;
}) {
  // Resolve request values on the server so the initial HTML includes the form.
  const query = await searchParams;
  const requestedRoute = Array.isArray(query.redirectTo)
    ? query.redirectTo[0]
    : query.redirectTo;
  const configuration = Array.isArray(query.configuration)
    ? query.configuration[0]
    : query.configuration;

  return (
    <LoginScreen
      requestedRoute={requestedRoute}
      hasMissingConfiguration={configuration === "missing"}
    />
  );
}
