import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Rondo 員工登入" };

export default function StaffLayout({ children }: { readonly children: ReactNode }) {
  return children;
}
