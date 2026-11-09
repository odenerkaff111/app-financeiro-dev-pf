"use client";

import Link from "next/link";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ArrowRightLeft,
  CircleDollarSign,
  CreditCard,
  Landmark,
  Loader2,
  Pencil,
  PiggyBank,
  Plus,
  Search,
  SlidersHorizontal,
  RotateCcw,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
  type LucideIcon,
  HandCoins,
} from "lucide-react";
import {
  format,
  isSameMonth,
  isSameWeek,
  isSameYear,
  parseISO,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import { supabase, getSessionOnce } from "@/lib/supabase";
import { useHousehold } from "@/contexts/HouseholdContext";
import { UnifiedFinancialEntryModal } from "@/components/finance/UnifiedFinancialEntryModal";
import { KyraSelect } from "@/components/ui/KyraSelect";
import { BottomSheet } from "@/components/ui/BottomSheet";

type AccountType =
  | "checking"
  | "savings"
  | "cash"
  | "wallet"
  | "credit_card"
  | "investment";

type TransactionType =
  | "income"
  | "expense"
  | "transfer"
  | "investment_contribution"
  | "investment_withdrawal";

type TransactionStatus =
  | "planned"
  | "paid"
  | "overdue"
  | "cancelled";

type TransactionSource =
  | "manual"
  | "ai"
  | "open_finance"
  | "import";

type CategoryKind =
  | "income"
  | "expense"
  | "debt"
  | "investment";

type Account = {
  id: string;
  household_id: string;
  owner_user_id: string | null;
  name: string;
  institution_name: string | null;
  type: AccountType;
  balance: number | string;
  is_active: boolean;
};

type Category = {
  id: string;
  household_id: string;
  name: string;
  kind: CategoryKind;
  group_type: string;
};

type Transaction = {
  id: string;
  household_id: string;
  account_id: string | null;
  destination_account_id: string | null;
  category_id: string | null;
  debt_id: string | null;
  created_by: string;
  responsible_user_id: string | null;
  type: TransactionType;
  status: TransactionStatus;
  description: string;
  merchant: string | null;
  amount: number | string;
  original_amount: number | string | null;
  occurred_on: string;
  due_date: string | null;
  paid_at: string | null;
  installment_group_id: string | null;
  installment_number: number | null;
  installment_total: number | null;
  recurrence_key: string | null;
  source: TransactionSource;
  notes: string | null;
  metadata: Record<string, unknown> | null;
  card_statement_id: string | null;
  card_forecast: boolean;
  created_at: string;
  updated_at: string;
};

type TransactionForm = {
  type: TransactionType;
  status: TransactionStatus;
  description: string;
  merchant: string;
  amount: string;
  account_id: string;
  destination_account_id: string;
  category_id: string;
  occurred_on: string;
  due_date: string;
  notes: string;
};

type TypeOption = {
  value: TransactionType;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
};


const TYPE_OPTIONS: TypeOption[] = [
  {
    value: "income",
    label: "Receita",
    shortLabel: "Entrada",
    icon: TrendingUp,
  },
  {
    value: "expense",
    label: "Despesa",
    shortLabel: "Saída",
    icon: TrendingDown,
  },
  {
    value: "transfer",
    label: "Transferência",
    shortLabel: "Transferência",
    icon: ArrowRightLeft,
  },
  {
    value: "investment_contribution",
    label: "Aporte em investimento",
    shortLabel: "Aporte",
    icon: PiggyBank,
  },
  {
    value: "investment_withdrawal",
    label: "Resgate de investimento",
    shortLabel: "Resgate",
    icon: TrendingUp,
  },
];


const MERCHANT_OPTIONS = [
  // Pessoas para quem existem dívidas pessoais
  "SAMUEL",
  "VALDETE",
  "GU",
  "DIRCE",
  "ATLIMARJOM",
  "MARCELA",
  "JOSÉ GERALDO",
  "MARIA",
  "VANDA",
  "Mary",

  // Moradia e contas da casa
  "Sr. Jurandir",
  "Copasa",
  "Cemig",
  "Vanete",

  // Educação
  "Ipê Amarelo",

  // Renda
  "Power of Data",

  // Supermercados e compras
  "Supernosso",
  "Verdemar",
  "ABC",
  "Atacadão",
  "Mercado Livre",
  "Amazon",

  // Cuidados pessoais e saúde
  "Ricoy Barber",
  "Allp Fit",

  // Transporte e financiamento
  "Uber",
  "BV",

  // Investimentos
  "Rico",

  // Empréstimos e crédito
  "Blipay",
  "Ágil",
  "Zippi",
  "Brasilcard",
  "Facio",
].sort((first, second) =>
  first.localeCompare(second, "pt-BR"),
);

function getToday() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function getMonthKey(offset = 0) {
  const reference = new Date();
  reference.setDate(1);
  reference.setMonth(reference.getMonth() + offset);
  return `${reference.getFullYear()}-${String(reference.getMonth() + 1).padStart(2, "0")}`;
}

function createEmptyForm(): TransactionForm {
  const today = getToday();

  return {
    type: "expense",
    status: "paid",
    description: "",
    merchant: "",
    amount: "",
    account_id: "",
    destination_account_id: "",
    category_id: "",
    occurred_on: today,
    due_date: today,
    notes: "",
  };
}


function parseAmount(value: string) {
  const trimmedValue = value.trim();

  if (!trimmedValue) {
    return Number.NaN;
  }

  const normalizedValue = trimmedValue.includes(",")
    ? trimmedValue
        .replace(/\./g, "")
        .replace(",", ".")
    : trimmedValue;

  return Number(normalizedValue);
}

function formatCurrency(value: number | string | null) {
  const numberValue = Number(value ?? 0);

  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(
    Number.isFinite(numberValue)
      ? numberValue
      : 0,
  );
}

function formatDate(value: string | null) {
  if (!value) {
    return "—";
  }

  try {
    return format(parseISO(value), "dd/MM/yyyy", {
      locale: ptBR,
    });
  } catch {
    return value;
  }
}

function formatDateTime(value: string | null) {
  if (!value) {
    return "—";
  }

  try {
    return format(parseISO(value), "dd/MM/yyyy HH:mm", {
      locale: ptBR,
    });
  } catch {
    return value;
  }
}

function getRealMovementDate(transaction: Transaction) {
  if (transaction.status === "paid") {
    return transaction.paid_at?.slice(0, 10) ?? transaction.occurred_on;
  }

  return transaction.created_at.slice(0, 10);
}

function getPeriodReferenceDate(transaction: Transaction) {
  const effectiveStatus = getEffectiveStatus(transaction);

  if (effectiveStatus === "planned" || effectiveStatus === "overdue") {
    return transaction.due_date ?? transaction.created_at.slice(0, 10);
  }

  return transaction.paid_at?.slice(0, 10) ?? transaction.occurred_on;
}

function getTypeOption(type: TransactionType | string): TypeOption {
  if (String(type) === "loan_given") return {value:"expense",label:"Emprestimo concedido",shortLabel:"Valor a receber",icon:ArrowRightLeft};
  if (String(type) === "loan_repayment") return {value:"income",label:"Devolucao de emprestimo",shortLabel:"Principal recebido",icon:ArrowRightLeft};

  if (type === "debt_payment") {
    return {
      value: "expense",
      label: "Pagamento de dívida",
      shortLabel: "Saída",
      icon: TrendingDown,
    };
  }

  if (type === "debt_received") {
    return {
      value: "income",
      label: "Empréstimo recebido",
      shortLabel: "Empréstimo",
      icon: HandCoins,
    };
  }

  return (
    TYPE_OPTIONS.find(
      (option) => option.value === type,
    ) ?? TYPE_OPTIONS[0]
  );
}

function getEffectiveStatus(
  transaction: Transaction,
): TransactionStatus {
  const today = getToday();

  if (
    transaction.status === "planned" &&
    transaction.due_date &&
    transaction.due_date < today
  ) {
    return "overdue";
  }

  return transaction.status;
}

function getStatusLabel(status: TransactionStatus) {
  const labels: Record<TransactionStatus, string> = {
    planned: "Planejado",
    paid: "Realizado",
    overdue: "Atrasado",
    cancelled: "Cancelado",
  };

  return labels[status];
}

function getStatusClasses(status: TransactionStatus) {
  const classes: Record<TransactionStatus, string> = {
    planned: "bg-amber-50 text-amber-700",
    paid: "bg-emerald-50 text-emerald-700",
    overdue: "bg-red-50 text-red-700",
    cancelled: "bg-gray-100 text-gray-500",
  };

  return classes[status];
}

function getAmountClasses(type: TransactionType | string) {
  if (type === "income" || type === "debt_received") {
    return "text-emerald-700";
  }

  if (type === "expense" || type === "debt_payment") {
    return "text-red-700";
  }

  return "text-[#0D1B2A]";
}

function getAmountPrefix(type: TransactionType | string) {
  if (type === "income" || type === "debt_received") {
    return "+";
  }

  if (type === "expense" || type === "debt_payment") {
    return "−";
  }

  return "";
}

export default function TransactionsPage() {
  const { household, canWrite } = useHousehold();

  const [transactions, setTransactions] = useState<
    Transaction[]
  >([]);

  const [accounts, setAccounts] = useState<Account[]>(
    [],
  );

  const [categories, setCategories] = useState<
    Category[]
  >([]);

  const [currentUserId, setCurrentUserId] = useState<
    string | null
  >(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [pageError, setPageError] = useState<
    string | null
  >(null);

  const [modalError, setModalError] = useState<
    string | null
  >(null);

  const [modalOpen, setModalOpen] = useState(false);

  const [unifiedModalOpen, setUnifiedModalOpen] = useState(false);

  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction | null>(null);

  const [form, setForm] = useState<TransactionForm>(
    createEmptyForm(),
  );

  const [search, setSearch] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);

  const [periodFilter, setPeriodFilter] = useState<
    "week" | "month" | "next_month" | "year" | "custom" | "all"
  >("month");
  const [customStart, setCustomStart] = useState(getToday());
  const [customEnd, setCustomEnd] = useState(getToday());

  const [typeFilter, setTypeFilter] = useState<
    "all" | TransactionType
  >("all");

  const [statusFilter, setStatusFilter] = useState<
    "all" | TransactionStatus
  >("all");

  const [sortMode, setSortMode] = useState<
    "period_desc" | "period_asc" | "registered_desc" | "value_desc"
  >("period_desc");

  const loadData = useCallback(async () => {
    setLoading(true);
    setPageError(null);

    const recurringGenerations = await Promise.all([
      supabase.rpc("pf_generate_recurring_transactions", {
        target_month: `${getMonthKey()}-01`,
      }),
      supabase.rpc("pf_generate_recurring_transactions", {
        target_month: `${getMonthKey(1)}-01`,
      }),
    ]);

    recurringGenerations.forEach((generation, index) => {
      if (generation.error) {
        console.warn(
          `Não foi possível gerar recorrências do ${index === 0 ? "mês atual" : "próximo mês"}:`,
          generation.error,
        );
      }
    });

    const [
      sessionResult,
      accountsResult,
      categoriesResult,
      transactionsResult,
    ] = await Promise.all([
      getSessionOnce(),

      supabase
        .from("pf_personal_accounts_v1")
        .select(
          "id, household_id, owner_user_id, name, institution_name, type, balance, is_active",
        )
        .eq("household_id", household.id)
        .order("is_active", {
          ascending: false,
        })
        .order("name", {
          ascending: true,
        }),

      supabase
        .from("pf_categories")
        .select(
          "id, household_id, name, kind, group_type",
        )
        .eq("household_id", household.id)
        .order("name", {
          ascending: true,
        }),

      supabase
        .from("pf_personal_transactions_v1")
        .select("*")
        .eq("household_id", household.id)
        .order("occurred_on", {
          ascending: false,
        })
        .order("created_at", {
          ascending: false,
        }),
    ]);

    if (
      sessionResult.error ||
      !sessionResult.data.session
    ) {
      setPageError(
        "Não foi possível identificar o usuário logado.",
      );

      setLoading(false);
      return;
    }

    if (accountsResult.error) {
      console.error(
        "Erro ao carregar contas:",
        accountsResult.error,
      );

      setPageError(
        "Não foi possível carregar suas contas.",
      );

      setLoading(false);
      return;
    }

    if (categoriesResult.error) {
      console.error(
        "Erro ao carregar categorias:",
        categoriesResult.error,
      );

      setPageError(
        "Não foi possível carregar as categorias.",
      );

      setLoading(false);
      return;
    }

    if (transactionsResult.error) {
      console.error(
        "Erro ao carregar movimentações:",
        transactionsResult.error,
      );

      setPageError(
        "Não foi possível carregar as movimentações.",
      );

      setLoading(false);
      return;
    }

    setCurrentUserId(
      sessionResult.data.session.user.id,
    );

    setAccounts(
      (accountsResult.data ?? []) as Account[],
    );

    setCategories(
      (categoriesResult.data ?? []) as Category[],
    );

    setTransactions(
      (transactionsResult.data ?? []) as Transaction[],
    );

    setLoading(false);
  }, [household.id]);

  useEffect(() => {
    const task=setTimeout(()=>void loadData(),0);
    return()=>clearTimeout(task);
  }, [loadData]);

  const accountMap = useMemo(() => {
    return new Map(
      accounts.map((account) => [
        account.id,
        account,
      ]),
    );
  }, [accounts]);

  const categoryMap = useMemo(() => {
    return new Map(
      categories.map((category) => [
        category.id,
        category,
      ]),
    );
  }, [categories]);

  const filteredTransactions = useMemo(() => {
    const today = new Date();

    const normalizedSearch = search
      .trim()
      .toLowerCase();

    const filtered = transactions.filter((transaction) => {
      // Itens das faturas pertencem as telas do cartao. Aqui fica somente
      // o movimento de caixa real (inclusive o PIX unico que paga a fatura).
      // Previsoes ainda nao cobradas do credito ficam em Recorrentes.
      const creditCardDetail = Boolean(
        transaction.card_statement_id ||
        transaction.card_forecast ||
        (transaction.type === "expense" && (
          transaction.metadata?.third_party_card === true ||
          transaction.metadata?.third_party_statement_id ||
          transaction.metadata?.payment_method === "credit_card"
        ))
      );
      if (creditCardDetail) return false;

      const category = transaction.category_id
        ? categoryMap.get(transaction.category_id)
        : null;

      const searchableText = [
        transaction.description,
        transaction.merchant,
        transaction.notes,
        category?.name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (
        normalizedSearch &&
        !searchableText.includes(normalizedSearch)
      ) {
        return false;
      }

      if (typeFilter !== "all") {
        const matchesType =
          typeFilter === "expense"
            ? ["expense", "debt_payment"].includes(String(transaction.type))
            : typeFilter === "income"
              ? ["income", "debt_received"].includes(String(transaction.type))
              : transaction.type === typeFilter;

        if (!matchesType) {
          return false;
        }
      }

      const effectiveStatus =
        getEffectiveStatus(transaction);

      if (statusFilter === "all" && effectiveStatus === "cancelled") {
        return false;
      }

      if (
        statusFilter !== "all" &&
        effectiveStatus !== statusFilter
      ) {
        return false;
      }

      if (periodFilter === "all") {
        return true;
      }

      try {
        const referenceDate = getPeriodReferenceDate(transaction);
        const transactionDate = parseISO(referenceDate);

        if (periodFilter === "week") {
          return isSameWeek(transactionDate, today, {
            weekStartsOn: 0,
          });
        }

        if (periodFilter === "month") {
          return isSameMonth(
            transactionDate,
            today,
          );
        }

        if (periodFilter === "next_month") {
          return referenceDate.slice(0, 7) === getMonthKey(1);
        }

        if (periodFilter === "year") {
          return isSameYear(
            transactionDate,
            today,
          );
        }

        if (periodFilter === "custom") {
          if (!customStart || !customEnd || customStart > customEnd) {
            return false;
          }

          return referenceDate >= customStart && referenceDate <= customEnd;
        }
      } catch {
        return true;
      }

      return true;
    });

    return filtered.sort((first, second) => {
      if (sortMode === "registered_desc") {
        return second.created_at.localeCompare(first.created_at);
      }

      if (sortMode === "value_desc") {
        return Number(second.amount || 0) - Number(first.amount || 0);
      }

      const firstReference = getPeriodReferenceDate(first);
      const secondReference = getPeriodReferenceDate(second);

      return sortMode === "period_asc"
        ? firstReference.localeCompare(secondReference)
        : secondReference.localeCompare(firstReference);
    });
  }, [
    transactions,
    categoryMap,
    search,
    typeFilter,
    statusFilter,
    periodFilter,
    customStart,
    customEnd,
    sortMode,
  ]);

  const activeAccounts = useMemo(
    () =>
      accounts.filter(
        (account) => account.is_active,
      ),
    [accounts],
  );

  const selectableAccounts = useMemo(() => {
    return accounts.filter(
      (account) =>
        account.is_active ||
        account.id === form.account_id ||
        account.id ===
          form.destination_account_id,
    );
  }, [
    accounts,
    form.account_id,
    form.destination_account_id,
  ]);

  const sourceAccountOptions = useMemo(() => {
    if (form.type === "income") {
      return selectableAccounts.filter(
        (account) =>
          account.type !== "credit_card",
      );
    }

    if (
      form.type === "investment_contribution"
    ) {
      return selectableAccounts.filter(
        (account) =>
          account.type !== "investment",
      );
    }

    if (
      form.type === "investment_withdrawal"
    ) {
      return selectableAccounts.filter(
        (account) =>
          account.type === "investment",
      );
    }

    return selectableAccounts;
  }, [selectableAccounts, form.type]);

  const destinationAccountOptions = useMemo(() => {
    if (
      form.type === "investment_contribution"
    ) {
      return selectableAccounts.filter(
        (account) =>
          account.type === "investment" &&
          account.id !== form.account_id,
      );
    }

    if (
      form.type === "investment_withdrawal"
    ) {
      return selectableAccounts.filter(
        (account) =>
          account.type !== "investment" &&
          account.type !== "credit_card" &&
          account.id !== form.account_id,
      );
    }

    return selectableAccounts.filter(
      (account) =>
        account.id !== form.account_id,
    );
  }, [
    selectableAccounts,
    form.type,
    form.account_id,
  ]);

  const categoryOptions = useMemo(() => {
    if (form.type === "income") {
      return categories.filter(
        (category) =>
          category.kind === "income",
      );
    }

    if (form.type === "expense") {
      return categories.filter(
        (category) =>
          category.kind === "expense",
      );
    }

    if (
      form.type ===
        "investment_contribution" ||
      form.type ===
        "investment_withdrawal"
    ) {
      return categories.filter(
        (category) =>
          category.kind === "investment",
      );
    }

    return [];
  }, [categories, form.type]);

  const requiresDestination =
    form.type === "transfer" ||
    form.type ===
      "investment_contribution" ||
    form.type ===
      "investment_withdrawal";

  const requiresCategory =
    form.type === "income" ||
    form.type === "expense";

  function updateForm<
    K extends keyof TransactionForm,
  >(
    field: K,
    value: TransactionForm[K],
  ) {
    setForm((currentForm) => ({
      ...currentForm,
      [field]: value,
    }));
  }


  function openCreateModal() {
    if (!canWrite) {
      setPageError("Seu acesso é somente leitura.");
      return;
    }

    setUnifiedModalOpen(true);
  }

  function openEditModal(
    transaction: Transaction,
  ) {
    if (["loan_given","loan_repayment"].includes(String(transaction.type)) || transaction.metadata?.origin === "card_statement_payment" || transaction.metadata?.credit_card_account_id) {
      setPageError("Use Proximas obrigacoes para confirmar/pagar faturas ou receber emprestimos; use Parcelamentos para editar compras. Esses registros nao podem ser alterados isoladamente."); return;
    }
    if (transaction.installment_group_id) {
      setPageError(
        "Esta movimentação faz parte de uma compra parcelada. Ajuste vencimentos e consulte o grupo pela aba Parcelamentos.",
      );
      return;
    }

    if (
      transaction.debt_id ||
      ["debt_payment", "debt_received"].includes(String(transaction.type)) ||
      Boolean(transaction.metadata?.commitment_id)
    ) {
      setPageError(
        "Este registro está ligado a uma dívida ou compromisso e não pode ser alterado isoladamente.",
      );
      return;
    }

    setSelectedTransaction(transaction);

    setForm({
      type: transaction.type,
      status:
        getEffectiveStatus(transaction),
      description: transaction.description,
      merchant:
        transaction.merchant ?? "",
      amount: String(transaction.amount),
      account_id: transaction.account_id ?? "",
      destination_account_id:
        transaction.destination_account_id ??
        "",
      category_id:
        transaction.category_id ?? "",
      occurred_on:
        transaction.occurred_on,
      due_date:
        transaction.due_date ??
        transaction.occurred_on,
      notes:
        transaction.notes ?? "",
    });

    setModalError(null);
    setModalOpen(true);
  }

  function closeModal() {
    if (saving) {
      return;
    }

    setModalOpen(false);
    setSelectedTransaction(null);
    setModalError(null);
    setForm(createEmptyForm());
  }

  function handleTypeChange(
    type: TransactionType,
  ) {
    let firstSourceAccount:
      | Account
      | undefined;

    if (
      type === "investment_withdrawal"
    ) {
      firstSourceAccount =
        activeAccounts.find(
          (account) =>
            account.type === "investment",
        );
    } else if (
      type === "investment_contribution"
    ) {
      firstSourceAccount =
        activeAccounts.find(
          (account) =>
            account.type !== "investment",
        );
    } else if (type === "income") {
      firstSourceAccount =
        activeAccounts.find(
          (account) =>
            account.type !== "credit_card" &&
            account.type !== "investment",
        );
    } else {
      firstSourceAccount =
        activeAccounts[0];
    }

    setForm((currentForm) => ({
      ...currentForm,
      type,
      account_id:
        firstSourceAccount?.id ?? "",
      destination_account_id: "",
      category_id: "",
    }));

    setModalError(null);
  }

  async function saveTransaction(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (!currentUserId) {
      setModalError(
        "O usuário logado ainda não foi identificado.",
      );

      return;
    }

    if (!form.description.trim()) {
      setModalError(
        "Informe a descrição.",
      );

      return;
    }

    const parsedAmount = parseAmount(
      form.amount,
    );

    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount <= 0
    ) {
      setModalError(
        "Informe um valor maior que zero.",
      );

      return;
    }

    const requiresSourceAccount = [
      "transfer",
      "investment_withdrawal",
    ].includes(form.type);

    if (requiresSourceAccount && !form.account_id) {
      setModalError(
        "Selecione a conta de origem.",
      );

      return;
    }

    if (
      requiresDestination &&
      !form.destination_account_id
    ) {
      setModalError(
        "Selecione a conta de destino.",
      );

      return;
    }

    if (
      requiresDestination &&
      form.account_id ===
        form.destination_account_id
    ) {
      setModalError(
        "A conta de origem e a conta de destino precisam ser diferentes.",
      );

      return;
    }

    if (
      requiresCategory &&
      !form.category_id
    ) {
      setModalError(
        "Selecione uma categoria.",
      );

      return;
    }

    if (
      (form.status === "planned" ||
        form.status === "overdue") &&
      !form.due_date
    ) {
      setModalError(
        "Informe a data de vencimento.",
      );

      return;
    }

    if (
      selectedTransaction &&
      !["manual", "ai"].includes(
        selectedTransaction.source,
      )
    ) {
      setModalError(
        "Movimentações importadas não podem ser editadas manualmente.",
      );

      return;
    }

    setSaving(true);
    setModalError(null);

    const paidAt =
      form.status === "paid"
        ? new Date(
            `${form.occurred_on}T12:00:00`,
          ).toISOString()
        : null;

    const payload = {
      household_id: household.id,
      account_id: form.account_id || null,
      destination_account_id:
        requiresDestination
          ? form.destination_account_id
          : null,
      category_id:
        form.category_id || null,
      responsible_user_id:
        currentUserId,
      type: form.type,
      status: form.status,
      description:
        form.description.trim(),
      merchant:
        form.merchant.trim() || null,
      amount: parsedAmount,
      original_amount: parsedAmount,
      occurred_on: form.occurred_on,
      due_date:
        form.due_date ||
        form.occurred_on,
      paid_at: paidAt,
      source:
        selectedTransaction?.source ??
        "manual",
      notes:
        form.notes.trim() || null,
      metadata:
        selectedTransaction?.metadata ??
        {},
      updated_at:
        new Date().toISOString(),
    };

    const result = selectedTransaction
      ? await supabase
          .from("pf_personal_transactions_v1")
          .update(payload)
          .eq(
            "id",
            selectedTransaction.id,
          )
          .eq(
            "household_id",
            household.id,
          )
      : await supabase
          .from("pf_personal_transactions_v1")
          .insert({
            ...payload,
            created_by: currentUserId,
          });

    if (result.error) {
      console.error(
        "Erro ao salvar movimentação:",
        result.error,
      );

      setModalError(
        result.error.message ||
          "Não foi possível salvar a movimentação.",
      );

      setSaving(false);
      return;
    }

    setSaving(false);
    closeModal();

    await loadData();
  }

  async function deleteSelectedTransaction() {
    if (!selectedTransaction) {
      return;
    }

    if (
      !["manual", "ai"].includes(
        selectedTransaction.source,
      )
    ) {
      setModalError(
        "Movimentações importadas não podem ser excluídas manualmente.",
      );

      return;
    }

    const confirmed = window.confirm(
      selectedTransaction.recurrence_key
        ? `Excluir somente esta ocorrência de "${selectedTransaction.description}"? A recorrência dos próximos meses continuará ativa.`
        : `Excluir a movimentação "${selectedTransaction.description}"?`,
    );

    if (!confirmed) {
      return;
    }

    setSaving(true);
    setModalError(null);

    const deleteQuery = supabase
      .from("pf_personal_transactions_v1");

    const { error } = selectedTransaction.recurrence_key
      ? await deleteQuery
          .update({
            status: "cancelled",
            metadata: {
              ...(selectedTransaction.metadata ?? {}),
              cancelled_occurrence: true,
              cancelled_at: new Date().toISOString(),
            },
            updated_at: new Date().toISOString(),
          })
          .eq("id", selectedTransaction.id)
          .eq("household_id", household.id)
      : await deleteQuery
          .delete()
          .eq("id", selectedTransaction.id)
          .eq("household_id", household.id);

    if (error) {
      console.error(
        "Erro ao excluir movimentação:",
        error,
      );

      setModalError(
        error.message ||
          "Não foi possível excluir a movimentação.",
      );

      setSaving(false);
      return;
    }

    setSaving(false);
    closeModal();

    await loadData();
  }

  return (
    <div className="space-y-6 pb-10">
      <section className="app-toolbar flex items-center gap-2 p-2.5">
        <div className="relative min-w-0 flex-1">
          <Search
            size={18}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#3A3A3C]/40"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar movimentações"
            className="h-11 w-full rounded-xl border border-transparent bg-[#F7F5EF] pl-10 pr-3 text-sm text-[#0D1B2A] outline-none transition focus:border-[#C8A15A]/50 focus:bg-white"
          />
        </div>

        <button
          type="button"
          onClick={() => setFilterOpen(true)}
          className="app-icon-button relative shrink-0"
          aria-label="Abrir filtros"
          title="Filtros"
        >
          <SlidersHorizontal size={18} />
          {(periodFilter !== "month" || typeFilter !== "all" || statusFilter !== "all" || sortMode !== "period_desc") && (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#C8A15A]" />
          )}
        </button>

        <button
          type="button"
          onClick={openCreateModal}
          disabled={!canWrite}
          className="app-primary-button h-11 shrink-0 px-3 sm:px-4"
          aria-label="Novo registro"
        >
          <Plus size={18} />
          <span className="hidden sm:inline">Novo registro</span>
        </button>
      </section>

      <nav aria-label="Detalhes de faturas" className="-mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-[11px] font-semibold">
        <Link href="/registros/obrigacoes" className="inline-flex items-center gap-1.5 text-[#0D1B2A]/65 hover:text-[#0D1B2A]">
          <CreditCard size={14} aria-hidden="true" /> Faturas dos meus cartões
        </Link>
        <Link href="/dividas/cartoes-terceiros" className="inline-flex items-center gap-1.5 text-[#0D1B2A]/65 hover:text-[#0D1B2A]">
          <CreditCard size={14} aria-hidden="true" /> Cartões emprestados
        </Link>
      </nav>

      {pageError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {pageError}
        </div>
      )}

      {accounts.length === 0 &&
        !loading && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <p className="font-semibold text-amber-900">
              Você ainda não cadastrou contas
            </p>

            <p className="mt-1 text-sm text-amber-700">
              Conta bancária é opcional para receitas e despesas, mas vale cadastrar cartões e contas quando quiser acompanhar saldo ou limite.
            </p>

            <Link
              href="/contas"
              className="mt-4 inline-flex rounded-lg bg-amber-900 px-4 py-2 text-sm font-semibold text-white"
            >
              Ir para contas
            </Link>
          </div>
        )}

      <BottomSheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filtrar movimentações"
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setPeriodFilter("month");
                setTypeFilter("all");
                setStatusFilter("all");
                setSortMode("period_desc");
                setCustomStart(getToday());
                setCustomEnd(getToday());
              }}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[#0D1B2A]/12 bg-white px-4 text-sm font-semibold text-[#0D1B2A]"
            >
              <RotateCcw size={16} />
              Limpar
            </button>
            <button
              type="button"
              onClick={() => setFilterOpen(false)}
              className="app-primary-button flex-1 px-4"
            >
              Aplicar filtros
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          <FilterField label="Período">
            <KyraSelect
              value={periodFilter}
              onChange={(value) =>
                setPeriodFilter(value as "week" | "month" | "next_month" | "year" | "custom" | "all")
              }
              ariaLabel="Período"
              options={[
                { value: "week", label: "Esta semana" },
                { value: "month", label: "Este mês" },
                { value: "next_month", label: "Próximo mês" },
                { value: "year", label: "Este ano" },
                { value: "custom", label: "Personalizado" },
                { value: "all", label: "Todo o histórico" },
              ]}
            />
          </FilterField>

          {periodFilter === "custom" && (
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1.5 text-xs font-medium text-[#3A3A3C]/65">
                <span>De</span>
                <input
                  type="date"
                  value={customStart}
                  onChange={(event) => setCustomStart(event.target.value)}
                  className="h-11 w-full rounded-xl border border-[#0D1B2A]/12 bg-white px-3 text-sm text-[#0D1B2A] outline-none focus:border-[#C8A15A]"
                />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-[#3A3A3C]/65">
                <span>Até</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(event) => setCustomEnd(event.target.value)}
                  className="h-11 w-full rounded-xl border border-[#0D1B2A]/12 bg-white px-3 text-sm text-[#0D1B2A] outline-none focus:border-[#C8A15A]"
                />
              </label>
              {customStart && customEnd && customStart > customEnd && (
                <p className="col-span-2 text-xs text-red-600">
                  A data inicial precisa ser anterior ou igual à data final.
                </p>
              )}
            </div>
          )}

          <FilterField label="Tipo">
            <KyraSelect
              value={typeFilter}
              onChange={(value) => setTypeFilter(value as "all" | TransactionType)}
              ariaLabel="Tipo"
              options={[
                { value: "all", label: "Todos os tipos" },
                ...TYPE_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
              ]}
            />
          </FilterField>

          <FilterField label="Status">
            <KyraSelect
              value={statusFilter}
              onChange={(value) => setStatusFilter(value as "all" | TransactionStatus)}
              ariaLabel="Status"
              options={[
                { value: "all", label: "Todos os status" },
                { value: "paid", label: "Realizados" },
                { value: "planned", label: "Planejados" },
                { value: "overdue", label: "Atrasados" },
                { value: "cancelled", label: "Cancelados" },
              ]}
            />
          </FilterField>

          <FilterField label="Ordenação">
            <KyraSelect
              value={sortMode}
              onChange={(value) =>
                setSortMode(value as "period_desc" | "period_asc" | "registered_desc" | "value_desc")
              }
              ariaLabel="Ordenação"
              options={[
                { value: "period_desc", label: "Período: mais recente" },
                { value: "period_asc", label: "Período: mais próximo" },
                { value: "registered_desc", label: "Cadastro: mais recente" },
                { value: "value_desc", label: "Maior valor" },
              ]}
            />
          </FilterField>
        </div>
      </BottomSheet>

      {loading ? (
        <div className="flex min-h-64 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-[#C8A15A]" />
        </div>
      ) : filteredTransactions.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-[#0D1B2A]/20 bg-white/70 px-6 py-16 text-center">
          <CircleDollarSign
            size={38}
            className="mx-auto text-[#C8A15A]"
          />

          <h2 className="mt-4 text-xl font-semibold text-[#0D1B2A]">
            Nenhuma movimentação encontrada
          </h2>

          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#3A3A3C]/65">
            Registre o primeiro movimento
            financeiro ou altere os filtros.
          </p>
        </section>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-[#0D1B2A]/10 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-left text-sm">
              <thead className="border-b border-[#0D1B2A]/8 bg-[#F7F5EF]">
                <tr>
                  <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Movimentação real
                  </th>

                  <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Vencimento
                  </th>

                  <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Descrição
                  </th>

                  <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Categoria
                  </th>

                  <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Tipo
                  </th>

                  <th className="px-5 py-4 text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Status
                  </th>

                  <th className="px-5 py-4 text-right text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Valor
                  </th>

                  <th className="px-5 py-4 text-center text-xs font-semibold uppercase tracking-wider text-[#3A3A3C]/60">
                    Ação
                  </th>
                </tr>
              </thead>

              <tbody>
                {filteredTransactions.map(
                  (transaction) => {
                    const category =
                      transaction.category_id
                        ? categoryMap.get(
                            transaction.category_id,
                          )
                        : null;

                    const typeOption =
                      getTypeOption(
                        transaction.type,
                      );

                    const TypeIcon =
                      typeOption.icon;

                    const effectiveStatus =
                      getEffectiveStatus(
                        transaction,
                      );
                    const isInstallmentPurchase = Boolean(
                      transaction.installment_group_id &&
                        transaction.installment_number &&
                        transaction.installment_total,
                    );

                    return (
                      <tr
                        key={transaction.id}
                        className="border-b border-[#0D1B2A]/7 last:border-0 hover:bg-[#F7F5EF]/70"
                      >
                        <td className="whitespace-nowrap px-5 py-4 text-[#3A3A3C]/70">
                          <div>
                            {transaction.status === "paid" ? (
                              <>
                                <p className="text-xs font-semibold text-emerald-700">
                                  Pago em {formatDate(transaction.paid_at ?? transaction.occurred_on)}
                                </p>
                                <p className="mt-0.5 text-[10px] text-[#3A3A3C]/45">
                                  Registrado {formatDateTime(transaction.created_at)}
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="text-xs font-medium text-[#0D1B2A]/70">
                                  Registrado {formatDateTime(transaction.created_at)}
                                </p>
                                <p className="mt-0.5 text-[10px] text-[#3A3A3C]/45">
                                  Aguardando realização
                                </p>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-5 py-4 text-[#3A3A3C]/70">
                          {transaction.due_date
                            ? formatDate(transaction.due_date)
                            : "—"}
                        </td>

                        <td className="px-5 py-4">
                          <p className="font-medium text-[#0D1B2A]">
                            {
                              transaction.description
                            }
                          </p>

                          {transaction.merchant && (
                            <p className="mt-0.5 text-xs text-[#3A3A3C]/55">
                              {
                                transaction.merchant
                              }
                            </p>
                          )}

                          {isInstallmentPurchase && (
                            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-[#8A6426]">
                              Parcela {transaction.installment_number}/{transaction.installment_total}
                            </p>
                          )}
                        </td>

                        <td className="px-5 py-4 text-[#3A3A3C]/70">
                          {category?.name ??
                            "—"}
                        </td>

                        <td className="px-5 py-4">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F7F5EF] px-2.5 py-1 text-xs font-semibold text-[#0D1B2A]">
                            <TypeIcon
                              size={13}
                            />

                            {
                              typeOption.shortLabel
                            }
                          </span>
                        </td>

                        <td className="px-5 py-4">
                          <span
                            className={[
                              "rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider",
                              getStatusClasses(
                                effectiveStatus,
                              ),
                            ].join(" ")}
                          >
                            {getStatusLabel(
                              effectiveStatus,
                            )}
                          </span>
                        </td>

                        <td
                          className={[
                            "whitespace-nowrap px-5 py-4 text-right font-semibold",
                            getAmountClasses(
                              transaction.type,
                            ),
                          ].join(" ")}
                        >
                          {getAmountPrefix(
                            transaction.type,
                          )}

                          {formatCurrency(
                            transaction.amount,
                          )}
                        </td>

                        <td className="px-5 py-4 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              openEditModal(
                                transaction,
                              )
                            }
                            className="rounded-lg p-2 text-[#3A3A3C]/55 transition hover:bg-[#F7F5EF] hover:text-[#0D1B2A]"
                            title="Editar movimentação"
                          >
                            <Pencil size={16} />
                          </button>
                        </td>
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <UnifiedFinancialEntryModal
        open={unifiedModalOpen}
        onClose={() => setUnifiedModalOpen(false)}
        onSaved={loadData}
      />

      {modalOpen && (
        <div className="fixed inset-0 z-[700] overflow-hidden bg-[#0D1B2A]/55 p-2 backdrop-blur-sm sm:p-6">
          <div className="flex h-full min-h-0 items-center justify-center">
            <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#C8A15A]/25 bg-[#F7F5EF] shadow-2xl sm:max-h-[calc(100dvh-3rem)] sm:rounded-3xl">
              <div className="relative z-10 flex shrink-0 items-start justify-between gap-4 border-b border-[#0D1B2A]/10 bg-[#F7F5EF] px-5 py-4 sm:px-8 sm:py-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#C8A15A]">
                    {selectedTransaction
                      ? "Editar registro"
                      : "Novo registro"}
                  </p>

                  <h2 className="mt-2 text-2xl font-semibold text-[#0D1B2A]">
                    {selectedTransaction
                      ? "Editar movimentação"
                      : "Adicionar movimentação"}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-full p-2 text-[#3A3A3C]/60 transition hover:bg-white hover:text-[#0D1B2A]"
                  aria-label="Fechar"
                >
                  <X size={20} />
                </button>
              </div>

              <form
                onSubmit={saveTransaction}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 sm:px-8 sm:py-6">

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="space-y-2">
                      <span className="text-sm font-medium text-[#0D1B2A]">
                        Tipo
                      </span>

                      <KyraSelect
                        value={form.type}
                        onChange={(value) =>
                          handleTypeChange(value as TransactionType)
                        }
                        options={TYPE_OPTIONS.map((option) => ({
                          value: option.value,
                          label: option.label,
                        }))}
                        ariaLabel="Tipo da movimentação"
                      />
                    </label>

                    <label className="space-y-2">
                      <span className="text-sm font-medium text-[#0D1B2A]">
                        Status
                      </span>

                      <KyraSelect
                        value={form.status}
                        onChange={(value) =>
                          updateForm("status", value as TransactionStatus)
                        }
                        ariaLabel="Status da movimentação"
                        options={[
                          { value: "paid", label: "Realizado" },
                          { value: "planned", label: "Planejado" },
                          { value: "overdue", label: "Atrasado" },
                          { value: "cancelled", label: "Cancelado" },
                        ]}
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="space-y-2">
                      <span className="text-sm font-medium text-[#0D1B2A]">
                        Descrição
                      </span>

                      <input
                        type="text"
                        required
                        value={
                          form.description
                        }
                        onChange={(event) =>
                          updateForm(
                            "description",
                            event.target.value,
                          )
                        }
                        placeholder="Ex.: Compra no sacolão"
                        className="h-11 w-full rounded-xl border border-[#0D1B2A]/15 bg-white px-4 text-sm outline-none focus:border-[#C8A15A] focus:ring-2 focus:ring-[#C8A15A]/20"
                      />
                    </label>

                    <label className="space-y-2">
                      <span className="text-sm font-medium text-[#0D1B2A]">
                        Estabelecimento ou pessoa
                      </span>

                      <input
                        type="text"
                        list="merchant-options"
                        value={form.merchant}
                        onChange={(event) =>
                          updateForm(
                            "merchant",
                            event.target.value,
                          )
                        }
                        placeholder="Selecione ou digite um nome"
                        autoComplete="off"
                        className="h-11 w-full rounded-xl border border-[#0D1B2A]/15 bg-white px-4 text-sm outline-none focus:border-[#C8A15A] focus:ring-2 focus:ring-[#C8A15A]/20"
                      />

                      <datalist id="merchant-options">
                        {MERCHANT_OPTIONS.map((merchant) => (
                          <option
                            key={merchant}
                            value={merchant}
                          />
                        ))}
                      </datalist>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="space-y-2">
                      <span className="text-sm font-medium text-[#0D1B2A]">
                        Valor
                      </span>

                      <input
                        type="text"
                        inputMode="decimal"
                        required
                        value={form.amount}
                        onChange={(event) =>
                          updateForm(
                            "amount",
                            event.target.value,
                          )
                        }
                        placeholder="0,00"
                        className="h-11 w-full rounded-xl border border-[#0D1B2A]/15 bg-white px-4 text-sm outline-none focus:border-[#C8A15A] focus:ring-2 focus:ring-[#C8A15A]/20"
                      />
                    </label>

                    {form.type !==
                      "transfer" && (
                      <label className="space-y-2">
                        <span className="text-sm font-medium text-[#0D1B2A]">
                          Categoria
                        </span>

                        <KyraSelect
                          value={form.category_id}
                          onChange={(value) => updateForm("category_id", value)}
                          placeholder="Selecione"
                          ariaLabel="Categoria da movimentação"
                          options={categoryOptions.map((category) => ({
                            value: category.id,
                            label: category.name,
                          }))}
                        />
                      </label>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="space-y-2">
                      <span className="text-sm font-medium text-[#0D1B2A]">
                        {form.type === "investment_withdrawal"
                          ? "Investimento de origem"
                          : form.type === "transfer"
                            ? "Conta de origem"
                            : "Conta bancária (opcional)"}
                      </span>

                      <KyraSelect
                        value={form.account_id}
                        onChange={(accountId) => {
                          setForm((currentForm) => ({
                            ...currentForm,
                            account_id: accountId,
                            destination_account_id:
                              currentForm.destination_account_id === accountId
                                ? ""
                                : currentForm.destination_account_id,
                          }));
                        }}
                        placeholder={
                          ["transfer", "investment_withdrawal"].includes(form.type)
                            ? "Selecione"
                            : "Não informada"
                        }
                        ariaLabel="Conta da movimentação"
                        options={sourceAccountOptions.map((account) => ({
                          value: account.id,
                          label: `${account.name}${account.institution_name ? ` · ${account.institution_name}` : ""}`,
                          description: formatCurrency(account.balance),
                        }))}
                      />
                    </label>

                    {requiresDestination && (
                      <label className="space-y-2">
                        <span className="text-sm font-medium text-[#0D1B2A]">
                          {form.type ===
                          "investment_contribution"
                            ? "Investimento de destino"
                            : "Conta de destino"}
                        </span>

                        <KyraSelect
                          value={form.destination_account_id}
                          onChange={(value) =>
                            updateForm("destination_account_id", value)
                          }
                          placeholder="Selecione"
                          ariaLabel="Conta de destino"
                          options={destinationAccountOptions.map((account) => ({
                            value: account.id,
                            label: account.name,
                            description: formatCurrency(account.balance),
                          }))}
                        />
                      </label>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {form.status === "paid" ? (
                      <label className="space-y-2">
                        <span className="text-sm font-medium text-[#0D1B2A]">
                          Data da movimentação
                        </span>

                        <input
                          type="date"
                          required
                          value={form.occurred_on}
                          onChange={(event) =>
                            updateForm("occurred_on", event.target.value)
                          }
                          className="h-11 w-full rounded-xl border border-[#0D1B2A]/15 bg-white px-4 text-sm outline-none focus:border-[#C8A15A] focus:ring-2 focus:ring-[#C8A15A]/20"
                        />
                      </label>
                    ) : (
                      <label className="space-y-2">
                        <span className="text-sm font-medium text-[#0D1B2A]">
                          Vencimento
                        </span>

                        <input
                          type="date"
                          required
                          value={form.due_date}
                          onChange={(event) =>
                            updateForm("due_date", event.target.value)
                          }
                          className="h-11 w-full rounded-xl border border-[#0D1B2A]/15 bg-white px-4 text-sm outline-none focus:border-[#C8A15A] focus:ring-2 focus:ring-[#C8A15A]/20"
                        />
                      </label>
                    )}
                  </div>

                  <label className="block space-y-2">
                    <span className="text-sm font-medium text-[#0D1B2A]">
                      Observações
                    </span>

                    <textarea
                      rows={3}
                      value={form.notes}
                      onChange={(event) =>
                        updateForm(
                          "notes",
                          event.target.value,
                        )
                      }
                      placeholder="Informações adicionais..."
                      className="w-full resize-none rounded-xl border border-[#0D1B2A]/15 bg-white px-4 py-3 text-sm outline-none focus:border-[#C8A15A] focus:ring-2 focus:ring-[#C8A15A]/20"
                    />
                  </label>

                  {modalError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                      {modalError}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-col-reverse gap-3 border-t border-[#0D1B2A]/10 bg-[#F7F5EF] px-6 py-4 sm:flex-row sm:justify-between sm:px-8">
                  <div>
                    {selectedTransaction && (
                      <button
                        type="button"
                        onClick={() =>
                          void deleteSelectedTransaction()
                        }
                        disabled={saving}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-red-200 px-5 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-50 sm:w-auto"
                      >
                        <Trash2
                          size={17}
                        />

                        Excluir
                      </button>
                    )}
                  </div>

                  <div className="flex flex-col-reverse gap-3 sm:flex-row">
                    <button
                      type="button"
                      onClick={closeModal}
                      disabled={saving}
                      className="h-11 rounded-xl border border-[#0D1B2A]/15 px-5 text-sm font-semibold text-[#0D1B2A] transition hover:bg-white disabled:opacity-50"
                    >
                      Cancelar
                    </button>

                    <button
                      type="submit"
                      disabled={saving}
                      className="flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0D1B2A] px-6 text-sm font-semibold text-[#F7F5EF] transition hover:bg-[#172D43] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {saving && (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      )}

                      {selectedTransaction
                        ? "Salvar alterações"
                        : "Criar movimentação"}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#3A3A3C]/45">{label}</p>
      {children}
    </div>
  );
}
