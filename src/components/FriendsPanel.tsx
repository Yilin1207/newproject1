"use client";

import { useAccount } from "./AccountProvider";
import { Icon } from "./ui";
import Link from "next/link";

export default function FriendsPanel() {
  const { account } = useAccount();
  return (
    <section className="friends-panel" aria-label="Друзья">
      <div className="friends-heading">
        <div>
          <Icon name="people" className="h-4 w-4" />
          <h2>Друзья</h2>
        </div>
      </div>
      <div className="px-5 py-6 text-center">
        <Link className="button-secondary" href="/coop#friends">Аккаунт и друзья</Link>
        <p className="mt-2 text-xs leading-6 text-muted">
          {account ? `Друзей: ${account.friends.length} · Заявок: ${account.incoming.length} · Приглашений: ${account.invitations.length}` : "Создайте аккаунт, чтобы приглашать друзей в игру."}
        </p>
      </div>
    </section>
  );
}
