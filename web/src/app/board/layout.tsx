import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Rondo 叫號看板" };

export default function BoardLayout({ children }: { readonly children: ReactNode }) {
  return children;
}
