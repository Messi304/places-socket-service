const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: process.env.CORS_ORIGINS?.split(',') || ['http://localhost:5173'],
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

// ── Auth middleware ───────────────────────────────────────────────────────────
io.use((socket, next) => {
  const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.replace('Bearer ', '');
  if (!token) return next(new Error('Authentication required'));

  try {
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    socket.user = payload;
    next();
  } catch {
    next(new Error('Invalid token'));
  }
});

// ── Connection handling ───────────────────────────────────────────────────────
io.on('connection', (socket) => {
  const userId = socket.user?.sub || socket.user?.id;
  console.log(`User connected: ${userId} [${socket.id}]`);

  // Join personal room for direct notifications
  socket.join(`user:${userId}`);

  // ── Place events ─────────────────────────────────────────────────────────
  socket.on('join:place', (placeId) => {
    socket.join(`place:${placeId}`);
    console.log(`User ${userId} joined place:${placeId}`);
  });

  socket.on('leave:place', (placeId) => {
    socket.leave(`place:${placeId}`);
  });

  // ── Typing indicators ─────────────────────────────────────────────────────
  socket.on('typing:start', ({ placeId }) => {
    socket.to(`place:${placeId}`).emit('typing:start', { userId, placeId });
  });

  socket.on('typing:stop', ({ placeId }) => {
    socket.to(`place:${placeId}`).emit('typing:stop', { userId, placeId });
  });

  // ── Disconnect ────────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    console.log(`User disconnected: ${userId} [${socket.id}]`);
  });
});

// ── Internal HTTP endpoints (called by your Lambda services) ─────────────────

// Emit to a specific user (e.g. new notification)
app.post('/emit/user/:userId', requireInternalKey, (req, res) => {
  const { userId } = req.params;
  const { event, data } = req.body;
  io.to(`user:${userId}`).emit(event, data);
  res.json({ ok: true });
});

// Emit to everyone in a place room (e.g. new post, new comment)
app.post('/emit/place/:placeId', requireInternalKey, (req, res) => {
  const { placeId } = req.params;
  const { event, data } = req.body;
  io.to(`place:${placeId}`).emit(event, data);
  res.json({ ok: true });
});

// Broadcast to all connected users (e.g. system announcement)
app.post('/emit/broadcast', requireInternalKey, (req, res) => {
  const { event, data } = req.body;
  io.emit(event, data);
  res.json({ ok: true });
});

// Health check
app.get('/health', (_, res) => res.json({ status: 'ok', connections: io.engine.clientsCount }));

function requireInternalKey(req, res, next) {
  const key = req.headers['x-internal-key'];
  if (key !== process.env.INTERNAL_API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => console.log(`Socket service running on port ${PORT}`));
