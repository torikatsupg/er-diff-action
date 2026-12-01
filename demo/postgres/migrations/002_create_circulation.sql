-- Demo schema for a fictional lending library: members and loans.
CREATE TABLE members (
  id        integer     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email     text        NOT NULL UNIQUE,
  name      text        NOT NULL,
  phone     text,
  joined_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE member_cards (
  member_id integer PRIMARY KEY REFERENCES members (id),
  card_no   text    NOT NULL UNIQUE,
  issued_on date    NOT NULL
);

CREATE TABLE loans (
  id          integer     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  book_id     integer     NOT NULL REFERENCES books (id),
  member_id   integer     NOT NULL REFERENCES members (id),
  loaned_at   timestamptz NOT NULL,
  due_on      date        NOT NULL,
  returned_at timestamptz
);

CREATE TABLE reservations (
  id         integer     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  book_id    integer     NOT NULL REFERENCES books (id),
  member_id  integer     NOT NULL REFERENCES members (id),
  created_at timestamptz NOT NULL
);

CREATE TABLE fines (
  id      integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  loan_id integer NOT NULL UNIQUE REFERENCES loans (id),
  amount  integer NOT NULL,
  paid_at timestamptz
);

CREATE TABLE staff (
  id    integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name  text NOT NULL,
  email text NOT NULL UNIQUE
);
