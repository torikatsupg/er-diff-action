-- Demo schema for a fictional lending library: the catalog.
CREATE TABLE authors (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL,
  birth_year INTEGER
);

CREATE TABLE publishers (
  id   INTEGER PRIMARY KEY,
  name TEXT    NOT NULL UNIQUE
);

CREATE TABLE books (
  id           INTEGER PRIMARY KEY,
  title        TEXT    NOT NULL,
  isbn         TEXT,
  author_id    INTEGER NOT NULL REFERENCES authors (id),
  imprint_id   INTEGER REFERENCES publishers (id),
  published_on TEXT
);
CREATE UNIQUE INDEX books_title_author ON books (title, author_id);
CREATE INDEX books_published_on ON books (published_on);

CREATE TABLE opening_hours (
  weekday   INTEGER PRIMARY KEY,
  opens_at  TEXT NOT NULL,
  closes_at TEXT NOT NULL
);
