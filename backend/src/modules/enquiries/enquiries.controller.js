const prisma = require('../../utils/prisma');
const logger = require('../../utils/logger');

const VALID_INTERESTS = new Set(['KIOSK', 'SHOP_SOFTWARE', 'BOTH']);
const VALID_LOCATIONS = new Set(['COLLEGE_HOSTEL', 'COURT_BANK', 'PRINT_SHOP', 'OTHER']);
const VALID_STATUSES = new Set(['NEW', 'CONTACTED', 'DEMO_DONE', 'CONVERTED', 'CLOSED']);

const INTEREST_LABELS = {
  KIOSK: 'Self-Print Kiosk Machine',
  SHOP_SOFTWARE: 'Shop Software',
  BOTH: 'Both / Distribution',
};

const LOCATION_LABELS = {
  COLLEGE_HOSTEL: 'College / Hostel',
  COURT_BANK: 'Court / Bank / Govt',
  PRINT_SHOP: 'My Print Shop',
  OTHER: 'Other',
};

function normalizeWhatsapp(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

function buildWaLink(name, whatsapp, interest) {
  const digits = normalizeWhatsapp(whatsapp);
  const full = digits.length === 10 ? `91${digits}` : digits;
  const interestText = INTEREST_LABELS[interest] || 'PrintGo';
  const msg = `Hi ${name}! Thanks for your PrintGo enquiry for ${interestText}. Sharing the setup details, demo & pricing below:`;
  return `https://wa.me/${full}?text=${encodeURIComponent(msg)}`;
}

function csvCell(value) {
  let str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",]/.test(str)) {
    str = `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

function safeSheetText(value) {
  const str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

async function syncEnquiryToGoogleSheet(record) {
  const webhookUrl = String(process.env.GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
  if (!webhookUrl) return;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const payload = {
      secret: String(process.env.GOOGLE_SHEETS_WEBHOOK_SECRET || ''),
      submittedAt: new Date(record.createdAt).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
      }),
      name: safeSheetText(record.name),
      whatsapp: record.whatsapp,
      city: safeSheetText(record.city),
      interest: INTEREST_LABELS[record.interest] || record.interest,
      locationType: LOCATION_LABELS[record.locationType] || record.locationType,
      status: record.status || 'NEW',
      notes: safeSheetText(record.notes || ''),
      source: record.source || 'instagram',
      whatsappLink: buildWaLink(record.name, record.whatsapp, record.interest),
      leadId: record.id,
    };

    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      signal: controller.signal,
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      logger.warn(`Google Sheets webhook responded with HTTP ${resp.status} for lead ${record.id}`);
    }
  } catch (err) {
    logger.warn(`Google Sheets webhook sync failed for lead ${record.id}: ${err.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

exports.createEnquiry = async (req, res, next) => {
  try {
    const body = req.body || {};

    // Silent honeypot for spam bots
    if (body.website_url && String(body.website_url).trim() !== '') {
      return res.status(201).json({ success: true, data: { id: 'ok' } });
    }

    const name = String(body.name || '').trim().slice(0, 120);
    const whatsapp = normalizeWhatsapp(body.whatsapp);
    const city = String(body.city || '').trim().slice(0, 120);
    const interest = String(body.interest || '').trim().toUpperCase();
    const locationType = String(body.locationType || '').trim().toUpperCase();
    const notesRaw = body.notes !== undefined && body.notes !== null ? String(body.notes).trim().slice(0, 600) : '';
    const notes = notesRaw || null;
    const sourceRaw = String(body.source || 'instagram').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const source = (sourceRaw || 'instagram').slice(0, 60);

    if (name.length < 2) {
      return res.status(400).json({ success: false, message: 'Please enter your full name.' });
    }
    if (whatsapp.length < 10 || whatsapp.length > 15) {
      return res.status(400).json({ success: false, message: 'Please enter a valid 10-digit WhatsApp number.' });
    }
    if (city.length < 2) {
      return res.status(400).json({ success: false, message: 'Please enter your city and state.' });
    }
    if (!VALID_INTERESTS.has(interest)) {
      return res.status(400).json({ success: false, message: 'Please select what you are interested in.' });
    }
    if (!VALID_LOCATIONS.has(locationType)) {
      return res.status(400).json({ success: false, message: 'Please select your target location.' });
    }

    // Rapid duplicate guard (same WhatsApp number within last 60 seconds)
    const since = new Date(Date.now() - 60 * 1000);
    const existing = await prisma.leadEnquiry.findFirst({
      where: {
        whatsapp,
        createdAt: { gte: since },
      },
      select: { id: true, name: true },
      orderBy: { createdAt: 'desc' },
    });

    if (existing) {
      return res.status(200).json({
        success: true,
        data: { id: existing.id, name: existing.name, duplicate: true },
      });
    }

    const created = await prisma.leadEnquiry.create({
      data: {
        name,
        whatsapp,
        city,
        interest,
        locationType,
        notes,
        source,
        ipAddress: (req.ip || '').slice(0, 64) || null,
      },
    });

    logger.info(`New lead enquiry captured: ${created.id} (${interest} · ${city})`);

    // Non-blocking real-time sync to Google Sheets (if configured)
    syncEnquiryToGoogleSheet(created).catch(() => {});

    return res.status(201).json({
      success: true,
      data: { id: created.id, name: created.name },
    });
  } catch (err) {
    next(err);
  }
};

exports.listEnquiries = async (req, res, next) => {
  try {
    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const interestFilter = String(req.query.interest || '').trim().toUpperCase();

    const where = {};
    if (statusFilter && VALID_STATUSES.has(statusFilter)) {
      where.status = statusFilter;
    }
    if (interestFilter && VALID_INTERESTS.has(interestFilter)) {
      where.interest = interestFilter;
    }

    const [enquiries, total, newCount, kioskCount, shopCount] = await Promise.all([
      prisma.leadEnquiry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
      prisma.leadEnquiry.count(),
      prisma.leadEnquiry.count({ where: { status: 'NEW' } }),
      prisma.leadEnquiry.count({ where: { interest: { in: ['KIOSK', 'BOTH'] } } }),
      prisma.leadEnquiry.count({ where: { interest: { in: ['SHOP_SOFTWARE', 'BOTH'] } } }),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        enquiries,
        counts: { total, newCount, kioskCount, shopCount },
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.updateEnquiry = async (req, res, next) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const data = {};

    if (body.status !== undefined) {
      const nextStatus = String(body.status).trim().toUpperCase();
      if (!VALID_STATUSES.has(nextStatus)) {
        return res.status(400).json({ success: false, message: 'Invalid enquiry status.' });
      }
      data.status = nextStatus;
    }

    if (body.adminNote !== undefined) {
      const note = body.adminNote === null ? '' : String(body.adminNote).trim().slice(0, 500);
      data.adminNote = note || null;
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update.' });
    }

    const updated = await prisma.leadEnquiry.update({
      where: { id },
      data,
    });

    return res.status(200).json({ success: true, data: updated });
  } catch (err) {
    if (err && err.code === 'P2025') {
      return res.status(404).json({ success: false, message: 'Enquiry not found.' });
    }
    next(err);
  }
};

exports.deleteEnquiry = async (req, res, next) => {
  try {
    const { id } = req.params;
    await prisma.leadEnquiry.delete({ where: { id } });
    return res.status(200).json({ success: true });
  } catch (err) {
    if (err && err.code === 'P2025') {
      return res.status(404).json({ success: false, message: 'Enquiry not found.' });
    }
    next(err);
  }
};

exports.exportEnquiriesCsv = async (req, res, next) => {
  try {
    const rows = await prisma.leadEnquiry.findMany({
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });

    const header = [
      'Name',
      'WhatsApp',
      'City',
      'Interest',
      'Target Location',
      'Status',
      'Notes',
      'Admin Note',
      'Source',
      'Submitted At',
      'WhatsApp Link',
    ].join(',');

    const lines = rows.map((r) => [
      csvCell(r.name),
      csvCell(r.whatsapp),
      csvCell(r.city),
      csvCell(INTEREST_LABELS[r.interest] || r.interest),
      csvCell(LOCATION_LABELS[r.locationType] || r.locationType),
      csvCell(r.status),
      csvCell(r.notes || ''),
      csvCell(r.adminNote || ''),
      csvCell(r.source),
      csvCell(new Date(r.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })),
      csvCell(buildWaLink(r.name, r.whatsapp, r.interest)),
    ].join(','));

    // UTF-8 BOM so Excel opens Hindi/Devanagari names cleanly
    const csv = `\uFEFF${header}\n${lines.join('\n')}\n`;
    const dateTag = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="printgo-leads-${dateTag}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(csv);
  } catch (err) {
    next(err);
  }
};
