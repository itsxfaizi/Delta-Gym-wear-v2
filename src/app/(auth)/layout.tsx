import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { Toaster } from "@/components/ui/sonner";

import "../../styles/account.css";

export const dynamic = "force-dynamic";

/** Standalone shell: auth routes keep focused chrome with clear brand & store exit links. */
export default function AuthLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="auth-page" data-route-surface="auth">
      <main className="auth-panel" id="main-content">
        <div className="auth-top-bar">
          <Link className="auth-brand" href="/" aria-label="Delta Gym Wear">
            <Image
              src="/design-reference/assets/delta-logo-dark.svg"
              width={88}
              height={22}
              style={{ height: "auto" }}
              alt="Delta Gym Wear"
              priority
              unoptimized
            />
          </Link>
          <Link className="auth-back-link" href="/shop">
            &larr; Back to shop
          </Link>
        </div>
        {children}
      </main>
      <Toaster position="top-center" />
    </div>
  );
}
