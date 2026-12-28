-- 遊べるサイトの記録。1行が「この日・この所から・この端末で・この出来事」の件数。
CREATE TABLE IF NOT EXISTS tally (
  day TEXT NOT NULL,
  source TEXT NOT NULL,
  device TEXT NOT NULL,
  browser TEXT NOT NULL,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, source, device, browser, kind, value)
) WITHOUT ROWID;
