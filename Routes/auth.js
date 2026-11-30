import express from 'express'
import { changePassword, forgotPassword, Login, Register, resetPassword, upload, verify, updatePublicKey, refreshAccessToken, logoutUser, getCurrentUser, updateProfile } from '../controllers/authController.js'
import verifyUser from '../middleware/verifyUser.js'
import { authEmailLimiter } from '../middleware/rateLimiter.js'
import { validateBody, registerSchema, loginSchema, forgotPasswordSchema, publicKeySchema } from '../middleware/validate.js'
const router=express.Router()

router.post('/register', authEmailLimiter, upload.single('image'), validateBody(registerSchema), Register)
router.post('/', validateBody(loginSchema), Login)
router.post('/refresh', refreshAccessToken)
router.post('/logout', logoutUser)
router.post('/forgot-verify', authEmailLimiter, validateBody(forgotPasswordSchema), forgotPassword)
router.get('/:id/:token',resetPassword )
router.post('/:id/:token',changePassword )
router.get('/verify',verifyUser,verify)
router.get('/me',verifyUser,getCurrentUser)
router.put('/profile',verifyUser,upload.single('image'),updateProfile)
router.put('/public-key', verifyUser, validateBody(publicKeySchema), updatePublicKey)

export default router