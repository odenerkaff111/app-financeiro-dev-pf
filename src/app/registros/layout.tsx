"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export default function RegistrosLayout({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();

  const tabs = [
    { href: "/registros", label: "Movimentações" },
    { href: "/registros/revisao", label: "Revisão diária" },
    { href: "/registros/obrigacoes", label: "Próximas obrigações" },
    { href: "/registros/extrato", label: "Extrato" },
    { href: "/registros/recorrentes", label: "Recorrentes" },
    { href: "/registros/parcelamentos", label: "Parcelamentos" },
    { href: "/registros/planejamentos", label: "Planejamentos" },
  ].map(tab => ({...tab, active: pathname === tab.href}));

  return (
    <div className="space-y-6">
      <div className="-mx-1 overflow-x-auto px-1 pb-1 app-scrollbar-none">
        <nav
          className="mx-auto flex w-max rounded-2xl border border-[#0D1B2A]/10 bg-white p-1.5 shadow-sm"
          aria-label="Seções de movimentações"
        >
          {tabs.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              className={[
                "min-h-11 whitespace-nowrap rounded-xl px-4 py-2.5 text-xs font-semibold transition sm:px-5 sm:text-sm",
                tab.active
                  ? "bg-[#0D1B2A] text-white shadow-sm"
                  : "text-[#3A3A3C]/65 hover:bg-[#F7F5EF] hover:text-[#0D1B2A]",
              ].join(" ")}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
      </div>

      {children}
    </div>
  );
}
