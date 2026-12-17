import { WorkspaceShell } from "../components/workspace-shell";
import { redirect } from "next/navigation";

export default function Home() {
  if (
    process.env.ELFI_AUTH_WEB === "true" &&
    process.env.NEXT_PUBLIC_ELFI_LOCAL_INFERENCE !== "true"
  )
    redirect("/app");
  return <WorkspaceShell />;
}
