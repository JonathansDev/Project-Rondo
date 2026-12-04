"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { ConnectionBanner } from "@/components";
import { OrderFlow } from "@/components/OrderFlow";
import { useRondoRealtime } from "@/lib/ws";

const ORDER_PAGE_STYLES = `
.rondo-order-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-block: var(--space-4);
  border-bottom: 1px solid var(--border-secondary);
}

.rondo-order-nav {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.rondo-nav-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--target-min);
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-full);
  border: 1px solid var(--button-tertiary-border);
  background-color: var(--button-tertiary-bg);
  color: var(--button-tertiary-fg);
  font-size: var(--text-label);
  font-weight: var(--weight-medium);
  text-decoration: none;
  white-space: nowrap;
  transition: background-color var(--duration-hover) ease-in-out;
}

.rondo-nav-pill:hover {
  background-color: var(--button-tertiary-hover);
}

.rondo-order-main {
  padding-block: var(--space-5) var(--space-8);
}
`;

export default function CustomerOrderPage() {
  const router = useRouter();
  const handleSnapshot = useCallback(() => {
    // Connection tracking keeps the ConnectionBanner accurate while ordering.
  }, []);

  const { status, reconnect } = useRondoRealtime({
    channel: "customer",
    onSnapshot: handleSnapshot,
  });

  return (
    <div className="surface-public">
      <style>{ORDER_PAGE_STYLES}</style>
      <ConnectionBanner status={status} onRetry={reconnect} />

      <div className="container-public">
        <header className="rondo-order-header">
          <div className="stack-xs">
            <h1 className="text-headline-4">{"點餐"}</h1>
            <p className="text-caption text-tertiary">
              {"選購品項後送出，再到櫃檯依付款碼付現"}
            </p>
          </div>
          <nav className="rondo-order-nav" aria-label="頁面導覽">
            <Link href="/" className="rondo-nav-pill">
              {"首頁"}
            </Link>
            <Link href="/board" className="rondo-nav-pill">
              {"叫號看板"}
            </Link>
          </nav>
        </header>

        <main className="rondo-order-main">
          <OrderFlow
            mode="customer"
            onCustomerOrderSubmitted={() => {
              router.push("/board");
            }}
          />
        </main>
      </div>
    </div>
  );
}
