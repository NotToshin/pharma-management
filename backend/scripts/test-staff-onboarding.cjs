const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

// Isolated stubs; no MongoDB connection or real credentials are used.
process.env.DATABASE_URL = 'mongodb://localhost:27017/staff-id-tests';
process.env.JWT_SECRET = 'staff-test-secret';
process.env.JWT_ACCESS_SECRET = 'staff-test-access';
process.env.JWT_REFRESH_SECRET = 'staff-test-refresh';
global.prisma = {
  staff: { findMany() {}, findUnique() {}, create() {} },
  role: { findUnique() {} },
  systemUser: { findMany() {} },
  $transaction() {},
};
const { Prisma } = require('@prisma/client');
const prisma = require('../src/utils/prisma').default;
const { staffService } = require('../src/services/staffService');
const { auditLogService } = require('../src/services/auditLogService');
const { createStaffSchema, updateStaffSchema } = require('../src/validations/staffValidation');
const { employeeIdSchema: frontendIdSchema } = require('../../frontend/lib/validations/staffValidation');
const year = new Date().getFullYear();
const compactPrefix = `AKP-${year}`;
const prefix = `${compactPrefix}-`;
const input = (overrides = {}) => ({ fullName: 'Test Employee', phone: '123', roleId: 'role-1', ...overrides });
const duplicateError = () => new Prisma.PrismaClientKnownRequestError('Duplicate employee ID', {
  code: 'P2002', clientVersion: '5', meta: { target: 'Staff_empId_key' },
});
let state;
let failAllocation;

beforeEach(() => {
  state = { staff: [{ id: 'staff-1', empId: `${prefix}001`, fullName: 'Existing Employee' }], allocations: [] };
  failAllocation = false;
  mock.method(auditLogService, 'recordAuditEvent', async () => undefined);
  mock.method(prisma.staff, 'findMany', async () => structuredClone(state.staff));
  mock.method(prisma.staff, 'findUnique', async ({ where }) =>
    structuredClone(state.staff.find(row => where.id ? row.id === where.id : row.empId === where.empId) || null));
  mock.method(prisma.role, 'findUnique', async () => ({ id: 'role-1', name: 'Test Role' }));
  mock.method(prisma.systemUser, 'findMany', async () => []);
  mock.method(prisma.staff, 'create', async ({ data }) => {
    if (state.staff.some(row => row.empId === data.empId)) throw duplicateError();
    const saved = { id: `staff-${state.staff.length + 1}`, ...data };
    state.staff.push(saved);
    return structuredClone(saved);
  });
  mock.method(prisma, '$transaction', async callback => {
    const draft = structuredClone(state);
    const result = await callback({
      staff: {
        update: async ({ where, data }) => {
          if (data.empId && draft.staff.some(row => row.id !== where.id && row.empId === data.empId)) throw duplicateError();
          const row = draft.staff.find(row => row.id === where.id);
          Object.assign(row, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)));
          return structuredClone(row);
        },
      },
      mioZoneAllocation: {
        updateMany: async ({ where, data }) => {
          if (failAllocation) throw new Error('Allocation write failed');
          for (const row of draft.allocations) {
            if (row.staffId === where.OR[0].staffId ||
                (row.staffId == null && row.employeeId === where.OR[1].employeeId)) {
              Object.assign(row, data);
            }
          }
        },
      },
    });
    state = draft;
    return result;
  });
});
afterEach(() => mock.restoreAll());

test('preview uses the highest current-year or legacy sequence, handles 999 rollover, and never writes', async () => {
  state.staff.push({ empId: `${String(year).slice(-2)}999` }, { empId: `AKP-${year - 1}-9999` }, { empId: 'invalid' });
  const prior = structuredClone(state);
  assert.equal(await staffService.getNextEmployeeId(), `${compactPrefix}1000`);
  assert.deepEqual(state, prior);
  assert.equal(prisma.staff.create.mock.callCount(), 0);
  state.staff = [];
  assert.equal(await staffService.getNextEmployeeId(), `${compactPrefix}001`);
});

test('frontend and backend reject malformed IDs; create can omit ID, edit can preserve it', () => {
  for (const value of ['', 'AKP-', '2026-001', 'akp-2026-001', 'AKP-2026-01', 'AKP-20x6-001', 'AKP-2026-abc', 'AKP-2026-001 extra']) {
    assert.equal(frontendIdSchema.safeParse(value).success, false, value);
    assert.equal(createStaffSchema.safeParse({ body: input({ empId: value }) }).success, false, value);
    assert.equal(updateStaffSchema.safeParse({ params: { id: 'staff-1' }, body: { empId: value } }).success, false, value);
  }
  for (const value of [`${compactPrefix}001`, `${prefix}001`, ' AKP-2020-1000 ']) {
    assert.equal(frontendIdSchema.parse(value), value.trim());
    assert.equal(createStaffSchema.parse({ body: input({ empId: value }) }).body.empId, value.trim());
    assert.equal(updateStaffSchema.parse({ params: { id: 'staff-1' }, body: { empId: value } }).body.empId, value.trim());
  }
  assert.equal(createStaffSchema.safeParse({ body: input() }).success, true);
  assert.equal(updateStaffSchema.safeParse({ params: { id: 'staff-1' }, body: { fullName: 'Updated' } }).success, true);
});

test('omitting ID creates the next number; a valid custom ID is saved exactly', async () => {
  assert.equal((await staffService.createStaff(input())).empId, `${compactPrefix}002`);
  assert.equal((await staffService.createStaff(input({ empId: ` ${compactPrefix}050 ` }))).empId, `${compactPrefix}050`);
  assert.equal(await staffService.getNextEmployeeId(), `${compactPrefix}051`);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 2);
});

test('malformed and duplicate custom IDs reject creation without silently allocating another', async () => {
  await assert.rejects(staffService.createStaff(input({ empId: 'AKP-' })), /AKP-YYYYNNN/);
  await assert.rejects(staffService.createStaff(input({ empId: `${prefix}001` })), /already in use/);
  assert.equal(prisma.staff.create.mock.callCount(), 0);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 0);
});

test('automatic numbering retries a concurrent unique conflict without creating a duplicate', async () => {
  const normalCreate = prisma.staff.create;
  let first = true;
  mock.method(prisma.staff, 'create', async args => {
    if (first) {
      first = false;
      state.staff.push({ id: 'rival', empId: args.data.empId });
      throw duplicateError();
    }
    return normalCreate(args);
  });
  assert.equal((await staffService.createStaff(input())).empId, `${compactPrefix}003`);
  assert.equal(state.staff.length, 3);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 1);
});

test('a concurrent custom-ID conflict is rejected, never replaced by another number', async () => {
  mock.method(prisma.staff, 'create', async () => { throw duplicateError(); });
  await assert.rejects(staffService.createStaff(input({ empId: `${compactPrefix}002` })), /already in use/);
  assert.equal(prisma.staff.create.mock.callCount(), 1);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 0);
});

test('editing ID persists it and synchronizes linked and unlinked legacy zone allocations', async () => {
  state.allocations = [
    { staffId: 'staff-1', employeeId: `${prefix}001` },
    { staffId: null, employeeId: `${prefix}001` },
    { employeeId: `${prefix}001` },
    { staffId: 'staff-other', employeeId: `${prefix}001` },
  ];
  const saved = await staffService.updateStaff('staff-1', { empId: `${compactPrefix}077` });
  assert.equal(saved.empId, `${compactPrefix}077`);
  assert.ok(state.allocations.slice(0, 3).every(row => row.staffId === 'staff-1' && row.employeeId === `${compactPrefix}077`));
  assert.equal(state.allocations[3].employeeId, `${prefix}001`);
  const event = auditLogService.recordAuditEvent.mock.calls[0].arguments[0];
  assert.equal(event.priorPayload.empId, `${prefix}001`);
  assert.equal(event.newPayload.empId, `${compactPrefix}077`);
});

test('unchanged IDs and edits omitting the ID preserve it; invalid and duplicate edits fail', async () => {
  await staffService.updateStaff('staff-1', { empId: `${prefix}001` });
  await staffService.updateStaff('staff-1', { fullName: 'Updated' });
  assert.equal(state.staff[0].empId, `${prefix}001`);
  state.staff.push({ id: 'other', empId: `${prefix}002` });
  await assert.rejects(staffService.updateStaff('staff-1', { empId: `${prefix}002` }), /already in use/);
  await assert.rejects(staffService.updateStaff('staff-1', { empId: 'AKP-' }), /AKP-YYYYNNN/);
  assert.equal(state.staff[0].empId, `${prefix}001`);
});

test('legacy two-hyphen IDs remain editable after the switch to one hyphen', async () => {
  const saved = await staffService.updateStaff('staff-1', { empId: `${prefix}099` });
  assert.equal(saved.empId, `${prefix}099`);
});

test('allocation failure rolls back the ID change and does not audit success', async () => {
  failAllocation = true;
  await assert.rejects(staffService.updateStaff('staff-1', { empId: `${compactPrefix}099` }), /Allocation write failed/);
  assert.equal(state.staff[0].empId, `${prefix}001`);
  assert.equal(auditLogService.recordAuditEvent.mock.callCount(), 0);
});

test('preview and create/update routes require authentication before accessing staff data', async () => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/staff', require('../src/routes/staffRoutes').default);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/staff`;
    for (const [path, method] of [['/next-employee-id', 'GET'], ['', 'POST'], ['/staff-1', 'PUT']]) {
      const response = await fetch(`${base}${path}`, { method });
      assert.equal(response.status, 401);
    }
    assert.equal(prisma.staff.findMany.mock.callCount(), 0);
    assert.equal(prisma.staff.create.mock.callCount(), 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
