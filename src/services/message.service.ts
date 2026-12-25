import { createHash } from 'node:crypto';
import {
  FieldPath,
  FieldValue,
  GrpcStatus,
  Timestamp,
  type CollectionReference,
  type DocumentData,
  type DocumentSnapshot,
} from 'firebase-admin/firestore';
import { firestore } from '../config/firebase.js';
import { AppError } from '../middleware/errors.js';
import { assertChatExists, assertMember } from './chat.service.js';

export interface StoredMessage {
  messageId: string;
  senderId: string;
  text: string;
  createdAt: string;
  editedAt?: string;
  deletedAt?: string;
  readBy: Record<string, string>;
}

export interface MessagePage {
  messages: StoredMessage[];
  nextCursor: string | null;
}

export interface ReadReceipt {
  messageId: string;
  userId: string;
  readAt: string | null;
}

export interface LastSeenState {
  userId: string;
  lastSeenMessageId: string;
}

function messagesCollection(chatId: string): CollectionReference {
  return firestore.collection('chats').doc(chatId).collection('messages');
}

function memberStateDoc(chatId: string, userId: string) {
  return firestore.collection('chats').doc(chatId).collection('memberState').doc(userId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readReadByTimestamps(raw: unknown): Map<string, Timestamp> {
  const timestamps = new Map<string, Timestamp>();
  if (!isRecord(raw)) {
    return timestamps;
  }
  for (const [userId, value] of Object.entries(raw)) {
    if (value instanceof Timestamp) {
      timestamps.set(userId, value);
    }
  }
  return timestamps;
}

function toStoredMessage(snapshot: DocumentSnapshot<DocumentData>): StoredMessage {
  const raw = snapshot.data();
  if (!raw) {
    throw new Error(`Message document ${snapshot.id} is missing data`);
  }

  const senderId = raw.senderId;
  const text = raw.text;
  const createdAt = raw.createdAt;
  if (typeof senderId !== 'string' || typeof text !== 'string' || !(createdAt instanceof Timestamp)) {
    throw new Error(`Message document ${snapshot.id} has an invalid shape`);
  }

  const readBy: Record<string, string> = {};
  for (const [userId, timestamp] of readReadByTimestamps(raw.readBy)) {
    readBy[userId] = timestamp.toDate().toISOString();
  }

  const message: StoredMessage = {
    messageId: snapshot.id,
    senderId,
    text,
    createdAt: createdAt.toDate().toISOString(),
    readBy,
  };
  if (raw.editedAt instanceof Timestamp) {
    message.editedAt = raw.editedAt.toDate().toISOString();
  }
  if (raw.deletedAt instanceof Timestamp) {
    message.deletedAt = raw.deletedAt.toDate().toISOString();
  }
  return message;
}

function isAlreadyExistsError(err: unknown): boolean {
  if (!isRecord(err)) {
    return false;
  }
  return err.code === GrpcStatus.ALREADY_EXISTS || err.code === 'already-exists';
}

function deterministicMessageId(senderId: string, clientMessageId: string): string {
  return createHash('sha256').update(`${senderId}:${clientMessageId}`).digest('hex');
}

function isTimestampAtOrAfter(left: Timestamp, right: Timestamp): boolean {
  if (left.seconds !== right.seconds) {
    return left.seconds > right.seconds;
  }
  return left.nanoseconds >= right.nanoseconds;
}

export async function sendMessage(
  chatId: string,
  senderId: string,
  text: string,
  clientMessageId?: string,
): Promise<{ message: StoredMessage; created: boolean }> {
  await assertMember(chatId, senderId);

  const collection = messagesCollection(chatId);
  const messageRef = clientMessageId
    ? collection.doc(deterministicMessageId(senderId, clientMessageId))
    : collection.doc();

  try {
    await messageRef.create({
      senderId,
      text,
      createdAt: FieldValue.serverTimestamp(),
      readBy: {},
    });
  } catch (err) {
    if (clientMessageId && isAlreadyExistsError(err)) {
      const existingSnapshot = await messageRef.get();
      return { message: toStoredMessage(existingSnapshot), created: false };
    }
    throw err;
  }

  const savedSnapshot = await messageRef.get();
  return { message: toStoredMessage(savedSnapshot), created: true };
}

export async function getChatMessages(
  chatId: string,
  limit: number,
  before?: string,
): Promise<MessagePage> {
  await assertChatExists(chatId);

  const collection = messagesCollection(chatId);
  let query = collection.orderBy('createdAt', 'desc');

  if (before) {
    const cursorSnapshot = await collection.doc(before).get();
    if (!cursorSnapshot.exists) {
      throw new AppError(400, 'INVALID_CURSOR', `Cursor message ${before} not found in chat ${chatId}`);
    }
    query = query.startAfter(cursorSnapshot);
  }

  // Fetch one extra doc so nextCursor is only set when another page actually exists.
  const snapshot = await query.limit(limit + 1).get();
  const hasMore = snapshot.docs.length > limit;
  const pageDocs = hasMore ? snapshot.docs.slice(0, limit) : snapshot.docs;
  const messages = pageDocs.map(toStoredMessage);
  // Fetched newest first so the limit keeps the latest messages.
  messages.reverse();

  const oldest = messages[0];
  const nextCursor = hasMore && oldest ? oldest.messageId : null;
  return { messages, nextCursor };
}

export async function readChatMessage(
  chatId: string,
  messageId: string,
  userId: string,
): Promise<ReadReceipt> {
  await assertMember(chatId, userId);

  const messageRef = messagesCollection(chatId).doc(messageId);
  const outcome = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(messageRef);
    const raw = snapshot.data();
    if (!snapshot.exists || !raw) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', `Message ${messageId} not found in chat ${chatId}`);
    }

    if (raw.senderId === userId) {
      return { kind: 'sender' as const, readAt: null };
    }

    const existingReadAt = readReadByTimestamps(raw.readBy).get(userId);
    if (existingReadAt) {
      return { kind: 'existing' as const, readAt: existingReadAt.toDate().toISOString() };
    }

    transaction.update(
      messageRef,
      new FieldPath('readBy', userId),
      FieldValue.serverTimestamp(),
    );
    return { kind: 'updated' as const, readAt: null };
  });

  if (outcome.kind !== 'updated') {
    return { messageId, userId, readAt: outcome.readAt };
  }

  const updatedSnapshot = await messageRef.get();
  const updatedRaw = updatedSnapshot.data();
  const savedReadAt = updatedRaw ? readReadByTimestamps(updatedRaw.readBy).get(userId) : undefined;
  return {
    messageId,
    userId,
    readAt: savedReadAt ? savedReadAt.toDate().toISOString() : null,
  };
}

export async function recordLastSeen(
  chatId: string,
  userId: string,
  messageId: string,
): Promise<LastSeenState> {
  await assertMember(chatId, userId);

  const messageRef = messagesCollection(chatId).doc(messageId);
  const stateRef = memberStateDoc(chatId, userId);

  const lastSeenMessageId = await firestore.runTransaction(async (transaction) => {
    const [messageSnapshot, stateSnapshot] = await Promise.all([
      transaction.get(messageRef),
      transaction.get(stateRef),
    ]);

    const messageRaw = messageSnapshot.data();
    if (!messageSnapshot.exists || !messageRaw) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', `Message ${messageId} not found in chat ${chatId}`);
    }

    const messageCreatedAt = messageRaw.createdAt;
    if (!(messageCreatedAt instanceof Timestamp)) {
      throw new Error(`Message ${messageId} is missing a valid createdAt timestamp`);
    }

    const stateRaw = stateSnapshot.data();
    if (
      stateSnapshot.exists &&
      stateRaw &&
      typeof stateRaw.lastSeenMessageId === 'string' &&
      stateRaw.lastSeenMessageAt instanceof Timestamp &&
      isTimestampAtOrAfter(stateRaw.lastSeenMessageAt, messageCreatedAt)
    ) {
      return stateRaw.lastSeenMessageId;
    }

    transaction.set(stateRef, {
      lastSeenMessageId: messageId,
      lastSeenMessageAt: messageCreatedAt,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return messageId;
  });

  return { userId, lastSeenMessageId };
}

export async function editMessage(
  chatId: string,
  messageId: string,
  senderId: string,
  text: string,
): Promise<StoredMessage> {
  await assertMember(chatId, senderId);

  const messageRef = messagesCollection(chatId).doc(messageId);
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(messageRef);
    const raw = snapshot.data();
    if (!snapshot.exists || !raw) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', `Message ${messageId} not found in chat ${chatId}`);
    }
    if (raw.senderId !== senderId) {
      throw new AppError(403, 'NOT_MESSAGE_SENDER', 'Only the sender can edit this message');
    }
    if (raw.deletedAt instanceof Timestamp) {
      throw new AppError(409, 'MESSAGE_DELETED', 'Cannot edit a deleted message');
    }

    transaction.update(messageRef, {
      text,
      editedAt: FieldValue.serverTimestamp(),
    });
  });

  const updatedSnapshot = await messageRef.get();
  return toStoredMessage(updatedSnapshot);
}

export async function deleteMessage(
  chatId: string,
  messageId: string,
  senderId: string,
): Promise<StoredMessage> {
  await assertMember(chatId, senderId);

  const messageRef = messagesCollection(chatId).doc(messageId);
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(messageRef);
    const raw = snapshot.data();
    if (!snapshot.exists || !raw) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', `Message ${messageId} not found in chat ${chatId}`);
    }
    if (raw.senderId !== senderId) {
      throw new AppError(403, 'NOT_MESSAGE_SENDER', 'Only the sender can delete this message');
    }
    if (raw.deletedAt instanceof Timestamp) {
      return;
    }

    transaction.update(messageRef, {
      text: '',
      deletedAt: FieldValue.serverTimestamp(),
    });
  });

  const updatedSnapshot = await messageRef.get();
  return toStoredMessage(updatedSnapshot);
}
