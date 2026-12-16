require('dotenv').config();

const path = require('path');
const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');

const app = express();

app.use(cors());
app.use(express.json());

// Serve ONLY the dashboard page (not server.js, package.json, etc.)
const fs = require('fs');
function findDashboardFile() {
  const preferred = ['airline-dashboard.html', 'index.html', 'dashboard.html'];
  const files = fs.readdirSync(__dirname);
  const name = preferred.find(f => files.includes(f)) || files.find(f => f.toLowerCase().endsWith('.html'));
  return name ? path.join(__dirname, name) : null;
}
const DASHBOARD_FILE = findDashboardFile();
if (DASHBOARD_FILE) console.log('📄 Serving dashboard:', path.basename(DASHBOARD_FILE));
else console.error('⚠️ No .html file found in', __dirname, '- put the dashboard HTML next to server.js');

app.get('/', (req, res) => {
  if (!DASHBOARD_FILE) return res.status(404).send('Dashboard HTML file not found next to server.js');
  res.sendFile(DASHBOARD_FILE);
});
if (DASHBOARD_FILE) {
  app.get('/' + path.basename(DASHBOARD_FILE), (req, res) => res.sendFile(DASHBOARD_FILE));
}

// Pool instead of a single connection
const db = mysql.createPool({
  host: '127.0.0.1',
  user: 'root',
  password: process.env.DB_PASSWORD,
  database: 'airline_system',
  port: 3306,
  waitForConnections: true,
  connectionLimit: 10
});

db.getConnection((err, conn) => {
  if (err) {
    console.error('❌ Database connection failed:', err.message);
    return;
  }
  console.log('✅ Connected to MySQL database.');
  conn.release();
});

const fail = (res, err, status = 500) => {
  console.error(err);
  return res.status(status).json({ error: err.message || String(err) });
};

function insertBooking(passengerId, flightId, price, digits, callback, attempt = 1) {
  const min = Math.pow(10, digits - 1);
  const ref = 'BK' + Math.floor(min + Math.random() * 9 * min);
  db.query(
    "INSERT INTO bookings (booking_reference, passenger_id, flight_id, status, ticket_price) VALUES (?, ?, ?, 'Confirmed', ?)",
    [ref, passengerId, flightId, price],
    (err, result) => {
      if (err && err.code === 'ER_DUP_ENTRY' && attempt < 5) {
        return insertBooking(passengerId, flightId, price, digits, callback, attempt + 1);
      }
      callback(err, ref, result);
    }
  );
}

// ==========================================
// AUTH / USERS TABLE + LOGIN
// ==========================================
db.query(`
  CREATE TABLE IF NOT EXISTS users (
    user_id INT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL UNIQUE,
    password VARCHAR(100) NOT NULL,
    role VARCHAR(30) NOT NULL DEFAULT 'Passenger',
    phone VARCHAR(20),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )
`, (err) => {
  if (err) return console.error('❌ Could not create users table:', err.message);

  db.query('SELECT COUNT(*) AS c FROM users', (err, rows) => {
    if (err) return console.error(err);
    if (rows[0].c > 0) return;

    const demos = [
      ['Admin User', 'admin@airline.com', 'admin123', 'Admin', '+1 800 000 0001'],
      ['Employee User', 'employee@airline.com', 'employee123', 'Employee', '+1 800 000 0002'],
      ['Support User', 'support@airline.com', 'support123', 'Support', '+1 800 000 0003'],
      ['John Passenger', 'john@example.com', 'john123', 'Passenger', '+1 800 000 0004']
    ];
    db.query(
      'INSERT INTO users (full_name, email, password, role, phone) VALUES ?',
      [demos],
      (err) => {
        if (err) console.error('❌ Could not seed demo users:', err.message);
        else console.log('✅ Seeded demo users.');
      }
    );
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  db.query(
    'SELECT user_id, full_name, email, role, phone, created_at FROM users WHERE email = ? AND password = ?',
    [email, password],
    (err, results) => {
      if (err) return fail(res, err);
      if (results.length === 0) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }
      res.json({ success: true, user: results[0] });
    }
  );
});

app.get('/api/auth/profile/:id', (req, res) => {
  const { id } = req.params;
  db.query(
    'SELECT user_id, full_name, email, role, phone, created_at FROM users WHERE user_id = ?',
    [id],
    (err, results) => {
      if (err) return fail(res, err);
      if (results.length === 0) return res.status(404).json({ error: 'User not found' });
      res.json(results[0]);
    }
  );
});

// ==========================================
// ADMIN: MANAGE USERS
// ==========================================
app.get('/api/admin/users', (req, res) => {
  db.query(
    'SELECT user_id, full_name, email, role, phone, created_at FROM users ORDER BY user_id DESC',
    (err, results) => {
      if (err) return fail(res, err);
      res.json(results);
    }
  );
});

app.post('/api/admin/users', (req, res) => {
  const { full_name, email, password, role, phone } = req.body;
  if (!full_name || !email || !password || !role) {
    return res.status(400).json({ error: 'Full name, email, password, and role are required.' });
  }
  db.query(
    'INSERT INTO users (full_name, email, password, role, phone) VALUES (?, ?, ?, ?, ?)',
    [full_name, email, password, role, phone || null],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'User created successfully!' });
    }
  );
});

app.put('/api/admin/users/:id', (req, res) => {
  const { id } = req.params;
  const { full_name, email, role, phone } = req.body;
  db.query(
    'UPDATE users SET full_name = ?, email = ?, role = ?, phone = ? WHERE user_id = ?',
    [full_name, email, role, phone || null, id],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'User updated successfully!' });
    }
  );
});

app.delete('/api/admin/users/:id', (req, res) => {
  const { id } = req.params;
  db.query('DELETE FROM users WHERE user_id = ?', [id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'User deleted successfully!' });
  });
});

// ==========================================
// ADMIN: MANAGE MENU
// ==========================================
app.get('/api/admin/menu', (req, res) => {
  db.query(
    `SELECT s.section_id, s.section_name, s.display_order AS section_order, s.is_active AS section_active,
            o.option_id, o.option_name, o.display_order AS option_order, o.is_active AS option_active
     FROM menu_sections s
     LEFT JOIN menu_options o ON s.section_id = o.section_id
     ORDER BY s.display_order, o.display_order`,
    (err, results) => {
      if (err) return fail(res, err);
      const sections = [];
      results.forEach(row => {
        let sec = sections.find(s => s.section_id === row.section_id);
        if (!sec) {
          sec = {
            section_id: row.section_id,
            section_name: row.section_name,
            display_order: row.section_order,
            is_active: !!row.section_active,
            options: []
          };
          sections.push(sec);
        }
        if (row.option_id !== null) {
          sec.options.push({
            option_id: row.option_id,
            option_name: row.option_name,
            display_order: row.option_order,
            is_active: !!row.option_active
          });
        }
      });
      res.json(sections);
    }
  );
});

app.put('/api/admin/menu/option/:id', (req, res) => {
  const { id } = req.params;
  const { option_name, is_active, display_order } = req.body;
  db.query(
    'UPDATE menu_options SET option_name = ?, is_active = ?, display_order = ? WHERE option_id = ?',
    [option_name, is_active ? 1 : 0, display_order, id],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'Menu option updated!' });
    }
  );
});

app.put('/api/admin/menu/section/:id', (req, res) => {
  const { id } = req.params;
  const { section_name, is_active, display_order } = req.body;
  db.query(
    'UPDATE menu_sections SET section_name = ?, is_active = ?, display_order = ? WHERE section_id = ?',
    [section_name, is_active ? 1 : 0, display_order, id],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'Menu section updated!' });
    }
  );
});

app.post('/api/admin/menu/option', (req, res) => {
  const { section_id, option_name, display_order } = req.body;
  if (!section_id || !option_name) {
    return res.status(400).json({ error: 'Section and option name are required.' });
  }
  db.query(
    'INSERT INTO menu_options (section_id, option_name, display_order, is_active) VALUES (?, ?, ?, 1)',
    [section_id, option_name, display_order || 99],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'Menu option added!' });
    }
  );
});

app.delete('/api/admin/menu/option/:id', (req, res) => {
  const { id } = req.params;
  db.query('DELETE FROM menu_options WHERE option_id = ?', [id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'Menu option deleted!' });
  });
});

// ==========================================
// SIDEBAR MENU API
// ==========================================
app.get('/api/menu', (req, res) => {
  const sql = `
    SELECT
      s.section_id,
      s.section_name,
      s.display_order AS section_order,
      o.option_id,
      o.option_name,
      o.display_order AS option_order
    FROM menu_sections s
    LEFT JOIN menu_options o
      ON s.section_id = o.section_id
    WHERE s.is_active = TRUE
      AND (o.is_active = TRUE OR o.option_id IS NULL)
    ORDER BY s.display_order, o.display_order
  `;

  db.query(sql, (err, results) => {
    if (err) {
      console.error('Menu fetching error:', err);
      return res.status(500).json({ success: false, message: 'Unable to fetch menu' });
    }

    const menu = [];
    results.forEach(row => {
      let section = menu.find(item => item.section_id === row.section_id);
      if (!section) {
        section = {
          section_id: row.section_id,
          section_name: row.section_name,
          options: []
        };
        menu.push(section);
      }
      if (row.option_id !== null) {
        section.options.push({
          option_id: row.option_id,
          option_name: row.option_name
        });
      }
    });

    res.json({ success: true, menu: menu });
  });
});

// ==========================================
// DASHBOARD APIs
// ==========================================
app.get('/api/kpis', (req, res) => {
  db.query(`
    SELECT
      (SELECT COUNT(*) FROM flights) AS flights,
      (SELECT COUNT(*) FROM bookings) AS bookings,
      (SELECT COUNT(*) FROM passengers) AS passengers,
      (SELECT SUM(amount) FROM payments WHERE status = 'Completed') AS revenue,
      (SELECT COUNT(*) FROM payments WHERE status = 'Completed') AS paid_count,
      (SELECT COUNT(*) FROM payments WHERE status = 'Pending') AS unpaid_count
  `, (err, results) => {
    if (err) return fail(res, err);
    res.json(results[0]);
  });
});

app.get('/api/bar-chart', (req, res) => {
  db.query(`
    SELECT DATE_FORMAT(MIN(booking_date), '%b %Y') AS month, COUNT(*) AS count
    FROM bookings
    GROUP BY DATE_FORMAT(booking_date, '%Y-%m')
    ORDER BY DATE_FORMAT(booking_date, '%Y-%m')
  `, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.get('/api/donut-chart', (req, res) => {
  db.query(`
    SELECT status, COUNT(*) AS count
    FROM bookings
    GROUP BY status
  `, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.get('/api/line-chart', (req, res) => {
  db.query(`
    SELECT DATE_FORMAT(MIN(booking_date), '%b %Y') AS month, SUM(ticket_price) AS revenue
    FROM bookings
    WHERE status != 'Cancelled'
    GROUP BY DATE_FORMAT(booking_date, '%Y-%m')
    ORDER BY DATE_FORMAT(booking_date, '%Y-%m')
  `, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.get('/api/top-routes', (req, res) => {
  db.query(`
    SELECT f.departure_city AS origin, f.arrival_city AS destination, COUNT(b.booking_id) AS bookings
    FROM flights f
    JOIN bookings b ON f.flight_id = b.flight_id
    GROUP BY f.departure_city, f.arrival_city
    ORDER BY bookings DESC
    LIMIT 5
  `, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

// ==========================================
// FLIGHTS MANAGEMENT APIs
// ==========================================
app.get('/api/flights/search', (req, res) => {
  const query = req.query.query || '';
  const sql = `
    SELECT * FROM flights
    WHERE flight_number LIKE ? OR departure_city LIKE ? OR arrival_city LIKE ?
    ORDER BY departure_time ASC
  `;
  const searchTerm = `%${query}%`;
  db.query(sql, [searchTerm, searchTerm, searchTerm], (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.get('/api/flights/schedule', (req, res) => {
  db.query('SELECT * FROM flights ORDER BY departure_time ASC', (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.post('/api/flights/book', (req, res) => {
  const { passenger_id, flight_id } = req.body;

  db.query('SELECT available_seats, price FROM flights WHERE flight_id = ?', [flight_id], (err, results) => {
    if (err) return fail(res, err);
    if (results.length === 0) return res.status(404).json({ error: 'Flight not found' });
    if (results[0].available_seats <= 0) return res.status(400).json({ error: 'No seats available' });

    const price = results[0].price;

    db.query(
      'UPDATE flights SET available_seats = available_seats - 1 WHERE flight_id = ? AND available_seats > 0',
      [flight_id],
      (err, upd) => {
        if (err) return fail(res, err);
        if (upd.affectedRows === 0) return res.status(400).json({ error: 'No seats available' });

        insertBooking(passenger_id, flight_id, price, 4, (err, ref) => {
          if (err) {
            db.query('UPDATE flights SET available_seats = available_seats + 1 WHERE flight_id = ?', [flight_id]);
            return fail(res, err);
          }
          res.json({ message: 'Flight booked successfully!', booking_reference: ref });
        });
      }
    );
  });
});

app.get('/api/flights/status/:flight_number', (req, res) => {
  const { flight_number } = req.params;
  db.query('SELECT * FROM flights WHERE flight_number = ?', [flight_number], (err, results) => {
    if (err) return fail(res, err);
    if (results.length === 0) return res.status(404).json({ error: 'Flight not found' });
    res.json(results[0]);
  });
});

app.put('/api/flights/update/:flight_id', (req, res) => {
  const { flight_id } = req.params;
  const { status, price, available_seats } = req.body;

  db.query(
    'UPDATE flights SET status = ?, price = ?, available_seats = ? WHERE flight_id = ?',
    [status, price, available_seats, flight_id],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'Flight updated successfully!' });
    }
  );
});

app.delete('/api/flights/delete/:flight_id', (req, res) => {
  const { flight_id } = req.params;
  db.query('DELETE FROM flights WHERE flight_id = ?', [flight_id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'Flight deleted successfully!' });
  });
});

// ==========================================
// BOOKINGS MANAGEMENT APIs
// ==========================================
app.post('/api/bookings/create', (req, res) => {
  const { passenger_id, flight_id, ticket_price } = req.body;

  insertBooking(passenger_id, flight_id, ticket_price, 5, (err, ref) => {
    if (err) return fail(res, err);
    res.json({ message: 'Booking created successfully!', reference: ref });
  });
});

app.get('/api/bookings/all', (req, res) => {
  const sql = `
    SELECT b.booking_id, b.booking_reference, b.status, b.ticket_price, b.booking_date,
           p.first_name, p.last_name, f.flight_number, f.departure_city, f.arrival_city
    FROM bookings b
    JOIN passengers p ON b.passenger_id = p.passenger_id
    JOIN flights f ON b.flight_id = f.flight_id
    ORDER BY b.booking_date DESC
  `;
  db.query(sql, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.put('/api/bookings/update/:id', (req, res) => {
  const { id } = req.params;
  const { status, ticket_price, seat_number } = req.body;
  const sql = `UPDATE bookings
               SET status = ?, ticket_price = ?, seat_number = COALESCE(NULLIF(?, 'TBD'), seat_number)
               WHERE booking_id = ?`;
  db.query(sql, [status, ticket_price, seat_number, id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'Booking updated successfully!' });
  });
});

app.delete('/api/bookings/delete/:id', (req, res) => {
  const { id } = req.params;
  db.query('DELETE FROM bookings WHERE booking_id = ?', [id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'Booking deleted successfully!' });
  });
});

app.put('/api/bookings/cancel/:id', (req, res) => {
  const { id } = req.params;
  db.query("UPDATE bookings SET status = 'Cancelled' WHERE booking_id = ?", [id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'Booking cancelled successfully!' });
  });
});

app.get('/api/bookings/history', (req, res) => {
  const { filter } = req.query;
  let dateCondition = '';

  if (filter === 'week') dateCondition = 'AND b.booking_date >= DATE_SUB(NOW(), INTERVAL 1 WEEK)';
  else if (filter === 'month') dateCondition = 'AND b.booking_date >= DATE_SUB(NOW(), INTERVAL 1 MONTH)';
  else if (filter === 'year') dateCondition = 'AND b.booking_date >= DATE_SUB(NOW(), INTERVAL 1 YEAR)';

  const sql = `
    SELECT b.booking_id, b.booking_reference, b.status, b.ticket_price, b.booking_date,
           p.first_name, p.last_name, f.flight_number
    FROM bookings b
    JOIN passengers p ON b.passenger_id = p.passenger_id
    JOIN flights f ON b.flight_id = f.flight_id
    WHERE 1=1 ${dateCondition}
    ORDER BY b.booking_date DESC
  `;
  db.query(sql, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

// ==========================================
// PASSENGERS MANAGEMENT APIs
// ==========================================
app.get('/api/passengers/all', (req, res) => {
  db.query('SELECT * FROM passengers ORDER BY passenger_id DESC', (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.get('/api/passengers/search', (req, res) => {
  const query = String(req.query.query || '').trim();
  const isId = /^\d+$/.test(query);
  const sql = isId
    ? 'SELECT * FROM passengers WHERE passenger_id = ?'
    : 'SELECT * FROM passengers WHERE email = ?';
  db.query(sql, [query], (err, results) => {
    if (err) return fail(res, err);
    if (results.length === 0) return res.status(404).json({ error: 'Passenger not found' });
    res.json(results[0]);
  });
});

app.put('/api/passengers/assistance/:id', (req, res) => {
  const { id } = req.params;
  const { special_assistance } = req.body;
  db.query(
    'UPDATE passengers SET special_assistance = ? WHERE passenger_id = ?',
    [special_assistance, id],
    (err, result) => {
      if (err) return fail(res, err);
      if (result.affectedRows === 0) return res.status(404).json({ error: 'Passenger not found' });
      res.json({ message: 'Special assistance updated successfully!' });
    }
  );
});

// ==========================================
// CHECK-IN MANAGEMENT APIs
// ==========================================
app.get('/api/checkin/search/:booking_ref', (req, res) => {
  const { booking_ref } = req.params;
  const sql = `
    SELECT b.booking_id, b.booking_reference, b.status, b.seat_number,
           p.first_name, p.last_name, f.flight_number, f.departure_city, f.arrival_city, f.departure_time
    FROM bookings b
    JOIN passengers p ON b.passenger_id = p.passenger_id
    JOIN flights f ON b.flight_id = f.flight_id
    WHERE b.booking_reference = ?
  `;
  db.query(sql, [booking_ref], (err, results) => {
    if (err) return fail(res, err);
    if (results.length === 0) return res.status(404).json({ error: 'Booking not found' });
    res.json(results[0]);
  });
});

app.post('/api/checkin/process', (req, res) => {
  const { booking_id } = req.body;

  db.query("UPDATE bookings SET status = 'Checked-In' WHERE booking_id = ?", [booking_id], (err) => {
    if (err) return fail(res, err);

    db.query('SELECT checkin_id FROM check_ins WHERE booking_id = ?', [booking_id], (err, existing) => {
      if (err) return fail(res, err);
      if (existing.length > 0) {
        return res.json({ message: 'Already checked in. Boarding pass available.' });
      }

      db.query('INSERT INTO check_ins (booking_id, boarding_pass_issued) VALUES (?, TRUE)', [booking_id], (err) => {
        if (err) return fail(res, err);
        res.json({ message: 'Check-in successful! Boarding pass generated.' });
      });
    });
  });
});

app.put('/api/checkin/seat', (req, res) => {
  const { booking_id, seat_number } = req.body;

  db.query('UPDATE bookings SET seat_number = ? WHERE booking_id = ?', [seat_number, booking_id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: `Seat ${seat_number} selected successfully!` });
  });
});

// ==========================================
// OPERATIONS MANAGEMENT APIs
// ==========================================
app.get('/api/operations/boarding', (req, res) => {
  const sql = `
    SELECT c.checkin_id, c.boarding_pass_issued, c.checkin_time,
           b.booking_reference, b.seat_number,
           p.first_name, p.last_name,
           f.flight_number
    FROM check_ins c
    JOIN bookings b ON c.booking_id = b.booking_id
    JOIN passengers p ON b.passenger_id = p.passenger_id
    JOIN flights f ON b.flight_id = f.flight_id
    ORDER BY c.checkin_time DESC
  `;
  db.query(sql, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.put('/api/operations/boarding/:id', (req, res) => {
  const { id } = req.params;
  const { boarding_pass_issued } = req.body;

  db.query(
    'UPDATE check_ins SET boarding_pass_issued = ? WHERE checkin_id = ?',
    [boarding_pass_issued, id],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'Boarding status updated!' });
    }
  );
});

app.delete('/api/operations/boarding/:id', (req, res) => {
  const { id } = req.params;
  db.query('DELETE FROM check_ins WHERE checkin_id = ?', [id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'Boarding record deleted!' });
  });
});

app.get('/api/operations/gates', (req, res) => {
  const sql = `
    SELECT flight_id, flight_number, departure_city, arrival_city,
           departure_time, status,
           CONCAT('Gate ', SUBSTRING(MD5(flight_id), 1, 1)) AS gate_number
    FROM flights
    WHERE status != 'Cancelled'
    ORDER BY departure_time ASC
  `;
  db.query(sql, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.get('/api/operations/baggage/:tag', (req, res) => {
  const { tag } = req.params;
  const sql = `
    SELECT bg.baggage_id, bg.tag_number, bg.weight_kg, bg.status,
           p.first_name, p.last_name, f.flight_number
    FROM baggage bg
    JOIN bookings b ON bg.booking_id = b.booking_id
    JOIN passengers p ON b.passenger_id = p.passenger_id
    JOIN flights f ON b.flight_id = f.flight_id
    WHERE bg.tag_number = ?
  `;
  db.query(sql, [tag], (err, results) => {
    if (err) return fail(res, err);
    if (results.length === 0) return res.status(404).json({ error: 'Baggage not found' });
    res.json(results[0]);
  });
});

// ==========================================
// PAYMENTS MANAGEMENT APIs
// ==========================================
app.get('/api/payments/search/:id', (req, res) => {
  const { id } = req.params;
  const sql = `
    SELECT p.payment_id, p.amount, p.payment_method, p.payment_date, p.status,
           b.booking_reference, ps.first_name, ps.last_name
    FROM payments p
    JOIN bookings b ON p.booking_id = b.booking_id
    JOIN passengers ps ON b.passenger_id = ps.passenger_id
    WHERE p.payment_id = ? OR b.booking_reference = ?
  `;
  db.query(sql, [id, id], (err, results) => {
    if (err) return fail(res, err);
    if (results.length === 0) return res.status(404).json({ error: 'Payment not found' });
    res.json(results[0]);
  });
});

app.get('/api/payments/all', (req, res) => {
  const sql = `
    SELECT p.payment_id, p.amount, p.payment_method, p.payment_date, p.status,
           b.booking_reference, ps.first_name, ps.last_name
    FROM payments p
    JOIN bookings b ON p.booking_id = b.booking_id
    JOIN passengers ps ON b.passenger_id = ps.passenger_id
    ORDER BY p.payment_date DESC
  `;
  db.query(sql, (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.put('/api/payments/refund/:id', (req, res) => {
  const { id } = req.params;

  db.query('SELECT amount, status FROM payments WHERE payment_id = ?', [id], (err, results) => {
    if (err) return fail(res, err);
    if (results.length === 0) return res.status(404).json({ error: 'Payment not found' });
    if (results[0].status !== 'Completed') {
      return res.status(400).json({ error: `Only completed payments can be refunded (current status: ${results[0].status})` });
    }

    const originalAmount = parseFloat(results[0].amount);
    const deduction = originalAmount * 0.30;
    const refundAmount = originalAmount - deduction;

    db.query(
      "UPDATE payments SET status = 'Refunded', amount = ? WHERE payment_id = ? AND status = 'Completed'",
      [refundAmount, id],
      (err, result) => {
        if (err) return fail(res, err);
        if (result.affectedRows === 0) return res.status(409).json({ error: 'Payment was already refunded' });
        res.json({
          message: 'Refund processed successfully!',
          original_amount: originalAmount,
          deduction: deduction,
          refund_amount: refundAmount
        });
      }
    );
  });
});

// ==========================================
// SUPPORT / HELP CENTER APIs
// ==========================================
db.query(`
  CREATE TABLE IF NOT EXISTS complaints (
    complaint_id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL,
    phone VARCHAR(20),
    message TEXT NOT NULL,
    status VARCHAR(20) DEFAULT 'Open',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )
`, (err) => {
  if (err) console.error('❌ Could not create complaints table:', err.message);
});

app.post('/api/support/complaint', (req, res) => {
  const { name, email, phone, message } = req.body;

  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Name, email, and message are required.' });
  }

  db.query(
    'INSERT INTO complaints (name, email, phone, message) VALUES (?, ?, ?, ?)',
    [name, email, phone || null, message],
    (err) => {
      if (err) return fail(res, err);
      res.json({ message: 'Complaint submitted successfully! We will get back to you soon.' });
    }
  );
});

app.get('/api/support/complaints', (req, res) => {
  db.query('SELECT * FROM complaints ORDER BY created_at DESC', (err, results) => {
    if (err) return fail(res, err);
    res.json(results);
  });
});

app.put('/api/support/complaints/:id', (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  db.query('UPDATE complaints SET status = ? WHERE complaint_id = ?', [status, id], (err) => {
    if (err) return fail(res, err);
    res.json({ message: 'Complaint status updated!' });
  });
});

// ==========================================
// START SERVER
// ==========================================
const PORT = 3000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});