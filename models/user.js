import mongoose from "mongoose";

const userSchema=new mongoose.Schema({
    email:{type:String, required:true, unique:true},
    password:{type:String, required:true},
    name:{type:String,required:true},
    image:{type:String},
    publicKey:{type:String, default:''}
});

const userModel=mongoose.model('User',userSchema)

export default userModel