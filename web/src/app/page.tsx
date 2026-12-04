import Link from "next/link";

const HOME_STYLES = `
.rondo-home-shell {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding-block: var(--space-12);
}

.rondo-home-hero {
  max-width: var(--width-reading);
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

.rondo-home-title {
  font-size: var(--text-display-1);
  line-height: var(--leading-tight);
  font-weight: var(--weight-bold);
  letter-spacing: -0.024em;
  text-wrap: balance;
  color: var(--text-primary);
}

.rondo-home-lead {
  font-size: var(--text-body-large);
  line-height: var(--leading-relaxed);
  color: var(--text-tertiary);
  max-width: 36ch;
}

.rondo-home-actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-3);
  padding-top: var(--space-2);
}

@media (min-width: 640px) {
  .rondo-home-actions {
    flex-direction: row;
    align-items: center;
    gap: var(--space-4);
  }
}

.rondo-home-steps {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border-secondary);
  color: var(--text-secondary);
  font-size: var(--text-caption);
}

@media (prefers-reduced-motion: no-preference) {
  .rondo-home-rise-1,
  .rondo-home-rise-2,
  .rondo-home-rise-3,
  .rondo-home-rise-4 {
    opacity: 0;
    animation:
      rondo-home-rise var(--duration-enter) var(--ease-in-rise) forwards,
      rondo-home-fade var(--duration-enter) var(--ease-in-opacity) forwards;
  }

  .rondo-home-rise-1 {
    animation-delay: 0ms;
  }

  .rondo-home-rise-2 {
    animation-delay: 80ms;
  }

  .rondo-home-rise-3 {
    animation-delay: 160ms;
  }

  .rondo-home-rise-4 {
    animation-delay: 240ms;
  }
}

@keyframes rondo-home-rise {
  from {
    transform: translateY(0.42em);
    filter: blur(4px);
  }
  to {
    transform: translateY(0);
    filter: blur(0);
  }
}

@keyframes rondo-home-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
`;

export default function CustomerHomePage() {
  return (
    <main className="surface-public">
      <style>{HOME_STYLES}</style>
      <div className="container-public rondo-home-shell">
        <section className="rondo-home-hero" aria-labelledby="rondo-home-heading">
          <h1 id="rondo-home-heading" className="rondo-home-title rondo-home-rise-1">
            {"園遊會現場點餐"}
          </h1>
          <p className="rondo-home-lead rondo-home-rise-2">
            {"用手機選好餐點送出後，依付款碼到櫃檯付現，畫面會即時通知您前來取餐。"}
          </p>

          <div className="rondo-home-actions rondo-home-rise-3">
            <Link href="/order" className="rondo-btn rondo-btn--clay rondo-btn--glove-lg">
              {"開始點餐"}
            </Link>
            <Link href="/board" className="rondo-btn rondo-btn--secondary rondo-btn--md">
              {"查看叫號看板"}
            </Link>
          </div>

          <div className="rondo-home-steps rondo-home-rise-4" aria-label="點餐流程說明">
            <span>{"一、選餐取得橙色付款碼"}</span>
            <span aria-hidden="true">{"·"}</span>
            <span>{"二、至櫃檯付現換取綠色取餐碼"}</span>
            <span aria-hidden="true">{"·"}</span>
            <span>{"三、依看板與畫面提示取餐"}</span>
          </div>
        </section>
      </div>
    </main>
  );
}
