/** Texto do resumo diário de vencimentos que vai para o sino. */
export type DueItem = { days: number; receivable: boolean; balance: number };

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "2 a pagar (R$ 300,00) e 1 a receber (R$ 50,00)": pagar e receber nunca se somam. */
function split(items: DueItem[]): string {
  const part = (receivable: boolean, label: string) => {
    const rows = items.filter((i) => i.receivable === receivable);
    return rows.length ? `${rows.length} ${label} (${brl(rows.reduce((a, i) => a + i.balance, 0))})` : null;
  };
  return [part(false, "a pagar"), part(true, "a receber")].filter(Boolean).join(" e ");
}

export function dueSummaryText(items: DueItem[]): string {
  const groups: [string, DueItem[]][] = [
    ["Vencidos", items.filter((i) => i.days < 0)],
    ["Vencem hoje", items.filter((i) => i.days === 0)],
    ["Vencem nos próximos dias", items.filter((i) => i.days > 0)],
  ];
  return groups.filter(([, rows]) => rows.length).map(([label, rows]) => `${label}: ${split(rows)}`).join(" · ");
}
