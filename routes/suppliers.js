const express = require('express');
const router = express.Router();
const db = require('../config/db');
const authMiddleware = require('../middleware/auth');

// GET /api/suppliers
router.get('/', authMiddleware, async (req, res) => {
  const { search, limit = 10 } = req.query;
  try {
    let query = 'SELECT * FROM suppliers';
    let params = [];

    if (search) {
      query += ' WHERE name LIKE ? OR phone LIKE ?';
      params = [`%${search}%`, `%${search}%`];
    }

    query += ' ORDER BY name ASC LIMIT ?';
    params.push(parseInt(limit));

    const [suppliers] = await db.query(query, params);
    res.json({ success: true, data: suppliers });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/suppliers/:id
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM suppliers WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Supplier not found' });
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/suppliers
router.post('/', authMiddleware, async (req, res) => {
  const { name, phone, address } = req.body;

  if (!name || !phone) {
    return res.status(400).json({ success: false, message: 'Name and phone are required' });
  }

  try {
    const [existing] = await db.query('SELECT id FROM suppliers WHERE phone = ?', [phone]);
    if (existing.length > 0) {
      return res.status(409).json({ success: false, message: 'Supplier with this phone already exists' });
    }

    const [result] = await db.query(
      'INSERT INTO suppliers (name, phone, address) VALUES (?, ?, ?)',
      [name.trim(), phone, address || '']
    );

    const [newSupplier] = await db.query('SELECT * FROM suppliers WHERE id = ?', [result.insertId]);
    res.status(201).json({ success: true, data: newSupplier[0], message: 'Supplier added successfully' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/suppliers/:id/history
router.get('/:id/history', authMiddleware, async (req, res) => {
  try {
    const [supplier] = await db.query('SELECT * FROM suppliers WHERE id = ?', [req.params.id]);
    if (supplier.length === 0) return res.status(404).json({ success: false, message: 'Supplier not found' });

    const [purchases] = await db.query(
      'SELECT * FROM purchases WHERE supplier_id = ? ORDER BY date DESC',
      [req.params.id]
    );

    const purchasesWithItems = await Promise.all(
      purchases.map(async (pur) => {
        const [items] = await db.query('SELECT * FROM purchase_items WHERE purchase_id = ?', [pur.id]);
        return { ...pur, items };
      })
    );

    const [stats] = await db.query(
      `SELECT 
        COUNT(*) as total_purchases,
        COALESCE(SUM(total_amount), 0) as total_purchase,
        COALESCE(SUM(paid_amount), 0) as total_paid,
        COALESCE(SUM(due_amount), 0) as total_due
       FROM purchases WHERE supplier_id = ?`,
      [req.params.id]
    );

    res.json({
      success: true,
      data: {
        supplier: supplier[0],
        purchases: purchasesWithItems,
        stats: stats[0]
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
