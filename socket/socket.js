import { Server } from 'socket.io'
import http from 'http'
import express from 'express'
import jwt from 'jsonwebtoken'
import Message from '../models/Message.js'
import Conversation from '../models/Conversation.js'

const app = express()
const onlineUsers = {}
const lastHeartbeat = {};
const server = http.createServer(app)

const io = new Server(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST'],
    }
})

// Middleware to authenticate socket connection using JWT token
io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.split(' ')[1];
    if (token) {
        try {
            const decoded = jwt.verify(token, process.env.JWT_KEY);
            socket.userId = decoded.id;
        } catch (err) {
            console.error("Socket authentication error:", err.message);
        }
    }
    next();
});

export const GetReceiverSocketId = (receiverId) => {
    return onlineUsers[receiverId]
}

io.on('connection', (socket) => {
    // If authenticated via token, automatically register online status
    if (socket.userId) {
        onlineUsers[socket.userId] = socket.id;
        io.emit('onlineUsers', Object.keys(onlineUsers));
    }

    socket.on('join', (receiverId) => {
        const activeUserId = socket.userId || receiverId;
        onlineUsers[activeUserId] = socket.id;

        io.emit('onlineUsers', Object.keys(onlineUsers));
    });

    // New handlers for visibility online/offline status
    socket.on('user-online', (userId) => {
        const activeUserId = socket.userId || userId;
        onlineUsers[activeUserId] = socket.id;
        io.emit('onlineUsers', Object.keys(onlineUsers));
        //console.log(`User ${userId} is online`);
    });

    socket.on('user-offline', (userId) => {
        const activeUserId = socket.userId || userId;
        if (onlineUsers[activeUserId] === socket.id) {
            delete onlineUsers[activeUserId];
            io.emit('onlineUsers', Object.keys(onlineUsers));
            //console.log(`User ${userId} is offline`);
        }
    });

    socket.on('typing', ({ senderId, receiverId }) => {
        const actualSenderId = socket.userId || senderId;
        const receiverSocketId = onlineUsers[receiverId];
        if (receiverSocketId) {
            io.to(receiverSocketId).emit('userTyping', { senderId: actualSenderId });
        }
    });

    socket.on('stopTyping', ({ senderId, receiverId }) => {
        const actualSenderId = socket.userId || senderId;
        const receiverSocketId = onlineUsers[receiverId];
        if (receiverSocketId) {
            io.to(receiverSocketId).emit('userStopTyping', { senderId: actualSenderId });
        }
    });

    socket.on('heartbeat', (userId) => {
        const activeUserId = socket.userId || userId;
        lastHeartbeat[activeUserId] = Date.now();
        if (!onlineUsers[activeUserId]) {
            onlineUsers[activeUserId] = socket.id;
            io.emit('onlineUsers', Object.keys(onlineUsers));
        }
    });

    socket.on('disconnect', () => {
        for (const userId in onlineUsers) {
            if (onlineUsers[userId] === socket.id) {
                delete onlineUsers[userId];
                break;
            }
        }
        io.emit('onlineUsers', Object.keys(onlineUsers));
    });

    socket.on('markMessagesSeen', async ({ senderId, receiverId }) => {
        try {
            const actualSenderId = socket.userId || senderId;
            const conversation = await Conversation.findOne({
                participants: { $all: [actualSenderId, receiverId] }
            });
            if (conversation) {
                await Message.updateMany(
                    { conversationId: conversation._id, sender: receiverId, seen: false },
                    { $set: { seen: true } }
                );
                // Optionally notify the sender that their messages were seen
                if (onlineUsers[receiverId]) {
                    io.to(onlineUsers[receiverId]).emit('messagesSeenBulk', { seenBy: actualSenderId });
                }
            }
        } catch (error) {
            console.error("Error marking messages seen:", error);
        }
    });

    socket.on('sendMessage', async ({ senderId, receiverId, content, messageType, fileUrl, fileName, publicId }, callback) => {
        try {
            // Force senderId to be the authenticated socket user ID if present
            const actualSenderId = socket.userId || senderId;

            let conversation = await Conversation.findOne({
                participants: { $all: [actualSenderId, receiverId] }
            });
            
            if (!conversation) {
                conversation = await Conversation({
                    participants: [actualSenderId, receiverId]
                });
                await conversation.save();
            }
            
            const newMessage = new Message({
                conversationId: conversation._id,
                sender: actualSenderId,
                content: content,
                messageType: messageType || 'text',
                fileUrl: fileUrl,
                fileName: fileName,
                publicId: publicId,
                createdAt: new Date()
            });
            
            const receiverSocketId = onlineUsers[receiverId];
            if (receiverSocketId) {
                io.to(receiverSocketId).emit('newMessage', newMessage);
            }
            
            await newMessage.save();
            
            if (callback) callback({ success: true, message: newMessage });
        } catch (error) {
            console.error("Error in sendMessage socket event:", error);
            if (callback) callback({ success: false, error: error.message });
        }
    });

    // WebRTC Signaling Events
    socket.on('callUser', ({ userToCall, signalData, from, name, callType }) => {
        const actualFrom = socket.userId || from;
        console.log(`--> [Socket] callUser received. From: ${actualFrom}, To: ${userToCall}, Type: ${callType}`);
        const receiverSocketId = onlineUsers[userToCall];
        if (receiverSocketId) {
            console.log(`--> [Socket] Forwarding callUser to socket ${receiverSocketId}`);
            io.to(receiverSocketId).emit("callUser", { signal: signalData, from: actualFrom, name, callType });
        } else {
            console.log(`--> [Socket] ERROR: callUser failed. Receiver ${userToCall} is unavailable.`);
        }
    });

    socket.on('answerCall', (data) => {
        console.log(`--> [Socket] answerCall received. To: ${data.to}`);
        const callerSocketId = onlineUsers[data.to];
        if (callerSocketId) {
            console.log(`--> [Socket] Forwarding callAccepted to socket ${callerSocketId}`);
            io.to(callerSocketId).emit("callAccepted", data.signal);
        } else {
            console.log(`--> [Socket] ERROR: answerCall failed. Caller ${data.to} is unavailable.`);
        }
    });

    socket.on('ice-candidate', ({ target, candidate }) => {
        const receiverSocketId = onlineUsers[target];
        if (receiverSocketId) {
            io.to(receiverSocketId).emit('ice-candidate', candidate);
        }
    });

    socket.on('endCall', ({ to }) => {
        console.log(`--> [Socket] endCall received. To: ${to}`);
        const receiverSocketId = onlineUsers[to];
        if (receiverSocketId) {
            io.to(receiverSocketId).emit("callEnded");
        }
    });
});

export { app, server, io }
