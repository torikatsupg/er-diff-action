-- Branches and physical copies; loans now point at a copy instead of a title.
CREATE TABLE branches (
  id   INTEGER PRIMARY KEY,
  name TEXT    NOT NULL UNIQUE
);

CREATE TABLE imprints (
  id           INTEGER PRIMARY KEY,
  publisher_id INTEGER NOT NULL REFERENCES publishers (id),
  name         TEXT    NOT NULL
);

CREATE TABLE book_copies (
  branch_id   INTEGER NOT NULL REFERENCES branches (id),
  copy_no     INTEGER NOT NULL,
  book_id     INTEGER NOT NULL REFERENCES books (id),
  acquired_on TEXT,
  PRIMARY KEY (branch_id, copy_no)
);

-- books: isbn becomes required, imprint_id references imprints instead of
-- publishers, and the (title, author_id) unique index and the published_on
-- index are dropped.
CREATE TABLE books_new (
  id           INTEGER PRIMARY KEY,
  title        TEXT    NOT NULL,
  isbn         TEXT    NOT NULL,
  author_id    INTEGER NOT NULL REFERENCES authors (id),
  imprint_id   INTEGER REFERENCES imprints (id),
  published_on TEXT
);
INSERT INTO books_new SELECT * FROM books;
DROP TABLE books;
ALTER TABLE books_new RENAME TO books;

-- Author names are unique from now on.
CREATE UNIQUE INDEX authors_name ON authors (name);

-- loans reference a copy (composite key) instead of a book, and are deleted
-- with their member.
CREATE TABLE loans_new (
  id          INTEGER PRIMARY KEY,
  branch_id   INTEGER NOT NULL,
  copy_no     INTEGER NOT NULL,
  member_id   INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  loaned_at   TEXT    NOT NULL,
  due_on      TEXT    NOT NULL,
  returned_at TEXT,
  FOREIGN KEY (branch_id, copy_no) REFERENCES book_copies (branch_id, copy_no)
);
DROP TABLE loans;
ALTER TABLE loans_new RENAME TO loans;
CREATE INDEX loans_due_on ON loans (due_on);

-- Members: phone is gone, a date of birth is added.
ALTER TABLE members DROP COLUMN phone;
ALTER TABLE members ADD COLUMN birth_date TEXT;

-- Fines are stored with cents and cannot be negative.
CREATE TABLE fines_new (
  id      INTEGER PRIMARY KEY,
  loan_id INTEGER NOT NULL UNIQUE REFERENCES loans (id),
  amount  NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
  paid_at TEXT
);
INSERT INTO fines_new SELECT * FROM fines;
DROP TABLE fines;
ALTER TABLE fines_new RENAME TO fines;

-- Reservations are handled by another system now.
DROP TABLE reservations;

-- Staff are called employees.
ALTER TABLE staff RENAME TO employees;

CREATE VIEW overdue_loans AS
  SELECT * FROM loans WHERE returned_at IS NULL AND due_on < date('now');
