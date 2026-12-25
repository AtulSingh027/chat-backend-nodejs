import { pool } from '../db/pool.js';
import { AppError } from '../middleware/errors.js';

interface UserRow {
  id: string;
}

interface ChatIdRow {
  id: string;
}

interface MembershipCheckRow {
  chat_exists: boolean;
  is_member: boolean;
}

interface GroupAccessRow {
  type: 'direct' | 'group';
  created_by: string | null;
  actor_is_member: boolean;
  target_is_member: boolean;
}

interface UserChatRow {
  chat_id: string;
  type: 'direct' | 'group';
  name: string | null;
  member_ids: string[];
  created_at: Date;
}

export interface UserChatSummary {
  chatId: string;
  type: 'direct' | 'group';
  name: string | null;
  memberIds: string[];
  createdAt: string;
}

export async function assertChatExists(chatId: string): Promise<void> {
  const query = await pool.query<ChatIdRow>('SELECT id FROM chats WHERE id = $1', [chatId]);
  if (query.rowCount !== 1) {
    throw new AppError(404, 'CHAT_NOT_FOUND', `Chat ${chatId} not found`);
  }
}

export async function assertMember(chatId: string, userId: string): Promise<void> {
  const query = await pool.query<MembershipCheckRow>(
    `SELECT
       EXISTS (SELECT 1 FROM chats WHERE id = $1) AS chat_exists,
       EXISTS (SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2) AS is_member`,
    [chatId, userId],
  );

  const state = query.rows[0];
  if (!state?.chat_exists) {
    throw new AppError(404, 'CHAT_NOT_FOUND', `Chat ${chatId} not found`);
  }
  if (!state.is_member) {
    throw new AppError(403, 'NOT_A_MEMBER', `User ${userId} is not a member of chat ${chatId}`);
  }
}

export async function createOrGetDirectChat(
  userAId: string,
  userBId: string,
): Promise<{ chatId: string; created: boolean }> {
  if (userAId === userBId) {
    throw new AppError(400, 'SAME_USER', 'userAId and userBId must be different');
  }

  const usersQuery = await pool.query<UserRow>(
    'SELECT id FROM users WHERE id = ANY($1::text[])',
    [[userAId, userBId]],
  );
  const existingUsers = new Set(usersQuery.rows.map((row) => row.id));
  if (!existingUsers.has(userAId)) {
    throw new AppError(404, 'USER_NOT_FOUND', `User ${userAId} not found`);
  }
  if (!existingUsers.has(userBId)) {
    throw new AppError(404, 'USER_NOT_FOUND', `User ${userBId} not found`);
  }

  const directKey = [userAId, userBId].sort().join(':');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const inserted = await client.query<ChatIdRow>(
      `INSERT INTO chats (type, direct_key)
       VALUES ('direct', $1)
       ON CONFLICT (direct_key) DO NOTHING
       RETURNING id`,
      [directKey],
    );

    const insertedRow = inserted.rows[0];
    if (insertedRow) {
      await client.query(
        'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3)',
        [insertedRow.id, userAId, userBId],
      );
      await client.query('COMMIT');
      return { chatId: insertedRow.id, created: true };
    }

    const existing = await client.query<ChatIdRow>(
      'SELECT id FROM chats WHERE direct_key = $1',
      [directKey],
    );
    const existingRow = existing.rows[0];
    if (!existingRow) {
      throw new Error(`Direct chat missing for key ${directKey}`);
    }

    await client.query('COMMIT');
    return { chatId: existingRow.id, created: false };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listUserChats(userId: string): Promise<UserChatSummary[]> {
  const userQuery = await pool.query<UserRow>('SELECT id FROM users WHERE id = $1', [userId]);
  if (userQuery.rowCount !== 1) {
    throw new AppError(404, 'USER_NOT_FOUND', `User ${userId} not found`);
  }

  const chatsQuery = await pool.query<UserChatRow>(
    `SELECT
       c.id AS chat_id,
       c.type,
       c.name,
       array_agg(cm_all.user_id ORDER BY cm_all.user_id) AS member_ids,
       c.created_at
     FROM chats c
     INNER JOIN chat_members cm_user
       ON cm_user.chat_id = c.id AND cm_user.user_id = $1
     INNER JOIN chat_members cm_all
       ON cm_all.chat_id = c.id
     GROUP BY c.id, c.type, c.name, c.created_at
     ORDER BY c.created_at DESC, c.id DESC`,
    [userId],
  );

  return chatsQuery.rows.map((row) => ({
    chatId: row.chat_id,
    type: row.type,
    name: row.name,
    memberIds: row.member_ids,
    createdAt: row.created_at.toISOString(),
  }));
}

//------- BONUS : Group-Management --------------------------------------
export async function createGroupChat(
  creatorId: string,
  name: string,
  memberIds: readonly string[],
): Promise<{ groupChatId: string; name: string; memberIds: string[] }> {

  const uniqueMemberIds = [...new Set([creatorId, ...memberIds])].sort();

  if (uniqueMemberIds.length < 3) {
    throw new AppError(400, 'INSUFFICIENT_MEMBERS', 'Group chat requires at least 3 unique members');
  }

  const usersQuery = await pool.query<UserRow>(
    'SELECT id FROM users WHERE id = ANY($1::text[])',
    [uniqueMemberIds],
  );

  const existingUsers = new Set(usersQuery.rows.map((row) => row.id));
  const missingUserId = uniqueMemberIds.find((userId) => !existingUsers.has(userId));
  if (missingUserId) {
    throw new AppError(404, 'USER_NOT_FOUND', `User ${missingUserId} not found`);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const inserted = await client.query<ChatIdRow>(
      `INSERT INTO chats (type, name, created_by)
       VALUES ('group', $1, $2)
       RETURNING id`,
      [name, creatorId],
    );
    const groupRow = inserted.rows[0];
    if (!groupRow) {
      throw new Error('Failed to create group chat');
    }

    await client.query(
      `INSERT INTO chat_members (chat_id, user_id)
       SELECT $1, unnest($2::text[])`,
      [groupRow.id, uniqueMemberIds],
    );

    await client.query('COMMIT');
    return { groupChatId: groupRow.id, name, memberIds: uniqueMemberIds };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function assertGroupChatActor(
  groupChatId: string,
  actorId: string,
  targetUserId: string,
): Promise<GroupAccessRow> {
  const accessQuery = await pool.query<GroupAccessRow>(
    `SELECT
       c.type,
       c.created_by,
       EXISTS (SELECT 1 FROM chat_members WHERE chat_id = c.id AND user_id = $2) AS actor_is_member,
       EXISTS (SELECT 1 FROM chat_members WHERE chat_id = c.id AND user_id = $3) AS target_is_member
     FROM chats c
     WHERE c.id = $1`,
    [groupChatId, actorId, targetUserId],
  );

  const access = accessQuery.rows[0];
  if (!access) {
    throw new AppError(404, 'CHAT_NOT_FOUND', `Chat ${groupChatId} not found`);
  }
  if (access.type !== 'group') {
    throw new AppError(409, 'DIRECT_CHAT_IMMUTABLE', 'Direct chats cannot change membership');
  }
  if (!access.actor_is_member) {
    throw new AppError(403, 'NOT_A_MEMBER', `User ${actorId} is not a member of chat ${groupChatId}`);
  }
  return access;
}

export async function addGroupMember(
  groupChatId: string,
  actorId: string,
  userId: string,
): Promise<{ groupChatId: string; userId: string; added: boolean }> {
  await assertGroupChatActor(groupChatId, actorId, userId);

  const userQuery = await pool.query<UserRow>('SELECT id FROM users WHERE id = $1', [userId]);
  if (userQuery.rowCount !== 1) {
    throw new AppError(404, 'USER_NOT_FOUND', `User ${userId} not found`);
  }

  const insertQuery = await pool.query(
    `INSERT INTO chat_members (chat_id, user_id)
     VALUES ($1, $2)
     ON CONFLICT (chat_id, user_id) DO NOTHING`,
    [groupChatId, userId],
  );

  return { groupChatId, userId, added: insertQuery.rowCount === 1 };
}

export async function removeGroupMember(
  groupChatId: string,
  actorId: string,
  userId: string,
): Promise<{ groupChatId: string; userId: string; removed: boolean }> {
  const access = await assertGroupChatActor(groupChatId, actorId, userId);

  const canRemove = actorId === userId || access.created_by === actorId;
  if (!canRemove) {
    throw new AppError(
      403,
      'FORBIDDEN_MEMBER_REMOVAL',
      'Only the group creator can remove other members',
    );
  }

  if (!access.target_is_member) {
    throw new AppError(404, 'MEMBER_NOT_FOUND', `User ${userId} is not a member of chat ${groupChatId}`);
  }

  await pool.query(
    'DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2',
    [groupChatId, userId],
  );

  return { groupChatId, userId, removed: true };
}
