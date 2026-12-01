-- Demo schema for a fictional lending library: the catalog.
CREATE TABLE authors (
  id         integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name       text    NOT NULL,
  birth_year integer
);

CREATE TABLE publishers (
  id   integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text    NOT NULL UNIQUE
);

CREATE TABLE books (
  id           integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title        text    NOT NULL,
  isbn         text,
  author_id    integer NOT NULL REFERENCES authors (id),
  imprint_id   integer REFERENCES publishers (id),
  published_on date,
  CONSTRAINT books_title_author_key UNIQUE (title, author_id)
);
CREATE INDEX books_published_on ON books (published_on);

CREATE TABLE opening_hours (
  weekday   smallint PRIMARY KEY,
  opens_at  time NOT NULL,
  closes_at time NOT NULL
);
