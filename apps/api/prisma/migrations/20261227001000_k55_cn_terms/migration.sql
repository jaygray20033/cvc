ALTER TABLE warehouse_quote_histories
  MODIFY incoterms ENUM('EXW','FOB','CIF','DDP','FCA','DAP') NOT NULL DEFAULT 'EXW',
  ADD COLUMN deliveryPlace VARCHAR(300) NULL,
  ADD COLUMN preliminaryPayment JSON NULL;

ALTER TABLE sourcing_option_proposals
  MODIFY incoterms ENUM('EXW','FOB','CIF','DDP','FCA','DAP') NOT NULL DEFAULT 'EXW';
