require('dotenv').config(); // Load environment variables from .env file

const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');

const app = express();

app.use(cors());
app.use(express.json());

// Serve index.html and other static files
app.use(express.static(__dirname));

// Connect to your database securely
const db = mysql.createConnection({
  host: '127.0.0.1',
  user: 'root',
  password: process.env.DB_PASSWORD, // 👈 This now pulls from the .env file
  database: 'airline_system',
  port: 3306,
  allowPublicKeyRetrieval: true
});

db.connect((err) => {
  if (err) {
    console.error('❌ Database connection failed:', err);
    return;
  }
  console.log('✅ Connected to MySQL database.');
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

// 1. KPI Cards
app.get('/api/kpis', (req, res) => {
  db.query(`
    SELECT 
      (SELECT COUNT(*) FROM flights) AS flights,
      (SELECT COUNT(*) FROM bookings) AS bookings,
      (SELECT COUNT(*) FROM passengers) AS passengers,
      (SELECT SUM(ticket_price) FROM bookings WHERE status != 'Cancelled') AS revenue
  `, (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results[0]);
  });
});

// 2. Bar Chart (Monthly Bookings)
app.get('/api/bar-chart', (req, res) => {
  db.query(`
    SELECT DATE_FORMAT(booking_date, '%b') AS month, COUNT(*) AS count 
    FROM bookings 
    GROUP BY DATE_FORMAT(booking_date, '%b')
    ORDER BY MIN(booking_date)
  `, (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// 3. Donut Chart (Booking Status)
app.get('/api/donut-chart', (req, res) => {
  db.query(`
    SELECT status, COUNT(*) AS count 
    FROM bookings 
    GROUP BY status
  `, (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// 4. Line Chart (Revenue Trend)
app.get('/api/line-chart', (req, res) => {
  db.query(`
    SELECT DATE_FORMAT(booking_date, '%b') AS month, SUM(ticket_price) AS revenue 
    FROM bookings 
    WHERE status != 'Cancelled'
    GROUP BY DATE_FORMAT(booking_date, '%b')
    ORDER BY MIN(booking_date)
  `, (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// 5. Top Routes
app.get('/api/top-routes', (req, res) => {
  db.query(`
    SELECT f.departure_city AS origin, f.arrival_city AS destination, COUNT(b.booking_id) AS bookings 
    FROM flights f
    JOIN bookings b ON f.flight_id = b.flight_id
    GROUP BY f.departure_city, f.arrival_city
    ORDER BY bookings DESC
    LIMIT 5
  `, (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// ==========================================
// FLIGHTS MANAGEMENT APIs
// ==========================================

// 1. SEARCH FLIGHTS
app.get('/api/flights/search', (req, res) => {
  const { query } = req.query;
  const sql = `
    SELECT * FROM flights 
    WHERE flight_number LIKE ? OR departure_city LIKE ? OR arrival_city LIKE ?
    ORDER BY departure_time ASC
  `;
  const searchTerm = `%${query}%`;
  db.query(sql, [searchTerm, searchTerm, searchTerm], (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// 2. GET ALL FLIGHTS (Flight Schedule)
app.get('/api/flights/schedule', (req, res) => {
  db.query('SELECT * FROM flights ORDER BY departure_time ASC', (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// 3. BOOK A FLIGHT (From Flights section)
app.post('/api/flights/book', (req, res) => {
  const { passenger_id, flight_id } = req.body;

  db.query('SELECT available_seats, price FROM flights WHERE flight_id = ?', [flight_id], (err, results) => {
    if (err) return res.status(500).json(err);
    if (results.length === 0) return res.status(404).json({ error: 'Flight not found' });
    if (results[0].available_seats <= 0) return res.status(400).json({ error: 'No seats available' });

    const price = results[0].price;
    const bookingRef = 'BK' + Math.floor(1000 + Math.random() * 9000);

    db.query(
      'INSERT INTO bookings (booking_reference, passenger_id, flight_id, status, ticket_price) VALUES (?, ?, ?, "Confirmed", ?)',
      [bookingRef, passenger_id, flight_id, price],
      (err, bookingResult) => {
        if (err) return res.status(500).json(err);
        db.query('UPDATE flights SET available_seats = available_seats - 1 WHERE flight_id = ?', [flight_id]);
        res.json({ message: 'Flight booked successfully!', booking_reference: bookingRef });
      }
    );
  });
});

// 4. GET FLIGHT STATUS
app.get('/api/flights/status/:flight_number', (req, res) => {
  const { flight_number } = req.params;
  db.query('SELECT * FROM flights WHERE flight_number = ?', [flight_number], (err, results) => {
    if (err) return res.status(500).json(err);
    if (results.length === 0) return res.status(404).json({ error: 'Flight not found' });
    res.json(results[0]);
  });
});

// 5. UPDATE FLIGHT (Manage Flights)
app.put('/api/flights/update/:flight_id', (req, res) => {
  const { flight_id } = req.params;
  const { status, price, available_seats } = req.body;
  
  db.query(
    'UPDATE flights SET status = ?, price = ?, available_seats = ? WHERE flight_id = ?',
    [status, price, available_seats, flight_id],
    (err, result) => {
      if (err) return res.status(500).json(err);
      res.json({ message: 'Flight updated successfully!' });
    }
  );
});

// 6. DELETE FLIGHT (Manage Flights)
app.delete('/api/flights/delete/:flight_id', (req, res) => {
  const { flight_id } = req.params;
  db.query('DELETE FROM flights WHERE flight_id = ?', [flight_id], (err, result) => {
    if (err) return res.status(500).json(err);
    res.json({ message: 'Flight deleted successfully!' });
  });
});

// ==========================================
// BOOKINGS MANAGEMENT APIs
// ==========================================

// 1. CREATE A NEW BOOKING (New Booking)
app.post('/api/bookings/create', (req, res) => {
  const { passenger_id, flight_id, ticket_price } = req.body;
  const bookingRef = 'BK' + Math.floor(10000 + Math.random() * 90000);

  const sql = `INSERT INTO bookings (booking_reference, passenger_id, flight_id, status, ticket_price) VALUES (?, ?, ?, 'Confirmed', ?)`;
  
  db.query(sql, [bookingRef, passenger_id, flight_id, ticket_price], (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Booking created successfully!', reference: bookingRef });
  });
});

// 2. GET ALL BOOKINGS (My Bookings)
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
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// 3. UPDATE A BOOKING (Manage Booking)
app.put('/api/bookings/update/:id', (req, res) => {
  const { id } = req.params;
  const { status, ticket_price, seat_number } = req.body;
  const sql = `UPDATE bookings SET status = ?, ticket_price = ?, seat_number = ? WHERE booking_id = ?`;
  db.query(sql, [status, ticket_price, seat_number, id], (err, result) => {
    if (err) return res.status(500).json(err);
    res.json({ message: 'Booking updated successfully!' });
  });
});

// 4. DELETE A BOOKING (Manage Booking)
app.delete('/api/bookings/delete/:id', (req, res) => {
  const { id } = req.params;
  db.query('DELETE FROM bookings WHERE booking_id = ?', [id], (err, result) => {
    if (err) return res.status(500).json(err);
    res.json({ message: 'Booking deleted successfully!' });
  });
});

// 5. CANCEL A BOOKING (Cancel Booking)
app.put('/api/bookings/cancel/:id', (req, res) => {
  const { id } = req.params;
  db.query("UPDATE bookings SET status = 'Cancelled' WHERE booking_id = ?", [id], (err, result) => {
    if (err) return res.status(500).json(err);
    res.json({ message: 'Booking cancelled successfully!' });
  });
});

// 6. BOOKING HISTORY (With filters)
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
    if (err) return res.status(500).json(err);
    res.json(results);
  });
});

// ==========================================
// START SERVER
// ==========================================
const PORT = 3000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});