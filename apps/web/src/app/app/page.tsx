import { notFound, redirect } from "next/navigation";
import { AccountWorkspace } from "../../features/auth/account-workspace";
import { serverSession } from "../../features/auth/server";
import { appReturnPath } from "../../features/auth/client";

export default async function PrivateWorkspace({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.ELFI_AUTH_WEB !== "true") notFound();
  const { conversation } = await searchParams;
  const target = appReturnPath(
    typeof conversation === "string"
      ? `/app?conversation=${conversation}`
      : undefined,
  );
  const session = await serverSession();
  if (session === "unavailable")
    return (
      <main className="auth-page">
        <section className="auth-panel">
          <h1>Workspace unavailable</h1>
          <p role="alert">
            Account access is temporarily unavailable. Refresh to try again.
          </p>
        </section>
      </main>
    );
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(target)}`);
  return <AccountWorkspace session={session} />;
}
