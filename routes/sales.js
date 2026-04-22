const express = require('express');
const router = express.Router();
const db = require('../config/db');
const authMiddleware = require('../middleware/auth');

// Generate invoice number
const generateInvoiceNumber = async () => {
  const year = new Date().getFullYear();
  const [rows] = await db.query(
    'SELECT COUNT(*) as count FROM invoices WHERE YEAR(date) = ?',
    [year]
  );
  const count = rows[0].count + 1;
  return `INV-${year}-${String(count).padStart(3, '0')}`;
};

// GET /api/sales - list all invoices
router.get('/', authMiddleware, async (req, res) => {
  const { date, customer_id, status, page = 1, limit = 20 } = req.query;
  const offset = (page - 1) * limit;

  try {
    let query = `
      SELECT i.*, c.name as customer_name, c.phone as customer_phone
      FROM invoices i 
      JOIN customers c ON i.customer_id = c.id
      WHERE 1=1
    `;
    let params = [];

    if (date) { query += ' AND DATE(i.date) = ?'; params.push(date); }
    if (customer_id) { query += ' AND i.customer_id = ?'; params.push(customer_id); }
    if (status) { query += ' AND i.status = ?'; params.push(status); }

    query += ' ORDER BY i.created_at DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), offset);

    const [invoices] = await db.query(query, params);

    const [countResult] = await db.query(
      'SELECT COUNT(*) as total FROM invoices WHERE 1=1' +
      (date ? ' AND DATE(date) = ?' : '') +
      (customer_id ? ' AND customer_id = ?' : '') +
      (status ? ' AND status = ?' : ''),
      params.slice(0, -2)
    );

    res.json({
      success: true,
      data: invoices,
      pagination: { total: countResult[0].total, page: parseInt(page), limit: parseInt(limit) }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/sales/:id
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const [invoices] = await db.query(
      `SELECT i.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address
       FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?`,
      [req.params.id]
    );

    if (invoices.length === 0) return res.status(404).json({ success: false, message: 'Invoice not found' });

    const [items] = await db.query('SELECT * FROM invoice_items WHERE invoice_id = ?', [req.params.id]);

    res.json({ success: true, data: { ...invoices[0], items } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/sales - create invoice
router.post('/', authMiddleware, async (req, res) => {
  const { customer_id, items, paid_amount = 0, notes = '' } = req.body;

  if (!customer_id || !items || items.length === 0) {
    return res.status(400).json({ success: false, message: 'Customer and items are required' });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // Get customer with due
    const [customers] = await conn.query('SELECT * FROM customers WHERE id = ?', [customer_id]);
    if (customers.length === 0) throw new Error('Customer not found');
    
    const customer = customers[0];
    const previous_due = parseFloat(customer.total_due) || 0;

    // Calculate subtotal
    const subtotal = items.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
    const total_amount = subtotal + previous_due;
    const paid = parseFloat(paid_amount) || 0;
    const due_amount = Math.max(0, total_amount - paid);
    const status = due_amount === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

    // Generate invoice number
    const [yearRows] = await conn.query('SELECT COUNT(*) as count FROM invoices WHERE YEAR(date) = YEAR(CURDATE())');
    const count = yearRows[0].count + 1;
    const invoice_number = `INV-${new Date().getFullYear()}-${String(count).padStart(3, '0')}`;

    // Insert invoice
    const [invoiceResult] = await conn.query(
      `INSERT INTO invoices (invoice_number, customer_id, subtotal, previous_due, total_amount, paid_amount, due_amount, status, notes, date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE())`,
      [invoice_number, customer_id, subtotal, previous_due, total_amount, paid, due_amount, status, notes]
    );

    const invoice_id = invoiceResult.insertId;

    // Insert items
    for (const item of items) {
      await conn.query(
        'INSERT INTO invoice_items (invoice_id, grade, kg, box, price_per_kg, amount) VALUES (?, ?, ?, ?, ?, ?)',
        [invoice_id, item.grade, item.kg || 0, item.box || 0, item.price_per_kg || 0, item.amount || 0]
      );
    }

    // Update customer due
    await conn.query('UPDATE customers SET total_due = ? WHERE id = ?', [due_amount, customer_id]);

    await conn.commit();

    const [newInvoice] = await conn.query(
      `SELECT i.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address
       FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?`,
      [invoice_id]
    );
    const [newItems] = await conn.query('SELECT * FROM invoice_items WHERE invoice_id = ?', [invoice_id]);

    res.status(201).json({
      success: true,
      message: 'Invoice created successfully',
      data: { ...newInvoice[0], items: newItems }
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ success: false, message: err.message });
  } finally {
    conn.release();
  }
});

// GET /api/sales/today/summary
router.get('/today/summary', authMiddleware, async (req, res) => {
  try {
    const [summary] = await db.query(
      `SELECT 
        COUNT(*) as total_invoices,
        COALESCE(SUM(subtotal), 0) as total_sales,
        COALESCE(SUM(paid_amount), 0) as total_collected,
        COALESCE(SUM(due_amount), 0) as total_due
       FROM invoices WHERE DATE(date) = CURDATE()`
    );
    res.json({ success: true, data: summary[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
