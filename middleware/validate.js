import { z } from 'zod';

export function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      return res.status(400).json({
        message: firstIssue?.message || 'Invalid request payload',
      });
    }
    req.body = result.data;
    next();
  };
}

export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80, 'Name too long'),
  email: z.string().trim().email('Invalid email address').max(150),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Invalid email address').max(150),
  password: z.string().min(1, 'Password is required').max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Invalid email address').max(150),
});

export const publicKeySchema = z.object({
  publicKey: z.string().min(10, 'Invalid public key').max(2048, 'Public key too long'),
});

export const sendMessageSchema = z.object({
  content: z.string().max(10000, 'Message too long').optional(),
  messageType: z.enum(['text', 'image', 'file']).optional(),
  fileUrl: z.string().url('Invalid file URL').optional(),
  fileName: z.string().max(255).optional(),
  publicId: z.string().max(255).optional(),
  encrypted: z.boolean().optional(),
  iv: z.string().max(128).optional(),
}).refine((data) => (data.content && data.content.trim().length > 0) || Boolean(data.fileUrl), {
  message: 'Message content or fileUrl is required',
});
