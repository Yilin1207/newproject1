import type { Metadata } from "next";
import "./globals.css";
import AccountProvider from "@/components/AccountProvider";
import AppShell from "@/components/AppShell";

export const metadata: Metadata = {
  title: "Наш район",
  description:
    "Наш район — помогайте соседям и готовьтесь к грозе вместе. Демонстрация интерфейса кооперативной игры.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>
        <AccountProvider><AppShell>{children}</AppShell></AccountProvider>
      </body>
    </html>
  );
}
