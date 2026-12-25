# Chat Backend

A Node.js, Express 5, and TypeScript REST API for 1:1 and group chats. Users, chats, and membership are stored in PostgreSQL; messages, read receipts, and last seen state are stored in Firebase Firestore via `firebase-admin`.

## Tech Stack

- Node.js 22+, TypeScript (`strict`, `noUncheckedIndexedAccess`)
- Express 5, Zod, `morgan` (enabled when `NODE_ENV=development`)
- PostgreSQL (`pg`)
- Firebase Firestore (`firebase-admin`)
- Vitest and Supertest

## Requirements

- Node.js 22 or newer
- PostgreSQL running locally (create an empty database, e.g. `chat_task`)
- A Firebase project with Cloud Firestore enabled and a service account private key JSON

## Setup

1. Install packages:

```bash
npm install
```

2. Add Firebase credentials:
   - In Firebase Console, go to **Build -> Firestore Database -> Create database**.
   - In **Project Settings -> Service accounts -> Generate new private key**, save the JSON file to:
     `src/keys/firebase-account.json` *(gitignored)*

3. Create `.env` from `.env.example` and update `DATABASE_URL` with your local PostgreSQL username, password, and database name:

```bash
cp .env.example .env
```

```env
NODE_ENV=development
PORT=3000
DATABASE_URL=postgres://postgres:YOUR_PASSWORD@127.0.0.1:5432/chat_task
FIREBASE_PROJECT_ID=your-firebase-project-id
GOOGLE_APPLICATION_CREDENTIALS=src/keys/firebase-account.json
```

4. Create database tables and seed sample users (`alice`, `bob`, `carol`):

```bash
npm run db:setup
```

5. Start the server:

```bash
npm run dev
```

For production with PM2:

```bash
npm run build
pm2 start ecosystem.config.cjs
```

## Scripts

- `npm run dev` - start in watch mode (`http://127.0.0.1:3000`)
- `npm run build` - compile TypeScript to `dist/`
- `npm run start` - run compiled `dist/server.js`
- `npm run typecheck` - run `tsc --noEmit`
- `npm test` - run integration tests against real PostgreSQL and Firestore
- `npm run db:setup` - apply `src/db/schema.ts` and seed `alice`, `bob`, `carol`

## API Endpoints

### Core
| Method | Path | Body / Query | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | - | Health check (verifies PostgreSQL) |
| `POST` | `/chat/create` | `{ userAId, userBId }` | Create or get a 1:1 chat (`201` / `200`) |
| `POST` | `/chat/:chatId/message/send` | `{ senderId, text, clientMessageId? }` | Send message to Firestore (`clientMessageId` is idempotent) |
| `GET` | `/chat/:chatId/messages` | `?limit=50&before=<messageId>` | List messages oldest first with cursor pagination |
| `POST` | `/chat/:chatId/message/:messageId/read` | `{ userId }` | Record first read receipt timestamp in Firestore |
| `POST` | `/chat/:chatId/lastseen` | `{ userId, messageId }` | Update last seen message (forward only) |
| `GET` | `/user/:userId/chats` | - | List user chats with `memberIds` from PostgreSQL |

### Bonus
| Method | Path | Body | Description |
| --- | --- | --- | --- |
| `POST` | `/chat/group` | `{ creatorId, name, memberIds }` | Create group chat (min 3 unique users; returns `groupChatId`) |
| `POST` | `/chat/:groupChatId/members` | `{ actorId, userId }` | Add member to group (`409` on direct chats) |
| `DELETE` | `/chat/:groupChatId/members/:userId` | `{ actorId }` | Remove self or remove any member as creator (`409` on direct chats) |
| `PATCH` | `/chat/:chatId/message/:messageId` | `{ senderId, text }` | Edit message (sender only; `409` if deleted) |
| `DELETE` | `/chat/:chatId/message/:messageId` | `{ senderId }` | Soft-delete message (sender only; idempotent) |

## Postman

Import `postman/chat-backend.postman_collection.json` and run requests `1` to `12` in order (`chatId`, `groupChatId`, and `messageId` are saved automatically).

## Notes & Limitations

- **Authentication** and **Socket.IO (real-time events)** are not implemented, as the task only asked to implement the chat and message REST APIs.
- `GET /chat/:chatId/messages` does not accept a user ID per the task specification, so membership is not checked on reads.

---

Thanks for reaching out to me.

**Atul Thakur** | Software Developer | Indore  
atulthakur5103@gmail.com
