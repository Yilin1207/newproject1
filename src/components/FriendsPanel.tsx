import { Icon } from "./ui";
import Link from "next/link";

export default function FriendsPanel() {
  return (
    <section className="friends-panel" aria-label="Друзья">
      <div className="friends-heading">
        <div>
          <Icon name="people" className="h-4 w-4" />
          <h2>Друзья</h2>
        </div>
      </div>
      <div className="px-5 py-6 text-center">
        <Link className="button-secondary" href="/coop">Пригласить друга</Link>
        <p className="mt-2 text-xs leading-6 text-muted">
          Создайте комнату и передайте другу её код.
        </p>
      </div>
    </section>
  );
}
