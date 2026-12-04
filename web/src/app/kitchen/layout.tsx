import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Rondo 廚房" };

export default function KitchenLayout({ children }: { readonly children: ReactNode }) {
  return children;
}
