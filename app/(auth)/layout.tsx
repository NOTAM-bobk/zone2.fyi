import type { Viewport } from "next";
import type { ReactNode } from "react";
import "./auth.css";

// The sign-in pages use the ivory paper surface, so browser chrome and
// native controls match them even when the app theme is dark. Type comes
// from the root layout's Geist, the same face as the rest of the app.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#faf9f5",
  colorScheme: "light",
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="auth-root">{children}</div>;
}
