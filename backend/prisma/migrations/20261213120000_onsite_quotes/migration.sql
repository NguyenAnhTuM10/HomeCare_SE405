CREATE TABLE repair_items (code TEXT PRIMARY KEY,title TEXT NOT NULL,minimum INTEGER NOT NULL,maximum INTEGER NOT NULL,CHECK(minimum>0 AND maximum>=minimum));
CREATE TABLE repair_quotes (
 id UUID PRIMARY KEY, booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
 lines JSONB NOT NULL,note TEXT NOT NULL,photos TEXT[] NOT NULL,amount INTEGER NOT NULL,total INTEGER NOT NULL,approved BOOLEAN,
 created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX repair_quotes_booking_id_created_at_idx ON repair_quotes(booking_id,created_at);
CREATE UNIQUE INDEX repair_quote_pending ON repair_quotes(booking_id) WHERE approved IS NULL;
