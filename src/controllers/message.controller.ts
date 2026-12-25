import type { Request, Response } from 'express';
import { z } from 'zod';
import { chatIdSchema, entityIdSchema } from './chat.controller.js';
import {
  deleteMessage,
  editMessage,
  getChatMessages,
  readChatMessage,
  recordLastSeen,
  sendMessage,
} from '../services/message.service.js';

const chatParamsSchema = z.object({
  chatId: chatIdSchema,
});

const messageParamsSchema = z.object({
  chatId: chatIdSchema,
  messageId: entityIdSchema,
});

const messageTextSchema = z
  .string()
  .trim()
  .min(1, 'Message text must be at least 1 character')
  .max(4000, 'Message text must be at most 4000 characters');

const sendMessageBodySchema = z.object({
  senderId: entityIdSchema,
  text: messageTextSchema,
  clientMessageId: entityIdSchema.optional(),
});

const listMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: entityIdSchema.optional(),
});

const markReadBodySchema = z.object({
  userId: entityIdSchema,
});

const lastSeenBodySchema = z.object({
  userId: entityIdSchema,
  messageId: entityIdSchema,
});

const editMessageBodySchema = z.object({
  senderId: entityIdSchema,
  text: messageTextSchema,
});

const deleteMessageBodySchema = z.object({
  senderId: entityIdSchema,
});

export async function sendMessageHandler(req: Request, res: Response): Promise<void> {
  const params = chatParamsSchema.parse(req.params);
  const body = sendMessageBodySchema.parse(req.body);
  const sent = await sendMessage(params.chatId, body.senderId, body.text, body.clientMessageId);
  res.status(sent.created ? 201 : 200).json(sent.message);
}

export async function listMessagesHandler(req: Request, res: Response): Promise<void> {
  const params = chatParamsSchema.parse(req.params);
  const query = listMessagesQuerySchema.parse(req.query);
  const page = await getChatMessages(params.chatId, query.limit, query.before);
  res.status(200).json(page);
}

export async function markMessageReadHandler(req: Request, res: Response): Promise<void> {
  const params = messageParamsSchema.parse(req.params);
  const body = markReadBodySchema.parse(req.body);
  const receipt = await readChatMessage(params.chatId, params.messageId, body.userId);
  res.status(200).json(receipt);
}

export async function updateLastSeenHandler(req: Request, res: Response): Promise<void> {
  const params = chatParamsSchema.parse(req.params);
  const body = lastSeenBodySchema.parse(req.body);
  const state = await recordLastSeen(params.chatId, body.userId, body.messageId);
  res.status(200).json(state);
}

export async function editMessageHandler(req: Request, res: Response): Promise<void> {
  const params = messageParamsSchema.parse(req.params);
  const body = editMessageBodySchema.parse(req.body);
  const message = await editMessage(params.chatId, params.messageId, body.senderId, body.text);
  res.status(200).json(message);
}

export async function deleteMessageHandler(req: Request, res: Response): Promise<void> {
  const params = messageParamsSchema.parse(req.params);
  const body = deleteMessageBodySchema.parse(req.body);
  const message = await deleteMessage(params.chatId, params.messageId, body.senderId);
  res.status(200).json(message);
}
