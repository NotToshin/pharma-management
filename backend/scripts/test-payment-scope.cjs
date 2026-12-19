const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL ||= 'mongodb://localhost:27017/payment-scope-tests';
process.env.JWT_ACCESS_SECRET ||= 'payment-scope-access';
process.env.JWT_REFRESH_SECRET ||= 'payment-scope-refresh';

const unexpected = async () => { throw new Error('Unexpected database operation in test'); };
global.prisma = {
  expenseVoucher: Object.fromEntries(
    ['findUnique', 'findFirst', 'findMany', 'count', 'create', 'update', 'updateMany', 'delete'].map(method => [method, unexpected])
  ),
  financialAccount: Object.fromEntries(
    ['findUnique', 'findFirst', 'update'].map(method => [method, unexpected])
  ),
  journalTransaction: Object.fromEntries(
    ['count', 'create'].map(method => [method, unexpected])
  ),
  auditLog: { findMany: unexpected },
  systemUser: { findMany: unexpected },
  $transaction: unexpected,
};

const prisma = require('../dist/utils/prisma').default;
const { paymentService } = require('../dist/services/paymentService');
const { resolveCreatorScope } = require('../dist/services/dataScopeService');
const { auditLogService } = require('../dist/services/auditLogService');
const { createVoucherSchema } = require('../dist/validations/paymentValidation');

const normalize = value => (value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const voucher = (overrides = {}) => ({
  id: 'v1',
  voucherNo: 'AKP-EXP-TEST-0001',
  payeeName: 'Test Payee',
  payeeType: 'General / Other',
  category: 'Office & Administration',
  fundingSource: 'Cash Safe',
  sourceDetail: 'Head Office Cash Safe',
  amount: 100,
  paymentDate: '16 Dec 2026',
  status: 'Disbursed',
  preparedBy: 'Alice',
  createdAt: new Date('2026-12-16T00:00:00Z'),
  ...overrides,
});

const creatorFilter = where => {
  const clauses = Array.isArray(where?.AND) ? where.AND : [];
  for (const clause of clauses) {
    if (clause?.preparedBy?.equals) return clause.preparedBy.equals;
  }
  return null;
};

let vouchers;

beforeEach(() => {
  vouchers = [voucher()];

  mock.method(prisma.expenseVoucher, 'findMany', async (args = {}) => {
    const owner = creatorFilter(args.where);
    return vouchers.filter(item => !owner || normalize(item.preparedBy) === normalize(owner));
  });
  mock.method(prisma.expenseVoucher, 'count', async (args = {}) => {
    const owner = creatorFilter(args.where);
    return vouchers.filter(item => !owner || normalize(item.preparedBy) === normalize(owner)).length;
  });
  mock.method(prisma.expenseVoucher, 'findUnique', async ({ where }) => {
    if (where.id) return vouchers.find(item => item.id === where.id) || null;
    if (where.voucherNo) return vouchers.find(item => item.voucherNo === where.voucherNo) || null;
    return null;
  });
  mock.method(prisma.expenseVoucher, 'create', async ({ data }) => {
    const created = { id: `new-${vouchers.length + 1}`, ...data };
    vouchers.push(created);
    return created;
  });
  mock.method(prisma.expenseVoucher, 'update', unexpected);
  mock.method(prisma.expenseVoucher, 'delete', unexpected);
  mock.method(prisma, '$transaction', async callback => callback(prisma));
  mock.method(auditLogService, 'recordAuditEvent', async () => undefined);
});

afterEach(() => mock.restoreAll());

test('creator scope is unrestricted only for administrators and super administrators', () => {
  assert.deepEqual(
    resolveCreatorScope({
      name: 'Super Administrator',
      role: { code: 'SUPER_ADMIN', name: 'Super Administrator' },
    }),
    { unrestricted: true, ownerName: null }
  );
  assert.deepEqual(
    resolveCreatorScope({
      name: 'Administrator',
      role: { code: 'ADMIN', name: 'Administrator' },
    }),
    { unrestricted: true, ownerName: null }
  );
  assert.deepEqual(
    resolveCreatorScope({
      name: '  Yeasin  ',
      role: { code: 'MIO_FIELD', name: 'Medical Information Officer' },
    }),
    { unrestricted: false, ownerName: 'Yeasin' }
  );
  assert.deepEqual(
    resolveCreatorScope({
      name: 'Normal User',
      role: { code: 'USER', name: 'Normal User' },
    }),
    { unrestricted: false, ownerName: 'Normal User' }
  );
  assert.throws(() => resolveCreatorScope({ name: '', role: { code: 'USER', name: 'User' } }), /operator name/);
});

test('voucher lists and metrics are limited to the creator for non-administrators', async () => {
  vouchers = [
    voucher({ id: 'v1', voucherNo: 'AKP-EXP-TEST-0001', preparedBy: 'Alice', amount: 100 }),
    voucher({ id: 'v2', voucherNo: 'AKP-EXP-TEST-0002', preparedBy: 'Bob', amount: 200 }),
  ];

  const alice = { unrestricted: false, ownerName: 'alice' };
  const admin = { unrestricted: true, ownerName: null };

  const ownList = await paymentService.getAllVouchers({}, alice);
  const allList = await paymentService.getAllVouchers({}, admin);
  assert.deepEqual(ownList.vouchers.map(item => item.id), ['v1']);
  assert.equal(ownList.meta.total, 1);
  assert.deepEqual(allList.vouchers.map(item => item.id), ['v1', 'v2']);
  assert.equal(allList.meta.total, 2);

  const ownMetrics = await paymentService.getVoucherMetrics(alice);
  const allMetrics = await paymentService.getVoucherMetrics(admin);
  assert.equal(ownMetrics.totalVouchers, 1);
  assert.equal(ownMetrics.totalDisbursedBDT, 100);
  assert.equal(allMetrics.totalVouchers, 2);
  assert.equal(allMetrics.totalDisbursedBDT, 300);
});

test('out-of-scope detail, update, authorize, and delete return not found', async () => {
  vouchers = [voucher({ id: 'v1', preparedBy: 'Alice' })];
  const bob = { unrestricted: false, ownerName: 'Bob' };
  const admin = { unrestricted: true, ownerName: null };

  await assert.rejects(paymentService.getVoucherById('v1', bob), error => error.statusCode === 404);
  await assert.rejects(
    paymentService.updateVoucher('v1', { amount: 200 }, 'Bob', bob),
    error => error.statusCode === 404
  );
  await assert.rejects(
    paymentService.authorizeVoucher('v1', 'approve', {}, bob),
    error => error.statusCode === 404
  );
  await assert.rejects(
    paymentService.deleteVoucher('v1', 'Bob', bob),
    error => error.statusCode === 404
  );

  const adminVoucher = await paymentService.getVoucherById('v1', admin);
  assert.equal(adminVoucher.id, 'v1');
});

test('create stores the authenticated actor as preparedBy and ignores client input', async () => {
  const body = {
    voucherNo: 'AKP-EXP-TEST-9999',
    payeeName: 'Test Payee',
    category: 'Office & Administration',
    fundingSource: 'Cash Safe',
    sourceDetail: 'Head Office Cash Safe',
    financialAccountId: 'account-1',
    amount: 100,
    paymentDate: '16 Dec 2026',
    status: 'Draft',
    preparedBy: 'Spoofed Name',
  };

  const parsed = createVoucherSchema.parse({ body });
  assert.equal(Object.hasOwn(parsed.body, 'preparedBy'), false);

  const created = await paymentService.createVoucher(body, 'Alice');
  const saved = prisma.expenseVoucher.create.mock.calls[0].arguments[0].data;
  assert.equal(saved.preparedBy, 'Alice');
  assert.equal(created.preparedBy, 'Alice');
});
