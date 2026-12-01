-- Branches and physical copies; loans now point at a copy instead of a title.
CREATE TABLE branches (
  id   integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text    NOT NULL UNIQUE
);

CREATE TABLE imprints (
  id           integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  publisher_id integer NOT NULL REFERENCES publishers (id),
  name         text    NOT NULL
);

CREATE TABLE book_copies (
  branch_id   integer NOT NULL REFERENCES branches (id),
  copy_no     integer NOT NULL,
  book_id     integer NOT NULL REFERENCES books (id),
  acquired_on date,
  PRIMARY KEY (branch_id, copy_no)
);

-- books: isbn becomes required, imprint_id references imprints instead of
-- publishers, and the (title, author_id) unique constraint and the
-- published_on index are dropped.
ALTER TABLE books ALTER COLUMN isbn SET NOT NULL;
ALTER TABLE books DROP CONSTRAINT books_imprint_id_fkey,
  ADD CONSTRAINT books_imprint_id_fkey FOREIGN KEY (imprint_id) REFERENCES imprints (id);
ALTER TABLE books DROP CONSTRAINT books_title_author_key;
DROP INDEX books_published_on;

-- Author names are unique from now on.
CREATE UNIQUE INDEX authors_name ON authors (name);

-- loans reference a copy (composite key) instead of a book, and are deleted
-- with their member.
ALTER TABLE loans DROP COLUMN book_id,
  ADD COLUMN branch_id integer NOT NULL,
  ADD COLUMN copy_no integer NOT NULL,
  ADD CONSTRAINT loans_copy_fkey FOREIGN KEY (branch_id, copy_no) REFERENCES book_copies (branch_id, copy_no);
ALTER TABLE loans DROP CONSTRAINT loans_member_id_fkey,
  ADD CONSTRAINT loans_member_id_fkey FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE;
CREATE INDEX loans_due_on ON loans (due_on);

-- Members: phone is gone, a date of birth is added.
ALTER TABLE members DROP COLUMN phone, ADD COLUMN birth_date date;

-- Fines are stored with cents and cannot be negative.
ALTER TABLE fines ALTER COLUMN amount TYPE numeric(10, 2),
  ADD CONSTRAINT fines_amount_check CHECK (amount >= 0);

-- Reservations are handled by another system now.
DROP TABLE reservations;

-- Staff are called employees.
ALTER TABLE staff RENAME TO employees;

CREATE VIEW overdue_loans AS
  SELECT * FROM loans WHERE returned_at IS NULL AND due_on < current_date;
