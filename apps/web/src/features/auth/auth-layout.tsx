import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "../../components/brand";
import "./auth-layout.css";

export function AuthLayout({
  appearance,
  children,
}: {
  appearance: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="auth-experience">
      <div className="auth-illustration">
        <Brand />
        <div className="auth-illustration-copy">
          <p>
            Make room for
            <br />
            curiosity.
          </p>
          <span>Great ideas start with a conversation.</span>
        </div>
      </div>
      <div className="auth-experience-main">
        <header className="auth-experience-nav">
          <Link href="/" className="auth-home-link">
            <span aria-hidden="true">←</span> Back to homepage
          </Link>
          {appearance}
        </header>
        <div className="auth-content">{children}</div>
      </div>
    </main>
  );
}
