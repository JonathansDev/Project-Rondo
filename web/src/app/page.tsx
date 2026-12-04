import Link from "next/link";
import { Icon, Lockup } from "@/components";

export default function CustomerHomePage() {
  return (
    <main className="surface-customer c-page c-home">
      <h1 className="sr-only">Rondo</h1>
      <div className="c-home__hero">
        <Lockup variant="home" />
      </div>
      <div className="c-home__actions">
        <Link href="/order" className="c-btn c-btn--clay">
          <Icon name="restaurant" />
          {"開始點餐"}
        </Link>
        <Link href="/board" className="c-btn c-btn--soft">
          <Icon name="confirmation_number" />
          {"查看叫號看板"}
        </Link>
      </div>
    </main>
  );
}
