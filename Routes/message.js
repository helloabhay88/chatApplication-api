import express from 'express'
import verifyUser from '../middleware/verifyUser.js'
import Conversation from '../models/Conversation.js'
import Message from '../models/Message.js'
import { io } from '../socket/socket.js'
import multer from 'multer';
import { CloudinaryStorage } from 'multer-storage-cloudinary';
import cloudinary from '../cloudinary.js';
import { messageUploadLimiter } from '../middleware/rateLimiter.js';
import { validateBody, sendMessageSchema } from '../middleware/validate.js';

const attachmentStorage = new CloudinaryStorage({
    cloudinary: cloudinary,
    params: async (req, file) => {
        let resource_type = 'auto';
        let public_id = `${Date.now()}-${file.originalname.split('.')[0]}`;
        
        // Force non-images (like PDFs) to be uploaded as raw to bypass Cloudinary's PDF blocking
        if (!file.mimetype.startsWith('image/') && !file.mimetype.startsWith('video/')) {
            resource_type = 'raw';
            // Raw files require the extension in the public_id
            public_id = `${Date.now()}-${file.originalname}`;
        }
        
        return {
            folder: 'chatApplication_attachments',
            resource_type: resource_type,
            public_id: public_id,
        };
    },
});
const uploadAttachment = multer({ storage: attachmentStorage });

const router = express.Router()

router.get('/read/:receiverId', verifyUser, async (req, res) => {
    try {
        const { receiverId } = req.params;
        const senderId = req.user._id;
        const { before, skip, limit } = req.query;

        const conversation = await Conversation.findOne({
            participants: { $all: [senderId, receiverId] }
        });
        
        if (!conversation) {
            return res.status(404).json({ message: "Conversation not found" });
        }

        const query = { conversationId: conversation._id };
        if (before) {
            const beforeDate = new Date(before);
            if (!Number.isNaN(beforeDate.getTime())) {
                query.createdAt = { $lt: beforeDate };
            }
        }

        const messages = await Message.find(query)
            .sort({ createdAt: -1 }) // Sort by most recent first
            .skip(!before && skip ? parseInt(skip) : 0) // Fallback only when cursor is omitted
            .limit(parseInt(limit) || 50); // Limit the number of messages to fetch

        return res.status(200).json(messages.reverse()); // Reverse to show oldest first on frontend
    } catch (error) {
        console.log(error);
        return res.status(500).json({ message: "Error fetching messages", error: error.message });
    }
});

router.post('/send/:receiverId', verifyUser, messageUploadLimiter, validateBody(sendMessageSchema), async (req, res) => {
    try {
        const { receiverId } = req.params;
        const senderId = req.user._id;
        const { content, messageType, fileUrl, fileName, publicId, encrypted, iv } = req.body;
        
        let conversation = await Conversation.findOne({
            participants: { $all: [senderId, receiverId] }
        });
        
        if (!conversation) {
            conversation = await Conversation({
                participants: [senderId, receiverId]
            });
            await conversation.save();
        }
        
        const newMessage = new Message({
            conversationId: conversation._id,
            sender: senderId,
            content: content,
            messageType: messageType || 'text',
            fileUrl: fileUrl,
            publicId: publicId,
            fileName: fileName,
            encrypted: Boolean(encrypted),
            iv: iv,
            createdAt: new Date()
        });
        if (receiverId) {
            io.to(String(receiverId)).emit('newMessage', newMessage);
        }
        await newMessage.save();
        
      
        
        return res.json(newMessage);
    } catch (error) {
        console.error(error);
        return res.status(500).json({ message: "Error sending message", error: error.message });
    }
});

router.post('/upload', verifyUser, messageUploadLimiter, uploadAttachment.single('file'), (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: "No file uploaded" });
        }
        return res.status(200).json({
            message: "success",
            url: req.file.path,
            publicId: req.file.filename,
            name: req.file.originalname,
            type: req.file.mimetype.startsWith('image') ? 'image' : 'file'
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ message: "Error uploading file", error: error.message });
    }
});

router.delete('/delete/:messageId', verifyUser, async (req, res) => {
    try {
        const { messageId } = req.params;
        const message = await Message.findById(messageId);
        if (!message) {
            return res.status(404).json({ message: "Message not found" });
        }

        // Verify message ownership (only original sender can delete)
        if (message.sender.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: "Unauthorized to delete this message" });
        }

        const idToDelete = message.publicId || (!message.fileUrl?.startsWith('http') ? message.fileUrl : null);
        if (idToDelete) {
            try {
                // Try deleting as 'image' first, because Cloudinary 'auto' stores PDFs and images under 'image' resource_type
                let result = await cloudinary.uploader.destroy(idToDelete, { resource_type: 'image' });
                
                // If it wasn't found as an image (e.g. zip or txt files), try deleting as 'raw'
                if (result.result !== 'ok') {
                    await cloudinary.uploader.destroy(idToDelete, { resource_type: 'raw' });
                }
            } catch (err) {
                console.error("Cloudinary deletion error:", err);
            }
        }

        // Delete the message from MongoDB
        await Message.findByIdAndDelete(messageId);

        // Find the other participant in the message's conversation, get their socket ID via GetReceiverSocketId(recipientId), and emit socket event messageDeleted containing { messageId }
        const conversation = await Conversation.findById(message.conversationId);
        if (conversation) {
            const recipientId = conversation.participants.find(
                id => id.toString() !== req.user._id.toString()
            );
            if (recipientId) {
                io.to(String(recipientId)).emit('messageDeleted', { messageId });
            }
        }

        return res.status(200).json({ message: "success" });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ message: "Error deleting message", error: error.message });
    }
});

export default router;
