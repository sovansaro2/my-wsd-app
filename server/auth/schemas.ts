import { z } from 'zod';

export const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  full_name: z.string().min(1),
  latin_name: z.string().optional(),
});

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export const VerifyOtpSchema = z.object({
  email: z.string().email(),
  token: z.string().min(1).optional(),
  otp: z.string().min(1).optional(),
  type: z.enum(['signup', 'recovery', 'magiclink', 'invite', 'email_change', 'email']).optional(),
});
