import { notFound, redirect } from "next/navigation";
import { AuthForm } from "../../features/auth/auth-form";
import { appReturnPath } from "../../features/auth/client";
import { registrationEnabled, serverSession } from "../../features/auth/server";

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.ELFI_AUTH_WEB !== "true") notFound();
  const params = await searchParams;
  const target = appReturnPath(params.returnTo);
  const session = await serverSession();
  if (session && session !== "unavailable") redirect(target);
  return (
    <AuthForm
      registration={await registrationEnabled()}
      expired={params.expired === "1"}
      returnPath={target}
    />
  );
}
