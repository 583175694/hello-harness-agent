import { z } from 'zod';

export const messageWidgetFallbackSchema = z.object({
  text: z.string().max(1000).optional(),
  placement: z.enum(['append', 'append-if-empty', 'none']).optional(),
  priority: z.number().int().optional(),
});

export const messageWidgetSourceSchema = z.object({
  toolCallId: z.string().min(1).max(128),
});

export const messageWidgetSchema = z.object({
  id: z.string().min(1).max(128),
  type: z.string().min(1).max(128),
  version: z.number().int().min(1),
  title: z.string().min(1).max(256),
  data: z.unknown(),
  fallback: messageWidgetFallbackSchema.optional(),
  sources: z.array(messageWidgetSourceSchema).max(20).optional(),
});

export type MessageWidgetFallback = z.infer<typeof messageWidgetFallbackSchema>;
export type MessageWidgetSource = z.infer<typeof messageWidgetSourceSchema>;
export type MessageWidget = z.infer<typeof messageWidgetSchema>;
