import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { pool } from '../db/pool.js';
import { app } from '../server.js';

const createdUsers: string[] = [];

async function makeUser(label: string): Promise<string> {
  const userId = `${label}-${randomBytes(4).toString('hex')}`;
  await pool.query('INSERT INTO users (id, name) VALUES ($1, $2)', [userId, label]);
  createdUsers.push(userId);
  return userId;
}

afterAll(async () => {
  if (createdUsers.length > 0) {
    await pool.query(
      'DELETE FROM chats WHERE id IN (SELECT chat_id FROM chat_members WHERE user_id = ANY($1::text[]))',
      [createdUsers],
    );
    await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [createdUsers]);
  }
  await pool.end();
});

describe('chat routes', () => {
  it('health check returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('creates one direct chat even when called concurrently with swapped ids', async () => {
    const alice = await makeUser('alice');
    const bob = await makeUser('bob');

    const [first, second] = await Promise.all([
      request(app).post('/chat/create').send({ userAId: alice, userBId: bob }),
      request(app).post('/chat/create').send({ userAId: bob, userBId: alice }),
    ]);

    expect([first?.status, second?.status].sort()).toEqual([200, 201]);
    expect(first?.body.chatId).toBe(second?.body.chatId);
  });

  it('rejects same user, unknown user, and malformed JSON', async () => {
    const alice = await makeUser('alice');

    const same = await request(app)
      .post('/chat/create')
      .send({ userAId: alice, userBId: alice });
    expect(same.status).toBe(400);

    const missing = await request(app)
      .post('/chat/create')
      .send({ userAId: alice, userBId: `missing-${randomBytes(4).toString('hex')}` });
    expect(missing.status).toBe(404);

    const badJson = await request(app)
      .post('/chat/create')
      .set('Content-Type', 'application/json')
      .send('{"userAId":');
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe('INVALID_JSON');
  });

  it('lists chats newest first with member ids and handles empty or missing users', async () => {
    const alice = await makeUser('alice');
    const bob = await makeUser('bob');
    const carol = await makeUser('carol');
    const lonely = await makeUser('lonely');

    const firstChat = await request(app)
      .post('/chat/create')
      .send({ userAId: alice, userBId: bob });
    const secondChat = await request(app)
      .post('/chat/create')
      .send({ userAId: alice, userBId: carol });

    const res = await request(app).get(`/user/${alice}/chats`);
    expect(res.status).toBe(200);
    expect(res.body.chats).toHaveLength(2);
    expect(res.body.chats[0].chatId).toBe(secondChat.body.chatId);
    expect(res.body.chats[0].memberIds).toEqual([alice, carol].sort());
    expect(res.body.chats[1].chatId).toBe(firstChat.body.chatId);

    const empty = await request(app).get(`/user/${lonely}/chats`);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ chats: [] });

    const missing = await request(app).get(`/user/missing-${randomBytes(4).toString('hex')}/chats`);
    expect(missing.status).toBe(404);
  });
});
