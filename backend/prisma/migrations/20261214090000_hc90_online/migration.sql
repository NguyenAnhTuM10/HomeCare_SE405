CREATE TABLE technician_online_history (
  id uuid PRIMARY KEY,
  technician_id uuid NOT NULL REFERENCES technician_profiles(user_id) ON DELETE CASCADE ON UPDATE CASCADE,
  is_online boolean NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX technician_online_history_technician_id_created_at_idx
  ON technician_online_history(technician_id, created_at);

-- Serialize HC-51 offers with changes to availability, including concurrent dispatch workers.
CREATE FUNCTION check_offer_online() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM technician_profiles
    WHERE user_id = NEW.technician_id AND is_online AND NOT dispatch_suspended FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Technician unavailable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER dispatch_offer_online BEFORE INSERT OR UPDATE OF technician_id, status ON dispatch_offers
  FOR EACH ROW WHEN (NEW.status = 'PENDING') EXECUTE FUNCTION check_offer_online();
