// shared_decks 表的数据访问层；pg 会把 BIGINT[] 元素解析为字符串，这里显式转回 number（uint32 在安全整数范围内）。
import type { Queryable } from "../db/pool.ts";

export interface NewSharedDeck {
  id: string;
  name: string;
  main: number[];
  extra: number[];
  side: number[];
}

export interface SharedDeck extends NewSharedDeck {
  createdAt: string;
  lastAccessedAt: string;
}

export interface SharedDeckRepo {
  insert(deck: NewSharedDeck): Promise<void>;
  touchAndGet(id: string): Promise<SharedDeck | null>;
}

interface SharedDeckRow {
  id: string;
  name: string;
  main: Array<string | number>;
  extra: Array<string | number>;
  side: Array<string | number>;
  created_at: Date | string;
  last_accessed_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNumbers(values: Array<string | number>): number[] {
  return values.map(Number);
}

export function createSharedDeckRepo(db: Queryable): SharedDeckRepo {
  return {
    async insert(deck: NewSharedDeck): Promise<void> {
      await db.query(
        `INSERT INTO shared_decks (id, name, main, extra, side)
         VALUES ($1, $2, $3::bigint[], $4::bigint[], $5::bigint[])`,
        [deck.id, deck.name, deck.main, deck.extra, deck.side],
      );
    },

    async touchAndGet(id: string): Promise<SharedDeck | null> {
      const result = await db.query<SharedDeckRow>(
        `UPDATE shared_decks
         SET last_accessed_at = now()
         WHERE id = $1
         RETURNING id, name, main, extra, side, created_at, last_accessed_at`,
        [id],
      );
      const row = result.rows[0];
      if (row === undefined) return null;
      return {
        id: row.id,
        name: row.name,
        main: toNumbers(row.main),
        extra: toNumbers(row.extra),
        side: toNumbers(row.side),
        createdAt: toIso(row.created_at),
        lastAccessedAt: toIso(row.last_accessed_at),
      };
    },
  };
}
