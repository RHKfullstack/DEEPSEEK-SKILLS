-- FIXTURE (fail / expected exit 1): the default schema. Every type is the reflex choice and no index has a
-- query behind it. This is what "just make the orders table" produces.

CREATE TABLE orders (
  id INT NOT NULL AUTO_INCREMENT,
  customer_id BIGINT NOT NULL,
  status TINYINT(1) NOT NULL,
  price FLOAT NOT NULL,
  note VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL,
  PRIMARY KEY (id),
  KEY ix_status (status),
  KEY ix_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
