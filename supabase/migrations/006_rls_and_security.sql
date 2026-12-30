-- Lock the database down to server-side access.
-- The app only talks to Postgres through the service_role key, which bypasses
-- RLS. Enabling RLS without policies, and revoking the default Supabase grants,
-- blocks all direct access with the public (anon / authenticated) keys.

ALTER TABLE stocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE metric_fetches ENABLE ROW LEVEL SECURITY;
ALTER TABLE processed_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_news ENABLE ROW LEVEL SECURITY;

-- Views run with their owner's rights by default, which would bypass the RLS
-- above. security_invoker makes them respect the caller's rights (Postgres 15+).
CREATE OR REPLACE VIEW latest_metrics
WITH (security_invoker = true) AS
SELECT DISTINCT ON (mf.ticker) mf.*
FROM metric_fetches mf
ORDER BY mf.ticker, mf.fetch_timestamp DESC;

CREATE OR REPLACE VIEW latest_ai_reviews
WITH (security_invoker = true) AS
SELECT DISTINCT ON (ar.ticker) ar.*
FROM ai_reviews ar
ORDER BY ar.ticker, ar.generated_at DESC;

CREATE OR REPLACE VIEW latest_stock_news
WITH (security_invoker = true) AS
SELECT DISTINCT ON (sn.ticker) sn.*
FROM stock_news sn
ORDER BY sn.ticker, sn.generated_at DESC;

REVOKE ALL ON TABLE stocks FROM anon, authenticated;
REVOKE ALL ON TABLE metric_fetches FROM anon, authenticated;
REVOKE ALL ON TABLE processed_results FROM anon, authenticated;
REVOKE ALL ON TABLE price_history FROM anon, authenticated;
REVOKE ALL ON TABLE metadata FROM anon, authenticated;
REVOKE ALL ON TABLE ai_reviews FROM anon, authenticated;
REVOKE ALL ON TABLE stock_news FROM anon, authenticated;
REVOKE ALL ON TABLE latest_metrics FROM anon, authenticated;
REVOKE ALL ON TABLE latest_ai_reviews FROM anon, authenticated;
REVOKE ALL ON TABLE latest_stock_news FROM anon, authenticated;
