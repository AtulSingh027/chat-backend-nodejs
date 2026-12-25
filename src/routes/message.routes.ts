import { Router } from 'express';
import {
  deleteMessageHandler,
  editMessageHandler,
  listMessagesHandler,
  markMessageReadHandler,
  sendMessageHandler,
  updateLastSeenHandler,
} from '../controllers/message.controller.js';

export const messageRouter = Router();

messageRouter.post('/chat/:chatId/message/send', sendMessageHandler);
messageRouter.get('/chat/:chatId/messages', listMessagesHandler);
messageRouter.post('/chat/:chatId/message/:messageId/read', markMessageReadHandler);
messageRouter.post('/chat/:chatId/lastseen', updateLastSeenHandler);
messageRouter.patch('/chat/:chatId/message/:messageId', editMessageHandler);
messageRouter.delete('/chat/:chatId/message/:messageId', deleteMessageHandler);
