const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const db = require('../config/db');

// Mock OTP storage (in production use Redis or DB)
const otpStore = new Map();

// POST /api/auth/send-otp
router.post('/send-otp', async (req, res) => {
  const { phone } = req.body;

  if (!phone || !/^\d{10}$/.test(phone)) {
    return res.status(400).json({ success: false, message: 'Valid 10-digit phone number required' });
  }

  try {
    // Generate mock OTP (always 123456 for demo)
    const otp = process.env.NODE_ENV === 'development' ? '123456' : Math.floor(100000 + Math.random() * 900000).toString();
    
    // Store OTP with 5-min expiry
    otpStore.set(phone, { otp, expires: Date.now() + 5 * 60 * 1000 });

    // In production, send SMS via Twilio/MSG91 etc.
    console.log(`📱 OTP for ${phone}: ${otp}`);

    res.json({ 
      success: true, 
      message: 'OTP sent successfully',
      // Only expose OTP in dev mode
      ...(process.env.NODE_ENV === 'development' && { otp })
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/auth/verify-otp
router.post('/verify-otp', async (req, res) => {
  const { phone, otp } = req.body;

  if (!phone || !otp) {
    return res.status(400).json({ success: false, message: 'Phone and OTP required' });
  }

  const stored = otpStore.get(phone);

  if (!stored) {
    return res.status(400).json({ success: false, message: 'OTP not found. Please request again.' });
  }

  if (Date.now() > stored.expires) {
    otpStore.delete(phone);
    return res.status(400).json({ success: false, message: 'OTP expired. Please request again.' });
  }

  if (stored.otp !== otp) {
    return res.status(400).json({ success: false, message: 'Invalid OTP' });
  }

  otpStore.delete(phone);

  try {
    // Find or create user
    let [users] = await db.query('SELECT * FROM users WHERE phone = ?', [phone]);
    let user;

    if (users.length === 0) {
      const [result] = await db.query(
        'INSERT INTO users (name, phone, role) VALUES (?, ?, ?)',
        [`User ${phone.slice(-4)}`, phone, 'staff']
      );
      user = { id: result.insertId, name: `User ${phone.slice(-4)}`, phone, role: 'staff' };
    } else {
      user = users[0];
    }

    const token = jwt.sign(
      { id: user.id, phone: user.phone, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Login successful',
      token,
      user: { id: user.id, name: user.name, phone: user.phone, role: user.role }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  res.json({ success: true, message: 'Logged out successfully' });
});

module.exports = router;
