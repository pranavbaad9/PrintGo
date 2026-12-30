const { z } = require('zod');

// Auth Schemas
const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(6),
  }).strict(),
  query: z.any(),
  params: z.any(),
});

const sessionSchema = z.object({
  body: z.object({
    sessionCode: z.string().min(1).optional(),
    machineId: z.string().uuid().optional(),
  }).strict(),
  query: z.any(),
  params: z.any(),
});

// Jobs Schemas
const createJobSchema = z.object({
  body: z.object({
    file: z.object({
      originalName: z.string().min(1).max(255),
      filename: z.string().min(1).max(2048),
      mimetype: z.string().min(1).max(200),
      size: z.number().int().positive().max(50 * 1024 * 1024),
      pages: z.number().int().positive().max(5000).optional(),
      blankPages: z.number().int().min(0).max(500).optional(),
      isEncrypted: z.boolean().optional(),
      fileToken: z.string().min(1).optional(),
    }).strip(),
    settings: z.object({
      color: z.enum(['bw', 'color']).default('bw'),
      duplex: z.enum(['single', 'double']).default('single'),
      copies: z.number().int().min(1).max(100).default(1),
      pageRangeType: z.enum(['all', 'custom']).default('all'),
      customRange: z.preprocess(
        (val) => (typeof val === 'string' ? val.replace(/\s+/g, '') : val),
        z.string().max(200).nullable().optional()
      ),
      pagesToPrint: z.number().int().min(1).max(5000).default(1),
    }).refine(data => {
      if (data.pageRangeType === 'custom') {
        return !!data.customRange && /^[0-9]+(-[0-9]+)?(,[0-9]+(-[0-9]+)?)*$/.test(data.customRange);
      }
      return true;
    }, {
      message: "Invalid custom range format (expected e.g. 1-3, 5)",
      path: ["customRange"],
    }),
    blankPages: z.number().int().min(0).max(500).optional(),
    encryptedKey: z.string().max(4096).nullable().optional(),
    iv: z.string().max(128).nullable().optional(),
  }).strict(),
  query: z.any(),
  params: z.any(),
});

const updateJobStatusSchema = z.object({
  body: z.object({
    status: z.enum(['PENDING_PAYMENT', 'WAITING', 'PRINTING', 'COMPLETED', 'FAILED', 'CANCELLED', 'REFUNDED']),
  }).strip(),
  query: z.any(),
  params: z.object({
    id: z.string().min(1).max(64),
  }).strip(),
});

// Machines Schemas
const createMachineSchema = z.object({
  body: z.object({
    name: z.string().min(1),
    location: z.string().min(1),
    type: z.enum(['KIOSK', 'COUNTER']).default('KIOSK'),
    status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).default('ACTIVE'),
    companyId: z.string().uuid().nullable().optional(),
    adminEmail: z.string().email().optional(),
    adminPassword: z.string().min(6).max(128).optional(),
    adminName: z.string().min(1).max(120).optional(),
  }).strip(),
  query: z.any(),
  params: z.any(),
});

const updateMachineSchema = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    location: z.string().min(1).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional(),
    companyId: z.string().uuid().nullable().optional(),
  }).strip(),
  query: z.any(),
  params: z.object({
    id: z.string(),
  }).strip(),
});

// Companies Schemas
const createCompanySchema = z.object({
  body: z.object({
    name: z.string().min(1),
    contactPerson: z.string().min(1).optional(),
    email: z.string().email().optional(),
    contactEmail: z.string().email().optional(),
    phone: z.string().min(1).optional(),
    contactPhone: z.string().min(1).optional(),
    password: z.string().min(6).max(128).optional(),
  }).strip().refine(d => Boolean(d.email || d.contactEmail), {
    message: 'Company email is required',
    path: ['contactEmail'],
  }),
  query: z.any(),
  params: z.any(),
});

const resetCompanyPasswordSchema = z.object({
  body: z.object({
    password: z.string().min(6).max(128).optional(),
  }).strip(),
  query: z.any(),
  params: z.object({
    id: z.string().uuid(),
  }).strip(),
});

// Subscriptions Schemas
const createPlanSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(100),
    price: z.number().positive().max(1000000),
    billingType: z.enum(['MONTHLY', 'YEARLY', 'LIFETIME']).default('MONTHLY'),
    features: z.union([z.string(), z.record(z.any())]).optional(),
  }).strip(),
  query: z.any(),
  params: z.any(),
});

const createSubscriptionSchema = z.object({
  body: z.object({
    machineId: z.string().uuid(),
    planId: z.string().uuid(),
    billingType: z.enum(['MONTHLY', 'YEARLY', 'LIFETIME']),
  }).strip(),
  query: z.any(),
  params: z.any(),
});

const cancelSubscriptionSchema = z.object({
  body: z.any(),
  query: z.any(),
  params: z.object({
    id: z.string().uuid(),
  }).strip(),
});

module.exports = {
  loginSchema,
  sessionSchema,
  createJobSchema,
  updateJobStatusSchema,
  createMachineSchema,
  updateMachineSchema,
  createCompanySchema,
  resetCompanyPasswordSchema,
  createPlanSchema,
  createSubscriptionSchema,
  cancelSubscriptionSchema,
};
