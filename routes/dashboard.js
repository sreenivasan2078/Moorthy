const express = require('express');
const router = express.Router();
const db = require('../config/db');
const authMiddleware = require('../middleware/auth');

// GET /api/dashboard
router.get('/', authMiddleware, async (req, res) => {
  try {
    // Today's sales
    const [todaySales] = await db.query(
      `SELECT 
        COUNT(*) as count,
        COALESCE(SUM(subtotal), 0) as total,
        COALESCE(SUM(paid_amount), 0) as collected
       FROM invoices WHERE DATE(date) = CURDATE()`
    );

    // Today's purchases
    const [todayPurchases] = await db.query(
      `SELECT 
        COUNT(*) as count,
        COALESCE(SUM(subtotal), 0) as total,
        COALESCE(SUM(paid_amount), 0) as paid
       FROM purchases WHERE DATE(date) = CURDATE()`
    );

    // Total customers
    const [totalCustomers] = await db.query('SELECT COUNT(*) as count FROM customers');

    // Total suppliers
    const [totalSuppliers] = await db.query('SELECT COUNT(*) as count FROM suppliers');

    // Total revenue (all time)
    const [totalRevenue] = await db.query(
      `SELECT COALESCE(SUM(paid_amount), 0) as revenue FROM invoices`
    );

    // Total outstanding dues
    const [totalDues] = await db.query(
      `SELECT COALESCE(SUM(total_due), 0) as dues FROM customers`
    );

    // Last 7 days sales chart data
    const [salesChart] = await db.query(
      `SELECT 
        DATE(date) as day,
        COALESCE(SUM(subtotal), 0) as sales,
        COALESCE(SUM(paid_amount), 0) as collected
       FROM invoices 
       WHERE date >= CURDATE() - INTERVAL 6 DAY
       GROUP BY DATE(date)
       ORDER BY day ASC`
    );

    // Last 7 days purchases chart data
    const [purchaseChart] = await db.query(
      `SELECT 
        DATE(date) as day,
        COALESCE(SUM(subtotal), 0) as purchases
       FROM purchases 
       WHERE date >= CURDATE() - INTERVAL 6 DAY
       GROUP BY DATE(date)
       ORDER BY day ASC`
    );

    // Recent invoices
    const [recentInvoices] = await db.query(
      `SELECT i.id, i.invoice_number, i.total_amount, i.status, i.date,
              c.name as customer_name
       FROM invoices i JOIN customers c ON i.customer_id = c.id
       ORDER BY i.created_at DESC LIMIT 5`
    );

    // Top customers
    const [topCustomers] = await db.query(
      `SELECT c.id, c.name, c.phone,
              COUNT(i.id) as invoice_count,
              COALESCE(SUM(i.subtotal), 0) as total_business
       FROM customers c
       LEFT JOIN invoices i ON c.id = i.customer_id
       GROUP BY c.id
       ORDER BY total_business DESC LIMIT 5`
    );

    // Grade-wise summary today
    const [gradeSummary] = await db.query(
      `SELECT ii.grade,
              SUM(ii.kg) as total_kg,
              SUM(ii.box) as total_box,
              SUM(ii.amount) as total_amount
       FROM invoice_items ii
       JOIN invoices i ON ii.invoice_id = i.id
       WHERE DATE(i.date) = CURDATE()
       GROUP BY ii.grade
       ORDER BY ii.grade`
    );

    res.json({
      success: true,
      data: {
        cards: {
          todaySales: todaySales[0],
          todayPurchases: todayPurchases[0],
          totalCustomers: totalCustomers[0].count,
          totalSuppliers: totalSuppliers[0].count,
          totalRevenue: totalRevenue[0].revenue,
          totalDues: totalDues[0].dues
        },
        charts: {
          salesChart,
          purchaseChart
        },
        recentInvoices,
        topCustomers,
        gradeSummary
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
