import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceShell } from "../../components/workspace-shell";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function WorkspaceFixture() {
  if (
    process.env.ELFI_TEST_WORKSPACE_PREVIEW !== "true" ||
    process.env.ELFI_AUTH_WEB === "true" ||
    process.env.NEXT_PUBLIC_ELFI_LOCAL_INFERENCE === "true"
  )
    notFound();
  return <WorkspaceShell />;
}
