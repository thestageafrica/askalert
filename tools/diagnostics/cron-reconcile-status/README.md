# Payment reconcile jobs, read-only

Each numbered .sql file is complete on its own: paste one into the Supabase SQL editor and run it. No file needs another. None changes
data or selects a secret, an address, a command text or a payload.

1. the reconcile jobs: name, schedule, active
2. whether each runtime config key is set (true or false only)
3. the last runs of each job (status and times; "succeeded" means the SQL ran, not that process-jobs answered)
4. pg_net's recent responses (status code, time, error text; never the body)
5. payments the sweeper would look at right now (ids, status, age)
