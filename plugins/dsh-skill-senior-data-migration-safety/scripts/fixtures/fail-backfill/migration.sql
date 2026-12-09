-- A whole-table rewrite with no WHERE: one transaction, one WAL burst, no batch boundary.
UPDATE orders SET total = total * 100;
