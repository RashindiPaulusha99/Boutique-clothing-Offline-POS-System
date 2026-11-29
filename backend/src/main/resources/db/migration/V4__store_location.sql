ALTER TABLE stores
  ADD COLUMN location VARCHAR(180) NOT NULL DEFAULT '';

UPDATE stores
SET location = 'Colombo · Main store'
WHERE code = 'darimac-demo-store';
