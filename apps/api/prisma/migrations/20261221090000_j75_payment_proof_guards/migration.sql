-- Append only. These independent guards run before the legacy maintenance checks.
-- Session state, including the ledger fixture flag, cannot authorize proof changes.
CREATE TRIGGER j75_payment_proofs_update BEFORE UPDATE ON payment_proofs FOR EACH ROW
PRECEDES payment_proofs_no_update
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';

CREATE TRIGGER j75_payment_proofs_delete BEFORE DELETE ON payment_proofs FOR EACH ROW
PRECEDES payment_proofs_no_delete
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';

CREATE TRIGGER j75_payment_proof_files_update BEFORE UPDATE ON payment_proof_files FOR EACH ROW
PRECEDES payment_proof_files_no_update
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';

CREATE TRIGGER j75_payment_proof_files_delete BEFORE DELETE ON payment_proof_files FOR EACH ROW
PRECEDES payment_proof_files_no_delete
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';

CREATE TRIGGER j75_payment_proof_refs_update BEFORE UPDATE ON payment_proof_refs FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';

CREATE TRIGGER j75_payment_proof_refs_delete BEFORE DELETE ON payment_proof_refs FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';

-- InnoDB cascading actions do not invoke child triggers. Protect the parent rows
-- too. Locking reads see committed evidence even in a transaction with an older
-- snapshot. Normal payment status changes and file scan updates remain possible.
CREATE TRIGGER j75_payments_delete BEFORE DELETE ON payments FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM payment_proofs WHERE paymentId = OLD.id FOR SHARE)
      OR EXISTS (SELECT 1 FROM payment_proof_files WHERE paymentId = OLD.id FOR SHARE)
      OR EXISTS (SELECT 1 FROM payment_proof_refs WHERE paymentId = OLD.id FOR SHARE) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER j75_payments_update BEFORE UPDATE ON payments FOR EACH ROW
BEGIN
  IF (BINARY NEW.id <> BINARY OLD.id) AND (
      EXISTS (SELECT 1 FROM payment_proofs WHERE paymentId = OLD.id FOR SHARE)
      OR EXISTS (SELECT 1 FROM payment_proof_files WHERE paymentId = OLD.id FOR SHARE)
      OR EXISTS (SELECT 1 FROM payment_proof_refs WHERE paymentId = OLD.id FOR SHARE)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER j75_files_delete BEFORE DELETE ON files FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM payment_proofs WHERE fileObjectId = OLD.id FOR SHARE)
      OR EXISTS (SELECT 1 FROM payment_proof_files WHERE fileObjectId = OLD.id FOR SHARE) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER j75_files_update BEFORE UPDATE ON files FOR EACH ROW
BEGIN
  IF (BINARY NEW.id <> BINARY OLD.id
      OR BINARY NEW.bucket <> BINARY OLD.bucket OR BINARY NEW.s3Key <> BINARY OLD.s3Key
      OR NOT (BINARY NEW.sha256 <=> BINARY OLD.sha256)) AND (
      EXISTS (SELECT 1 FROM payment_proofs WHERE fileObjectId = OLD.id FOR SHARE)
      OR EXISTS (SELECT 1 FROM payment_proof_files WHERE fileObjectId = OLD.id FOR SHARE)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER j75_users_delete BEFORE DELETE ON users FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM payment_proofs WHERE uploadedById = OLD.id FOR SHARE) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;

CREATE TRIGGER j75_users_update BEFORE UPDATE ON users FOR EACH ROW
BEGIN
  IF (BINARY NEW.id <> BINARY OLD.id) AND (
      EXISTS (SELECT 1 FROM payment_proofs WHERE uploadedById = OLD.id FOR SHARE)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PAYMENT_PROOF_IMMUTABLE';
  END IF;
END;
