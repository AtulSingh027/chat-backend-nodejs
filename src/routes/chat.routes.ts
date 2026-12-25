import { Router } from 'express';
import {
  addGroupMemberHandler,
  createChatHandler,
  createGroupChatHandler,
  listUserChatsHandler,
  removeGroupMemberHandler,
} from '../controllers/chat.controller.js';

export const chatRouter = Router();

chatRouter.post('/chat/create', createChatHandler);
chatRouter.post('/chat/group', createGroupChatHandler);
chatRouter.post('/chat/:groupChatId/members', addGroupMemberHandler);
chatRouter.delete('/chat/:groupChatId/members/:userId', removeGroupMemberHandler);
chatRouter.get('/user/:userId/chats', listUserChatsHandler);
