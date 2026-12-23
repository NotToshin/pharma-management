import prisma from "../utils/prisma";
import { AppError } from "../errors";

const MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const FALLBACK_COGS_RATE = 0.5;

const roundMoney = (value: number) =>
  Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const endOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);

const formatDate = (date: Date) =>
  `${String(date.getDate()).padStart(2, "0")} ${MONTHS_SHORT[date.getMonth()]} ${date.getFullYear()}`;

const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const parseDate = (value?: string | Date | null): Date | null => {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : startOfDay(value);

  const raw = String(value).trim();
  if (!raw) return null;

  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const parsed = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return isNaN(parsed.getTime()) ? null : startOfDay(parsed);
  }

  const dmy = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  if (dmy) {
    const parsed = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return isNaN(parsed.getTime()) ? null : startOfDay(parsed);
  }

  const dMonY = raw.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})/);
  if (dMonY) {
    const month = MONTHS_LONG.findIndex(
      (name) => name.toLowerCase().startsWith(dMonY[2].toLowerCase().slice(0, 3))
    );
    if (month >= 0) {
      const parsed = new Date(Number(dMonY[3]), month, Number(dMonY[1]));
      return isNaN(parsed.getTime()) ? null : startOfDay(parsed);
    }
  }

  const parsed = new Date(raw);
  return isNaN(parsed.getTime()) ? null : startOfDay(parsed);
};

const parseMonthPeriod = (value?: string | null): { from: Date; to: Date } | null => {
  if (!value) return null;
  const raw = String(value).trim();
  const match = raw.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const month = MONTHS_LONG.findIndex(
    (name) => name.toLowerCase() === match[1].toLowerCase()
  );
  if (month < 0) return null;
  const year = Number(match[2]);
  return {
    from: new Date(year, month, 1),
    to: new Date(year, month + 1, 0, 23, 59, 59, 999),
  };
};

const overlaps = (aFrom: Date, aTo: Date, bFrom: Date, bTo: Date) =>
  aFrom.getTime() <= bTo.getTime() && aTo.getTime() >= bFrom.getTime();

const inPeriod = (date: Date | null, from: Date, to: Date) =>
  Boolean(date && date.getTime() >= from.getTime() && date.getTime() <= to.getTime());

const normalizeKey = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, " ");

const percentChange = (current: number, previous: number) => {
  if (Math.abs(previous) < 0.009) return current === 0 ? 0 : 100;
  return roundMoney(((current - previous) / Math.abs(previous)) * 100);
};

const percentage = (value: number, base: number) =>
  Math.abs(base) < 0.009 ? 0 : roundMoney((value / base) * 100);

type Period = {
  from: Date;
  to: Date;
  fromKey: string;
  toKey: string;
  label: string;
  days: number;
};

type CostMap = Map<string, number>;

const resolvePeriod = (fromRaw?: string, toRaw?: string): Period => {
  const today = new Date();
  const defaultFrom = new Date(today.getFullYear(), 0, 1);
  const defaultTo = new Date(today.getFullYear(), 11, 31);
  const parsedFrom = fromRaw ? parseDate(fromRaw) : defaultFrom;
  const parsedTo = toRaw ? parseDate(toRaw) : defaultTo;
  if (!parsedFrom || !parsedTo) {
    throw new AppError("Invalid profit and loss date range", 400);
  }
  const from = startOfDay(parsedFrom);
  const to = endOfDay(parsedTo);
  if (from.getTime() > to.getTime()) {
    throw new AppError("The profit and loss start date must be before the end date", 400);
  }
  return {
    from,
    to,
    fromKey: isoDate(from),
    toKey: isoDate(to),
    label: `${formatDate(from)} – ${formatDate(to)}`,
    days: Math.round((to.getTime() - from.getTime()) / 86400000) + 1,
  };
};

const previousPeriod = (period: Period): Period => {
  const previousTo = endOfDay(new Date(period.from.getFullYear(), period.from.getMonth(), period.from.getDate() - 1));
  const previousFrom = startOfDay(
    new Date(previousTo.getFullYear(), previousTo.getMonth(), previousTo.getDate() - (period.days - 1))
  );
  const from = startOfDay(previousFrom);
  return {
    from,
    to: previousTo,
    fromKey: isoDate(from),
    toKey: isoDate(previousTo),
    label: `${formatDate(from)} – ${formatDate(previousTo)}`,
    days: period.days,
  };
};

const buildCostMap = async (): Promise<CostMap> => {
  const [lots, inventory] = await Promise.all([
    prisma.productBatch.findMany({
      select: {
        purchasePrice: true,
        quantity: true,
        product: { select: { brandName: true } },
      },
    }),
    prisma.inventoryBatch.findMany({
      select: { brandName: true, unitPrice: true, purchasePrice: true, availableUnits: true },
    }),
  ]);

  const totals = new Map<string, { cost: number; quantity: number }>();
  const allLotCosts = new Map<string, { cost: number; count: number }>();
  for (const lot of lots) {
    const key = normalizeKey(lot.product?.brandName || "");
    const quantity = Math.max(0, Number(lot.quantity) || 0);
    const cost = Math.max(0, Number(lot.purchasePrice) || 0);
    if (!key || cost <= 0) continue;
    const allLots = allLotCosts.get(key) || { cost: 0, count: 0 };
    allLots.cost += cost;
    allLots.count += 1;
    allLotCosts.set(key, allLots);
    if (quantity <= 0) continue;
    const bucket = totals.get(key) || { cost: 0, quantity: 0 };
    bucket.cost += cost * quantity;
    bucket.quantity += quantity;
    totals.set(key, bucket);
  }

  for (const batch of inventory) {
    const key = normalizeKey(batch.brandName || "");
    if (!key || totals.has(key)) continue;
    const quantity = Math.max(0, Number(batch.availableUnits) || 0);
    const cost = Math.max(0, Number(batch.purchasePrice ?? batch.unitPrice) || 0);
    if (quantity <= 0 || cost <= 0) continue;
    totals.set(key, { cost: cost * quantity, quantity });
  }

  const prices: CostMap = new Map();
  for (const [key, bucket] of totals) {
    if (bucket.quantity <= 0) continue;
    prices.set(key, roundMoney(bucket.cost / bucket.quantity));
  }
  for (const [key, bucket] of allLotCosts) {
    if (!prices.has(key) && bucket.count > 0) {
      prices.set(key, roundMoney(bucket.cost / bucket.count));
    }
  }
  return prices;
};

const findUnitCost = (costMap: CostMap, description: string): number | null => {
  const key = normalizeKey(description);
  if (!key) return null;
  const exact = costMap.get(key);
  if (exact && exact > 0) return exact;
  for (const [candidate, price] of costMap) {
    if (!candidate || price <= 0) continue;
    if (candidate.includes(key) || key.includes(candidate)) return price;
  }
  return null;
};

type OrderAnalysis = {
  revenue: number;
  cogs: number;
  grossProfit: number;
  matchedRevenue: number;
  lineCount: number;
  unmatchedLines: number;
};

const analyzeOrder = (order: any, costMap: CostMap): OrderAnalysis => {
  const revenue = Math.max(0, Number(order.orderValue) || 0);
  const items = Array.isArray(order.itemsDetail) ? order.itemsDetail : [];
  if (items.length === 0) {
    const cogs = roundMoney(revenue * FALLBACK_COGS_RATE);
    return {
      revenue,
      cogs,
      grossProfit: roundMoney(revenue - cogs),
      matchedRevenue: 0,
      lineCount: 0,
      unmatchedLines: 1,
    };
  }

  const lineValues: Array<{ item: any; quantity: number; total: number }> = items.map((item: any) => {
    const quantity = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.unitCost) || 0);
    const total = Math.max(0, Number(item.total) || quantity * unitPrice);
    return { item, quantity, total };
  });
  const subtotal = lineValues.reduce((sum: number, line) => sum + line.total, 0);

  let cogs = 0;
  let matchedRevenue = 0;
  let unmatchedLines = 0;
  for (const line of lineValues) {
    const lineRevenue = subtotal > 0 ? (line.total / subtotal) * revenue : revenue / items.length;
    const unitCost = findUnitCost(costMap, String(line.item.description || ""));
    if (unitCost !== null && unitCost > 0) {
      cogs += line.quantity * unitCost;
      matchedRevenue += lineRevenue;
    } else {
      cogs += lineRevenue * FALLBACK_COGS_RATE;
      unmatchedLines++;
    }
  }

  const roundedCogs = roundMoney(cogs);
  return {
    revenue: roundMoney(revenue),
    cogs: roundedCogs,
    grossProfit: roundMoney(revenue - roundedCogs),
    matchedRevenue: roundMoney(matchedRevenue),
    lineCount: items.length,
    unmatchedLines,
  };
};

const isOperatingExpense = (expense: any) => {
  const payeeType = String(expense.payeeType || "").toLowerCase();
  const category = String(expense.category || "").toLowerCase();
  if (payeeType.includes("wholesaler") || payeeType.includes("vendor")) return false;
  if (category.includes("inventory purchase") || category.includes("supplier payment")) return false;
  return true;
};

const isWriteOff = (adjustment: any) => {
  const type = String(adjustment.type || "").toLowerCase();
  return (
    Number(adjustment.totalImpactBDT) < 0 &&
    (type.includes("write-off") || type.includes("damage") || type.includes("discrepancy"))
  );
};

type PeriodCalculation = {
  revenue: number;
  cogs: number;
  grossProfit: number;
  payroll: number;
  payrollPaid: number;
  payrollPending: number;
  otherOperatingExpenses: number;
  writeOffs: number;
  totalOperatingExpenses: number;
  netProfit: number;
  invoiceCount: number;
  expenseCount: number;
  cogsCoveragePct: number;
  unmatchedLines: number;
  expenseBreakdown: Array<{ category: string; amount: number; count: number }>;
  territory: Array<{
    territory: string;
    revenue: number;
    cogs: number;
    grossProfit: number;
    marginPct: number;
    invoiceCount: number;
  }>;
  topClients: Array<{
    client: string;
    revenue: number;
    grossProfit: number;
    marginPct: number;
    invoiceCount: number;
  }>;
};

const calculatePeriod = (
  period: Period,
  orders: any[],
  expenses: any[],
  salaries: any[],
  adjustments: any[],
  costMap: CostMap
): PeriodCalculation => {
  const periodOrders = orders.filter((order) =>
    inPeriod(parseDate(order.orderDate) || parseDate(order.createdAt), period.from, period.to)
  );
  const analyses = periodOrders.map((order) => ({
    order,
    analysis: analyzeOrder(order, costMap),
  }));

  const revenue = roundMoney(analyses.reduce((sum, row) => sum + row.analysis.revenue, 0));
  const cogs = roundMoney(analyses.reduce((sum, row) => sum + row.analysis.cogs, 0));
  const grossProfit = roundMoney(revenue - cogs);
  const matchedRevenue = roundMoney(
    analyses.reduce((sum, row) => sum + row.analysis.matchedRevenue, 0)
  );

  const periodExpenses = expenses.filter(
    (expense) =>
      inPeriod(parseDate(expense.paymentDate) || parseDate(expense.createdAt), period.from, period.to) &&
      isOperatingExpense(expense)
  );

  const categoryMap = new Map<string, { amount: number; count: number }>();
  for (const expense of periodExpenses) {
    const category = String(expense.category || "General Operating Expense").trim();
    const bucket = categoryMap.get(category) || { amount: 0, count: 0 };
    bucket.amount += Math.max(0, Number(expense.amount) || 0);
    bucket.count += 1;
    categoryMap.set(category, bucket);
  }
  const otherOperatingExpenses = roundMoney(
    [...categoryMap.values()].reduce((sum, bucket) => sum + bucket.amount, 0)
  );

  let payroll = 0;
  let payrollPaid = 0;
  let payrollPending = 0;
  let payrollCount = 0;
  for (const salary of salaries) {
    const salaryPeriod = parseMonthPeriod(salary.payPeriod);
    const salaryFrom = salaryPeriod?.from || parseDate(salary.effectiveDate);
    const salaryTo = salaryPeriod?.to || parseDate(salary.effectiveDate);
    if (!salaryFrom || !salaryTo || !overlaps(salaryFrom, salaryTo, period.from, period.to)) continue;
    const amount = Math.max(0, Number(salary.netPay) || 0);
    payroll += amount;
    payrollCount++;
    if (salary.paymentStatus === "PAID") payrollPaid += amount;
    else payrollPending += amount;
  }
  payroll = roundMoney(payroll);
  payrollPaid = roundMoney(payrollPaid);
  payrollPending = roundMoney(payrollPending);

  const periodAdjustments = adjustments.filter(
    (adjustment) =>
      inPeriod(parseDate(adjustment.date) || parseDate(adjustment.createdAt), period.from, period.to) &&
      isWriteOff(adjustment)
  );
  const writeOffs = roundMoney(
    periodAdjustments.reduce((sum, adjustment) => sum + Math.abs(Number(adjustment.totalImpactBDT) || 0), 0)
  );

  if (payrollCount > 0) {
    const existingPayroll = categoryMap.get("Payroll") || { amount: 0, count: 0 };
    categoryMap.set("Payroll", {
      amount: existingPayroll.amount + payroll,
      count: existingPayroll.count + payrollCount,
    });
  }
  if (writeOffs > 0) {
    const existingWriteOffs = categoryMap.get("Inventory write-offs") || { amount: 0, count: 0 };
    categoryMap.set("Inventory write-offs", {
      amount: existingWriteOffs.amount + writeOffs,
      count: existingWriteOffs.count + periodAdjustments.length,
    });
  }

  const expenseBreakdown = [...categoryMap.entries()]
    .map(([category, bucket]) => ({
      category,
      amount: roundMoney(bucket.amount),
      count: bucket.count,
    }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const totalOperatingExpenses = roundMoney(payroll + otherOperatingExpenses + writeOffs);
  const netProfit = roundMoney(grossProfit - totalOperatingExpenses);

  const territoryMap = new Map<string, { revenue: number; cogs: number; grossProfit: number; invoiceCount: number }>();
  for (const { order, analysis } of analyses) {
    const territory = String(order.territory || "Unassigned").trim() || "Unassigned";
    const bucket = territoryMap.get(territory) || { revenue: 0, cogs: 0, grossProfit: 0, invoiceCount: 0 };
    bucket.revenue += analysis.revenue;
    bucket.cogs += analysis.cogs;
    bucket.grossProfit += analysis.grossProfit;
    bucket.invoiceCount += 1;
    territoryMap.set(territory, bucket);
  }
  const territory = [...territoryMap.entries()]
    .map(([name, bucket]) => ({
      territory: name,
      revenue: roundMoney(bucket.revenue),
      cogs: roundMoney(bucket.cogs),
      grossProfit: roundMoney(bucket.grossProfit),
      marginPct: percentage(bucket.grossProfit, bucket.revenue),
      invoiceCount: bucket.invoiceCount,
    }))
    .sort((a, b) => b.grossProfit - a.grossProfit);

  const clientMap = new Map<string, { revenue: number; grossProfit: number; invoiceCount: number }>();
  for (const { order, analysis } of analyses) {
    const client = String(order.pharmacyName || "Unassigned").trim() || "Unassigned";
    const bucket = clientMap.get(client) || { revenue: 0, grossProfit: 0, invoiceCount: 0 };
    bucket.revenue += analysis.revenue;
    bucket.grossProfit += analysis.grossProfit;
    bucket.invoiceCount += 1;
    clientMap.set(client, bucket);
  }
  const topClients = [...clientMap.entries()]
    .map(([client, bucket]) => ({
      client,
      revenue: roundMoney(bucket.revenue),
      grossProfit: roundMoney(bucket.grossProfit),
      marginPct: percentage(bucket.grossProfit, bucket.revenue),
      invoiceCount: bucket.invoiceCount,
    }))
    .sort((a, b) => b.grossProfit - a.grossProfit)
    .slice(0, 6);

  return {
    revenue,
    cogs,
    grossProfit,
    payroll,
    payrollPaid,
    payrollPending,
    otherOperatingExpenses,
    writeOffs,
    totalOperatingExpenses,
    netProfit,
    invoiceCount: periodOrders.length,
    expenseCount: periodExpenses.length,
    cogsCoveragePct: percentage(matchedRevenue, revenue),
    unmatchedLines: analyses.reduce((sum, row) => sum + row.analysis.unmatchedLines, 0),
    expenseBreakdown,
    territory,
    topClients,
  };
};

const summaryFrom = (calculation: PeriodCalculation) => ({
  revenue: calculation.revenue,
  cogs: calculation.cogs,
  grossProfit: calculation.grossProfit,
  grossMarginPct: percentage(calculation.grossProfit, calculation.revenue),
  payroll: calculation.payroll,
  payrollPaid: calculation.payrollPaid,
  payrollPending: calculation.payrollPending,
  otherOperatingExpenses: calculation.otherOperatingExpenses,
  writeOffs: calculation.writeOffs,
  totalOperatingExpenses: calculation.totalOperatingExpenses,
  netProfit: calculation.netProfit,
  netMarginPct: percentage(calculation.netProfit, calculation.revenue),
  invoiceCount: calculation.invoiceCount,
  averageOrderValue:
    calculation.invoiceCount > 0
      ? roundMoney(calculation.revenue / calculation.invoiceCount)
      : 0,
  cogsCoveragePct: calculation.cogsCoveragePct,
  cogsEstimated: calculation.unmatchedLines > 0,
  unmatchedLines: calculation.unmatchedLines,
  expenseCount: calculation.expenseCount,
});

const buildMonthlyTrend = (
  period: Period,
  orders: any[],
  expenses: any[],
  salaries: any[],
  adjustments: any[],
  costMap: CostMap
) => {
  const endMonth = new Date(period.to.getFullYear(), period.to.getMonth(), 1);
  const months: { from: Date; to: Date; label: string; key: string }[] = [];
  for (let index = 11; index >= 0; index--) {
    const start = new Date(endMonth.getFullYear(), endMonth.getMonth() - index, 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
    months.push({
      from: start,
      to: end,
      label: MONTHS_SHORT[start.getMonth()],
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`,
    });
  }

  return months.map((month) => {
    const monthPeriod: Period = {
      from: month.from,
      to: month.to,
      fromKey: isoDate(month.from),
      toKey: isoDate(month.to),
      label: `${formatDate(month.from)} – ${formatDate(month.to)}`,
      days: Math.round((month.to.getTime() - month.from.getTime()) / 86400000) + 1,
    };
    const calculation = calculatePeriod(monthPeriod, orders, expenses, salaries, adjustments, costMap);
    return {
      month: month.label,
      period: month.key,
      revenue: calculation.revenue,
      cogs: calculation.cogs,
      operatingExpenses: calculation.totalOperatingExpenses,
      netProfit: calculation.netProfit,
    };
  });
};

export const profitLossService = {
  async getProfitLoss(query: { from?: string; to?: string } = {}) {
    const period = resolvePeriod(query.from, query.to);
    const previous = previousPeriod(period);
    const [orders, expenses, salaries, adjustments, costMap] = await Promise.all([
      prisma.order.findMany({
        where: { status: { not: "Cancelled" } },
        select: {
          orderDate: true,
          createdAt: true,
          orderValue: true,
          itemsDetail: true,
          territory: true,
          pharmacyName: true,
          status: true,
        },
      }),
      prisma.expenseVoucher.findMany({ where: { status: "Disbursed" } }),
      prisma.salary.findMany({
        select: {
          payPeriod: true,
          netPay: true,
          paymentStatus: true,
          effectiveDate: true,
        },
      }),
      prisma.stockAdjustment.findMany({
        where: { approvalStatus: "Approved & Adjusted" },
        select: { date: true, createdAt: true, totalImpactBDT: true, type: true },
      }),
      buildCostMap(),
    ]);

    const current = calculatePeriod(period, orders, expenses, salaries, adjustments, costMap);
    const prior = calculatePeriod(previous, orders, expenses, salaries, adjustments, costMap);
    const summary = summaryFrom(current);
    const priorSummary = summaryFrom(prior);
    const trend = buildMonthlyTrend(period, orders, expenses, salaries, adjustments, costMap);

    return {
      period: {
        from: period.fromKey,
        to: period.toKey,
        label: period.label,
        days: period.days,
        previousFrom: previous.fromKey,
        previousTo: previous.toKey,
        previousLabel: previous.label,
      },
      summary,
      previous: {
        ...priorSummary,
        revenueChangePct: percentChange(summary.revenue, priorSummary.revenue),
        grossProfitChangePct: percentChange(summary.grossProfit, priorSummary.grossProfit),
        netProfitChangePct: percentChange(summary.netProfit, priorSummary.netProfit),
        totalOperatingExpensesChangePct: percentChange(
          summary.totalOperatingExpenses,
          priorSummary.totalOperatingExpenses
        ),
      },
      statement: [
        { key: "revenue", label: "Revenue", amount: summary.revenue, kind: "income" },
        { key: "cogs", label: "Cost of goods sold", amount: summary.cogs, kind: "expense" },
        { key: "grossProfit", label: "Gross profit", amount: summary.grossProfit, kind: "subtotal" },
        { key: "payroll", label: "Payroll", amount: summary.payroll, kind: "expense" },
        { key: "otherOperatingExpenses", label: "Operating expenses", amount: summary.otherOperatingExpenses, kind: "expense" },
        { key: "writeOffs", label: "Inventory write-offs", amount: summary.writeOffs, kind: "expense" },
        { key: "totalOperatingExpenses", label: "Total operating expenses", amount: summary.totalOperatingExpenses, kind: "subtotal" },
        { key: "netProfit", label: "Net profit", amount: summary.netProfit, kind: "total" },
      ],
      expenseBreakdown: current.expenseBreakdown,
      territory: current.territory.slice(0, 8),
      topClients: current.topClients,
      trend,
      notes: [
        "Revenue recognizes all non-cancelled sales orders by order date.",
        "COGS is estimated from weighted-average batch purchase cost; sold-out lots keep their recorded average and unmatched lines use 50% of their sales value.",
        "Payroll includes salary slips overlapping the period, including pending payroll.",
        "Operating expenses include disbursed expense vouchers; supplier inventory payments are excluded.",
        "Inventory write-offs include approved negative stock adjustments.",
        "Tax, depreciation, interest, and financing costs are not recorded in this statement.",
      ],
    };
  },
};
