"use client";

import { useState } from "react";
import { useAccount } from "./AccountProvider";
import type { GameInvitation } from "@/lib/social-types";

type Props = {
  busy: boolean;
  invite: (friend: string) => void;
  join: (room: Pick<GameInvitation, "code" | "matchId">, resume?: boolean) => void;
};
export default function AccountFriends({ busy, invite, join }: Props) {
  const { account, ready, error, refresh, change } = useAccount();
  const [register, setRegister] = useState(false);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [friend, setFriend] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const disabled = busy || pending;
  async function submit(action: string, username?: string, secret?: string) {
    setProblem("");
    setPending(true);
    try {
      await change(action, username, secret);
      setPassword("");
      setFriend("");
    } catch (e) { setProblem(e instanceof Error ? e.message : "Не удалось выполнить запрос."); }
    finally { setPending(false); }
  }
  return <section id="friends" className="card mx-auto mt-5 max-w-xl space-y-4 p-7">
    <h2 className="text-xl font-semibold">Аккаунт и друзья</h2>
    {(problem || error) && <p role="alert">{problem || error}</p>}
    {!ready ? <button className="button-secondary" onClick={refresh}>Обновить аккаунт</button> : !account ? <>
      <p className="text-sm text-muted">Войдите, чтобы добавлять друзей по логину и приглашать их в игру.</p>
      <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void submit(register ? "register" : "login", login, password); }}>
        <label>Логин<input className="field mt-1" value={login} onChange={e => setLogin(e.target.value)} required minLength={3} maxLength={24} autoComplete="username" autoCapitalize="none" spellCheck={false} /></label>
        {register && <p className="text-xs text-muted">От 3 до 24 букв русского или латинского алфавита, цифр или подчёркиваний.</p>}
        <label>Пароль<input className="field mt-1" type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={register ? 8 : 1} maxLength={128} autoComplete={register ? "new-password" : "current-password"} /></label>
        {register && <p className="text-xs text-muted">Пароль должен содержать не менее 8 символов.</p>}
        <button className="button-primary" disabled={disabled}>{register ? "Зарегистрироваться" : "Войти"}</button>
      </form>
      <button className="button-secondary" disabled={disabled} onClick={() => { setRegister(!register); setProblem(""); }}>{register ? "У меня есть аккаунт" : "Создать аккаунт"}</button>
    </> : <>
      <div className="flex flex-wrap items-center justify-between gap-2"><p>Ваш логин <strong>{account.username}</strong></p>
        <button className="button-secondary" disabled={disabled} onClick={() => submit("logout")}>Выйти из аккаунта</button></div>
      {account.activeRoom && <button className="button-primary" disabled={disabled} onClick={() => join(account.activeRoom!, true)}>Вернуться в свою комнату</button>}
      {account.invitations.map(item => <div key={item.matchId} className="rounded-xl bg-[#edf0e5] p-3">
        <p><strong>{item.from}</strong> приглашает вас в игру</p>
        <button disabled={disabled || !!account.activeRoom} className="button-primary mt-2" onClick={() => join(item)}>Принять приглашение</button>
      </div>)}
      <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void submit("request", friend); }}>
        <label>Логин друга<input className="field mt-1" value={friend} onChange={e => setFriend(e.target.value)} autoCapitalize="none" spellCheck={false} required maxLength={24} /></label>
        <button className="button-secondary" disabled={disabled}>Отправить заявку</button>
      </form>
      {account.incoming.map(name => <div key={name}><p><strong>{name}</strong> хочет добавить вас в друзья</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="button-primary" disabled={disabled} onClick={() => submit("accept", name)}>Принять заявку</button>
          <button className="button-secondary" disabled={disabled} onClick={() => submit("decline", name)}>Отклонить</button>
        </div></div>)}
      {account.outgoing.length > 0 && <p role="status" className="text-sm">Заявки отправлены: {account.outgoing.join(", ")}</p>}
      <h3 className="font-semibold">Мои друзья</h3>
      {account.friends.length === 0 ? <p className="text-sm text-muted">Пока нет добавленных друзей.</p> :
        <ul className="grid gap-2">{account.friends.map(name => <li key={name} className="flex flex-wrap items-center justify-between gap-2">
          <strong>{name}</strong><button className="button-secondary" disabled={disabled || !!account.activeRoom} onClick={() => invite(name)}>Пригласить в игру</button>
        </li>)}</ul>}
    </>}
  </section>;
}
