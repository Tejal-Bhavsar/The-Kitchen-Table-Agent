import type { ReactNode } from "react";

/**
 * A fictional contractor website for the live demo (step 11, D-064). The agent
 * reads it like any company site: through the safe fetcher, homepage plus the
 * about and contact pages. Every fact the agent should find is stated plainly,
 * so the demo shows real extraction with real quotes. The company is made up.
 */

export const BASE = "/demo-sites/buckeye-fence";

export const metadata = {
  title: "Buckeye Fence Co · fictional demo site",
  robots: { index: false, follow: false },
};

export function Site({ children }: { children: ReactNode }) {
  return (
    <div style={{ maxWidth: 760, margin: "0 auto", color: "#1d2a1f", lineHeight: 1.6, background: "#ffffff" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 12, borderBottom: "2px solid #2f5d34", paddingBottom: 10 }}>
        <strong style={{ fontSize: 22, color: "#2f5d34" }}>Buckeye Fence Co</strong>
        <nav style={{ display: "flex", gap: 16 }}>
          <a href={BASE}>Home</a>
          <a href={`${BASE}/about`}>About us</a>
          <a href={`${BASE}/contact`}>Contact</a>
        </nav>
      </header>
      <main>{children}</main>
      <footer style={{ marginTop: 40, paddingTop: 10, borderTop: "1px solid #ccd5cc", fontSize: 12, color: "#5b6b5d" }}>
        © Buckeye Fence Co. A fictional business made for a software demo; not a real company.
      </footer>
    </div>
  );
}
