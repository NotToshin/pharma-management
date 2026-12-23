const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = 'mongodb://localhost:27017/profit-loss-tests';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_ACCESS_SECRET = 'test-access';
process.env.JWT_REFRESH_SECRET = 'test-refresh';
global.prisma = {
  order: {},
  expenseVoucher: {},
  salary: {},
  stockAdjustment: {},
  productBatch: {},
  inventoryBatch: {},
};

const prisma = require('../dist/utils/prisma').default;
const { profitLossService } = require('../dist/services/profitLossService');

let state;

beforeEach(() => {
  state = {
    orders: [
      {
        orderDate: '05 Nov 2026',
        createdAt: new Date('2026-11-05T10:00:00Z'),
        orderValue: 200,
        itemsDetail: [{ description: 'ACE', quantity: 2, unitCost: 100, total: 200 }],
        territory: 'Dhanmondi',
        pharmacyName: 'Pharmacy A',
        status: 'Delivered & Invoiced',
      },
      {
        orderDate: '10 Nov 2026',
        createdAt: new Date('2026-11-10T10:00:00Z'),
        orderValue: 100,
        itemsDetail: [{ description: 'Unknown', quantity: 1, unitCost: 100, total: 100 }],
        territory: 'Mirpur',
        pharmacyName: 'Pharmacy B',
        status: 'FEFO Allocated',
      },
      {
        orderDate: '20 Oct 2026',
        createdAt: new Date('2026-10-20T10:00:00Z'),
        orderValue: 100,
        itemsDetail: [{ description: 'ACE', quantity: 1, unitCost: 100, total: 100 }],
        territory: 'Dhanmondi',
        pharmacyName: 'Pharmacy A',
        status: 'Delivered & Invoiced',
      },
      {
        orderDate: '25 Nov 2026',
        createdAt: new Date('2026-11-25T10:00:00Z'),
        orderValue: 999,
        itemsDetail: [{ description: 'ACE', quantity: 1, unitCost: 999, total: 999 }],
        territory: 'Dhanmondi',
        pharmacyName: 'Cancelled Pharmacy',
        status: 'Cancelled',
      },
    ],
    expenses: [
      {
        paymentDate: '06 Nov 2026',
        createdAt: new Date('2026-11-06T10:00:00Z'),
        amount: 50,
        category: 'Doctor Gifts & Promotional',
        payeeType: 'General / Other',
        status: 'Disbursed',
      },
      {
        paymentDate: '07 Nov 2026',
        createdAt: new Date('2026-11-07T10:00:00Z'),
        amount: 500,
        category: 'General Operating Expense',
        payeeType: 'Wholesaler / Vendor',
        status: 'Disbursed',
      },
      {
        paymentDate: '08 Oct 2026',
        createdAt: new Date('2026-10-08T10:00:00Z'),
        amount: 20,
        category: 'Meetings & Events',
        payeeType: 'General / Other',
        status: 'Disbursed',
      },
    ],
    salaries: [
      { payPeriod: 'November 2026', netPay: 1000, paymentStatus: 'PAID', effectiveDate: new Date('2026-11-01') },
      { payPeriod: 'October 2026', netPay: 800, paymentStatus: 'PAID', effectiveDate: new Date('2026-10-01') },
      { payPeriod: 'December 2026', netPay: 500, paymentStatus: 'PENDING', effectiveDate: new Date('2026-12-01') },
    ],
    adjustments: [
      {
        date: '09 Nov 2026',
        createdAt: new Date('2026-11-09T10:00:00Z'),
        totalImpactBDT: -30,
        type: 'Write-off (Damaged/Broken)',
        approvalStatus: 'Approved & Adjusted',
      },
      {
        date: '09 Nov 2026',
        createdAt: new Date('2026-11-09T10:00:00Z'),
        totalImpactBDT: -999,
        type: 'Restock Inward Correction',
        approvalStatus: 'Approved & Adjusted',
      },
    ],
  };

  prisma.order.findMany = async ({ where }) =>
    state.orders.filter((order) => !where?.status?.not || order.status !== where.status.not);
  prisma.expenseVoucher.findMany = async ({ where }) =>
    state.expenses.filter((expense) => !where?.status || expense.status === where.status);
  prisma.salary.findMany = async () => state.salaries;
  prisma.stockAdjustment.findMany = async ({ where }) =>
    state.adjustments.filter((adjustment) => !where?.approvalStatus || adjustment.approvalStatus === where.approvalStatus);
  prisma.productBatch.findMany = async () => [
    { purchasePrice: 60, quantity: 100, product: { brandName: 'ACE' } },
  ];
  prisma.inventoryBatch.findMany = async () => [];
});

afterEach(() => mock.restoreAll());

test('profit and loss calculates revenue, estimated COGS, payroll, expenses, and net profit', async () => {
  const result = await profitLossService.getProfitLoss({ from: '2026-11-01', to: '2026-11-30' });

  assert.equal(result.period.from, '2026-11-01');
  assert.equal(result.period.to, '2026-11-30');
  assert.equal(result.summary.revenue, 300);
  assert.equal(result.summary.cogs, 170);
  assert.equal(result.summary.grossProfit, 130);
  assert.equal(result.summary.payroll, 1000);
  assert.equal(result.summary.otherOperatingExpenses, 50);
  assert.equal(result.summary.writeOffs, 30);
  assert.equal(result.summary.totalOperatingExpenses, 1080);
  assert.equal(result.summary.netProfit, -950);
  assert.equal(result.summary.invoiceCount, 2);
  assert.equal(result.summary.averageOrderValue, 150);
  assert.equal(result.summary.cogsCoveragePct, 66.67);
  assert.equal(result.summary.cogsEstimated, true);
  assert.equal(result.summary.unmatchedLines, 1);
});

test('profit and loss keeps recorded batch purchase cost after stock sells out', async () => {
  prisma.productBatch.findMany = async () => [
    { purchasePrice: 80, quantity: 0, product: { brandName: 'ACE' } },
  ];

  const result = await profitLossService.getProfitLoss({ from: '2026-11-01', to: '2026-11-30' });

  assert.equal(result.summary.cogs, 210);
  assert.equal(result.summary.cogsCoveragePct, 66.67);
});

test('profit and loss compares the previous period and builds a twelve-month trend', async () => {
  const result = await profitLossService.getProfitLoss({ from: '2026-11-01', to: '2026-11-30' });

  assert.equal(result.previous.revenue, 100);
  assert.equal(result.previous.cogs, 60);
  assert.equal(result.previous.grossProfit, 40);
  assert.equal(result.previous.payroll, 800);
  assert.equal(result.previous.otherOperatingExpenses, 20);
  assert.equal(result.previous.netProfit, -780);
  assert.equal(result.previous.revenueChangePct, 200);
  assert.equal(result.trend.length, 12);
  assert.equal(result.trend[10].month, 'Oct');
  assert.equal(result.trend[10].revenue, 100);
  assert.equal(result.trend[11].month, 'Nov');
  assert.equal(result.trend[11].revenue, 300);
  assert.equal(result.trend[11].netProfit, -950);
});

test('profit and loss returns expense, territory, and client breakdowns', async () => {
  const result = await profitLossService.getProfitLoss({ from: '2026-11-01', to: '2026-11-30' });

  const categories = Object.fromEntries(result.expenseBreakdown.map((row) => [row.category, row.amount]));
  assert.equal(categories['Payroll'], 1000);
  assert.equal(categories['Doctor Gifts & Promotional'], 50);
  assert.equal(categories['Inventory write-offs'], 30);
  assert.equal(categories['General Operating Expense'], undefined);
  assert.equal(result.territory[0].territory, 'Dhanmondi');
  assert.equal(result.territory[0].revenue, 200);
  assert.equal(result.territory[0].grossProfit, 80);
  assert.equal(result.topClients[0].client, 'Pharmacy A');
  assert.equal(result.topClients[0].revenue, 200);
});

test('profit and loss defaults to the full current calendar year', async () => {
  const result = await profitLossService.getProfitLoss({});
  const year = new Date().getFullYear();
  assert.equal(result.period.from, `${year}-01-01`);
  assert.equal(result.period.to, `${year}-12-31`);
});

test('profit and loss rejects an inverted date range', async () => {
  await assert.rejects(
    profitLossService.getProfitLoss({ from: '2026-11-30', to: '2026-11-01' }),
    /start date must be before/
  );
});

test('profit and loss route authenticates and requires read permission', async () => {
  const router = require('../dist/routes/profitLossRoutes').default;
  const run = (middleware, req) => new Promise((resolve) => middleware(req, {}, resolve));

  const authError = await run(router.stack[0].handle, { headers: {}, cookies: {} });
  assert.equal(authError.statusCode, 401);

  const route = router.stack.find(
    (layer) => layer.route?.path === '/' && layer.route.methods.get
  ).route;
  assert.equal(
    (await run(route.stack[0].handle, { user: { role: { permissions: [] } } })).statusCode,
    403
  );
  assert.equal(
    await run(route.stack[0].handle, {
      user: { role: { permissions: [{ module: 'Profit & Loss', read: true }] } },
    }),
    undefined
  );
});
