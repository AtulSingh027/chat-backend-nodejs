import { pool } from './pool.js';
import { schemaSql } from './schema.js';

const seedUsers = [
  { id: 'alice', name: 'Alice' },
  { id: 'bob', name: 'Bob' },
  { id: 'carol', name: 'Carol' },
] as const;

async function setupDatabase(): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(schemaSql);
    
    for (const user of seedUsers) {
      await client.query(
        'INSERT INTO users (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
        [user.id, user.name],
      );
    }
    await client.query('COMMIT');
    console.log('Database schema applied and seed users ensured.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

setupDatabase().catch((err: unknown) => {
  console.error('Database setup failed:', err);
  process.exitCode = 1;
});
