create table accounts (
  id text primary key,
  plan text not null default 'free',
  runs_per_month int not null default 1000,
  max_pipelines int not null default 5,
  max_steps int not null default 12,
  log_retention_days int not null default 7,
  created_at timestamptz not null default now()
);

create table pipelines (
  id text primary key,
  account_id text not null references accounts (id) on delete cascade,
  name text not null,
  enabled boolean not null default true,
  graph jsonb not null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pipelines_account on pipelines (account_id);

-- A run keeps a snapshot of the graph it started with, so edits never change a run in flight
create table runs (
  id text primary key,
  pipeline_id text not null references pipelines (id) on delete cascade,
  account_id text not null references accounts (id) on delete cascade,
  pipeline_version int not null,
  graph jsonb not null,
  trigger text not null,
  payload jsonb not null default '{}',
  status text not null check (status in ('running', 'success', 'failed')),
  idempotency_key text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (pipeline_id, idempotency_key)
);
create index runs_account_created on runs (account_id, created_at);
create index runs_pipeline_created on runs (pipeline_id, created_at desc);

-- The queue: one row per step of a run
create table step_runs (
  run_id text not null references runs (id) on delete cascade,
  step_id text not null,
  status text not null check (status in ('pending', 'queued', 'running', 'success', 'failed', 'skipped')),
  attempts int not null default 0,
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  output jsonb,
  primary key (run_id, step_id)
);
create index step_runs_ready on step_runs (available_at) where status = 'queued';
create index step_runs_leased on step_runs (locked_until) where status = 'running';

create table logs (
  id bigserial primary key,
  run_id text not null references runs (id) on delete cascade,
  step_id text not null,
  at timestamptz not null default now(),
  level text not null check (level in ('info', 'warn', 'error')),
  text text not null
);
create index logs_run on logs (run_id, id);

-- One row per scheduled minute, so several workers fire a cron trigger once
create table cron_ticks (
  pipeline_id text not null references pipelines (id) on delete cascade,
  tick timestamptz not null,
  primary key (pipeline_id, tick)
);
