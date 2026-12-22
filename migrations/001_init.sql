CREATE TABLE users (
  id            bigserial PRIMARY KEY,
  email         text NOT NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower ON users (lower(email));

CREATE TABLE sessions (
  token      text PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

-- A delta is fully described by (seed, size): the map is regenerated from them
-- by the shared engine, never stored. total_glow and the budgets are copied
-- here so the database can check attempts on its own.
CREATE TABLE puzzles (
  id          bigserial PRIMARY KEY,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  seed        integer NOT NULL CHECK (seed >= 0),
  size        text NOT NULL CHECK (size IN ('small', 'medium', 'large')),
  kind        text NOT NULL CHECK (kind IN ('daily', 'atlas', 'custom')),
  daily_date  date,
  total_glow  integer NOT NULL CHECK (total_glow > 0),
  max_pieces  integer NOT NULL CHECK (max_pieces >= 0),
  lanterns    integer NOT NULL CHECK (lanterns > 0),
  created_by  bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'daily') = (daily_date IS NOT NULL)),
  UNIQUE (seed, size),
  UNIQUE (daily_date)
);

-- Every release of the lanterns that a player sends in. The server replays the
-- pieces with its own copy of the engine and stores what it computed.
CREATE TABLE attempts (
  id             bigserial PRIMARY KEY,
  puzzle_id      bigint NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
  user_id        bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pieces         jsonb NOT NULL CHECK (jsonb_typeof(pieces) = 'array'),
  glow           integer NOT NULL CHECK (glow >= 0),
  used           integer NOT NULL CHECK (used >= 0),
  home           integer NOT NULL CHECK (home >= 0),
  stranded       integer NOT NULL CHECK (stranded >= 0),
  ticks          integer NOT NULL CHECK (ticks > 0),
  score          integer NOT NULL,
  digest         text NOT NULL,
  client_digest  text,
  engine_version integer NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (used = jsonb_array_length(pieces))
);
CREATE INDEX attempts_puzzle_user ON attempts (puzzle_id, user_id, created_at DESC);

-- One row per player and delta: their best attempt. Kept by a trigger.
CREATE TABLE standings (
  puzzle_id  bigint NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
  user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id bigint NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  score      integer NOT NULL,
  attempts   integer NOT NULL DEFAULT 1,
  reached_at timestamptz NOT NULL,
  PRIMARY KEY (puzzle_id, user_id)
);
CREATE INDEX standings_rank ON standings (puzzle_id, score DESC, reached_at);

-- An attempt must fit its delta, whatever the application sent.
CREATE FUNCTION attempts_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p puzzles%ROWTYPE;
BEGIN
  SELECT * INTO p FROM puzzles WHERE id = NEW.puzzle_id;
  IF NEW.glow > p.total_glow THEN
    RAISE EXCEPTION 'glow % is above the delta''s total %', NEW.glow, p.total_glow USING ERRCODE = '23514';
  END IF;
  IF NEW.used > p.max_pieces THEN
    RAISE EXCEPTION '% pieces is above the budget of %', NEW.used, p.max_pieces USING ERRCODE = '23514';
  END IF;
  IF NEW.home + NEW.stranded <> p.lanterns THEN
    RAISE EXCEPTION 'lanterns do not add up' USING ERRCODE = '23514';
  END IF;
  IF NEW.score <> NEW.glow * 10000 + (p.max_pieces - NEW.used) * 100 + NEW.home THEN
    RAISE EXCEPTION 'score does not match glow, pieces and lanterns home' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER attempts_check BEFORE INSERT ON attempts FOR EACH ROW EXECUTE FUNCTION attempts_check();

-- Attempts are a record: no edits.
CREATE FUNCTION attempts_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'attempts cannot be changed' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER attempts_frozen BEFORE UPDATE ON attempts FOR EACH ROW EXECUTE FUNCTION attempts_frozen();

-- Keep the standing at the player's best score; the earlier attempt wins a tie.
CREATE FUNCTION standings_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO standings (puzzle_id, user_id, attempt_id, score, reached_at)
  VALUES (NEW.puzzle_id, NEW.user_id, NEW.id, NEW.score, NEW.created_at)
  ON CONFLICT (puzzle_id, user_id) DO UPDATE SET
    attempts   = standings.attempts + 1,
    attempt_id = CASE WHEN EXCLUDED.score > standings.score THEN EXCLUDED.attempt_id ELSE standings.attempt_id END,
    reached_at = CASE WHEN EXCLUDED.score > standings.score THEN EXCLUDED.reached_at ELSE standings.reached_at END,
    score      = GREATEST(standings.score, EXCLUDED.score);
  RETURN NULL;
END $$;
CREATE TRIGGER standings_keep AFTER INSERT ON attempts FOR EACH ROW EXECUTE FUNCTION standings_keep();
