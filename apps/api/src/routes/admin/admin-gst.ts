// Admin GST Report Dashboard (Phase 8).
//
// Queries SubscriptionPayment.gst_amount / gst_invoice_number data to provide
// a GST overview, monthly breakdown, and per-retailer summaries.
//
// SECURITY: guarded by adminAuthPreHandler (admin key + CSRF).

import { prisma } from '@kanchuki/db';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  type DateRange,
  GST_SUM_SELECT,
  addonWhere,
  byDateDesc,
  mergeByRetailer,
  mergeSums,
} from '../../lib/addon-gst-report.js';
import {
  EMPTY_ARCHIVE_SUM,
  archiveKind,
  archiveWhere,
  includeArchive,
} from '../../lib/gst-invoice-archive.js';
import { queryBool } from '../../lib/query-bool.js';
import { adminAuthPreHandler } from '../admin-auth.js';

export const adminGstRoutes: FastifyPluginAsync = async (server) => {
  server.addHook('preHandler', adminAuthPreHandler);

  // ─── GET /admin/gst/summary ─────────────────────────────────────
  server.get('/gst/summary', async (request) => {
    const q = z
      .object({
        month: z.coerce.number().int().min(1).max(12).optional(),
        year: z.coerce.number().int().min(2020).max(2100).optional(),
        retailer_id: z.string().optional(),
      })
      .safeParse(request.query);
    if (!q.success) throw q.error;

    const where: Record<string, unknown> = {};
    if (q.success) {
      if (q.data.retailer_id) where.retailer_id = q.data.retailer_id;
      if (q.data.month && q.data.year) {
        const start = new Date(q.data.year, q.data.month - 1, 1);
        const end = new Date(q.data.year, q.data.month, 1);
        where.created_at = { gte: start, lt: end };
      } else if (q.data.year) {
        const start = new Date(q.data.year, 0, 1);
        const end = new Date(q.data.year + 1, 0, 1);
        where.created_at = { gte: start, lt: end };
      }
    }

    where.status = 'success';

    // Add-on pack invoices live on quota_addon_purchases; paid-date window.
    const aWhere = addonWhere({
      retailerId: q.success ? q.data.retailer_id : undefined,
      range: where.created_at as DateRange,
    });
    const [subResult, subInvoiced, addonResult, addonInvoiced, archived] = await Promise.all([
      prisma.subscriptionPayment.aggregate({ where, _sum: GST_SUM_SELECT, _count: true }),
      prisma.subscriptionPayment.count({ where: { ...where, gst_invoice_number: { not: null } } }),
      prisma.quotaAddonPurchase.aggregate({ where: aWhere, _sum: GST_SUM_SELECT, _count: true }),
      prisma.quotaAddonPurchase.count({ where: { ...aWhere, gst_invoice_number: { not: null } } }),
      includeArchive({ retailerId: q.success ? q.data.retailer_id : undefined })
        ? prisma.gstInvoiceArchive.aggregate({
            where: archiveWhere({ range: where.created_at as DateRange }),
            _sum: GST_SUM_SELECT,
            _count: true,
          })
        : EMPTY_ARCHIVE_SUM,
    ]);
    const result = mergeSums(mergeSums(subResult, addonResult), archived);
    const invoicedCount = subInvoiced + addonInvoiced + archived._count;

    const subtotal = result._sum?.amount_excluding_gst ?? 0;
    const totalGst = result._sum?.gst_amount ?? 0;
    const totalSales = result._sum?.amount_inr ?? 0;
    const totalOrders = result._count;

    return {
      data: {
        total_orders: totalOrders,
        invoiced_orders: invoicedCount,
        pending_invoices: totalOrders - invoicedCount,
        total_taxable: subtotal,
        total_gst: totalGst,
        total_sales: totalSales,
        cgst: result._sum?.cgst_amount ?? 0,
        sgst: result._sum?.sgst_amount ?? 0,
        igst: result._sum?.igst_amount ?? 0,
      },
    };
  });

  // ─── GET /admin/gst/monthly ─────────────────────────────────────
  server.get('/gst/monthly', async (request) => {
    const q = z
      .object({
        year: z.coerce.number().int().min(2020).max(2100).optional(),
        retailer_id: z.string().optional(),
      })
      .safeParse(request.query);
    if (!q.success) throw q.error;

    const year = q.success && q.data.year ? q.data.year : new Date().getFullYear();
    const startOfYear = new Date(year, 0, 1);
    const endOfYear = new Date(year + 1, 0, 1);

    const where: Record<string, unknown> = {
      created_at: { gte: startOfYear, lt: endOfYear },
      status: 'success',
    };
    if (q.success && q.data.retailer_id) where.retailer_id = q.data.retailer_id;

    const [subMonthly, addonMonthly, archivedMonthly] = await Promise.all([
      prisma.subscriptionPayment.groupBy({
        by: ['created_at'],
        where,
        _sum: GST_SUM_SELECT,
        _count: true,
      }),
      prisma.quotaAddonPurchase.groupBy({
        by: ['completed_at'],
        where: addonWhere({
          retailerId: q.success ? q.data.retailer_id : undefined,
          range: { gte: startOfYear, lt: endOfYear },
        }),
        _sum: GST_SUM_SELECT,
        _count: true,
      }),
      includeArchive({ retailerId: q.success ? q.data.retailer_id : undefined })
        ? prisma.gstInvoiceArchive.groupBy({
            by: ['invoice_date'],
            where: archiveWhere({ range: { gte: startOfYear, lt: endOfYear } }),
            _sum: GST_SUM_SELECT,
            _count: true,
          })
        : [],
    ]);
    const monthlyData = [
      ...subMonthly,
      ...addonMonthly.map((r) => ({ ...r, created_at: r.completed_at as Date })),
      ...archivedMonthly.map((r) => ({ ...r, created_at: r.invoice_date })),
    ];

    const months: Record<
      number,
      {
        taxable: number;
        gst: number;
        cgst: number;
        sgst: number;
        igst: number;
        sales: number;
        orders: number;
      }
    > = {};
    for (let m = 0; m < 12; m++) {
      months[m] = { taxable: 0, gst: 0, cgst: 0, sgst: 0, igst: 0, sales: 0, orders: 0 };
    }

    for (const row of monthlyData) {
      const m = new Date(row.created_at).getMonth();
      const entry = months[m];
      if (entry) {
        entry.taxable += (row._sum?.amount_excluding_gst ?? 0) as number;
        entry.gst += (row._sum?.gst_amount ?? 0) as number;
        entry.cgst += (row._sum?.cgst_amount ?? 0) as number;
        entry.sgst += (row._sum?.sgst_amount ?? 0) as number;
        entry.igst += (row._sum?.igst_amount ?? 0) as number;
        entry.sales += (row._sum?.amount_inr ?? 0) as number;
        entry.orders += (row._count ?? 0) as number;
      }
    }

    const result = Object.entries(months).map(([m, data]) => ({
      month: Number.parseInt(m) + 1,
      month_name: new Date(year, Number.parseInt(m)).toLocaleString('en-IN', { month: 'short' }),
      taxable: data.taxable,
      gst: data.gst,
      cgst: data.cgst,
      sgst: data.sgst,
      igst: data.igst,
      sales: data.sales,
      orders: data.orders,
    }));

    return { data: { year, months: result } };
  });

  // ─── GET /admin/gst/by-retailer ─────────────────────────────────
  server.get('/gst/by-retailer', async (request) => {
    const q = z
      .object({
        month: z.coerce.number().int().min(1).max(12).optional(),
        year: z.coerce.number().int().min(2020).max(2100).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .safeParse(request.query);
    if (!q.success) throw q.error;

    const where: Record<string, unknown> = {
      status: 'success',
    };

    if (q.success) {
      if (q.data.month && q.data.year) {
        const start = new Date(q.data.year, q.data.month - 1, 1);
        const end = new Date(q.data.year, q.data.month, 1);
        where.created_at = { gte: start, lt: end };
      } else if (q.data.year) {
        const start = new Date(q.data.year, 0, 1);
        const end = new Date(q.data.year + 1, 0, 1);
        where.created_at = { gte: start, lt: end };
      }
    }

    const limit = q.success && q.data.limit ? q.data.limit : 20;

    // Pull a generous slice from each source, merge per retailer, THEN cut to `limit`: a
    // retailer in the combined top N can sit outside either table's own top N.
    // ponytail: 5000 per source; page properly if retailer count ever exceeds it.
    const [subByRetailer, addonByRetailer, archivedByBuyer] = await Promise.all([
      prisma.subscriptionPayment.groupBy({
        by: ['retailer_id'],
        where,
        _sum: GST_SUM_SELECT,
        _count: true,
        orderBy: { _sum: { gst_amount: 'desc' } },
        take: 5000,
      }),
      prisma.quotaAddonPurchase.groupBy({
        by: ['retailer_id'],
        where: addonWhere({ range: where.created_at as DateRange }),
        _sum: GST_SUM_SELECT,
        _count: true,
        orderBy: { _sum: { gst_amount: 'desc' } },
        take: 5000,
      }),
      prisma.gstInvoiceArchive.groupBy({
        by: ['buyer_gstin', 'buyer_name'],
        where: archiveWhere({ range: where.created_at as DateRange }),
        _sum: GST_SUM_SELECT,
        _count: true,
        orderBy: { _sum: { gst_amount: 'desc' } },
        take: 5000,
      }),
    ]);
    // Deleted retailers have no id left, so they group by the invoice's buyer.
    const archivedKey = (r: { buyer_gstin: string | null; buyer_name: string }) =>
      `archived:${r.buyer_gstin ?? r.buyer_name}`;
    const archivedBuyers = new Map(archivedByBuyer.map((r) => [archivedKey(r), r]));
    const byRetailer = mergeByRetailer(
      mergeByRetailer(subByRetailer, addonByRetailer),
      archivedByBuyer.map((r) => ({ retailer_id: archivedKey(r), _sum: r._sum, _count: r._count })),
    ).slice(0, limit);

    const retailerIds = byRetailer.map((r) => r.retailer_id);
    const retailers = await prisma.retailer.findMany({
      where: { id: { in: retailerIds } },
      select: { id: true, shop_name: true, city: true, gstin: true },
    });
    const retailerMap = new Map(retailers.map((r) => [r.id, r]));

    const result = byRetailer.map((r) => {
      const info = retailerMap.get(r.retailer_id);
      const buyer = archivedBuyers.get(r.retailer_id);
      return {
        retailer_id: r.retailer_id,
        shop_name: info?.shop_name ?? buyer?.buyer_name ?? 'Unknown',
        city: info?.city ?? '',
        gstin: info?.gstin ?? buyer?.buyer_gstin ?? null,
        payments: r._count,
        taxable: r._sum?.amount_excluding_gst ?? 0,
        gst: r._sum?.gst_amount ?? 0,
        cgst: r._sum?.cgst_amount ?? 0,
        sgst: r._sum?.sgst_amount ?? 0,
        igst: r._sum?.igst_amount ?? 0,
        sales: r._sum?.amount_inr ?? 0,
      };
    });

    return { data: result };
  });

  // ─── GET /admin/gst/transactions ─────────────────────────────────
  server.get('/gst/transactions', async (request) => {
    const q = z
      .object({
        month: z.coerce.number().int().min(1).max(12).optional(),
        year: z.coerce.number().int().min(2020).max(2100).optional(),
        retailer_id: z.string().optional(),
        invoiced: queryBool(),
        page: z.coerce.number().int().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .safeParse(request.query);
    if (!q.success) throw q.error;

    const where: Record<string, unknown> = {
      status: 'success',
    };

    if (q.success) {
      if (q.data.retailer_id) where.retailer_id = q.data.retailer_id;
      if (q.data.invoiced !== undefined) {
        where.gst_invoice_number = q.data.invoiced ? { not: null } : null;
      }
      if (q.data.month && q.data.year) {
        const start = new Date(q.data.year, q.data.month - 1, 1);
        const end = new Date(q.data.year, q.data.month, 1);
        where.created_at = { gte: start, lt: end };
      } else if (q.data.year) {
        const start = new Date(q.data.year, 0, 1);
        const end = new Date(q.data.year + 1, 0, 1);
        where.created_at = { gte: start, lt: end };
      }
    }

    const page = q.success && q.data.page ? q.data.page : 1;
    const limit = q.success && q.data.limit ? q.data.limit : 50;
    const skip = (page - 1) * limit;

    // Two tables, one page: take skip+limit from each, merge newest-first, then slice.
    const aWhere = addonWhere({
      retailerId: q.success ? q.data.retailer_id : undefined,
      range: where.created_at as DateRange,
      invoiced: q.success ? q.data.invoiced : undefined,
    });
    const withArchive = includeArchive({
      retailerId: q.success ? q.data.retailer_id : undefined,
      invoiced: q.success ? q.data.invoiced : undefined,
    });
    const arcWhere = archiveWhere({ range: where.created_at as DateRange });
    const [payments, addons, subTotal, addonTotal, archived, archivedTotal] = await Promise.all([
      prisma.subscriptionPayment.findMany({
        where,
        include: {
          subscription: {
            include: { retailer: { select: { id: true, shop_name: true, gstin: true } } },
          },
        },
        orderBy: { created_at: 'desc' },
        take: skip + limit,
      }),
      prisma.quotaAddonPurchase.findMany({
        where: aWhere,
        include: { retailer: { select: { id: true, shop_name: true, gstin: true } } },
        orderBy: { completed_at: 'desc' },
        take: skip + limit,
      }),
      prisma.subscriptionPayment.count({ where }),
      prisma.quotaAddonPurchase.count({ where: aWhere }),
      withArchive
        ? prisma.gstInvoiceArchive.findMany({
            where: arcWhere,
            orderBy: { invoice_date: 'desc' },
            take: skip + limit,
          })
        : [],
      withArchive ? prisma.gstInvoiceArchive.count({ where: arcWhere }) : 0,
    ]);
    const total = subTotal + addonTotal + archivedTotal;

    const rows = [
      ...payments.map((p) => ({
        id: p.id,
        kind: 'subscription' as const,
        retailer: p.subscription.retailer.shop_name,
        gstin: p.subscription.retailer.gstin,
        taxable: p.amount_excluding_gst ?? 0,
        gst: p.gst_amount ?? 0,
        total: p.amount_inr,
        invoice_number: p.gst_invoice_number,
        has_invoice: !!p.gst_invoice_number,
        date: p.created_at as Date | null,
      })),
      ...addons.map((p) => ({
        id: p.id,
        kind: 'addon' as const,
        retailer: p.retailer.shop_name,
        gstin: p.retailer.gstin,
        taxable: p.amount_excluding_gst ?? 0,
        gst: p.gst_amount ?? 0,
        total: p.amount_inr,
        invoice_number: p.gst_invoice_number,
        has_invoice: !!p.gst_invoice_number,
        date: p.completed_at,
      })),
      ...archived.map((p) => ({
        id: p.source_id,
        kind: archiveKind(p.source_table),
        retailer: p.buyer_name,
        gstin: p.buyer_gstin,
        taxable: p.amount_excluding_gst ?? 0,
        gst: p.gst_amount ?? 0,
        total: p.amount_inr,
        invoice_number: p.invoice_number as string | null,
        has_invoice: true,
        date: p.invoice_date as Date | null,
      })),
    ].sort(byDateDesc((r) => r.date));

    return {
      data: {
        transactions: rows.slice(skip, skip + limit),
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    };
  });
};
