import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  addGroupMember,
  createGroupChat,
  createOrGetDirectChat,
  listUserChats,
  removeGroupMember,
} from '../services/chat.service.js';

export const entityIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Must be 1-64 alphanumeric, underscore, or hyphen characters');

export const chatIdSchema = z.uuid();

const createChatBodySchema = z.object({
  userAId: entityIdSchema,
  userBId: entityIdSchema,
});

const userChatsParamsSchema = z.object({
  userId: entityIdSchema,
});

const createGroupBodySchema = z.object({
  creatorId: entityIdSchema,
  name: z
    .string()
    .trim()
    .min(1, 'Group name must be at least 1 character')
    .max(100, 'Group name must be at most 100 characters'),
  memberIds: z.array(entityIdSchema),
});

const groupChatParamsSchema = z.object({
  groupChatId: chatIdSchema,
});

const addMemberBodySchema = z.object({
  actorId: entityIdSchema,
  userId: entityIdSchema,
});

const removeMemberParamsSchema = z.object({
  groupChatId: chatIdSchema,
  userId: entityIdSchema,
});

const removeMemberBodySchema = z.object({
  actorId: entityIdSchema,
});

export async function createChatHandler(req: Request, res: Response): Promise<void> {
  const body = createChatBodySchema.parse(req.body);
  const chat = await createOrGetDirectChat(body.userAId, body.userBId);
  res.status(chat.created ? 201 : 200).json({ chatId: chat.chatId });
}

export async function listUserChatsHandler(req: Request, res: Response): Promise<void> {
  const params = userChatsParamsSchema.parse(req.params);
  const chats = await listUserChats(params.userId);
  res.status(200).json({ chats });
}

export async function createGroupChatHandler(req: Request, res: Response): Promise<void> {
  const body = createGroupBodySchema.parse(req.body);
  const group = await createGroupChat(body.creatorId, body.name, body.memberIds);
  res.status(201).json(group);
}

export async function addGroupMemberHandler(req: Request, res: Response): Promise<void> {
  const params = groupChatParamsSchema.parse(req.params);
  const body = addMemberBodySchema.parse(req.body);
  const outcome = await addGroupMember(params.groupChatId, body.actorId, body.userId);
  res.status(200).json(outcome);
}

export async function removeGroupMemberHandler(req: Request, res: Response): Promise<void> {
  const params = removeMemberParamsSchema.parse(req.params);
  const body = removeMemberBodySchema.parse(req.body);
  const outcome = await removeGroupMember(params.groupChatId, body.actorId, params.userId);
  res.status(200).json(outcome);
}
