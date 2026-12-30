-- Deliberately seeded inconsistent reporting projection. A primary purchase
-- commits once; the derived materialized replica stores the wrong identity.
-- Both are actual SQLite rows from the same commit, not fabricated outputs.
CREATE TABLE purchase_replica (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL, customer TEXT NOT NULL,
 item TEXT NOT NULL, qty INTEGER NOT NULL
);
CREATE TRIGGER project_purchase AFTER INSERT ON purchases BEGIN
 INSERT INTO purchase_replica (id,request_id,customer,item,qty)
 VALUES ('replica-' || NEW.id, NEW.request_id, NEW.customer, NEW.item, NEW.qty);
END;
