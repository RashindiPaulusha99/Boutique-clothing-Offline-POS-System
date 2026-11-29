UPDATE stores
SET name = 'Boutique Store'
WHERE code = 'darimac-demo-store';

UPDATE products
SET description = replace(description, 'Darimac everyday collection', 'everyday collection')
WHERE description LIKE '%Darimac everyday collection%';
