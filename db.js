// db.js
const { Pool } = require('pg');

// --- 1. Database Connection ---
// I've added your connection string here:
const CONNECTION_STRING = 'postgresql://neondb_owner:npg_2oCKSB3DIWHl@ep-lingering-recipe-aflmkjen-pooler.c-2.us-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require'; 
// ------------------------------------------------

// Set up the database connection pool
const pool = new Pool({
  connectionString: CONNECTION_STRING,
  ssl: {
    rejectUnauthorized: false // Required for Neon
  }
});

// Helper function to run queries
async function query(sql, params) {
  const res = await pool.query(sql, params);
  return res;
}

// --- 2. Build the "Shelves" (Schema) ---
// This is now an 'async' function
async function initDb() {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT PRIMARY KEY,
      display_name TEXT DEFAULT 'New User',
      avatar_url TEXT DEFAULT 'https://api.dicebear.com/8.x/initials/svg?seed=NewUser'
    );
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS contacts (
      owner_id INT NOT NULL,
      contact_id INT NOT NULL,
      PRIMARY KEY (owner_id, contact_id),
      FOREIGN KEY (owner_id) REFERENCES users(id),
      FOREIGN KEY (contact_id) REFERENCES users(id)
    );
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      thread_id TEXT NOT NULL,
      sender_id INT NOT NULL,
      receiver_id INT NOT NULL,
      content TEXT NOT NULL,
      timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      is_read INT DEFAULT 0
    );
  `);
  console.log('Database initialized (PostgreSQL).');
}

// --- 3. Helper Functions (No changes here) ---
function generateThreadId(id1, id2) {
  return [id1, id2].sort().join('_');
}

// --- 4. Database Functions (Now all 'async') ---
// All database calls now go over the internet, so they are 'async'

async function issueNewId() {
  let newId;
  while (true) {
    newId = Math.floor(10000 + Math.random() * 90000);
    // Note: $1 is a placeholder for the variable, protects against attacks
    const { rows } = await query('SELECT id FROM users WHERE id = $1', [newId]);
    if (rows.length === 0) {
      await query('INSERT INTO users (id) VALUES ($1)', [newId]);
      console.log(`Issued new user ID: ${newId}`);
      return await getUser(newId);
    }
  }
}

async function getUser(id) {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0]; // Return the first (and only) row
}

async function updateUser(id, { displayName, avatarUrl }) {
  await query('UPDATE users SET display_name = $1, avatar_url = $2 WHERE id = $3', [displayName, avatarUrl, id]);
  return await getUser(id);
}

async function addContact(ownerId, contactId) {
  const contactUser = await getUser(contactId);
  if (!contactUser) throw new Error('User not found.');
  if (ownerId === contactId) throw new Error('You cannot add yourself.');
  
  // Use 'ON CONFLICT DO NOTHING' to prevent crashes if contact already exists
  await query('INSERT INTO contacts (owner_id, contact_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [ownerId, contactId]);
  await query('INSERT INTO contacts (owner_id, contact_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [contactId, ownerId]);
  
  return contactUser;
}

async function getContacts(ownerId) {
  const { rows } = await query(`
    SELECT u.id, u.display_name, u.avatar_url 
    FROM contacts c
    JOIN users u ON c.contact_id = u.id
    WHERE c.owner_id = $1
  `, [ownerId]);
  return rows;
}

async function addMessage({ threadId, senderId, receiverId, content }) {
  // 'RETURNING *' gives us back the row we just inserted
  const { rows } = await query(
    'INSERT INTO messages (thread_id, sender_id, receiver_id, content) VALUES ($1, $2, $3, $4) RETURNING *',
    [threadId, senderId, receiverId, content]
  );
  return rows[0];
}

async function getMessages(idA, idB) {
  const threadId = generateThreadId(idA, idB);
  const { rows } = await query('SELECT * FROM messages WHERE thread_id = $1 ORDER BY timestamp ASC', [threadId]);
  return rows;
}

async function markMessagesAsRead(ownerId, senderId) {
  await query('UPDATE messages SET is_read = 1 WHERE receiver_id = $1 AND sender_id = $2 AND is_read = 0', [ownerId, senderId]);
}

async function getUnreadCounts(ownerId) {
  const { rows } = await query(`
    SELECT sender_id, COUNT(*) as unread_count
    FROM messages 
    WHERE receiver_id = $1 AND is_read = 0
    GROUP BY sender_id
  `, [ownerId]);
  return rows;
}

// --- Exports ---
module.exports = {
  initDb,
  generateThreadId,
  issueNewId,
  getUser,
  updateUser,
  addContact,
  getContacts,
  addMessage,
  getMessages,
  markMessagesAsRead,
  getUnreadCounts,
};