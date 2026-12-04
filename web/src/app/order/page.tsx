"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { ConnectionBanner, CustomerBar } from "@/components";
import { OrderFlow } from "@/components/OrderFlow";
import { useRondoRealtime } from "@/lib/ws";

export default function CustomerOrderPage() {
  const router = useRouter();
  const handleSnapshot = useCallback(() => {
    // Connection tracking keeps the ConnectionBanner accurate while ordering.
  }, []);

  const { status, reconnect } = useRondoRealtime({
    channel: "board",
    onSnapshot: handleSnapshot,
  });

  return (
    <div className="surface-customer c-page">
      <ConnectionBanner status={status} onRetry={reconnect} />
      <CustomerBar switchHref="/board" switchLabel="看板" switchIcon="confirmation_number" />
      <main className="c-col">
        <OrderFlow
          mode="customer"
          onCustomerOrderSubmitted={() => {
            router.push("/board");
          }}
        />
      </main>
    </div>
  );
}
