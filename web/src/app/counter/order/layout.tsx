import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Rondo 代客點餐" };

export default function CounterDirectOrderLayout({ children }: { readonly children: ReactNode }) {
  return children;
}
