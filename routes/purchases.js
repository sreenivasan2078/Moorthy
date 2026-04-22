const express = require('express');
const router = express.Router();
const db = require('../config/db');
const authMiddleware = require('../middleware/auth');

// GET /api/purchases
router.get('/', authMiddleware, async (req, res) => {
  const { date, supplier_id, status, page = 1, limit = 20 } = req.query;
  const offset = (page - 1) * limit;

  try {
    let query = `
      SELECT p.*, s.name as supplier_name, s.phone as supplier_phone
      FROM purchases p 
      JOIN suppliers s ON p.supplier_id = s.id
      WHERE 1=1
    `;
    let params = [];

    if (date) { query += ' AND DATE(p.date) = ?'; params.push(date); }
    if (supplier_id) { query += ' AND p.supplier_id = ?'; params.push(supplier_id); }
    if (status) { query += ' AND p.status = ?'; params.push(status); }

    query += ' ORDER BY p.created_at DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), offset);

    const [purchases] = await db.query(query, params);

    const [countResult] = await db.query(
      'SELECT COUNT(*) as total FROM purchases WHERE 1=1' +
      (date ? ' AND DATE(date) = ?' : '') +
      (supplier_id ? ' AND supplier_id = ?' : '') +
      (status ? ' AND status = ?' : ''),
      params.slice(0, -2)
    );

    res.json({
      success: true,
      data: purchases,
      pagination: { total: countResult[0].total, page: parseInt(page), limit: parseInt(limit) }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/purchases/:id
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const [purchases] = await db.query(
      `SELECT p.*, s.name as supplier_name, s.phone as supplier_phone, s.address as supplier_address
       FROM purchases p JOIN suppliers s ON p.supplier_id = s.id WHERE p.id = ?`,
      [req.params.id]
    );

    if (purchases.length === 0) return res.status(404).json({ success: false, message: 'Purchase not found' });

    const [items] = await db.query('SELECT * FROM purchase_items WHERE purchase_id = ?', [req.params.id]);

    res.json({ success: true, data: { ...purchases[0], items } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/purchases
router.post('/', authMiddleware, async (req, res) => {
  const { supplier_id, items, paid_amount = 0, notes = '' } = req.body;

  if (!supplier_id || !items || items.length === 0) {
    return res.status(400).json({ success: false, message: 'Supplier and items are required' });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [suppliers] = await conn.query('SELECT * FROM suppliers WHERE id = ?', [supplier_id]);
    if (suppliers.length === 0) throw new Error('Supplier not found');

    const supplier = suppliers[0];
    const previous_due = parseFloat(supplier.total_due) || 0;

    const subtotal = items.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
    const total_amount = subtotal + previous_due;
    const paid = parseFloat(paid_amount) || 0;
    const due_amount = Math.max(0, total_amount - paid);
    const status = due_amount === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

    const [yearRows] = await conn.query('SELECT COUNT(*) as count FROM purchases WHERE YEAR(date) = YEAR(CURDATE())');
    const count = yearRows[0].count + 1;
    const purchase_number = `PUR-${new Date().getFullYear()}-${String(count).padStart(3, '0')}`;

    const [purchaseResult] = await conn.query(
      `INSERT INTO purchases (purchase_number, supplier_id, subtotal, previous_due, total_amount, paid_amount, due_amount, status, notes, date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE())`,
      [purchase_number, supplier_id, subtotal, previous_due, total_amount, paid, due_amount, status, notes]
    );

    const purchase_id = purchaseResult.insertId;

    for (const item of items) {
      await conn.query(
        'INSERT INTO purchase_items (purchase_id, grade, kg, box, price_per_kg, amount) VALUES (?, ?, ?, ?, ?, ?)',
        [purchase_id, item.grade, item.kg || 0, item.box || 0, item.price_per_kg || 0, item.amount || 0]
      );
    }

    await conn.query('UPDATE suppliers SET total_due = ? WHERE id = ?', [due_amount, supplier_id]);

    await conn.commit();

    const [newPurchase] = await conn.query(
      `SELECT p.*, s.name as supplier_name, s.phone as supplier_phone, s.address as supplier_address
       FROM purchases p JOIN suppliers s ON p.supplier_id = s.id WHERE p.id = ?`,
      [purchase_id]
    );
    const [newItems] = await conn.query('SELECT * FROM purchase_items WHERE purchase_id = ?', [purchase_id]);

    res.status(201).json({
      success: true,
      message: 'Purchase recorded successfully',
      data: { ...newPurchase[0], items: newItems }
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ success: false, message: err.message });
  } finally {
    conn.release();
  }
});

module.exports = router;
