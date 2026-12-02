'use client';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { LockKeyhole } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  clearMemory,
  deviceAction,
  discardVault,
  hasVault,
  isVaultOpen,
  rememberedEmail,
  sealSession,
  tabKey,
  vaultStorage,
} from '@/lib/security/device-vault';

type Mode = 'checking' | 'login' | 'enroll' | 'locked' | 'open';
export function DeviceLock({ children }: { children: ReactNode }) {
  const path = usePathname(),
    [mode, setMode] = useState<Mode>('checking');
  const [pin, setPin] = useState(''),
    [confirm, setConfirm] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const busyRef = useRef(false),
    lockedRef = useRef(false);
  useEffect(() => {
    let mounted = true;
    const recovery = path.startsWith('/auth/definir-senha');
    async function inspect() {
      if (recovery) {
        if (mounted) setMode('login');
        return;
      }
      if (hasVault() && !isVaultOpen()) {
        if (mounted) setMode('locked');
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      if (data.session) setMode(isVaultOpen() ? 'open' : 'enroll');
      else if (path.startsWith('/auth')) setMode('login');
      else window.location.replace('/auth');
    }
    void inspect().catch(() => {
      if (mounted) {
        setMode('locked');
        setError('Não foi possível ler este dispositivo. Entre novamente.');
      }
    });
    return () => {
      mounted = false;
    };
  }, [path]);
  useEffect(() => {
    if (mode !== 'open') return;
    let timer = 0;
    function lock(reloadNow = false) {
      if (lockedRef.current) return;
      lockedRef.current = true;
      document.documentElement.dataset.kyraLocked = 'true';
      clearMemory();
      setMode('locked');
      void supabase.auth.stopAutoRefresh();
      if (reloadNow && !document.hidden) window.location.reload();
    }
    function visibility() {
      if (document.hidden) lock();
      else if (lockedRef.current) window.location.reload();
    }
    function hide() {
      lock();
    }
    function wake(e: PageTransitionEvent) {
      if (e.persisted) lock(true);
    }
    function touch() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lock(true), 5 * 60_000);
    }
    function storage(e: StorageEvent) {
      if (e.key === 'kyra:device:session:v1' && !e.newValue) lock(true);
    }
    touch();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', wake);
    window.addEventListener('storage', storage);
    for (const e of ['pointerdown', 'keydown', 'scroll'])
      window.addEventListener(e, touch, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('storage', storage);
      for (const e of ['pointerdown', 'keydown', 'scroll'])
        window.removeEventListener(e, touch, true);
    };
  }, [mode]);
  useEffect(() => {
    function restore() {
      if (lockedRef.current && !document.hidden) window.location.reload();
    }
    document.addEventListener('visibilitychange', restore);
    window.addEventListener('pageshow', restore);
    return () => {
      document.removeEventListener('visibilitychange', restore);
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    if (!/^\d{6}$/.test(pin) || (mode === 'enroll' && pin !== confirm)) {
      setError('Confira os seis dígitos nos dois campos.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      if (mode === 'enroll') {
        const { data } = await supabase.auth.getSession();
        if (!data.session) throw Error('Entre novamente com sua conta.');
        await deviceAction('enroll', pin, data.session.access_token);
        await sealSession(
          data.session.user.email || '',
          JSON.stringify(data.session),
        );
      } else {
        await deviceAction('open', pin);
        const saved = await vaultStorage.getItem(tabKey);
        if (!saved) throw Error('Sessão expirada. Entre com sua conta.');
        const session = JSON.parse(saved);
        const { error } = await supabase.auth.setSession({
          access_token: session.access_token,
          refresh_token: session.refresh_token,
        });
        if (error) throw Error('Sessão expirada. Entre com sua conta.');
      }
      if (document.hidden) {
        clearMemory();
        setPin('');
        setConfirm('');
        setMode('locked');
        return;
      }
      delete document.documentElement.dataset.kyraLocked;
      lockedRef.current = false;
      setPin('');
      setConfirm('');
      setMode('open');
    } catch (e) {
      if (mode === 'locked') clearMemory();
      setPin('');
      setConfirm('');
      setError(
        e instanceof Error ? e.message : 'Não foi possível desbloquear.',
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  if (mode === 'open' || (mode === 'login' && path.startsWith('/auth')))
    return <div data-kyra-private="true">{children}</div>;
  if (mode === 'checking' || mode === 'login')
    return <main className="device-lock" aria-busy="true" />;
  const enroll = mode === 'enroll';
  return (
    <main className="device-lock">
      <form onSubmit={submit}>
        <LockKeyhole size={28} color="#aa843d" />
        <h1>{enroll ? 'Crie seu PIN' : 'Desbloquear Kyra'}</h1>
        <p>
          {enroll
            ? 'Escolha seis dígitos para abrir a Kyra neste dispositivo.'
            : rememberedEmail()}
        </p>
        <label>
          PIN de seis dígitos
          <input
            type="password"
            disabled={busy}
            inputMode="numeric"
            pattern="[0-9]{6}"
            autoComplete="off"
            maxLength={6}
            required
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        {enroll && (
          <label>
            Confirme o PIN
            <input
              type="password"
              disabled={busy}
              inputMode="numeric"
              pattern="[0-9]{6}"
              autoComplete="off"
              maxLength={6}
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))}
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy}>
          {busy ? 'Validando…' : enroll ? 'Salvar PIN' : 'Desbloquear'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            discardVault();
            window.location.replace('/auth');
          }}
        >
          Entrar com e-mail e senha
        </button>
      </form>
    </main>
  );
}
