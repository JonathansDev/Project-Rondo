import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Rondo 點餐" };

export default function OrderLayout({ children }: { readonly children: ReactNode }) {
  return children;
}
