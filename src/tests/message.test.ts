import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { firestore } from '../config/firebase.js';
import { pool } from '../db/pool.js';
import { app } from '../server.js';

const createdUsers: string[] = [];
const createdChats: string[] = [];

async function makeUser(label: string): Promise<string> {
  const userId = `${label}-${randomBytes(4).toString('hex')}`;
  await pool.query('INSERT INTO users (id, name) VALUES ($1, $2)', [userId, label]);
  createdUsers.push(userId);
  return userId;
}

async function makeChat(userAId: string, userBId: string): Promise<string> {
  const res = await request(app).post('/chat/create').send({ userAId, userBId });
  expect(res.status).toBe(201);
  const chatId = String(res.body.chatId);
  createdChats.push(chatId);
  return chatId;
}

async function sendText(chatId: string, senderId: string, text: string): Promise<string> {
  const res = await request(app)
    .post(`/chat/${chatId}/message/send`)
    .send({ senderId, text });
  expect(res.status).toBe(201);
  return String(res.body.messageId);
}

afterAll(async () => {
  await Promise.all(
    createdChats.map((chatId) =>
      firestore.recursiveDelete(firestore.collection('chats').doc(chatId)),
    ),
  );
  if (createdUsers.length > 0) {
    await pool.query(
      'DELETE FROM chats WHERE id IN (SELECT chat_id FROM chat_members WHERE user_id = ANY($1::text[]))',
      [createdUsers],
    );
    await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [createdUsers]);
  }
  await pool.end();
});

describe('message routes', () => {
  it('blocks non-members from sending, reading, and updating last seen', async () => {
    const alice = await makeUser('alice');
    const bob = await makeUser('bob');
    const outsider = await makeUser('outsider');
    const chatId = await makeChat(alice, bob);
    const messageId = await sendText(chatId, alice, 'hello');

    const sendRes = await request(app)
      .post(`/chat/${chatId}/message/send`)
      .send({ senderId: outsider, text: 'nope' });
    expect(sendRes.status).toBe(403);

    const readRes = await request(app)
      .post(`/chat/${chatId}/message/${messageId}/read`)
      .send({ userId: outsider });
    expect(readRes.status).toBe(403);

    const seenRes = await request(app)
      .post(`/chat/${chatId}/lastseen`)
      .send({ userId: outsider, messageId });
    expect(seenRes.status).toBe(403);
  });

  it('deduplicates retries with clientMessageId and validates bad input', async () => {
    const alice = await makeUser('alice');
    const bob = await makeUser('bob');
    const chatId = await makeChat(alice, bob);
    const clientMessageId = `c-${randomBytes(4).toString('hex')}`;

    const first = await request(app)
      .post(`/chat/${chatId}/message/send`)
      .send({ senderId: alice, text: '  hi bob  ', clientMessageId });
    expect(first.status).toBe(201);
    expect(first.body.text).toBe('hi bob');

    const retry = await request(app)
      .post(`/chat/${chatId}/message/send`)
      .send({ senderId: alice, text: 'hi bob', clientMessageId });
    expect(retry.status).toBe(200);
    expect(retry.body.messageId).toBe(first.body.messageId);

    const emptyText = await request(app)
      .post(`/chat/${chatId}/message/send`)
      .send({ senderId: alice, text: '   ' });
    expect(emptyText.status).toBe(400);

    const badChatId = await request(app).get('/chat/not-a-uuid/messages');
    expect(badChatId.status).toBe(400);
  });

  it('returns latest messages oldest first, paginates cleanly, and rejects unknown cursor', async () => {
    const alice = await makeUser('alice');
    const bob = await makeUser('bob');
    const chatId = await makeChat(alice, bob);

    await sendText(chatId, alice, 'msg 1');
    await sendText(chatId, bob, 'msg 2');
    await sendText(chatId, alice, 'msg 3');
    await sendText(chatId, bob, 'msg 4');

    const page1 = await request(app).get(`/chat/${chatId}/messages?limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.body.messages.map((m: { text: string }) => m.text)).toEqual(['msg 3', 'msg 4']);
    expect(page1.body.nextCursor).toBeTypeOf('string');

    const page2 = await request(app).get(`/chat/${chatId}/messages?limit=2&before=${page1.body.nextCursor}`);
    expect(page2.status).toBe(200);
    expect(page2.body.messages.map((m: { text: string }) => m.text)).toEqual(['msg 1', 'msg 2']);
    expect(page2.body.nextCursor).toBeNull();

    const badCursor = await request(app).get(`/chat/${chatId}/messages?before=missing-cursor`);
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.code).toBe('INVALID_CURSOR');
  });

  it('tracks read receipts without overwriting the first readAt', async () => {
    const alice = await makeUser('alice');
    const bob = await makeUser('bob');
    const chatId = await makeChat(alice, bob);
    const messageId = await sendText(chatId, alice, 'read me');

    const senderRead = await request(app)
      .post(`/chat/${chatId}/message/${messageId}/read`)
      .send({ userId: alice });
    expect(senderRead.status).toBe(200);
    expect(senderRead.body.readAt).toBeNull();

    const firstRead = await request(app)
      .post(`/chat/${chatId}/message/${messageId}/read`)
      .send({ userId: bob });
    expect(firstRead.status).toBe(200);
    expect(firstRead.body.readAt).toBeTypeOf('string');

    const secondRead = await request(app)
      .post(`/chat/${chatId}/message/${messageId}/read`)
      .send({ userId: bob });
    expect(secondRead.body.readAt).toBe(firstRead.body.readAt);
  });

  it('moves last seen forward only and rejects message ids from another chat', async () => {
    const alice = await makeUser('alice');
    const bob = await makeUser('bob');
    const carol = await makeUser('carol');
    const chatId = await makeChat(alice, bob);
    const otherChatId = await makeChat(alice, carol);

    const olderMessageId = await sendText(chatId, alice, 'older');
    const newerMessageId = await sendText(chatId, alice, 'newer');

    const forward = await request(app)
      .post(`/chat/${chatId}/lastseen`)
      .send({ userId: bob, messageId: newerMessageId });
    expect(forward.status).toBe(200);
    expect(forward.body.lastSeenMessageId).toBe(newerMessageId);

    const backward = await request(app)
      .post(`/chat/${chatId}/lastseen`)
      .send({ userId: bob, messageId: olderMessageId });
    expect(backward.status).toBe(200);
    expect(backward.body.lastSeenMessageId).toBe(newerMessageId);

    const wrongChatRead = await request(app)
      .post(`/chat/${otherChatId}/message/${newerMessageId}/read`)
      .send({ userId: carol });
    expect(wrongChatRead.status).toBe(404);

    const wrongChatSeen = await request(app)
      .post(`/chat/${otherChatId}/lastseen`)
      .send({ userId: carol, messageId: newerMessageId });
    expect(wrongChatSeen.status).toBe(404);
  });
});
