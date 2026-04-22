const express = require('express');
const router = express.Router();
const db = require('../config/db');
const authMiddleware = require('../middleware/auth');

// GET /api/customers - search/list customers
router.get('/', authMiddleware, async (req, res) => {
  const { search, limit = 10 } = req.query;
  try {
    let query = 'SELECT * FROM customers';
    let params = [];

    if (search) {
      query += ' WHERE name LIKE ? OR phone LIKE ?';
      params = [`%${search}%`, `%${search}%`];
    }

    query += ' ORDER BY name ASC LIMIT ?';
    params.push(parseInt(limit));

    const [customers] = await db.query(query, params);
    res.json({ success: true, data: customers });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/customers/:id
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM customers WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Customer not found' });
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/customers - create customer
router.post('/', authMiddleware, async (req, res) => {
  const { name, phone, address } = req.body;

  if (!name || !phone) {
    return res.status(400).json({ success: false, message: 'Name and phone are required' });
  }

  if (!/^\d{10}$/.test(phone)) {
    return res.status(400).json({ success: false, message: 'Phone must be 10 digits' });
  }

  try {
    const [existing] = await db.query('SELECT id FROM customers WHERE phone = ?', [phone]);
    if (existing.length > 0) {
      return res.status(409).json({ success: false, message: 'Customer with this phone already exists' });
    }

    const [result] = await db.query(
      'INSERT INTO customers (name, phone, address) VALUES (?, ?, ?)',
      [name.trim(), phone, address || '']
    );

    const [newCustomer] = await db.query('SELECT * FROM customers WHERE id = ?', [result.insertId]);
    res.status(201).json({ success: true, data: newCustomer[0], message: 'Customer added successfully' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/customers/:id
router.put('/:id', authMiddleware, async (req, res) => {
  const { name, phone, address } = req.body;
  try {
    await db.query(
      'UPDATE customers SET name = ?, phone = ?, address = ? WHERE id = ?',
      [name, phone, address, req.params.id]
    );
    const [updated] = await db.query('SELECT * FROM customers WHERE id = ?', [req.params.id]);
    res.json({ success: true, data: updated[0], message: 'Customer updated' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/customers/:id/history - full invoice history
router.get('/:id/history', authMiddleware, async (req, res) => {
  try {
    const [customer] = await db.query('SELECT * FROM customers WHERE id = ?', [req.params.id]);
    if (customer.length === 0) return res.status(404).json({ success: false, message: 'Customer not found' });

    const [invoices] = await db.query(
      'SELECT * FROM invoices WHERE customer_id = ? ORDER BY date DESC',
      [req.params.id]
    );

    const invoicesWithItems = await Promise.all(
      invoices.map(async (inv) => {
        const [items] = await db.query('SELECT * FROM invoice_items WHERE invoice_id = ?', [inv.id]);
        return { ...inv, items };
      })
    );

    const [stats] = await db.query(
      `SELECT 
        COUNT(*) as total_invoices,
        COALESCE(SUM(total_amount), 0) as total_purchase,
        COALESCE(SUM(paid_amount), 0) as total_paid,
        COALESCE(SUM(due_amount), 0) as total_due
       FROM invoices WHERE customer_id = ?`,
      [req.params.id]
    );

    res.json({
      success: true,
      data: {
        customer: customer[0],
        invoices: invoicesWithItems,
        stats: stats[0]
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
