"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { SocialState } from "@/lib/social-types";

type AccountContextValue = {
  account: SocialState | null;
  ready: boolean;
  error: string;
  refresh: () => Promise<void>;
  change: (action: string, username?: string, password?: string) => Promise<void>;
};
const Context = createContext<AccountContextValue | null>(null);
export function useAccount() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing account provider");
  return value;
}
export default function AccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<SocialState | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const changing = useRef(false);
  const refresh = useCallback(async () => {
    if (changing.current || document.hidden) return;
    const id = ++generation.current;
    try {
      const response = await fetch("/api/account", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (id === generation.current) { setAccount(data.account); setReady(true); setError(""); }
    } catch {
      if (id === generation.current) setError("Не удалось загрузить аккаунт.");
    }
  }, []);
  const signedIn = !!account;
  useEffect(() => {
    const initial = setTimeout(refresh, 0);
    const timer = setInterval(refresh, signedIn ? 4000 : 30000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      clearTimeout(initial);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh, signedIn]);
  async function change(action: string, username?: string, password?: string) {
    changing.current = true;
    generation.current++;
    try {
      const response = await fetch("/api/account", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, username, password }), signal: AbortSignal.timeout(10000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос.");
      setAccount(data.account);
      setReady(true);
      setError("");
    } finally { changing.current = false; }
  }
  return <Context.Provider value={{ account, ready, error, refresh, change }}>{children}</Context.Provider>;
}
