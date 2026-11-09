'use client';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
export function FinanceModeSwitch(){const business=usePathname().startsWith('/empresa');return <nav className="kyra-mode-switch" aria-label="Modo financeiro"><Link href="/" aria-current={!business?'page':undefined}>Pessoa física</Link><Link href="/empresa" aria-current={business?'page':undefined}>Pessoa jurídica</Link></nav>;}
