-- The drop the review is supposed to refuse: no expand step, no archive, no owner decision.
ALTER TABLE orders DROP COLUMN legacy_total;
