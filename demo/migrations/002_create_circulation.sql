-- Demo schema for a fictional lending library: members and loans.
CREATE TABLE members (
  id        INTEGER PRIMARY KEY,
  email     TEXT    NOT NULL UNIQUE,
  name      TEXT    NOT NULL,
  phone     TEXT,
  joined_at TEXT    NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE member_cards (
  member_id INTEGER PRIMARY KEY REFERENCES members (id),
  card_no   TEXT    NOT NULL UNIQUE,
  issued_on TEXT    NOT NULL
);

CREATE TABLE loans (
  id          INTEGER PRIMARY KEY,
  book_id     INTEGER NOT NULL REFERENCES books (id),
  member_id   INTEGER NOT NULL REFERENCES members (id),
  loaned_at   TEXT    NOT NULL,
  due_on      TEXT    NOT NULL,
  returned_at TEXT
);

CREATE TABLE reservations (
  id         INTEGER PRIMARY KEY,
  book_id    INTEGER NOT NULL REFERENCES books (id),
  member_id  INTEGER NOT NULL REFERENCES members (id),
  created_at TEXT    NOT NULL
);

CREATE TABLE fines (
  id      INTEGER PRIMARY KEY,
  loan_id INTEGER NOT NULL UNIQUE REFERENCES loans (id),
  amount  INTEGER NOT NULL,
  paid_at TEXT
);

CREATE TABLE staff (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE
);
