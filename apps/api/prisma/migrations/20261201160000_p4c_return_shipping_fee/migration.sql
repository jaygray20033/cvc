-- D5 (2026-12-01) — the way-back shipping of a return is charged to the person
-- who returns the goods, so the payout is goods value + bonus - fee. The split
-- is enforced in the DB because the payout row and the ledger lines read it.

ALTER TABLE `return_requests`
    ADD COLUMN `shippingFee` DECIMAL(18, 2) NOT NULL DEFAULT 0 AFTER `bonusAmount`;

ALTER TABLE `return_requests`
    ADD CONSTRAINT `cvc_chk_return_requests_shipping_fee` CHECK (`shippingFee` >= 0),
    ADD CONSTRAINT `cvc_chk_return_requests_refund_split` CHECK (`refundAmount` + `shippingFee` = `goodsValue` + `bonusAmount`);
