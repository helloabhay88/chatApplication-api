import mongoose from "mongoose";

const conversationSchema=new mongoose.Schema({
    participants:[
        {type: mongoose.Schema.Types.ObjectId, ref:'User'}
    ],
},{
    timestamps:true
});

// Index for fast participant lookups when opening chats or counting unread messages
conversationSchema.index({ participants: 1 })

const Conversation=mongoose.model('Conversation',conversationSchema)

export default Conversation
