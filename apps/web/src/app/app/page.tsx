import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { AccountWorkspace } from "../../features/auth/account-workspace";
import { serverSession, serverSessionCookie } from "../../features/auth/server";
import { appReturnPath } from "../../features/auth/client";
import { WorkspaceLoading } from "../../components/workspace-loading";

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
  const cookie = await serverSessionCookie();
  if (!cookie) redirect(`/login?returnTo=${encodeURIComponent(target)}`);
  return (
    <Suspense fallback={<WorkspaceLoading />}>
      <VerifiedWorkspace cookie={cookie} target={target} />
    </Suspense>
  );
}

async function VerifiedWorkspace({
  cookie,
  target,
}: {
  cookie: string;
  target: string;
}) {
  const session = await serverSession(cookie);
  if (session === "unavailable")
    return (
      <WorkspaceLoading
        failure={
          <>
            <p role="alert">Account access is temporarily unavailable.</p>
            <a href={target}>Try again</a>
          </>
        }
      />
    );
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(target)}`);
  return (
    <AccountWorkspace
      session={session}
      chunkedUploads={process.env.ELFI_AUTH_RELAY_MODE === "remote"}
      initialConversationId={target.split("?conversation=")[1]}
    />
  );
}
