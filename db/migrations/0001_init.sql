-- 迁移记录表（迁移执行器启动时也会幂等创建，保证空库首次运行可查）
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 匿名分享的卡组。
-- 卡号是 uint32（最大 4294967295），超出 PostgreSQL INTEGER 上限，故用 BIGINT 数组。
CREATE TABLE IF NOT EXISTS shared_decks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  main BIGINT[] NOT NULL,
  extra BIGINT[] NOT NULL,
  side BIGINT[] NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT shared_decks_name_length CHECK (char_length(name) <= 100),
  CONSTRAINT shared_decks_main_size CHECK (cardinality(main) <= 60),
  CONSTRAINT shared_decks_extra_size CHECK (cardinality(extra) <= 60),
  CONSTRAINT shared_decks_side_size CHECK (cardinality(side) <= 60),
  CONSTRAINT shared_decks_main_uint32 CHECK (0 <= ALL (main) AND 4294967295 >= ALL (main)),
  CONSTRAINT shared_decks_extra_uint32 CHECK (0 <= ALL (extra) AND 4294967295 >= ALL (extra)),
  CONSTRAINT shared_decks_side_uint32 CHECK (0 <= ALL (side) AND 4294967295 >= ALL (side))
);

-- 过期分享按 last_accessed_at 清理
CREATE INDEX IF NOT EXISTS shared_decks_last_accessed_at_idx ON shared_decks (last_accessed_at);
