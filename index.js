import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import connect from './db/connection.js'
import dotenv from 'dotenv';
import authRouter from './Routes/auth.js'
import userRouter from './Routes/user.js'
import messageRouter from './Routes/message.js'
import { app, server, initRedisAdapter } from './socket/socket.js';
import { ALLOWED_ORIGINS } from './config/cors.js';
dotenv.config();
app.use(helmet());
app.use(cookieParser());
app.use(cors({
  origin: ALLOWED_ORIGINS,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization'],
}))
app.use(express.json())
app.use(express.static('public/images'))
app.use('/chat/user',authRouter)
app.use('/chat/users',userRouter)
app.use('/chat/message',messageRouter)
app.use('/forgot-password',authRouter)
app.use('/reset-password',authRouter)

if (process.env.NODE_ENV !== 'test') {
  initRedisAdapter().then(() => {
    server.listen(process.env.PORT, () => {
      connect()
      console.log(`server is running on PORT ${process.env.PORT}`)
    })
  })
}

export { app, server }