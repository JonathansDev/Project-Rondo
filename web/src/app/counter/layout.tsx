import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Rondo 櫃檯" };

export default function CounterLayout({ children }: { readonly children: ReactNode }) {
  return children;
}
