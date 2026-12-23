import type { Metadata } from "next";
import { WorkspaceShell } from "../components/workspace-shell";
import { registrationEnabled } from "../features/auth/server";
import { LandingPage } from "../features/landing/landing-page";
import "./landing.css";

const protectedLocal = process.env.NEXT_PUBLIC_ELFI_LOCAL_INFERENCE === "true";
const title = "ELFI CHAT | Make room for curiosity";
const description =
  "Explore ideas, solve problems, and ask questions about images in your ELFI CHAT workspace.";

export const metadata: Metadata = protectedLocal
  ? { robots: { index: false, follow: false } }
  : {
      title,
      description,
      openGraph: { title, description, siteName: "ELFI CHAT", type: "website" },
    };

export default async function Home() {
  if (protectedLocal) return <WorkspaceShell />;
  const accounts = process.env.ELFI_AUTH_WEB === "true";
  return (
    <LandingPage
      accounts={accounts}
      registration={accounts && (await registrationEnabled())}
    />
  );
}
