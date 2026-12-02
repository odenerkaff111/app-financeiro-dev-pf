import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

const production = process.env.NODE_ENV === 'production';
const cookie = production ? '__Host-kyra-device' : 'kyra-device-dev';
const options = {
  httpOnly: true,
  secure: production,
  sameSite: 'strict' as const,
  path: '/',
  maxAge: 90 * 86400,
};
const answer = (value: object, status = 200) =>
  NextResponse.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  const sameOrigin =
    origin === req.nextUrl.origin ||
    (!!origin &&
      URL.canParse(origin) &&
      new URL(origin).protocol === 'https:' &&
      new URL(origin).host === req.headers.get('host'));
  if (
    !sameOrigin ||
    !req.headers.get('content-type')?.startsWith('application/json')
  )
    return answer({ error: 'Origem inválida.' }, 403);
  const input = await req.json().catch(() => null);
  const previous = req.cookies.get(cookie)?.value ?? null;
  if (!input || !['enroll', 'open', 'forget'].includes(input.action))
    return answer({ error: 'Operação inválida.' }, 400);
  const enroll = input.action === 'enroll',
    forget = input.action === 'forget';
  if (!forget && (typeof input.pin !== 'string' || !/^\d{6}$/.test(input.pin)))
    return answer({ error: 'Use seis dígitos.' }, 400);
  const auth = req.headers.get('authorization');
  if ((enroll || forget) && !auth?.startsWith('Bearer '))
    return answer({ error: 'Entre novamente.' }, 401);
  const handle = enroll ? randomBytes(32).toString('hex') : previous;
  if (!handle && !forget)
    return answer(
      { error: 'Entre com sua conta para cadastrar este dispositivo.' },
      401,
    );
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !key) return answer({ error: 'Desbloqueio indisponível.' }, 503);
  const headers: Record<string, string> = {
    apikey: key,
    'Content-Type': 'application/json',
  };
  if (auth && (enroll || forget)) headers.Authorization = auth;
  const result = await fetch(url + '/rest/v1/rpc/kyra_device_' + input.action, {
    method: 'POST',
    cache: 'no-store',
    headers,
    body: JSON.stringify({
      p_handle: handle,
      ...(!forget && { p_pin: input.pin }),
      ...(enroll && { p_previous: previous }),
    }),
  }).catch(() => null);
  if (!result?.ok)
    return answer(
      { error: 'Não foi possível validar. Tente entrar com sua conta.' },
      result?.status === 401 ? 401 : 503,
    );
  if (forget) {
    const response = answer({ ok: true });
    response.cookies.set(cookie, '', { ...options, maxAge: 0 });
    return response;
  }
  const wrappingKey: unknown = await result.json();
  if (typeof wrappingKey !== 'string' || !/^[0-9a-f]{64}$/.test(wrappingKey))
    return answer(
      {
        error:
          'PIN incorreto ou bloqueado. Após cinco erros, entre com sua conta.',
      },
      401,
    );
  const response = answer({ key: wrappingKey });
  response.cookies.set(cookie, handle!, options);
  return response;
}
