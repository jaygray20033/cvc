-- P4.51 — add the CONFIRMED state to showroom visits (admin approval).
ALTER TABLE `showroom_visits`
    MODIFY COLUMN `status` ENUM('SCHEDULED', 'CONFIRMED', 'DONE', 'CANCELLED', 'NO_SHOW') NOT NULL DEFAULT 'SCHEDULED';
