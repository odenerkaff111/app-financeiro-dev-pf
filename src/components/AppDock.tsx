'use client';

import Image from 'next/image';
import Link from 'next/link';
import {
  CalendarDays,
  FileText,
  CircleDollarSign,
  HandCoins,
  LayoutDashboard,
  Loader2,
  Power,
  Settings,
  Sparkles,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FinanceModeSwitch } from './FinanceModeSwitch';
import { deviceAction, discardVault } from '@/lib/security/device-vault';
import { supabase } from '@/lib/supabase';

type NavigationItem = {
  href: string;
  label: string;
  compactLabel: string;
  icon: LucideIcon;
  exact?: boolean;
};

const navigationItems: NavigationItem[] = [
  {
    href: '/',
    label: 'Painel',
    compactLabel: 'Painel',
    icon: LayoutDashboard,
    exact: true,
  },
  {
    href: '/contas',
    label: 'Contas e cartões',
    compactLabel: 'Contas',
    icon: WalletCards,
  },
  {
    href: '/registros',
    label: 'Movimentações',
    compactLabel: 'Movimentos',
    icon: CircleDollarSign,
  },
  {
    href: '/dividas',
    label: 'Dívidas',
    compactLabel: 'Dívidas',
    icon: HandCoins,
  },
  {
    href: '/assistente',
    label: 'Assistente',
    compactLabel: 'Assistente',
    icon: Sparkles,
  },
];

export function AppDock() {
  const pathname = usePathname();
  const business = pathname.startsWith('/empresa');
  const items: NavigationItem[] = business
    ? [
        {
          href: '/empresa',
          label: 'Painel PJ',
          compactLabel: 'Painel',
          icon: LayoutDashboard,
          exact: true,
        },
        {
          href: '/empresa/contas',
          label: 'Contas PJ',
          compactLabel: 'Contas',
          icon: WalletCards,
        },
        {
          href: '/empresa/movimentacoes',
          label: 'Movimentações PJ',
          compactLabel: 'Moviment.',
          icon: CircleDollarSign,
        },
        {
          href: '/empresa/notas',
          label: 'Notas fiscais',
          compactLabel: 'Notas',
          icon: FileText,
        },
        {
          href: '/empresa/prazos',
          label: 'Calendário e prazos',
          compactLabel: 'Prazos',
          icon: CalendarDays,
        },
        {
          href: '/empresa/ajustes',
          label: 'Empresa e regularização',
          compactLabel: 'Empresa',
          icon: Settings,
        },
      ]
    : navigationItems;
  const settings = business ? '/empresa/ajustes' : '/configuracoes';
  const links = items.filter((item) => item.href !== settings);
  const [retracted, setRetracted] = useState(false);
  useEffect(() => {
    let last = window.scrollY,
      timer = 0;
    function scroll() {
      const top = Math.max(0, window.scrollY);
      if (Math.abs(top - last) < 2) return;
      setRetracted(top > 30 && top > last);
      last = top;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setRetracted(false), 180);
    }
    window.addEventListener('scroll', scroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', scroll);
      window.clearTimeout(timer);
    };
  }, [pathname]);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const animationFrame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    return () => {
      window.cancelAnimationFrame(animationFrame);
    };
  }, [pathname]);

  function isItemActive(item: NavigationItem) {
    if (item.exact) {
      return pathname === item.href;
    }

    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  async function handleLogout() {
    if (loggingOut) return;

    setLoggingOut(true);

    try {
      const { data } = await supabase.auth.getSession();
      if (data.session)
        await deviceAction(
          'forget',
          undefined,
          data.session.access_token,
        ).catch(() => undefined);
      await supabase.auth.signOut({ scope: 'local' });
    } finally {
      discardVault();
      window.location.replace('/auth');
    }
  }

  function navItem(item: NavigationItem) {
    const active = isItemActive(item),
      Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        scroll={false}
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        title={item.label}
      >
        <Icon size={20} strokeWidth={active ? 2.4 : 1.8} />
        <span>{item.compactLabel}</span>
      </Link>
    );
  }

  return (
    <>
      <header className="kyra-toolbar" data-retracted={retracted}>
        <Link href={business ? '/empresa' : '/'} aria-label="Ir para o painel">
          <Image
            src="/icons/icon-192.png"
            alt=""
            width={34}
            height={34}
            priority
            className="rounded-xl"
          />
        </Link>
        <FinanceModeSwitch />
        <nav className="kyra-desktop-nav" aria-label="Navegação principal">
          {links.map(navItem)}
        </nav>
        <div className="kyra-toolbar-actions">
          <Link
            href={settings}
            aria-label="Configurações"
            aria-current={pathname === settings ? 'page' : undefined}
          >
            <Settings size={20} />
          </Link>
          <button
            type="button"
            aria-label="Sair da conta"
            title="Sair"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            {loggingOut ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <Power size={20} />
            )}
          </button>
        </div>
      </header>
      <nav
        className="kyra-floating-nav"
        data-retracted={retracted}
        aria-label="Navegação principal móvel"
      >
        {links.map(navItem)}
      </nav>
    </>
  );
}
