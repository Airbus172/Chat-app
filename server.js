// server.js
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const db = require('./db.js'); // Our NEW PostreSQL-ready db.js

// --- 1. Initialization ---
const app = express();
const server = http.createServer(app);
const io = new Server(server);
// Render gives us a PORT, so we must use it (this is important for later)
const PORT = process.env.PORT || 3000;

// Initialize the database (this is now an async function)
db.initDb().catch(err => console.error("Database init failed:", err));

// --- 2. File Upload Setup (No changes) ---
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now();
    const extension = path.extname(file.originalname);
    cb(null, `user_${req.params.id}_${uniqueSuffix}${extension}`);
  }
});
const upload = multer({ storage: storage });

// --- 3. Middleware (No changes) ---
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(uploadDir));

// --- 4. API Endpoints (All are now 'async') ---

app.post('/api/issue-id', async (req, res) => {
  try {
    const newUser = await db.issueNewId();
    res.status(201).json(newUser);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/users/:id', async (req, res) => {
  const user = await db.getUser(req.params.id);
  if (user) {
    res.json(user);
  } else {
    res.status(404).json({ error: 'User not found' });
  }
});

app.post('/api/users/:id/update', upload.single('avatar'), async (req, res) => {
  const id = req.params.id;
  const { displayName } = req.body;
  
  const oldUser = await db.getUser(id);
  let avatarUrl = oldUser.avatar_url;

  if (req.file) {
    avatarUrl = `/uploads/${req.file.filename}`;
    if (oldUser.avatar_url.startsWith('/uploads/')) {
      const oldPath = path.join(__dirname, oldUser.avatar_url);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
  }

  const updatedUser = await db.updateUser(id, { displayName, avatarUrl });
  res.json(updatedUser);
});

app.get('/api/contacts/:ownerId', async (req, res) => {
  const contacts = await db.getContacts(req.params.ownerId);
  res.json(contacts);
});

app.post('/api/contacts/:ownerId/:contactId', async (req, res) => {
  try {
    const { ownerId, contactId } = req.params;
    const addedContactProfile = await db.addContact(Number(ownerId), Number(contactId));
    
    const ownerProfile = await db.getUser(ownerId);
    io.to(`user:${contactId}`).emit('new-contact', ownerProfile);
    
    res.status(201).json(addedContactProfile);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/messages/:a/:b', async (req, res) => {
  const messages = await db.getMessages(Number(req.params.a), Number(req.params.b));
  res.json(messages);
});

app.get('/api/messages/unread-counts/:ownerId', async (req, res) => {
  const counts = await db.getUnreadCounts(req.params.ownerId);
  const countsMap = counts.reduce((acc, item) => {
    // Make sure item.sender_id is a string key
    acc[item.sender_id] = Number(item.unread_count);
    return acc;
  }, {});
  res.json(countsMap);
});

app.post('/api/messages/mark-read', async (req, res) => {
  await db.markMessagesAsRead(Number(req.body.ownerId), Number(req.body.senderId));
  res.sendStatus(204);
});

// --- 5. "Waiter Team" (Socket.IO) Logic (All db calls are 'async') ---
io.on('connection', (socket) => {
  console.log(`A user connected: ${socket.id}`);

  socket.on('join-room', (userId) => {
    socket.join(`user:${userId}`);
    console.log(`User ${userId} joined room: user:${userId}`);
  });

  // This one function needs to be wrapped in 'async'
  socket.on('private-message', async (data, ack) => {
    try {
      const { from, to, content } = data;
      
      const savedMessage = await db.addMessage({
        threadId: db.generateThreadId(from, to),
        senderId: from,
        receiverId: to,
        content,
      });
      
      const senderRoom = `user:${from}`;
      const receiverRoom = `user:${to}`;
      
      io.to(senderRoom).to(receiverRoom).emit('new-message', savedMessage);
      
      const counts = await db.getUnreadCounts(to);
      const countForSender = counts.find(c => c.sender_id === from);
      const totalUnread = countForSender ? Number(countForSender.unread_count) : 1;
      
      io.to(receiverRoom).emit('new-unread-notification', { 
        from: from, 
        count: totalUnread 
      });

      if (ack) ack({ status: 'ok' });
    } catch (err) {
      console.error(err);
      if (ack) ack({ status: 'error' });
    }
  });

  socket.on('disconnect', () => {
    console.log(`A user disconnected: ${socket.id}`);
  });
});

// --- 6. Start the "Restaurant" ---
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log('The "kitchen" is open and connected to the cloud database!');
});