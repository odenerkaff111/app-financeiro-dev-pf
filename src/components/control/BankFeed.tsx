"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useHousehold } from "@/contexts/HouseholdContext";
import { supabase } from "@/lib/supabase";

type Scope = "personal" | "business";
type Category = { id: string; name: string; kind: string };
type Entry = {
  account: string; external: string; name: string; day: string; label: string;
  amount: number; direction: "DEBIT" | "CREDIT"; kind: "BANK" | "CREDIT";
  status: string; decision: string; due: string | null;
  candidates: { id: string; day: string; label: string }[];
};
type Feed = {
  total: number; pending: number; entries: Entry[];
  accounts: { name: string; last: string }[];
  lastRun: { status: string; time: string } | null;
};
const decisionText: Record<string, string> = {
  review: "Para conferir", matched: "Vinculado", imported: "Registrado", ignored: "Ignorado",
  removed: "Removido pelo banco", changed: "Alterado pelo banco", kept: "Revisado",
};
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const timestamp = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const button = "rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium disabled:opacity-40";
const select = "max-w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm";

function Review({ entry, categories, onSave }: { entry: Entry; categories: Category[]; onSave: () => void }) {
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = ["removed", "changed"].includes(entry.decision);
  const canPost = entry.kind === "BANK" && entry.status === "POSTED";
  async function save() {
    const [action, id] = choice.split(":");
    setBusy(true);
    setError("");
    try {
      const result = await supabase.rpc("pf_pluggy_resolve", {
        p_account: entry.account, p_external: entry.external, p_action: action, p_choice: id || null,
        p_amount: entry.amount, p_booked: entry.day, p_label: entry.label,
      });
      if (result.error) throw new Error(result.error.message);
      onSave();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar. Recarregue o extrato.");
    } finally {
      setBusy(false);
    }
  }
  return <details className="mt-1 text-sm">
    <summary className="cursor-pointer font-medium text-[#806022]">Conferir</summary>
    {changed && <p className="my-2">Confira o registro da Kyra antes de concluir a revisão.</p>}
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <select className={select} aria-label="Como registrar esta movimentação" value={choice} onChange={e => setChoice(e.target.value)}>
        <option value="">Escolha o que fazer</option>
        {changed ? <option value="keep">Manter o registro atual e concluir</option> : <>
          {entry.candidates.length > 0 && <optgroup label="Vincular ao registro existente">
            {entry.candidates.map(c => <option key={c.id} value={`link:${c.id}`}>{day(c.day)} · {c.label}</option>)}
          </optgroup>}
          {canPost && <optgroup label={entry.direction === "DEBIT" ? "Registrar nova despesa" : "Registrar nova receita"}>
            {categories.filter(c => c.kind === (entry.direction === "DEBIT" ? "expense" : "income"))
              .map(c => <option key={c.id} value={`post:${c.id}`}>{c.name}</option>)}
          </optgroup>}
          <option value="ignore">Apenas manter no extrato bancário</option>
        </>}
      </select>
      <button type="button" className={button} disabled={!choice || busy} onClick={save}>{busy ? "Salvando…" : "Confirmar"}</button>
    </div>
    {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
  </details>;
}

export function BankFeed({ scope }: { scope: Scope }) {
  const { household, canWrite } = useHousehold();
  return <FeedPanel key={household.id + scope} household={household.id} scope={scope} canWrite={canWrite} />;
}
function FeedPanel({ household, scope, canWrite }: { household: string; scope: Scope; canWrite: boolean }) {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [readAt, setReadAt] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(false);
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    async function read() {
      setLoading(true);
      setError("");
      try {
        const { data, error } = await supabase.rpc("pf_pluggy_feed", {
          p_household: household, p_scope: scope, p_page: page, p_review: review,
        });
        if (!active) return;
        if (error) throw new Error("Não foi possível carregar o extrato bancário.");
        const next: Feed | null = data;
        if (next && !next.entries.length && page > 0) { setPage(page - 1); return; }
        setReadAt(Date.now());
        setFeed(next);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Falha ao carregar o extrato.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void read();
    return () => { active = false; };
  }, [household, scope, page, review, version]);
  useEffect(() => {
    if (!open || !canWrite) return;
    let active = true;
    void Promise.resolve(supabase.from("pf_categories").select("id,name,kind")
      .eq("household_id", household).order("name")).then(({ data }) => {
        if (active && data) setCategories(data);
      });
    return () => { active = false; };
  }, [household, canWrite, open]);

  if (!feed?.accounts.length && !error) return null;
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 text-[#172333]">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="text-left">
        <span className="block font-semibold">Extrato bancário</span>
        {feed && <span className="text-sm text-slate-600">{feed.accounts.length} contas e cartões · {feed.pending} para conferir</span>}
      </button>
      <div className="flex flex-wrap gap-2"><Link href="/registros/revisao" className={button}>Revisão diária</Link><button type="button" className={button} onClick={() => setVersion(v => v + 1)} disabled={loading}>Recarregar</button></div>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    {open && feed && <div className="mt-4">
      <p className="mb-2 text-sm text-slate-600">O extrato chega automaticamente. Em “Para conferir” ficam os lançamentos que precisam de contexto para entrar nos relatórios ou que o banco alterou.</p>
      <ul className="mb-3 space-y-1 text-xs text-slate-600">{feed.accounts.map(a =>
        <li key={a.name}>{a.name} · última leitura {timestamp.format(new Date(a.last))}</li>)}</ul>
      {feed.lastRun && (["error", "partial"].includes(feed.lastRun.status) ||
        (["running", "queued"].includes(feed.lastRun.status) && readAt - Date.parse(feed.lastRun.time) > 600000)) &&
        <p role="status" className="mb-3 text-sm text-amber-800">A última sincronização ficou incompleta. Confira a data de cada conta.</p>}
      <div className="flex gap-2">{[false, true].map(filter =>
        <button key={String(filter)} type="button" aria-pressed={filter === review} className={button}
          disabled={filter === review || loading} onClick={() => { setReview(filter); setPage(0); }}>
          {filter ? "Para conferir" : "Todos"}</button>)}</div>
      {loading ? <p className="py-3 text-sm" role="status">Carregando extrato…</p> : <>
        {!feed.entries.length && <p className="py-3 text-sm">Nenhuma movimentação neste filtro.</p>}
        <ul className="mt-2 divide-y divide-slate-100">{feed.entries.map(e =>
          <li key={e.account + e.external} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-3 text-sm">
            <div className="break-words"><strong>{e.label}</strong><p className="text-xs text-slate-600">{day(e.day)} · {e.name} · {decisionText[e.decision] || e.decision}</p></div>
            <span className="whitespace-nowrap font-semibold">{e.direction === "DEBIT" ? "−" : "+"}{money.format(e.amount)}</span>
            {canWrite && ["review","changed","removed"].includes(e.decision) && <div className="col-span-2">
              <Review entry={e} categories={categories} onSave={() => setVersion(v => v + 1)} /></div>}
          </li>)}</ul>
        {feed.total > 20 && <div className="mt-3 flex items-center justify-between">
          <button className={button} disabled={!page} onClick={() => setPage(p => p - 1)}>Anterior</button>
          <span className="text-xs">{page + 1} de {Math.ceil(feed.total / 20)}</span>
          <button className={button} disabled={(page + 1) * 20 >= feed.total} onClick={() => setPage(p => p + 1)}>Próxima</button></div>}
      </>}
    </div>}
  </section>;
}
