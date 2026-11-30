import { Server } from 'socket.io'
import http from 'http'
import express from 'express'
import jwt from 'jsonwebtoken'
import { createClient } from 'redis'
import { createAdapter } from '@socket.io/redis-adapter'
import Message from '../models/Message.js'
import Conversation from '../models/Conversation.js'
import { ALLOWED_ORIGINS } from '../config/cors.js'
import { parseCookieHeader } from '../utils/authTokens.js'

const app = express()
const onlineUsers = {}
const lastHeartbeat = {};
const server = http.createServer(app)

let redisClient = null;
const ONLINE_USERS_KEY = 'socketmate:online_users';
const HEARTBEAT_HASH_KEY = 'socketmate:heartbeats';

const io = new Server(server, {
    cors: {
        origin: ALLOWED_ORIGINS,
        methods: ['GET', 'POST'],
        credentials: true,
    }
})

/**
 * Connects Socket.IO to Redis Pub/Sub and shared presence when REDIS_URL is configured.
 * Falls back cleanly to in-memory state when REDIS_URL is omitted or unavailable.
 */
export async function initRedisAdapter() {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
        return false;
    }

    try {
        const pubClient = createClient({ url: redisUrl });
        const subClient = pubClient.duplicate();

        pubClient.on('error', (err) => console.error('Redis pubClient error:', err.message));
        subClient.on('error', (err) => console.error('Redis subClient error:', err.message));

        await Promise.all([pubClient.connect(), subClient.connect()]);
        io.adapter(createAdapter(pubClient, subClient));
        redisClient = pubClient;
        console.log('Socket.IO Redis adapter connected');
        return true;
    } catch (err) {
        console.warn('Redis unavailable, falling back to in-memory Socket.IO adapter:', err.message);
        redisClient = null;
        return false;
    }
}

async function markUserOnline(userId, socketId) {
    if (!userId) return;
    const id = String(userId);
    onlineUsers[id] = socketId;
    if (redisClient?.isOpen) {
        try {
            await redisClient.sAdd(ONLINE_USERS_KEY, id);
        } catch (err) {
            console.error('Redis markUserOnline error:', err.message);
        }
    }
}

async function markUserOffline(userId, socketId) {
    if (!userId) return;
    const id = String(userId);
    if (onlineUsers[id] === socketId) {
        delete onlineUsers[id];
    }
    if (redisClient?.isOpen) {
        try {
            const socketsInRoom = await io.in(id).fetchSockets();
            if (socketsInRoom.length === 0) {
                await redisClient.sRem(ONLINE_USERS_KEY, id);
            }
        } catch (err) {
            console.error('Redis markUserOffline error:', err.message);
        }
    }
}

async function getOnlineUserIds() {
    if (redisClient?.isOpen) {
        try {
            return await redisClient.sMembers(ONLINE_USERS_KEY);
        } catch (err) {
            console.error('Redis getOnlineUserIds error:', err.message);
        }
    }
    return Object.keys(onlineUsers);
}

async function broadcastOnlineUsers() {
    const users = await getOnlineUserIds();
    io.emit('onlineUsers', users);
}

// Middleware to strictly authenticate socket connections using httpOnly cookie or JWT token
io.use((socket, next) => {
    const cookies = parseCookieHeader(socket.handshake.headers?.cookie);
    const token =
        cookies.accessToken ||
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.split(' ')[1];
    if (!token) {
        return next(new Error('Unauthorized'));
    }
    try {
        const decoded = jwt.verify(token, process.env.JWT_KEY);
        socket.userId = String(decoded.id);
        return next();
    } catch (err) {
        console.error("Socket authentication error:", err.message);
        return next(new Error('Unauthorized'));
    }
});

export const GetReceiverSocketId = (receiverId) => {
    return onlineUsers[receiverId]
}

io.on('connection', (socket) => {
    const activeUserId = socket.userId;
    socket.join(activeUserId);
    markUserOnline(activeUserId, socket.id).then(broadcastOnlineUsers);

    socket.on('join', () => {
        socket.join(activeUserId);
        markUserOnline(activeUserId, socket.id).then(broadcastOnlineUsers);
    });

    // Handlers for visibility online/offline status
    socket.on('user-online', () => {
        socket.join(activeUserId);
        markUserOnline(activeUserId, socket.id).then(broadcastOnlineUsers);
    });

    socket.on('user-offline', () => {
        socket.leave(activeUserId);
        markUserOffline(activeUserId, socket.id).then(broadcastOnlineUsers);
    });

    socket.on('typing', ({ receiverId }) => {
        if (receiverId) {
            io.to(String(receiverId)).emit('userTyping', { senderId: activeUserId });
        }
    });

    socket.on('stopTyping', ({ receiverId }) => {
        if (receiverId) {
            io.to(String(receiverId)).emit('userStopTyping', { senderId: activeUserId });
        }
    });

    socket.on('heartbeat', async () => {
        const now = Date.now();
        lastHeartbeat[activeUserId] = now;
        if (redisClient?.isOpen) {
            try {
                await redisClient.hSet(HEARTBEAT_HASH_KEY, activeUserId, String(now));
            } catch (err) {
                console.error('Redis heartbeat error:', err.message);
            }
        }
        if (!onlineUsers[activeUserId]) {
            socket.join(activeUserId);
            await markUserOnline(activeUserId, socket.id);
            await broadcastOnlineUsers();
        }
    });

    socket.on('disconnect', () => {
        markUserOffline(activeUserId, socket.id).then(broadcastOnlineUsers);
    });

    socket.on('markMessagesSeen', async ({ receiverId }) => {
        try {
            const conversation = await Conversation.findOne({
                participants: { $all: [activeUserId, receiverId] }
            });
            if (conversation) {
                await Message.updateMany(
                    { conversationId: conversation._id, sender: receiverId, seen: false },
                    { $set: { seen: true } }
                );
                if (receiverId) {
                    io.to(String(receiverId)).emit('messagesSeenBulk', { seenBy: activeUserId });
                }
            }
        } catch (error) {
            console.error("Error marking messages seen:", error);
        }
    });

    socket.on('sendMessage', async ({ receiverId, content, messageType, fileUrl, fileName, publicId, encrypted, iv }, callback) => {
        try {
            let conversation = await Conversation.findOne({
                participants: { $all: [activeUserId, receiverId] }
            });
            
            if (!conversation) {
                conversation = await Conversation({
                    participants: [activeUserId, receiverId]
                });
                await conversation.save();
            }
            
            const newMessage = new Message({
                conversationId: conversation._id,
                sender: activeUserId,
                content: content,
                messageType: messageType || 'text',
                fileUrl: fileUrl,
                fileName: fileName,
                publicId: publicId,
                encrypted: Boolean(encrypted),
                iv: iv,
                createdAt: new Date()
            });
            
            if (receiverId) {
                io.to(String(receiverId)).emit('newMessage', newMessage);
            }
            
            await newMessage.save();
            
            if (callback) callback({ success: true, message: newMessage });
        } catch (error) {
            console.error("Error in sendMessage socket event:", error);
            if (callback) callback({ success: false, error: error.message });
        }
    });

    // WebRTC Signaling Events
    socket.on('callUser', ({ userToCall, signalData, name, callType }) => {
        console.log(`--> [Socket] callUser received. From: ${activeUserId}, To: ${userToCall}, Type: ${callType}`);
        if (userToCall) {
            io.to(String(userToCall)).emit("callUser", { signal: signalData, from: activeUserId, name, callType });
        } else {
            console.log(`--> [Socket] ERROR: callUser failed. Receiver is unavailable.`);
        }
    });

    socket.on('answerCall', (data) => {
        console.log(`--> [Socket] answerCall received. To: ${data.to}`);
        if (data.to) {
            io.to(String(data.to)).emit("callAccepted", data.signal);
        } else {
            console.log(`--> [Socket] ERROR: answerCall failed. Caller is unavailable.`);
        }
    });

    socket.on('ice-candidate', ({ target, candidate }) => {
        if (target) {
            io.to(String(target)).emit('ice-candidate', candidate);
        }
    });

    socket.on('endCall', ({ to }) => {
        console.log(`--> [Socket] endCall received. To: ${to}`);
        if (to) {
            io.to(String(to)).emit("callEnded");
        }
    });
});

export { app, server, io }
