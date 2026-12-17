import { notFound, redirect } from "next/navigation";
import { AuthForm } from "../../features/auth/auth-form";
import { registrationEnabled, serverSession } from "../../features/auth/server";

export default async function Register() {
  if (process.env.ELFI_AUTH_WEB !== "true" || !(await registrationEnabled()))
    notFound();
  const session = await serverSession();
  if (session && session !== "unavailable") redirect("/app");
  return <AuthForm register />;
}
