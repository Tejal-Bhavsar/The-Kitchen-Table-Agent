import type { ReactNode } from "react";

export const metadata = {
  title: "Kitchen Table Agent",
  description: "Interview concept for Builder Prime's AI GTM Engineer role. Not a Builder Prime product.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "24px 16px" }}>{children}</body>
    </html>
  );
}
