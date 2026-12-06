-- Reverts volatility only; leaves list body as in 870 (stable again would break POST).
-- Prefer re-apply 870 body if needed for a full undo of 880.
select 1;
