import mongoose from "mongoose";

const messageSchema=new mongoose.Schema({
    conversationId: {type: mongoose.Schema.Types.ObjectId,ref:"Conversation",required:true},
    sender:{type: mongoose.Schema.Types.ObjectId,ref:'User',required:true},
    content:{type:String,required:false},
    messageType: { type: String, enum: ['text', 'image', 'file'], default: 'text' },
    fileUrl: { type: String },
    publicId: { type: String },
    fileName: { type: String },
    encrypted: { type: Boolean, default: false },
    iv: { type: String },
    seen: {type:Boolean,default:false}
},{
    timestamps:true
})

// Compound index for fast chat history & cursor-based pagination
messageSchema.index({ conversationId: 1, createdAt: -1 })
// Compound index for fast unread message counts and markMessagesSeen updates
messageSchema.index({ conversationId: 1, sender: 1, seen: 1 })

const Message=mongoose.model('Message',messageSchema)

export default Message